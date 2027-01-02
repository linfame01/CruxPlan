import type { TimerConfig } from './timer.ts'

export type Role = 'coach' | 'athlete'

export interface User { id: number; role: Role; name: string; email: string }

export const CATEGORIES = [
  'DOIGT', 'BRAS', 'FORCE ET PUISSANCE', 'ENDURANCE', 'TECHNIQUE', 'RENFO', 'ABDOS', 'SOUPLESSE',
] as const

export interface Exercise {
  id: number
  category: string
  name: string
  objective: string
  description: string
  instructions: string
  modalities: string
  intensity: string
  progression: string
  zone: string
  material: string
  videoUrl: string
  sheetUrl: string
  timer: TimerConfig | null
  /** Texte de la fiche (voir fiche.ts). Absent des listes, où `hasSheet` dit seulement si elle existe. */
  sheet?: string
  hasSheet?: boolean
  /** Fichier Word d'origine, d'après l'inventaire de la banque. */
  sheetFile?: string
}

// --- Fiche athlète -------------------------------------------------------------

export type FieldKind = 'text' | 'number' | 'date' | 'long' | 'choice'
export interface ProfileField { key: string; label: string; kind: FieldKind; options?: string[] }
export interface ProfileSection { title: string; fields: ProfileField[] }

const f = (key: string, label: string, kind: FieldKind = 'text', options?: string[]): ProfileField => ({ key, label, kind, options })

/** Reprend l'onglet ATHLETE de la feuille de route. */
export const PROFILE_SECTIONS: ProfileSection[] = [
  { title: 'Identité', fields: [
    f('phone', 'Téléphone'), f('age', 'Âge', 'number'), f('height', 'Taille (cm)', 'number'),
    f('weight', 'Poids actuel (kg)', 'number'), f('wingspan', 'Envergure (cm)', 'number'),
    f('hand', 'Main dominante', 'choice', ['Droite', 'Gauche', 'Ambidextre']),
  ] },
  { title: 'Profil grimpeur', fields: [
    f('practice', 'Pratique principale', 'choice', ['Bloc', 'Difficulté', 'Grande voie']),
    f('years', 'Années de pratique régulière', 'number'),
    f('boulderMax', 'Bloc max actuel'), f('boulderFlash', 'Bloc flash actuel'),
    f('routeMax', 'Voie max actuelle'), f('routeOnsight', 'Voie à vue actuelle'),
  ] },
  { title: 'Objectifs', fields: [
    f('goal', 'Objectif précis', 'long'), f('goalDate', 'Échéance', 'date'),
    f('goalCriterion', 'Critère de réussite'), f('milestones', 'Échéances intermédiaires', 'long'),
  ] },
  { title: 'Habitudes d’entraînement', fields: [
    f('sessionsPossible', 'Séances réalisables / semaine', 'number'),
    f('weekend', 'Disponible le week-end ?', 'choice', ['Oui', 'Non', 'Variable']),
    f('sessionsUsual', 'Séances habituelles / semaine', 'number'), f('volumeUsual', 'Volume habituel (h / semaine)', 'number'),
    f('structured', 'Entraînement structuré', 'choice', ['Jamais', 'Occasionnel', 'Régulier']),
    f('stylesLiked', 'Styles préférés'), f('stylesToWork', 'Styles à développer'),
    f('boardLevel', 'Renforcement / poutre', 'choice', ['Aucune expérience', 'Débutant', 'Intermédiaire', 'Expérimenté']),
  ] },
  { title: 'Santé', fields: [
    f('pain', 'Douleur / gêne actuelle', 'long'), f('painImpact', 'Impact sur la pratique'),
    f('injuries', 'Blessures antérieures pertinentes', 'long'), f('restrictions', 'Restrictions / recommandations', 'long'),
    f('sleepHours', 'Durée moyenne du sommeil'),
    f('sleepQuality', 'Qualité du sommeil', 'choice', ['Mauvaise', 'Plutôt mauvaise', 'Moyenne', 'Bonne', 'Très bonne']),
    f('stress', 'Stress / charge mentale', 'choice', ['Très faible', 'Faible', 'Modéré', 'Élevé', 'Très élevé']),
    f('cycleTracking', 'Suivi du cycle menstruel', 'choice', ['Non', 'Oui']),
  ] },
  { title: 'Contexte de vie', fields: [
    f('job', 'Activité principale', 'choice', ['Travail à temps plein', 'Travail à temps partiel', 'Études', 'Travail + études', 'Sans activité professionnelle actuellement', 'Autre']),
    f('jobHours', 'Horaires de travail / études', 'choice', ['Réguliers', 'Variables', 'Décalés', 'Travail de nuit', 'Très variables / imprévisibles']),
    f('physicalJob', 'Travail physique / manuel', 'choice', ['Non', 'Oui, modérément', 'Oui, fortement']),
    f('travel', 'Déplacements fréquents', 'choice', ['Non', 'Occasionnels', 'Réguliers', 'Très fréquents']),
    f('constraints', 'Contraintes importantes actuelles', 'long'),
  ] },
]

