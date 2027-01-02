import { MAX_SETS, setPlan } from './analysis.ts'
import type { ItemFeedback, SetEntry, SetSide, WorkoutItem } from './types.ts'

/** Séries proposées à l'athlète, remplies avec le prévu. */
export function plannedSets(it: WorkoutItem): SetEntry[] {
  const p = setPlan(it)
  return p ? Array.from({ length: p.sets }, () => ({ done: false, reps: p.reps, load: p.load, right: null })) : []
}

/**
 * Change une valeur et la reporte sur les séries suivantes, jusqu'à la première que l'athlète a réglée autrement.
 * Tant que l'exercice est en cours, une série déjà faite n'est jamais modifiée par ce report.
 */
export function editSet(log: SetEntry[], index: number, side: 'left' | 'right', field: keyof SetSide, value: number | null): SetEntry[] {
  const read = (s: SetEntry) => (side === 'left' ? s : s.right)?.[field] ?? null
  const write = (s: SetEntry): SetEntry => (side === 'left' ? { ...s, [field]: value } : { ...s, right: { reps: s.reps, load: s.load, ...s.right, [field]: value } })
  const before = read(log[index]!)
  const running = log.some(s => !s.done)
  let follow = true
  return log.map((s, i) => {
    if (i < index) return s
    if (i === index) return write(s)
    if (running && s.done) return s
    follow &&= read(s) === null || read(s) === before
    return follow ? write(s) : s
  })
}

export const splitSides = (log: SetEntry[], on: boolean): SetEntry[] => log.map(s => ({ ...s, right: on ? s.right ?? { reps: s.reps, load: s.load } : null }))

export function addSet(log: SetEntry[]): SetEntry[] {
  const last = log.at(-1)
  return log.length >= MAX_SETS ? log : [...log, last ? { ...last, right: last.right && { ...last.right }, done: false, rpe: null } : { done: false, reps: null, load: null, right: null }]
}

/** Coche les séries `from` à `to` (numérotées à partir de 1), en ajoute si le chrono en compte plus. */
export function tickSets(log: SetEntry[], from: number, to: number): SetEntry[] {
  let out = log
  while (out.length < to && out.length < MAX_SETS) out = addSet(out)
  return out.map((s, i) => (i + 1 >= from && i + 1 <= to ? { ...s, done: true } : s))
}

const text = (n: number | null) => (n == null ? '–' : String(n).replace('.', ','))
const same = (v: (number | null)[]) => v.every(x => x === v[0])

/** Résumé en texte pour les champs historiques. La charge commence par la plus lourde, que les graphiques savent lire. */
export function summarizeSets(log: SetEntry[]): Pick<ItemFeedback, 'load' | 'sets' | 'reps'> {
  const made = log.filter(s => s.done)
  const split = made.some(s => s.right)
  const detail = (field: keyof SetSide) => {
    const left = made.map(s => s[field])
    const right = made.map(s => s.right?.[field] ?? null)
    const all = split ? [...left, ...right] : left
    if (all.every(v => v == null)) return { all, text: '' }
    const list = (v: (number | null)[]) => (same(v) ? text(v[0]!) : v.map(text).join('/'))
    return { all, text: same(all) ? text(all[0]!) : split ? `gauche ${list(left)}, droite ${list(right)}` : list(left) }
  }
  const load = detail('load')
  const loads = load.all.flatMap(v => v ?? [])
  return {
    sets: made.length ? String(made.length) : '', reps: detail('reps').text.slice(0, 300),
    load: !loads.length ? '' : same(load.all) ? load.text : `${text(Math.max(...loads))} kg (${load.text})`.slice(0, 300),
  }
}

/** Effort de la série la plus dure parmi celles faites. */
export function hardestSet(log: SetEntry[] | undefined): number | null {
  const all = (log ?? []).flatMap(s => (s.done ? s.rpe ?? [] : []))
  return all.length ? Math.max(...all) : null
}

/** Retour à enregistrer quand les séries changent. Le RPE de l'exercice suit la série la plus dure, sauf si l'athlète l'a réglé autrement. */
export function withSets(fb: ItemFeedback, log: SetEntry[]): Partial<ItemFeedback> {
  const own = fb.rpe !== null && fb.rpe !== hardestSet(fb.setLog)
  return { setLog: log, ...summarizeSets(log), rpe: own ? fb.rpe : hardestSet(log) }
}
