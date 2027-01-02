import { createVerify, generateKeyPairSync } from 'node:crypto'
import { beforeEach, expect, test } from 'vitest'
import ExcelJS from 'exceljs'
import { addDays, addMonths, emptyWeekPlan, mondayOf, todayIso, type WorkoutInput } from '@cruxplan/shared'
import { buildApp } from '../src/app.ts'
import { hashPassword, issueToken } from '../src/auth.ts'
import { importBank, parseBank } from '../src/bank.ts'
import { syncCheckouts } from '../src/checkout.ts'
import { Db } from '../src/db.ts'
import { paymentReminders } from '../src/jobs.ts'
import { firebase, pushPending, type PushMessage, type Send } from '../src/push.ts'

let db: Db
let app: ReturnType<typeof buildApp>
let coach: string
const monday = mondayOf(todayIso())

const call = async (token: string, method: string, url: string, body?: unknown) => {
  const r = await app.inject({ method: method as 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { payload: body as object }) })
  return { status: r.statusCode, body: r.json() }
}
const ok = async (...a: Parameters<typeof call>) => {
  const r = await call(...a)
  expect(r, JSON.stringify(r.body)).toMatchObject({ status: 200 })
  return r.body
}

const item = (name: string, extra = {}) => ({
  exerciseId: null, category: 'DOIGT', name, section: 'Corps de séance', description: '', instructions: '', modalities: '', effort: 'RER 3', sets: '5', reps: '',
  load: '', restSets: '2', restNext: '3', videoUrl: '', sheetUrl: '', timer: null, coachComment: '', ...extra,
})
const workout = (extra: Partial<WorkoutInput> = {}): WorkoutInput => ({
  date: monday, slot: 'Soir', title: 'Séance 1', instructions: '', plannedMinutes: 90, items: [item('FONDATION'), item('ARCING')], ...extra,
})
const feedback = { status: 'done', minutes: 80, rpe: 7, fatigue: 'Modérée', muscleFatigue: '', form: null, motivation: null, pain: '', comment: 'RAS' }
const itemFb = { done: true, load: '+7 kg', sets: '5', reps: '', attempts: '', rpe: 6, notes: 'bien' }

async function athlete(name: string) {
  const email = `${name}@example.com`
  const { athlete, code } = await ok(coach, 'POST', '/api/athletes', { name, email })
  const { token } = await ok('', 'POST', '/api/activate', { email, code: code.toLowerCase(), password: 'motdepasse-long' })
  return { id: athlete.id as number, token: token as string, url: `/api/athletes/${athlete.id}` }
}
const publish = (url: string, m = monday) => ok(coach, 'PUT', `${url}/weeks/${m}`, { ...emptyWeekPlan(), published: true })

beforeEach(async () => {
  db = new Db(':memory:')
  app = buildApp(db)
  const { id } = db.run("INSERT INTO users (role, name, email, password) VALUES ('coach', 'Coach', 'coach@example.com', ?)", await hashPassword('coach-motdepasse'))
  coach = issueToken(db, id)
})

test('connexion, code à usage unique et session', async () => {
  expect((await call('', 'POST', '/api/login', { email: 'coach@example.com', password: 'faux' })).status).toBe(401)
  expect((await ok('', 'POST', '/api/login', { email: 'COACH@example.com', password: 'coach-motdepasse' })).user.role).toBe('coach')
  const { code } = await ok(coach, 'POST', '/api/athletes', { name: 'Zoé', email: 'zoe@example.com' })
  const body = { email: 'zoe@example.com', code, password: 'motdepasse-long' }
  await ok('', 'POST', '/api/activate', body)
  expect((await call('', 'POST', '/api/activate', body)).status).toBe(400)
  expect((await call('nimporte', 'GET', '/api/me')).status).toBe(401)
})

test('les essais de connexion sont limités', async () => {
  let last = 0
  for (let i = 0; i < 12; i++) last = (await call('', 'POST', '/api/login', { email: 'x', password: 'y' })).status
  expect(last).toBe(429)
})

test('chaque athlète ne voit que ses données et ne peut rien changer côté coach', async () => {
  const a = await athlete('a')
  const b = await athlete('b')
  await publish(a.url)
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout())
  for (const path of ['', '/workouts?from=2020-01-01&to=2030-01-01', `/workouts/${w.id}`, '/messages', '/payments', '/tests', '/events', '/weeks?from=2026-01-01&to=2026-01-20']) {
    expect((await call(b.token, 'GET', a.url + path)).status, path).toBe(404)
  }
  const forbidden: [string, string, unknown?][] = [
    ['GET', '/api/exercises'], ['POST', '/api/exercises', {}], ['GET', '/api/athletes'], ['GET', '/api/dashboard'], ['GET', '/api/payments'],
    ['PATCH', a.url, { access: 'normal' }], ['POST', `${a.url}/workouts`, workout()], ['PUT', `${a.url}/workouts/${w.id}`, workout()],
    ['DELETE', `${a.url}/workouts/${w.id}`], ['PUT', `${a.url}/weeks/${monday}`, emptyWeekPlan()], ['POST', `${a.url}/payments`, {}],
    ['PUT', `${a.url}/workouts/${w.id}/items/${w.items[0].id}/comment`, { text: 'x' }], ['POST', `${a.url}/code`],
  ]
  for (const [m, url, body] of forbidden) expect((await call(a.token, m, url, body)).status, `${m} ${url}`).toBe(403)
  expect((await call(coach, 'PUT', `${a.url}/workouts/${w.id}/feedback`, { workout: feedback, items: {} })).status).toBe(403)
  const me = (await ok(a.token, 'GET', '/api/me')).athlete
  expect(me).not.toHaveProperty('coachNotes')
  expect(me).not.toHaveProperty('priceCents')
})

