import { useState } from 'react'
import { CalendarClock, CircleCheck, ExternalLink, Timer, Video } from 'lucide-react'
import {
  emptyItemFeedback, FATIGUE, formatLong, leadingNumber, parseRest, SLOTS, STATUSES, todayIso,
  type ItemFeedback, type MoveRequest, type Slot, type TimerConfig, type Workout, type WorkoutFeedback, type WorkoutItem, type WorkoutStatus,
} from '@cruxplan/shared'
import { api, Area, Check, Choice, Head, Loading, Messages, Num, pendingWrite, queuePut, refresh, Scale, Sheet, Swatch, Text, toast, useAction, useDebounced, useQuery, ApiError } from '@cruxplan/ui'
import { TimerScreen } from './timer.tsx'

interface Payload { workout: WorkoutFeedback | null; items: Record<string, ItemFeedback> }

/** Les champs de retour changent avec la nature de l'exercice. */
const fieldsFor = (category: string): [keyof ItemFeedback & ('load' | 'sets' | 'reps' | 'attempts'), string][] => {
  if (category === 'DOIGT') return [['load', 'Lest ou délestage (kg)'], ['sets', 'Séries faites'], ['reps', 'Durée tenue (s)']]
  if (['TECHNIQUE', 'ENDURANCE', 'FORCE ET PUISSANCE'].includes(category)) return [['reps', 'Blocs ou voies réussis'], ['attempts', 'Essais'], ['load', 'Cotation ou charge']]
  return [['load', 'Charge (kg)'], ['sets', 'Séries faites'], ['reps', 'Répétitions']]
}

/** Correspondances de l'onglet ATHLETE, « Mes repères d'entraînement ». */
const RPE = [['10', '0', 'Maximal'], ['9', '1', 'Presque maximal'], ['8', '2', 'Très difficile'], ['7', '3', 'Difficile'], ['6', '4', 'Assez difficile'], ['5', '5', 'Moyen'], ['4 et moins', '6 et plus', 'Facile']]

const timerFor = (i: WorkoutItem): TimerConfig => i.timer ?? { work: 0, rest: 0, reps: 1, sets: Math.min(50, Math.max(1, Math.round(leadingNumber(i.sets) ?? 1))), restSets: parseRest(i.restSets) }

export function WorkoutPage({ athleteId, id, me }: { athleteId: number; id: number; me: number }) {
  const path = `/athletes/${athleteId}/workouts/${id}`
  const { data: w, error } = useQuery<Workout>(path)
  if (!w) return <div className="page narrow"><Head title="Séance" back="/" /><Loading error={error} /></div>
  return <Session key={w.id} w={w} path={path} athleteId={athleteId} me={me} />
}

