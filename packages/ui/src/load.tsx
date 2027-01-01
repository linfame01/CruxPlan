import { addDays, formatDate, mondayOf, todayIso, trainingLoad, type Week, type Workout } from '@cruxplan/shared'
import { Columns } from './charts.tsx'
import { Loading } from './components.tsx'
import { useQuery } from './hooks.ts'

/** Semaines à venir affichées, quand des séances y sont programmées. */
const AHEAD = 8
const day = (d: string) => formatDate(d, { day: '2-digit', month: '2-digit' })
const number = (n: number) => n.toLocaleString('fr-FR')

/** « Charge de la semaine » : le graphique de l'onglet CHARGE du classeur. */
export function LoadChart({ athleteId, from }: { athleteId: number; from: string }) {
  const current = mondayOf(todayIso())
  // Trois semaines de plus avant la période : la moyenne porte sur quatre semaines.
  const start = addDays(from, -21)
  const end = addDays(current, 7 * AHEAD + 6)
  const range = `from=${start}&to=${end}`
  const { data: workouts, error } = useQuery<Workout[]>(`/athletes/${athleteId}/workouts?${range}`)
  const { data: weeks, error: weeksError } = useQuery<Week[]>(`/athletes/${athleteId}/weeks?${range}`)
  if (!workouts || !weeks) return <Loading error={error ?? weeksError} />

  const all = trainingLoad(workouts, weeks, start, end).filter(w => w.monday >= from)
  const shown = all.slice(0, Math.max(all.findLastIndex(w => w.sessions > 0), all.findIndex(w => w.monday === current)) + 1)
  const marks = shown.filter(w => w.mark && w.monday >= current)
  const percent = (n: number) => `${n > 0 ? '+' : ''}${Math.round(n * 100)} %`
  const reviews = (w: (typeof shown)[number]) => (w.sessions ? `${w.reviewed} sur ${w.sessions}${!w.complete && w.done != null ? `, déjà ${number(w.done)}` : ''}` : '')
  return <Columns title="Charge de la semaine" note="Durée (min) × RPE global, additionné sur toutes les séances" height={230}
    labels={shown.map(w => day(w.monday))} sublabels={shown.map(w => (w.deload ? 'déch.' : ''))}
    empty="La charge prévue apparaît quand les séances ont une durée et un RPE prévus. La charge réalisée apparaît quand tous les bilans de la semaine sont reçus."
    series={[
      { key: 'p', label: 'Charge prévue', color: 'var(--planned)', values: shown.map(w => w.planned) },
      { key: 'd', label: 'Charge réalisée', color: 'var(--series-1)', values: shown.map(w => (w.complete ? w.done : null)) }]}
    extra={[
      { label: 'Bilans reçus', tip: true, values: shown.map(reviews) },
      { label: 'Moyenne 4 semaines', values: shown.map(w => (w.average == null ? '' : number(w.average))) },
      { label: 'Écart semaine précédente', values: shown.map(w => (w.change == null ? '' : percent(w.change))) },
      { label: 'Repère', tip: true, values: shown.map(w => w.mark) }]}
    footer={marks.length > 0 && <div className="row">{marks.map(w => <span key={w.monday} className={`badge ${w.mark === 'Décharge atteinte' ? 'good' : 'warn'}`}>{day(w.monday)} : {w.mark.toLowerCase()} ({percent(w.change!)})</span>)}</div>} />
}