test('un autre coach n’a pas accès à l’athlète', async () => {
  const a = await athlete('a')
  const { id } = db.run("INSERT INTO users (role, name, email) VALUES ('coach', 'Autre', 'autre@example.com')")
  expect((await call(issueToken(db, id), 'GET', a.url)).status).toBe(404)
})

test('une semaine en brouillon reste invisible, puis sa publication prévient l’athlète', async () => {
  const a = await athlete('a')
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout())
  await ok(coach, 'PUT', `${a.url}/weeks/${monday}`, { ...emptyWeekPlan(), instructions: 'secret' })
  const range = `from=${monday}&to=${addDays(monday, 6)}`
  expect(await ok(a.token, 'GET', `${a.url}/workouts?${range}`)).toEqual([])
  expect((await call(a.token, 'GET', `${a.url}/workouts/${w.id}`)).status).toBe(404)
  expect((await ok(a.token, 'GET', `${a.url}/weeks?${range}`))[0].plan.instructions).toBe('')
  expect(await ok(a.token, 'GET', '/api/notifications')).toEqual([])
  await publish(a.url)
  expect(await ok(a.token, 'GET', `${a.url}/workouts?${range}`)).toHaveLength(1)
  expect((await ok(a.token, 'GET', '/api/notifications'))[0].kind).toBe('week')
})

test('le retour n’écrase jamais le prévu, et une modification du coach garde le retour', async () => {
  const a = await athlete('a')
  await publish(a.url)
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout())
  const [first, second] = w.items
  await ok(a.token, 'PUT', `${a.url}/workouts/${w.id}/feedback`, { workout: feedback, items: { [first.id]: itemFb, 99999: itemFb } })
  let now = await ok(coach, 'GET', `${a.url}/workouts/${w.id}`)
  expect(now.items[0]).toMatchObject({ load: '', effort: 'RER 3', feedback: itemFb })
  expect(now.feedback).toMatchObject({ rpe: 7, seen: false })
  const setLog = [{ done: true, reps: 8, load: 7.5, right: { reps: 8, load: 9 }, rpe: 8 }, { done: false, reps: 8, load: null, right: null }]
  const detailed = await ok(a.token, 'PUT', `${a.url}/workouts/${w.id}/feedback`, { workout: null, items: { [first.id]: { ...itemFb, setLog } } })
  expect(detailed.items[0].feedback.setLog).toEqual(setLog)

  // Réordonner, modifier et ajouter : le retour suit sa ligne
  const edited = workout({ items: [{ ...item('NOUVEAU') }, { ...item('FONDATION', { sets: '6' }), id: first.id }] })
  now = await ok(coach, 'PUT', `${a.url}/workouts/${w.id}`, edited)
  expect(now.items.map((i: any) => [i.name, i.sets, i.feedback?.load ?? null])).toEqual([['NOUVEAU', '5', null], ['FONDATION', '6', '+7 kg']])
  expect(now.items.some((i: any) => i.id === second.id)).toBe(false)

  // Retirer une ligne remplie ou supprimer la séance est refusé, sans modification partielle
  expect((await call(coach, 'PUT', `${a.url}/workouts/${w.id}`, workout({ title: 'X', items: [] }))).status).toBe(409)
  expect((await ok(coach, 'GET', `${a.url}/workouts/${w.id}`)).title).toBe('Séance 1')
  expect((await call(coach, 'DELETE', `${a.url}/workouts/${w.id}`)).status).toBe(409)
})

test('dupliquer un cycle copie le prévu sans les retours, en brouillon', async () => {
  const a = await athlete('a')
  await publish(a.url)
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout({ date: addDays(monday, 2) }))
  await ok(coach, 'POST', `${a.url}/workouts`, workout({ date: addDays(monday, 9), title: 'Séance 2' }))
  await ok(a.token, 'PUT', `${a.url}/workouts/${w.id}/feedback`, { workout: feedback, items: { [w.items[0].id]: itemFb } })
  expect((await call(coach, 'POST', `${a.url}/weeks/${monday}/duplicate`, { to: addDays(monday, 7), count: 2 })).status).toBe(400)
  expect(await ok(coach, 'POST', `${a.url}/weeks/${monday}/duplicate`, { to: addDays(monday, 14), count: 2 })).toEqual({ copied: 2 })
  const copy = await ok(coach, 'GET', `${a.url}/workouts?from=${addDays(monday, 14)}&to=${addDays(monday, 27)}`)
  expect(copy.map((c: any) => c.date)).toEqual([addDays(monday, 16), addDays(monday, 23)])
  expect(copy[0]).toMatchObject({ feedback: null })
  expect(copy[0].items.map((i: any) => i.feedback)).toEqual([null, null])
  expect(await ok(a.token, 'GET', `${a.url}/workouts?from=${addDays(monday, 14)}&to=${addDays(monday, 27)}`)).toEqual([])
})

