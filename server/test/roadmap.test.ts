import { beforeEach, expect, test } from 'vitest'
import ExcelJS from 'exceljs'
import { buildApp } from '../src/app.ts'
import { issueToken } from '../src/auth.ts'
import { Db } from '../src/db.ts'

// Feuille entièrement inventée : le dépôt est public, aucune donnée d'athlète ici.
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`)
const DAY_COLS = ['C', 'E', 'G', 'I', 'K', 'N', 'Q']

async function workbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const a = wb.addWorksheet('ATHLETE')
  const put = (s: ExcelJS.Worksheet, cells: Record<string, ExcelJS.CellValue>) => { for (const [k, v] of Object.entries(cells)) s.getCell(k).value = v }
  put(a, {
    A5: ' 👤 Nom', B5: 'Martin', A6: ' 👤 Prénom', B6: 'Zoé', F16: 'Voie max actuel', G16: '7a', M13: 'Echéance', N13: utc('2026-06-01'),
    M15: 'Échéances intermédiaires', P15: 'Date', M16: 'Stage', P16: utc('2026-03-01'), T12: 'Séances réalisables / semaine', U12: 3, T18: 'Après-midi', V18: true, T19: 'Soir', U19: false,
    A25: 'Spray Wall', B25: true, C24: 'Elastiques', D24: false, F27: 'Stress / charge mentale', G27: 'Énorme', A36: 'MES REPÈRES D’ENTRAÎNEMENT',
  })
  const p = wb.addWorksheet('PLANNIF')
  put(p, {
    A1: 'Début de planification (lundi)', B1: utc('2026-01-05'), C1: 'ACCUMULATION', A2: '🗓 Macro', A3: '🔄 Cycle', C3: '💪 Force', D3: '💪 Force',
    A5: '📅 Début de semaine', C5: utc('2026-01-05'), D5: utc('2026-01-12'), A7: '📌 Semaine', C7: 'S1', D7: 'S2', E7: 'S3', A8: '📊 Microcycle', C8: 'DÉCH',
    A9: 'Dominante de séance', B9: 'Lundi', C9: '💪FORCE', C10: '😴REPOS', A25: 'Visibilité (manuelle)', C25: 'Affichée', D25: 'Masquée',
  })
  p.mergeCells('C1:D2')
  p.mergeCells('A9:A15')
  for (const n of [1, 2]) {
    const s = wb.addWorksheet(`S${n}`)
    put(s, { A5: 'Jour', A6: 'Dominante prévue', A7: '🌅 MATIN', A9: '🌞 MIDI', A11: 'APRÈS-MIDI', A13: '🌙 SOIR', A15: 'DISPONIBILITÉ DU JOUR', A17: 'QUALITÉ DU SOMMEIL' })
    DAY_COLS.forEach((c, i) => { s.getCell(`${c}5`).value = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'][i]! })
    ;['EXERCICE', 'VIDÉO', 'FICHE EXERCICE', '', 'CONSIGNES', '', 'MODALITÉS DE TRAVAIL', '', 'RER / RPE', 'SÉRIES', 'REPOS\nINTER-SÉRIES', 'REPOS\nINTER-EXERCICES', 'CHARGE UTILISÉE', 'RPE (0–10)', 'NOTES GRIMPEUR', '', 'COMMENTAIRES COACH']
      .forEach((h, i) => { if (h) s.getCell(21, 3 + i).value = h })
    s.getCell('A22').value = 'SÉANCE 1\n\n'
    s.mergeCells('A22:B28')
    s.getCell('A29').value = 'SÉANCE 2\n\n'
    s.mergeCells('A29:B35')
    put(s, { C22: 'EXO A', A51: '📝 CONSIGNES DE LA SEMAINE', I51: '⚠️ POINTS DE VIGILANCE', Q51: '📈 BILAN & SUITE', A52: 'Consigne', I52: 'Attention', A58: 'BILAN SÉANCE 1', A59: 'Statut', A60: 'Durée réelle (min)', A61: 'RPE global (0–10)', A62: 'Fatigue ressentie', A63: 'Gêne inhabituelle', A64: 'Commentaire global' })
  }
  put(wb.getWorksheet('S1')!, {
    E13: 'SEANCE 1', G11: 'Vélo', E15: '🙂 Normale', E17: '😴 Très réparateur',
    D22: 'https://youtu.be/x', E22: 'VOIR DOSSIER', I22: '5 × 10 s', M22: 1.5, O22: utc('2007-06-05'), P22: 7, Q22: 'Bien', S22: 'Bravo', C23: 'EXO INCONNU',
    C29: 'EXO B', P29: 4, C59: 'Adaptée', C60: 75, C61: 8, C62: 'Élevée', C63: 'Non', C64: 'Dur',
  })
  put(wb.getWorksheet('S2')!, { C11: 'SEANCE 1', E11: 'SÉANCE 2 (SEMAINE DERNIÈRE)' })
  const l = wb.addWorksheet('CHARGE')
  put(l, { A3: 'Première semaine du graphique', B3: 1, A7: 'SEMAINE', D7: 'PRÉVU · SÉANCE 1', F7: 'PRÉVU · SÉANCE 2', L7: 'CHARGE DE LA SEMAINE', A8: 'Semaine', D8: 'Durée (min)', E8: 'RPE', F8: 'Durée (min)', G8: 'RPE', A9: 'S1', D9: 90, E9: 7.5, F9: 60 })
  for (const range of ['A7:C7', 'D7:E7', 'F7:G7']) l.mergeCells(range)
  const t = wb.addWorksheet('TEST 1')
  put(t, { A1: '📅 Date', B2: 60, C1: '📝 Notes', D1: 'En forme', B7: 'Suspension semi-arqué', C7: 20, B27: 'Gainage', C27: 'Planche', E27: '🏅 niveau', C28: 30, E28: '⏱️ sec', B32: 'Repeaters 7s / 3s\n60% de la charge max', E32: '✍️ RÉSULTAT (nb reps)', C33: 48, E33: 25 })
  t.mergeCells('D1:F2')
  t.mergeCells('B27:B28')
  t.mergeCells('B32:B33')
  put(wb.addWorksheet('AGENDA'), { J5: 'DATE DÉBUT', J6: utc('2026-02-01'), L6: 'Compétition', M6: 'Coupe', N6: 'Disponible', J7: 'bientôt', M7: 'Flou' })
  return Buffer.from(await wb.xlsx.writeBuffer())
}

let db: Db
let app: ReturnType<typeof buildApp>
let coach: string
let athlete: string
let file: Buffer

const send = async (token: string, action: 'preview' | 'import', data: Buffer, choices?: unknown) => {
  const b = 'limite'
  const r = await app.inject({
    method: 'POST', url: `/api/athletes/2/roadmap/${action}`, headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/form-data; boundary=${b}` },
    payload: Buffer.concat([
      Buffer.from(choices === undefined ? '' : `--${b}\r\nContent-Disposition: form-data; name="choices"\r\n\r\n${JSON.stringify(choices)}\r\n`),
      Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="f.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`), data, Buffer.from(`\r\n--${b}--\r\n`),
    ]),
  })
  return { status: r.statusCode, body: r.json() }
}
const get = async (token: string, path: string) => (await app.inject({ method: 'GET', url: `/api/athletes/2${path}`, headers: { authorization: `Bearer ${token}` } })).json()
const RANGE = '?from=2026-01-01&to=2026-02-28'

