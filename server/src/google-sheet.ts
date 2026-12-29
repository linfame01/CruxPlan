import { ApiError } from './store.ts'

const MAX = 15 * 1024 * 1024
const HOSTS = /^(docs\.google\.com|[a-z0-9-]+\.googleusercontent\.com)$/
const PRIVATE = 'Google refuse l’accès à cette feuille. Dans Google Sheets : Partager, Accès général, « Tous les utilisateurs disposant du lien ». Tu pourras le retirer après l’import.'

/** Identifiant du classeur dans un lien Google Sheets. Seul l'identifiant est repris : le serveur n'ouvre jamais une adresse libre. */
export function sheetId(link: string): string {
  const id = /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,100})(?:[/?#]|$)/.exec(link.trim())?.[1]
  if (!id) throw new ApiError(400, 'Colle le lien complet de la feuille : il commence par https://docs.google.com/spreadsheets/d/')
  return id
}

/** Télécharge un classeur Google Sheets partagé par lien, converti en Excel par Google. */
export async function downloadSheet(link: string, get: typeof fetch = fetch): Promise<Buffer> {
  let url = new URL(`https://docs.google.com/spreadsheets/d/${sheetId(link)}/export?format=xlsx`)
  const signal = AbortSignal.timeout(60_000)
  try {
    for (let hop = 0; hop < 5; hop++) {
      const res = await get(url, { redirect: 'manual', signal })
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel()
        url = new URL(res.headers.get('location') ?? '', url)
        // Feuille privée : Google renvoie vers sa page de connexion.
        if (url.protocol !== 'https:' || !HOSTS.test(url.hostname)) throw new ApiError(400, PRIVATE)
        continue
      }
      if (res.status === 404) throw new ApiError(400, 'Feuille introuvable : vérifie le lien.')
      if (res.status === 401 || res.status === 403) throw new ApiError(400, PRIVATE)
      if (!res.ok || !res.body) throw new ApiError(400, 'Google n’a pas fourni la feuille. Réessaie dans un instant.')
      if (!/spreadsheetml|octet-stream/.test(res.headers.get('content-type') ?? '')) throw new ApiError(400, PRIVATE)
      const parts: Uint8Array[] = []
      let size = 0
      for await (const part of res.body) {
        size += part.length
        if (size > MAX) throw new ApiError(400, 'Cette feuille est trop volumineuse (15 Mo maximum).')
        parts.push(part)
      }
      return Buffer.concat(parts)
    }
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError(400, 'Le serveur n’arrive pas à joindre Google. Vérifie la connexion du NAS, ou importe le fichier Excel.')
  }
  throw new ApiError(400, PRIVATE)
}
