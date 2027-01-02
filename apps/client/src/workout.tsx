import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarClock, Check as CheckIcon, ChevronLeft, ChevronRight, CircleCheck, Play, Timer, Video, X } from 'lucide-react'
import {
  addDays, countsClimbs, emptyItemFeedback, mondayOf, plannedSets, setPlan, summarizeSets, tickSets, FATIGUE, formatLong, leadingNumber, parseRest, SLOTS, STATUSES, todayIso,
  type ItemFeedback, type SetEntry, type MoveRequest, type Slot, type TimerConfig, type Workout, type WorkoutFeedback, type WorkoutItem, type WorkoutStatus,
} from '@cruxplan/shared'
import { api, Area, CATEGORY_LABEL, Check, Choice, ExerciseProgress, FicheButton, go, goBack, goReplace, Head, Loading, Messages, Num, pendingWrite, queuePut, refresh, Scale, Sheet, Swatch, Text, toast, useAction, useDebounced, useQuery, ApiError } from '@cruxplan/ui'
import { SetList } from './sets.tsx'
import { TimerScreen } from './timer.tsx'

interface Payload { workout: WorkoutFeedback | null; items: Record<string, ItemFeedback> }

/** Les champs de retour changent avec la nature de l'exercice et la façon dont il est prescrit. */
const fieldsFor = (it: WorkoutItem): [keyof ItemFeedback & ('load' | 'sets' | 'reps' | 'attempts'), string][] => {
  if (it.category === 'DOIGT') return [['load', 'Lest ou délestage (kg)'], ['sets', 'Séries faites'], ['reps', 'Durée tenue (s)']]
  if (countsClimbs(it)) return [['reps', 'Blocs ou voies réussis'], ['attempts', 'Essais'], ['load', 'Cotation ou charge']]
  return [['load', 'Charge (kg)'], ['sets', 'Séries faites'], ['reps', 'Répétitions']]
}

/** Correspondances de l'onglet ATHLETE, « Mes repères d'entraînement ». */
const RPE = [['10', '0', 'Maximal'], ['9', '1', 'Presque maximal'], ['8', '2', 'Très difficile'], ['7', '3', 'Difficile'], ['6', '4', 'Assez difficile'], ['5', '5', 'Moyen'], ['4 et moins', '6 et plus', 'Facile']]

const timerFor = (i: WorkoutItem): TimerConfig => i.timer ?? { work: 0, rest: 0, reps: 1, sets: Math.min(50, Math.max(1, Math.round(leadingNumber(i.sets) ?? 1))), restSets: parseRest(i.restSets) }

/** `step` : numéro de l'exercice affiché en plein écran, absent sur la vue d'ensemble. */
export function WorkoutPage({ athleteId, id, me, step }: { athleteId: number; id: number; me: number; step: number | undefined }) {
  const path = `/athletes/${athleteId}/workouts/${id}`
  const { data: w, error } = useQuery<Workout>(path)
  if (!w) return <div className="page narrow"><Head title="Séance" back="/" /><Loading error={error} /></div>
  return <Session key={w.id} w={w} path={path} athleteId={athleteId} me={me} step={step} />
}