beforeEach(async () => {
  db = new Db(':memory:')
  app = buildApp(db)
  db.run("INSERT INTO users (id, role, name, email) VALUES (1, 'coach', 'Coach', 'c@example.com'), (2, 'athlete', 'Zoé Martin', 'z@example.com')")
  db.run('INSERT INTO athletes (user_id, coach_id, start_date, profile, synthesis) VALUES (2, 1, ?, ?, ?)', '2026-02-20', JSON.stringify({ fields: { routeMax: '7b' }, equipment: [], availability: [] }), '{}')
  db.run('INSERT INTO exercises (category, name, key, data) VALUES (?, ?, ?, ?)', 'DOIGT', 'Exo A', 'EXO A', JSON.stringify({ description: 'De la banque', sheetUrl: 'https://example.com/a' }))
  coach = issueToken(db, 1)
  athlete = issueToken(db, 2)
  file = await workbook()
})

test('aperçu : dates déduites de l’agenda, doutes signalés, rien d’enregistré', async () => {
  const { status, body } = await send(coach, 'preview', file)
  expect(status, JSON.stringify(body)).toBe(200)
  expect(body).toMatchObject({ athleteName: 'Zoé Martin', sameName: true, plannedOnly: 0, events: 1 })
  expect(body.weeks.map((w: any) => [w.label, w.monday, w.published, w.exists])).toEqual([['S1', '2026-01-05', true, false], ['S2', '2026-01-12', false, false]])
  expect(body.weeks[0].sessions).toMatchObject([
    { key: 'S1-1', date: '2026-01-06', slot: 'Soir', dated: true, withFeedback: true, exercises: ['EXO A', 'EXO INCONNU'] },
    { key: 'S1-2', date: '2026-01-07', dated: false },
  ])
  expect(body.tests).toEqual([{ key: 'TEST 1', date: '2026-01-05', dated: false, results: 4, exists: false }])
  expect(body.warnings.join('\n')).toMatch(/5\/6\/7[\s\S]*TEST 1/)
  expect(body.warnings.some((w: string) => w.includes('Stress'))).toBe(true)
  expect(await get(coach, `/workouts${RANGE}`)).toEqual([])
})

