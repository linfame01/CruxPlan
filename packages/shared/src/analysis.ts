import { addDays, mondayOf } from './dates.ts'
import { timeUnderEffort } from './timer.ts'
import type { TestSession, Week, Workout } from './types.ts'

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
  plannedSets: Record<string, number>
  doneSets: Record<string, number>
  /** Temps de suspension / d'effort chronométré, en secondes, pour les exercices cochés faits. */
  effortSeconds: number
}

/** Une ligne par semaine de `from` à `to`, y compris les semaines vides. */
export function weeklyLoad(workouts: Workout[], from: string, to: string): WeekLoad[] {
  const weeks = new Map<string, WeekLoad & { rpes: number[] }>()
  for (let m = mondayOf(from); m <= to; m = addDays(m, 7)) {
    weeks.set(m, { monday: m, planned: 0, done: 0, partial: 0, skipped: 0, minutes: 0, rpe: null, highFatigue: 0, plannedSets: {}, doneSets: {}, effortSeconds: 0, rpes: [] })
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
    for (const it of w.items) {
      const cat = it.category || 'AUTRE'
      const sets = leadingNumber(it.sets) ?? 1
      wk.plannedSets[cat] = (wk.plannedSets[cat] ?? 0) + sets
      if (it.feedback?.done) {
        wk.doneSets[cat] = (wk.doneSets[cat] ?? 0) + (leadingNumber(it.feedback.sets) ?? sets)
        if (it.timer) wk.effortSeconds += timeUnderEffort(it.timer)
      }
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

export interface ExercisePoint { date: string; workoutId: number; planned: string; load: number | null; loadText: string; rpe: number | null; notes: string }

/** Historique d'un exercice : tout ce que l'athlète a réellement renseigné, dans l'ordre. */
export function exerciseHistory(workouts: Workout[], name: string): ExercisePoint[] {
  const key = normalizeName(name)
  return workouts
    .flatMap(w => w.items.filter(i => i.feedback && normalizeName(i.name) === key).map(i => ({
      date: w.date, workoutId: w.id, planned: i.modalities, load: leadingNumber(i.feedback!.load),
      loadText: i.feedback!.load, rpe: i.feedback!.rpe, notes: i.feedback!.notes,
    })))
    .sort((a, b) => a.date.localeCompare(b.date))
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
