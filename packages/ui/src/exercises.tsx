import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { addDays, exerciseTracking, formatDate, mondayOf, normalizeName, todayIso, type ExercisePoint, type ExerciseTracking, type VolumeUnit, type Workout } from '@cruxplan/shared'
import { Columns, Lines } from './charts.tsx'
import { CATEGORY_LABEL, Choice, Empty, Sheet, Swatch, Text } from './components.tsx'

const SHORT = 8
const day = (d: string) => formatDate(d, { day: '2-digit', month: '2-digit' })
const number = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })
const kg = (n: number) => `${number(n)} kg`

const UNIT: Record<VolumeUnit, { note: string; text: (n: number) => string }> = {
  reps: { note: 'Séries × répétitions', text: n => `${number(n)} rép.` },
  seconds: { note: 'Secondes d’effort : séries × durée', text: n => (n < 120 ? `${number(n)} s` : `${Math.floor(n / 60)} min${Math.round(n % 60) ? ` ${Math.round(n % 60)} s` : ''}`) },
  climbs: { note: 'Essais saisis, sinon blocs ou voies réussis', text: n => `${number(n)} ${n > 1 ? 'passages' : 'passage'}` },
  sets: { note: 'Nombre de séries', text: n => `${number(n)} ${n > 1 ? 'séries' : 'série'}` },
}
const volumeText = (v: ExercisePoint['volume']) => (v ? UNIT[v.unit].text(v.value) : '')
const loadText = (p: ExercisePoint) => (p.load != null ? kg(p.load) : p.loadText)

const VIEWS = [{ value: 'grid', label: 'Tableau par semaine' }, { value: 'list', label: 'Liste' }]
const weeksOf = (from: string, to: string) => {
  const out: string[] = []
  for (let m = mondayOf(from); m <= to; m = addDays(m, 7)) out.push(m)
  return out
}

