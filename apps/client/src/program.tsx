import { useState } from 'react'
import { Bell, ChevronLeft, ChevronRight, CircleCheck, CircleDashed, CircleX, Lock, WifiOff } from 'lucide-react'
import {
  addDays, DAY_AVAILABILITY, DAYS, formatDate, IMPACT, mondayOf, SLEEP, STATUSES, SYMPTOMS, todayIso,
  type AgendaEvent, type Athlete, type DayCheckin, type Week, type WeekCheckin, type Workout,
} from '@cruxplan/shared'
import { Area, Choice, Empty, Gauge, goReplace, Head, Loading, pendingCount, pendingWrite, queuePut, Select, Sheet, Text, toast, useAction, useQuery } from '@cruxplan/ui'

export function Program({ athlete, monday: asked, unread }: { athlete: Athlete; monday: string | undefined; unread: number }) {
  const monday = mondayOf(/^\d{4}-\d\d-\d\d$/.test(asked ?? '') ? asked! : todayIso())
  const base = `/athletes/${athlete.id}`
  const range = `from=${monday}&to=${addDays(monday, 6)}`
  const { data: weeks, error, stale } = useQuery<Week[]>(`${base}/weeks?${range}`)
  const { data: workouts } = useQuery<Workout[]>(`${base}/workouts?${range}`)
  const { data: events } = useQuery<AgendaEvent[]>(`${base}/events`)
  const [day, setDay] = useState<number | null>(null)
  const [opening, setOpening] = useState(false)
  const today = todayIso()
  const week = weeks?.[0]
  const checkinPath = `${base}/weeks/${monday}/checkin`
  const checkin = pendingWrite<WeekCheckin>(checkinPath) ?? week?.checkin
  const { busy, run } = useAction()
  const save = async (c: WeekCheckin) => run(async () => { if ((await queuePut(checkinPath, c)) === 'queued') toast('Enregistré sur le téléphone, envoi au retour du réseau') })
  const cycle = athlete.profile.fields.cycleTracking === 'Oui'
  const waiting = pendingCount()

  return (
    <div className="page narrow">
      <Head home title={monday === mondayOf(today) ? 'Cette semaine' : 'Programme'}><a className="icon" href="#/notifications" aria-label={`Notifications${unread ? `, ${unread} non lues` : ''}`}><Bell />{unread > 0 && <span className="dot">{unread}</span>}</a></Head>
      <div className="row between"><button className="icon" aria-label="Semaine précédente" onClick={() => goReplace(`/semaine/${addDays(monday, -7)}`)}><ChevronLeft /></button>
        <b className="num">{formatDate(monday)} au {formatDate(addDays(monday, 6))}</b><button className="icon" aria-label="Semaine suivante" onClick={() => goReplace(`/semaine/${addDays(monday, 7)}`)}><ChevronRight /></button></div>
      {(stale || waiting > 0) && <div className="notice small"><WifiOff size={18} /><span>{stale ? 'Hors ligne : dernière version connue du programme. ' : ''}{waiting > 0 && `${waiting} saisie${waiting > 1 ? 's' : ''} en attente d’envoi.`}</span></div>}
      {error?.code === 'limited' ? <Empty><Lock /><p>{error.message}</p><a className="btn primary" href="#/messages">Écrire à mon coach</a></Empty>
        : !week || !workouts || !checkin ? <Loading error={error} /> : <>
          {!week.plan.published ? <div className="notice"><CircleDashed /><span>Ton coach prépare encore cette semaine. Tu seras prévenu dès qu’elle sera prête.</span></div> : <section className="card">
            <div className="row">{[week.plan.phase, week.plan.cycle, week.plan.microcycle].filter(Boolean).map(t => <span key={t} className="badge">{t}</span>)}{week.plan.milestone && <b>{week.plan.milestone}</b>}</div>
            {week.plan.focus && <p>{week.plan.focus}</p>}
            {week.plan.instructions && <p className="pre">{week.plan.instructions}</p>}
            {week.plan.vigilance && <div><h3>Points de vigilance</h3><p className="pre">{week.plan.vigilance}</p></div>}
            {week.plan.review && <div><h3>Bilan et suite</h3><p className="pre">{week.plan.review}</p></div>}
            {!week.plan.instructions && !week.plan.focus && !week.plan.vigilance && workouts.length > 0 && <p className="muted">{workouts.length} séance{workouts.length > 1 ? 's' : ''} prévue{workouts.length > 1 ? 's' : ''}</p>}
          </section>}

          <div className="rows">{DAYS.map((name, i) => {
            const date = addDays(monday, i)
            const c = checkin.days[i]!
            const list = workouts.filter(w => w.date === date)
            const evs = (events ?? []).filter(e => e.start <= date && date <= e.end)
            const filled = [c.availability && `Dispo ${c.availability.toLowerCase()}`, c.sleep && `sommeil ${c.sleep.toLowerCase()}`].filter(Boolean).join(', ')
            return <div key={date} className={`pday ${date === today ? 'today' : ''}`}>
              <div className="pdate"><span className="small">{name.slice(0, 3)}</span><b className="num">{Number(date.slice(8))}</b></div>
              <div className="stack grow" style={{ gap: 8 }}>
                {week.plan.dominants[i] && !list.length && <span className="muted">{week.plan.dominants[i]}</span>}
                {evs.map(e => <span key={e.id} className="small"><b>{e.title || e.category}</b>, {e.availability.toLowerCase()}</span>)}
                {list.map(w => <a key={w.id} className="pworkout" href={`#/seance/${athlete.id}/${w.id}`}><div className="grow"><div className="title">{w.title}</div>
                  <div className="small muted">{[w.slot, w.plannedMinutes && `${w.plannedMinutes} min`, `${w.items.length} exercice${w.items.length > 1 ? 's' : ''}`].filter(Boolean).join(', ')}</div></div>
                  {w.feedback ? w.feedback.status === 'skipped' ? <span className="badge bad"><CircleX />{STATUSES.skipped}</span> : <span className="badge good"><CircleCheck />{STATUSES[w.feedback.status]}</span> : date < today ? <span className="badge warn">Retour à remplir</span> : <ChevronRight />}</a>)}
                <button className="daybtn small" onClick={() => setDay(i)}>{filled || c.constraints || 'Dispo et sommeil'}</button>
              </div></div>
          })}</div>

          <button className="btn" onClick={() => setOpening(true)}>{checkin.form == null && checkin.motivation == null ? 'Donner ma forme de la semaine' : `Forme ${checkin.form ?? '–'}/10, motivation ${checkin.motivation ?? '–'}/10`}</button>
          {day !== null && <DaySheet key={day} title={`${DAYS[day]} ${formatDate(addDays(monday, day))}`} value={checkin.days[day]!} cycle={cycle} busy={busy} onClose={() => setDay(null)}
            onSave={async d => { if (await save({ ...checkin, days: checkin.days.map((x, k) => (k === day ? d : x)) })) setDay(null) }} />}
          {opening && <OpeningSheet value={checkin} busy={busy} onClose={() => setOpening(false)} onSave={async c => { if (await save(c)) setOpening(false) }} />}
        </>}
    </div>
  )
}

