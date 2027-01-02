import { useState } from 'react'
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, Video } from 'lucide-react'
import {
  formatLong, guessTimer, SECTIONS, setPlan, SLOTS, STATUSES,
  type Exercise, type ItemFeedback, type SetSide, type Slot, type Workout, type WorkoutInput, type WorkoutItemInput,
} from '@cruxplan/shared'
import { api, Area, Choice, Confirm, Empty, FicheButton, Field, goBack, Head, Loading, Messages, Num, Sheet, Swatch, Text, useAction, useQuery } from '@cruxplan/ui'
import { ExerciseList } from './bank.tsx'
import { describeTimer, TimerEditor } from './timer-editor.tsx'

/** Modifications non enregistrées, gardées si le coach change d'écran. */
const drafts = new Map<number, WorkoutInput>()

const toInput = (w: Workout): WorkoutInput => ({
  date: w.date, slot: w.slot, title: w.title, instructions: w.instructions, plannedMinutes: w.plannedMinutes, plannedRpe: w.plannedRpe, items: w.items.map(({ feedback: _f, sheet: _s, ...i }) => i),
})
const blankItem: WorkoutItemInput = { exerciseId: null, category: '', name: '', section: 'Corps de séance', description: '', instructions: '', modalities: '', effort: '', sets: '', reps: '', load: '', restSets: '', restNext: '', videoUrl: '', sheetUrl: '', timer: null, coachComment: '' }
const fromExercise = (e: Exercise): WorkoutItemInput => ({
  ...blankItem, exerciseId: e.id, category: e.category, name: e.name, description: e.description, instructions: e.instructions, modalities: e.modalities,
  // Certaines fiches notent l'intensité de 1 à 5 : ce n'est ni un RPE ni un RER, on ne le reprend pas comme effort visé.
  effort: /^\d$/.test(e.intensity) ? '' : e.intensity, videoUrl: e.videoUrl, sheetUrl: e.sheetUrl, timer: e.timer, sets: e.timer ? String(e.timer.sets) : '',
  section: e.zone === 'Échauffement général' ? 'Échauffement' : 'Corps de séance',
})