function Session({ w, path, athleteId, me, step }: { w: Workout; path: string; athleteId: number; me: number; step: number | undefined }) {
  const feedbackPath = `${path}/feedback`
  const [p, setP] = useState<Payload>(() => pendingWrite<Payload>(feedbackPath) ?? {
    workout: w.feedback && strip(w.feedback), items: Object.fromEntries(w.items.filter(i => i.feedback).map(i => [i.id, i.feedback!])),
  })
  const [saved, setSaved] = useState('')
  const [finishing, setFinishing] = useState(false)
  const [moving, setMoving] = useState(false)
  const { data: moves } = useQuery<MoveRequest[]>(`/athletes/${athleteId}/moves`)
  const pendingMove = moves?.find(m => m.workoutId === w.id && m.status === 'pending')

  const send = async (payload: Payload) => {
    try {
      setSaved((await queuePut(feedbackPath, payload)) === 'sent' ? 'Enregistré' : 'Enregistré sur le téléphone, envoi au retour du réseau')
      return true
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'Enregistrement impossible')
      return false
    }
  }
  const auto = useDebounced((payload: Payload) => void send(payload), 1200)
  const setItem = (itemId: number, patch: Partial<ItemFeedback>) => {
    const next = { ...p, items: { ...p.items, [itemId]: { ...(p.items[itemId] ?? emptyItemFeedback()), ...patch } } }
    setP(next)
    setSaved('Enregistrement…')
    auto.run(next)
  }
  const doneCount = w.items.filter(i => p.items[i.id]?.done).length
  const base = `/seance/${athleteId}/${w.id}`
  const current = step ? w.items[step - 1] : undefined
  // Même adresse que l'écran Suivi sur 16 semaines : les deux partagent leur copie hors ligne.
  const to = addDays(mondayOf(todayIso()), 6)
  const from = addDays(to, -7 * 16 + 1)
  const { data: past } = useQuery<Workout[]>(current ? `/athletes/${athleteId}/workouts?from=${from}&to=${to}` : null)
  const resume = Math.max(0, w.items.findIndex(i => !p.items[i.id]?.done)) + 1

  return (
    <div className="page narrow">
      <Head title={w.title} back="/" />
      <div><p>{formatLong(w.date)}, {w.slot.toLowerCase()}{w.plannedMinutes ? `, ${w.plannedMinutes} min prévues` : ''}</p>
        {pendingMove ? <p className="small muted">Déplacement demandé au {formatLong(pendingMove.toDate)}, en attente de ton coach.</p>
          : !p.workout && w.date >= todayIso() && <button className="btn" style={{ marginTop: 8 }} onClick={() => setMoving(true)}><CalendarClock />Proposer un autre jour</button>}</div>
      {w.instructions && <section className="card"><h2>Consignes</h2><p className="pre">{w.instructions}</p></section>}

      <div className="stack">{w.items.map((it, i) => <div key={it.id} className="stack">
        {it.section && (i === 0 || w.items[i - 1]!.section !== it.section) && <h2>{it.section}</h2>}
        <a className="card exo" href={`#${base}/${i + 1}`}>
          {p.items[it.id]?.done ? <CircleCheck className="exo-done" aria-label="Fait" /> : <span className="exo-num num">{i + 1}</span>}
          <div className="grow"><div className="title"><Swatch category={it.category} /> {it.name}</div>{summary(it) && <div className="small muted">{summary(it)}</div>}</div><ChevronRight /></a></div>)}</div>
      {w.items.length === 0 && <p className="muted">Ton coach n’a pas encore détaillé cette séance.</p>}

      {p.workout && <section className="card"><h2>Mon bilan</h2><div className="row"><span className="badge">{STATUSES[p.workout.status]}</span>{p.workout.minutes != null && <span className="badge num">{p.workout.minutes} min</span>}{p.workout.rpe != null && <span className="badge num">RPE {p.workout.rpe}/10</span>}{p.workout.fatigue && <span className="badge">Fatigue {p.workout.fatigue.toLowerCase()}</span>}</div>
        {p.workout.comment && <p className="pre">{p.workout.comment}</p>}</section>}
      <div className="finish">
        {w.items.length > 0 && <button className={`btn block ${p.workout ? '' : 'primary'}`} onClick={() => go(`${base}/${resume}`)}><Play />{p.workout || doneCount === w.items.length ? 'Revoir les exercices' : doneCount ? `Reprendre (${doneCount}/${w.items.length})` : 'Commencer la séance'}</button>}
        <button className={`btn block ${w.items.length ? '' : 'primary'}`} onClick={() => setFinishing(true)}>{p.workout ? 'Modifier mon bilan' : 'Faire mon bilan'}</button><p className="small muted" role="status">{saved}</p></div>
      <Reperes />
      <section className="card"><h2>Échanger avec mon coach</h2><Messages athleteId={athleteId} me={me} workoutId={w.id} /></section>

      {current && <Runner progress={past && <ExerciseProgress key={current.id} workouts={past} name={current.name} date={w.date < todayIso() ? w.date : todayIso()} workoutId={w.id} from={from} to={to} />} perSet={w.plannedRpe !== undefined} items={w.items} index={step! - 1} feedback={p.items} saved={saved} onChange={setItem}
        onGo={i => goReplace(`${base}/${i + 1}`)} onClose={() => goBack(base)} onEnd={() => setFinishing(true)} />}
      {finishing && <FinishSheet value={p.workout} suggested={doneCount === w.items.length ? 'done' : 'partial'} planned={w.plannedMinutes} onClose={() => setFinishing(false)} onSave={async workout => {
        const next = { ...p, workout }
        // Le bilan contient déjà toutes les lignes : l'envoi différé est inutile.
        auto.cancel()
        setP(next)
        if (await send(next)) { setFinishing(false); toast('Bilan enregistré'); refresh(); if (current) goBack(base) }
      }} />}
      {moving && <MoveSheet w={w} athleteId={athleteId} onClose={() => setMoving(false)} />}
    </div>
  )
}
const strip = ({ at: _a, seen: _s, ...f }: NonNullable<Workout['feedback']>): WorkoutFeedback => f

