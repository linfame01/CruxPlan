import { addDays, mondayOf } from './dates.ts'
import type { SetEntry, TestSession, Week, Workout, WorkoutItem } from './types.ts'

/** Lit un nombre au début d'un texte libre : « 7,5 kg » → 7.5, « 2/main » → 2, « à sentir » → null. */
export function leadingNumber(text: string): number | null {
  const m = text.trim().match(/^[+-]?\d+(?:[.,]\d+)?/)
  return m ? Number(m[0].replace(',', '.')) : null
}

export interface WeekLoad {
  monday: string
  planned: number
  done: number
  partial: number
  skipped: number
  minutes: number
  rpe: number | null
  highFatigue: number
}

/** Une ligne par semaine de `from` à `to`, y compris les semaines vides. */
export function weeklyLoad(workouts: Workout[], from: string, to: string): WeekLoad[] {
  const weeks = new Map<string, WeekLoad & { rpes: number[] }>()
  for (let m = mondayOf(from); m <= to; m = addDays(m, 7)) {
    weeks.set(m, { monday: m, planned: 0, done: 0, partial: 0, skipped: 0, minutes: 0, rpe: null, highFatigue: 0, rpes: [] })
  }
  for (const w of workouts) {
    const wk = weeks.get(mondayOf(w.date))
    if (!wk) continue
    wk.planned++
    const fb = w.feedback
    if (fb) wk[fb.status]++
    if (fb && fb.status !== 'skipped') {
      wk.minutes += fb.minutes ?? 0
      if (fb.rpe != null) wk.rpes.push(fb.rpe)
      if (fb.fatigue === 'Élevée') wk.highFatigue++
    }
  }
  return [...weeks.values()].map(({ rpes, ...w }) => ({
    ...w, rpe: rpes.length ? Math.round((rpes.reduce((a, b) => a + b, 0) / rpes.length) * 10) / 10 : null,
  }))
}

/** Hausse à surveiller au-delà de +20 % ; décharge atteinte à partir de -40 %. */
export const LOAD_RISE = 0.2
export const LOAD_DROP = 0.4

export interface TrainingLoad {
  monday: string
  deload: boolean
  sessions: number
  /** Séances avec un bilan complet (durée et RPE) ou annulées. */
  reviewed: number
  planned: number | null
  /** Somme des bilans reçus, même s'il en manque. */
  done: number | null
  complete: boolean
  average: number | null
  change: number | null
  mark: '' | 'Hausse à surveiller' | 'Décharge atteinte' | 'Décharge trop légère'
}

/**
 * Charge de la semaine, comme l'onglet CHARGE du classeur : durée (min) × RPE global, additionnée sur les séances.
 * La moyenne et l'écart utilisent le réalisé quand tous les bilans sont là, sinon le prévu.
 */
export function trainingLoad(workouts: Workout[], weeks: Pick<Week, 'monday' | 'plan'>[], from: string, to: string): TrainingLoad[] {
  const out: TrainingLoad[] = []
  const kept: (number | null)[] = []
  for (let monday = mondayOf(from); monday <= to; monday = addDays(monday, 7)) {
    const list = workouts.filter(w => mondayOf(w.date) === monday)
    const planned = Math.round(list.reduce((t, w) => t + (w.plannedMinutes ?? 0) * (w.plannedRpe ?? 0), 0)) || null
    const loads = list.flatMap(({ feedback: f }) => (!f ? [] : f.status === 'skipped' ? [0] : f.minutes != null && f.rpe != null ? [f.minutes * f.rpe] : []))
    const done = loads.length ? Math.round(loads.reduce((a, b) => a + b, 0)) : null
    const complete = loads.length > 0 && loads.length === list.length
    const load = complete ? done : planned
    const [before, previous] = [kept.at(-2) ?? 0, kept.at(-1)]
    kept.push(load)
    const last = kept.slice(-4).filter(v => v != null)
    const change = load != null && previous ? load / previous - 1 : null
    const deload = /^DECH/.test(normalizeName(weeks.find(w => w.monday === monday)?.plan.microcycle ?? ''))
    out.push({
      monday, deload, sessions: list.length, reviewed: loads.length, planned, done, complete, change,
      average: last.length === 4 ? Math.round(last.reduce((a, b) => a + b, 0) / 4) : null,
      mark: change == null ? '' : deload ? (change <= -LOAD_DROP ? 'Décharge atteinte' : 'Décharge trop légère')
        : load! > (1 + LOAD_RISE) * Math.max(before, previous!) ? 'Hausse à surveiller' : '',
    })
  }
  return out
}

/** Charge en kg : « +7,5 kg » → 7.5, « 12 » → 12. Une cotation (« 6b ») ou une suite (« 5/6/7 ») reste du texte. */
export function kilos(text: string): number | null {
  const m = /^([+−-]?\d+(?:[.,]\d+)?)\s*(?:kg\b.*)?$/i.exec(text.trim())
  return m ? Number(m[1]!.replace('−', '-').replace(',', '.')) : null
}

