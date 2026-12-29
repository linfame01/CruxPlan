import { afterEach, expect, test, vi } from 'vitest'
import { buildApp } from '../src/app.ts'
import { issueToken } from '../src/auth.ts'
import { Db } from '../src/db.ts'
import { downloadSheet, sheetId } from '../src/google-sheet.ts'

const ID = 'a1B2-c3_D4'.repeat(4)
const LINK = `https://docs.google.com/spreadsheets/d/${ID}/edit?gid=0#gid=0`
const XLSX = { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
const to = (location: string) => new Response(null, { status: 307, headers: { location } })
const replies = (...list: Response[]) => vi.fn(async (_url: unknown) => list.shift()!) as unknown as typeof fetch & ReturnType<typeof vi.fn>

afterEach(() => vi.unstubAllGlobals())

test('seuls les liens Google Sheets sont acceptés', () => {
  expect(sheetId(LINK)).toBe(ID)
  expect(sheetId(` https://docs.google.com/spreadsheets/u/1/d/${ID} `)).toBe(ID)
  for (const bad of ['', 'http://192.168.1.1/', `https://docs.google.com.exemple.fr/spreadsheets/d/${ID}`, `https://docs.google.com/document/d/${ID}/edit`, `https://exemple.fr/?u=${LINK}`]) {
    expect(() => sheetId(bad), bad).toThrow(/lien complet/)
  }
})

test('téléchargement, feuille privée, redirection étrangère et panne', async () => {
  const get = replies(to('https://doc-0s-sheets.googleusercontent.com/export/x'), new Response('PK', { headers: XLSX }))
  expect((await downloadSheet(LINK, get)).toString()).toBe('PK')
  expect(String(get.mock.calls[0]![0])).toBe(`https://docs.google.com/spreadsheets/d/${ID}/export?format=xlsx`)
  for (const r of [to('https://accounts.google.com/ServiceLogin'), to('http://192.168.1.1/'), new Response('', { status: 401 }), new Response('<html>', { headers: { 'content-type': 'text/html' } })]) {
    const once = replies(r)
    await expect(downloadSheet(LINK, once)).rejects.toThrow(/refuse l’accès/)
    expect(once).toHaveBeenCalledTimes(1)
  }
  await expect(downloadSheet(LINK, replies(new Response('', { status: 404 })))).rejects.toThrow(/introuvable/)
  await expect(downloadSheet(LINK, replies(new Response(new Uint8Array(16 * 1024 * 1024), { headers: XLSX })))).rejects.toThrow(/volumineuse/)
  await expect(downloadSheet(LINK, (async () => { throw new TypeError('fetch failed') }) as typeof fetch)).rejects.toThrow(/joindre Google/)
})

test('route réservée au coach', async () => {
  const db = new Db(':memory:')
  const app = buildApp(db)
  db.run("INSERT INTO users (id, role, name, email) VALUES (1, 'coach', 'C', 'c@example.com'), (2, 'athlete', 'A', 'a@example.com')")
  vi.stubGlobal('fetch', replies(new Response('PK', { headers: XLSX })))
  const post = (id: number, link: string) => app.inject({ method: 'POST', url: '/api/google-sheet', headers: { authorization: `Bearer ${issueToken(db, id)}` }, payload: { link } })
  expect((await post(2, LINK)).statusCode).toBe(403)
  expect((await post(1, 'https://exemple.fr')).statusCode).toBe(400)
  const r = await post(1, LINK)
  expect([r.statusCode, r.body, r.headers['content-type']]).toEqual([200, 'PK', XLSX['content-type']])
})
