import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { formatDate, PAYMENT_LABELS, PLANS, todayIso, type Athlete, type OnlinePayments, type Payment, type PaymentInput, type PlanKind } from '@cruxplan/shared'
import { api, Choice, Columns, Empty, euros, go, Head, Loading, Num, PaymentRow, Select, Sheet, Text, useAction, useQuery } from '@cruxplan/ui'

const months = (n: number) => {
  const [y, m] = todayIso().split('-').map(Number) as [number, number]
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - n + i, 1)).toISOString().slice(0, 7))
}

export function Finance() {
  const { data, error } = useQuery<Payment[]>('/payments')
  const { data: online } = useQuery<{ mode: OnlinePayments }>('/payments/online')
  const [filter, setFilter] = useState('')
  if (!data) return <div className="page"><Head title="Règlements" /><Loading error={error} /></div>
  const sum = (s: Payment['status'][]) => data.filter(p => s.includes(p.status)).reduce((t, p) => t + p.amountCents, 0)
  const range = months(12)
  const received = range.map(m => data.filter(p => p.status === 'paid' && p.paidAt?.startsWith(m)).reduce((t, p) => t + p.amountCents, 0) / 100)
  const shown = data.filter(p => !filter || p.status === filter)
  return (
    <div className="page">
      <Head title="Règlements" />
      {online && <p className={online.mode === 'test' ? 'notice' : 'small muted'}>{{
        off: 'Paiement en ligne désactivé : tu marques toi-même les règlements reçus.',
        test: 'Paiement en ligne en mode test : aucun vrai argent n’est débité.',
        live: 'Paiement en ligne activé : un règlement payé dans l’appli passe à « payé » tout seul.',
      }[online.mode]}</p>}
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
