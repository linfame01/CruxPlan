import { useRef } from 'react'
import { Check as CheckIcon, Minus, Plus } from 'lucide-react'
import { addSet, editSet, MAX_SETS, splitSides, type SetEntry } from '@cruxplan/shared'
import { Check } from '@cruxplan/ui'

export interface SetsProps { log: SetEntry[]; unit: 'reps' | 'seconds'; onChange: (log: SetEntry[]) => void }

/** Nombre avec − et +. La saisie au clavier accepte la virgule. */
function Stepper({ label, value, min, onChange, onStart }: { label: string; value: number | null; min: number; onChange: (v: number | null) => void; onStart: () => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const show = (v: number | null) => (v == null ? '' : String(v).replace('.', ','))
  // Une saisie en cours (« 7, ») n'est pas réécrite tant que le champ est actif.
  if (ref.current && document.activeElement !== ref.current && ref.current.value !== show(value)) ref.current.value = show(value)
  const step = (d: number) => {
    onStart()
    const next = Math.max(min, Math.round(((value ?? 0) + d) * 100) / 100)
    if (ref.current) ref.current.value = show(next)
    onChange(next)
  }
  return <div className="stepper"><button type="button" aria-label={`${label} : moins`} onClick={() => step(-1)}><Minus /></button>
    <input ref={ref} className="num" inputMode="decimal" aria-label={label} placeholder="–" defaultValue={show(value)} onFocus={e => { onStart(); e.target.select() }} onBlur={e => { e.target.value = show(value) }}
      onChange={e => {
        const t = e.target.value.trim().replace(',', '.').replace('−', '-')
        if (t === '') onChange(null)
        else if (/^-?\d{1,4}(\.\d{0,2})?$/.test(t) && Number(t) >= min && Number(t) <= (min ? 999 : 9999)) onChange(Number(t))
      }} />
    <button type="button" aria-label={`${label} : plus`} onClick={() => step(1)}><Plus /></button></div>
}

/** Une série : une ligne, ou deux quand l'athlète note la gauche et la droite. */
export function SetRow({ log, index, unit, onChange }: SetsProps & { index: number }) {
  // Point de départ de la saisie : chaque frappe repart de là, pour que « 4 » puis « 45 » se reporte comme 45.
  const base = useRef(log)
  const s = log[index]!
  const sides = s.right ? (['left', 'right'] as const) : (['left'] as const)
  return <div className="set-values">{sides.map(side => {
    const v = side === 'left' ? s : s.right!
    const name = `série ${index + 1}${s.right ? (side === 'left' ? ', gauche' : ', droite') : ''}`
    const edit = (field: 'reps' | 'load') => ({ value: v[field], onStart: () => { base.current = log }, onChange: (n: number | null) => onChange(editSet(base.current, index, side, field, n)) })
    return <div key={side} className={`set-side ${s.right ? 'split' : ''}`}>{s.right && <b>{side === 'left' ? 'G' : 'D'}</b>}
      <Stepper label={`${unit === 'seconds' ? 'Secondes' : 'Répétitions'}, ${name}`} min={0} {...edit('reps')} /><Stepper label={`Charge en kg, ${name}`} min={-500} {...edit('load')} /></div>
  })}</div>
}

export const SetHead = ({ unit }: { unit: SetsProps['unit'] }) => <div className="set-head small"><span>{unit === 'seconds' ? 'Secondes' : 'Répétitions'}</span><span>Charge (kg)</span></div>

export function SetList({ log, unit, onChange }: SetsProps) {
  const rate = (i: number, rpe: number | null) => onChange(log.map((x, k) => (k === i ? { ...x, rpe } : x)))
  const split = log.some(s => s.right)
  return <section className="card sets"><div className="row between"><h2>Mes séries</h2><span className="small muted num">{log.filter(s => s.done).length} sur {log.length}</span></div>
    <div className="set"><span className="small muted">Série</span><SetHead unit={unit} /></div>
    {log.map((s, i) => <div key={i} className="set"><button type="button" className="tick num" aria-pressed={s.done} aria-label={`Série ${i + 1} faite`} onClick={() => onChange(log.map((x, k) => (k === i ? { ...x, done: !x.done } : x)))}>{s.done ? <CheckIcon /> : i + 1}</button>
      <SetRow log={log} index={i} unit={unit} onChange={onChange} />
      {s.done && <label className="set-rpe"><span className="small">RPE de la série</span><select className="input num" aria-label={`RPE, série ${i + 1}`} value={s.rpe ?? ''} onChange={e => rate(i, e.target.value === '' ? null : Number(e.target.value))}>
        <option value="">À noter</option>{Array.from({ length: 11 }, (_, n) => <option key={n}>{n}</option>)}</select></label>}</div>)}
    <div className="row"><button type="button" className="btn" disabled={log.length >= MAX_SETS} onClick={() => onChange(addSet(log))}><Plus />Ajouter une série</button>
      {log.length > 1 && <button type="button" className="btn" onClick={() => onChange(log.slice(0, -1))}><Minus />Retirer la dernière</button>}</div>
    <Check label="Noter la gauche et la droite" checked={split} onChange={on => onChange(splitSides(log, on))} />
    <p className="small muted">Une valeur changée se reporte sur les séries suivantes. Charge négative : délestage. Le RPE de l’exercice reprend celui de la série la plus dure, tu peux le changer.</p></section>
}
