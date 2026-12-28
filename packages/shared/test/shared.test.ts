import { expect, test } from 'vitest'
import { addMonths, dayIndex, guessTimer, hangTargets, leadingNumber, mondayOf, parseRest, timerSteps, weeklyLoad, type Workout } from '../src/index.ts'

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
  expect(w).toMatchObject({ planned: 2, done: 1, skipped: 1, minutes: 60, internalLoad: 420, rpe: 7, highFatigue: 1, plannedSets: { DOIGT: 10 }, doneSets: { DOIGT: 3 }, effortSeconds: 50 })
  expect(next).toMatchObject({ monday: '2027-01-04', planned: 0, rpe: null })
})
