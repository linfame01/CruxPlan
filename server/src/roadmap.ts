import {
  addDays, CYCLES, DAY_AVAILABILITY, DAYS, DOMINANTS, emptyCheckin, emptyItemFeedback, emptyWeekPlan, EQUIPMENT,
  EVENT_AVAILABILITY, EVENT_CATEGORIES, EVENT_PRIORITIES, FATIGUE, formatDate, guessTimer, IMPACT, leadingNumber, MICROCYCLES, mondayOf,
  normalizeName, PHASES, PROFILE_SECTIONS, SLEEP, SLOTS, STATUSES, SYMPTOMS, TESTS,
  type AgendaEventInput, type AthleteProfile, type Exercise, type ItemFeedback, type RoadmapPreview, type RoadmapResult, type Slot, type TestInput,
  type WeekCheckin, type WeekPlan, type WorkoutFeedback, type WorkoutItemInput, type WorkoutStatus,
} from '@cruxplan/shared'
import type { Db } from './db.ts'
import { getWorkouts, insertWorkout, rowToExercise, saveWeekPlan } from './store.ts'
import { openWorkbook, type Sheet } from './xlsx.ts'

interface Item { input: Omit<WorkoutItemInput, 'exerciseId' | 'category' | 'timer'>; feedback: ItemFeedback | null }
interface Session { key: string; plannedMinutes: number | null; plannedRpe: number | null; title: string; date: string; slot: Slot; dated: boolean; items: Item[]; feedback: WorkoutFeedback | null }
interface Week { label: string; monday: string; plan: WeekPlan; checkin: WeekCheckin | null; sessions: Session[] }
interface Test extends TestInput { key: string; dated: boolean }
export interface Roadmap {
  name: string; startDate: string; profile: AthleteProfile; notes: string
  weeks: Week[]; tests: Test[]; events: AgendaEventInput[]; warnings: string[]
}

// --- Lecture des cellules --------------------------------------------------------

/** Compare des libellés sans tenir compte des émojis, des accents, de la ponctuation ni des espaces. */
const norm = (s: string) => normalizeName(s).replace(/[^A-Z0-9]/g, '')
/** Retire les émojis placés devant ou dans un texte court. */
const plain = (s: string) => s.replace(/[\p{Extended_Pictographic}\u200b-\u200d\ufe0f]/gu, '').replace(/ +/g, ' ').trim()
const pick = (options: readonly string[], value: string) => { const k = norm(value); return k ? options.find(o => norm(o) === k) : undefined }
const clip = (s: string, max = 300) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)
const long = (s: string) => clip(s, 8000)
const link = (...candidates: (string | undefined)[]) => candidates.find(u => u && /^https:\/\/\S+$/i.test(u) && u.length <= 1000) ?? ''

