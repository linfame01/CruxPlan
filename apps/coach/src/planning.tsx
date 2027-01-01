import './planning.css'
import { useState, type ReactNode } from 'react'
import { DndContext, DragOverlay, KeyboardSensor, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { ChevronLeft, ChevronRight, Copy, GripVertical, Pencil, Plus, TriangleAlert } from 'lucide-react'
import {
  addDays, CYCLES, dayIndex, DAYS, DOMINANTS, formatDate, MICROCYCLES, mondayOf, PHASES, SLOTS, STATUSES, todayIso,
  type AgendaEvent, type Athlete, type Slot, type Week, type WeekPlan, type Workout,
} from '@cruxplan/shared'
import { api, Area, Choice, Field, go, goReplace, Loading, Num, Select, Sheet, Swatch, Text, useAction, useQuery, useRoute } from '@cruxplan/ui'

export function Planning({ athlete }: { athlete: Athlete }) {
  const [, , , fromRoute] = useRoute()
  // La semaine affichée vit dans l'adresse : on la retrouve en revenant d'une séance.
  const monday = mondayOf(/^\d{4}-\d\d-\d\d$/.test(fromRoute ?? '') ? fromRoute! : todayIso())
  const setMonday = (m: string) => goReplace(`/athletes/${athlete.id}/planning/${m}`)
  const [view, setView] = useState('week')
  const start = view === 'week' ? monday : mondayOf(`${addDays(monday, 3).slice(0, 7)}-01`)
  const count = view === 'week' ? 1 : 6
  const base = `/athletes/${athlete.id}`
  const range = `from=${start}&to=${addDays(start, count * 7 - 1)}`
  const { data: weeks, error } = useQuery<Week[]>(`${base}/weeks?${range}`)
  const { data: workouts } = useQuery<Workout[]>(`${base}/workouts?${range}`)
  const { data: events } = useQuery<AgendaEvent[]>(`${base}/events`)
  const step = (n: number) => setMonday(view === 'week' ? addDays(monday, 7 * n) : mondayOf(addDays(`${addDays(monday, 3).slice(0, 7)}-15`, n * 30)))
  const label = view === 'week' ? `Semaine du ${formatDate(monday, { day: 'numeric', month: 'long' })}` : formatDate(addDays(monday, 3), { month: 'long', year: 'numeric' })
  return (
    <div className="stack">
      <div className="row between">
        <div className="row"><button className="icon" aria-label="Précédent" onClick={() => step(-1)}><ChevronLeft /></button><h2>{label}</h2><button className="icon" aria-label="Suivant" onClick={() => step(1)}><ChevronRight /></button></div>
        <div className="chips"><button className="chip" onClick={() => setMonday(mondayOf(todayIso()))}>Aujourd’hui</button>
          {[['week', 'Semaine'], ['month', 'Mois']].map(([k, l]) => <button key={k} className="chip" aria-pressed={view === k} onClick={() => setView(k!)}>{l}</button>)}</div>
      </div>
      {!weeks || !workouts ? <Loading error={error} />
        : view === 'week' ? <WeekView athlete={athlete} week={weeks[0]!} workouts={workouts} events={events ?? []} />
          : <MonthView month={addDays(monday, 3).slice(0, 7)} weeks={weeks} workouts={workouts} events={events ?? []} onOpen={m => { setMonday(m); setView('week') }} />}
    </div>
  )
}

const eventsOn = (events: AgendaEvent[], date: string) => events.filter(e => e.start <= date && date <= e.end)
const statusClass = (w: Workout) => (!w.feedback ? '' : w.feedback.status === 'done' ? 'good' : w.feedback.status === 'skipped' ? 'bad' : 'warn')

function MonthView({ month, weeks, workouts, events, onOpen }: { month: string; weeks: Week[]; workouts: Workout[]; events: AgendaEvent[]; onOpen: (monday: string) => void }) {
  return <div className="month"><div className="month-head" aria-hidden>{DAYS.map(d => <span key={d}>{d.slice(0, 3)}</span>)}</div>
    {weeks.filter(w => w.monday.startsWith(month) || addDays(w.monday, 6).startsWith(month)).map(w => <button key={w.monday} className="month-week" aria-label={`Ouvrir la semaine du ${formatDate(w.monday)}`} onClick={() => onOpen(w.monday)}>
      <span className="month-label small"><b>{formatDate(w.monday)}</b> {[w.plan.cycle, w.plan.microcycle].filter(Boolean).join(', ')} <span className={`badge ${w.plan.published ? 'good' : ''}`}>{w.plan.published ? 'Publiée' : 'Brouillon'}</span></span>
      {DAYS.map((_, i) => {
        const date = addDays(w.monday, i)
        return <span key={i} className={`month-day ${date.startsWith(month) ? '' : 'off'}`}><b className="num small">{Number(date.slice(8))}</b>
          {workouts.filter(x => x.date === date).map(x => <span key={x.id} className={`badge ${statusClass(x)}`}>{x.title}</span>)}
          {eventsOn(events, date).map(e => <span key={e.id} className="small muted">{e.title || e.category}</span>)}</span>
      })}</button>)}</div>
}

function WeekView({ athlete, week, workouts, events }: { athlete: Athlete; week: Week; workouts: Workout[]; events: AgendaEvent[] }) {
  const base = `/athletes/${athlete.id}`
  const [editWeek, setEditWeek] = useState(false)
  const [copyWeek, setCopyWeek] = useState(false)
  const [copy, setCopy] = useState<Workout | null>(null)
  const [dragging, setDragging] = useState('')
  const { busy, run } = useAction()
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }), useSensor(KeyboardSensor))
  const { plan, checkin } = week

  const add = (date: string) => run(async () => {
    const w = await api<Workout>('POST', `${base}/workouts`, { date, slot: 'Soir', title: `Séance ${workouts.length + 1}`, instructions: '', plannedMinutes: null, items: [] })
    go(`/seance/${athlete.id}/${w.id}`)
  })
  const drop = ({ active, over }: DragEndEvent) => {
    setDragging('')
    if (!over) return
    const [kind, id, itemId] = String(active.id).split(':')
    const [target, to] = String(over.id).split(':')
    const w = workouts.find(x => x.id === Number(id))!
    if (kind === 'w' && target === 'd' && to !== w.date) void run(() => api('POST', `${base}/workouts/${id}/move`, { date: to, slot: w.slot }), 'Séance déplacée')
    if (kind === 'i' && target === 'w' && to !== id) void run(() => api('POST', `${base}/workouts/${id}/items/${itemId}/move`, { workoutId: Number(to) }), 'Exercice déplacé')
  }

  return <>
    <section className="card">
      <div className="row between"><div className="row">{[plan.phase, plan.cycle, plan.microcycle].filter(Boolean).map(t => <span key={t} className="badge">{t}</span>)}{plan.milestone && <b>{plan.milestone}</b>}</div>
        <div className="row"><button className="btn" onClick={() => setCopyWeek(true)}><Copy />Dupliquer</button><button className="btn" onClick={() => setEditWeek(true)}><Pencil />Semaine</button>
          <button className={`btn ${plan.published ? '' : 'primary'}`} disabled={busy} onClick={() => run(() => api('PUT', `${base}/weeks/${week.monday}`, { ...plan, published: !plan.published }), plan.published ? 'Semaine repassée en brouillon' : 'Semaine publiée, l’athlète est prévenu')}>{plan.published ? 'Dépublier' : 'Publier'}</button></div></div>
      <p className="small muted">{plan.published ? 'L’athlète voit cette semaine.' : 'Brouillon : l’athlète ne voit pas encore cette semaine.'}</p>
      {plan.instructions && <div><h3>Consignes</h3><p className="pre">{plan.instructions}</p></div>}
      {plan.vigilance && <div><h3>Points de vigilance</h3><p className="pre">{plan.vigilance}</p></div>}
      {(checkin.form != null || checkin.motivation != null || checkin.note) && <div className="notice"><div><b>Début de semaine de l’athlète</b><div className="small">{checkin.form != null && `Forme ${checkin.form}/10. `}{checkin.motivation != null && `Motivation ${checkin.motivation}/10. `}<span className="pre">{checkin.note}</span></div></div></div>}
    </section>

    <DndContext sensors={sensors} collisionDetection={args => {
      // Une séance se pose sur un jour, un exercice sur une autre séance.
      const want = String(args.active.id)[0] === 'w' ? 'd' : 'w'
      return pointerWithin({ ...args, droppableContainers: args.droppableContainers.filter(c => String(c.id)[0] === want) })
    }} onDragStart={e => setDragging(String(e.active.data.current?.label ?? ''))} onDragCancel={() => setDragging('')} onDragEnd={drop}>
      <div className="week">{DAYS.map((day, i) => {
        const date = addDays(week.monday, i)
        const c = checkin.days[i]!
        return <DayColumn key={date} date={date} today={date === todayIso()}>
          <header><div className="row between"><h3>{day} <span className="muted num">{formatDate(date)}</span></h3><button className="icon" aria-label={`Ajouter une séance ${day.toLowerCase()}`} disabled={busy} onClick={() => add(date)}><Plus /></button></div>
            {plan.dominants[i] && <span className="badge">{plan.dominants[i]}</span>}</header>
          {eventsOn(events, date).map(e => <div key={e.id} className="small"><TriangleAlert size={14} style={{ color: 'var(--warn)', verticalAlign: '-2px' }} /> <b>{e.title || e.category}</b>, {e.availability.toLowerCase()}</div>)}
          {(c.availability || c.sleep || c.constraints || c.symptoms) && <div className="small muted">{[c.availability && `Dispo ${c.availability.toLowerCase()}`, c.sleep && `sommeil ${c.sleep.toLowerCase()}`, c.cycleDay && `jour ${c.cycleDay} du cycle`, c.symptoms && `symptômes ${c.symptoms.toLowerCase()}`, c.impact && `impact ${c.impact.toLowerCase()}`].filter(Boolean).join(', ')}{c.constraints && <div className="pre">{c.constraints}</div>}</div>}
          {workouts.filter(w => w.date === date).map(w => <WorkoutCard key={w.id} w={w} onCopy={() => setCopy(w)} />)}
        </DayColumn>
      })}</div>
      <DragOverlay>{dragging && <div className="btn primary">{dragging}</div>}</DragOverlay>
    </DndContext>

    {plan.review && <section className="card"><h3>Bilan et suite</h3><p className="pre">{plan.review}</p></section>}
    {editWeek && <WeekSheet base={base} week={week} onClose={() => setEditWeek(false)} />}
    {copyWeek && <CopyWeekSheet base={base} monday={week.monday} onClose={() => setCopyWeek(false)} />}
    {copy && <CopyWorkoutSheet w={copy} onClose={() => setCopy(null)} />}
  </>
}