test('un déplacement proposé n’est appliqué qu’après accord du coach', async () => {
  const a = await athlete('a')
  await publish(a.url)
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout())
  const to = addDays(monday, 3)
  await ok(a.token, 'POST', `${a.url}/moves`, { workoutId: w.id, toDate: to, toSlot: 'Matin', reason: 'réunion' })
  expect((await ok(a.token, 'GET', `${a.url}/workouts/${w.id}`)).date).toBe(monday)
  const [m] = await ok(coach, 'GET', '/api/moves')
  expect((await call(a.token, 'POST', `/api/moves/${m.id}/decision`, { accept: true })).status).toBe(403)
  await ok(coach, 'POST', `/api/moves/${m.id}/decision`, { accept: true })
  expect(await ok(a.token, 'GET', `${a.url}/workouts/${w.id}`)).toMatchObject({ date: to, slot: 'Matin' })
  expect((await call(coach, 'POST', `/api/moves/${m.id}/decision`, { accept: false })).status).toBe(409)
})

test('accès limité et compte désactivé', async () => {
  const a = await athlete('a')
  await ok(coach, 'PATCH', a.url, { access: 'limited' })
  expect(await call(a.token, 'GET', `${a.url}/workouts?from=${monday}&to=${monday}`)).toMatchObject({ status: 403, body: { code: 'limited' } })
  await ok(a.token, 'GET', `${a.url}/messages`)
  await ok(coach, 'PATCH', a.url, { active: false })
  expect((await call(a.token, 'GET', '/api/me')).status).toBe(401)
})

test('supprimer un athlète efface tout ce qui le concerne, et rien d’autre', async () => {
  const a = await athlete('a')
  const b = await athlete('b')
  for (const x of [a, b]) {
    await publish(x.url)
    const w = await ok(coach, 'POST', `${x.url}/workouts`, workout())
    await ok(x.token, 'PUT', `${x.url}/workouts/${w.id}/feedback`, { workout: feedback, items: { [w.items[0].id]: itemFb } })
    await ok(x.token, 'POST', `${x.url}/messages`, { text: 'Bonjour', workoutId: w.id })
    await ok(x.token, 'POST', `${x.url}/moves`, { workoutId: (await ok(coach, 'POST', `${x.url}/workouts`, workout())).id, toDate: addDays(monday, 1), toSlot: 'Soir', reason: '' })
    await ok(coach, 'POST', `${x.url}/payments`, { label: 'Mois', amountCents: 5000, due: monday, status: 'pending', paidAt: null })
  }
  const tables = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map(t => t.name as string)
  const counts = () => Object.fromEntries(tables.map(t => [t, db.get(`SELECT COUNT(*) AS n FROM ${t}`)!.n as number]))
  const before = counts()
  expect((await call(a.token, 'DELETE', a.url)).status).toBe(403)
  expect((await call(b.token, 'DELETE', a.url)).status).toBe(404)
  expect(counts()).toEqual(before)

  await ok(coach, 'DELETE', a.url)
  // Les deux athlètes avaient les mêmes données : il en reste exactement la moitié, plus le compte et la session du coach.
  const coachOwn: Record<string, number> = { users: 1, tokens: 1 }
  for (const t of tables) expect(counts()[t], t).toBe((before[t]! + (coachOwn[t] ?? 0)) / 2)
  expect((await call(a.token, 'GET', '/api/me')).status).toBe(401)
  expect((await call(coach, 'DELETE', a.url)).status).toBe(404)
  expect((await ok(coach, 'GET', '/api/athletes')).map((x: any) => x.id)).toEqual([b.id])
  expect((await ok(coach, 'GET', '/api/notifications')).every((n: any) => n.athleteId === b.id)).toBe(true)
  await ok(coach, 'GET', '/api/dashboard')
  // Son adresse e-mail peut resservir.
  await athlete('a')
})

test('règlement payé : échéance suivante créée une seule fois, rappels sans doublon', async () => {
  const a = await athlete('a')
  await ok(coach, 'PATCH', a.url, { plan: 'Mensuelle', priceCents: 9000 })
  const due = addDays(todayIso(), -2)
  const p = { label: 'Janvier', amountCents: 9000, due, status: 'pending', paidAt: null }
  await ok(coach, 'POST', `${a.url}/payments`, p)
  paymentReminders(db)
  paymentReminders(db)
  expect((await ok(a.token, 'GET', '/api/notifications')).filter((n: any) => n.kind === 'payment')).toHaveLength(1)
  let [row] = await ok(coach, 'GET', '/api/payments')
  expect(row.status).toBe('overdue')
  await ok(coach, 'PUT', `${a.url}/payments/${row.id}`, { ...p, status: 'paid' })
  await ok(coach, 'PUT', `${a.url}/payments/${row.id}`, { ...p, status: 'pending' })
  await ok(coach, 'PUT', `${a.url}/payments/${row.id}`, { ...p, status: 'paid' })
  const list = await ok(coach, 'GET', '/api/payments')
  expect(list.map((x: any) => [x.due, x.status])).toEqual([[addMonths(due, 1), 'pending'], [due, 'paid']])
  expect((await ok(coach, 'GET', '/api/dashboard')).finance).toEqual({ activeAthletes: 1, receivedMonthCents: 9000, pendingCents: 9000, overdueCents: 0 })
})