export const EQUIPMENT: Record<string, string[]> = {
  Escalade: ['Salle de bloc', 'Salle de voie', 'Falaise', 'Spray wall', 'Moonboard', 'Kilterboard', 'Pan maison'],
  Doigts: ['Poutre', 'Tindeq', 'Poulie de délestage', 'No hang'],
  Renforcement: ['Anneaux', 'Haltères', 'Élastiques', 'TRX', 'Barre de traction', 'Charges / disques'],
}

export const SLOTS = ['Matin', 'Midi', 'Après-midi', 'Soir'] as const
export type Slot = (typeof SLOTS)[number]

export interface AthleteProfile {
  fields: Record<string, string>
  equipment: string[]
  /** Créneaux disponibles, au format « jour-créneau » : « 0-Matin » = lundi matin. */
  availability: string[]
}

export const PLANS = ['Mensuelle', 'Trimestrielle', 'Annuelle', 'Autre'] as const
export type PlanKind = (typeof PLANS)[number]
export const PLAN_MONTHS: Record<PlanKind, number> = { Mensuelle: 1, Trimestrielle: 3, Annuelle: 12, Autre: 0 }

/** Synthèse des tests, rédigée par le coach et visible par l'athlète. */
export interface Synthesis { strengths: string; priorities: string; nextCycle: string }

export interface Athlete extends User {
  active: boolean
  activated: boolean
  access: 'normal' | 'limited'
  startDate: string
  profile: AthleteProfile
  synthesis: Synthesis
  /** Réservés au coach : absents des réponses envoyées à l'athlète. */
  coachNotes?: string
  plan?: PlanKind
  priceCents?: number
  /** Moyens de paiement propres à cet athlète ; null = réglage général du coach. */
  payMethods?: PayMethod[] | null
}

// --- Planification -------------------------------------------------------------

export const PHASES = ['DÉCOUVERTE', 'ACCUMULATION', 'INTENSIFICATION', 'AFFÛTAGE', 'TRANSITION']
export const CYCLES = ['Base', 'Force', 'Puissance', 'Résistance', 'Endurance', 'Affûtage', 'Compétition', 'Transition', 'Récupération']
export const MICROCYCLES = ['Développement', 'Décharge', 'Récupération', 'Maintien']
export const DOMINANTS = ['Base', 'Force', 'Puissance', 'Résistance', 'Endurance', 'Technique', 'Projet', 'Renforcement', 'Mobilité', 'Tests', 'Compétition', 'Repos']

export const DAY_AVAILABILITY = ['Totale', 'Normale', 'Réduite', 'Indisponible']
export const SLEEP = ['Très réparateur', 'Réparateur', 'Peu réparateur', 'Non réparateur']
export const SYMPTOMS = ['Aucun', 'Légers', 'Modérés', 'Forts']
export const IMPACT = ['Aucun', 'Faible', 'Modéré', 'Fort']

/** Partie coach de la semaine. */
export interface WeekPlan {
  published: boolean
  phase: string
  cycle: string
  microcycle: string
  milestone: string
  focus: string
  dominants: string[]
  instructions: string
  vigilance: string
  review: string
}

export interface DayCheckin {
  constraints: string
  availability: string
  sleep: string
  cycleDay: string
  symptoms: string
  impact: string
}

/** Partie athlète de la semaine. */
export interface WeekCheckin { form: number | null; motivation: number | null; note: string; days: DayCheckin[] }

export interface Week { monday: string; plan: WeekPlan; checkin: WeekCheckin }

export const emptyWeekPlan = (): WeekPlan => ({
  published: false, phase: '', cycle: '', microcycle: '', milestone: '', focus: '',
  dominants: Array(7).fill(''), instructions: '', vigilance: '', review: '',
})
export const emptyDay = (): DayCheckin => ({ constraints: '', availability: '', sleep: '', cycleDay: '', symptoms: '', impact: '' })
export const emptyCheckin = (): WeekCheckin => ({ form: null, motivation: null, note: '', days: Array.from({ length: 7 }, emptyDay) })

export const SECTIONS = ['Échauffement', 'Corps de séance', 'Retour au calme']

/** Ligne d'exercice telle que prescrite par le coach. */
export interface WorkoutItemInput {
  id?: number
  exerciseId: number | null
  category: string
  name: string
  section: string
  description: string
  instructions: string
  modalities: string
  effort: string
  sets: string
  reps: string
  load: string
  restSets: string
  restNext: string
  videoUrl: string
  sheetUrl: string
  timer: TimerConfig | null
  coachComment: string
}

