import { createVerify, generateKeyPairSync } from 'node:crypto'
import { beforeEach, expect, test } from 'vitest'
import ExcelJS from 'exceljs'
import { addDays, addMonths, emptyWeekPlan, mondayOf, todayIso, type WorkoutInput } from '@cruxplan/shared'
import { buildApp } from '../src/app.ts'
import { hashPassword, issueToken } from '../src/auth.ts'
import { importBank, parseBank } from '../src/bank.ts'
import { Db } from '../src/db.ts'
import { paymentReminders } from '../src/jobs.ts'
import { firebase, pushPending, type PushMessage, type Send } from '../src/push.ts'

let db: Db
let app: ReturnType<typeof buildApp>
let coach: string
const monday = mondayOf(todayIso())

const call = async (token: string, method: string, url: string, body?: unknown) => {
  const r = await app.inject({ method: method as 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { payload: body as object }) })
  return { status: r.statusCode, body: r.json() }
}
const ok = async (...a: Parameters<typeof call>) => {
  const r = await call(...a)
  expect(r, JSON.stringify(r.body)).toMatchObject({ status: 200 })
  return r.body
}

const item = (name: string, extra = {}) => ({
  exerciseId: null, category: 'DOIGT', name, section: 'Corps de séance', description: '', instructions: '', modalities: '', effort: 'RER 3', sets: '5', reps: '',
  load: '', restSets: '2', restNext: '3', videoUrl: '', sheetUrl: '', timer: null, coachComment: '', ...extra,
})
const workout = (extra: Partial<WorkoutInput> = {}): WorkoutInput => ({
  date: monday, slot: 'Soir', title: 'Séance 1', instructions: '', plannedMinutes: 90, items: [item('FONDATION'), item('ARCING')], ...extra,
})
const feedback = { status: 'done', minutes: 80, rpe: 7, fatigue: 'Modérée', muscleFatigue: '', form: null, motivation: null, pain: '', comment: 'RAS' }
const itemFb = { done: true, load: '+7 kg', sets: '5', reps: '', attempts: '', rpe: 6, notes: 'bien' }

async function athlete(name: string) {
  const email = `${name}@example.com`
  const { athlete, code } = await ok(coach, 'POST', '/api/athletes', { name, email })
  const { token } = await ok('', 'POST', '/api/activate', { email, code: code.toLowerCase(), password: 'motdepasse-long' })
  return { id: athlete.id as number, token: token as string, url: `/api/athletes/${athlete.id}` }
}
const publish = (url: string, m = monday) => ok(coach, 'PUT', `${url}/weeks/${m}`, { ...emptyWeekPlan(), published: true })

beforeEach(async () => {
  db = new Db(':memory:')
  app = buildApp(db)
  const { id } = db.run("INSERT INTO users (role, name, email, password) VALUES ('coach', 'Coach', 'coach@example.com', ?)", await hashPassword('coach-motdepasse'))
  coach = issueToken(db, id)
})

test('connexion, code à usage unique et session', async () => {
  expect((await call('', 'POST', '/api/login', { email: 'coach@example.com', password: 'faux' })).status).toBe(401)
  expect((await ok('', 'POST', '/api/login', { email: 'COACH@example.com', password: 'coach-motdepasse' })).user.role).toBe('coach')
  const { code } = await ok(coach, 'POST', '/api/athletes', { name: 'Zoé', email: 'zoe@example.com' })
  const body = { email: 'zoe@example.com', code, password: 'motdepasse-long' }
  await ok('', 'POST', '/api/activate', body)
  expect((await call('', 'POST', '/api/activate', body)).status).toBe(400)
  expect((await call('nimporte', 'GET', '/api/me')).status).toBe(401)
})

test('les essais de connexion sont limités', async () => {
  let last = 0
  for (let i = 0; i < 12; i++) last = (await call('', 'POST', '/api/login', { email: 'x', password: 'y' })).status
  expect(last).toBe(429)
})

