import { PAY_METHODS, type PayMethod } from '@cruxplan/shared'
import { ApiError } from './store.ts'

/** Seulement les champs lus par CruxPlan. */
export interface CheckoutSession {
  id: string; url: string | null; amount_total: number | null; payment_method_types?: string[]
  status: 'open' | 'complete' | 'expired'; payment_status: 'paid' | 'unpaid' | 'no_payment_required'
  payment_intent: { status: string } | string | null
}
export interface NewCheckout { paymentId?: number; label: string; amountCents: number; email?: string; returnUrl: string; methods: readonly PayMethod[] }

export interface Stripe {
  create(p: NewCheckout): Promise<CheckoutSession>
  /** null : session inconnue de ce compte, par exemple après être passé de la clé de test à la vraie. */
  get(id: string): Promise<CheckoutSession | null>
  expire(id: string): Promise<void>
  /** Vérifie la clé et ses droits, puis renvoie les moyens de paiement activés dans le compte. */
  check(): Promise<PayMethod[]>
}

export const keyMode = (key: string) => (key.startsWith('rk_live_') ? 'live' : 'test')
const TYPES: Record<PayMethod, string> = { card: 'card', paypal: 'paypal', sepa: 'sepa_debit' }

/** Quelques appels suffisent : pas de bibliothèque Stripe, le NAS n'a que 512 Mo de mémoire. */
export function createStripe(key: string, http: typeof fetch = fetch): Stripe {
  const call = async (method: 'GET' | 'POST', path: string, body?: Record<string, string>) => {
    let res: Response
    let data: any
    try {
      res = await http(`https://api.stripe.com/v1/${path}`, {
        method, body: body && new URLSearchParams(body), signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': '2026-12-16.endive' },
      })
      data = await res.json()
    } catch { throw new ApiError(502, 'Stripe ne répond pas. Réessaie dans quelques minutes.') }
    if (res.ok) return data
    // Le message de Stripe peut citer un bout de la clé : seuls ses codes vont dans le journal.
    console.error(`Stripe ${method} ${res.status} ${data?.error?.type ?? ''} ${data?.error?.code ?? ''} ${data?.error?.param ?? ''}`)
    if (data?.error?.code === 'resource_missing') return null
    throw new ApiError(502, res.status === 401 ? 'Stripe refuse cette clé : elle est incomplète, expirée ou supprimée.'
      : res.status === 403 ? 'Il manque un droit à cette clé : Checkout Sessions en écriture et PaymentIntents en lecture.'
        : 'Stripe refuse d’ouvrir un paiement. Vérifie dans Stripe que le compte et les moyens de paiement sont activés.')
  }
  const session = (id: string) => `checkout/sessions/${encodeURIComponent(id)}`
  const stripe: Stripe = {
    create: p => call('POST', 'checkout/sessions', {
      mode: 'payment', locale: 'fr', success_url: p.returnUrl, cancel_url: p.returnUrl,
      ...(p.email && { customer_email: p.email }), ...(p.paymentId && { client_reference_id: String(p.paymentId) }),
      'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'eur',
      'line_items[0][price_data][unit_amount]': String(p.amountCents), 'line_items[0][price_data][product_data][name]': p.label,
      'payment_intent_data[description]': p.label, expires_at: String(Math.floor(Date.now() / 1000) + 3600),
      ...Object.fromEntries(p.methods.map((m, i) => [`allowed_payment_method_types[${i}]`, TYPES[m]])),
    }),
    get: id => call('GET', `${session(id)}?expand[]=payment_intent`),
    expire: async id => { await call('POST', `${session(id)}/expire`) },
    check: async () => {
      await call('GET', 'payment_intents?limit=1')
      // Stripe ne donne les moyens réellement disponibles que sur une page de paiement : on en ouvre une, aussitôt fermée.
      const s = await stripe.create({ label: 'Vérification CruxPlan', amountCents: 1000, returnUrl: 'https://stripe.com', methods: PAY_METHODS })
      await stripe.expire(s.id)
      return PAY_METHODS.filter(m => s.payment_method_types?.includes(TYPES[m]))
    },
  }
  return stripe
}
