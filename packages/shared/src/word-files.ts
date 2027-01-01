import { ficheFromWord, type WordFile } from './fiche.ts'

interface Entry { name: string; date: number; read: () => Promise<Blob> }

/** Ouvre une archive sans la charger en entier : le dossier des fiches pèse près d'un gigaoctet. */
async function openZip(file: Blob): Promise<Entry[]> {
  const view = async (from: number, to: number) => new DataView(await file.slice(from, to).arrayBuffer())
  const tailStart = Math.max(0, file.size - 65_557)
  const tail = await view(tailStart, file.size)
  let end = tail.byteLength - 22
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('Archive illisible')
  let size = tail.getUint32(end + 12, true)
  let offset = tail.getUint32(end + 16, true)
  if (end >= 20 && tail.getUint32(end - 20, true) === 0x07064b50) {
    const at = Number(tail.getBigUint64(end - 12, true))
    const big = await view(at, at + 56)
    size = Number(big.getBigUint64(40, true))
    offset = Number(big.getBigUint64(48, true))
  }
  const dir = await view(offset, offset + size)
  const out: Entry[] = []
  for (let p = 0; p + 46 <= dir.byteLength && dir.getUint32(p, true) === 0x02014b50;) {
    const [nameLength, extraLength, commentLength] = [dir.getUint16(p + 28, true), dir.getUint16(p + 30, true), dir.getUint16(p + 32, true)]
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, nameLength))
    const method = dir.getUint16(p + 10, true)
    let packed = dir.getUint32(p + 20, true)
    const plain = dir.getUint32(p + 24, true)
    let start = dir.getUint32(p + 42, true)
    const extraEnd = p + 46 + nameLength + extraLength
    for (let x = p + 46 + nameLength; x + 4 <= extraEnd; x += 4 + dir.getUint16(x + 2, true)) {
      if (dir.getUint16(x, true) !== 1) continue
      let y = x + 4 + (plain === 0xffffffff ? 8 : 0)
      if (packed === 0xffffffff) { packed = Number(dir.getBigUint64(y, true)); y += 8 }
      if (start === 0xffffffff) start = Number(dir.getBigUint64(y, true))
    }
    out.push({
      name, date: dir.getUint16(p + 14, true) * 65_536 + dir.getUint16(p + 12, true),
      read: async () => {
        const local = await view(start, start + 30)
        const from = start + 30 + local.getUint16(26, true) + local.getUint16(28, true)
        const data = file.slice(from, from + packed)
        return method === 0 ? data : new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob()
      },
    })
    p = extraEnd + commentLength
  }
  return out
}

const isWord = (path: string) => /\.docx$/i.test(path) && !/^(~\$|\._)/.test(path.split('/').at(-1)!)

/** Lit des fiches Word, seules ou dans les .zip que donne Google Drive. Rien n'est envoyé au serveur à ce stade. */
export async function readWordFiles(files: File[], onProgress: (done: number) => void = () => {}): Promise<{ fiches: WordFile[]; unreadable: string[] }> {
  const fiches: WordFile[] = []
  const unreadable: string[] = []
  const add = async (path: string, date: number, load: () => Promise<Blob>) => {
    const name = path.split('/').at(-1)!
    try {
      const body = (await openZip(await load())).find(e => e.name === 'word/document.xml')
      const text = body ? ficheFromWord(await (await body.read()).text()) : ''
      if (text) fiches.push({ name, date, text })
      else unreadable.push(name)
    } catch { unreadable.push(name) }
    onProgress(fiches.length + unreadable.length)
  }
  for (const file of files) {
    if (isWord(file.name)) { await add(file.name, file.lastModified, async () => file); continue }
    let entries: Entry[]
    try { entries = await openZip(file) } catch { unreadable.push(file.name); continue }
    for (const e of entries) if (isWord(e.name)) await add(e.name, e.date, e.read)
  }
  return { fiches, unreadable }
}
