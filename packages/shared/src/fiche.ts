import { normalizeName } from './analysis.ts'
import type { Exercise } from './types.ts'

/**
 * Fiche d'exercice, enregistrée en texte simple pour rester modifiable au téléphone :
 * une ligne en majuscules est un titre, « REPOS : 3 min » une rubrique, « • » une puce, « a | b » une ligne de tableau.
 */
export type FicheBlock =
  | { kind: 'title' | 'text'; text: string }
  | { kind: 'field'; label: string; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'table'; rows: string[][] }

const FIELD = /^(\p{Lu}[\p{Lu}\d ’'/()-]{2,40}?) ?: ?(.+)$/u
const isTitle = (s: string) => s.length <= 90 && /\p{L}{2}/u.test(s) && s === s.toUpperCase() && !s.includes(' | ') && !FIELD.test(s) && !s.startsWith('•')

export function parseFiche(text: string): FicheBlock[] {
  const out: FicheBlock[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const last = out.at(-1)
    const field = FIELD.exec(line)
    const bullet = /^[•-]\s+(.+)$/.exec(line)
    if (bullet) {
      if (last?.kind === 'list') last.items.push(bullet[1]!)
      else out.push({ kind: 'list', items: [bullet[1]!] })
    } else if (line.includes(' | ')) {
      const row = line.split(' | ').map(c => c.trim())
      if (last?.kind === 'table') last.rows.push(row)
      else out.push({ kind: 'table', rows: [row] })
    } else if (field) out.push({ kind: 'field', label: field[1]!, text: field[2]! })
    else if (isTitle(line)) out.push({ kind: 'title', text: line.replace(/\s*:$/, '') })
    else out.push({ kind: 'text', text: line })
  }
  return out
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s: string) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
  hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(+dec) : ENTITIES[name] ?? all)
const tidy = (s: string) => s.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()

/** Texte d'une fiche Word, depuis son fichier `word/document.xml`. Le logo et la mise en forme ne sont pas repris. */
export function ficheFromWord(xml: string): string {
  const lines: string[] = []
  let line = ''
  let bullet = false
  let depth = 0
  let row: string[] = []
  const tokens = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(br|cr|tab|numId|tbl)(?=[\s/>])([^>]*)>|<\/w:(p|tc|tr|tbl)>/g
  for (const [, text, open, attrs, close] of xml.replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '').replace(/<w:tabs>[\s\S]*?<\/w:tabs>/g, '').matchAll(tokens)) {
    if (text !== undefined) line += decode(text)
    else if (open === 'tbl') depth++
    else if (open === 'tab') line += ' '
    else if (open === 'br' || open === 'cr') line += depth ? ' ' : '\n'
    else if (open === 'numId') bullet = !/w:val="0"/.test(attrs!)
    else if (close === 'p') {
      if (depth) line += ' '
      else {
        const t = tidy(line)
        if (t) lines.push(bullet && !t.startsWith('•') && !isTitle(t) && !FIELD.test(t) ? `• ${t}` : t)
        line = ''
      }
      bullet = false
    } else if (close === 'tc') { row.push(tidy(line) || '—'); line = '' }
    else if (close === 'tr') { if (row.some(c => c !== '—')) lines.push(row.join(' | ')); row = [] }
    else if (close === 'tbl') depth--
  }
  // Le nom de l'exercice est déjà affiché au-dessus de la fiche.
  if (/^TH[ÈE]MES? ?:/i.test(lines[1] ?? '')) lines.shift()
  return lines.map((l, i) => (i && isTitle(l) ? `\n${l}` : l)).join('\n')
}

export interface WordFile { name: string; date: number; text: string }

/** Google Drive remplace « / » dans les noms de fichiers : la ponctuation est ignorée. */
const key = (s: string) => normalizeName(s.replace(/\.docx$/i, '').replaceAll('×', 'x')).replace(/[^\p{L}\d]+/gu, ' ').trim()

/** Relie chaque fiche à son exercice : par le fichier noté dans l'inventaire de la banque, sinon par le nom de l'exercice. */
export function matchFiches(files: WordFile[], exercises: Exercise[]) {
  const byName = new Map<string, WordFile>()
  for (const f of files) {
    const old = byName.get(key(f.name))
    // Une ancienne copie peut traîner dans un autre dossier : la plus récente l'emporte.
    if (!old || f.date > old.date) byName.set(key(f.name), f)
  }
  const used = new Set<string>()
  const found: { exercise: Exercise; sheet: string }[] = []
  const missing: Exercise[] = []
  for (const exercise of exercises) {
    const k = key(exercise.sheetFile || exercise.name)
    const f = byName.get(k)
    if (f) { used.add(k); found.push({ exercise, sheet: f.text }) } else missing.push(exercise)
  }
  return { found, missing, unused: [...byName].filter(([k]) => !used.has(k)).map(([, f]) => f.name) }
}