function DayColumn({ date, today, children }: { date: string; today: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `d:${date}` })
  return <section ref={setNodeRef} className={`day ${isOver ? 'over' : ''} ${today ? 'today' : ''}`}>{children}</section>
}

function WorkoutCard({ w, onCopy }: { w: Workout; onCopy: () => void }) {
  const drag = useDraggable({ id: `w:${w.id}`, data: { label: w.title } })
  const zone = useDroppable({ id: `w:${w.id}` })
  return <article ref={n => { drag.setNodeRef(n); zone.setNodeRef(n) }} className={`workout ${zone.isOver ? 'over' : ''}`} style={{ opacity: drag.isDragging ? 0.4 : 1 }}>
    <div className="row" style={{ flexWrap: 'nowrap' }}><button className="grip" {...drag.attributes} {...drag.listeners} aria-label={`Déplacer ${w.title}`}><GripVertical /></button>
      <a className="grow title" href={`#/seance/${w.athleteId}/${w.id}`}>{w.title}</a><button className="icon" aria-label={`Copier ${w.title}`} onClick={onCopy}><Copy size={18} /></button></div>
    <div className="small muted">{w.slot}{w.plannedMinutes ? `, ${w.plannedMinutes} min` : ''}{w.plannedRpe ? `, RPE ${w.plannedRpe} prévu` : ''}</div>
    {w.feedback && <span className={`badge ${statusClass(w)}`}>{STATUSES[w.feedback.status]}{w.feedback.rpe != null && `, RPE ${w.feedback.rpe}`}</span>}
    {w.items.length > 0 && <ul>{w.items.map(i => <ItemChip key={i.id} workoutId={w.id} id={i.id} name={i.name} category={i.category} />)}</ul>}
  </article>
}

