import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { cachedGet, type ApiError } from './api.ts'

let version = 0
const listeners = new Set<() => void>()
/** À appeler après toute modification : les écrans affichés se rechargent. */
export function refresh() { version++; listeners.forEach(l => l()) }
const useVersion = () => useSyncExternalStore(cb => { listeners.add(cb); return () => listeners.delete(cb) }, () => version)

export function useQuery<T>(path: string | null) {
  const v = useVersion()
  const [state, setState] = useState<{ path: string | null; data?: T; error?: ApiError; stale: boolean }>({ path, stale: false })
  useEffect(() => {
    if (!path) return setState({ path, stale: false })
    let live = true
    cachedGet<T>(path).then(
      ({ data, stale }) => live && setState({ path, data, stale }),
      error => live && setState(s => ({ path, data: s.path === path ? s.data : undefined, error, stale: false })))
    return () => { live = false }
  }, [path, v])
  // Ne jamais montrer les données d'un autre écran pendant le chargement.
  return state.path === path ? state : { path, data: undefined, error: undefined, stale: false }
}

// --- Navigation par ancre : fonctionne dans l'APK comme sur le web, bouton retour compris ---
const readHash = () => location.hash.replace(/^#/, '') || '/'
const subscribeHash = (cb: () => void) => { addEventListener('hashchange', cb); return () => removeEventListener('hashchange', cb) }
export const useRoute = () => useSyncExternalStore(subscribeHash, readHash).split('/').filter(Boolean)
export const go = (path: string) => { location.hash = path }
export const goReplace = (path: string) => location.replace(`#${path}`)
export const goBack = (fallback = '/') => (history.length > 1 ? history.back() : go(fallback))

/** Appelle `fn` après `ms` sans nouvel appel, et immédiatement si l'écran se ferme. */
export function useDebounced<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  const latest = useRef(fn)
  latest.current = fn
  const pending = useRef<{ timer: number; args: A } | null>(null)
  const flush = useCallback(() => {
    const p = pending.current
    if (!p) return
    clearTimeout(p.timer)
    pending.current = null
    latest.current(...p.args)
  }, [])
  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', hide)
    return () => { document.removeEventListener('visibilitychange', hide); flush() }
  }, [flush])
  const run = useCallback((...args: A) => {
    if (pending.current) clearTimeout(pending.current.timer)
    pending.current = { args, timer: window.setTimeout(flush, ms) }
  }, [flush, ms])
  const cancel = useCallback(() => { if (pending.current) clearTimeout(pending.current.timer); pending.current = null }, [])
  return { run, cancel }
}
