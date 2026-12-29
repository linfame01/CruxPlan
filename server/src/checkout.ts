import { euros, todayIso } from '@cruxplan/shared'
import type { Db, Row } from './db.ts'
import { ApiError, createNextPayment, MIN_ONLINE_CENTS, notFound, notify } from './store.ts'
import type { CheckoutSession, Stripe } from './stripe.ts'

/**
 * Paiement en ligne d'un règlement. `payments.checkout_state` :
 * - open : page de paiement ouverte, rien de reçu ;
 * - processing : prélèvement lancé, la banque n'a pas encore confirmé (plusieurs jours en SEPA) ;
 * - paid : argent confirmé par Stripe.
 * Le serveur interroge Stripe au lieu d'attendre ses appels : rien à configurer de plus, et un NAS éteint ne perd rien.
 */
const getRow = (db: Db, id: number) => db.get('SELECT * FROM payments WHERE id = ?', id)
const clear = (db: Db, p: Row) => db.run('UPDATE payments SET checkout_id = NULL, checkout_state = NULL WHERE id = ? AND checkout_id = ?', p.id, p.checkout_id)

/** Un seul échange avec Stripe à la fois par règlement, sinon deux appuis ouvriraient deux paiements. */
const queues = new WeakMap<Db, Map<number, Promise<unknown>>>()
export function exclusive<T>(db: Db, id: number, fn: () => Promise<T>): Promise<T> {
  const map = queues.get(db) ?? new Map<number, Promise<unknown>>()
  queues.set(db, map)
  const next = (map.get(id) ?? Promise.resolve()).then(fn, fn)
  const done = next.catch(() => {}).then(() => { if (map.get(id) === done) map.delete(id) })
  map.set(id, done)
  return next
}

/** Reporte dans CruxPlan ce que dit Stripe. */
function settle(db: Db, id: number, s: CheckoutSession | null) {
  db.tx(() => {
    const p = getRow(db, id)
    if (!p || !p.checkout_id || p.checkout_state === 'paid' || (s && s.id !== p.checkout_id)) return
    if (!s || s.status === 'expired') return void clear(db, p)
    if (s.status === 'open') return
    const { coach_id, name } = db.get('SELECT a.coach_id, u.name FROM athletes a JOIN users u ON u.id = a.user_id WHERE a.user_id = ?', p.athlete_id)!
    const tell = (athlete: string, coach: string) => {
      notify(db, p.athlete_id, 'payment', athlete)
      notify(db, coach_id, 'payment', coach, { athleteId: p.athlete_id })
    }
    if (s.payment_status === 'paid') {
      const got = s.amount_total ?? 0
      if (p.status === 'paid') {
        db.run("UPDATE payments SET checkout_state = 'paid' WHERE id = ?", p.id)
        return notify(db, coach_id, 'payment', `${name} : ${euros(got)} reçus en ligne pour « ${p.label} », déjà marqué payé. Vérifie s’il faut rembourser.`, { athleteId: p.athlete_id })
      }
      const exact = got === p.amount_cents
      db.run("UPDATE payments SET checkout_state = 'paid', status = ?, paid_at = ? WHERE id = ?", exact ? 'paid' : 'check', exact ? todayIso() : null, p.id)
      if (exact) createNextPayment(db, { athlete_id: p.athlete_id, due: p.due })
      return tell(`Règlement « ${p.label} » reçu, merci !`,
        exact ? `${name} a réglé « ${p.label} » en ligne (${euros(got)}).` : `${name} a payé ${euros(got)} en ligne pour « ${p.label} », au lieu de ${euros(p.amount_cents)}. À vérifier.`)
    }
    const intent = typeof s.payment_intent === 'object' ? s.payment_intent?.status : undefined
    if (intent === 'requires_payment_method' || intent === 'canceled') {
      clear(db, p)
      return tell(`Le paiement de « ${p.label} » a été refusé. Tu peux réessayer depuis tes règlements.`, `${name} : le paiement en ligne de « ${p.label} » a été refusé.`)
    }
    db.run("UPDATE payments SET checkout_state = 'processing' WHERE id = ?", p.id)
  })
}

const refresh = async (db: Db, stripe: Stripe, id: number) => {
  const p = getRow(db, id)
  if (p?.checkout_id && p.checkout_state !== 'paid') settle(db, id, await stripe.get(p.checkout_id))
}

/** Suit les paiements commencés, pour un athlète ou pour tous. */
export async function syncCheckouts(db: Db, stripe: Stripe, athleteId?: number) {
  const rows = db.all("SELECT id FROM payments WHERE checkout_state IN ('open', 'processing') AND (? IS NULL OR athlete_id = ?)", athleteId ?? null, athleteId ?? null)
  for (const { id } of rows) await exclusive(db, id, () => refresh(db, stripe, id))
}

/** Renvoie l'adresse de la page de paiement Stripe. */
export const openCheckout = (db: Db, stripe: Stripe, id: number, email: string, returnUrl: string) => exclusive(db, id, async () => {
  // Un essai précédent a pu aboutir entre-temps ; sinon sa page est fermée avant d'en ouvrir une autre.
  await closeCheckout(db, stripe, id)
  const p = getRow(db, id)
  if (!p) throw notFound()
  if (p.checkout_state === 'processing') throw new ApiError(409, 'Ton paiement est déjà en cours de confirmation par la banque')
  if (p.status !== 'pending') throw new ApiError(409, 'Ce règlement n’est plus à payer')
  if (p.amount_cents < MIN_ONLINE_CENTS) throw new ApiError(400, 'Ce montant est trop petit pour être payé en ligne')
  const s = await stripe.create({ paymentId: p.id, label: p.label, amountCents: p.amount_cents, email, returnUrl })
  if (!s?.url) throw new ApiError(502, 'Le service de paiement ne répond pas. Réessaie dans quelques minutes.')
  db.run("UPDATE payments SET checkout_id = ?, checkout_state = 'open' WHERE id = ?", s.id, p.id)
  return { url: s.url }
})

/** Ferme la page de paiement ouverte, s'il y en a une. À appeler dans `exclusive`. */
export async function closeCheckout(db: Db, stripe: Stripe, id: number) {
  await refresh(db, stripe, id)
  const p = getRow(db, id)
  if (p?.checkout_state !== 'open') return
  await stripe.expire(p.checkout_id)
  clear(db, p)
}

/** Page où Stripe renvoie l'athlète qui paie depuis l'appli Android : le navigateur doit rendre la main à l'appli. */
export const RETURN_PAGE = `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>CruxPlan</title><style>:root{color-scheme:light dark}body{font:18px/1.5 system-ui;max-width:26rem;margin:20vh auto;padding:0 1.5rem;text-align:center}
a{display:inline-block;margin-top:1rem;padding:.8rem 1.4rem;border-radius:12px;background:#1f5f4a;color:#fff;text-decoration:none;font-weight:600}</style>
<h1>Retour à CruxPlan</h1><p>L’état de ton règlement s’affiche dans l’appli.</p><a href="cruxplan://reglements">Ouvrir CruxPlan</a></html>`
