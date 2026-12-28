import ExcelJS from 'exceljs'
import { CATEGORIES, guessTimer, normalizeName, type Exercise } from '@cruxplan/shared'
import type { Db } from './db.ts'

type Draft = Omit<Exercise, 'id'>

const text = (v: ExcelJS.CellValue): string => {
  if (v == null) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map(r => r.text).join('').trim()
    if ('text' in v) return text(v.text as ExcelJS.CellValue)
    if ('result' in v) return text(v.result as ExcelJS.CellValue)
    return ''
  }
  return String(v).trim()
}
const link = (c: ExcelJS.Cell | undefined): string => {
  if (!c) return ''
  const v = c.value
  const url = c.hyperlink || (v && typeof v === 'object' && 'hyperlink' in v ? v.hyperlink : '') || text(v)
  return /^https:\/\//.test(url) ? url : ''
}

/** Une colonne est reconnue par le début de son en-tête, l'ordre des colonnes varie d'un onglet à l'autre. */
const COLUMNS: Record<string, string> = {
  EXERCICE: 'name', VIDEO: 'video', OBJECTIF: 'objective', DESCRIPTION: 'description', CONSIGNE: 'instructions',
  MODALITES: 'modalities', INTENSITE: 'intensity', PROGRESSION: 'progression', 'FICHE DETAILLEE': 'sheet',
}

/** Lit le classeur « Banque d'exercices » du coach. */
export async function parseBank(file: Buffer): Promise<Draft[]> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(file as unknown as ArrayBuffer)

  // Zone et matériel ne figurent que dans l'onglet de recherche.
  const extra = new Map<string, { zone: string; material: string }>()
  const search = wb.getWorksheet('RECHERCHE RAPIDE')
  search?.eachRow((row, n) => {
    if (n > 8) extra.set(normalizeName(text(row.getCell(2).value)), { zone: text(row.getCell(1).value), material: text(row.getCell(5).value) })
  })

  const out = new Map<string, Draft>()
  for (const category of CATEGORIES) {
    const ws = wb.getWorksheet(category)
    if (!ws) continue
    const cols: Record<string, number> = {}
    ws.getRow(1).eachCell((c, i) => {
      const head = normalizeName(text(c.value))
      const key = Object.keys(COLUMNS).find(k => head.startsWith(k))
      if (key && !(COLUMNS[key]! in cols)) cols[COLUMNS[key]!] = i
    })
    if (!cols.name) continue
    ws.eachRow((row, n) => {
      if (n === 1) return
      const get = (k: string) => (cols[k] ? text(row.getCell(cols[k]!).value) : '')
      const name = get('name').replace(/\s+/g, ' ')
      // Les lignes de titre et d'introduction n'ont ni description, ni consigne, ni modalités.
      // Dans une ligne fusionnée, toutes les cellules répètent le même texte.
      const body = [get('description'), get('instructions'), get('modalities')].filter(Boolean)
      if (!name || !body.length || body.every(b => b.replace(/\s+/g, ' ') === name)) return
      const key = normalizeName(name)
      const modalities = get('modalities')
      out.set(`${category}|${key}`, {
        category, name, objective: get('objective'), description: get('description'), instructions: get('instructions'),
        modalities, intensity: get('intensity'), progression: get('progression'),
        zone: extra.get(key)?.zone ?? '', material: extra.get(key)?.material ?? '',
        videoUrl: cols.video ? link(row.getCell(cols.video)) : '', sheetUrl: cols.sheet ? link(row.getCell(cols.sheet)) : '',
        timer: guessTimer(modalities),
      })
    })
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
        const timer = JSON.parse(old.data).timer ?? data.timer
        db.run('UPDATE exercises SET name = ?, data = ?, archived = 0 WHERE id = ?', name, JSON.stringify({ ...data, timer }), old.id)
        updated++
      } else {
        db.run('INSERT INTO exercises (category, name, key, data) VALUES (?, ?, ?, ?)', category, name, key, JSON.stringify(data))
        added++
      }
    }
  })
  return { added, updated }
}