function ItemChip({ workoutId, id, name, category }: { workoutId: number; id: number; name: string; category: string }) {
  const { setNodeRef, attributes, listeners, isDragging } = useDraggable({ id: `i:${workoutId}:${id}`, data: { label: name } })
  return <li ref={setNodeRef} {...attributes} {...listeners} className="small" style={{ opacity: isDragging ? 0.4 : 1 }}><Swatch category={category} />{name}</li>
}

function WeekSheet({ base, week, onClose }: { base: string; week: Week; onClose: () => void }) {
  const [p, setP] = useState<WeekPlan>(week.plan)
  const { busy, run } = useAction()
  const set = (patch: Partial<WeekPlan>) => setP({ ...p, ...patch })
  return <Sheet title={`Semaine du ${formatDate(week.monday)}`} onClose={onClose} footer={<button className="btn primary" disabled={busy} onClick={async () => { if (await run(() => api('PUT', `${base}/weeks/${week.monday}`, p), 'Semaine enregistrée')) onClose() }}>Enregistrer</button>}>
    <Choice label="Phase" options={PHASES} value={p.phase} onChange={phase => set({ phase })} />
    <Choice label="Cycle" options={CYCLES} value={p.cycle} onChange={cycle => set({ cycle })} />
    <Choice label="Microcycle" options={MICROCYCLES} value={p.microcycle} onChange={microcycle => set({ microcycle })} />
    <Text label="Échéance de la semaine" value={p.milestone} onChange={milestone => set({ milestone })} />
    <Area label="Qualités dominantes" value={p.focus} onChange={focus => set({ focus })} />
    <div className="field"><span>Dominante de chaque jour</span><div className="fields" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>{DAYS.map((d, i) => <Select key={d} label={d} empty="Aucune" options={DOMINANTS} value={p.dominants[i]!} onChange={v => set({ dominants: p.dominants.map((x, k) => (k === i ? v : x)) })} />)}</div></div>
    <Area label="Consignes de la semaine" value={p.instructions} onChange={instructions => set({ instructions })} />
    <Area label="Points de vigilance" value={p.vigilance} onChange={vigilance => set({ vigilance })} />
    <Area label="Bilan et suite" value={p.review} onChange={review => set({ review })} />
  </Sheet>
}

