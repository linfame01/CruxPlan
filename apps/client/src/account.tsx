import { useState } from 'react'
import type { Athlete, Payment } from '@cruxplan/shared'
import { Check, Empty, Events, Head, Loading, PasswordForm, PaymentRow, ProfileForm, PushBlocked, toast, useQuery } from '@cruxplan/ui'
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
  if (!data) return <Loading error={error} />
  return data.length ? <div className="rows">{data.map(p => <PaymentRow key={p.id} p={p} />)}</div> : <Empty>Aucun règlement enregistré.</Empty>
}
