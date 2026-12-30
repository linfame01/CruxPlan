import { Bell, CheckCircle2, CircleUser, Clock, TriangleAlert, XCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { formatDate, formatLong, STATUSES, type Dashboard } from '@cruxplan/shared'
import { api, euros, Head, Loading, PaymentRow, useAction, useQuery, go } from '@cruxplan/ui'

const Section = ({ title, count, empty, children }: { title: string; count: number; empty?: string; children: ReactNode }) =>
  count || empty ? <section className="stack"><h2>{title}{count > 0 && <span className="muted num"> ({count})</span>}</h2>{count ? <div className="rows">{children}</div> : <p className="muted">{empty}</p>}</section> : null

export function Home({ unread }: { unread: number }) {
  const { data: d, error } = useQuery<Dashboard>('/dashboard')
  const { busy, run } = useAction()
  return (
    <div className="page">
      <Head home title="Aujourd’hui"><a className="icon" href="#/notifications" aria-label={`Notifications${unread ? `, ${unread} non lues` : ''}`}><Bell />{unread > 0 && <span className="dot">{unread}</span>}</a>
        <a className="icon" href="#/compte" aria-label="Mon compte"><CircleUser /></a></Head>
      {!d ? <Loading error={error} /> : <div className="grid2">
        <div className="stack">
          <Section title="Déplacements à valider" count={d.moves.length}>{d.moves.map(m => <div key={m.id} className="line" style={{ flexWrap: 'wrap' }}>
            <div className="grow" style={{ flexBasis: 200 }}><div className="title">{m.athleteName}, {m.workoutTitle}</div>
              <div className="small">Du {formatLong(m.fromDate)} au <b>{formatLong(m.toDate)}, {m.toSlot.toLowerCase()}</b></div>{m.reason && <p className="small muted pre">{m.reason}</p>}</div>
            <button className="btn" disabled={busy} onClick={() => run(() => api('POST', `/moves/${m.id}/decision`, { accept: false }), 'Déplacement refusé')}>Refuser</button>
            <button className="btn primary" disabled={busy} onClick={() => run(() => api('POST', `/moves/${m.id}/decision`, { accept: true }), 'Séance déplacée')}>Accepter</button></div>)}</Section>
          <Section title="Séances du jour" count={d.today.length} empty="Aucune séance prévue aujourd’hui.">{d.today.map(t => <a key={t.workoutId} className="line" href={`#/seance/${t.athleteId}/${t.workoutId}`}>
            <div className="grow"><div className="title">{t.athleteName}</div><div className="small muted">{t.title}, {t.slot.toLowerCase()}</div></div>
            <span className={`badge ${t.status === 'done' ? 'good' : t.status === 'skipped' ? 'bad' : t.status ? 'warn' : ''}`}>{t.status === 'skipped' ? <XCircle /> : t.status ? <CheckCircle2 /> : <Clock />}{t.status ? STATUSES[t.status] : 'À faire'}</span></a>)}</Section>
          <Section title="Retours à lire" count={d.toReview.length} empty="Tous les retours sont lus.">{d.toReview.map(t => <a key={t.workoutId} className="line" href={`#/seance/${t.athleteId}/${t.workoutId}`}>
            <div className="grow"><div className="title">{t.athleteName}</div><div className="small muted">{t.title}, {formatDate(t.date)}</div></div>{t.rpe != null && <span className="badge num">RPE {t.rpe}</span>}</a>)}</Section>
        </div>
        <div className="stack">
          <Section title="Fatigue et gênes" count={d.tired.length}>{d.tired.map(t => <a key={t.workoutId} className="line" href={`#/seance/${t.athleteId}/${t.workoutId}`}>
            <TriangleAlert style={{ color: 'var(--warn)' }} /><div className="grow"><div className="title">{t.athleteName}</div><div className="small">{t.reason}, {formatDate(t.date)}</div></div></a>)}</Section>
          <Section title="Séances sans retour" count={d.late.length}>{d.late.map(t => <a key={t.workoutId} className="line" href={`#/seance/${t.athleteId}/${t.workoutId}`}>
            <div className="grow"><div className="title">{t.athleteName}</div><div className="small muted">{t.title}, {formatDate(t.date)}</div></div></a>)}</Section>
          <Section title="Semaines à publier" count={d.unpublished.length}>{d.unpublished.map(u => <button key={`${u.athleteId}${u.monday}`} className="line" onClick={() => go(`/athletes/${u.athleteId}/planning/${u.monday}`)}>
            <div className="grow"><div className="title">{u.athleteName}</div><div className="small muted">Semaine du {formatDate(u.monday)}</div></div><span className="badge">{u.workouts ? `${u.workouts} séance${u.workouts > 1 ? 's' : ''} en brouillon` : 'Vide'}</span></button>)}</Section>
          <Section title="Règlements à suivre" count={d.payments.length}>{d.payments.map(p => <PaymentRow key={p.id} p={p} showName onClick={() => go(`/athletes/${p.athleteId}/reglements`)} />)}</Section>
          <div className="stats"><div className="card stat"><span className="small muted">Athlètes actifs</span><b className="num">{d.finance.activeAthletes}</b></div>
            <div className="card stat"><span className="small muted">Reçu ce mois-ci</span><b className="num">{euros(d.finance.receivedMonthCents)}</b></div></div>
        </div>
      </div>}
    </div>
  )
}