/** sets : séries sans durée ni répétitions connues. climbs : essais ou blocs réussis. */
export type VolumeUnit = 'reps' | 'seconds' | 'climbs' | 'sets'
export interface Volume { value: number; unit: VolumeUnit }
type Prescribed = Pick<WorkoutItem, 'sets' | 'reps' | 'modalities' | 'timer'>

const QUANTITY = String.raw`(\d+)(?: ?(?:à|[–-]) ?\d+)? ?(secondes?|sec|s|min|tractions?|répétitions?|rép|reps?)(?![\p{L}\d])`
const IN_MODALITIES = new RegExp(String.raw`(\d+)(?: ?(?:à|[–-]) ?\d+)? ?(?:séries? ?)?[×x] ?${QUANTITY}`, 'iu')
const IN_REPS = new RegExp(String.raw`^(?:${QUANTITY}\.?|(\d+)(?: ?(?:à|[–-]) ?\d+)?)$`, 'iu')

/** Travail prescrit par série. `efforts` : nombre d'efforts chronométrés dans une série. */
export function prescription(it: Prescribed): { sets: number; each: number; efforts: number; unit: VolumeUnit } | null {
  const sets = leadingNumber(it.sets)
  const { timer } = it
  if (timer?.work) return { sets: sets ?? timer.sets, each: timer.work * timer.reps, efforts: timer.reps, unit: 'seconds' }
  const quantity = (n: string, word = '') => {
    const seconds = /^(s|min)/i.test(word)
    return { each: Number(n) * (/^min/i.test(word) ? 60 : 1), efforts: 1, unit: seconds ? 'seconds' as const : 'reps' as const }
  }
  const reps = IN_REPS.exec(it.reps.trim())
  if (reps && sets != null) return { sets, ...quantity(reps[1] ?? reps[3]!, reps[2]) }
  // Les lignes suivantes décrivent en général des variantes : seule la première fait foi.
  const m = IN_MODALITIES.exec(it.modalities.split('\n')[0]!)
  if (m) return { sets: sets ?? Number(m[1]), ...quantity(m[2]!, m[3]) }
  return sets != null ? { sets, each: 1, efforts: 1, unit: 'sets' } : null
}

const volume = (value: number, unit: VolumeUnit): Volume => ({ value: Math.round(value * 10) / 10, unit })

/** Volume prévu : séries × répétitions, séries × secondes, à défaut le nombre de séries. Une fourchette compte pour sa borne basse. */
export function plannedVolume(it: Prescribed): Volume | null {
  const p = prescription(it)
  return p && volume(p.sets * p.each, p.unit)
}

/** L'athlète note des blocs et des essais, sauf si le coach a prescrit des répétitions. */
export const countsClimbs = (it: Prescribed & Pick<WorkoutItem, 'category'>) =>
  ['TECHNIQUE', 'ENDURANCE', 'FORCE ET PUISSANCE'].includes(it.category) && prescription(it)?.unit !== 'reps'

/** Nature d'une série à noter : secondes tenues ou répétitions, avec les valeurs prévues. Null : rien à noter série par série. */
export function setPlan(it: Prescribed & Pick<WorkoutItem, 'category' | 'load'>) {
  const p = prescription(it)
  if (!p || countsClimbs(it)) return null
  const unit = p.unit === 'seconds' || (it.category === 'DOIGT' && p.unit === 'sets') ? 'seconds' as const : 'reps' as const
  return { sets: Math.min(MAX_SETS, Math.max(1, Math.round(p.sets))), reps: p.unit === 'sets' ? null : p.each / p.efforts, efforts: p.efforts, unit, load: kilos(it.load) }
}
export const MAX_SETS = 30

/** Deux côtés notés comptent pour une série : le volume prévu est écrit par côté. */
function setLogVolume(it: WorkoutItem, log: SetEntry[]): Volume | null {
  const made = log.filter(s => s.done)
  const plan = setPlan(it)
  if (!plan || !made.length) return null
  const each = made.map(s => {
    const sides = [s.reps, s.right?.reps].flatMap(r => r ?? [])
    return sides.length ? sides.reduce((a, b) => a + b, 0) / sides.length : plan.reps
  })
  if (each.some(r => r == null)) return volume(made.length, 'sets')
  return volume(each.reduce<number>((a, b) => a + b!, 0) * plan.efforts, plan.unit)
}

/** Volume réalisé d'un exercice coché « Fait ». Ce que l'athlète n'a pas précisé est repris du prévu. */
export function doneVolume(it: WorkoutItem): Volume | null {
  const fb = it.feedback
  if (!fb?.done) return null
  if (countsClimbs(it)) {
    const climbs = leadingNumber(fb.attempts) ?? leadingNumber(fb.reps)
    return climbs == null ? plannedVolume(it) : volume(climbs, 'climbs')
  }
  const p = prescription(it)
  if (fb.setLog) return setLogVolume(it, fb.setLog)
  const sets = leadingNumber(fb.sets) ?? p?.sets ?? null
  const reps = leadingNumber(fb.reps)
  if (reps == null) return sets == null ? null : volume(sets * (p?.each ?? 1), p?.unit ?? 'sets')
  const unit = it.category === 'DOIGT' || p?.unit === 'seconds' ? 'seconds' : 'reps'
  // « 10/8/6 » : une valeur par série.
  if (/^\d+(?:\s*[/+;]\s*\d+)+$/.test(fb.reps.trim())) return volume(fb.reps.split(/[/+;]/).reduce((t, n) => t + Number(n), 0), unit)
  // « 7 s » tenues sur des séries de 18 suspensions de 7 s : la durée vaut pour chaque suspension.
  const efforts = p && p.efforts > 1 && reps <= p.each / p.efforts ? p.efforts : 1
  return sets == null ? null : volume(sets * reps * efforts, unit)
}

