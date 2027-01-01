import { CATEGORIES, guessTimer, normalizeName, type Exercise } from '@cruxplan/shared'
import type { Db } from './db.ts'
import { openWorkbook } from './xlsx.ts'

type Draft = Omit<Exercise, 'id'>

/** Une colonne est reconnue par le début de son en-tête, l'ordre des colonnes varie d'un onglet à l'autre. */
const COLUMNS: Record<string, string> = {
  EXERCICE: 'name', VIDEO: 'video', OBJECTIF: 'objective', DESCRIPTION: 'description', CONSIGNE: 'instructions',
  MODALITES: 'modalities', INTENSITE: 'intensity', PROGRESSION: 'progression', 'FICHE DETAILLEE': 'sheet',
}

/** Lit le classeur « Banque d'exercices » du coach. */
export function parseBank(file: Buffer): Draft[] {
  const sheet = openWorkbook(file)

  // Zone et matériel ne figurent que dans l'onglet de recherche.
  const extra = new Map<string, { zone: string; material: string }>()
  for (const [n, row] of sheet('RECHERCHE RAPIDE')?.rows ?? []) {
    if (n > 8) extra.set(normalizeName(row.get(2) ?? ''), { zone: row.get(1) ?? '', material: row.get(5) ?? '' })
  }

  // Le fichier de la fiche ne porte pas toujours le nom de l'exercice : l'inventaire fait le lien.
  const files = new Map<string, string>()
  for (const [n, row] of sheet('INVENTAIRE FICHES')?.rows ?? []) {
    if (n > 4 && row.get(4)) files.set(`${row.get(1)}|${normalizeName(row.get(2) ?? '')}`, row.get(4)!)
  }

  const out = new Map<string, Draft>()
  for (const category of CATEGORIES) {
    const ws = sheet(category)
    if (!ws) continue
    const cols: Record<string, number> = {}
    for (const [i, title] of ws.rows.get(1) ?? []) {
      const head = normalizeName(title)
      const key = Object.keys(COLUMNS).find(k => head.startsWith(k))
      if (key && !(COLUMNS[key]! in cols)) cols[COLUMNS[key]!] = i
    }
    if (!cols.name) continue
    for (const [n, row] of [...ws.rows].sort((a, b) => a[0] - b[0])) {
      if (n === 1) continue
      const get = (k: string) => row.get(cols[k] ?? 0) ?? ''
      const link = (k: string) => {
        const url = (cols[k] && ws.links.get(String.fromCharCode(64 + cols[k]) + n)) || get(k)
        return /^https:\/\//.test(url) ? url : ''
      }
      const name = get('name').replace(/\s+/g, ' ')
      // Les lignes de titre et d'introduction n'ont ni description, ni consigne, ni modalités.
      // Dans une ligne fusionnée, toutes les cellules répètent le même texte.
      const body = [get('description'), get('instructions'), get('modalities')].filter(Boolean)
      if (!name || !body.length || body.every(b => b.replace(/\s+/g, ' ') === name)) continue
      const key = normalizeName(name)
      const modalities = get('modalities')
      out.set(`${category}|${key}`, {
        category, name, objective: get('objective'), description: get('description'), instructions: get('instructions'),
        modalities, intensity: get('intensity'), progression: get('progression'),
        zone: extra.get(key)?.zone ?? '', material: extra.get(key)?.material ?? '',
        videoUrl: link('video'), sheetUrl: link('sheet'), sheetFile: files.get(`${category}|${key}`) ?? '',
        timer: guessTimer(modalities),
      })
    }
  }
  return [...out.values()]
}

/** Met à jour les exercices de même nom et catégorie, ajoute les nouveaux, ne supprime rien. */
export function importBank(db: Db, list: Draft[]): { added: number; updated: number } {
  let added = 0
  let updated = 0
  db.tx(() => {
    for (const e of list) {
      const { category, name, ...data } = e
      const key = normalizeName(name)
      const old = db.get('SELECT id, data FROM exercises WHERE category = ? AND key = ?', category, key)
      if (old) {
        // Un chrono réglé dans l'appli l'emporte sur celui deviné depuis le texte.
        const before = JSON.parse(old.data)
        const timer = before.timer ?? data.timer
        // Une case vide dans le classeur n'efface ni un lien ni un classement déjà dans l'appli.
        for (const k of ['zone', 'material', 'videoUrl', 'sheetUrl'] as const) data[k] ||= before[k] ?? ''
        db.run('UPDATE exercises SET name = ?, data = ?, archived = 0 WHERE id = ?', name, JSON.stringify({ ...data, timer, sheet: before.sheet, sheetFile: data.sheetFile || before.sheetFile }), old.id)
        updated++
      } else {
        db.run('INSERT INTO exercises (category, name, key, data) VALUES (?, ?, ?, ?)', category, name, key, JSON.stringify(data))
        added++
      }
    }
  })
  return { added, updated }
}
