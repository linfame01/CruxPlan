import { z } from 'zod'
import { DAY_AVAILABILITY, FATIGUE, PAY_METHODS, PLANS, SLOTS } from '@cruxplan/shared'

const short = z.string().trim().max(300)
const long = z.string().trim().max(8000)
const fiche = z.string().trim().max(20_000)
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s)
export const date = z.string().refine(isDate, 'Date invalide')
export const monday = date.refine(s => new Date(`${s}T00:00:00Z`).getUTCDay() === 1, 'La semaine doit commencer un lundi')
const slot = z.enum(SLOTS)
const url = z.string().trim().max(1000).refine(s => s === '' || /^https:\/\//i.test(s), 'Le lien doit commencer par https://')
const scale = z.number().min(0).max(10).nullable()
export const id = z.coerce.number().int().positive()
const password = z.string().min(10, 'Le mot de passe doit faire au moins 10 caractères').max(200)
const email = z.email('Adresse e-mail invalide').max(200)

const timer = z.object({
  work: z.number().int().min(0).max(7200), rest: z.number().int().min(0).max(7200), reps: z.number().int().min(1).max(100),
  sets: z.number().int().min(1).max(50), restSets: z.number().int().min(0).max(7200),
}).nullable()

export const login = z.object({ email: z.string().max(200), password: z.string().max(200) })
export const activate = z.object({ email: z.string().max(200), code: z.string().max(40), password })
export const changePassword = z.object({ current: z.string().max(200), password })

export const exercise = z.object({
  category: short.min(1), name: short.min(1, 'Le nom est obligatoire'), objective: long, description: long, instructions: long, modalities: long,
  intensity: long, progression: long, zone: short, material: short, videoUrl: url, sheetUrl: url, timer,
  // Absente quand une appli antérieure à la 1.4 enregistre : la fiche est alors conservée.
  sheet: fiche.optional(),
})
export const fiches = z.object({ sheets: z.array(z.object({ id, sheet: fiche.min(1) })).max(1000) })

export const newAthlete = z.object({ name: short.min(1, 'Le nom est obligatoire'), email })
const payMethods = z.array(z.enum(PAY_METHODS)).max(PAY_METHODS.length)
export const patchAthlete = z.object({
  name: short.min(1), email, active: z.boolean(), access: z.enum(['normal', 'limited']), startDate: date, coachNotes: long,
  plan: z.enum(PLANS), priceCents: z.number().int().min(0).max(10_000_000), payMethods: payMethods.nullable(),
  synthesis: z.object({ strengths: long, priorities: long, nextCycle: long }),
}).partial()
export const profile = z.object({
  fields: z.record(z.string().max(40), z.string().max(4000)), equipment: z.array(short).max(60), availability: z.array(short).max(28),
})

export const googleSheet = z.object({ link: z.string().max(1000) })
/** Reprise d'une feuille de route : dates corrigées et éléments écartés par le coach, par clé (« S5-2 », « TEST 1 »). */
export const roadmapChoices = z.object({
  dates: z.record(z.string().max(20), date).default({}), skip: z.array(z.string().max(20)).max(500).default([]),
})

export const weekPlan = z.object({
  published: z.boolean(), phase: short, cycle: short, microcycle: short, milestone: short, focus: long,
  dominants: z.array(short).length(7), instructions: long, vigilance: long, review: long,
})
export const checkin = z.object({
  form: scale, motivation: scale, note: long,
  days: z.array(z.object({
    constraints: long, availability: z.enum(['', ...DAY_AVAILABILITY]), sleep: short, cycleDay: short, symptoms: short, impact: short,
  })).length(7),
})

const item = z.object({
  id: id.optional(), exerciseId: id.nullable(), category: short, name: short.min(1, 'Chaque exercice doit avoir un nom'), section: short,
  description: long, instructions: long, modalities: long, effort: short, sets: short, reps: short, load: short, restSets: short, restNext: short,
  videoUrl: url, sheetUrl: url, timer, coachComment: long,
})
export const workout = z.object({
  date, slot, title: short.min(1, 'La séance doit avoir un titre'), instructions: long,
  plannedMinutes: z.number().int().min(0).max(1440).nullable(),
  // Absent quand une appli antérieure à la 1.5 enregistre : la valeur est alors conservée.
  plannedRpe: scale.optional(), items: z.array(item).max(60),
})
export const move = z.object({ date, slot })
export const duplicate = z.object({ date, slot, athleteId: id.optional() })
export const moveItem = z.object({ workoutId: id })
export const duplicateWeeks = z.object({ to: monday, count: z.number().int().min(1).max(12) })

const side = { reps: z.number().min(0).max(9999).nullable(), load: z.number().min(-500).max(999).nullable() }
export const feedback = z.object({
  workout: z.object({
    status: z.enum(['done', 'partial', 'skipped']), minutes: z.number().int().min(0).max(1440).nullable(), rpe: scale,
    fatigue: z.enum(['', ...FATIGUE]), muscleFatigue: z.enum(['', ...FATIGUE]), form: scale, motivation: scale, pain: long, comment: long,
  }).nullable(),
  items: z.record(z.string().regex(/^\d+$/), z.object({
    done: z.boolean(), load: short, sets: short, reps: short, attempts: short, rpe: scale, notes: long,
    // Absent des applis antérieures à la 1.5.
    setLog: z.array(z.object({ done: z.boolean(), ...side, right: z.object(side).nullable(), rpe: scale.optional() })).max(30).optional(),
  })),
})

export const moveRequest = z.object({ workoutId: id, toDate: date, toSlot: slot, reason: long })
export const moveDecision = z.object({ accept: z.boolean() })
export const event = z.object({
  start: date, end: date, category: short.min(1), title: short, availability: short.min(1), priority: short, details: long,
}).refine(e => e.end >= e.start, 'La date de fin doit suivre la date de début')
export const test = z.object({
  date, weight: z.number().min(20).max(250).nullable(), notes: long, results: z.record(z.string().max(40), short),
  custom: z.array(z.object({ label: short, value: short, unit: short })).max(40),
})
export const message = z.object({ text: long.min(1), workoutId: id.nullable() })
export const device = z.object({ token: z.string().regex(/^[\w:.-]{20,1000}$/) })
export const comment = z.object({ text: long })
export const payment = z.object({
  label: short.min(1), amountCents: z.number().int().min(0).max(10_000_000), due: date, status: z.enum(['paid', 'pending', 'check']), paidAt: date.nullable(),
})
export const range = z.object({ from: date, to: date })
export const checkout = z.object({ native: z.boolean() })
export const onlinePayments = z.object({
  key: z.string().trim().max(300)
    .refine(k => !k.startsWith('sk_live_'), 'Cette clé donne tous les droits sur le compte Stripe. Crée plutôt une clé limitée, qui commence par rk_live_.')
    .refine(k => /^(rk_(live|test)|sk_test)_\w+$/.test(k), 'Ce n’est pas une clé Stripe utilisable ici : elle doit commencer par rk_live_, rk_test_ ou sk_test_.').optional(),
  enabled: z.boolean(), methods: payMethods,
})