export interface ExercisePoint {
  date: string; workoutId: number; done: boolean; prescribed: string
  plannedLoad: number | null; load: number | null; loadText: string
  /** Charge la plus lourde de chaque côté, quand l'athlète note la gauche et la droite. */
  sides: { left: number | null; right: number | null } | null; rpe: number | null
  plannedVolume: Volume | null; volume: Volume | null; notes: string
}

export interface ExerciseTracking {
  key: string; name: string; category: string
  /** Nombre de fois où l'exercice a été coché « Fait », et où il était programmé jusqu'à aujourd'hui. */
  done: number; planned: number
  /** Unité la plus fréquente du volume réalisé : on n'additionne jamais des secondes et des répétitions. */
  unit: VolumeUnit | null
  total: number
  rpe: number | null
  last: ExercisePoint | null
  /** Dans l'ordre des dates. */
  points: ExercisePoint[]
}

function sideLoads(fb: WorkoutItem['feedback']): ExercisePoint['sides'] {
  const made = fb?.done ? (fb.setLog ?? []).filter(s => s.done) : []
  if (!made.some(s => s.right)) return null
  const top = (v: (number | null | undefined)[]) => { const n = v.flatMap(x => x ?? []); return n.length ? Math.max(...n) : null }
  return { left: top(made.map(s => s.load)), right: top(made.map(s => s.right?.load)) }
}

const filled = (v: string) => !!v && v !== '—'

/** Suivi de chaque exercice, du plus répété au moins répété. Les séances à venir ne comptent pas encore. */
export function exerciseTracking(workouts: Workout[], today: string): ExerciseTracking[] {
  const groups = new Map<string, { name: string; category: string; points: ExercisePoint[] }>()
  for (const w of [...workouts].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const it of w.items) {
      const fb = it.feedback
      if (w.date > today && !fb?.done) continue
      const key = normalizeName(it.name)
      const g = groups.get(key) ?? { name: '', category: '', points: [] }
      groups.set(key, g)
      g.name = it.name
      g.category = it.category
      g.points.push({
        date: w.date, workoutId: w.id, done: !!fb?.done,
        prescribed: [it.modalities, filled(it.sets) && `${it.sets}${filled(it.reps) ? ` × ${it.reps}` : ' séries'}`, filled(it.load) && it.load, filled(it.effort) && it.effort].filter(Boolean).join('\n'),
        plannedLoad: kilos(it.load), load: fb?.done ? kilos(fb.load) : null, loadText: fb?.load ?? '', sides: sideLoads(fb), rpe: fb?.done ? fb.rpe : null,
        plannedVolume: plannedVolume(it), volume: doneVolume(it), notes: fb?.notes ?? '',
      })
    }
  }
  return [...groups].map(([key, g]) => {
    const made = g.points.filter(p => p.done)
    const count = new Map<VolumeUnit, number>()
    for (const p of made) if (p.volume) count.set(p.volume.unit, (count.get(p.volume.unit) ?? 0) + 1)
    const unit = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
    const rpes = made.flatMap(p => p.rpe ?? [])
    return {
      key, ...g, unit, done: made.length, planned: g.points.length, last: made.at(-1) ?? null,
      total: volume(made.reduce((t, p) => t + (p.volume?.unit === unit ? p.volume!.value : 0), 0), 'reps').value,
      rpe: rpes.length ? Math.round((rpes.reduce((a, b) => a + b, 0) / rpes.length) * 10) / 10 : null,
    }
  }).sort((a, b) => b.done - a.done || a.name.localeCompare(b.name, 'fr'))
}

export const normalizeName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase()

/** Calculs automatiques de l'onglet TEST : charge totale en semi-arqué, cibles à 60 et 90 %, lest ou délestage à appliquer. */
export function hangTargets(test: Pick<TestSession, 'weight' | 'results'>) {
  const added = leadingNumber(test.results.halfCrimp ?? '')
  if (!test.weight || added == null) return null
  const total = test.weight + added
  const target = (pct: number) => {
    const load = Math.round(total * pct)
    return { load, delta: Math.round(load - test.weight!) }
  }
  return { total, ratio: total / test.weight, p60: target(0.6), p90: target(0.9) }
}

export function relativeStrength(weight: number | null, value: string): number | null {
  const n = leadingNumber(value)
  return weight && n != null ? (weight + n) / weight : null
}