/** Une série. `right` : main ou côté droit quand l'athlète note les deux côtés, `reps` et `load` valent alors pour le gauche. */
export interface SetSide { reps: number | null; load: number | null }
/** `rpe` : effort ressenti sur la série, les deux côtés ensemble. */
export interface SetEntry extends SetSide { done: boolean; right: SetSide | null; rpe?: number | null }

/** Ligne d'exercice telle que réalisée par l'athlète. Stockée à part : ne remplace jamais le prévu. */
export interface ItemFeedback {
  done: boolean
  load: string
  sets: string
  reps: string
  attempts: string
  rpe: number | null
  notes: string
  /** Détail série par série. `load`, `sets` et `reps` en gardent le résumé, lu par les anciennes applis. */
  setLog?: SetEntry[]
}

export interface WorkoutItem extends WorkoutItemInput {
  id: number
  feedback: ItemFeedback | null
  /** Fiche actuelle de l'exercice dans la banque, jointe à l'ouverture d'une séance. */
  sheet?: string
}

export interface WorkoutInput {
  date: string
  slot: Slot
  title: string
  instructions: string
  plannedMinutes: number | null
  /** Difficulté prévue de toute la séance, de 0 à 10. Absente avec un serveur antérieur à la 1.5. */
  plannedRpe?: number | null
  items: WorkoutItemInput[]
}

export const STATUSES = { done: 'Réalisée', partial: 'Adaptée', skipped: 'Annulée' } as const
export type WorkoutStatus = keyof typeof STATUSES
export const FATIGUE = ['Faible', 'Modérée', 'Élevée']

export interface WorkoutFeedback {
  status: WorkoutStatus
  minutes: number | null
  rpe: number | null
  fatigue: string
  muscleFatigue: string
  form: number | null
  motivation: number | null
  pain: string
  comment: string
}

export interface Workout extends Omit<WorkoutInput, 'items'> {
  id: number
  athleteId: number
  items: WorkoutItem[]
  feedback: (WorkoutFeedback & { at: string; seen: boolean }) | null
}

export const emptyItemFeedback = (): ItemFeedback => ({ done: false, load: '', sets: '', reps: '', attempts: '', rpe: null, notes: '' })

export interface MoveRequest {
  id: number
  athleteId: number
  athleteName: string
  workoutId: number
  workoutTitle: string
  fromDate: string
  toDate: string
  toSlot: Slot
  reason: string
  status: 'pending' | 'accepted' | 'refused'
}

export const EVENT_CATEGORIES = ['Compétition', 'Objectif', 'Vacances', 'Week-end famille', 'Déplacement', 'Stage / sortie', 'Contrainte pro / perso', 'Repos', 'Autre']
export const EVENT_AVAILABILITY = ['Sans entraînement', 'Entraînement adapté', 'Disponible', 'À confirmer']
export const EVENT_PRIORITIES = ['Principal', 'Secondaire', 'À définir']

export interface AgendaEventInput {
  start: string; end: string; category: string; title: string; availability: string; priority: string; details: string
}
export interface AgendaEvent extends AgendaEventInput { id: number }

// --- Tests ---------------------------------------------------------------------

export interface TestDef { key: string; label: string; unit: string; day: string; withBodyweight?: boolean; text?: boolean }

/** Reprend l'onglet TEST. Les tests lestés n'enregistrent que le lest ajouté. */
export const TESTS: TestDef[] = [
  { key: 'halfCrimp', label: 'Suspension semi-arqué', unit: 'kg de lest', day: 'Force maximale et force critique', withBodyweight: true },
  { key: 'threeFinger', label: 'Suspension 3 doigts tendus', unit: 'kg de lest', day: 'Force maximale et force critique', withBodyweight: true },
  { key: 'fourFinger', label: 'Suspension 4 doigts tendus', unit: 'kg de lest', day: 'Force maximale et force critique', withBodyweight: true },
  { key: 'pullups', label: 'Traction max PDC', unit: 'reps', day: 'Force maximale et force critique' },
  { key: 'pullup1rm', label: 'Traction 1 RM', unit: 'kg de lest', day: 'Force maximale et force critique', withBodyweight: true },
  { key: 'criticalForce', label: 'Force critique 7 s / 3 s', unit: 'min', day: 'Force maximale et force critique' },
  { key: 'lockR', label: 'Blocage PDC 90° (droit)', unit: 's', day: 'Blocages, gainage et poussée' },
  { key: 'lockL', label: 'Blocage PDC 90° (gauche)', unit: 's', day: 'Blocages, gainage et poussée' },
  { key: 'lockWR', label: 'Blocage lesté 7 s (droit)', unit: 'kg de lest', day: 'Blocages, gainage et poussée', withBodyweight: true },
  { key: 'lockWL', label: 'Blocage lesté 7 s (gauche)', unit: 'kg de lest', day: 'Blocages, gainage et poussée', withBodyweight: true },
  { key: 'lockW2', label: 'Blocage lesté 7 s (2 bras)', unit: 'kg de lest', day: 'Blocages, gainage et poussée', withBodyweight: true },
  { key: 'coreLevel', label: 'Gainage, niveau', unit: 'niveau', day: 'Blocages, gainage et poussée', text: true },
  { key: 'coreTime', label: 'Gainage, durée', unit: 's', day: 'Blocages, gainage et poussée' },
  { key: 'dips', label: 'Dips PDC', unit: 'reps', day: 'Blocages, gainage et poussée' },
  { key: 'dips1rm', label: 'Dips 1 RM', unit: 'kg de lest', day: 'Blocages, gainage et poussée', withBodyweight: true },
  { key: 'repeaters60', label: 'Repeaters 7 s / 3 s à 60 %', unit: 'reps', day: 'Résistance et endurance' },
  { key: 'repeaters90', label: 'Repeaters 3 s / 3 s à 90 %', unit: 'reps', day: 'Résistance et endurance' },
]

