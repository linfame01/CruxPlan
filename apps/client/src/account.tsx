import { useState } from 'react'
import type { Athlete, Payment } from '@cruxplan/shared'
import { Capacitor } from '@capacitor/core'
import { api, Check, Empty, Events, Head, Loading, PasswordForm, PaymentRow, ProfileForm, PushBlocked, toast, useAction, useQuery } from '@cruxplan/ui'
import { remindersOn, setReminders } from './reminders.ts'

const TABS = [['', 'Profil'], ['agenda', 'Agenda'], ['reglements', 'Règlements'], ['reglages', 'Réglages']] as const

export function Account({ athlete, tab, logout }: { athlete: Athlete; tab: string; logout: () => void }) {
  const [on, setOn] = useState(remindersOn())
  return <div className="page narrow"><Head title={athlete.name} />
    <nav className="tabs" aria-label="Rubriques">{TABS.map(([k, l]) => <a key={k} href={`#/compte/${k}`} aria-current={tab === k ? 'page' : undefined}>{l}</a>)}</nav>
    {tab === '' && <ProfileForm athlete={athlete} />}
    {tab === 'agenda' && <Events athleteId={athlete.id} />}
    {tab === 'reglements' && <Payments id={athlete.id} />}
    {tab === 'reglages' && <>
      <PushBlocked app="CruxPlan" />
      <section className="card"><h2>Rappels de séance</h2><Check label="Me rappeler mes séances prévues sur ce téléphone" checked={on} onChange={async v => {
        const ok = await setReminders(v)
        setOn(v && ok)
        if (v && !ok) toast('Les notifications sont bloquées ou indisponibles sur cet appareil')
      }} /></section>
      <PasswordForm /><button className="btn" onClick={logout}>Se déconnecter</button></>}
  </div>
}

function Payments({ id }: { id: number }) {
  const { data, error } = useQuery<Payment[]>(`/athletes/${id}/payments`)
  const { busy, run } = useAction()
  // Dans l'APK, une adresse extérieure s'ouvre dans le navigateur du téléphone ; l'appli reste derrière.
  const pay = (p: Payment) => run(async () => {
    const { url } = await api<{ url: string }>('POST', `/athletes/${id}/payments/${p.id}/checkout`, { native: Capacitor.isNativePlatform() })
    location.href = url
  })
  if (!data) return <Loading error={error} />
  return data.length ? <>{data.some(p => p.payable) && <p className="small muted">Tu choisis ton moyen de paiement (carte, PayPal ou autre, selon ce que ton coach accepte) sur la page sécurisée de Stripe. Ton coach et l’appli ne voient jamais ton numéro de carte.</p>}
    <div className="rows">{data.map(p => <PaymentRow key={p.id} p={p} action={p.payable && <button className="btn primary" disabled={busy} aria-label={`Payer ${p.label}`} onClick={() => pay(p)}>Payer</button>} />)}</div></> : <Empty>Aucun règlement enregistré.</Empty>
}
