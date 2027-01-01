import type { Athlete, User } from '@cruxplan/shared'

export const API_URL: string = import.meta.env.VITE_API_URL ?? ''

export class ApiError extends Error {
  status: number
  code: string | undefined
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
  /** Pas de réponse du serveur : réseau absent, NAS éteint ou proxy en erreur. */
  get offline() { return this.status === 0 || this.status >= 502 }
}

const KEYS = { token: 'cp.token', me: 'cp.me', cache: 'cp.cache:', outbox: 'cp.outbox' }

export interface Me { user: User; athlete: Athlete | null }

let token = localStorage.getItem(KEYS.token)
export const hasSession = () => !!token
export function setSession(t: string) { token = t; localStorage.setItem(KEYS.token, t) }
export function clearSession() {
  token = null
  for (const k of Object.keys(localStorage)) if (k.startsWith('cp.')) localStorage.removeItem(k)
}

let onExpired = () => {}
export const setOnExpired = (fn: () => void) => { onExpired = fn }

async function send(method: string, path: string, body: unknown, timeout: number): Promise<Response> {
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
  try {
    return await fetch(`${API_URL}/api${path}`, {
      method, headers, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    })
  } catch {
    throw new ApiError(0, 'Serveur injoignable. Vérifie ta connexion.')
  }
}

function failure(res: Response, data: { error?: string; code?: string } | null) {
  const e = new ApiError(res.ok ? 502 : res.status, data?.error ?? 'Le serveur ne répond pas correctement.', data?.code)
  if (e.code === 'auth') onExpired()
  return e
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await send(method, path, body, body instanceof FormData ? 120_000 : 15_000)
  const data = await res.json().catch(() => null)
  if (!res.ok || data === null) throw failure(res, data)
  return data
}

/** Classeur Google Sheets partagé par lien, reçu au format Excel. */
export async function googleSheet(link: string): Promise<File> {
  const res = await send('POST', '/google-sheet', { link }, 90_000)
  if (!res.ok) throw failure(res, await res.json().catch(() => null))
  return new File([await res.blob()], 'google-sheets.xlsx')
}

// --- Lecture hors ligne : la dernière réponse connue reste consultable --------------

export async function cachedGet<T>(path: string): Promise<{ data: T; stale: boolean }> {
  try {
    const data = await api<T>('GET', path)
    try { localStorage.setItem(KEYS.cache + path, JSON.stringify(data)) } catch { dropCache() }
    return { data, stale: false }
  } catch (e) {
    const saved = e instanceof ApiError && e.offline ? localStorage.getItem(KEYS.cache + path) : null
    if (saved) return { data: JSON.parse(saved), stale: true }
    throw e
  }
}
/** Efface les copies hors ligne de ce téléphone ; elles se refont à la prochaine lecture. */
export function dropCache() {
  for (const k of Object.keys(localStorage)) if (k.startsWith(KEYS.cache)) localStorage.removeItem(k)
}

// --- Écriture hors ligne : seulement pour les saisies de l'athlète -------------------
// Une seule entrée par chemin : la dernière saisie contient toujours l'ensemble.

type Outbox = Record<string, unknown>
const readOutbox = (): Outbox => JSON.parse(localStorage.getItem(KEYS.outbox) ?? '{}')
const writeOutbox = (o: Outbox) => localStorage.setItem(KEYS.outbox, JSON.stringify(o))

export const pendingWrite = <T>(path: string) => readOutbox()[path] as T | undefined
export const pendingCount = () => Object.keys(readOutbox()).length

/** Enregistre d'abord sur le téléphone, puis tente l'envoi. */
export async function queuePut(path: string, body: unknown): Promise<'sent' | 'queued'> {
  writeOutbox({ ...readOutbox(), [path]: body })
  try {
    await sendOne(path)
    return 'sent'
  } catch (e) {
    if (e instanceof ApiError && e.offline) return 'queued'
    throw e
  }
}

async function sendOne(path: string) {
  const body = JSON.stringify(readOutbox()[path])
  const settle = () => {
    // Ne retire l'entrée que si elle n'a pas été remplacée pendant l'envoi.
    const now = readOutbox()
    if (JSON.stringify(now[path]) === body) { delete now[path]; writeOutbox(now) }
  }
  try {
    await api('PUT', path, JSON.parse(body))
    settle()
  } catch (e) {
    // Refus définitif (séance retirée, par exemple) : inutile de réessayer sans fin.
    if (e instanceof ApiError && !e.offline && e.status !== 401 && e.status !== 429 && e.status < 500) settle()
    throw e
  }
}

let flushing = false
export async function flushOutbox(): Promise<number> {
  if (flushing || !token) return 0
  flushing = true
  let sent = 0
  try {
    for (const path of Object.keys(readOutbox())) {
      try { await sendOne(path); sent++ } catch (e) { if (e instanceof ApiError && e.offline) break }
    }
  } finally { flushing = false }
  return sent
}