export interface CustomResult { label: string; value: string; unit: string }
export interface TestInput {
  date: string
  weight: number | null
  notes: string
  results: Record<string, string>
  custom: CustomResult[]
}
export interface TestSession extends TestInput { id: number }

// --- Reprise d'une feuille de route Excel ----------------------------------------

export interface RoadmapSession {
  /** « S5-2 » : semaine S5, séance 2. */
  key: string
  title: string
  date: string
  slot: Slot
  exercises: string[]
  withFeedback: boolean
  /** Faux quand la feuille ne dit pas quel jour : la date est alors une proposition. */
  dated: boolean
}
export interface RoadmapWeek { label: string; monday: string; published: boolean; exists: boolean; sessions: RoadmapSession[] }
export interface RoadmapTest { key: string; date: string; dated: boolean; results: number; exists: boolean }
export interface RoadmapPreview {
  athleteName: string
  sameName: boolean
  weeks: RoadmapWeek[]
  /** Semaines dont seul le cycle ou la dominante est prévu. */
  plannedOnly: number
  tests: RoadmapTest[]
  profileFields: number
  events: number
  warnings: string[]
}
export interface RoadmapResult { weeks: number; workouts: number; tests: number; events: number; profileFields: number }

// --- Échanges et administration ------------------------------------------------

export interface Message {
  id: number; athleteId: number; senderId: number; senderName: string
  workoutId: number | null; workoutTitle: string | null; text: string; at: string
}

export interface Notification {
  id: number; kind: string; text: string; athleteId: number | null; workoutId: number | null; at: string; read: boolean
}

export type PaymentStatus = 'paid' | 'pending' | 'overdue' | 'check'
export const PAYMENT_LABELS: Record<PaymentStatus, string> = { paid: 'Payé', pending: 'En attente', overdue: 'En retard', check: 'À vérifier' }

export interface PaymentInput { label: string; amountCents: number; due: string; status: 'paid' | 'pending' | 'check'; paidAt: string | null }
export interface Payment extends Omit<PaymentInput, 'status'> {
  id: number; athleteId: number; athleteName: string; status: PaymentStatus
  /** Paiement en ligne : la banque doit encore confirmer, ou argent reçu. */
  online: 'processing' | 'paid' | null
  /** L'athlète peut le régler en ligne maintenant. */
  payable: boolean
}
export const PAY_METHODS = ['card', 'paypal', 'sepa'] as const
export type PayMethod = (typeof PAY_METHODS)[number]
export const PAY_METHOD_LABELS: Record<PayMethod, string> = { card: 'Carte bancaire', paypal: 'PayPal', sepa: 'Prélèvement SEPA' }
/** Réglage général du coach. La clé Stripe elle-même n'est jamais renvoyée. */
export interface OnlinePayments {
  mode: 'test' | 'live' | null
  enabled: boolean
  methods: PayMethod[]
  /** Moyens activés dans le compte Stripe à la dernière vérification. */
  available: PayMethod[]
}

export const euros = (cents: number) => (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })

export interface Dashboard {
  today: { athleteId: number; athleteName: string; workoutId: number; title: string; slot: string; status: WorkoutStatus | null }[]
  toReview: { athleteId: number; athleteName: string; workoutId: number; title: string; date: string; rpe: number | null; fatigue: string; pain: string }[]
  moves: MoveRequest[]
  tired: { athleteId: number; athleteName: string; workoutId: number; date: string; reason: string }[]
  late: { athleteId: number; athleteName: string; workoutId: number; title: string; date: string }[]
  unpublished: { athleteId: number; athleteName: string; monday: string; workouts: number }[]
  payments: Payment[]
  finance: { activeAthletes: number; receivedMonthCents: number; pendingCents: number; overdueCents: number }
}
