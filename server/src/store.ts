import {
  addMonths, emptyCheckin, emptyWeekPlan, mondayOf, PLAN_MONTHS, todayIso,
  type Athlete, type MoveRequest, type Payment, type PayMethod, type PlanKind, type Workout, type WorkoutInput,
} from '@cruxplan/shared'
import type { Db, Row } from './db.ts'

/** Erreur attendue : son message est affiché tel quel dans les applis. */
export class ApiError extends Error {
  status: number
  code: string | undefined
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}
export const notFound = () => new ApiError(404, 'Introuvable')

export const rowToExercise = (r: Row) => ({ id: r.id, category: r.category, name: r.name, sheet: '', ...JSON.parse(r.data) })
/** Sans le texte des fiches : la banque en compte des centaines. */
export const listExercises = (db: Db) => db.all('SELECT * FROM exercises WHERE archived = 0 ORDER BY category, name').map(r => {
  const { sheet, ...e } = rowToExercise(r)
  return { ...e, hasSheet: !!sheet }
})

/** Joint les fiches lues dans la banque, pas copiées : une correction du coach vaut aussi pour les séances déjà créées. */
export function withSheets(db: Db, w: Workout): Workout {
  const ids = w.items.flatMap(i => i.exerciseId ?? [])
  const sheets = new Map(db.all("SELECT id, json_extract(data, '$.sheet') AS sheet FROM exercises WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(ids)).map(r => [r.id as number, r.sheet as string | null]))
  return { ...w, items: w.items.map(i => ({ ...i, sheet: sheets.get(i.exerciseId!) ?? '' })) }
}

const ATHLETE_SQL = 'SELECT a.*, u.name, u.email, u.active, u.password IS NOT NULL AS activated FROM athletes a JOIN users u ON u.id = a.user_id'

export function rowToAthlete(r: Row, forCoach: boolean): Athlete {
  const base: Athlete = {
    id: r.user_id, role: 'athlete', name: r.name, email: r.email, active: !!r.active, activated: !!r.activated,
    access: r.access, startDate: r.start_date, profile: JSON.parse(r.profile), synthesis: JSON.parse(r.synthesis),
  }
  return forCoach ? { ...base, coachNotes: r.coach_notes, plan: r.plan, priceCents: r.price_cents, payMethods: r.pay_methods && JSON.parse(r.pay_methods) } : base
}
export const listAthletes = (db: Db, coachId: number) =>
  db.all(`${ATHLETE_SQL} WHERE a.coach_id = ? ORDER BY u.active DESC, u.name COLLATE NOCASE`, coachId).map(r => rowToAthlete(r, true))
export const athleteRow = (db: Db, id: number) => db.get(`${ATHLETE_SQL} WHERE a.user_id = ?`, id)

export function getWorkouts(db: Db, where: string, ...args: (string | number)[]): Workout[] {
  const rows = db.all(
    `SELECT w.*, f.data AS fb, f.at AS fb_at, f.seen AS fb_seen FROM workouts w LEFT JOIN workout_feedback f ON f.workout_id = w.id
     WHERE ${where} ORDER BY w.date, CASE w.slot WHEN 'Matin' THEN 0 WHEN 'Midi' THEN 1 WHEN 'Après-midi' THEN 2 ELSE 3 END, w.id`, ...args)
  if (!rows.length) return []
  const items = new Map<number, Workout['items']>()
  const all = db.all(
    `SELECT i.*, f.data AS fb FROM items i LEFT JOIN item_feedback f ON f.item_id = i.id
     WHERE i.workout_id IN (SELECT value FROM json_each(?)) ORDER BY i.position`, JSON.stringify(rows.map(r => r.id)))
  for (const i of all) {
    const list = items.get(i.workout_id) ?? []
    list.push({ ...JSON.parse(i.data), id: i.id, feedback: i.fb ? JSON.parse(i.fb) : null })
    items.set(i.workout_id, list)
  }
  return rows.map(r => ({
    id: r.id, athleteId: r.athlete_id, date: r.date, slot: r.slot, title: r.title, instructions: r.instructions,
    plannedMinutes: r.planned_minutes, plannedRpe: r.planned_rpe, items: items.get(r.id) ?? [],
    feedback: r.fb ? { ...JSON.parse(r.fb), at: r.fb_at, seen: !!r.fb_seen } : null,
  }))
}

export function insertWorkout(db: Db, athleteId: number, w: WorkoutInput): number {
  const { id } = db.run('INSERT INTO workouts (athlete_id, date, slot, title, instructions, planned_minutes, planned_rpe) VALUES (?, ?, ?, ?, ?, ?, ?)',
    athleteId, w.date, w.slot, w.title, w.instructions, w.plannedMinutes, w.plannedRpe ?? null)
  w.items.forEach((it, pos) => insertItem(db, id, pos, it))
  return id
}

function insertItem(db: Db, workoutId: number, position: number, item: WorkoutInput['items'][number]) {
  const { id: _id, ...data } = item
  db.run('INSERT INTO items (workout_id, position, data) VALUES (?, ?, ?)', workoutId, position, JSON.stringify(data))
}

/** Met à jour le prévu en conservant l'identité des lignes, donc les retours déjà saisis par l'athlète. */
export function updateWorkout(db: Db, id: number, w: WorkoutInput) {
  const existing = new Map(db.all('SELECT i.id, f.item_id FROM items i LEFT JOIN item_feedback f ON f.item_id = i.id WHERE i.workout_id = ?', id).map(r => [r.id as number, !!r.item_id]))
  const kept = new Set(w.items.flatMap(i => (i.id ? [i.id] : [])))
  for (const [itemId, hasFeedback] of existing) {
    if (kept.has(itemId)) continue
    if (hasFeedback) throw new ApiError(409, 'Un exercice retiré contient déjà un retour de l’athlète : garde-le dans la séance.')
    db.run('DELETE FROM items WHERE id = ?', itemId)
  }
  db.run('UPDATE workouts SET date = ?, slot = ?, title = ?, instructions = ?, planned_minutes = ? WHERE id = ?', w.date, w.slot, w.title, w.instructions, w.plannedMinutes, id)
  if (w.plannedRpe !== undefined) db.run('UPDATE workouts SET planned_rpe = ? WHERE id = ?', w.plannedRpe, id)
  w.items.forEach((it, pos) => {
    if (it.id && existing.has(it.id)) {
      const { id: itemId, ...data } = it
      db.run('UPDATE items SET position = ?, data = ? WHERE id = ?', pos, JSON.stringify(data), itemId!)
    } else insertItem(db, id, pos, it)
  })
}

/** Copie le prévu seulement : ni les retours de l'athlète, ni les commentaires que le coach leur a faits. */
export const asTemplate = (w: Workout, date: string): WorkoutInput => ({
  date, slot: w.slot, title: w.title, instructions: w.instructions, plannedMinutes: w.plannedMinutes, plannedRpe: w.plannedRpe,
  items: w.items.map(({ id: _i, feedback: _f, sheet: _s, ...it }) => ({ ...it, coachComment: '' })),
})

export function getWeek(db: Db, athleteId: number, monday: string) {
  const p = db.get('SELECT * FROM week_plans WHERE athlete_id = ? AND monday = ?', athleteId, monday)
  const c = db.get('SELECT * FROM week_checkins WHERE athlete_id = ? AND monday = ?', athleteId, monday)
  return {
    monday,
    plan: p ? { ...emptyWeekPlan(), ...JSON.parse(p.data), published: !!p.published } : emptyWeekPlan(),
    checkin: c ? { ...emptyCheckin(), ...JSON.parse(c.data) } : emptyCheckin(),
  }
}
export function saveWeekPlan(db: Db, athleteId: number, monday: string, plan: ReturnType<typeof emptyWeekPlan>) {
  const { published, ...data } = plan
  db.run('INSERT INTO week_plans VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET published = excluded.published, data = excluded.data',
    athleteId, monday, published ? 1 : 0, JSON.stringify(data))
}
export const isPublished = (db: Db, athleteId: number, date: string) =>
  !!db.get('SELECT 1 AS x FROM week_plans WHERE athlete_id = ? AND monday = ? AND published = 1', athleteId, mondayOf(date))

export function getMoves(db: Db, where: string, ...args: (string | number)[]): MoveRequest[] {
  return db.all(
    `SELECT m.*, w.title, w.athlete_id, u.name FROM moves m JOIN workouts w ON w.id = m.workout_id JOIN users u ON u.id = w.athlete_id
     JOIN athletes a ON a.user_id = w.athlete_id WHERE ${where} ORDER BY m.id DESC LIMIT 100`, ...args,
  ).map(r => ({
    id: r.id, athleteId: r.athlete_id, athleteName: r.name, workoutId: r.workout_id, workoutTitle: r.title,
    fromDate: r.from_date, toDate: r.to_date, toSlot: r.to_slot, reason: r.reason, status: r.status,
  }))
}

/** Stripe refuse les montants inférieurs à 0,50 €. */
export const MIN_ONLINE_CENTS = 50

/** Moyens proposés à un athlète : son réglage, sinon celui du coach, limité à ce que Stripe accepte. */
export function payMethods(r: Row): PayMethod[] {
  if (!r.enabled) return []
  const available: PayMethod[] = JSON.parse(r.available)
  return (JSON.parse(r.pay_methods ?? r.methods) as PayMethod[]).filter(m => available.includes(m))
}

/** « En retard » n'est jamais enregistré : c'est un paiement en attente dont l'échéance est passée. */
export function getPayments(db: Db, where: string, ...args: (string | number)[]): Payment[] {
  const today = todayIso()
  return db.all(
    `SELECT p.*, u.name, a.pay_methods, s.enabled, s.methods, s.available FROM payments p JOIN users u ON u.id = p.athlete_id
     JOIN athletes a ON a.user_id = p.athlete_id LEFT JOIN payment_settings s ON s.coach_id = a.coach_id
     WHERE ${where} ORDER BY p.due DESC, p.id DESC`, ...args,
  ).map(r => ({
    id: r.id, athleteId: r.athlete_id, athleteName: r.name, label: r.label, amountCents: r.amount_cents, due: r.due,
    paidAt: r.paid_at, status: r.status === 'pending' && r.due < today && r.checkout_state !== 'processing' ? 'overdue' : r.status,
    online: r.checkout_state === 'open' ? null : r.checkout_state,
    payable: payMethods(r).length > 0 && r.status === 'pending' && r.checkout_state !== 'processing' && r.amount_cents >= MIN_ONLINE_CENTS,
  }))
}

/** Une fois un règlement confirmé, prépare l'échéance suivante selon la formule de l'athlète. */
export function createNextPayment(db: Db, p: { athlete_id: number; due: string }) {
  const a = db.get('SELECT a.plan, a.price_cents, u.active FROM athletes a JOIN users u ON u.id = a.user_id WHERE a.user_id = ?', p.athlete_id)!
  const months = PLAN_MONTHS[a.plan as PlanKind]
  if (!a.active || !months || !a.price_cents) return
  const due = addMonths(p.due, months)
  if (db.get('SELECT 1 AS x FROM payments WHERE athlete_id = ? AND due >= ?', p.athlete_id, due)) return
  db.run("INSERT INTO payments (athlete_id, label, amount_cents, due, status) VALUES (?, ?, ?, ?, 'pending')",
    p.athlete_id, `Formule ${(a.plan as string).toLowerCase()}`, a.price_cents, due)
}

export function notify(db: Db, userId: number, kind: string, text: string, ref: { athleteId?: number; workoutId?: number; dedupe?: string } = {}) {
  db.run('INSERT INTO notifications (user_id, kind, text, athlete_id, workout_id, at, dedupe, pushed) VALUES (?, ?, ?, ?, ?, ?, ?, 0) ON CONFLICT DO NOTHING',
    userId, kind, text, ref.athleteId ?? null, ref.workoutId ?? null, new Date().toISOString(), ref.dedupe ?? null)
}