test('chaque athlète ne voit que ses données et ne peut rien changer côté coach', async () => {
  const a = await athlete('a')
  const b = await athlete('b')
  await publish(a.url)
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout())
  for (const path of ['', '/workouts?from=2020-01-01&to=2030-01-01', `/workouts/${w.id}`, '/messages', '/payments', '/tests', '/events', '/weeks?from=2026-01-01&to=2026-01-20']) {
    expect((await call(b.token, 'GET', a.url + path)).status, path).toBe(404)
  }
  const forbidden: [string, string, unknown?][] = [
    ['GET', '/api/exercises'], ['POST', '/api/exercises', {}], ['GET', '/api/athletes'], ['GET', '/api/dashboard'], ['GET', '/api/payments'],
    ['PATCH', a.url, { access: 'normal' }], ['POST', `${a.url}/workouts`, workout()], ['PUT', `${a.url}/workouts/${w.id}`, workout()],
    ['DELETE', `${a.url}/workouts/${w.id}`], ['PUT', `${a.url}/weeks/${monday}`, emptyWeekPlan()], ['POST', `${a.url}/payments`, {}],
    ['PUT', `${a.url}/workouts/${w.id}/items/${w.items[0].id}/comment`, { text: 'x' }], ['POST', `${a.url}/code`],
  ]
  for (const [m, url, body] of forbidden) expect((await call(a.token, m, url, body)).status, `${m} ${url}`).toBe(403)
  expect((await call(coach, 'PUT', `${a.url}/workouts/${w.id}/feedback`, { workout: feedback, items: {} })).status).toBe(403)
  const me = (await ok(a.token, 'GET', '/api/me')).athlete
  expect(me).not.toHaveProperty('coachNotes')
  expect(me).not.toHaveProperty('priceCents')
})

test('un autre coach n’a pas accès à l’athlète', async () => {
  const a = await athlete('a')
  const { id } = db.run("INSERT INTO users (role, name, email) VALUES ('coach', 'Autre', 'autre@example.com')")
  expect((await call(issueToken(db, id), 'GET', a.url)).status).toBe(404)
})

test('une semaine en brouillon reste invisible, puis sa publication prévient l’athlète', async () => {
  const a = await athlete('a')
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout())
  await ok(coach, 'PUT', `${a.url}/weeks/${monday}`, { ...emptyWeekPlan(), instructions: 'secret' })
  const range = `from=${monday}&to=${addDays(monday, 6)}`
  expect(await ok(a.token, 'GET', `${a.url}/workouts?${range}`)).toEqual([])
  expect((await call(a.token, 'GET', `${a.url}/workouts/${w.id}`)).status).toBe(404)
  expect((await ok(a.token, 'GET', `${a.url}/weeks?${range}`))[0].plan.instructions).toBe('')
  expect(await ok(a.token, 'GET', '/api/notifications')).toEqual([])
  await publish(a.url)
  expect(await ok(a.token, 'GET', `${a.url}/workouts?${range}`)).toHaveLength(1)
  expect((await ok(a.token, 'GET', '/api/notifications'))[0].kind).toBe('week')
})

test('le retour n’écrase jamais le prévu, et une modification du coach garde le retour', async () => {
  const a = await athlete('a')
  await publish(a.url)
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout())
  const [first, second] = w.items
  await ok(a.token, 'PUT', `${a.url}/workouts/${w.id}/feedback`, { workout: feedback, items: { [first.id]: itemFb, 99999: itemFb } })
  let now = await ok(coach, 'GET', `${a.url}/workouts/${w.id}`)
  expect(now.items[0]).toMatchObject({ load: '', effort: 'RER 3', feedback: itemFb })
  expect(now.feedback).toMatchObject({ rpe: 7, seen: false })

  // Réordonner, modifier et ajouter : le retour suit sa ligne
  const edited = workout({ items: [{ ...item('NOUVEAU') }, { ...item('FONDATION', { sets: '6' }), id: first.id }] })
  now = await ok(coach, 'PUT', `${a.url}/workouts/${w.id}`, edited)
  expect(now.items.map((i: any) => [i.name, i.sets, i.feedback?.load ?? null])).toEqual([['NOUVEAU', '5', null], ['FONDATION', '6', '+7 kg']])
  expect(now.items.some((i: any) => i.id === second.id)).toBe(false)

  // Retirer une ligne remplie ou supprimer la séance est refusé, sans modification partielle
  expect((await call(coach, 'PUT', `${a.url}/workouts/${w.id}`, workout({ title: 'X', items: [] }))).status).toBe(409)
  expect((await ok(coach, 'GET', `${a.url}/workouts/${w.id}`)).title).toBe('Séance 1')
  expect((await call(coach, 'DELETE', `${a.url}/workouts/${w.id}`)).status).toBe(409)
})