const fromSerial = (n: number) => new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86_400_000).toISOString().slice(0, 10)
/** Date Excel (nombre de jours) ou date écrite « 07/12/2026 ». */
function toDate(value: string): string {
  if (/^\d{5}(\.\d+)?$/.test(value)) return fromSerial(Number(value))
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(value)
  if (!m) return ''
  const iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`
  const t = Date.parse(iso)
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(iso) ? iso : ''
}

const cell = (s: Sheet, row: number, col: number) => s.rows.get(row)?.get(col) ?? ''
const sortedRows = (s: Sheet) => [...s.rows.keys()].sort((a, b) => a - b)
const columnName = (n: number): string => (n > 26 ? columnName(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26))
/** Première ligne dont la colonne donnée commence par ce libellé. */
const findRow = (s: Sheet, label: string, col = 1, from = 0) => sortedRows(s).find(r => r >= from && norm(cell(s, r, col)).startsWith(norm(label))) ?? 0

// --- Onglets ---------------------------------------------------------------------

const PROFILE_FIELDS = PROFILE_SECTIONS.flatMap(s => s.fields)

function readProfile(s: Sheet, out: Roadmap) {
  const { fields, equipment, availability } = out.profile
  let first = ''
  let last = ''
  const tools = Object.values(EQUIPMENT).flat()
  const milestones: string[] = []
  const end = findRow(s, 'MES REPÈRES') || 36
  for (const r of sortedRows(s)) {
    if (r >= end) break
    for (const col of [1, 3, 6, 13, 20]) {
      const label = cell(s, r, col)
      const value = cell(s, r, col + 1)
      const key = norm(label)
      // Une cellule fusionnée répète son titre : ce n'est pas une valeur.
      if (!key || !value || value === label) continue
      if (key === 'NOM') { last = value; continue }
      if (key === 'PRENOM') { first = value; continue }
      if (key === 'DEBUTDESUIVI') { out.startDate = toDate(value); continue }
      const tool = col <= 3 && pick(tools, label)
      if (tool) { if (value === '1') equipment.push(tool); continue }
      if (key === 'ECHEANCESINTERMEDIAIRES') continue
      const f = PROFILE_FIELDS.find(x => norm(x.label) === key) ?? PROFILE_FIELDS.find(x => key.length > 4 && norm(x.label).startsWith(key))
      if (!f) continue
      const read = f.kind === 'date' ? toDate(value) : f.kind === 'choice' ? pick(f.options!, value) : f.kind === 'number' ? leadingNumber(value)?.toString() : clip(value, 4000)
      if (read) fields[f.key] = read
      else out.warnings.push(`Fiche athlète : « ${f.label} » non repris, valeur « ${clip(value, 60)} » non reconnue.`)
    }
  }
  out.name = clip([first, last].filter(Boolean).join(' '))

  const intermediate = findRow(s, 'Échéances intermédiaires', 13)
  for (let r = intermediate + 1; intermediate && r <= intermediate + 3; r++) {
    const label = cell(s, r, 13)
    const raw = cell(s, r, 16)
    const date = toDate(raw)
    if (label || raw) milestones.push([label, date ? formatDate(date, { day: 'numeric', month: 'long', year: 'numeric' }) : raw].filter(Boolean).join(' : '))
  }
  if (milestones.length) fields.milestones = clip(milestones.join('\n'), 4000)

  for (const slot of SLOTS) {
    const r = findRow(s, slot, 20)
    if (r) for (let d = 0; d < 7; d++) if (cell(s, r, 21 + d) === '1') availability.push(`${d}-${slot}`)
  }
  const kept = findRow(s, 'INFORMATIONS CONSERVÉES')
  if (kept) {
    out.notes = long(sortedRows(s).filter(r => r > kept && cell(s, r, 1) && cell(s, r, 6) && cell(s, r, 1) !== cell(s, r, 6))
      .map(r => `${cell(s, r, 1)} : ${cell(s, r, 6)}`).join('\n'))
  }
}

const MICRO: Record<string, string> = { DEV: 'Développement', DECH: 'Décharge', RECUP: 'Récupération', MAIN: 'Maintien' }

/** Une entrée par colonne « S1 », « S2 »… de la planification annuelle. */
function readPlanning(s: Sheet) {
  const row = (label: string) => findRow(s, label)
  const [macro, cycle, start, milestone, week, micro, visible, focus, dominant] = [
    row('Macro'), row('Cycle'), row('Début de semaine'), row('Échéance'), row('Semaine'), row('Microcycle'), row('Visibilité'), row('Qualités dominantes'), row('Dominante de séance'),
  ]
  const first = toDate(cell(s, 1, 2))
  const out = new Map<string, { monday: string; hidden: boolean; plan: WeekPlan; filled: boolean }>()
  for (const [col, label] of s.rows.get(week) ?? []) {
    const n = /^S\s*(\d+)$/i.exec(label)?.[1]
    if (!n) continue
    const at = (r: number) => (r ? plain(cell(s, r, col)) : '')
    const date = toDate(at(start)) || (first && addDays(first, 7 * (Number(n) - 1)))
    const plan: WeekPlan = {
      ...emptyWeekPlan(),
      phase: pick(PHASES, at(macro)) ?? clip(at(macro)), cycle: pick(CYCLES, at(cycle)) ?? clip(at(cycle)),
      microcycle: MICRO[norm(at(micro))] ?? pick(MICROCYCLES, at(micro)) ?? clip(at(micro)), milestone: clip(at(milestone)), focus: long(at(focus)),
      dominants: DAYS.map((_, d) => { const v = dominant ? at(dominant + d) : ''; return pick(DOMINANTS, v) ?? clip(v) }),
    }
    out.set(`S${n}`, {
      monday: date && mondayOf(date), hidden: norm(at(visible)) === 'MASQUEE', plan,
      filled: !!(plan.phase || plan.cycle || plan.microcycle || plan.milestone || plan.focus || plan.dominants.some(Boolean)),
    })
  }
  return out
}

type Planned = Pick<Session, 'plannedMinutes' | 'plannedRpe'>
/** Onglet CHARGE : durée et RPE prévus des séances, par clé (« S5-2 »). */
function readLoads(s: Sheet) {
  const out = new Map<string, Planned>()
  const head = findRow(s, 'SEMAINE')
  const number = (v: string, max: number) => { const n = leadingNumber(v); return n != null && n > 0 && n <= max ? n : null }
  for (const [col, title] of s.rows.get(head) ?? []) {
    const n = /^PREVUSEANCE(\d+)$/.exec(norm(title))?.[1]
    // Titre fusionné sur deux colonnes : seule celle de la durée compte, le RPE est juste à droite.
    if (!n || !norm(cell(s, head + 1, col)).startsWith('DUREE')) continue
    for (const r of sortedRows(s)) {
      const week = r > head + 1 && /^S\s*(\d+)$/i.exec(cell(s, r, 1))?.[1]
      if (!week) continue
      const minutes = number(cell(s, r, col), 1440)
      out.set(`S${Number(week)}-${n}`, { plannedMinutes: minutes && Math.round(minutes), plannedRpe: number(cell(s, r, col + 1), 10) })
    }
  }
  return out
}

/** Colonnes du tableau de séances, reconnues par leur en-tête. */
const COLUMNS: [string, string][] = [
  ['name', 'EXERCICE'], ['video', 'VIDEO'], ['description', 'FICHE'], ['instructions', 'CONSIGNES'], ['modalities', 'MODALITES'], ['effort', 'RERRPE'],
  ['sets', 'SERIES'], ['restSets', 'REPOSINTERSERIES'], ['restNext', 'REPOSINTEREXERCICES'], ['load', 'CHARGE'], ['rpe', 'RPE0'], ['notes', 'NOTES'], ['comment', 'COMMENTAIRES'],
]

function readWeek(s: Sheet, label: string, monday: string, plan: WeekPlan, loads: Map<string, Planned>, warnings: string[]): Week {
  const dayRow = findRow(s, 'Jour')
  const dayCols = DAYS.map(d => [...(s.rows.get(dayRow) ?? [])].filter(([, v]) => norm(v) === norm(d)).map(([c]) => c).sort((a, b) => a - b)[0] ?? 0)
  const daily = (r: number, d: number) => (r && dayCols[d] ? cell(s, r, dayCols[d]) : '')

  // Agenda de la semaine : « SÉANCE 2 » y donne le jour de la séance, tout autre texte est une contrainte.
  const placed = new Map<number, { day: number; slot: Slot }>()
  const checkin = emptyCheckin()
  const rest = plan.dominants.map(d => d === 'Repos')
  const busy = new Set<number>()
  for (const slot of SLOTS) {
    const r = findRow(s, slot, 1, dayRow)
    for (let d = 0; d < 7; d++) {
      const text = daily(r, d)
      if (!text) continue
      const refs = /SEMAINE/.test(normalizeName(text)) ? [] : [...normalizeName(text).matchAll(/SEANCE\s*(\d+)/g)].map(m => Number(m[1]))
      const fresh = refs.filter(n => !placed.has(n))
      for (const n of fresh) { placed.set(n, { day: d, slot }); busy.add(d) }
      if (norm(text) === 'REPOS') { if (!plan.dominants[d]) plan.dominants[d] = 'Repos'; rest[d] = true }
      else if (!fresh.length || norm(text).replace(/SEANCE\d+/g, '')) {
        const day = checkin.days[d]!
        day.constraints = long([day.constraints, `${slot} : ${text}`].filter(Boolean).join('\n'))
      }
    }
  }
  const rows = {
    availability: findRow(s, 'Disponibilité du jour'), sleep: findRow(s, 'Qualité du sommeil'),
    cycleDay: findRow(s, 'Jour du cycle'), symptoms: findRow(s, 'Symptômes'), impact: findRow(s, 'Impact entraînement'),
  }
  checkin.days.forEach((day, d) => {
    day.availability = pick(DAY_AVAILABILITY, daily(rows.availability, d)) ?? ''
    day.sleep = pick(SLEEP, daily(rows.sleep, d)) ?? ''
    day.cycleDay = clip(daily(rows.cycleDay, d))
    day.symptoms = pick(SYMPTOMS, daily(rows.symptoms, d)) ?? ''
    day.impact = pick(IMPACT, daily(rows.impact, d)) ?? ''
  })

  const head = sortedRows(s).find(r => [...s.rows.get(r)!.values()].some(v => norm(v) === 'EXERCICE')) ?? 0
  const cols: Record<string, number> = {}
  for (const [c, title] of [...(s.rows.get(head) ?? [])].sort((a, b) => a[0] - b[0])) {
    const key = COLUMNS.find(([, start]) => norm(title).startsWith(start))?.[0]
    if (key && !(key in cols)) cols[key] = c
  }
  if (!cols.name) warnings.push(`Semaine ${label} : tableau des exercices introuvable.`)

  const advice = findRow(s, 'CONSIGNES DE LA SEMAINE', 1, head) || Infinity
  if (advice < Infinity) {
    for (const [key, title] of [['instructions', 'CONSIGNES'], ['vigilance', 'POINTS DE VIGILANCE'], ['review', 'BILAN']] as const) {
      const col = [...s.rows.get(advice)!].filter(([, v]) => norm(v).startsWith(norm(title))).map(([c]) => c).sort((a, b) => a - b)[0]
      if (col) plan[key] = long([...new Set([cell(s, advice + 1, col), cell(s, advice + 2, col)])].filter(t => t && !/^PROGRAMMATION ·/.test(t)).join('\n'))
    }
  }

  const items = new Map<number, Item[]>()
  let current = 0
  for (const r of sortedRows(s)) {
    if (r <= head || !cols.name) continue
    if (r >= advice) break
    current = Number(/^SEANCE(\d+)/.exec(norm(cell(s, r, 1)))?.[1] ?? current)
    const raw = (k: string) => cell(s, r, cols[k] ?? 0)
    const small = (k: string) => {
      const v = raw(k)
      // « 5/6/7 » (kg) saisi dans une cellule libre : Excel l'a transformé en date.
      if (/^[34]\d{4}$/.test(v)) {
        const [y, m, d] = fromSerial(Number(v)).split('-').map(Number) as [number, number, number]
        warnings.push(`Semaine ${label}, « ${clip(raw('name'), 60)} » : Excel avait changé une saisie en date, reprise comme « ${d}/${m}/${y % 100} ».`)
        return `${d}/${m}/${y % 100}`
      }
      return clip(/^-?\d+\.\d+$/.test(v) ? v.replace('.', ',') : v)
    }
    const name = clip(raw('name').replace(/\s+/g, ' '))
    if (!name || !current) {
      if (['instructions', 'modalities', 'notes', 'comment'].some(raw)) warnings.push(`Semaine ${label}, ligne ${r} : texte sans nom d’exercice, non repris.`)
      continue
    }
    const url = (k: string) => link(s.links.get(columnName(cols[k] ?? 1) + r), raw(k))
    const sheet = raw('description')
    const rpe = /^\d+(\.\d+)?$/.test(raw('rpe')) && Number(raw('rpe')) <= 10 ? Number(raw('rpe')) : null
    const load = small('load')
    const notes = [raw('notes'), rpe == null && raw('rpe') ? `RPE : ${raw('rpe')}` : ''].filter(Boolean).join('\n')
    const list = items.get(current) ?? []
    list.push({
      input: {
        name, section: 'Corps de séance', description: /^https?:/.test(sheet) || norm(sheet) === 'VOIRDOSSIER' ? '' : long(sheet),
        instructions: long(raw('instructions')), modalities: long(raw('modalities')), effort: small('effort'), sets: small('sets'), reps: '', load: '',
        restSets: small('restSets'), restNext: small('restNext'), videoUrl: url('video'), sheetUrl: url('description'), coachComment: long(raw('comment')),
      },
      feedback: load || notes || rpe != null ? { ...emptyItemFeedback(), done: true, load, rpe, notes: long(notes) } : null,
    })
    items.set(current, list)
  }

  const sessions: Session[] = []
  let previous = { day: -1, slot: 'Après-midi' as Slot }
  for (const [n, list] of [...items].sort((a, b) => a[0] - b[0])) {
    const known = placed.get(n)
    // Jour absent de l'agenda : premier jour libre après la séance précédente, repos évités.
    const days = [0, 1, 2, 3, 4, 5, 6]
    const day = known?.day ?? days.find(d => d > previous.day && !busy.has(d) && !rest[d]) ?? days.find(d => !busy.has(d) && !rest[d]) ?? days.find(d => !busy.has(d)) ?? 6
    if (!known) warnings.push(`Semaine ${label}, séance ${n} : jour absent de la feuille, vérifie la date proposée.`)
    busy.add(day)
    previous = { day, slot: known?.slot ?? previous.slot }
    sessions.push({
      ...(loads.get(`${label}-${n}`) ?? { plannedMinutes: null, plannedRpe: null }), key: `${label}-${n}`, title: `Séance ${n}`, date: addDays(monday, day), slot: previous.slot, dated: !!known, items: list,
      feedback: readReview(s, n) ?? (list.some(i => i.feedback)
        ? { status: 'done', minutes: null, rpe: null, fatigue: '', muscleFatigue: '', form: null, motivation: null, pain: '', comment: '' } : null),
    })
  }
  const used = checkin.days.some(d => Object.values(d).some(Boolean))
  return { label, monday, plan, checkin: used ? checkin : null, sessions }
}

/** « BILAN SÉANCE 2 » : retour global de l'athlète, facultatif. */
function readReview(s: Sheet, n: number): WorkoutFeedback | null {
  const top = findRow(s, `BILAN SÉANCE ${n}`)
  if (!top) return null
  const value = (label: string) => {
    for (let r = top + 1; r <= top + 8; r++) if (norm(cell(s, r, 1)).startsWith(norm(label)) && cell(s, r, 3) !== cell(s, r, 1)) return cell(s, r, 3)
    return ''
  }
  const status = (Object.keys(STATUSES) as WorkoutStatus[]).find(k => norm(STATUSES[k]) === norm(value('Statut')))
  const minutes = leadingNumber(value('Durée'))
  const rpe = leadingNumber(value('RPE'))
  const pain = value('Gêne')
  const fb: WorkoutFeedback = {
    status: status ?? 'done', minutes: minutes != null && minutes >= 0 && minutes <= 1440 ? Math.round(minutes) : null, rpe: rpe != null && rpe >= 0 && rpe <= 10 ? rpe : null,
    fatigue: pick(FATIGUE, value('Fatigue')) ?? '', muscleFatigue: '', form: null, motivation: null,
    pain: norm(pain) === 'NON' ? '' : long(pain), comment: long(value('Commentaire')),
  }
  return status || fb.minutes != null || fb.rpe != null || fb.fatigue || fb.pain || fb.comment ? fb : null
}

function readTest(s: Sheet, key: string, fallback: string, warnings: string[]): Test | null {
  const results: Record<string, string> = {}
  for (const r of sortedRows(s)) {
    const label = norm(cell(s, r, 2))
    const unit = norm(cell(s, r, 5))
    if (r < 6 || !label) continue
    // Le résultat des repeaters est dans la colonne E, sous son en-tête.
    const def = label.startsWith('REPEATERS') ? TESTS.find(t => label.startsWith(norm(t.label).slice(0, 13)) && t.key.startsWith('repeaters'))
      : label === 'GAINAGE' ? TESTS.find(t => t.key === (unit.startsWith('NIVEAU') ? 'coreLevel' : 'coreTime')) : TESTS.find(t => norm(t.label) === label)
    if (!def) continue
    const value = cell(s, r, def.key.startsWith('repeaters') ? 5 : 3)
    if (value && !/RESULTAT/.test(norm(value)) && value !== cell(s, r, 2)) results[def.key] = clip(value)
  }
  if (!Object.keys(results).length) return null
  const date = toDate(cell(s, 2, 1))
  const weight = leadingNumber(cell(s, 2, 2))
  const notes = cell(s, 2, 4)
  if (!date) warnings.push(`${key} : pas de date dans la feuille, vérifie celle proposée.`)
  return { key, date: date || fallback, dated: !!date, weight: weight != null && weight >= 20 && weight <= 250 ? weight : null, notes: long(notes), results, custom: [] }
}

function readEvents(s: Sheet, warnings: string[]): AgendaEventInput[] {
  const head = findRow(s, 'DATE DÉBUT', 10)
  const out: AgendaEventInput[] = []
  for (const r of sortedRows(s)) {
    if (!head || r <= head) continue
    const v = (i: number) => cell(s, r, 10 + i)
    if (![0, 1, 2, 3, 6].some(v)) continue
    const start = toDate(v(0))
    const end = toDate(v(1)) || start
    if (!start || end < start) { warnings.push(`Agenda, ligne ${r} : dates incorrectes, événement non repris.`); continue }
    out.push({
      start, end, category: pick(EVENT_CATEGORIES, v(2)) ?? 'Autre', title: clip(v(3)), availability: pick(EVENT_AVAILABILITY, v(4)) ?? 'À confirmer',
      priority: pick(EVENT_PRIORITIES, v(5)) ?? '', details: long(v(6)),
    })
  }
  return out
}

/** Lit le classeur « Planif athlète / coach » d'un athlète, ou renvoie null si ce n'en est pas un. */
export function parseRoadmap(file: Buffer, today: string): Roadmap | null {
  const sheet = openWorkbook(file)
  const byName = (name: string) => { const n = sheet.names.find(x => norm(x) === name); return n === undefined ? undefined : sheet(n) }
  const out: Roadmap = { name: '', startDate: '', profile: { fields: {}, equipment: [], availability: [] }, notes: '', weeks: [], tests: [], events: [], warnings: [] }
  const tabs = sheet.names.flatMap(name => { const n = /^S\s*(\d+)$/i.exec(name.trim())?.[1]; return n ? [{ name, label: `S${Number(n)}` }] : [] })
  const profile = byName('ATHLETE')
  const planning = byName('PLANNIF') ?? byName('PLANIF')
  if (!profile && !planning && !tabs.length) return null

  if (profile) readProfile(profile, out)
  const plans = planning ? readPlanning(planning) : new Map<string, never>()
  const charge = byName('CHARGE')
  const loads = charge ? readLoads(charge) : new Map<string, Planned>()
  for (const { name, label } of tabs) {
    const s = sheet(name)!
    const p = plans.get(label)
    const date = p?.monday || toDate(cell(s, 2, 6))
    if (!date) {
      if (findRow(s, 'PROGRAMMATION ·')) out.warnings.push(`Semaine ${label} : date de début introuvable, semaine non reprise.`)
      continue
    }
    const week = readWeek(s, label, mondayOf(date), p?.plan ?? emptyWeekPlan(), loads, out.warnings)
    plans.delete(label)
    if (!week.sessions.length && !p?.filled && !week.checkin) continue
    week.plan.published = week.sessions.length > 0 && !p?.hidden
    out.weeks.push(week)
  }
  for (const [label, p] of plans) if (p.filled && p.monday) out.weeks.push({ label, monday: p.monday, plan: p.plan, checkin: null, sessions: [] })
  out.weeks.sort((a, b) => a.monday.localeCompare(b.monday))
  if (new Set(out.weeks.map(w => w.monday)).size < out.weeks.length) out.warnings.push('Deux semaines de la feuille portent la même date de début.')

  const start = out.weeks[0]?.monday ?? today
  for (const name of sheet.names.filter(n => /^TEST\s*\d+$/i.test(n.trim()))) {
    const t = readTest(sheet(name)!, name.trim().toUpperCase(), start, out.warnings)
    if (t) out.tests.push(t)
  }
  const agenda = byName('AGENDA')
  if (agenda) out.events = readEvents(agenda, out.warnings)
  if (planning) {
    const paid = findRow(planning, 'Facture payée')
    if (paid && [...planning.rows.get(paid)!.values()].includes('1')) out.warnings.push('Règlements non repris : la feuille indique les mois payés, mais pas les montants.')
  }
  return out
}

// --- Enregistrement ----------------------------------------------------------------

export interface RoadmapChoices { dates: Record<string, string>; skip: string[] }

const weekHasWorkouts = (db: Db, athleteId: number, monday: string) =>
  !!db.get('SELECT 1 AS x FROM workouts WHERE athlete_id = ? AND date BETWEEN ? AND ?', athleteId, monday, addDays(monday, 6))
const sameTest = (db: Db, athleteId: number, t: Test) => {
  const same = JSON.stringify(Object.entries(t.results).sort())
  return db.all('SELECT data FROM tests WHERE athlete_id = ?', athleteId).some(r => JSON.stringify(Object.entries(JSON.parse(r.data).results).sort()) === same)
}
const newEvents = (db: Db, athleteId: number, events: AgendaEventInput[]) => {
  const known = new Set(db.all('SELECT start, end, data FROM events WHERE athlete_id = ?', athleteId).map(r => { const d = JSON.parse(r.data); return [r.start, r.end, d.category, d.title].join('|') }))
  return events.filter(e => !known.has([e.start, e.end, e.category, e.title].join('|')))
}
/** Champs vides dans l'appli et remplis dans la feuille : l'import ne remplace jamais une saisie. */
const missingFields = (current: AthleteProfile, sheet: AthleteProfile) => Object.entries(sheet.fields).filter(([k]) => !current.fields[k])

export function previewRoadmap(db: Db, athleteId: number, athleteName: string, r: Roadmap): RoadmapPreview {
  const current: AthleteProfile = JSON.parse(db.get('SELECT profile FROM athletes WHERE user_id = ?', athleteId)!.profile)
  const words = (s: string) => normalizeName(s).split(/[^A-Z0-9]+/).filter(Boolean)
  const known = words(athleteName)
  return {
    athleteName: r.name, sameName: !r.name || words(r.name).some(w => known.includes(w)),
    weeks: r.weeks.filter(w => w.sessions.length).map(w => ({
      label: w.label, monday: w.monday, published: w.plan.published, exists: weekHasWorkouts(db, athleteId, w.monday),
      sessions: w.sessions.map(s => ({ key: s.key, title: s.title, date: s.date, slot: s.slot, dated: s.dated, exercises: s.items.map(i => i.input.name), withFeedback: !!s.feedback })),
    })),
    plannedOnly: r.weeks.filter(w => !w.sessions.length).length,
    tests: r.tests.map(t => ({ key: t.key, date: t.date, dated: t.dated, results: Object.keys(t.results).length, exists: sameTest(db, athleteId, t) })),
    profileFields: missingFields(current, r.profile).length, events: newEvents(db, athleteId, r.events).length, warnings: r.warnings,
  }
}

/**
 * Ajoute l'historique sans rien remplacer : une semaine qui a déjà des séances, un test ou un événement déjà présents sont laissés tels quels.
 * N'envoie aucune notification : l'athlète connaît déjà ce programme.
 */
export function importRoadmap(db: Db, athleteId: number, r: Roadmap, choices: RoadmapChoices): RoadmapResult {
  const result: RoadmapResult = { weeks: 0, workouts: 0, tests: 0, events: 0, profileFields: 0 }
  const skip = new Set(choices.skip)
  const bank = new Map<string, Exercise>()
  for (const e of db.all('SELECT * FROM exercises WHERE archived = 0 ORDER BY id DESC').map(rowToExercise) as Exercise[]) bank.set(normalizeName(e.name), e)

  db.tx(() => {
    // Relevé avant d'écrire : une séance redatée ne doit pas faire sauter la semaine où elle arrive.
    const weeks = r.weeks.filter(w => !weekHasWorkouts(db, athleteId, w.monday))
    for (const w of weeks) {
      const sessions = w.sessions.filter(s => !skip.has(s.key))
      if (w.sessions.length && !sessions.length) continue
      if (!db.get('SELECT 1 AS x FROM week_plans WHERE athlete_id = ? AND monday = ?', athleteId, w.monday)) saveWeekPlan(db, athleteId, w.monday, w.plan)
      if (w.checkin) db.run('INSERT INTO week_checkins VALUES (?, ?, ?) ON CONFLICT DO NOTHING', athleteId, w.monday, JSON.stringify(w.checkin))
      if (sessions.length) result.weeks++
      for (const s of sessions) {
        const date = choices.dates[s.key] ?? s.date
        const id = insertWorkout(db, athleteId, {
          date, slot: s.slot, title: s.title, instructions: '', plannedMinutes: s.plannedMinutes, plannedRpe: s.plannedRpe,
          items: s.items.map(({ input }) => {
            const e = bank.get(normalizeName(input.name))
            return {
              ...input, exerciseId: e?.id ?? null, category: e?.category ?? '', description: input.description || e?.description || '',
              videoUrl: input.videoUrl || e?.videoUrl || '', sheetUrl: input.sheetUrl || e?.sheetUrl || '', timer: guessTimer(input.modalities, input.sets, input.restSets),
            }
          }),
        })
        const rows = getWorkouts(db, 'w.id = ?', id)[0]!.items
        s.items.forEach((i, n) => { if (i.feedback) db.run('INSERT INTO item_feedback VALUES (?, ?)', rows[n]!.id, JSON.stringify(i.feedback)) })
        // Déjà vu : l'historique ne doit pas remplir la liste « à relire » du coach.
        if (s.feedback) db.run('INSERT INTO workout_feedback (workout_id, data, at, seen) VALUES (?, ?, ?, 1)', id, JSON.stringify(s.feedback), `${date}T18:00:00.000Z`)
        result.workouts++
      }
    }
    for (const t of r.tests) {
      if (skip.has(t.key) || sameTest(db, athleteId, t)) continue
      const { key, dated: _d, date, ...data } = t
      db.run('INSERT INTO tests (date, data, athlete_id) VALUES (?, ?, ?)', choices.dates[key] ?? date, JSON.stringify(data), athleteId)
      result.tests++
    }
    for (const { start, end, ...data } of newEvents(db, athleteId, r.events)) {
      db.run('INSERT INTO events (start, end, data, athlete_id) VALUES (?, ?, ?, ?)', start, end, JSON.stringify(data), athleteId)
      result.events++
    }

    const a = db.get('SELECT profile, start_date, coach_notes FROM athletes WHERE user_id = ?', athleteId)!
    const profile: AthleteProfile = JSON.parse(a.profile)
    const missing = missingFields(profile, r.profile)
    for (const [k, v] of missing) profile.fields[k] = v
    result.profileFields = missing.length
    if (!profile.equipment.length) profile.equipment = r.profile.equipment
    if (!profile.availability.length) profile.availability = r.profile.availability
    const start = r.startDate || r.weeks[0]?.monday || a.start_date
    const notes = r.notes && !a.coach_notes.includes(r.notes) ? long([a.coach_notes, r.notes].filter(Boolean).join('\n\n')) : a.coach_notes
    db.run('UPDATE athletes SET profile = ?, start_date = ?, coach_notes = ? WHERE user_id = ?', JSON.stringify(profile), start < a.start_date ? start : a.start_date, notes, athleteId)
  })
  return result
}