test('tableau de bord : retours, fatigue, retards et semaines à préparer', async () => {
  const a = await athlete('a')
  const last = addDays(monday, -7)
  await publish(a.url, last)
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout({ date: addDays(last, 6) }))
  await ok(coach, 'POST', `${a.url}/workouts`, workout({ date: addDays(last, 5), title: 'Oubliée' }))
  await ok(a.token, 'PUT', `${a.url}/workouts/${w.id}/feedback`, { workout: { ...feedback, pain: 'coude' }, items: {} })
  let d = await ok(coach, 'GET', '/api/dashboard')
  expect(d.toReview).toHaveLength(1)
  expect(d.tired[0].reason).toBe('Gêne : coude')
  expect(d.late.map((x: any) => x.title)).toEqual(['Oubliée'])
  expect(d.unpublished.map((x: any) => x.monday)).toEqual([monday, addDays(monday, 7)])
  await ok(coach, 'POST', `${a.url}/workouts/${w.id}/seen`)
  d = await ok(coach, 'GET', '/api/dashboard')
  expect(d.toReview).toHaveLength(0)
})

test('les saisies incorrectes sont refusées', async () => {
  const a = await athlete('a')
  expect((await call(coach, 'POST', `${a.url}/workouts`, workout({ date: '2026-02-31' }))).status).toBe(400)
  expect((await call(coach, 'POST', `${a.url}/workouts`, workout({ items: [item('X', { videoUrl: 'javascript:alert(1)' })] }))).status).toBe(400)
  expect((await call(coach, 'PUT', `${a.url}/weeks/${addDays(monday, 1)}`, emptyWeekPlan())).status).toBe(400)
})

test('import de la banque : titres ignorés, colonnes dans le désordre, mise à jour sans doublon', async () => {
  const wb = new ExcelJS.Workbook()
  const s = wb.addWorksheet('RECHERCHE RAPIDE')
  s.getCell('A9').value = 'Doigts : force'
  s.getCell('B9').value = 'Fondation'
  s.getCell('E9').value = 'Poutre'
  const d = wb.addWorksheet('DOIGT')
  d.addRow(['EXERCICE', 'OBJECTIF / QUALITÉ', 'DESCRIPTION', 'CONSIGNE', 'MODALITÉS', 'FICHE DÉTAILLÉE'])
  d.addRow(['FORCE DE BASE'])
  d.addRow(['FONDATION', 'Force', 'desc', 'cons', '6 séries × 30 s — R : 3 min', { text: 'Ouvrir', hyperlink: 'https://example.com/f' }])
  const inv = wb.addWorksheet('INVENTAIRE FICHES')
  inv.getRow(5).values = ['DOIGT', 'FONDATION', 'Existante', 'BASE.docx']
  const r = wb.addWorksheet('RENFO')
  r.addRow(['EXERCICE', 'VIDÉO', 'OBJECTIF', 'DESCRIPTION'])
  r.addRow(['TRX', { formula: 'HYPERLINK("https://youtu.be/x","Voir")', result: 'Voir' }, '', 'desc'])
  const list = parseBank(Buffer.from(await wb.xlsx.writeBuffer()))
  expect(list).toHaveLength(2)
  expect(list[0]).toMatchObject({ name: 'FONDATION', zone: 'Doigts : force', material: 'Poutre', sheetUrl: 'https://example.com/f', sheetFile: 'BASE.docx', timer: { work: 30, sets: 6, restSets: 180 } })
  expect(list[1]).toMatchObject({ videoUrl: 'https://youtu.be/x' })
  expect(importBank(db, list)).toEqual({ added: 2, updated: 0 })
  expect(importBank(db, list)).toEqual({ added: 0, updated: 2 })
  importBank(db, list.map(e => ({ ...e, zone: '', material: '', videoUrl: '', sheetUrl: '' })))
  const [fondation, trx] = await ok(coach, 'GET', '/api/exercises')
  expect(fondation).toMatchObject({ zone: 'Doigts : force', material: 'Poutre', sheetUrl: 'https://example.com/f' })
  expect(trx).toMatchObject({ videoUrl: 'https://youtu.be/x' })
})

