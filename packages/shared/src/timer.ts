/**
 * Un chrono = `sets` séries de `reps` efforts.
 * work = 0 : effort non chronométré, l'athlète valide lui-même la fin.
 * restSets = 0 : récupération libre, l'athlète relance lui-même.
 */
export interface TimerConfig { work: number; rest: number; reps: number; sets: number; restSets: number }

export type StepKind = 'prepare' | 'work' | 'rest' | 'restSet'
/** seconds = null : étape sans durée, terminée à la main. */
export interface TimerStep { kind: StepKind; seconds: number | null; set: number; rep: number }

export function timerSteps(t: TimerConfig, prepare = 10): TimerStep[] {
  const steps: TimerStep[] = [{ kind: 'prepare', seconds: prepare, set: 1, rep: 1 }]
  for (let set = 1; set <= t.sets; set++) {
    for (let rep = 1; rep <= t.reps; rep++) {
      steps.push({ kind: 'work', seconds: t.work || null, set, rep })
      if (rep < t.reps && t.rest > 0) steps.push({ kind: 'rest', seconds: t.rest, set, rep })
    }
    if (set < t.sets) steps.push({ kind: 'restSet', seconds: t.restSets || null, set, rep: t.reps })
  }
  return steps
}

/** Temps sous effort total prescrit, en secondes. */
export const timeUnderEffort = (t: TimerConfig) => t.work * t.reps * t.sets

const NUM = String.raw`(\d+(?:[.,]\d+)?)`
const toNum = (s: string) => Number(s.replace(',', '.'))

/** « 3 min », « 1 min 30 », « 90 s », « 1,5 » (minutes dans les feuilles de route) → secondes. */
export function parseRest(text: string): number {
  const t = text.trim().toLowerCase()
  let m = t.match(new RegExp(`^${NUM}\\s*min(?:\\s*(\\d+))?`))
  if (m) return Math.round(toNum(m[1]!) * 60 + (m[2] ? Number(m[2]) : 0))
  m = t.match(new RegExp(`^${NUM}\\s*(?:s|sec)\\b`))
  if (m) return Math.round(toNum(m[1]!))
  m = t.match(new RegExp(`^${NUM}$`))
  return m ? Math.round(toNum(m[1]!) * 60) : 0
}

/**
 * Propose un réglage de chrono à partir des modalités écrites par le coach.
 * Retourne null dès que le texte n'est pas reconnu : le coach règle alors à la main.
 */
export function guessTimer(modalities: string, sets = '', restSets = ''): TimerConfig | null {
  // Les lignes suivantes décrivent en général des variantes : seule la première fait foi.
  const text = modalities.split('\n')[0]!.replace(/\s+/g, ' ')
  const setsField = sets.trim().match(/^(\d+)/)?.[1]
  const restIn = (re: RegExp) => {
    const m = text.match(re)
    return m ? parseRest(`${m[1]} ${m[2]}`) : 0
  }
  // « R : 3 min », « R : 3 à 5 min » (borne basse), à défaut « r : 30 s »
  const rest = parseRest(restSets)
    || restIn(/\bR ?: ?(\d+(?:[.,]\d+)?)(?: ?(?:à|[–-]) ?\d+)? ?(min(?: ?\d+(?! ?×))?|s)/)
    || restIn(/\br ?: ?(\d+(?:[.,]\d+)?)(?: ?(?:à|[–-]) ?\d+)? ?(min(?: ?\d+(?! ?×))?|s)/)
  const ok = (t: TimerConfig) => (t.reps > 0 && t.sets > 0 && t.reps <= 100 && t.sets <= 50 ? t : null)

  // « 7 s ON / 3 s OFF × 18 • 5 séries »
  const onOff = text.match(/(\d+) ?s (?:ON|suspension) ?\/ ?(\d+) ?s (?:OFF|repos) ?[×x] ?(\d+)/i)
  if (onOff) {
    const n = text.match(/(\d+)(?: ?(?:à|[–-]) ?\d+)? séries/i)
    return ok({ work: +onOff[1]!, rest: +onOff[2]!, reps: +onOff[3]!, sets: +(setsField ?? n?.[1] ?? 1), restSets: rest })
  }
  // « 6 séries × 30 s », « 3 × 20–30 s », « 3 à 5 × 8–12 rép. » (borne basse)
  const simple = text.match(/(\d+)(?: ?(?:à|[–-]) ?\d+)? ?(?:séries? ?)?[×x] ?(\d+)(?:[–-]\d+)? ?(s(?![a-zà-ÿ])|rép|reps?\b)/i)
  if (!simple) return null
  const timed = simple[3]!.toLowerCase() === 's'
  return ok({ work: timed ? +simple[2]! : 0, rest: 0, reps: 1, sets: +(setsField ?? simple[1]!), restSets: rest })
}

export function formatSeconds(s: number): string {
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}