const known = (v: string) => !!v && v !== '—'
const summary = (it: WorkoutItem) => [known(it.sets) && known(it.reps) ? `${it.sets} × ${it.reps}` : known(it.sets) ? `${it.sets} séries` : known(it.reps) && it.reps, known(it.load) && it.load, known(it.effort) && it.effort].filter(Boolean).join(', ')

const Reperes = () => <details className="card"><summary>Repères RPE et RER</summary><p className="small muted">RPE : effort ressenti. RER : répétitions que tu aurais encore pu faire.</p>
  <table className="table num"><thead><tr><th>RPE</th><th>RER</th><th>Effort</th></tr></thead><tbody>{RPE.map(([a, b, c]) => <tr key={a}><td>{a}</td><td>{b}</td><td>{c}</td></tr>)}</tbody></table></details>

/** Un exercice à la fois, en plein écran, avec les commandes à portée de pouce. */
function Runner({ progress, perSet, items, index, feedback, saved, onChange, onGo, onClose, onEnd }: {
  /** Faux avec un serveur antérieur à la 1.5, qui ne garderait pas le détail des séries. */
  perSet: boolean
  progress: ReactNode
  items: WorkoutItem[]; index: number; feedback: Record<string, ItemFeedback>; saved: string
  onChange: (itemId: number, p: Partial<ItemFeedback>) => void; onGo: (index: number) => void; onClose: () => void; onEnd: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const retour = useRef<HTMLDivElement>(null)
  const [timing, setTiming] = useState(false)
  useEffect(() => { ref.current?.showModal() }, [])
  const it = items[index]!
  const fb = feedback[it.id] ?? emptyItemFeedback()
  const next = items[index + 1]
  const forward = () => (next ? onGo(index + 1) : onEnd())
  const plan = perSet ? setPlan(it) : null
  // Un retour déjà rempli dans les anciens champs y reste.
  const log = plan && (fb.setLog ?? (fb.load || fb.sets || fb.reps ? null : plannedSets(it)))
  const setLog = (next: SetEntry[]) => onChange(it.id, { setLog: next, ...summarizeSets(next) })
  const finish = () => {
    // Rien de coché : l'athlète a tout fait comme prévu.
    const made = log && (log.some(s => s.done) ? log : tickSets(log, 1, log.length))
    onChange(it.id, { done: true, ...(made && { setLog: made, ...summarizeSets(made) }) })
    setTiming(false)
    // Attend l'affichage du retour, qui n'apparaît qu'une fois l'exercice fait.
    requestAnimationFrame(() => retour.current?.scrollIntoView({ block: 'start' }))
  }
  const main = [['Séries', it.sets], ['Reps', it.reps], ['Charge', it.load]].filter(([, v]) => known(v!))
  const more = [['Effort visé', it.effort], ['Repos entre séries', it.restSets], ['Repos avant la suite', it.restNext]].filter(([, v]) => known(v!))

  return <>
    <dialog ref={ref} className="runner" aria-label={`Exercice ${index + 1} sur ${items.length} : ${it.name}`} onCancel={e => { if (e.target === ref.current) { e.preventDefault(); onClose() } }}>
      <header><div className="row"><b className="grow num">Exercice {index + 1} sur {items.length}</b><button className="icon" onClick={onClose} aria-label="Revenir à la séance"><X /></button></div>
        <div className="steps" aria-hidden>{items.map((x, i) => <i key={x.id} className={`${feedback[x.id]?.done ? 'done' : ''} ${i === index ? 'now' : ''}`} />)}</div></header>
      <div className="runner-body" key={it.id}>
        <div><p className="muted"><Swatch category={it.category} /> {[it.section, CATEGORY_LABEL[it.category]].filter(Boolean).join(', ')}</p><h1>{it.name}</h1></div>
        {it.modalities && <p className="pre modal">{it.modalities}</p>}
        {main.length > 0 && <dl className="facts big">{main.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        {more.length > 0 && <dl className="facts">{more.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        {it.coachComment && <div className="notice"><div><b>Ton coach</b><p className="pre">{it.coachComment}</p></div></div>}
        {(it.videoUrl || it.sheetUrl || it.sheet) && <div className="row">{it.videoUrl && <a className="btn" href={it.videoUrl} target="_blank" rel="noreferrer"><Video />Vidéo</a>}<FicheButton name={it.name} sheet={it.sheet} url={it.sheetUrl} /></div>}
        {(it.instructions || it.description) && <details className="card"><summary>Comment faire</summary><div className="stack">{it.description && <p className="pre">{it.description}</p>}{it.instructions && <div><h3>Consignes</h3><p className="pre">{it.instructions}</p></div>}</div></details>}
        {progress}
        <div ref={retour} className="retour">{log && <SetList log={log} unit={plan!.unit} onChange={setLog} />}</div>
        {fb.done && <section className="card"><div className="row between"><h2>Mon retour</h2><span className="small muted" role="status">{saved}</span></div>
          <Scale label="Effort ressenti (RPE)" low="Aucun effort" high="Maximum" value={fb.rpe} onChange={rpe => onChange(it.id, { rpe })} />
          <div className="fields" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>{!log && fieldsFor(it).map(([k, label]) => <Text key={k} label={label} value={fb[k]} onChange={v => onChange(it.id, { [k]: v })} />)}</div>
          <Area label="Notes" placeholder="Sensations, difficultés" value={fb.notes} onChange={notes => onChange(it.id, { notes })} />
          <Check label="Exercice fait" checked={fb.done} onChange={done => onChange(it.id, { done })} /></section>}
        {fb.done && <Reperes />}
      </div>
      <footer><div className="runner-actions"><button className="btn" onClick={() => setTiming(true)}><Timer />Chrono</button>
        {fb.done ? <button className="btn primary" onClick={forward}>{next ? <>Suivant<ChevronRight /></> : 'Faire mon bilan'}</button> : <button className="btn primary" onClick={finish}><CheckIcon />Fait</button>}</div>
        <div className="runner-nav"><button className="icon" aria-label="Exercice précédent" disabled={index === 0} onClick={() => onGo(index - 1)}><ChevronLeft /></button>
          <span className="small muted">{next ? `Ensuite : ${next.name}` : 'Dernier exercice'}</span>
          <button className="icon" aria-label="Exercice suivant" disabled={!next} onClick={() => onGo(index + 1)}><ChevronRight /></button></div></footer>
    </dialog>
    {timing && <TimerScreen name={it.name} config={timerFor(it)} onClose={() => setTiming(false)} onFinish={finish}
      sets={log ? { log, unit: plan!.unit, onChange: setLog } : undefined} />}
  </>
}

function FinishSheet({ value, suggested, planned, onClose, onSave }: { value: WorkoutFeedback | null; suggested: WorkoutStatus; planned: number | null; onClose: () => void; onSave: (f: WorkoutFeedback) => Promise<void> }) {
  const [f, setF] = useState<WorkoutFeedback>(value ?? { status: suggested, minutes: planned, rpe: null, fatigue: '', muscleFatigue: '', form: null, motivation: null, pain: '', comment: '' })
  const [painful, setPainful] = useState(!!value?.pain)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<WorkoutFeedback>) => setF({ ...f, ...patch })
  const save = async () => {
    setBusy(true)
    await onSave({ ...f, minutes: f.minutes === null ? null : Math.round(f.minutes), pain: painful ? f.pain || 'Oui, sans précision' : '' })
    setBusy(false)
  }
  return <Sheet title="Bilan de la séance" onClose={onClose} footer={<button className="btn primary" disabled={busy} onClick={save}>Enregistrer mon bilan</button>}>
    <Choice label="La séance est" options={[{ value: 'done', label: 'Réalisée' }, { value: 'partial', label: 'Adaptée' }, { value: 'skipped', label: 'Annulée' }]} value={f.status} onChange={v => v && set({ status: v as WorkoutStatus })} />
    {f.status !== 'skipped' && <>
      <Num label="Durée réelle (min)" value={f.minutes} onChange={minutes => set({ minutes })} />
      <Scale label="Difficulté de toute la séance (RPE)" low="Aucun effort" high="Maximum" value={f.rpe} onChange={rpe => set({ rpe })} />
      <Choice label="Fatigue générale" options={FATIGUE} value={f.fatigue} onChange={v => set({ fatigue: v })} />
      <Choice label="Fatigue musculaire" options={FATIGUE} value={f.muscleFatigue} onChange={v => set({ muscleFatigue: v })} />
      <Scale label="État de forme" value={f.form} onChange={form => set({ form })} />
      <Scale label="Motivation" value={f.motivation} onChange={motivation => set({ motivation })} /></>}
    <Check label="J’ai senti une gêne ou une douleur inhabituelle" checked={painful} onChange={setPainful} />
    {painful && <Area label="Où, et à quel moment ?" value={f.pain} onChange={pain => set({ pain })} />}
    <Area label="Commentaire" value={f.comment} onChange={comment => set({ comment })} />
  </Sheet>
}

function MoveSheet({ w, athleteId, onClose }: { w: Workout; athleteId: number; onClose: () => void }) {
  const [toDate, setDate] = useState(w.date)
  const [toSlot, setSlot] = useState<Slot>(w.slot)
  const [reason, setReason] = useState('')
  const { busy, run } = useAction()
  return <Sheet title="Proposer un autre jour" onClose={onClose} footer={<button className="btn primary" disabled={busy || !toDate || (toDate === w.date && toSlot === w.slot)}
    onClick={async () => { if (await run(() => api('POST', `/athletes/${athleteId}/moves`, { workoutId: w.id, toDate, toSlot, reason }), 'Demande envoyée à ton coach')) onClose() }}>Envoyer la demande</button>}>
    <p>La séance ne bouge qu’une fois acceptée par ton coach.</p>
    <Text label="Nouveau jour" type="date" value={toDate} onChange={setDate} /><Choice label="Créneau" options={SLOTS} value={toSlot} onChange={v => v && setSlot(v as Slot)} /><Area label="Raison" value={reason} onChange={setReason} /></Sheet>
}
