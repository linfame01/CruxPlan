import { addDays, mondayOf } from './dates.ts'
import { timeUnderEffort } from './timer.ts'
import type { TestSession, Workout } from './types.ts'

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
  /** Charge interne : somme des durées × RPE de séance (méthode de Foster), en unités arbitraires. */
  internalLoad: number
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
    weeks.set(m, { monday: m, planned: 0, done: 0, partial: 0, skipped: 0, minutes: 0, internalLoad: 0, rpe: null, highFatigue: 0, plannedSets: {}, doneSets: {}, effortSeconds: 0, rpes: [] })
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
      if (fb.rpe != null && fb.minutes) wk.internalLoad += fb.minutes * fb.rpe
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