export function WorkoutPage({ athleteId, id, me }: { athleteId: number; id: number; me: number }) {
  const base = `/athletes/${athleteId}/workouts/${id}`
  const { data: w, error } = useQuery<Workout>(base)
  const [draft, setDraftState] = useState<WorkoutInput | null>(drafts.get(id) ?? null)
  const [editing, setEditing] = useState<number | null>(null)
  const [picking, setPicking] = useState(false)
  const [removing, setRemoving] = useState(false)
  const { busy, run } = useAction()
  const setDraft = (d: WorkoutInput | null) => { if (d) drafts.set(id, d); else drafts.delete(id); setDraftState(d) }
  const back = `/athletes/${athleteId}/planning/${w?.date ?? ''}`
  if (!w) return <div className="page narrow"><Head title="Séance" back={back} /><Loading error={error} /></div>

  const v = draft ?? toInput(w)
  const set = (patch: Partial<WorkoutInput>) => setDraft({ ...v, ...patch })
  const setItem = (i: number, item: WorkoutItemInput) => set({ items: v.items.map((x, k) => (k === i ? item : x)) })
  const swap = (i: number, j: number) => { const items = [...v.items]; [items[i], items[j]] = [items[j]!, items[i]!]; set({ items }) }
  const feedbackOf = (item: WorkoutItemInput) => w.items.find(x => x.id === item.id)?.feedback ?? null
  const save = () => run(async () => { await api('PUT', base, v); setDraft(null) }, 'Séance enregistrée')
  const fb = w.feedback

  return (
    <div className="page narrow">
      <Head title={v.title || 'Séance'} back={back}><button className="icon" aria-label="Supprimer la séance" onClick={() => setRemoving(true)}><Trash2 /></button></Head>
      <p className="muted">{formatLong(v.date)}, {v.slot.toLowerCase()}</p>

      {fb && <section className="card">
        <div className="row between"><h2>Retour de l’athlète</h2>{fb.seen ? <span className="badge">Lu</span> : <button className="btn primary" disabled={busy} onClick={() => run(() => api('POST', `${base}/seen`), 'Marqué comme lu')}>Marquer comme lu</button>}</div>
        <div className="row"><span className={`badge ${fb.status === 'done' ? 'good' : fb.status === 'skipped' ? 'bad' : 'warn'}`}>{STATUSES[fb.status]}</span>
          {fb.rpe != null && <span className="badge num">RPE {fb.rpe}/10</span>}{fb.minutes != null && <span className="badge num">{fb.minutes} min{v.plannedMinutes ? ` sur ${v.plannedMinutes} prévues` : ''}</span>}
          {fb.fatigue && <span className="badge">Fatigue générale {fb.fatigue.toLowerCase()}</span>}{fb.muscleFatigue && <span className="badge">Fatigue musculaire {fb.muscleFatigue.toLowerCase()}</span>}
          {fb.form != null && <span className="badge num">Forme {fb.form}/10</span>}{fb.motivation != null && <span className="badge num">Motivation {fb.motivation}/10</span>}</div>
        {fb.pain && <p className="notice"><span><b>Gêne signalée :</b> {fb.pain}</span></p>}
        {fb.comment && <p className="pre">{fb.comment}</p>}
      </section>}

      <details className="card" open={v.items.length === 0}><summary>Informations de la séance</summary><div className="stack">
        <Text label="Titre" value={v.title} onChange={title => set({ title })} />
        <div className="fields"><Text label="Date" type="date" value={v.date} onChange={date => date && set({ date })} /><Num label="Durée prévue (min)" value={v.plannedMinutes} onChange={plannedMinutes => set({ plannedMinutes })} />
          {w.plannedRpe !== undefined && <Num label="RPE prévu (0 à 10)" step={0.5} value={v.plannedRpe ?? null} onChange={n => set({ plannedRpe: n == null ? null : Math.min(10, n) })} />}</div>
        {w.plannedRpe === undefined ? <p className="small muted">Le serveur doit d’abord être mis à jour pour pouvoir noter le RPE prévu et calculer la charge prévue.</p>
          : !!v.plannedMinutes && !!v.plannedRpe && <p className="small muted">Charge prévue : {(v.plannedMinutes * v.plannedRpe).toLocaleString('fr-FR')}</p>}
        <Choice label="Créneau" options={SLOTS} value={v.slot} onChange={s => s && set({ slot: s as Slot })} />
        <Area label="Consignes de la séance" value={v.instructions} onChange={instructions => set({ instructions })} /></div></details>

      {v.items.length === 0 && <Empty>Ajoute des exercices depuis la banque, ou un exercice libre.</Empty>}
      {v.items.map((it, i) => {
        const done = feedbackOf(it)
        return <section key={it.id ?? `n${i}`} className="card">
          {(i === 0 || v.items[i - 1]!.section !== it.section) && it.section && <p className="small muted">{it.section}</p>}
          <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'start' }}><h3 className="grow"><Swatch category={it.category} /> {it.name}</h3>
            <button className="icon" disabled={i === 0} aria-label="Monter" onClick={() => swap(i, i - 1)}><ArrowUp /></button><button className="icon" disabled={i === v.items.length - 1} aria-label="Descendre" onClick={() => swap(i, i + 1)}><ArrowDown /></button></div>
          {it.modalities && <p className="pre">{it.modalities}</p>}
          <div className="row">{([['Séries', it.sets], ['Reps', it.reps], ['Charge', it.load], ['Effort', it.effort], ['Repos', it.restSets]] as const).map(([l, x]) => x && <span key={l} className="badge">{l} : {x}</span>)}{it.timer && <span className="badge">Chrono {describeTimer(it.timer)}</span>}</div>
          {done && <Done fb={done} seconds={setPlan(w.items.find(x => x.id === it.id)!)?.unit === 'seconds'} />}
          {it.id && done && <Comment key={it.coachComment} url={`${base}/items/${it.id}/comment`} value={it.coachComment} onSaved={t => draft && setItem(i, { ...it, coachComment: t })} />}
          <div className="row"><button className="btn" onClick={() => setEditing(i)}><Pencil />Modifier</button>
            {!done && <button className="btn danger" onClick={() => set({ items: v.items.filter((_, k) => k !== i) })}><Trash2 />Retirer</button>}
            {it.videoUrl && <a className="btn" href={it.videoUrl} target="_blank" rel="noreferrer"><Video />Vidéo</a>}<FicheButton name={it.name} sheet={w.items.find(x => x.id === it.id)?.sheet} url={it.sheetUrl} /></div>
        </section>
      })}
      <div className="row"><button className="btn grow" onClick={() => setPicking(true)}><Plus />Depuis la banque</button>
        <button className="btn grow" onClick={() => { set({ items: [...v.items, { ...blankItem, name: 'Exercice libre' }] }); setEditing(v.items.length) }}><Plus />Exercice libre</button></div>

      <section className="card"><h2>Échanges sur la séance</h2><Messages athleteId={athleteId} me={me} workoutId={id} /></section>
      {draft && <div className="composer"><button className="btn" disabled={busy} onClick={() => setDraft(null)}>Annuler</button><button className="btn primary grow" disabled={busy} onClick={save}>Enregistrer la séance</button></div>}

      {editing !== null && v.items[editing] && <ItemSheet value={v.items[editing]!} onClose={() => setEditing(null)} onSave={x => { setItem(editing, x); setEditing(null) }} />}
      {picking && <Picker onClose={() => setPicking(false)} onAdd={list => { set({ items: [...v.items, ...list.map(fromExercise)] }); setPicking(false) }} />}
      {removing && <Confirm title="Supprimer la séance ?" text="Elle disparaîtra du programme de l’athlète." action="Supprimer" busy={busy} onClose={() => setRemoving(false)}
        onConfirm={async () => { if (await run(() => api('DELETE', base), 'Séance supprimée')) { setDraft(null); goBack(back) } else setRemoving(false) }} />}
    </div>
  )
}