function DaySheet({ title, value, cycle, busy, onClose, onSave }: { title: string; value: DayCheckin; cycle: boolean; busy: boolean; onClose: () => void; onSave: (d: DayCheckin) => void }) {
  const [d, setD] = useState(value)
  const set = (patch: Partial<DayCheckin>) => setD({ ...d, ...patch })
  return <Sheet title={title} onClose={onClose} footer={<button className="btn primary" disabled={busy} onClick={() => onSave(d)}>Enregistrer</button>}>
    <Choice label="Disponibilité du jour" options={DAY_AVAILABILITY} value={d.availability} onChange={availability => set({ availability })} />
    <Choice label="Qualité du sommeil" options={SLEEP} value={d.sleep} onChange={sleep => set({ sleep })} />
    <Area label="Contraintes" placeholder="Réunion tard, déplacement, garde des enfants…" value={d.constraints} onChange={constraints => set({ constraints })} />
    {cycle && <div className="fields"><Text label="Jour du cycle" inputMode="numeric" value={d.cycleDay} onChange={cycleDay => set({ cycleDay })} /><Select label="Symptômes" empty="Non renseigné" options={SYMPTOMS} value={d.symptoms} onChange={symptoms => set({ symptoms })} /><Select label="Impact sur l’entraînement" empty="Non renseigné" options={IMPACT} value={d.impact} onChange={impact => set({ impact })} /></div>}
  </Sheet>
}

function OpeningSheet({ value, busy, onClose, onSave }: { value: WeekCheckin; busy: boolean; onClose: () => void; onSave: (c: WeekCheckin) => void }) {
  const [c, setC] = useState(value)
  return <Sheet title="Ma forme de la semaine" onClose={onClose} footer={<button className="btn primary" disabled={busy} onClick={() => onSave(c)}>Enregistrer</button>}>
    <Gauge label="État de forme" low="Épuisé" high="En pleine forme" value={c.form} onChange={form => setC({ ...c, form })} />
    <Gauge label="Motivation" low="Aucune" high="Au maximum" value={c.motivation} onChange={motivation => setC({ ...c, motivation })} />
    <Area label="À savoir pour cette semaine" value={c.note} onChange={note => setC({ ...c, note })} />
  </Sheet>
}
