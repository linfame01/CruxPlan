import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { formatDate, PAY_METHOD_LABELS, PAY_METHODS, PAYMENT_LABELS, PLANS, todayIso, type Athlete, type OnlinePayments, type PayMethod, type Payment, type PaymentInput, type PlanKind } from '@cruxplan/shared'
import { api, Check, Choice, Columns, Empty, euros, go, Head, Loading, Num, PaymentRow, Select, Sheet, Text, useAction, useQuery } from '@cruxplan/ui'

const months = (n: number) => {
  const [y, m] = todayIso().split('-').map(Number) as [number, number]
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - n + i, 1)).toISOString().slice(0, 7))
}

export function Finance() {
  const { data, error } = useQuery<Payment[]>('/payments')
  const { data: online } = useQuery<OnlinePayments>('/payments/online')
  const [filter, setFilter] = useState('')
  if (!data) return <div className="page"><Head title="Règlements" /><Loading error={error} /></div>
  const sum = (s: Payment['status'][]) => data.filter(p => s.includes(p.status)).reduce((t, p) => t + p.amountCents, 0)
  const range = months(12)
  const received = range.map(m => data.filter(p => p.status === 'paid' && p.paidAt?.startsWith(m)).reduce((t, p) => t + p.amountCents, 0) / 100)
  const shown = data.filter(p => !filter || p.status === filter)
  return (
    <div className="page">
      <Head title="Règlements" />
      {online && <OnlineCard online={online} />}
      <div className="stats">
        <div className="card stat"><span className="small muted">Reçu ce mois-ci</span><b className="num">{euros(received.at(-1)! * 100)}</b></div>
        <div className="card stat"><span className="small muted">En attente</span><b className="num">{euros(sum(['pending', 'check']))}</b></div>
        <div className="card stat"><span className="small muted">En retard</span><b className="num">{euros(sum(['overdue']))}</b></div>
      </div>
      <Columns title="Encaissements" note="Montant reçu par mois, en euros" labels={range.map(m => formatDate(`${m}-01`, { month: 'short' }))} format={n => euros(n * 100)}
        series={[{ key: 'r', label: 'Reçu', color: 'var(--series-1)', values: received }]} />
      <Choice label="Afficher" options={Object.entries(PAYMENT_LABELS).map(([value, label]) => ({ value, label }))} value={filter} onChange={setFilter} />
      {shown.length ? <div className="rows">{shown.map(p => <PaymentRow key={p.id} p={p} showName onClick={() => go(`/athletes/${p.athleteId}/reglements`)} />)}</div>
        : <Empty>Aucun règlement. Ils s’ajoutent depuis la fiche de chaque athlète.</Empty>}
    </div>
  )
}

function OnlineCard({ online }: { online: OnlinePayments }) {
  const [open, setOpen] = useState(false)
  const active = online.methods.filter(m => online.available.includes(m))
  return <section className="card row between">
    <div className="grow"><h2>Paiement en ligne</h2>
      <p className="small muted">{!online.mode ? 'Pas encore configuré : tu marques toi-même les règlements reçus.'
        : !online.enabled ? 'Désactivé pour tous les athlètes.'
          : active.length ? `Activé : ${active.map(m => PAY_METHOD_LABELS[m]).join(', ')}.` : 'Aucun moyen de paiement disponible par défaut.'}
        {online.mode === 'test' && ' Mode test : aucun vrai argent n’est débité.'}</p></div>
    <button className="btn" onClick={() => setOpen(true)}>{online.mode ? 'Régler' : 'Configurer'}</button>
    {open && <OnlineSheet online={online} onClose={() => setOpen(false)} />}
  </section>
}

const stripeLink = (path: string, label: string) => <a href={`https://dashboard.stripe.com/${path}`} target="_blank" rel="noreferrer">{label}</a>