test('fiches : enregistrées en lot, lues par l’athlète dans ses séances, jamais perdues', async () => {
  const a = await athlete('a')
  await publish(a.url)
  const body = { category: 'DOIGT', name: 'FONDATION', objective: '', description: '', instructions: '', modalities: '', intensity: '', progression: '', zone: '', material: '', videoUrl: '', sheetUrl: '', timer: null }
  const { id } = await ok(coach, 'POST', '/api/exercises', body)
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout({ items: [item('FONDATION', { exerciseId: id }), item('LIBRE')] }))
  expect(await ok(coach, 'POST', '/api/exercises/sheets', { sheets: [{ id, sheet: 'OBJECTIF' }, { id: 999, sheet: 'x' }] })).toEqual({ saved: 1 })
  expect((await call(a.token, 'POST', '/api/exercises/sheets', { sheets: [] })).status).toBe(403)
  expect((await call(a.token, 'GET', `/api/exercises/${id}`)).status).toBe(403)
  const seen = async () => (await ok(a.token, 'GET', `${a.url}/workouts/${w.id}`)).items.map((i: any) => i.sheet)
  expect(await seen()).toEqual(['OBJECTIF', ''])
  const [listed] = await ok(coach, 'GET', '/api/exercises')
  expect(listed).toMatchObject({ hasSheet: true })
  expect(listed).not.toHaveProperty('sheet')
  // Une ancienne appli enregistre sans la fiche, puis la banque est réimportée.
  await ok(coach, 'PUT', `/api/exercises/${id}`, body)
  importBank(db, [{ ...body, sheetFile: 'F.docx' }])
  expect(await ok(coach, 'GET', `/api/exercises/${id}`)).toMatchObject({ sheet: 'OBJECTIF', sheetFile: 'F.docx' })
  await ok(coach, 'PUT', `/api/exercises/${id}`, { ...body, sheet: 'CORRIGÉ' })
  expect(await seen()).toEqual(['CORRIGÉ', ''])
  // La copie d'une séance suit toujours la banque : le texte n'est pas recopié.
  await ok(coach, 'POST', `${a.url}/workouts/${w.id}/duplicate`, { date: monday, slot: 'Midi' })
  expect(db.all('SELECT data FROM items').some(r => r.data.includes('CORRIGÉ'))).toBe(false)
})

test('déplacer un exercice et copier une séance vers un autre athlète', async () => {
  const a = await athlete('a')
  const b = await athlete('b')
  const w1 = await ok(coach, 'POST', `${a.url}/workouts`, workout())
  const w2 = await ok(coach, 'POST', `${a.url}/workouts`, workout({ date: addDays(monday, 1), items: [item('LIFT')] }))
  await ok(coach, 'POST', `${a.url}/workouts/${w1.id}/items/${w1.items[0].id}/move`, { workoutId: w2.id })
  expect((await ok(coach, 'GET', `${a.url}/workouts/${w2.id}`)).items.map((i: any) => i.name)).toEqual(['LIFT', 'FONDATION'])
  const { id } = await ok(coach, 'POST', `${a.url}/workouts/${w2.id}/duplicate`, { date: monday, slot: 'Midi', athleteId: b.id })
  expect((await ok(coach, 'GET', `${b.url}/workouts/${id}`)).items).toHaveLength(2)
  const other = await ok(coach, 'POST', `${b.url}/workouts`, workout())
  expect((await call(coach, 'POST', `${a.url}/workouts/${w2.id}/items/${w1.items[0].id}/move`, { workoutId: other.id })).status).toBe(404)
})

test('notifications appli fermée : regroupées, au bon téléphone, coupées à la déconnexion', async () => {
  const a = await athlete('Lea')
  const phone = 'telephone-de-lea:0123456789'
  await ok(a.token, 'POST', '/api/devices', { token: phone })
  const out: (PushMessage & { token: string })[] = []
  const send: Send = async (token, m) => { out.push({ token, ...m }); return 'sent' }
  const noon = new Date(); noon.setHours(12, 0, 0, 0)
  const at = (minutes: number) => new Date(noon.getTime() + minutes * 60_000)
  const pass = async (now: Date, s = send) => { out.length = 0; await pushPending(db, s, now); return out.map(m => m.body) }
  const stamp = () => db.run('UPDATE notifications SET at = ? WHERE pushed = 0', noon.toISOString())

  await ok(coach, 'POST', `${a.url}/messages`, { text: 'Bravo : belle séance, repose ton doigt', workoutId: null })
  stamp()
  await expect(pushPending(db, async () => { throw new Error('panne') }, noon)).rejects.toThrow('panne')
  expect(await pass(noon)).toEqual(['Coach t’a écrit.'])
  expect(out[0]).toMatchObject({ token: phone, title: 'Nouveau message', data: { kind: 'message' } })
  expect(await pass(noon)).toEqual([])

  // Plusieurs séances modifiées d'affilée : une seule notification, une fois le coach au calme.
  await publish(a.url)
  await ok(coach, 'POST', `${a.url}/workouts`, workout())
  await ok(coach, 'POST', `${a.url}/workouts`, workout({ title: 'Séance 2' }))
  stamp()
  expect(await pass(at(1))).toEqual([expect.stringContaining('Ton programme de la semaine')])
  expect(await pass(at(3))).toEqual(['Ton coach a fait 2 changements dans ton programme.'])

  // Rappel de règlement : jamais la nuit.
  await ok(coach, 'POST', `${a.url}/payments`, { label: 'Janvier', amountCents: 6000, due: todayIso(), status: 'pending', paidAt: null })
  paymentReminders(db)
  stamp()
  expect(await pass(at(11 * 60))).toEqual([])
  expect(await pass(at(20 * 60 + 1))).toEqual([expect.stringContaining('Janvier')])

  // Une notification déjà lue ou trop ancienne ne part plus.
  await ok(coach, 'POST', `${a.url}/messages`, { text: 'lu', workoutId: null })
  await ok(a.token, 'POST', '/api/notifications/read')
  expect(await pass(new Date())).toEqual([])
  await ok(coach, 'POST', `${a.url}/messages`, { text: 'vieux', workoutId: null })
  expect(await pass(new Date(Date.now() + 25 * 3_600_000))).toEqual([])

  // Le même téléphone passe à un autre compte : l'ancien ne reçoit plus rien.
  const b = await athlete('Tom')
  await ok(b.token, 'POST', '/api/devices', { token: phone })
  await ok(coach, 'POST', `${a.url}/messages`, { text: 'pour Léa', workoutId: null })
  await ok(coach, 'POST', `${b.url}/messages`, { text: 'pour Tom', workoutId: null })
  await pass(new Date())
  expect(out).toMatchObject([{ token: phone, data: { athleteId: String(b.id) } }])
  await ok(b.token, 'POST', '/api/logout')
  expect(db.all('SELECT * FROM push_devices')).toEqual([])

  // Appli désinstallée : le téléphone est oublié.
  await ok(a.token, 'POST', '/api/devices', { token: phone })
  await ok(coach, 'POST', `${a.url}/messages`, { text: 'absent', workoutId: null })
  await pushPending(db, async () => 'gone')
  expect(db.all('SELECT * FROM push_devices')).toEqual([])
  expect((await call(a.token, 'POST', '/api/devices', { token: 'x y' })).status).toBe(400)
})