test('dupliquer un cycle copie le prévu sans les retours, en brouillon', async () => {
  const a = await athlete('a')
  await publish(a.url)
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout({ date: addDays(monday, 2) }))
  await ok(coach, 'POST', `${a.url}/workouts`, workout({ date: addDays(monday, 9), title: 'Séance 2' }))
  await ok(a.token, 'PUT', `${a.url}/workouts/${w.id}/feedback`, { workout: feedback, items: { [w.items[0].id]: itemFb } })
  expect((await call(coach, 'POST', `${a.url}/weeks/${monday}/duplicate`, { to: addDays(monday, 7), count: 2 })).status).toBe(400)
  expect(await ok(coach, 'POST', `${a.url}/weeks/${monday}/duplicate`, { to: addDays(monday, 14), count: 2 })).toEqual({ copied: 2 })
  const copy = await ok(coach, 'GET', `${a.url}/workouts?from=${addDays(monday, 14)}&to=${addDays(monday, 27)}`)
  expect(copy.map((c: any) => c.date)).toEqual([addDays(monday, 16), addDays(monday, 23)])
  expect(copy[0]).toMatchObject({ feedback: null })
  expect(copy[0].items.map((i: any) => i.feedback)).toEqual([null, null])
  expect(await ok(a.token, 'GET', `${a.url}/workouts?from=${addDays(monday, 14)}&to=${addDays(monday, 27)}`)).toEqual([])
})

test('un déplacement proposé n’est appliqué qu’après accord du coach', async () => {
  const a = await athlete('a')
  await publish(a.url)
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout())
  const to = addDays(monday, 3)
  await ok(a.token, 'POST', `${a.url}/moves`, { workoutId: w.id, toDate: to, toSlot: 'Matin', reason: 'réunion' })
  expect((await ok(a.token, 'GET', `${a.url}/workouts/${w.id}`)).date).toBe(monday)
  const [m] = await ok(coach, 'GET', '/api/moves')
  expect((await call(a.token, 'POST', `/api/moves/${m.id}/decision`, { accept: true })).status).toBe(403)
  await ok(coach, 'POST', `/api/moves/${m.id}/decision`, { accept: true })
  expect(await ok(a.token, 'GET', `${a.url}/workouts/${w.id}`)).toMatchObject({ date: to, slot: 'Matin' })
  expect((await call(coach, 'POST', `/api/moves/${m.id}/decision`, { accept: false })).status).toBe(409)
})

test('accès limité et compte désactivé', async () => {
  const a = await athlete('a')
  await ok(coach, 'PATCH', a.url, { access: 'limited' })
  expect(await call(a.token, 'GET', `${a.url}/workouts?from=${monday}&to=${monday}`)).toMatchObject({ status: 403, body: { code: 'limited' } })
  await ok(a.token, 'GET', `${a.url}/messages`)
  await ok(coach, 'PATCH', a.url, { active: false })
  expect((await call(a.token, 'GET', '/api/me')).status).toBe(401)
})

test('règlement payé : échéance suivante créée une seule fois, rappels sans doublon', async () => {
  const a = await athlete('a')
  await ok(coach, 'PATCH', a.url, { plan: 'Mensuelle', priceCents: 9000 })
  const due = addDays(todayIso(), -2)
  const p = { label: 'Janvier', amountCents: 9000, due, status: 'pending', paidAt: null }
  await ok(coach, 'POST', `${a.url}/payments`, p)
  paymentReminders(db)
  paymentReminders(db)
  expect((await ok(a.token, 'GET', '/api/notifications')).filter((n: any) => n.kind === 'payment')).toHaveLength(1)
  let [row] = await ok(coach, 'GET', '/api/payments')
  expect(row.status).toBe('overdue')
  await ok(coach, 'PUT', `${a.url}/payments/${row.id}`, { ...p, status: 'paid' })
  await ok(coach, 'PUT', `${a.url}/payments/${row.id}`, { ...p, status: 'pending' })
  await ok(coach, 'PUT', `${a.url}/payments/${row.id}`, { ...p, status: 'paid' })
  const list = await ok(coach, 'GET', '/api/payments')
  expect(list.map((x: any) => [x.due, x.status])).toEqual([[addMonths(due, 1), 'pending'], [due, 'paid']])
  expect((await ok(coach, 'GET', '/api/dashboard')).finance).toEqual({ activeAthletes: 1, receivedMonthCents: 9000, pendingCents: 9000, overdueCents: 0 })
})

test('tableau de bord : retours, fatigue, retards et semaines à préparer', async () => {
  const a = await athlete('a')
  const last = addDays(monday, -7)
  await publish(a.url, last)
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout({ date: addDays(last, 6) }))
  await ok(coach, 'POST', `${a.url}/workouts`, workout({ date: addDays(last, 5), title: 'Oubliée' }))
  await ok(a.token, 'PUT', `${a.url}/workouts/${w.id}/feedback`, { workout: { ...feedback, pain: 'coude' }, items: {} })
  let d = await ok(coach, 'GET', '/api/dashboard')
  expect(d.toReview).toHaveLength(1)
  expect(d.tired[0].reason).toBe('Gêne : coude')
  expect(d.late.map((x: any) => x.title)).toEqual(['Oubliée'])
  expect(d.unpublished.map((x: any) => x.monday)).toEqual([monday, addDays(monday, 7)])
  await ok(coach, 'POST', `${a.url}/workouts/${w.id}/seen`)
  d = await ok(coach, 'GET', '/api/dashboard')
  expect(d.toReview).toHaveLength(0)
})