function OnlineSheet({ online, onClose }: { online: OnlinePayments; onClose: () => void }) {
  const [enabled, setEnabled] = useState(online.enabled)
  const [methods, setMethods] = useState(online.methods)
  const [key, setKey] = useState('')
  const [changeKey, setChangeKey] = useState(!online.mode)
  const { busy, run } = useAction()
  const save = async () => {
    // Avec une nouvelle clé, la fenêtre reste ouverte pour montrer les moyens que ce compte accepte.
    if (await run(() => api('PUT', '/payments/online', { ...(key.trim() && { key }), enabled, methods }), 'Réglages enregistrés')) {
      if (key.trim()) { setKey(''); setChangeKey(false) } else onClose()
    }
  }
  return <Sheet title="Paiement en ligne" onClose={onClose} footer={<button className="btn primary" disabled={busy || (!online.mode && !key.trim())} onClick={save}>{busy ? 'Vérification…' : 'Enregistrer'}</button>}>
    <Check label="Proposer le paiement en ligne" checked={enabled} onChange={setEnabled} />
    <h3>Réglage général</h3>
    <p className="small muted">Pour faire une exception, ouvre la fiche d’un athlète, rubrique Règlements.</p>
    <MethodChecks value={methods} onChange={setMethods} online={online} />
    {enabled && !methods.length && <p className="notice small">Coche au moins un moyen, sinon seuls les athlètes réglés à part pourront payer en ligne.</p>}
    {online.mode && <p className="small muted">Un moyen signalé « à activer » s’active dans {stripeLink('settings/payment_methods', 'ton compte Stripe')}. Reviens ensuite ici et enregistre pour mettre à jour.</p>}
    <h3>Compte Stripe</h3>
    {changeKey ? <>
      <ol className="small">
        <li>Crée ton compte sur {stripeLink('register', 'Stripe')} et active-le (identité, IBAN).</li>
        <li>Dans {stripeLink('apikeys', 'Clés API')}, crée une clé secrète avec des autorisations personnalisées : <b>Checkout Sessions</b> en écriture, <b>PaymentIntents</b> en lecture, rien d’autre.</li>
        <li>Colle-la ici. Commence par une clé de test pour essayer sans vrai argent.</li>
      </ol>
      <Text label="Clé Stripe" type="password" autoComplete="off" value={key} onChange={setKey} placeholder="rk_live_…" hint="Enregistrée sur ton serveur. Personne ne pourra la relire dans l’appli." />
    </> : <div className="row"><span className="grow">{online.mode === 'live' ? 'Clé enregistrée' : 'Clé de test enregistrée'}</span>
      <button className="btn" onClick={() => setChangeKey(true)}>Changer</button>
      <button className="btn danger" disabled={busy} onClick={async () => { if (await run(() => api('DELETE', '/payments/online'), 'Clé retirée')) onClose() }}>Retirer</button></div>}
  </Sheet>
}

// À revoir si Stripe ou PayPal changent leurs tarifs.
const FEES: Record<PayMethod, string> = {
  card: '1,5 % + 0,25 € par paiement, soit 1,60 € sur 90 €. Carte premium : 2,8 % + 0,25 €. Carte hors Europe : 3,15 % + 0,25 €.',
  paypal: '3,1 % + 0,45 € par paiement, soit 3,24 € sur 90 € (frais de PayPal et de Stripe additionnés).',
  sepa: '0,35 € par prélèvement, quel que soit le montant. La confirmation prend plusieurs jours.',
}

function MethodChecks({ value, onChange, online }: { value: PayMethod[]; onChange: (v: PayMethod[]) => void; online: OnlinePayments }) {
  return <div className="stack">{PAY_METHODS.map(m => <Check key={m} checked={value.includes(m)} onChange={on => onChange(PAY_METHODS.filter(x => (x === m ? on : value.includes(x))))}
    label={<>{PAY_METHOD_LABELS[m]}{online.mode && !online.available.includes(m) && <span className="badge warn" style={{ marginLeft: 8 }}>à activer dans Stripe</span>}<small className="muted" style={{ display: 'block' }}>{FEES[m]}</small></>} />)}
    <p className="small muted">Frais retenus sur ce que tu reçois, relevés fin 2026. Tarifs à jour : <a href="https://stripe.com/fr/pricing" target="_blank" rel="noreferrer">Stripe</a>, <a href="https://www.paypal.com/fr/business/paypal-business-fees" target="_blank" rel="noreferrer">PayPal</a>.</p></div>
}

function AthleteMethods({ athlete }: { athlete: Athlete }) {
  const { data: online } = useQuery<OnlinePayments>('/payments/online')
  const { busy, run } = useAction()
  if (!online?.mode) return null
  const own = athlete.payMethods ?? null
  const set = (payMethods: PayMethod[] | null) => { if (!busy) void run(() => api('PATCH', `/athletes/${athlete.id}`, { payMethods }), 'Paiement en ligne mis à jour') }
  return <section className="card"><h2>Paiement en ligne</h2>
    {!online.enabled && <p className="small muted">Désactivé pour tous les athlètes dans l’écran Règlements : ce choix servira quand tu le réactiveras.</p>}
    <Choice label="Moyens proposés à cet athlète" options={[{ value: 'all', label: 'Réglage général' }, { value: 'own', label: 'Personnalisé' }]} value={own ? 'own' : 'all'}
      onChange={v => { if (v === 'own') set(online.methods); else if (v === 'all') set(null) }} />
    {own ? <><MethodChecks value={own} onChange={set} online={online} />{!own.length && <p className="small muted">Aucun moyen coché : cet athlète ne peut pas payer en ligne.</p>}</>
      : <p className="small muted">{online.methods.length ? online.methods.map(m => PAY_METHOD_LABELS[m]).join(', ') : 'Aucun moyen de paiement'}</p>}
  </section>
}