/** Tous les exercices d'un coup, semaine par semaine, comme la « Répartition » du classeur. */
function Grid({ list, weeks, onOpen }: { list: ExerciseTracking[]; weeks: string[]; onOpen: (key: string) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  // Sur un petit écran, les semaines récentes d'abord.
  useEffect(() => { ref.current!.scrollLeft = ref.current!.scrollWidth }, [weeks.length])
  const groups = Object.keys(CATEGORY_LABEL).map(c => list.filter(t => t.category === c))
  groups.push(list.filter(t => !(t.category in CATEGORY_LABEL)))
  return <section className="card">
    <div className="legend"><span>Fois par semaine :</span>{[1, 2, 3, 4].map(n => <span key={n}><i className={`heat h${n}`}>{n === 4 ? '4+' : n}</i></span>)}<span><i className="heat h0">0</i>prévu, pas fait</span></div>
    <div className="scroll" ref={ref}><table className="grid num">
      <thead><tr><th>Exercice</th>{weeks.map(m => <th key={m}>{day(m)}</th>)}<th>Total</th></tr></thead>
      {groups.filter(g => g.length).map(g => <tbody key={g[0]!.category}>
        <tr><th className="group"><Swatch category={g[0]!.category} /> {CATEGORY_LABEL[g[0]!.category] ?? 'Autres'}</th><td colSpan={weeks.length + 1} /></tr>
        {g.map(t => <tr key={t.key}><th><button onClick={() => onOpen(t.key)}>{t.name}</button></th>
          {weeks.map(m => {
            const points = t.points.filter(p => mondayOf(p.date) === m)
            const n = points.filter(p => p.done).length
            return <td key={m}>{points.length > 0 && <i className={`heat h${Math.min(4, n)}`} title={`Semaine du ${day(m)} : ${n} fois sur ${points.length}`}>{n}</i>}</td>
          })}<td><b>{t.done}</b><span className="muted"> / {t.planned}</span></td></tr>)}
      </tbody>)}
    </table></div>
  </section>
}

/** Suivi par exercice : combien de fois, à quelle intensité, pour quel volume. */
export function ExerciseList({ workouts, from, to }: { workouts: Workout[]; from: string; to: string }) {
  const [search, setSearch] = useState('')
  const [all, setAll] = useState(false)
  const [view, setView] = useState('grid')
  const [open, setOpen] = useState<string | null>(null)
  const list = useMemo(() => exerciseTracking(workouts, todayIso()), [workouts])
  const found = list.filter(t => t.key.includes(normalizeName(search)))
  const shown = all || search ? found : found.slice(0, SHORT)
  const current = list.find(t => t.key === open)

  return <>
    <div><h2>Suivi par exercice</h2><p className="small muted">Sur la période choisie, du plus répété au moins répété. Un exercice compte quand il est coché « Fait ».</p></div>
    {list.length === 0 ? <Empty>Les exercices apparaissent ici dès la première séance passée.</Empty> : <>
      <Choice label="Affichage" options={VIEWS} value={view} onChange={v => v && setView(v)} />
      {list.length > SHORT && <Text label="Chercher un exercice" value={search} onChange={setSearch} />}
      {found.length === 0 ? <Empty>Aucun exercice à ce nom sur la période.</Empty> : view === 'grid' ? <Grid list={found} weeks={weeksOf(from, to)} onOpen={setOpen} /> : <div className="rows">{shown.map(t =>
        <button key={t.key} className="line" onClick={() => setOpen(t.key)}>
          <div className="grow"><div className="title"><Swatch category={t.category} /> {t.name}</div>
            {t.last ? <div className="small muted">Dernière fois le {formatDate(t.last.date)} : {[loadText(t.last), t.last.rpe != null && `RPE ${t.last.rpe}`, volumeText(t.last.volume)].filter(Boolean).join(', ') || 'sans détail'}</div>
              : <div className="small muted">Programmé, pas encore fait</div>}</div>
          <span className="badge num">{t.done} fois sur {t.planned}</span><ChevronRight /></button>)}</div>}
      {view === 'list' && shown.length < found.length && <button className="btn" onClick={() => setAll(true)}>Voir les {found.length} exercices</button>}
    </>}
    {current && <Detail t={current} from={from} to={to} onClose={() => setOpen(null)} />}
  </>
}

/** Charge réalisée, en deux courbes dès que la gauche et la droite ont été notées. */
const loadSeries = (points: ExercisePoint[]) => points.some(p => p.sides)
  ? [{ key: 'g', label: 'Gauche', color: 'var(--series-1)', values: points.map(p => (p.sides ? p.sides.left : p.load)) }, { key: 'd', label: 'Droite', color: 'var(--series-2)', values: points.map(p => (p.sides ? p.sides.right : p.load)) }]
  : [{ key: 'd', label: 'Réalisé', color: 'var(--series-1)', values: points.map(p => p.load) }]

/** Gardé d'un exercice à l'autre : qui veut voir sa courbe n'a pas à la rouvrir à chaque fois. */
let curveOpen = false

/** Pendant la séance : ce que l'athlète a fait les fois précédentes sur le même exercice. */
export function ExerciseProgress({ workouts, name, date, workoutId, from, to }: { workouts: Workout[]; name: string; date: string; workoutId: number; from: string; to: string }) {
  const [all, setAll] = useState(false)
  const t = useMemo(() => exerciseTracking(workouts.filter(w => w.id !== workoutId && w.date <= date), date).find(x => x.key === normalizeName(name)), [workouts, name, date, workoutId])
  const last = t?.last
  if (!t || !last) return <section className="card progress"><h2>Ma progression</h2><p className="muted">Pas encore fait ces 4 derniers mois. Ta courbe commencera avec cette séance.</p></section>
  const made = t.points.filter(p => p.done)
  const loaded = made.filter(p => p.load != null)
  const measured = made.filter(p => p.volume?.unit === t.unit)
  const best = loaded.length ? loaded.reduce((a, b) => (b.load! > a.load! ? b : a)) : null
  const labels = (points: ExercisePoint[]) => points.map(p => day(p.date))
  const chart = loaded.length > 1 ? <Lines title="Charge" note="En kg, la plus lourde de chaque séance" height={160} format={kg} labels={labels(loaded)} series={loadSeries(loaded)} />
    : !loaded.length && t.unit && measured.length > 1 ? <Columns title="Volume" note={UNIT[t.unit].note} height={160} format={UNIT[t.unit].text} labels={labels(measured)} series={[{ key: 'd', label: 'Réalisé', color: 'var(--series-1)', values: measured.map(p => p.volume!.value) }]} /> : null
  return <section className="card progress"><div className="row between"><h2>Ma progression</h2><span className="small muted num">{t.done} fois</span></div>
    <div className="facts"><div><dt>Dernière fois, {formatDate(last.date)}</dt><dd>{[loadText(last), volumeText(last.volume), last.rpe != null && `RPE ${number(last.rpe)}`].filter(Boolean).join(', ') || 'Fait, sans détail'}</dd></div>
      {best && <div><dt>Record sur 4 mois, {formatDate(best.date)}</dt><dd>{kg(best.load!)}</dd></div>}</div>
    {last.notes && <p className="small pre">{last.notes}</p>}
    {chart && <details open={curveOpen} onToggle={e => { if (e.target === e.currentTarget) curveOpen = e.currentTarget.open }}><summary>Voir ma courbe</summary>{chart}</details>}
    <button type="button" className="btn" onClick={() => setAll(true)}>Tout l’historique</button>
    {all && <Detail t={t} from={from} to={to} onClose={() => setAll(false)} />}</section>
}

function Detail({ t, from, to, onClose }: { t: ExerciseTracking; from: string; to: string; onClose: () => void }) {
  const made = t.points.filter(p => p.done)
  const labels = made.map(p => day(p.date))
  const weeks = weeksOf(from, to)
  const perWeek = (points: ExercisePoint[]) => weeks.map(m => points.filter(p => mondayOf(p.date) === m).length)
  const inUnit = (v: ExercisePoint['volume']) => (v && v.unit === t.unit ? v.value : null)
  const hasLoad = made.some(p => p.load != null)
  const planned = { key: 'p', label: 'Prévu', color: 'var(--planned)' }
  const used = { key: 'd', label: 'Réalisé', color: 'var(--series-1)' }

  return <Sheet title={t.name} onClose={onClose}>
    <p className="muted"><Swatch category={t.category} /> {CATEGORY_LABEL[t.category] ?? t.category}</p>
    <div className="stats">
      <div className="card stat"><span className="small muted">Fait</span><b className="num">{t.done} fois sur {t.planned}</b></div>
      <div className="card stat"><span className="small muted">Volume total</span><b className="num">{t.unit ? UNIT[t.unit].text(t.total) : '–'}</b></div>
      <div className="card stat"><span className="small muted">RPE moyen</span><b className="num">{t.rpe == null ? '–' : number(t.rpe)}</b></div>
    </div>
    <Columns title="Nombre de fois" note="Par semaine" labels={weeks.map(day)}
      series={[{ ...planned, values: perWeek(t.points) }, { ...used, values: perWeek(made) }]} />
    {made.length > 0 && <>
      {hasLoad && <Lines title="Intensité : charge" note="En kg, à chaque fois. Négatif = délestage" labels={labels} format={kg}
        series={[...(made.some(p => p.plannedLoad != null) ? [{ ...planned, values: made.map(p => p.plannedLoad) }] : []), ...loadSeries(made)]} />}
      <Lines title="Intensité : effort ressenti" note="RPE de l’exercice, de 0 à 10" max={10} labels={labels}
        series={[{ key: 'r', label: 'RPE', color: 'var(--series-1)', values: made.map(p => p.rpe) }]} />
      {t.unit && <Columns title="Volume" note={`${UNIT[t.unit].note}, à chaque fois`} labels={labels} format={UNIT[t.unit].text}
        footer={<p className="small muted">Sans précision de l’athlète, le volume prévu est repris.</p>}
        series={[{ ...planned, values: made.map(p => inUnit(p.plannedVolume)) }, { ...used, values: made.map(p => inUnit(p.volume)) }]} />}
    </>}
    <section className="card"><h3>Historique</h3><div className="scroll"><table className="table">
      <thead><tr><th>Date</th><th>Charge</th><th>RPE</th><th>Volume</th><th style={{ minWidth: 130 }}>Prévu</th><th style={{ minWidth: 130 }}>Notes</th></tr></thead>
      <tbody>{[...t.points].reverse().map((p, i) => <tr key={i}><td>{day(p.date)}</td>
        {p.done ? <><td>{(p.loadText.includes('(') ? p.loadText : loadText(p)) || '–'}</td><td>{p.rpe ?? '–'}</td><td>{volumeText(p.volume) || '–'}</td></> : <td colSpan={3} className="muted">Pas fait</td>}
        <td className="pre">{p.prescribed || '–'}</td><td className="pre">{p.notes}</td></tr>)}</tbody></table></div></section>
  </Sheet>
}
