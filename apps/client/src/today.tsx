import { useState } from 'react'
import { CalendarDays, CalendarPlus, ChevronRight, CircleDashed, HeartPulse, Moon, Play } from 'lucide-react'
import { addDays, dayIndex, diffDays, formatLong, mondayOf, todayIso, type AgendaEvent, type Athlete, type Week, type Workout } from '@cruxplan/shared'
import { Loading, Swatch, useQuery } from '@cruxplan/ui'
import { DaySheet, dayText, feedbackOf, formText, Limited, OpeningSheet, ProgramHead, StatusBadge, useCheckin } from './program.tsx'

const SHOWN = 4
const details = (w: Workout) => [w.slot, w.plannedMinutes && `${w.plannedMinutes} min`, `${w.items.length} exercice${w.items.length > 1 ? 's' : ''}`].filter(Boolean).join(', ')
const capital = (t: string) => t[0]!.toUpperCase() + t.slice(1)

/** Accueil : la séance du jour, ou le jour de repos, puis ce qui vient ensuite. */
export function Today({ athlete, unread }: { athlete: Athlete; unread: number }) {
  const today = todayIso()
  const monday = mondayOf(today)
  const base = `/athletes/${athlete.id}`
  const range = (from: string) => `from=${from}&to=${addDays(from, 6)}`
  // Mêmes adresses que la vue Semaine : les deux écrans partagent leur copie hors ligne.
  const { data: weeks, error, stale } = useQuery<Week[]>(`${base}/weeks?${range(monday)}`)
  const { data: workouts } = useQuery<Workout[]>(`${base}/workouts?${range(monday)}`)
  const { data: later } = useQuery<Workout[]>(`${base}/workouts?${range(addDays(monday, 7))}`)
  const { data: events } = useQuery<AgendaEvent[]>(`${base}/events`)
  const [sheet, setSheet] = useState<'day' | 'form' | null>(null)
  const week = weeks?.[0]
  const { checkin, busy, save } = useCheckin(base, monday, week)
  const index = dayIndex(today)

  const content = () => {
    if (error?.code === 'limited') return <Limited message={error.message} />
    if (!week || !workouts || !checkin) return <Loading error={error} />
    const list = workouts.filter(w => w.date === today)
    const late = workouts.filter(w => w.date < today && !feedbackOf(base, w))
    const next = [...workouts, ...(later ?? [])].filter(w => w.date > today).sort((a, b) => a.date.localeCompare(b.date))[0]
    const planned = week.plan.dominants[index]
    const day = checkin.days[index]!
    return <>
      {(events ?? []).filter(e => e.start <= today && today <= e.end).map(e => <div key={e.id} className="notice"><CalendarPlus size={20} /><span><b>{e.title || e.category}</b>, {e.availability.toLowerCase()}</span></div>)}

      {list.map(w => <Hero key={w.id} w={w} base={base} athleteId={athlete.id} />)}
      {!list.length && (week.plan.published
        ? <section className="card rest"><Moon /><h2>{planned && planned !== 'Repos' ? planned : 'Jour de repos'}</h2><p>{planned && planned !== 'Repos' ? 'Pas de séance détaillée aujourd’hui. C’est la dominante prévue par ton coach.' : 'Pas de séance aujourd’hui. Récupère bien.'}</p></section>
        : <div className="notice"><CircleDashed /><span>Ton coach prépare encore cette semaine. Tu seras prévenu dès qu’elle sera prête.</span></div>)}

      <div className="today-asks">
        <button className="btn" onClick={() => setSheet('day')}><Moon />{dayText(day)}</button>
        <button className="btn" onClick={() => setSheet('form')}><HeartPulse />{formText(checkin)}</button>
      </div>

      {late.length > 0 && <div className="stack"><h2>Retours à remplir</h2><div className="rows">{late.map(w => <Line key={w.id} w={w} athleteId={athlete.id} />)}</div></div>}
      {next && <div className="stack"><h2>Prochaine séance</h2><div className="rows"><Line w={next} athleteId={athlete.id} when={diffDays(today, next.date) === 1 ? 'Demain' : undefined} /></div></div>}
      <a className="btn" href="#/semaine"><CalendarDays />Voir toute la semaine</a>

      {sheet === 'day' && <DaySheet title={`Aujourd’hui, ${formatLong(today)}`} value={day} cycle={athlete.profile.fields.cycleTracking === 'Oui'} busy={busy} onClose={() => setSheet(null)}
        onSave={async d => { if (await save({ ...checkin, days: checkin.days.map((x, k) => (k === index ? d : x)) })) setSheet(null) }} />}
      {sheet === 'form' && <OpeningSheet value={checkin} busy={busy} onClose={() => setSheet(null)} onSave={async c => { if (await save(c)) setSheet(null) }} />}
    </>
  }
  return <div className="page narrow"><ProgramHead view="today" unread={unread} stale={stale} /><p className="today-date">{capital(formatLong(today))}</p>{content()}</div>
}

/** La séance du jour en grand. */
function Hero({ w, base, athleteId }: { w: Workout; base: string; athleteId: number }) {
  const fb = feedbackOf(base, w)
  const done = w.items.filter(i => i.feedback?.done).length
  return <section className="card hero">
    <div className="row between"><span className="small">{details(w)}</span>{fb && <StatusBadge status={fb.status} />}</div>
    <h2>{w.title}</h2>
    {w.items.length > 0 && <ul>{w.items.slice(0, SHOWN).map(i => <li key={i.id}><Swatch category={i.category} />{i.name}</li>)}
      {w.items.length > SHOWN && <li className="small">et {w.items.length - SHOWN} de plus</li>}</ul>}
    <a className={`btn block ${fb ? '' : 'primary'}`} href={`#/seance/${athleteId}/${w.id}`}>{fb ? 'Revoir ma séance' : <><Play />{done ? `Reprendre ma séance (${done}/${w.items.length})` : 'Voir ma séance'}</>}</a>
  </section>
}

function Line({ w, athleteId, when }: { w: Workout; athleteId: number; when?: string | undefined }) {
  return <a className="line" href={`#/seance/${athleteId}/${w.id}`}><div className="grow"><div className="title">{w.title}</div><div className="small muted">{when ?? capital(formatLong(w.date))}, {details(w).toLowerCase()}</div></div><ChevronRight /></a>
}