function Session({ w, path, athleteId, me }: { w: Workout; path: string; athleteId: number; me: number }) {
  const feedbackPath = `${path}/feedback`
  const [p, setP] = useState<Payload>(() => pendingWrite<Payload>(feedbackPath) ?? {
    workout: w.feedback && strip(w.feedback), items: Object.fromEntries(w.items.filter(i => i.feedback).map(i => [i.id, i.feedback!])),
  })
  const [saved, setSaved] = useState('')
  const [timer, setTimer] = useState<WorkoutItem | null>(null)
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

  return (
    <div className="page narrow">
      <Head title={w.title} back="/" />
      <div><p>{formatLong(w.date)}, {w.slot.toLowerCase()}{w.plannedMinutes ? `, ${w.plannedMinutes} min prévues` : ''}</p>
        {pendingMove ? <p className="small muted">Déplacement demandé au {formatLong(pendingMove.toDate)}, en attente de ton coach.</p>
          : !p.workout && w.date >= todayIso() && <button className="btn" style={{ marginTop: 8 }} onClick={() => setMoving(true)}><CalendarClock />Proposer un autre jour</button>}</div>
      {w.instructions && <section className="card"><h2>Consignes</h2><p className="pre">{w.instructions}</p></section>}

      <details className="card"><summary>Repères RPE et RER</summary><p className="small muted">RPE : effort ressenti. RER : répétitions que tu aurais encore pu faire.</p>
        <table className="table num"><thead><tr><th>RPE</th><th>RER</th><th>Effort</th></tr></thead><tbody>{RPE.map(([a, b, c]) => <tr key={a}><td>{a}</td><td>{b}</td><td>{c}</td></tr>)}</tbody></table></details>

      {w.items.map((it, i) => <div key={it.id} className="stack">
        {it.section && (i === 0 || w.items[i - 1]!.section !== it.section) && <h2>{it.section}</h2>}
        <Item it={it} fb={p.items[it.id] ?? emptyItemFeedback()} onChange={patch => setItem(it.id, patch)} onTimer={() => setTimer(it)} /></div>)}
      {w.items.length === 0 && <p className="muted">Ton coach n’a pas encore détaillé cette séance.</p>}

      {p.workout && <section className="card"><h2>Mon bilan</h2><div className="row"><span className="badge">{STATUSES[p.workout.status]}</span>{p.workout.minutes != null && <span className="badge num">{p.workout.minutes} min</span>}{p.workout.rpe != null && <span className="badge num">RPE {p.workout.rpe}/10</span>}{p.workout.fatigue && <span className="badge">Fatigue {p.workout.fatigue.toLowerCase()}</span>}</div>
        {p.workout.comment && <p className="pre">{p.workout.comment}</p>}</section>}
      <div className="finish"><button className="btn primary block" onClick={() => setFinishing(true)}>{p.workout ? 'Modifier mon bilan' : `Terminer la séance (${doneCount}/${w.items.length})`}</button><p className="small muted" role="status">{saved}</p></div>
      <section className="card"><h2>Échanger avec mon coach</h2><Messages athleteId={athleteId} me={me} workoutId={w.id} /></section>

      {timer && <TimerScreen name={timer.name} config={timerFor(timer)} onClose={() => setTimer(null)} onFinish={() => { setItem(timer.id, { done: true }); setTimer(null) }} />}
      {finishing && <FinishSheet value={p.workout} suggested={doneCount === w.items.length ? 'done' : 'partial'} planned={w.plannedMinutes} onClose={() => setFinishing(false)} onSave={async workout => {
        const next = { ...p, workout }
        // Le bilan contient déjà toutes les lignes : l'envoi différé est inutile.
        auto.cancel()
        setP(next)
        if (await send(next)) { setFinishing(false); toast('Bilan enregistré'); refresh() }
      }} />}
      {moving && <MoveSheet w={w} athleteId={athleteId} onClose={() => setMoving(false)} />}
    </div>
  )
}
const strip = ({ at: _a, seen: _s, ...f }: NonNullable<Workout['feedback']>): WorkoutFeedback => f

function Item({ it, fb, onChange, onTimer }: { it: WorkoutItem; fb: ItemFeedback; onChange: (p: Partial<ItemFeedback>) => void; onTimer: () => void }) {
  const facts = [['Séries', it.sets], ['Reps', it.reps], ['Charge', it.load], ['Effort visé', it.effort], ['Repos entre séries', it.restSets], ['Repos avant la suite', it.restNext]].filter(([, v]) => v && v !== '—')
  return <article className={`card item ${fb.done ? 'done' : ''}`}>
    <div className="row" style={{ flexWrap: 'nowrap' }}><h3 className="grow"><Swatch category={it.category} /> {it.name}</h3>{fb.done && <CircleCheck style={{ color: 'var(--good)' }} aria-label="Fait" />}</div>
    {it.modalities && <p className="pre modal">{it.modalities}</p>}
    {facts.length > 0 && <dl className="facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
    <div className="row"><button className="btn" onClick={onTimer}><Timer />Chrono</button>
      {it.videoUrl && <a className="btn" href={it.videoUrl} target="_blank" rel="noreferrer"><Video />Vidéo</a>}{it.sheetUrl && <a className="btn" href={it.sheetUrl} target="_blank" rel="noreferrer"><ExternalLink />Fiche</a>}</div>
    {(it.instructions || it.description) && <details><summary>Comment faire</summary><div className="stack">{it.description && <p className="pre">{it.description}</p>}{it.instructions && <div><h3>Consignes</h3><p className="pre">{it.instructions}</p></div>}</div></details>}
    {it.coachComment && <div className="notice"><div><b>Ton coach</b><p className="pre">{it.coachComment}</p></div></div>}
    <Check label="Exercice fait" checked={fb.done} onChange={done => onChange({ done })} />
    <details open={fb.done}><summary>Mon retour</summary><div className="stack">
      <div className="fields" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>{fieldsFor(it.category).map(([k, label]) => <Text key={k} label={label} value={fb[k]} onChange={v => onChange({ [k]: v })} />)}</div>
      <Scale label="Effort ressenti (RPE)" low="Aucun effort" high="Maximum" value={fb.rpe} onChange={rpe => onChange({ rpe })} />
      <Area label="Notes" placeholder="Sensations, difficultés" value={fb.notes} onChange={notes => onChange({ notes })} /></div></details>
  </article>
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