export function AthletePayments({ athlete }: { athlete: Athlete }) {
  const base = `/athletes/${athlete.id}/payments`
  const { data, error } = useQuery<Payment[]>(base)
  const [edit, setEdit] = useState<(PaymentInput & { id?: number }) | null>(null)
  const [plan, setPlan] = useState<PlanKind>(athlete.plan!)
  const [price, setPrice] = useState<number | null>(athlete.priceCents! / 100)
  const { busy, run } = useAction()
  const cents = Math.round((price ?? 0) * 100)
  const open = (p: Payment) => setEdit({ id: p.id, label: p.label, amountCents: p.amountCents, due: p.due, paidAt: p.paidAt, status: p.status === 'overdue' ? 'pending' : p.status })
  const save = async (v: PaymentInput & { id?: number }, done: string) => {
    const { id, ...body } = v
    if (await run(() => api(id ? 'PUT' : 'POST', id ? `${base}/${id}` : base, body), done)) setEdit(null)
  }
  return (
    <div className="stack">
      <section className="card"><h2>Formule</h2>
        <div className="fields"><Select label="Périodicité" options={PLANS} value={plan} onChange={v => setPlan(v as PlanKind)} /><Num label="Tarif (€)" step={0.01} value={price} onChange={setPrice} /></div>
        <p className="small muted">Quand un règlement passe à « payé », l’échéance suivante est créée automatiquement avec ce tarif, sauf pour la formule « Autre ».</p>
        <button className="btn" disabled={busy || (plan === athlete.plan && cents === athlete.priceCents)} onClick={() => run(() => api('PATCH', `/athletes/${athlete.id}`, { plan, priceCents: cents }), 'Formule enregistrée')}>Enregistrer la formule</button></section>
      <AthleteMethods athlete={athlete} />
      <section className="card"><h2>Accès au programme</h2>
        <p>{athlete.access === 'normal' ? 'L’athlète consulte son programme normalement.' : 'Le programme est masqué. Profil, messages et règlements restent accessibles.'}</p>
        <button className="btn" disabled={busy} onClick={() => run(() => api('PATCH', `/athletes/${athlete.id}`, { access: athlete.access === 'normal' ? 'limited' : 'normal' }), 'Accès mis à jour')}>{athlete.access === 'normal' ? 'Suspendre l’accès' : 'Rétablir l’accès'}</button></section>
      <div className="row between"><h2>Règlements</h2><button className="btn" onClick={() => setEdit({ label: `Formule ${plan.toLowerCase()}`, amountCents: cents, due: todayIso(), status: 'pending', paidAt: null })}><Plus />Ajouter</button></div>
      {!data ? <Loading error={error} /> : data.length ? <div className="rows">{data.map(p => <PaymentRow key={p.id} p={p} onClick={() => open(p)} />)}</div> : <Empty>Aucun règlement enregistré.</Empty>}
      {edit && <Sheet title={edit.id ? 'Règlement' : 'Nouveau règlement'} onClose={() => setEdit(null)} footer={<>
        {edit.id && <button className="btn danger" aria-label="Supprimer" disabled={busy} onClick={async () => { if (await run(() => api('DELETE', `${base}/${edit.id}`), 'Règlement supprimé')) setEdit(null) }}><Trash2 /></button>}
        <button className="btn primary" disabled={busy || !edit.label} onClick={() => save(edit, 'Règlement enregistré')}>Enregistrer</button></>}>
        <Text label="Libellé" value={edit.label} onChange={label => setEdit({ ...edit, label })} />
        <div className="fields"><Num label="Montant (€)" step={0.01} value={edit.amountCents / 100} onChange={v => setEdit({ ...edit, amountCents: Math.round((v ?? 0) * 100) })} />
          <Text label="Échéance" type="date" value={edit.due} onChange={due => setEdit({ ...edit, due })} /></div>
        <Choice label="Statut" options={[{ value: 'pending', label: 'En attente' }, { value: 'check', label: 'À vérifier' }, { value: 'paid', label: 'Payé' }]} value={edit.status}
          onChange={v => v && setEdit({ ...edit, status: v as PaymentInput['status'], paidAt: v === 'paid' ? (edit.paidAt ?? todayIso()) : null })} />
        {edit.status === 'paid' && <Text label="Réglé le" type="date" value={edit.paidAt ?? ''} onChange={paidAt => setEdit({ ...edit, paidAt: paidAt || null })} />}
      </Sheet>}
    </div>
  )
}
