import { deflateRawSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { ficheFromWord, matchFiches, parseFiche, readWordFiles, type Exercise } from '../src/index.ts'

const p = (text: string, props = '') => `<w:p><w:pPr>${props}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
const cell = (t: string) => `<w:tc>${p(t)}</w:tc>`
const WORD = `<w:document><w:body>${p('EXERCICE TEST')}<w:p><w:r><w:t>THÈMES\u00a0: </w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>BRAS &amp; DOS</w:t></w:r></w:p>
<w:p><w:r><w:t>PROTOCOLE : 3 × 10 s</w:t><w:br/><w:t>Puis repos.</w:t></w:r></w:p>${p('CONSEILS')}${p('•  Reste gainé.')}${p('REPOS : 3 min', '<w:numPr><w:numId w:val="1"/></w:numPr>')}${p('Souffle.', '<w:numPr><w:numId w:val="2"/></w:numPr>')}
<w:tbl><w:tr>${cell('Semaine')}${cell('Séries')}</w:tr><w:tr>${cell('S5')}${cell('')}</w:tr></w:tbl>${p('')}</w:body></w:document>`
const TEXT = 'THÈMES : BRAS & DOS\nPROTOCOLE : 3 × 10 s\nPuis repos.\n\nCONSEILS\n• Reste gainé.\nREPOS : 3 min\n• Souffle.\nSemaine | Séries\nS5 | —'

/** Archive minimale ; `data` est compressé, comme dans un vrai fichier Word. */
function zip(files: [string, Uint8Array, number?][]) {
  const parts: Buffer[] = []
  const dir: Buffer[] = []
  let at = 0
  for (const [name, data, day = 1] of files) {
    const n = Buffer.from(name)
    const body = deflateRawSync(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50); local.writeUInt16LE(n.length, 26)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt16LE(day, 14); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42)
    parts.push(local, n, body)
    dir.push(c, n)
    at += 30 + n.length + body.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(Buffer.concat(dir).length, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, ...dir, end])
}
const docx = (xml = WORD) => zip([['word/document.xml', Buffer.from(xml)]])

test('une fiche Word devient un texte simple, sans son titre', () => {
  expect(ficheFromWord(WORD)).toBe(TEXT)
  expect(parseFiche(TEXT)).toEqual([
    { kind: 'field', label: 'THÈMES', text: 'BRAS & DOS' }, { kind: 'field', label: 'PROTOCOLE', text: '3 × 10 s' }, { kind: 'text', text: 'Puis repos.' },
    { kind: 'title', text: 'CONSEILS' }, { kind: 'list', items: ['Reste gainé.'] }, { kind: 'field', label: 'REPOS', text: '3 min' }, { kind: 'list', items: ['Souffle.'] }, { kind: 'table', rows: [['Semaine', 'Séries'], ['S5', '—']] },
  ])
})

test('les fiches se lisent dans un zip de Google Drive, et un fichier abîmé est signalé', async () => {
  const drive = new File([zip([['Fiches/BRAS/A.docx', docx()], ['Fiches/abime.docx', Buffer.from('rien')], ['Fiches/notes.txt', Buffer.from('x')]])], 'drive.zip')
  const r = await readWordFiles([drive, new File([docx()], 'B.docx')])
  expect(r.fiches.map(f => [f.name, f.text])).toEqual([['A.docx', TEXT], ['B.docx', TEXT]])
  expect(r.unreadable).toEqual(['abime.docx'])
})

test('chaque fiche va au bon exercice, même quand les noms diffèrent', () => {
  const e = (id: number, name: string, sheetFile?: string) => ({ id, name, sheetFile }) as Exercise
  const f = (name: string, date = 1) => ({ name, date, text: `${name} ${date}` })
  const r = matchFiches([f('4 X 4.docx'), f('4 X 4 LATTICE.docx'), f('REPEATERS 8_4.docx'), f('PROJET BLOC.docx', 1), f('PROJET BLOC.docx', 2), f('AUTRE.docx')], [
    e(1, '4 X 4', '4 X 4 LATTICE.docx'), e(2, '4 × 4 — REPOS', '4 X 4.docx'), e(3, 'REPEATERS 8/4'), e(4, 'PROJET BLOC', 'PROJET BLOC.docx'), e(5, 'BOARD SENDING', 'PROJET BLOC.docx'), e(6, 'SANS FICHE'),
  ])
  expect(r.found.map(x => [x.exercise.id, x.sheet])).toEqual([[1, '4 X 4 LATTICE.docx 1'], [2, '4 X 4.docx 1'], [3, 'REPEATERS 8_4.docx 1'], [4, 'PROJET BLOC.docx 2'], [5, 'PROJET BLOC.docx 2']])
  expect(r.missing.map(x => x.id)).toEqual([6])
  expect(r.unused).toEqual(['AUTRE.docx'])
})