test('Firebase : jeton signé réutilisé, réponses interprétées', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
  const answers: [number, unknown][] = []
  let logins = 0
  const request = (async (url: string, init: RequestInit) => {
    if (url.includes('oauth2')) {
      logins++
      const [h, p, s] = (init.body as URLSearchParams).get('assertion')!.split('.') as [string, string, string]
      expect(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, s, 'base64url')).toBe(true)
      return Response.json({ access_token: 'acces', expires_in: 3600 })
    }
    expect(url).toBe('https://fcm.googleapis.com/v1/projects/essai/messages:send')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer acces' })
    const [status, body] = answers.shift()!
    return Response.json(body, { status })
  }) as typeof fetch
  const send = firebase({ project_id: 'essai', client_email: 'x@essai', private_key: privateKey }, () => {}, request)
  const m = { title: 't', body: 'b', tag: 'g', data: {} }
  const error = (code: string) => ({ error: { status: 'X', message: '', details: [{ errorCode: code }] } })
  answers.push([200, { name: 'ok' }], [404, error('UNREGISTERED')], [400, error('INVALID_ARGUMENT')], [503, error('UNAVAILABLE')])
  expect(await send('a', m)).toBe('sent')
  expect(await send('a', m)).toBe('gone')
  expect(await send('a', m)).toBe('rejected')
  await expect(send('a', m)).rejects.toThrow('503')
  expect(logins).toBe(1)
})

/** Faux Stripe : mêmes adresses et mêmes champs que la vraie API. */
function fakeStripe() {
  const sessions = new Map<string, any>()
  const state = { sessions, down: false, status: 0, active: ['card', 'paypal', 'sepa_debit', 'link'], last: () => [...sessions.values()].at(-1)! }
  const http = (async (url: string, init: RequestInit) => {
    if (state.down) throw new Error('réseau')
    await new Promise(r => setTimeout(r, 2))
    const id = new URL(url).pathname.split('/')[4]
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
    if (state.status) return reply({ error: { type: 'x' } }, state.status)
    if (url.includes('/v1/payment_intents')) return reply({ data: [] })
    if (!id) {
      const f = Object.fromEntries(init.body as URLSearchParams)
      const s = { id: `cs_test_${sessions.size + 1}`, url: 'https://checkout.stripe.com/c/pay/x', status: 'open', payment_status: 'unpaid', payment_intent: null, amount_total: Number(f['line_items[0][price_data][unit_amount]']), form: f,
        payment_method_types: state.active.filter(t => Object.entries(f).some(([k, v]) => k.startsWith('allowed_payment_method_types') && v === t)) }
      sessions.set(s.id, s)
      return reply(s)
    }
    const s = sessions.get(id)
    if (!s) return reply({ error: { code: 'resource_missing' } }, 404)
    if (url.endsWith('/expire')) {
      if (s.status !== 'open') return reply({ error: { type: 'invalid_request_error' } }, 400)
      s.status = 'expired'
    }
    return reply(s)
  }) as typeof fetch
  return Object.assign(state, { http })
}
async function payable() {
  const fake = fakeStripe()
  app = buildApp(db, { http: fake.http })
  await ok(coach, 'PUT', '/api/payments/online', { key: 'rk_test_x', enabled: true, methods: ['card', 'paypal', 'sepa'] })
  const a = await athlete('a')
  await ok(coach, 'PATCH', a.url, { plan: 'Mensuelle', priceCents: 9000 })
  const p = { label: 'Janvier', amountCents: 9000, due: addDays(todayIso(), -2), status: 'pending', paidAt: null }
  await ok(coach, 'POST', `${a.url}/payments`, p)
  const list = () => ok(a.token, 'GET', `${a.url}/payments`)
  const [{ id }] = await list()
  return { fake, a, p, list, one: `${a.url}/payments/${id}`, pay: (native = false) => call(a.token, 'POST', `${a.url}/payments/${id}/checkout`, { native }) }
}
const offered = (s: any) => Object.keys(s.form).filter(k => k.startsWith('allowed_payment_method_types')).map(k => s.form[k])
const paidOnline = { status: 'complete', payment_status: 'paid' }

