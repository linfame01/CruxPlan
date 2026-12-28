import { useMemo, useState } from 'react'
import { addDays, exerciseHistory, formatDate, mondayOf, normalizeName, STATUSES, todayIso, weeklyLoad, type Workout } from '@cruxplan/shared'
import { CATEGORY_LABEL, categoryColor, Choice, Empty, Loading, Select } from './components.tsx'
import { Columns, Lines } from './charts.tsx'
import { useQuery } from './hooks.ts'

const PERIODS = [{ value: '4', label: '4 semaines' }, { value: '8', label: '8 semaines' }, { value: '16', label: '16 semaines' }, { value: '52', label: '1 an' }]

/** Suivi de charge : même écran pour le coach et pour l'athlète. */
export function Analysis({ athleteId }: { athleteId: number }) {
  const [period, setPeriod] = useState('8')
  const [exercise, setExercise] = useState('')
  const to = addDays(mondayOf(todayIso()), 6)
  const from = addDays(mondayOf(todayIso()), -7 * (Number(period) - 1))
  const { data, error } = useQuery<Workout[]>(`/athletes/${athleteId}/workouts?from=${from}&to=${to}`)
  const weeks = useMemo(() => weeklyLoad(data ?? [], from, to), [data, from, to])
  const names = useMemo(() => {
    const m = new Map<string, string>()
    for (const w of data ?? []) for (const i of w.items) if (i.feedback) m.set(normalizeName(i.name), i.name)
    return [...m.values()].sort((a, b) => a.localeCompare(b, 'fr'))
  }, [data])
  if (!data) return <Loading error={error} />

  const labels = weeks.map(w => formatDate(w.monday, { day: '2-digit', month: '2-digit' }))
  const cats = Object.keys(CATEGORY_LABEL).filter(c => weeks.some(w => w.doneSets[c]))
  const history = exercise ? exerciseHistory(data, exercise) : []
  const total = weeks.reduce((t, w) => ({ planned: t.planned + w.planned, done: t.done + w.done + w.partial, minutes: t.minutes + w.minutes }), { planned: 0, done: 0, minutes: 0 })
  const comments = [...data].reverse().filter(w => w.feedback).slice(0, 12)

  return (
    <div className="stack">
      <Choice label="Période" options={PERIODS} value={period} onChange={v => v && setPeriod(v)} />
      <div className="stats">
        <div className="card stat"><span className="small muted">Séances faites</span><b className="num">{total.done} / {total.planned}</b></div>
        <div className="card stat"><span className="small muted">Temps d’entraînement</span><b className="num">{Math.floor(total.minutes / 60)} h {String(total.minutes % 60).padStart(2, '0')}</b></div>
      </div>
      <div className="grid2">
        <Columns title="Prévu et réalisé" note="Nombre de séances par semaine" labels={labels} series={[
          { key: 'p', label: 'Prévues', color: 'var(--series-1)', values: weeks.map(w => w.planned) },
          { key: 'd', label: 'Faites', color: 'var(--series-2)', values: weeks.map(w => w.done + w.partial) }]} />
        <Columns title="Charge ressentie" note="Durée × RPE de chaque séance, additionnés sur la semaine" labels={labels}
          series={[{ key: 'l', label: 'Charge', color: 'var(--series-1)', values: weeks.map(w => w.internalLoad) }]} />
        <Columns stacked title="Volume par type de travail" note="Séries réalisées par semaine" labels={labels}
          series={cats.map(c => ({ key: c, label: CATEGORY_LABEL[c]!, color: categoryColor(c), values: weeks.map(w => w.doneSets[c] ?? 0) }))} />
        <Lines title="Intensité ressentie" note="RPE moyen des séances, de 0 à 10" max={10} labels={labels}
          series={[{ key: 'r', label: 'RPE moyen', color: 'var(--series-1)', values: weeks.map(w => w.rpe) }]} />
        <Columns title="Temps sous effort" note="Minutes d’effort chronométré (suspensions, maintiens) des exercices faits" labels={labels}
          series={[{ key: 'e', label: 'Minutes', color: 'var(--series-1)', values: weeks.map(w => Math.round(w.effortSeconds / 6) / 10) }]} />
      </div>

      <h2>Progression par exercice</h2>
      {names.length === 0 ? <Empty>Les exercices apparaissent ici dès le premier retour.</Empty> : <Select label="Exercice" empty="Choisir un exercice" value={exercise} onChange={setExercise} options={names} />}
      {history.length > 0 && <>
        <div className="grid2">
          <Lines title="Charge utilisée" note="Premier nombre saisi dans « charge », en kg" labels={history.map(h => formatDate(h.date, { day: '2-digit', month: '2-digit' }))}
            series={[{ key: 'c', label: 'Charge', color: 'var(--series-1)', values: history.map(h => h.load) }]} />
          <Lines title="Effort ressenti" note="RPE de l’exercice, de 0 à 10" max={10} labels={history.map(h => formatDate(h.date, { day: '2-digit', month: '2-digit' }))}
            series={[{ key: 'r', label: 'RPE', color: 'var(--series-1)', values: history.map(h => h.rpe) }]} />
        </div>
        <div className="card scroll"><table className="table"><thead><tr><th>Date</th><th>Prévu</th><th>Charge</th><th>RPE</th><th>Notes</th></tr></thead>
          <tbody>{[...history].reverse().map((h, i) => <tr key={i}><td>{formatDate(h.date)}</td><td className="pre">{h.planned}</td><td>{h.loadText || '–'}</td><td>{h.rpe ?? '–'}</td><td className="pre">{h.notes}</td></tr>)}</tbody></table></div>
      </>}

      {comments.length > 0 && <><h2>Derniers retours</h2><div className="rows">{comments.map(w => <a key={w.id} className="line" href={`#/seance/${athleteId}/${w.id}`}>
        <div className="grow"><div className="title">{w.title}</div><div className="small muted">{formatDate(w.date)}, {STATUSES[w.feedback!.status].toLowerCase()}{w.feedback!.minutes ? `, ${w.feedback!.minutes} min` : ''}</div>
          {w.feedback!.comment && <p className="small pre">{w.feedback!.comment}</p>}</div>
        {w.feedback!.rpe != null && <span className="badge num">RPE {w.feedback!.rpe}</span>}</a>)}</div></>}
    </div>
  )
}
