import { inflateRawSync } from 'node:zlib'

/**
 * Lecture minimale d'un classeur .xlsx : textes, nombres, résultats de formules, liens et cellules fusionnées.
 * Les bibliothèques complètes demandent plus de 150 Mo pour la banque du coach, trop pour un NAS à 512 Mo.
 */
export interface Sheet { rows: Map<number, Map<number, string>>; links: Map<string, string> }

const MAX_PART = 40 * 1024 * 1024

/** Contenu d'un fichier de l'archive, ou une chaîne vide s'il n'existe pas. */
function openZip(buf: Buffer): (name: string) => string {
  const end = buf.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'))
  if (end < 0) throw new Error('Archive illisible')
  const entries = new Map<string, { method: number; size: number; offset: number }>()
  let p = buf.readUInt32LE(end + 16)
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Archive illisible')
    const nameLength = buf.readUInt16LE(p + 28)
    entries.set(buf.toString('utf8', p + 46, p + 46 + nameLength), { method: buf.readUInt16LE(p + 10), size: buf.readUInt32LE(p + 20), offset: buf.readUInt32LE(p + 42) })
    p += 46 + nameLength + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
  }
  return name => {
    const e = entries.get(name)
    if (!e) return ''
    const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28)
    const data = buf.subarray(start, start + e.size)
    return (e.method === 0 ? data : inflateRawSync(data, { maxOutputLength: MAX_PART })).toString('utf8')
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s: string) => s
  .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(+dec) : ENTITIES[name] ?? all))
  .replace(/_x([\dA-F]{4})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  .replace(/\r\n?/g, '\n')
const attr = (tag: string, name: string) => decode(new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1] ?? '')
/** Texte d'un bloc, sans les guides phonétiques. */
const richText = (xml: string) => [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(m => decode(m[1]!)).join('')
const column = (ref: string) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0)
const line = (ref: string) => Number(ref.replace(/\D+/g, ''))

const relations = (xml: string) => new Map([...xml.matchAll(/<Relationship\s([^>]*)>/g)].map(m => [attr(m[1]!, 'Id'), attr(m[1]!, 'Target')]))

/** Ouvre le classeur. Chaque onglet n'est lu qu'au moment où il est demandé ; `names` donne leur liste. */
export function openWorkbook(file: Buffer): ((sheet: string) => Sheet | undefined) & { names: string[] } {
  const read = openZip(file)
  const workbook = read('xl/workbook.xml')
  if (!workbook) throw new Error('Classeur illisible')
  const targets = relations(read('xl/_rels/workbook.xml.rels'))
  const paths = new Map([...workbook.matchAll(/<sheet\s([^>]*)>/g)].map(m => {
    const target = targets.get(attr(m[1]!, 'r:id')) ?? ''
    return [attr(m[1]!, 'name'), target.startsWith('/') ? target.slice(1) : `xl/${target}`]
  }))
  const strings = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map(m => richText(m[1] ?? ''))

  return Object.assign((name: string) => {
    const path = paths.get(name)
    if (!path) return undefined
    const xml = read(path)
    const rows: Sheet['rows'] = new Map()
    const put = (row: number, col: number, value: string) => {
      if (!value) return
      if (!rows.has(row)) rows.set(row, new Map())
      rows.get(row)!.set(col, value)
    }
    for (const [, tag, body] of xml.matchAll(/<c\s((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      if (!body) continue
      const type = attr(tag!, 't')
      const v = /<v(?:\s[^>]*)?>([^<]*)<\/v>/.exec(body)?.[1] ?? ''
      const value = type === 's' ? strings[Number(v)] ?? '' : type === 'inlineStr' ? richText(body) : type === 'e' ? '' : type === '' || type === 'n' ? v && String(Number(v)) : decode(v)
      put(line(attr(tag!, 'r')), column(attr(tag!, 'r')), value.trim())
    }
    // Dans une zone fusionnée, toutes les cellules portent le texte de la première.
    for (const [, ref] of xml.matchAll(/<mergeCell\s+ref="([^"]+)"/g)) {
      const [a, b = a] = ref!.split(':') as [string, string?]
      const value = rows.get(line(a))?.get(column(a)) ?? ''
      for (let r = line(a); r <= Math.min(line(b!), line(a) + 2000); r++) for (let c = column(a); c <= Math.min(column(b!), column(a) + 50); c++) put(r, c, value)
    }
    const rels = relations(read(path.replace(/([^/]+)$/, '_rels/$1.rels')))
    const links: Sheet['links'] = new Map()
    for (const [, tag] of xml.matchAll(/<hyperlink\s([^>]*)>/g)) links.set(attr(tag!, 'ref'), rels.get(attr(tag!, 'r:id')) ?? '')
    // Un lien peut aussi venir d'une formule =HYPERLINK("adresse"; "texte").
    for (const [, tag, url] of xml.matchAll(/<c\s([^>]*)><f[^>]*>=?HYPERLINK\((?:"|&quot;)(https:[^"<]*?)(?:"|&quot;)/g)) links.set(attr(tag!, 'r'), decode(url!))
    return { rows, links }
  }, { names: [...paths.keys()] })
}
