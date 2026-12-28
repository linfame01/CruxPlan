import { Timer, Wand2 } from 'lucide-react'
import { formatSeconds, type TimerConfig } from '@cruxplan/shared'
import { Num, toast } from '@cruxplan/ui'

export const describeTimer = (t: TimerConfig) =>
  `${t.sets} × ${t.reps > 1 ? `${t.reps} × ` : ''}${t.work ? formatSeconds(t.work) : 'effort libre'}${t.rest && t.reps > 1 ? `, repos ${formatSeconds(t.rest)}` : ''}, récup. ${t.restSets ? formatSeconds(t.restSets) : 'libre'}`

export function TimerEditor({ value, onChange, guess }: { value: TimerConfig | null; onChange: (t: TimerConfig | null) => void; guess: () => TimerConfig | null }) {
  const auto = () => { const t = guess(); if (t) onChange(t); else toast('Modalités non reconnues : règle le chrono à la main') }
  const set = (patch: Partial<TimerConfig>) => onChange({ ...value!, ...patch })
  const int = (v: number | null, min: number) => Math.max(min, Math.round(v ?? min))
  return (
    <section className="card">
      <div className="row between"><h3 className="row"><Timer size={18} />Chrono</h3><button type="button" className="btn" onClick={auto}><Wand2 />Remplir depuis les modalités</button></div>
      {value ? <>
        <div className="fields" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))' }}>
          <Num label="Séries" value={value.sets} onChange={v => set({ sets: int(v, 1) })} />
          <Num label="Efforts par série" value={value.reps} onChange={v => set({ reps: int(v, 1) })} />
          <Num label="Effort (s)" hint="0 = fin validée à la main" value={value.work} onChange={v => set({ work: int(v, 0) })} />
          <Num label="Repos court (s)" hint="entre deux efforts" value={value.rest} onChange={v => set({ rest: int(v, 0) })} />
          <Num label="Récupération (s)" hint="entre séries, 0 = libre" value={value.restSets} onChange={v => set({ restSets: int(v, 0) })} />
        </div>
        <p className="small muted">{describeTimer(value)}</p>
        <button type="button" className="btn" onClick={() => onChange(null)}>Enlever le chrono</button></>
        : <button type="button" className="btn" onClick={() => onChange({ work: 10, rest: 0, reps: 1, sets: 3, restSets: 180 })}>Régler un chrono</button>}
    </section>
  )
}