const value = (s: SetSide, seconds: boolean) => [s.reps != null && `${s.reps.toLocaleString('fr-FR')} ${seconds ? 's' : 'rép.'}`, s.load != null && `${s.load.toLocaleString('fr-FR')} kg`].filter(Boolean).join(', ') || '–'

function Done({ fb, seconds }: { fb: ItemFeedback; seconds: boolean }) {
  const log = fb.setLog ?? []
  const split = log.some(s => s.right)
  const rated = log.some(s => s.done && s.rpe != null)
  const parts = [...(log.length ? [['Séries', `${log.filter(s => s.done).length} sur ${log.length}`]] : [['Charge', fb.load], ['Séries', fb.sets], ['Reps ou durée', fb.reps], ['Essais', fb.attempts]]), ['RPE', fb.rpe == null ? '' : String(fb.rpe)]].filter(([, x]) => x)
  return <div className="notice"><div className="stack" style={{ gap: 6 }}><b>{fb.done ? 'Fait' : 'Non coché'}</b>{parts.length > 0 && <div className="row">{parts.map(([l, x]) => <span key={l} className="badge">{l} : {x}</span>)}</div>}
    {log.length > 0 && <table className="table num"><thead><tr><th>Série</th>{split ? <><th>Gauche</th><th>Droite</th></> : <th>Réalisé</th>}{rated && <th>RPE</th>}</tr></thead>
      <tbody>{log.map((s, i) => <tr key={i}><td>{i + 1}</td>{s.done ? <><td>{value(s, seconds)}</td>{split && <td>{s.right ? value(s.right, seconds) : '–'}</td>}{rated && <td>{s.rpe ?? '–'}</td>}</> : <td colSpan={(split ? 2 : 1) + (rated ? 1 : 0)} className="muted">Pas faite</td>}</tr>)}</tbody></table>}
    {fb.notes && <p className="pre">{fb.notes}</p>}</div></div>
}

function Comment({ url, value, onSaved }: { url: string; value: string; onSaved: (t: string) => void }) {
  const [text, setText] = useState(value)
  const { busy, run } = useAction()
  return <><Field label="Mon commentaire"><textarea className="input" value={text} onChange={e => setText(e.target.value)} /></Field>
    {text !== value && <button className="btn" disabled={busy} onClick={async () => { if (await run(() => api('PUT', url, { text }), 'Commentaire envoyé')) onSaved(text) }}>Envoyer le commentaire</button>}</>
}

function Picker({ onClose, onAdd }: { onClose: () => void; onAdd: (l: Exercise[]) => void }) {
  const [list, setList] = useState<Exercise[]>([])
  return <Sheet title="Banque d’exercices" onClose={onClose} footer={<button className="btn primary" disabled={!list.length} onClick={() => onAdd(list)}>{list.length ? `Ajouter ${list.length} exercice${list.length > 1 ? 's' : ''}` : 'Sélectionne des exercices'}</button>}>
    <ExerciseList picked={new Set(list.map(e => e.id))} onPick={e => setList(l => (l.some(x => x.id === e.id) ? l.filter(x => x.id !== e.id) : [...l, e]))} /></Sheet>
}

function ItemSheet({ value, onClose, onSave }: { value: WorkoutItemInput; onClose: () => void; onSave: (v: WorkoutItemInput) => void }) {
  const [it, setIt] = useState(value)
  const set = (patch: Partial<WorkoutItemInput>) => setIt({ ...it, ...patch })
  return <Sheet title={value.name} onClose={onClose} footer={<button className="btn primary" disabled={!it.name.trim()} onClick={() => onSave(it)}>Valider</button>}>
    <Text label="Nom" value={it.name} onChange={name => set({ name })} />
    <Choice label="Partie de séance" options={SECTIONS} value={it.section} onChange={section => set({ section })} />
    <Area label="Modalités de travail" value={it.modalities} onChange={modalities => set({ modalities })} />
    <div className="fields" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
      <Text label="Séries" value={it.sets} onChange={sets => set({ sets })} /><Text label="Reps, durée ou blocs" value={it.reps} onChange={reps => set({ reps })} />
      <Text label="Charge, cotation" value={it.load} onChange={load => set({ load })} /><Text label="RER / RPE visé" value={it.effort} onChange={effort => set({ effort })} />
      <Text label="Repos entre séries" value={it.restSets} onChange={restSets => set({ restSets })} placeholder="3 min" /><Text label="Repos avant la suite" value={it.restNext} onChange={restNext => set({ restNext })} placeholder="5 min" /></div>
    <TimerEditor value={it.timer} onChange={timer => set({ timer })} guess={() => guessTimer(it.modalities, it.sets, it.restSets)} />
    <Area label="Consignes" value={it.instructions} onChange={instructions => set({ instructions })} />
    <Area label="Description" value={it.description} onChange={description => set({ description })} />
    <Text label="Lien vidéo" type="url" value={it.videoUrl} onChange={videoUrl => set({ videoUrl })} />
  </Sheet>
}
