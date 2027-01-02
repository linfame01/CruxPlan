import { expect, test } from 'vitest'
import { addSet, doneVolume, editSet, emptyItemFeedback, exerciseTracking, kilos, plannedSets, setPlan, splitSides, summarizeSets, tickSets, withSets, type SetEntry, type Workout, type WorkoutItem } from '../src/index.ts'

const line = (x: Partial<WorkoutItem>) => ({ id: 1, category: 'BRAS', name: 'X', sets: '3', reps: '8', load: '+7,5 kg', modalities: '', timer: null, feedback: null, ...x }) as WorkoutItem
const loads = (l: SetEntry[]) => l.map(s => s.load)

test('séries proposées depuis le prévu', () => {
  expect(plannedSets(line({}))).toEqual(Array(3).fill({ done: false, reps: 8, load: 7.5, right: null }))
  expect(setPlan(line({ category: 'DOIGT', sets: '', reps: '', load: '', timer: { work: 7, rest: 3, reps: 6, sets: 4, restSets: 180 } }))).toEqual({ sets: 4, reps: 7, efforts: 6, unit: 'seconds', load: null })
  // Les blocs gardent leurs essais, et un exercice sans série n'a rien à détailler.
  expect(setPlan(line({ category: 'TECHNIQUE', reps: '' }))).toBeNull()
  expect(setPlan(line({ sets: '', reps: '' }))).toBeNull()
})

test('une valeur se reporte sur les séries suivantes', () => {
  const log = plannedSets(line({ load: '' }))
  const first = editSet(log, 0, 'left', 'load', 40)
  expect(loads(first)).toEqual([40, 40, 40])
  expect(loads(editSet(first, 1, 'left', 'load', 45))).toEqual([40, 45, 45])
  // Une valeur réglée autrement arrête le report.
  expect(loads(editSet(editSet(first, 2, 'left', 'load', 50), 0, 'left', 'load', 42))).toEqual([42, 42, 50])
  // En cours d'exercice, une série faite reste telle quelle.
  expect(loads(editSet(tickSets(first, 1, 2), 0, 'left', 'load', 38))).toEqual([38, 40, 38])
  // Une fois tout coché, la saisie après coup se reporte aussi.
  expect(loads(editSet(tickSets(log, 1, 3), 0, 'left', 'load', 45))).toEqual([45, 45, 45])
})

test('gauche et droite, ajout et chrono plus long que prévu', () => {
  const split = editSet(splitSides(editSet(plannedSets(line({})), 0, 'left', 'load', 40), true), 1, 'right', 'load', 44)
  expect(split.map(s => s.right!.load)).toEqual([40, 44, 44])
  expect(loads(split)).toEqual([40, 40, 40])
  expect(splitSides(split, false).every(s => s.right === null)).toBe(true)
  const more = tickSets(plannedSets(line({ sets: '2' })), 1, 3)
  expect(more.map(s => s.done)).toEqual([true, true, true])
  expect(addSet(more).at(-1)).toMatchObject({ done: false, reps: 8 })
})

test('résumé lisible par les anciennes applis et les graphiques', () => {
  const s = (load: number | null, reps: number | null = 8, right: SetEntry['right'] = null, done = true) => ({ done, reps, load, right })
  expect(summarizeSets([s(45), s(45), s(99, 8, null, false)])).toEqual({ sets: '2', reps: '8', load: '45' })
  const varied = summarizeSets([s(40, 10), s(42.5, 8), s(45, 6)])
  expect(varied).toEqual({ sets: '3', reps: '10/8/6', load: '45 kg (40/42,5/45)' })
  expect(kilos(varied.load)).toBe(45)
  const sides = summarizeSets([s(45, 8, { reps: 8, load: 48 }), s(45, 8, { reps: 8, load: 50 })])
  expect(sides).toEqual({ sets: '2', reps: '8', load: '50 kg (gauche 45, droite 48/50)' })
  expect(summarizeSets([s(-10), s(-5)]).load).toBe('-5 kg (-10/-5)')
  expect(summarizeSets([s(null, null)])).toEqual({ sets: '1', reps: '', load: '' })
  expect(summarizeSets([])).toEqual({ sets: '', reps: '', load: '' })
})

test('volume réalisé depuis les séries cochées', () => {
  const v = (x: Partial<WorkoutItem>, edit = (l: SetEntry[]) => tickSets(l, 1, l.length)) => { const it = line(x); return doneVolume({ ...it, feedback: { ...emptyItemFeedback(), done: true, setLog: edit(plannedSets(it)) } }) }
  expect(v({})).toEqual({ value: 24, unit: 'reps' })
  expect(v({}, l => tickSets(l, 1, 2))).toEqual({ value: 16, unit: 'reps' })
  // Un exercice fait de chaque côté ne compte pas double.
  expect(v({}, l => splitSides(tickSets(l, 1, 3), true))).toEqual({ value: 24, unit: 'reps' })
  const hangs = { category: 'DOIGT', sets: '', reps: '', timer: { work: 7, rest: 3, reps: 6, sets: 4, restSets: 180 } }
  expect(v(hangs)).toEqual({ value: 168, unit: 'seconds' })
  expect(v({}, l => l)).toBeNull()
})

test('charge de chaque côté dans le suivi', () => {
  const s = (load: number, right: number | null, done = true): SetEntry => ({ done, reps: 8, load, right: right == null ? null : { reps: 8, load: right } })
  const on = (date: string, setLog: SetEntry[]) => ({ id: Number(date.slice(8)), date, items: [line({ feedback: { ...emptyItemFeedback(), done: true, setLog, ...summarizeSets(setLog) } })] }) as unknown as Workout
  const [t] = exerciseTracking([on('2027-01-04', [s(40, null)]), on('2027-01-06', [s(42, 45), s(44, 43), s(60, 60, false)])], '2027-01-10')
  expect(t!.points.map(p => [p.load, p.sides])).toEqual([[40, null], [45, { left: 44, right: 45 }]])
})

test('RPE de chaque série', () => {
  const rate = (l: SetEntry[], ...r: (number | null)[]) => l.map((s, i) => ({ ...s, rpe: r[i] ?? null }))
  const made = rate(tickSets(plannedSets(line({})), 1, 3), 7, 9, 8)
  const fb = { ...emptyItemFeedback(), ...withSets(emptyItemFeedback(), made) }
  expect(fb.rpe).toBe(9)
  // Corrigée, la série la plus dure corrige l'exercice ; réglé à la main, il ne bouge plus.
  expect(withSets(fb, rate(made, 7, 6, 8)).rpe).toBe(8)
  expect(withSets({ ...fb, rpe: 5 }, rate(made, 7, 6, 10)).rpe).toBe(5)
  // Une série pas faite ne compte pas, et ni la charge reportée ni une série ajoutée ne recopient le RPE.
  expect(withSets(emptyItemFeedback(), rate(plannedSets(line({})), 9)).rpe).toBeNull()
  expect(editSet(made, 0, 'left', 'load', 50).map(s => s.rpe)).toEqual([7, 9, 8])
  expect(addSet(made).at(-1)!.rpe).toBeNull()
})
