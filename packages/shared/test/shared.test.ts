import { expect, test } from 'vitest'
import { addMonths, countsClimbs, dayIndex, doneVolume, exerciseTracking, guessTimer, hangTargets, kilos, leadingNumber, mondayOf, parseRest, plannedVolume, timerSteps, trainingLoad, weeklyLoad, type Week, type Workout, type WorkoutItem } from '../src/index.ts'

test('dates', () => {
  expect(mondayOf('2027-01-03')).toBe('2026-12-28')
  expect(dayIndex('2026-12-28')).toBe(0)
  expect(addMonths('2027-01-31', 1)).toBe('2027-02-28')
  expect(addMonths('2026-12-15', 1)).toBe('2027-01-15')
})

test('chrono deviné depuis les modalités de la banque', () => {
  expect(guessTimer('7 s ON / 3 s OFF × 18 • 5 séries • R : 4 min')).toEqual({ work: 7, rest: 3, reps: 18, sets: 5, restSets: 240 })
  expect(guessTimer('8 s ON / 4 s OFF × 4 • 1 à 3 séries • R : 3 à 5 min')).toEqual({ work: 8, rest: 4, reps: 4, sets: 1, restSets: 180 })
  expect(guessTimer('4 à 6 séries × 30 s — R : 3 min')).toMatchObject({ work: 30, sets: 4, restSets: 180 })
  expect(guessTimer('Contrôle : 3 × 8–12 rép. — RPE 6–7 — R : 1 min 30.')).toMatchObject({ work: 0, sets: 3, restSets: 90 })
  expect(guessTimer('45–60 min ; 2–3 blocs proches du max')).toBeNull()
  expect(guessTimer('3 × 20–30 s', '4', '1,5')).toMatchObject({ work: 20, sets: 4, restSets: 90 })
})

test('repos écrits à la main', () => {
  expect([parseRest('3 min'), parseRest('1 min 30'), parseRest('90 s'), parseRest('1,5'), parseRest('Reste de la minute')]).toEqual([180, 90, 90, 90, 0])
})

test('déroulé du chrono : pas de repos après la dernière série', () => {
  const steps = timerSteps({ work: 7, rest: 3, reps: 2, sets: 2, restSets: 60 })
  expect(steps.map(s => s.kind)).toEqual(['prepare', 'work', 'rest', 'work', 'restSet', 'work', 'rest', 'work'])
  expect(timerSteps({ work: 0, rest: 0, reps: 1, sets: 2, restSets: 0 }).map(s => s.seconds)).toEqual([10, null, null, null])
})

test('cibles de charge : mêmes résultats que l’onglet TEST', () => {
  expect(hangTargets({ weight: 65, results: { halfCrimp: '42,5' } })).toMatchObject({ total: 107.5, p60: { load: 65, delta: 0 }, p90: { load: 97, delta: 32 } })
  expect(hangTargets({ weight: null, results: { halfCrimp: '10' } })).toBeNull()
})

test('charge hebdomadaire', () => {
  expect([leadingNumber('7,5 kg'), leadingNumber('2/main'), leadingNumber('à sentir')]).toEqual([7.5, 2, null])
  const base = { athleteId: 1, slot: 'Soir', title: '', instructions: '', plannedMinutes: null }
  const it = { category: 'DOIGT', sets: '5', timer: { work: 10, rest: 0, reps: 1, sets: 5, restSets: 60 } }
  const fb = { status: 'done', minutes: 60, rpe: 7, fatigue: 'Élevée' }
  const list = [
    { ...base, id: 1, date: '2026-12-29', items: [{ ...it, feedback: { done: true, sets: '3' } }, { ...it, feedback: null }], feedback: fb },
    { ...base, id: 2, date: '2026-12-31', items: [], feedback: { ...fb, status: 'skipped' } },
  ] as unknown as Workout[]
  const [w, next] = weeklyLoad(list, '2026-12-28', '2027-01-10')
  expect(w).toMatchObject({ planned: 2, done: 1, skipped: 1, minutes: 60, rpe: 7, highFatigue: 1, plannedSets: { DOIGT: 10 }, doneSets: { DOIGT: 3 }, effortSeconds: 50 })
  expect(next).toMatchObject({ monday: '2027-01-04', planned: 0, rpe: null })
})

