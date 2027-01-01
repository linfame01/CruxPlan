import { useMemo, useState } from 'react'
import { ExternalLink, FileText } from 'lucide-react'
import { parseFiche } from '@cruxplan/shared'
import { Sheet } from './components.tsx'

export function Fiche({ text }: { text: string }) {
  const blocks = useMemo(() => parseFiche(text), [text])
  return <div className="fiche">{blocks.map((b, i) => {
    if (b.kind === 'title') return <h3 key={i}>{b.text}</h3>
    if (b.kind === 'field') return <p key={i}><b>{b.label}</b> {b.text}</p>
    if (b.kind === 'list') return <ul key={i}>{b.items.map((x, n) => <li key={n}>{x}</li>)}</ul>
    if (b.kind === 'table') return <div key={i} className="scroll"><table className="table"><thead><tr>{b.rows[0]!.map((c, n) => <th key={n}>{c}</th>)}</tr></thead>
      <tbody>{b.rows.slice(1).map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{c}</td>)}</tr>)}</tbody></table></div>
    return <p key={i}>{b.text}</p>
  })}</div>
}

/** La fiche s'ouvre dans l'appli ; à défaut, le lien vers le document d'origine reste proposé. */
export function FicheButton({ name, sheet, url }: { name: string; sheet: string | undefined; url: string }) {
  const [open, setOpen] = useState(false)
  if (!sheet) return url ? <a className="btn" href={url} target="_blank" rel="noreferrer"><ExternalLink />Fiche</a> : null
  return <><button className="btn" onClick={() => setOpen(true)}><FileText />Fiche</button>
    {open && <Sheet title={name} onClose={() => setOpen(false)}><Fiche text={sheet} /></Sheet>}</>
}