function CopyWeekSheet({ base, monday, onClose }: { base: string; monday: string; onClose: () => void }) {
  const [count, setCount] = useState<number | null>(1)
  const [to, setTo] = useState(addDays(monday, 7))
  const { busy, run } = useAction()
  const n = Math.max(1, count ?? 1)
  const copy = async () => {
    if (await run(() => api('POST', `${base}/weeks/${monday}/duplicate`, { to: mondayOf(to), count: n }), 'Copie prête, en brouillon')) { onClose(); go(`${base}/planning/${mondayOf(to)}`) }
  }
  return <Sheet title="Dupliquer" onClose={onClose} footer={<button className="btn primary" disabled={busy || !to} onClick={copy}>Copier {n > 1 ? `les ${n} semaines` : 'la semaine'}</button>}>
    <p>Copie les séances à partir de la semaine du {formatDate(monday)}. Pour un cycle entier, indique son nombre de semaines. Les retours de l’athlète ne sont pas copiés.</p>
    <div className="fields"><Num label="Nombre de semaines" value={count} onChange={setCount} /><Text label="Coller à partir de la semaine du" type="date" value={to} onChange={setTo} hint={to ? `Lundi ${formatDate(mondayOf(to))}` : undefined} /></div>
  </Sheet>
}

function CopyWorkoutSheet({ w, onClose }: { w: Workout; onClose: () => void }) {
  const { data: athletes } = useQuery<Athlete[]>('/athletes')
  const [athleteId, setAthlete] = useState(String(w.athleteId))
  const [date, setDate] = useState(addDays(w.date, 7))
  const [slot, setSlot] = useState<Slot>(w.slot)
  const { busy, run } = useAction()
  return <Sheet title={`Copier « ${w.title} »`} onClose={onClose} footer={<button className="btn primary" disabled={busy || !date} onClick={async () => { if (await run(() => api('POST', `/athletes/${w.athleteId}/workouts/${w.id}/duplicate`, { date, slot, athleteId: Number(athleteId) }), 'Séance copiée')) onClose() }}>Copier</button>}>
    <Select label="Pour" options={(athletes ?? []).filter(a => a.active).map(a => ({ value: String(a.id), label: a.name }))} value={athleteId} onChange={setAthlete} />
    <Field label="Date" hint={date && DAYS[dayIndex(date)]}><input className="input" type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
    <Choice label="Créneau" options={SLOTS} value={slot} onChange={v => v && setSlot(v as Slot)} />
  </Sheet>
}