test('import : prévu, retours, fiche et tests repris, sans notification ni doublon', async () => {
  const choices = { dates: { 'S1-2': '2026-01-09', 'TEST 1': '2026-01-03' }, skip: [] }
  const first = await send(coach, 'import', file, choices)
  expect(first, JSON.stringify(first.body)).toMatchObject({ status: 200, body: { weeks: 2, workouts: 3, tests: 1, events: 1 } })

  const seen = await get(athlete, `/workouts${RANGE}`)
  expect(seen.map((w: any) => w.date)).toEqual(['2026-01-06', '2026-01-09'])
  expect(seen[0]).toMatchObject({ slot: 'Soir', plannedMinutes: 90, plannedRpe: 7.5, feedback: { status: 'partial', minutes: 75, rpe: 8, fatigue: 'Élevée', pain: '', comment: 'Dur', seen: true } })
  expect(seen[0].items[0]).toMatchObject({
    name: 'EXO A', category: 'DOIGT', exerciseId: 1, description: 'De la banque', sheetUrl: 'https://example.com/a', videoUrl: 'https://youtu.be/x', restSets: '1,5',
    coachComment: 'Bravo', timer: { work: 10, sets: 5 }, feedback: { done: true, load: '5/6/7', rpe: 7, notes: 'Bien' },
  })
  expect(seen[0].items[1]).toMatchObject({ exerciseId: null, feedback: null })
  expect(seen[1]).toMatchObject({ plannedMinutes: 60, plannedRpe: null })
  expect(seen[1].feedback).toMatchObject({ status: 'done', rpe: null, minutes: null })
  expect(await get(coach, `/workouts${RANGE}`)).toHaveLength(3)

  const [week, next] = await get(coach, `/weeks${RANGE}`).then(l => l.filter((w: any) => ['2026-01-05', '2026-01-12'].includes(w.monday)))
  expect(week).toMatchObject({
    plan: { published: true, phase: 'ACCUMULATION', cycle: 'Force', microcycle: 'Décharge', instructions: 'Consigne', vigilance: 'Attention' },
    checkin: { days: [{}, { availability: 'Normale', sleep: 'Très réparateur' }, { constraints: 'Après-midi : Vélo' }, {}, {}, {}, {}] },
  })
  expect(week.plan.dominants.slice(0, 2)).toEqual(['Force', 'Repos'])
  expect(next.checkin.days[1].constraints).toContain('SEMAINE DERNIÈRE')

  const a = await get(coach, '')
  // La valeur saisie dans l'appli l'emporte sur celle de la feuille.
  expect(a.profile.fields).toMatchObject({ routeMax: '7b', goalDate: '2026-06-01', sessionsPossible: '3', milestones: 'Stage : 1 mars 2026' })
  expect(a).toMatchObject({ startDate: '2026-01-05', profile: { equipment: ['Spray wall'], availability: ['1-Après-midi'] } })
  expect(await get(coach, '/tests')).toMatchObject([{ date: '2026-01-03', weight: 60, notes: 'En forme', results: { halfCrimp: '20', coreLevel: 'Planche', coreTime: '30', repeaters60: '25' } }])
  expect(db.all('SELECT * FROM notifications')).toEqual([])

  const again = await send(coach, 'import', file, choices)
  expect(again.body).toEqual({ weeks: 0, workouts: 0, tests: 0, events: 0, profileFields: 0 })
})

test('import refusé à l’athlète, aux fichiers étrangers et aux dates fausses ; séance écartée', async () => {
  expect((await send(athlete, 'preview', file)).status).toBe(403)
  expect((await send(athlete, 'import', file)).status).toBe(403)
  expect((await send(coach, 'preview', Buffer.from('pas un classeur'))).status).toBe(400)
  const other = new ExcelJS.Workbook()
  other.addWorksheet('Feuil1').getCell('A1').value = 'x'
  expect((await send(coach, 'preview', Buffer.from(await other.xlsx.writeBuffer()))).body.error).toMatch(/feuille de route/)
  expect((await send(coach, 'import', file, { dates: { 'S1-1': '2026-02-31' } })).status).toBe(400)
  expect(db.all('SELECT * FROM workouts')).toEqual([])
  expect((await send(coach, 'import', file, { skip: ['S1-1', 'TEST 1'] })).body).toMatchObject({ workouts: 2, tests: 0 })
})