test('les saisies incorrectes sont refusées', async () => {
  const a = await athlete('a')
  expect((await call(coach, 'POST', `${a.url}/workouts`, workout({ date: '2026-02-31' }))).status).toBe(400)
  expect((await call(coach, 'POST', `${a.url}/workouts`, workout({ items: [item('X', { videoUrl: 'javascript:alert(1)' })] }))).status).toBe(400)
  expect((await call(coach, 'PUT', `${a.url}/weeks/${addDays(monday, 1)}`, emptyWeekPlan())).status).toBe(400)
})

test('import de la banque : titres ignorés, colonnes dans le désordre, mise à jour sans doublon', async () => {
  const wb = new ExcelJS.Workbook()
  const s = wb.addWorksheet('RECHERCHE RAPIDE')
  s.getCell('A9').value = 'Doigts : force'
  s.getCell('B9').value = 'Fondation'
  s.getCell('E9').value = 'Poutre'
  const d = wb.addWorksheet('DOIGT')
  d.addRow(['EXERCICE', 'OBJECTIF / QUALITÉ', 'DESCRIPTION', 'CONSIGNE', 'MODALITÉS', 'FICHE DÉTAILLÉE'])
  d.addRow(['FORCE DE BASE'])
  d.addRow(['FONDATION', 'Force', 'desc', 'cons', '6 séries × 30 s — R : 3 min', { text: 'Ouvrir', hyperlink: 'https://example.com/f' }])
  const r = wb.addWorksheet('RENFO')
  r.addRow(['EXERCICE', 'VIDÉO', 'OBJECTIF', 'DESCRIPTION'])
  r.addRow(['TRX', 'https://youtu.be/x', '', 'desc'])
  const list = parseBank(Buffer.from(await wb.xlsx.writeBuffer()))
  expect(list).toHaveLength(2)
  expect(list[0]).toMatchObject({ name: 'FONDATION', zone: 'Doigts : force', material: 'Poutre', sheetUrl: 'https://example.com/f', timer: { work: 30, sets: 6, restSets: 180 } })
  expect(list[1]).toMatchObject({ videoUrl: 'https://youtu.be/x' })
  expect(importBank(db, list)).toEqual({ added: 2, updated: 0 })
  expect(importBank(db, list)).toEqual({ added: 0, updated: 2 })
})

test('déplacer un exercice et copier une séance vers un autre athlète', async () => {
  const a = await athlete('a')
  const b = await athlete('b')
  const w1 = await ok(coach, 'POST', `${a.url}/workouts`, workout())
  const w2 = await ok(coach, 'POST', `${a.url}/workouts`, workout({ date: addDays(monday, 1), items: [item('LIFT')] }))
  await ok(coach, 'POST', `${a.url}/workouts/${w1.id}/items/${w1.items[0].id}/move`, { workoutId: w2.id })
  expect((await ok(coach, 'GET', `${a.url}/workouts/${w2.id}`)).items.map((i: any) => i.name)).toEqual(['LIFT', 'FONDATION'])
  const { id } = await ok(coach, 'POST', `${a.url}/workouts/${w2.id}/duplicate`, { date: monday, slot: 'Midi', athleteId: b.id })
  expect((await ok(coach, 'GET', `${b.url}/workouts/${id}`)).items).toHaveLength(2)
  const other = await ok(coach, 'POST', `${b.url}/workouts`, workout())
  expect((await call(coach, 'POST', `${a.url}/workouts/${w2.id}/items/${w1.items[0].id}/move`, { workoutId: other.id })).status).toBe(404)
})

