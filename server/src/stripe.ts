import { ApiError } from './store.ts'

/** Seulement les champs lus par CruxPlan. */
export interface CheckoutSession {
  id: string; url: string | null; amount_total: number | null
  status: 'open' | 'complete' | 'expired'; payment_status: 'paid' | 'unpaid' | 'no_payment_required'
  payment_intent: { status: string } | string | null
}

export interface Stripe {
  mode: 'test' | 'live'
  create(p: { paymentId: number; label: string; amountCents: number; email: string; returnUrl: string }): Promise<CheckoutSession>
  /** null : session inconnue de ce compte, par exemple après être passé de la clé de test à la vraie. */
  get(id: string): Promise<CheckoutSession | null>
  expire(id: string): Promise<void>
}

const unavailable = () => new ApiError(502, 'Le service de paiement ne répond pas. Réessaie dans quelques minutes.')

/** Trois appels suffisent : pas de bibliothèque Stripe, le NAS n'a que 512 Mo de mémoire. */
export function createStripe(key: string, http: typeof fetch = fetch): Stripe {
  const call = async (method: 'GET' | 'POST', path: string, body?: Record<string, string>) => {
    let res: Response
    let data: any
    try {
      res = await http(`https://api.stripe.com/v1/checkout/sessions${path}`, {
        method, body: body && new URLSearchParams(body), signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': '2026-12-16.endive' },
      })
      data = await res.json()
    } catch { throw unavailable() }
    if (!res.ok) {
      // Le message de Stripe peut citer un bout de la clé : seul son code va dans le journal.
      console.error(`Stripe ${method} ${res.status} ${data?.error?.type ?? ''} ${data?.error?.code ?? ''} ${data?.error?.param ?? ''}`)
      if (data?.error?.code === 'resource_missing') return null
      throw unavailable()
    }
    return data as CheckoutSession
  }
  return {
    mode: /^(sk|rk)_live_/.test(key) ? 'live' : 'test',
    // Sans liste de moyens de paiement : Stripe propose ceux que le coach a activés chez lui (carte, PayPal, SEPA…).
    create: async p => (await call('POST', '', {
      mode: 'payment', locale: 'fr', success_url: p.returnUrl, cancel_url: p.returnUrl, customer_email: p.email,
      client_reference_id: String(p.paymentId), 'metadata[payment_id]': String(p.paymentId),
      'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'eur',
      'line_items[0][price_data][unit_amount]': String(p.amountCents), 'line_items[0][price_data][product_data][name]': p.label,
      'payment_intent_data[description]': p.label, expires_at: String(Math.floor(Date.now() / 1000) + 3600),
    }))!,
    get: id => call('GET', `/${encodeURIComponent(id)}?expand[]=payment_intent`),
    expire: async id => { await call('POST', `/${encodeURIComponent(id)}/expire`) },
  }
}
