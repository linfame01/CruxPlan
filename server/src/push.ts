import { createSign } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Db, Row } from './db.ts'

// Notifications reçues appli fermée. Le NAS les confie à Firebase Cloud Messaging (Google), seul service
// autorisé par Android à réveiller un téléphone. Sans clé Firebase, tout le reste fonctionne normalement.

export interface PushMessage { title: string; body: string; tag: string; data: Record<string, string> }
/** `gone` : l'appli n'est plus installée sur ce téléphone. Une panne passagère lève une erreur : l'envoi sera retenté. */
export type Send = (token: string, message: PushMessage) => Promise<'sent' | 'gone' | 'rejected'>
export interface PushKey { project_id: string; client_email: string; private_key: string }

/** Cherche la clé dans `data/`, sous le nom que Firebase lui a donné : rien à renommer. */
export function findPushKey(dir: string): PushKey | null {
  for (const f of readdirSync(dir).filter(f => f.endsWith('.json'))) {
    try {
      const k = JSON.parse(readFileSync(join(dir, f), 'utf8'))
      if (k?.type === 'service_account' && k.project_id && k.client_email && k.private_key) return k
    } catch { /* pas une clé */ }
  }
  return null
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')

export function firebase(key: PushKey, log: (text: string) => void, request: typeof fetch = fetch): Send {
  let access = { token: '', until: 0 }
  const authorize = async () => {
    if (Date.now() < access.until) return access.token
    const now = Math.floor(Date.now() / 1000)
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
      iss: key.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: TOKEN_URL, iat: now, exp: now + 3600,
    })}`
    const assertion = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url')}`
    const r = await request(TOKEN_URL, {
      method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }), signal: AbortSignal.timeout(15_000),
    })
    const b = await r.json().catch(() => null) as any
    if (!r.ok || !b?.access_token) throw new Error(`Clé Firebase refusée (${r.status} ${b?.error_description ?? b?.error ?? ''})`)
    access = { token: b.access_token, until: Date.now() + (b.expires_in - 300) * 1000 }
    return access.token
  }
  return async (token, { title, body, tag, data }) => {
    const r = await request(`https://fcm.googleapis.com/v1/projects/${key.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await authorize()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { token, notification: { title, body }, data, android: { priority: 'HIGH', ttl: '604800s', notification: { tag } } } }),
      signal: AbortSignal.timeout(15_000),
    })
    const b = await r.json().catch(() => null) as any
    if (r.ok) return 'sent'
    const code = b?.error?.details?.find((d: any) => d.errorCode)?.errorCode ?? b?.error?.status
    if (code === 'UNREGISTERED') return 'gone'
    if (code === 'INVALID_ARGUMENT' || code === 'SENDER_ID_MISMATCH') {
      log(`Notification refusée par Firebase : ${code} ${b?.error?.message ?? ''}`)
      return 'rejected'
    }
    if (r.status === 401) access.until = 0
    throw new Error(`Firebase ne répond pas correctement (${r.status} ${code ?? ''} ${b?.error?.message ?? ''})`)
  }
}

const TITLES: Record<string, string> = {
  message: 'Nouveau message', week: 'Programme disponible', workout: 'Programme modifié', move: 'Déplacement de séance',
  feedback: 'Retour de séance', test: 'Bilan de tests', payment: 'Règlement',
}
/** Le coach retouche souvent plusieurs séances de suite : on attend qu'il ait fini pour ne prévenir qu'une fois. */
const EDIT_PAUSE = 2 * 60_000
/** Une notification qui n'a pas pu partir en une journée n'est plus une nouvelle. Elle reste visible dans l'appli. */
const EXPIRY = 24 * 3_600_000

function toMessage(rows: Row[]): PushMessage {
  const n = rows.at(-1)!
  const data: Record<string, string> = { kind: n.kind }
  if (n.athlete_id) data.athleteId = String(n.athlete_id)
  if (n.workout_id && rows.length === 1) data.workoutId = String(n.workout_id)
  return {
    title: TITLES[n.kind] ?? 'CruxPlan',
    // Le contenu des messages privés ne passe pas par Google : il se lit dans l'appli.
    body: n.kind === 'message' ? `${n.text.split(' : ')[0]} t’a écrit.` : rows.length > 1 ? `Ton coach a fait ${rows.length} changements dans ton programme.` : n.text,
    tag: n.kind === 'message' ? `message-${n.athlete_id}` : n.kind === 'workout' ? 'workout' : `n-${n.id}`,
    data,
  }
}

/** Envoie ce qui est prêt à partir. Lève une erreur si Firebase est injoignable : le reste attend le prochain passage. */
export async function pushPending(db: Db, send: Send, now = new Date()) {
  const age = (n: Row) => now.getTime() - Date.parse(n.at)
  const done = (rows: Row[]) => { for (const n of rows) db.run('UPDATE notifications SET pushed = 1 WHERE id = ?', n.id) }
  const groups = new Map<string, Row[]>()
  for (const n of db.all('SELECT * FROM notifications WHERE pushed = 0 ORDER BY id')) {
    if (n.read || age(n) > EXPIRY) { done([n]); continue }
    // Les rappels automatiques (règlements) ne réveillent personne la nuit.
    if (n.dedupe && (now.getHours() < 8 || now.getHours() >= 21)) continue
    const key = n.kind === 'workout' ? `workout-${n.user_id}` : `n-${n.id}`
    groups.set(key, [...(groups.get(key) ?? []), n])
  }
  for (const rows of groups.values()) {
    const last = rows.at(-1)!
    if (last.kind === 'workout' && age(last) < EDIT_PAUSE) continue
    const devices = db.all(
      `SELECT d.token FROM push_devices d JOIN tokens t ON t.hash = d.session JOIN users u ON u.id = t.user_id
       WHERE u.id = ? AND u.active = 1 AND t.expires > ?`, last.user_id, now.toISOString())
    const message = toMessage(rows)
    let sent = false
    let failure: unknown
    for (const { token } of devices) {
      try {
        const r = await send(token, message)
        if (r === 'sent') sent = true
        if (r === 'gone') db.run('DELETE FROM push_devices WHERE token = ?', token)
      } catch (e) { failure = e }
    }
    // Déjà reçue sur un téléphone : on ne la renvoie pas pour les autres.
    if (failure && !sent) throw failure
    done(rows)
  }
}

const TICK = 5_000

/** Passe toutes les 5 secondes, et s'espace jusqu'à 30 minutes tant que Firebase ou Internet est en panne. */
export function startPush(db: Db, send: Send, log: (text: string) => void) {
  let failures = 0
  let stopped = false
  let timer: NodeJS.Timeout
  const tick = async () => {
    try {
      await pushPending(db, send)
      failures = 0
    } catch (e) {
      if (stopped) return
      if (!failures) log(`Notifications en attente : ${e instanceof Error ? e.message : e}`)
      failures++
    }
    if (!stopped) timer = setTimeout(tick, failures ? Math.min(60_000 * 2 ** (failures - 1), 30 * 60_000) : TICK).unref()
  }
  timer = setTimeout(tick, TICK).unref()
  return () => { stopped = true; clearTimeout(timer) }
}