test('notifications appli fermée : regroupées, au bon téléphone, coupées à la déconnexion', async () => {
  const a = await athlete('Lea')
  const phone = 'telephone-de-lea:0123456789'
  await ok(a.token, 'POST', '/api/devices', { token: phone })
  const out: (PushMessage & { token: string })[] = []
  const send: Send = async (token, m) => { out.push({ token, ...m }); return 'sent' }
  const noon = new Date(); noon.setHours(12, 0, 0, 0)
  const at = (minutes: number) => new Date(noon.getTime() + minutes * 60_000)
  const pass = async (now: Date, s = send) => { out.length = 0; await pushPending(db, s, now); return out.map(m => m.body) }
  const stamp = () => db.run('UPDATE notifications SET at = ? WHERE pushed = 0', noon.toISOString())

  await ok(coach, 'POST', `${a.url}/messages`, { text: 'Bravo : belle séance, repose ton doigt', workoutId: null })
  stamp()
  await expect(pushPending(db, async () => { throw new Error('panne') }, noon)).rejects.toThrow('panne')
  expect(await pass(noon)).toEqual(['Coach t’a écrit.'])
  expect(out[0]).toMatchObject({ token: phone, title: 'Nouveau message', data: { kind: 'message' } })
  expect(await pass(noon)).toEqual([])

  // Plusieurs séances modifiées d'affilée : une seule notification, une fois le coach au calme.
  await publish(a.url)
  await ok(coach, 'POST', `${a.url}/workouts`, workout())
  await ok(coach, 'POST', `${a.url}/workouts`, workout({ title: 'Séance 2' }))
  stamp()
  expect(await pass(at(1))).toEqual([expect.stringContaining('Ton programme de la semaine')])
  expect(await pass(at(3))).toEqual(['Ton coach a fait 2 changements dans ton programme.'])

  // Rappel de règlement : jamais la nuit.
  await ok(coach, 'POST', `${a.url}/payments`, { label: 'Janvier', amountCents: 6000, due: todayIso(), status: 'pending', paidAt: null })
  paymentReminders(db)
  stamp()
  expect(await pass(at(11 * 60))).toEqual([])
  expect(await pass(at(20 * 60 + 1))).toEqual([expect.stringContaining('Janvier')])

  // Une notification déjà lue ou trop ancienne ne part plus.
  await ok(coach, 'POST', `${a.url}/messages`, { text: 'lu', workoutId: null })
  await ok(a.token, 'POST', '/api/notifications/read')
  expect(await pass(new Date())).toEqual([])
  await ok(coach, 'POST', `${a.url}/messages`, { text: 'vieux', workoutId: null })
  expect(await pass(new Date(Date.now() + 25 * 3_600_000))).toEqual([])

  // Le même téléphone passe à un autre compte : l'ancien ne reçoit plus rien.
  const b = await athlete('Tom')
  await ok(b.token, 'POST', '/api/devices', { token: phone })
  await ok(coach, 'POST', `${a.url}/messages`, { text: 'pour Léa', workoutId: null })
  await ok(coach, 'POST', `${b.url}/messages`, { text: 'pour Tom', workoutId: null })
  await pass(new Date())
  expect(out).toMatchObject([{ token: phone, data: { athleteId: String(b.id) } }])
  await ok(b.token, 'POST', '/api/logout')
  expect(db.all('SELECT * FROM push_devices')).toEqual([])

  // Appli désinstallée : le téléphone est oublié.
  await ok(a.token, 'POST', '/api/devices', { token: phone })
  await ok(coach, 'POST', `${a.url}/messages`, { text: 'absent', workoutId: null })
  await pushPending(db, async () => 'gone')
  expect(db.all('SELECT * FROM push_devices')).toEqual([])
  expect((await call(a.token, 'POST', '/api/devices', { token: 'x y' })).status).toBe(400)
})

test('Firebase : jeton signé réutilisé, réponses interprétées', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
  const answers: [number, unknown][] = []
  let logins = 0
  const request = (async (url: string, init: RequestInit) => {
    if (url.includes('oauth2')) {
      logins++
      const [h, p, s] = (init.body as URLSearchParams).get('assertion')!.split('.') as [string, string, string]
      expect(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, s, 'base64url')).toBe(true)
      return Response.json({ access_token: 'acces', expires_in: 3600 })
    }
    expect(url).toBe('https://fcm.googleapis.com/v1/projects/essai/messages:send')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer acces' })
    const [status, body] = answers.shift()!
    return Response.json(body, { status })
  }) as typeof fetch
  const send = firebase({ project_id: 'essai', client_email: 'x@essai', private_key: privateKey }, () => {}, request)
  const m = { title: 't', body: 'b', tag: 'g', data: {} }
  const error = (code: string) => ({ error: { status: 'X', message: '', details: [{ errorCode: code }] } })
  answers.push([200, { name: 'ok' }], [404, error('UNREGISTERED')], [400, error('INVALID_ARGUMENT')], [503, error('UNAVAILABLE')])
  expect(await send('a', m)).toBe('sent')
  expect(await send('a', m)).toBe('gone')
  expect(await send('a', m)).toBe('rejected')
  await expect(send('a', m)).rejects.toThrow('503')
  expect(logins).toBe(1)
})
