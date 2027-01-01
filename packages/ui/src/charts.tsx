import { useEffect, useRef, useState, type ReactNode } from 'react'

export interface Series { key: string; label: string; color: string; values: (number | null)[] }
interface ChartProps { title: string; note?: string; labels: string[]; series: Series[]; format?: (n: number) => string; height?: number; legend?: boolean
  /** Deuxième ligne sous l'axe, par exemple « déch. ». */
  sublabels?: string[]
  /** Textes ajoutés au tableau, et à l'infobulle si `tip`. */
  extra?: { label: string; values: string[]; tip?: boolean }[]
  empty?: string; footer?: ReactNode }

const PAD = { top: 18, right: 8, bottom: 22, left: 38 }

function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(320)
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setW(Math.max(220, e!.contentRect.width)))
    o.observe(ref.current!)
    return () => o.disconnect()
  }, [])
  return [ref, w] as const
}

/** Arrondit le haut de l'axe à 1, 2, 2,5 ou 5 × 10ⁿ par graduation (4 graduations). */
function niceMax(max: number): number {
  if (max <= 0) return 4
  const raw = max / 4
  const p = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].find(m => m * p >= raw)! * p
  return Math.max(step, max <= 4 ? 1 : step) * 4
}

const plain = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })

function Frame({ title, note, labels, series, format = plain, height = 190, legend = series.length > 1, max, min = 0, sublabels, extra = [], footer, empty: emptyText = 'Pas encore de donnée sur cette période.', children }: ChartProps & { max: number; min?: number; children: (g: Geo) => ReactNode }) {
  const [ref, width] = useWidth()
  const [hover, setHover] = useState<number | null>(null)
  const plotW = width - PAD.left - PAD.right
  const bottom = PAD.bottom + (sublabels?.some(Boolean) ? 13 : 0)
  const plotH = height - PAD.top - bottom
  const band = plotW / Math.max(1, labels.length)
  const geo: Geo = { band, x: i => PAD.left + band * (i + 0.5), y: v => PAD.top + plotH * (1 - (v - min) / (max - min)), hover, base: PAD.top + plotH }
  const every = Math.ceil(labels.length / Math.max(1, Math.floor(plotW / 46)))
  const empty = series.every(s => s.values.every(v => !v))
  return (
    <section className="card">
      <div><h3>{title}</h3>{note && <p className="small muted">{note}</p>}</div>
      {legend && <div className="legend">{series.map(s => <span key={s.key}><i className="swatch" style={{ background: s.color }} />{s.label}</span>)}</div>}
      <div className="chart" ref={ref}>
        {empty ? <div className="empty">{emptyText}</div> : <>
          <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title}. Valeurs dans le tableau ci-dessous.`} onPointerLeave={() => setHover(null)}>
            {[0, 1, 2, 3, 4].map(i => {
              const v = min + ((max - min) / 4) * i
              return <g key={i}><line x1={PAD.left} x2={width - PAD.right} y1={geo.y(v)} y2={geo.y(v)} stroke="var(--line)" /><text x={PAD.left - 6} y={geo.y(v) + 4} textAnchor="end">{plain(v)}</text></g>
            })}
            {labels.map((l, i) => i % every === 0 && <text key={i} x={geo.x(i)} y={height - bottom + 17} textAnchor="middle">{l}</text>)}
            {band >= 14 && sublabels?.map((l, i) => l && <text key={i} x={geo.x(i)} y={height - 5} textAnchor="middle">{l}</text>)}
            {hover !== null && <line x1={geo.x(hover)} x2={geo.x(hover)} y1={PAD.top} y2={geo.base} stroke="var(--muted)" />}
            {children(geo)}
            {labels.map((_, i) => <rect key={i} x={PAD.left + band * i} y={0} width={band} height={height} fill="transparent" onPointerMove={() => setHover(i)} onPointerDown={() => setHover(i)} />)}
          </svg>
          {hover !== null && <div className="tip" style={{ top: 0, ...(geo.x(hover) < width / 2 ? { left: geo.x(hover) + 10 } : { right: width - geo.x(hover) + 10 }) }}>
            <div className="muted">{labels[hover]}</div>
            {series.filter(s => s.values[hover] != null && (series.length <= 3 || s.values[hover])).map(s =>
              <div key={s.key} className="row"><i style={{ width: 12, height: 3, background: s.color }} /><b className="num">{format(s.values[hover]!)}</b><span className="muted">{s.label}</span></div>)}
            {extra.map(e => e.tip && e.values[hover] && <div key={e.label}><span className="muted">{e.label} :</span> {e.values[hover]}</div>)}
          </div>}
        </>}
      </div>
      {footer}
      {!empty && <details><summary className="small">Voir le tableau</summary><div className="scroll"><table className="table num">
        <thead><tr><th></th>{series.map(s => <th key={s.key}>{s.label}</th>)}{extra.map(e => <th key={e.label}>{e.label}</th>)}</tr></thead>
        <tbody>{labels.map((l, i) => <tr key={i}><td>{l}</td>{series.map(s => <td key={s.key}>{s.values[i] == null ? '–' : format(s.values[i]!)}</td>)}{extra.map(e => <td key={e.label}>{e.values[i] || '–'}</td>)}</tr>)}</tbody>
      </table></div></details>}
    </section>
  )
}
interface Geo { band: number; x: (i: number) => number; y: (v: number) => number; hover: number | null; base: number }

const column = (x: number, y: number, w: number, base: number, round: boolean) => {
  const h = base - y
  if (h <= 0) return ''
  const r = round ? Math.min(4, h, w / 2) : 0
  return `M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${base}Z`
}

/** Colonnes côte à côte, ou empilées avec `stacked`. */
export function Columns({ stacked, ...p }: ChartProps & { stacked?: boolean }) {
  const totals = p.labels.map((_, i) => p.series.reduce((t, s) => stacked ? t + (s.values[i] ?? 0) : Math.max(t, s.values[i] ?? 0), 0))
  const max = niceMax(Math.max(...totals, 0))
  return <Frame {...p} legend={stacked && p.series.length > 0 ? true : undefined} max={max}>{g => p.labels.map((_, i) => {
    const n = stacked ? 1 : p.series.length
    const w = Math.max(2, Math.min(24, (g.band * 0.72 - 2 * (n - 1)) / n))
    const x0 = g.x(i) - (w * n + 2 * (n - 1)) / 2
    let acc = 0
    const last = p.series.findLastIndex(s => s.values[i])
    return <g key={i} opacity={g.hover === null || g.hover === i ? 1 : 0.65}>{p.series.map((s, k) => {
      const v = s.values[i] ?? 0
      if (!v) return null
      const from = stacked ? acc : 0
      if (stacked) acc += v
      const base = g.y(from) - (stacked && from > 0 ? 2 : 0)
      return <path key={s.key} fill={s.color} d={column(x0 + (stacked ? 0 : k * (w + 2)), Math.min(base, g.y(from + v)), w, base, !stacked || k === last)} />
    })}</g>
  })}</Frame>
}

/** Courbes. Un point absent interrompt la ligne : aucune valeur n'est inventée. */
export function Lines(p: ChartProps & { max?: number }) {
  const values = p.series.flatMap(s => s.values.map(v => v ?? 0))
  const top = p.max ?? niceMax(Math.max(0, ...values))
  // Délestage : l'axe descend sous zéro, avec zéro au milieu ou tout en haut.
  const low = Math.min(0, ...values)
  const [min, max] = low >= 0 ? [0, top] : Math.max(...values) <= 0 ? [-niceMax(-low), 0] : [-niceMax(Math.max(-low, ...values)), niceMax(Math.max(-low, ...values))]
  const format = p.format ?? plain
  return <Frame {...p} min={min} max={max}>{g => p.series.map(s => {
    const runs: [number, number][][] = [[]]
    s.values.forEach((v, i) => v == null ? runs.push([]) : runs.at(-1)!.push([g.x(i), g.y(v)]))
    const last = s.values.findLastIndex(v => v != null)
    return <g key={s.key}>
      {runs.map((r, i) => r.length > 1 && <polyline key={i} points={r.map(q => q.join()).join(' ')} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
      {s.values.map((v, i) => v != null && <circle key={i} cx={g.x(i)} cy={g.y(v)} r={g.hover === i ? 6 : 4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />)}
      {p.series.length === 1 && last >= 0 && <text x={g.x(last)} y={g.y(s.values[last]!) - 9} textAnchor="middle" style={{ fill: 'var(--ink)', fontWeight: 700 }}>{format(s.values[last]!)}</text>}
    </g>
  })}</Frame>
}
