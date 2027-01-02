import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { ApiError } from './api.ts'
import { refresh } from './hooks.ts'

export function Sheet({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return (
    <dialog ref={ref} aria-label={title} onCancel={e => { if (e.target === ref.current) { e.preventDefault(); onClose() } }}>
      <div className="sheet">
        <header><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Fermer"><X /></button></header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </dialog>
  )
}

type FieldProps = { label: string; hint?: string; wide?: boolean; children: ReactNode }
export function Field({ label, hint, wide, children }: FieldProps) {
  return <label className={`field ${wide ? 'wide' : ''}`}><span>{label}</span>{children}{hint && <small className="muted">{hint}</small>}</label>
}

type TextProps = { label: string; value: string; onChange: (v: string) => void; hint?: string; wide?: boolean; type?: string; placeholder?: string; list?: readonly string[]; autoComplete?: string; inputMode?: 'text' | 'numeric' | 'decimal' }
export function Text({ label, value, onChange, hint, wide, list, type = 'text', ...rest }: TextProps) {
  const id = useId()
  return (
    <Field label={label} hint={hint} wide={wide}>
      <input className="input" type={type} value={value} list={list && id} onChange={e => onChange(e.target.value)} {...rest} />
      {list && <datalist id={id}>{list.map(o => <option key={o} value={o} />)}</datalist>}
    </Field>
  )
}
export function Area({ label, value, onChange, hint, placeholder }: Pick<TextProps, 'label' | 'value' | 'onChange' | 'hint' | 'placeholder'>) {
  return <Field label={label} hint={hint} wide><textarea className="input" value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} /></Field>
}
export function Select({ label, value, onChange, options, empty, wide }: { label: string; value: string; onChange: (v: string) => void; options: readonly (string | { value: string; label: string })[]; empty?: string; wide?: boolean }) {
  return (
    <Field label={label} wide={wide}>
      <select className="input" value={value} onChange={e => onChange(e.target.value)}>
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map(o => typeof o === 'string' ? <option key={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </Field>
  )
}
/** Champ nombre facultatif : vide = null. */
export function Num({ label, value, onChange, hint, step }: { label: string; value: number | null; onChange: (v: number | null) => void; hint?: string; step?: number }) {
  return <Field label={label} hint={hint}><input className="input num" type="number" min={0} step={step ?? 1} inputMode="decimal" value={value ?? ''} onChange={e => onChange(e.target.value === '' ? null : Number(e.target.value))} /></Field>
}
export function Check({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="check"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /><span>{label}</span></label>
}

/** Choix unique ; un second appui efface la réponse. */
export function Choice({ label, options, value, onChange }: { label: string; options: readonly (string | { value: string; label: string })[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="field" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="chips">{options.map(o => {
        const { value: v, label: l } = typeof o === 'string' ? { value: o, label: o } : o
        return <button key={v} type="button" className="chip" aria-pressed={value === v} onClick={() => onChange(value === v ? '' : v)}>{l}</button>
      })}</div>
    </div>
  )
}
export function Scale({ label, value, onChange, low, high }: { label: string; value: number | null; onChange: (v: number | null) => void; low?: string; high?: string }) {
  return (
    <div className="field" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      <div className="scale">{Array.from({ length: 11 }, (_, i) =>
        <button key={i} type="button" role="radio" aria-checked={value === i} onClick={() => onChange(value === i ? null : i)}>{i}</button>)}</div>
      {low && <small className="muted row between"><span>{low}</span><span>{high}</span></small>}
    </div>
  )
}

/** Jauge de 0 à 10 avec un curseur. Sans réponse, le curseur attend au milieu, estompé, et rien n'est enregistré. */
export function Gauge({ label, value, onChange, low, high }: { label: string; value: number | null; onChange: (v: number | null) => void; /** Sans repères, la jauge tient sur deux lignes. */ low?: string; high?: string }) {
  const shown = value ?? 5
  // Toujours à sa place : la jauge ne doit pas bouger sous le doigt.
  const clear = <button type="button" style={{ visibility: value == null ? 'hidden' : 'visible' }} onClick={() => onChange(null)} aria-label={`Effacer la réponse : ${label}`}>Effacer</button>
  return (
    <div className="field">
      <div className="row between gauge-head"><span>{label}</span>{!low && value != null && clear}{value == null ? <small className="muted">Fais glisser le curseur</small> : <b className="num gauge-value">{value}/10</b>}</div>
      <input className={`gauge ${value == null ? 'unset' : ''}`} type="range" min={0} max={10} step={1} value={shown} aria-label={label} aria-valuetext={value == null ? 'Pas de réponse' : `${value} sur 10`}
        style={{ '--gauge': shown / 10 } as CSSProperties} onChange={e => onChange(Number(e.target.value))}
        // Un appui pile sur le milieu ne change pas la valeur du champ : il compte quand même comme réponse.
        onPointerUp={e => { if (value == null) onChange(Number(e.currentTarget.value)) }} />
      {low && <small className="muted gauge-ends"><span>{low}</span>{clear}<span>{high}</span></small>}
    </div>
  )
}

// --- Messages brefs ---
let show: (t: string) => void = () => {}
export const toast = (t: string) => show(t)
export function Toaster() {
  const [msg, setMsg] = useState({ text: '' })
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { show = text => setMsg({ text }) }, [])
  useEffect(() => {
    const el = ref.current
    if (!msg.text || !el) return
    // « popover » passe au-dessus des fenêtres modales.
    el.showPopover()
    const t = setTimeout(() => setMsg({ text: '' }), 4500)
    return () => { clearTimeout(t); el.hidePopover() }
  }, [msg])
  return <div ref={ref} popover="manual" className="toast" role="status">{msg.text}</div>
}

/** Lance une action, bloque le double appui, affiche l'erreur et recharge les écrans. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    if (busy) return false
    setBusy(true)
    try {
      await fn()
      refresh()
      if (done) toast(done)
      return true
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(e)
      toast(e instanceof ApiError ? e.message : 'Une erreur est survenue')
      return false
    } finally { setBusy(false) }
  }
  return { busy, run }
}

export function Loading({ error }: { error?: ApiError }) {
  if (!error) return <div className="empty" role="status">Chargement…</div>
  return <div className="empty"><p>{error.message}</p><button className="btn" onClick={refresh}>Réessayer</button></div>
}
export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>

export function Confirm({ title, text, action, onConfirm, onClose, busy }: { title: string; text: string; action: string; onConfirm: () => void; onClose: () => void; busy?: boolean }) {
  return <Sheet title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn primary" disabled={busy} onClick={onConfirm}>{action}</button></>}><p>{text}</p></Sheet>
}

export { euros } from '@cruxplan/shared'
export const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const CATEGORY_SLOT: Record<string, number> = { DOIGT: 1, BRAS: 2, 'FORCE ET PUISSANCE': 3, ENDURANCE: 4, TECHNIQUE: 5, RENFO: 6, ABDOS: 7, SOUPLESSE: 8 }
export const categoryColor = (c: string) => (CATEGORY_SLOT[c] ? `var(--series-${CATEGORY_SLOT[c]})` : 'var(--muted)')
export const CATEGORY_LABEL: Record<string, string> = { DOIGT: 'Doigts', BRAS: 'Bras', 'FORCE ET PUISSANCE': 'Force et puissance', ENDURANCE: 'Endurance', TECHNIQUE: 'Technique', RENFO: 'Renforcement', ABDOS: 'Abdos', SOUPLESSE: 'Souplesse', AUTRE: 'Autre' }
export const Swatch = ({ category }: { category: string }) => <i className="swatch" style={{ background: categoryColor(category) }} title={CATEGORY_LABEL[category] ?? category} />