test('charge prévue et réalisée : mêmes règles que l’onglet CHARGE', () => {
  const s = (date: string, plannedMinutes: number | null, plannedRpe: number | null, feedback: object | null = null) => ({ date, plannedMinutes, plannedRpe, feedback })
  const done = (minutes: number | null, rpe: number | null) => ({ status: 'done', minutes, rpe })
  const list = [
    s('2026-12-07', 60, 5, done(60, 5)),
    s('2026-12-14', 60, 5, done(70, 5)), s('2026-12-16', 60, 5, { status: 'skipped', minutes: null, rpe: null }),
    s('2026-12-21', 60, 5, done(90, 5)), s('2026-12-23', 60, 5, done(90, null)),
    s('2026-12-28', 60, 6), s('2027-01-04', 100, 8), s('2027-01-11', null, 8),
  ] as unknown as Workout[]
  const weeks = [{ monday: '2026-12-28', plan: { microcycle: 'Décharge' } }] as unknown as Week[]
  expect(trainingLoad(list, weeks, '2026-12-07', '2027-01-17')).toMatchObject([
    { planned: 300, done: 300, complete: true, change: null, mark: '', average: null },
    // Une séance annulée compte pour zéro et ne manque pas.
    { planned: 600, done: 350, complete: true, reviewed: 2, mark: '' },
    // Un bilan sans RPE : la semaine est incomplète, le prévu sert pour l'écart.
    { planned: 600, done: 450, complete: false, reviewed: 1, mark: 'Hausse à surveiller' },
    { planned: 360, done: null, deload: true, change: -0.4, mark: 'Décharge atteinte', average: 403 },
    { planned: 800, mark: 'Hausse à surveiller', average: 528 },
    { planned: null, change: null, mark: '', average: null },
  ])
})

const line = (extra: object, feedback: object | null = null) => ({
  name: 'TRACTION', category: 'BRAS', sets: '', reps: '', load: '', effort: '', modalities: '', timer: null,
  feedback: feedback && { done: true, load: '', sets: '', reps: '', attempts: '', rpe: null, notes: '', ...feedback }, ...extra,
}) as unknown as WorkoutItem

test('charge en kg : ni cotation ni suite de valeurs', () => {
  expect(['+7,5 kg', '-5', '−5 kg', '12 kg par main', '6b', '5/6/7', '2/main', ''].map(kilos)).toEqual([7.5, -5, -5, 12, null, null, null, null])
})

test('volume prévu : répétitions, secondes, sinon séries', () => {
  const v = (extra: object) => { const r = plannedVolume(line(extra)); return r && `${r.value} ${r.unit}` }
  expect(v({ sets: '5', reps: '8–12' })).toBe('40 reps')
  expect(v({ sets: '3', reps: '30 s' })).toBe('90 seconds')
  expect(v({ modalities: '4 séries × 5 tractions — lest : 10 kg' })).toBe('20 reps')
  expect(v({ modalities: '3 séries × 2 min' })).toBe('360 seconds')
  expect(v({ sets: '5', timer: { work: 7, rest: 3, reps: 18, sets: 5, restSets: 240 } })).toBe('630 seconds')
  expect(v({ sets: '4', reps: 'à sentir' })).toBe('4 sets')
  expect(v({ modalities: 'au choix' })).toBeNull()
})

test('volume réalisé : ce que l’athlète a saisi, complété par le prévu', () => {
  const v = (extra: object, fb: object) => { const r = doneVolume(line(extra, fb)); return r && `${r.value} ${r.unit}` }
  const plan = { sets: '5', reps: '10' }
  expect(v(plan, {})).toBe('50 reps')
  expect(v(plan, { sets: '4' })).toBe('40 reps')
  expect(v(plan, { sets: '3', reps: '10/8/6' })).toBe('24 reps')
  expect(v(plan, { done: false, sets: '4' })).toBeNull()
  const hang = { category: 'DOIGT', sets: '5', timer: { work: 7, rest: 3, reps: 18, sets: 5, restSets: 240 } }
  expect([v(hang, { reps: '6' }), v(hang, { reps: '100' })]).toEqual(['540 seconds', '500 seconds'])
  const climb = { category: 'FORCE ET PUISSANCE', sets: '4' }
  expect([v(climb, { reps: '3', attempts: '12' }), v(climb, { reps: '3' }), v(climb, {})]).toEqual(['12 climbs', '3 climbs', '4 sets'])
  expect([countsClimbs(line(climb)), countsClimbs(line({ ...climb, reps: '5' }))]).toEqual([true, false])
})

test('suivi par exercice : nombre de fois, intensité et volume', () => {
  const w = (id: number, date: string, ...items: WorkoutItem[]) => ({ id, date, items }) as unknown as Workout
  const plan = { sets: '5', reps: '5', load: '10 kg' }
  const list = [
    w(3, '2027-01-20', line(plan)),
    w(2, '2027-01-08', line({ ...plan, name: 'Traction ' }, { load: '12 kg', sets: '4', rpe: 8 }), line({ name: 'GAINAGE', category: 'ABDOS' }, { done: false })),
    w(1, '2027-01-04', line(plan, { load: '10', rpe: 7 })), w(4, '2027-01-09', line(plan)),
  ]
  const [t, g, ...rest] = exerciseTracking(list, '2027-01-10')
  expect(rest).toEqual([])
  expect(t).toMatchObject({ key: 'TRACTION', done: 2, planned: 3, unit: 'reps', total: 45, rpe: 7.5, last: { date: '2027-01-08', load: 12, plannedLoad: 10 } })
  expect(t!.points.map(p => [p.workoutId, p.done])).toEqual([[1, true], [2, true], [4, false]])
  expect(g).toMatchObject({ done: 0, planned: 1, unit: null, total: 0, last: null })
})
