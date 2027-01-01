import { useMemo, useState } from 'react'
import { addDays, formatDate, mondayOf, STATUSES, todayIso, weeklyLoad, type Workout } from '@cruxplan/shared'
import { CATEGORY_LABEL, categoryColor, Choice, Loading } from './components.tsx'
import { Columns, Lines } from './charts.tsx'
import { ExerciseList } from './exercises.tsx'
import { useQuery } from './hooks.ts'
import { LoadChart } from './load.tsx'

const PERIODS = [{ value: '4', label: '4 semaines' }, { value: '8', label: '8 semaines' }, { value: '16', label: '16 semaines' }, { value: '52', label: '1 an' }]

/** Suivi de charge : même écran pour le coach et pour l'athlète. */
export function Analysis({ athleteId }: { athleteId: number }) {
  const [period, setPeriod] = useState('8')
  const to = addDays(mondayOf(todayIso()), 6)
  const from = addDays(mondayOf(todayIso()), -7 * (Number(period) - 1))
  const { data, error } = useQuery<Workout[]>(`/athletes/${athleteId}/workouts?from=${from}&to=${to}`)
  const weeks = useMemo(() => weeklyLoad(data ?? [], from, to), [data, from, to])
  if (!data) return <Loading error={error} />

  const labels = weeks.map(w => formatDate(w.monday, { day: '2-digit', month: '2-digit' }))
  const cats = Object.keys(CATEGORY_LABEL).filter(c => weeks.some(w => w.doneSets[c]))
  const total = weeks.reduce((t, w) => ({ planned: t.planned + w.planned, done: t.done + w.done + w.partial, minutes: t.minutes + w.minutes }), { planned: 0, done: 0, minutes: 0 })
  const comments = [...data].reverse().filter(w => w.feedback).slice(0, 12)

  return (
    <div className="stack">
      <Choice label="Période" options={PERIODS} value={period} onChange={v => v && setPeriod(v)} />
      <div className="stats">
        <div className="card stat"><span className="small muted">Séances faites</span><b className="num">{total.done} / {total.planned}</b></div>
        <div className="card stat"><span className="small muted">Temps d’entraînement</span><b className="num">{Math.floor(total.minutes / 60)} h {String(total.minutes % 60).padStart(2, '0')}</b></div>
      </div>
      <LoadChart athleteId={athleteId} from={from} />
      <div className="grid2">
        <Columns title="Prévu et réalisé" note="Nombre de séances par semaine" labels={labels} series={[
          { key: 'p', label: 'Prévues', color: 'var(--series-1)', values: weeks.map(w => w.planned) },
          { key: 'd', label: 'Faites', color: 'var(--series-2)', values: weeks.map(w => w.done + w.partial) }]} />
        <Columns stacked title="Volume par type de travail" note="Séries réalisées par semaine" labels={labels}
          series={cats.map(c => ({ key: c, label: CATEGORY_LABEL[c]!, color: categoryColor(c), values: weeks.map(w => w.doneSets[c] ?? 0) }))} />
        <Lines title="Intensité ressentie" note="RPE moyen des séances, de 0 à 10" max={10} labels={labels}
          series={[{ key: 'r', label: 'RPE moyen', color: 'var(--series-1)', values: weeks.map(w => w.rpe) }]} />
        <Columns title="Temps sous effort" note="Minutes d’effort chronométré (suspensions, maintiens) des exercices faits" labels={labels}
          series={[{ key: 'e', label: 'Minutes', color: 'var(--series-1)', values: weeks.map(w => Math.round(w.effortSeconds / 6) / 10) }]} />
      </div>

      <ExerciseList workouts={data} from={from} to={to} />

      {comments.length > 0 && <><h2>Derniers retours</h2><div className="rows">{comments.map(w => <a key={w.id} className="line" href={`#/seance/${athleteId}/${w.id}`}>
        <div className="grow"><div className="title">{w.title}</div><div className="small muted">{formatDate(w.date)}, {STATUSES[w.feedback!.status].toLowerCase()}{w.feedback!.minutes ? `, ${w.feedback!.minutes} min` : ''}</div>
          {w.feedback!.comment && <p className="small pre">{w.feedback!.comment}</p>}</div>
        {w.feedback!.rpe != null && <span className="badge num">RPE {w.feedback!.rpe}</span>}</a>)}</div></>}
    </div>
  )
}