test('paiement en ligne : désactivé sans clé, réservé à l’athlète concerné', async () => {
  const a = await athlete('sans')
  expect(await ok(coach, 'GET', '/api/payments/online')).toEqual({ mode: null, enabled: false, methods: [], available: [] })
  await ok(coach, 'POST', `${a.url}/payments`, { label: 'X', amountCents: 9000, due: monday, status: 'pending', paidAt: null })
  const [row] = await ok(a.token, 'GET', `${a.url}/payments`)
  expect(row.payable).toBe(false)
  expect((await call(a.token, 'POST', `${a.url}/payments/${row.id}/checkout`, { native: false })).status).toBe(409)
  const { one, pay } = await payable()
  const b = await athlete('b')
  expect((await call(b.token, 'POST', `${one}/checkout`, { native: false })).status).toBe(404)
  expect((await call(b.token, 'POST', `${b.url}/payments/${row.id}/checkout`, { native: false })).status).toBe(404)
  expect((await call(coach, 'POST', `${one}/checkout`, { native: false })).status).toBe(403)
  expect((await pay()).body.url).toContain('checkout.stripe.com')
})

test('paiement en ligne confirmé : payé une seule fois, coach prévenu, échéance suivante créée', async () => {
  const { fake, a, p, list, pay } = await payable()
  await pay(true)
  expect(fake.last().form).toMatchObject({ mode: 'payment', customer_email: 'a@example.com', 'line_items[0][price_data][currency]': 'eur', 'line_items[0][price_data][unit_amount]': '9000' })
  expect(offered(fake.last())).toEqual(['card', 'paypal', 'sepa_debit'])
  expect(fake.last().form.success_url).toMatch(/\/paiement\/retour$/)
  expect((await list())[0]).toMatchObject({ status: 'overdue', online: null, payable: true })
  Object.assign(fake.last(), paidOnline)
  await Promise.all([syncCheckouts(db, fake.http), syncCheckouts(db, fake.http), list()])
  expect((await list()).map((x: any) => [x.due, x.status, x.online, x.payable])).toEqual([[addMonths(p.due, 1), 'pending', null, true], [p.due, 'paid', 'paid', false]])
  const got = (await ok(coach, 'GET', '/api/notifications')).filter((n: any) => n.kind === 'payment')
  expect(got).toHaveLength(1)
  expect(got[0]).toMatchObject({ athleteId: a.id })
  expect((await pay()).status).toBe(409)
})

test('prélèvement : en cours, sans rappel ni second paiement, puis refusé', async () => {
  const { fake, a, list, pay, one } = await payable()
  await pay()
  Object.assign(fake.last(), { status: 'complete', payment_intent: { status: 'processing' } })
  expect((await list())[0]).toMatchObject({ status: 'pending', online: 'processing', payable: false })
  paymentReminders(db)
  expect(await ok(a.token, 'GET', '/api/notifications')).toHaveLength(0)
  expect((await pay()).status).toBe(409)
  expect((await call(coach, 'DELETE', one)).status).toBe(409)
  fake.last().payment_intent.status = 'requires_payment_method'
  expect((await list())[0]).toMatchObject({ status: 'overdue', online: null, payable: true })
  expect((await ok(a.token, 'GET', '/api/notifications'))[0].text).toContain('refusé')
})

test('deux appuis ou un changement du coach ne laissent jamais deux paiements possibles', async () => {
  const { fake, p, pay, one, list } = await payable()
  await Promise.all([pay(), pay()])
  const open = () => [...fake.sessions.values()].filter(s => s.status === 'open')
  expect(open()).toHaveLength(1)
  await ok(coach, 'PUT', one, { ...p, amountCents: 8000 })
  expect(open()).toHaveLength(0)
  await pay()
  expect(open()[0].amount_total).toBe(8000)
  // Payé pendant que le coach modifie : le paiement gagne.
  Object.assign(fake.last(), paidOnline)
  expect((await call(coach, 'PUT', one, { ...p, status: 'pending' })).status).toBe(409)
  expect((await list()).at(-1).status).toBe('paid')
})

test('Stripe injoignable : les règlements restent lisibles, rien n’est modifié', async () => {
  const { fake, p, pay, one, list } = await payable()
  await pay()
  fake.down = true
  expect(await list()).toHaveLength(1)
  expect((await call(coach, 'PUT', one, { ...p, status: 'paid' })).status).toBe(502)
  fake.down = false
  fake.sessions.clear()
  expect((await list())[0]).toMatchObject({ status: 'overdue', payable: true })
})

test('réglages : clé vérifiée et jamais renvoyée, choix général et par athlète', async () => {
  const { fake, a, pay, list } = await payable()
  const url = '/api/payments/online'
  const base = { enabled: true, methods: ['card', 'paypal'] }
  expect((await call(a.token, 'GET', url)).status).toBe(403)
  expect((await call(a.token, 'PUT', url, base)).status).toBe(403)
  for (const key of ['sk_live_x', 'pk_test_x', 'n’importe quoi']) expect((await call(coach, 'PUT', url, { ...base, key })).status).toBe(400)
  fake.status = 401
  expect((await call(coach, 'PUT', url, { ...base, key: 'rk_live_y' })).body.error).toContain('refuse cette clé')
  fake.status = 0
  // PayPal coché mais pas activé chez Stripe : signalé au coach, pas proposé à l'athlète.
  fake.active = ['card', 'sepa_debit']
  expect(await ok(coach, 'PUT', url, base)).toEqual({ ...base, mode: 'test', available: ['card', 'sepa'] })
  expect(JSON.stringify(await ok(coach, 'GET', url))).not.toContain('rk_')
  await pay()
  expect(offered(fake.last())).toEqual(['card'])

  // Exception pour un athlète : sa page déjà ouverte est fermée, le réglage général ne le touche plus.
  await ok(coach, 'PATCH', a.url, { payMethods: ['sepa'] })
  expect(fake.last().status).toBe('expired')
  expect(await ok(a.token, 'GET', a.url)).not.toHaveProperty('payMethods')
  await pay()
  expect(offered(fake.last())).toEqual(['sepa_debit'])
  await ok(coach, 'PATCH', a.url, { payMethods: [] })
  expect((await list())[0].payable).toBe(false)
  expect((await pay()).status).toBe(409)
  await ok(coach, 'PATCH', a.url, { payMethods: null })
  expect((await list())[0].payable).toBe(true)

  // Tout désactiver marche même si Stripe ne répond plus.
  fake.down = true
  await ok(coach, 'PUT', url, { ...base, enabled: false })
  expect((await list())[0].payable).toBe(false)
})

test('la clé reste tant qu’un prélèvement attend la réponse de la banque', async () => {
  const { fake, pay, list } = await payable()
  const url = '/api/payments/online'
  await pay()
  Object.assign(fake.last(), { status: 'complete', payment_intent: { status: 'processing' } })
  await list()
  expect((await call(coach, 'DELETE', url)).status).toBe(409)
  await ok(coach, 'PUT', url, { enabled: false, methods: [] })
  Object.assign(fake.last(), paidOnline)
  expect((await list()).at(-1).status).toBe('paid')
  await ok(coach, 'DELETE', url)
  expect((await ok(coach, 'GET', url)).mode).toBe(null)
})

test('supprimer un athlète : page de paiement fermée, refus si de l’argent est en route', async () => {
  const { fake, a, pay } = await payable()
  await pay()
  fake.down = true
  expect((await call(coach, 'DELETE', a.url)).status).toBe(502)
  fake.down = false
  Object.assign(fake.last(), { status: 'complete', payment_intent: { status: 'processing' } })
  expect((await call(coach, 'DELETE', a.url)).body.error).toContain('prélèvement')
  Object.assign(fake.last(), paidOnline)
  // Le coach apprend d'abord qu'il vient d'être payé ; sa deuxième demande passe.
  expect((await call(coach, 'DELETE', a.url)).body.error).toContain('vient de payer')
  await ok(coach, 'DELETE', a.url)
})

test('supprimer un athlète ferme sa page de paiement encore ouverte', async () => {
  const { fake, a, pay } = await payable()
  await pay()
  await ok(coach, 'DELETE', a.url)
  expect(fake.last().status).toBe('expired')
})

test('RPE prévu : enregistré, copié avec la séance et conservé par une ancienne appli', async () => {
  const a = await athlete('a')
  const w = await ok(coach, 'POST', `${a.url}/workouts`, workout({ plannedRpe: 7.5 }))
  expect(w.plannedRpe).toBe(7.5)
  expect((await ok(coach, 'PUT', `${a.url}/workouts/${w.id}`, workout())).plannedRpe).toBe(7.5)
  const copy = await ok(coach, 'POST', `${a.url}/workouts/${w.id}/duplicate`, { date: addDays(monday, 1), slot: 'Soir' })
  expect((await ok(coach, 'GET', `${a.url}/workouts/${copy.id}`)).plannedRpe).toBe(7.5)
  expect((await ok(coach, 'PUT', `${a.url}/workouts/${w.id}`, workout({ plannedRpe: null }))).plannedRpe).toBeNull()
  expect((await call(coach, 'PUT', `${a.url}/workouts/${w.id}`, workout({ plannedRpe: 11 }))).status).toBe(400)
  expect((await ok(coach, 'POST', `${a.url}/workouts`, workout())).plannedRpe).toBeNull()
})
