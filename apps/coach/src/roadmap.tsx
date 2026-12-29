import { useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { formatDate, type Athlete, type RoadmapPreview, type RoadmapResult } from '@cruxplan/shared'
import { api, Check, go, Sheet, toast, useAction } from '@cruxplan/ui'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`

/** Reprise de l'ancienne feuille de route Excel : aperçu, corrections de dates, puis import. */
export function RoadmapImport({ athlete }: { athlete: Athlete }) {
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<RoadmapPreview | null>(null)
  const { busy, run } = useAction()
  const read = (picked: File) => run(async () => {
    // Gardé en mémoire : sur Android, un fichier du cloud peut ne plus être lisible au moment de valider.
    const f = new File([await picked.arrayBuffer()], picked.name, { type: picked.type })
    const form = new FormData()
    form.append('file', f)
    setPreview(await api<RoadmapPreview>('POST', `/athletes/${athlete.id}/roadmap/preview`, form))
    setFile(f)
  })
  return <section className="card">
    <div><h2>Ancienne feuille de route</h2><p className="small muted">Reprends les séances, les retours, la fiche et les tests d’un classeur Excel. Tu vérifies tout avant l’enregistrement.</p></div>
    <input ref={input} type="file" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = '' }} />
    <div className="row"><button className="btn" disabled={busy} onClick={() => input.current?.click()}><FileUp />{busy ? 'Lecture en cours' : 'Choisir le fichier'}</button></div>
    {preview && file && <PreviewSheet athlete={athlete} file={file} preview={preview} onClose={() => setPreview(null)} />}
  </section>
}

function PreviewSheet({ athlete, file, preview: p, onClose }: { athlete: Athlete; file: File; preview: RoadmapPreview; onClose: () => void }) {
  const [dates, setDates] = useState<Record<string, string>>({})
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const { busy, run } = useAction()
  const toggle = (key: string, keep: boolean) => setSkip(s => { const n = new Set(s); if (keep) n.delete(key); else n.add(key); return n })
  const setDate = (key: string, date: string) => setDates(d => ({ ...d, [key]: date }))

  const sessions = p.weeks.filter(w => !w.exists).flatMap(w => w.sessions)
  const kept = sessions.filter(s => !skip.has(s.key)).length
  const tests = p.tests.filter(t => !t.exists)
  const parts = [
    kept && plural(kept, 'séance'), tests.some(t => !skip.has(t.key)) && plural(tests.filter(t => !skip.has(t.key)).length, 'test'),
    p.profileFields && plural(p.profileFields, 'champ de la fiche', 'champs de la fiche'), p.events && plural(p.events, 'événement'),
    p.plannedOnly && plural(p.plannedOnly, 'semaine planifiée sans séance', 'semaines planifiées sans séance'),
  ].filter(Boolean)
  const missing = [...sessions, ...tests].some(x => !skip.has(x.key) && dates[x.key] === '')

  const save = () => run(async () => {
    const form = new FormData()
    // Les choix passent avant le fichier : le serveur lit les champs dans l'ordre.
    form.append('choices', JSON.stringify({ dates, skip: [...skip] }))
    form.append('file', file)
    const r = await api<RoadmapResult>('POST', `/athletes/${athlete.id}/roadmap/import`, form)
    toast(`Import terminé : ${plural(r.workouts, 'séance')}, ${plural(r.tests, 'test')}`)
    onClose()
    if (r.workouts) go(`/athletes/${athlete.id}/planning`)
  })

  return <Sheet title={`Feuille de ${p.athleteName || athlete.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Annuler</button>
    <button className="btn primary" disabled={busy || missing || !parts.length} onClick={save}>{busy ? 'Import en cours' : 'Importer'}</button></>}>
    {!p.sameName && <p className="card" role="alert"><strong>Vérifie l’athlète.</strong> Cette feuille est au nom de {p.athleteName}, et tu l’importes dans la fiche de {athlete.name}.</p>}
    <p>{parts.length ? `À reprendre : ${parts.join(', ')}.` : 'Rien de nouveau à reprendre dans cette feuille.'}</p>
    <p className="small muted">Ce qui est déjà dans l’appli n’est pas modifié et l’athlète ne reçoit pas de notification. Une séance avec des retours mais sans bilan est marquée « Réalisée ». Une séance déjà remplie par l’athlète ne pourra plus être supprimée.</p>
    {p.warnings.length > 0 && <div><h3>À vérifier</h3><ul className="small">{p.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
    {p.weeks.map(w => <section key={w.label} className="stack">
      <div className="row between"><h3>{w.label}, semaine du {formatDate(w.monday, { day: 'numeric', month: 'long', year: 'numeric' })}</h3>
        {w.exists ? <span className="badge">Déjà dans l’appli</span> : !w.published && <span className="badge">Masquée à l’athlète</span>}</div>
      {!w.exists && w.sessions.map(s => <Entry key={s.key} label={s.title} detail={`${s.slot}, ${plural(s.exercises.length, 'exercice')}${s.withFeedback ? ', avec retours' : ''}`}
        dated={s.dated} keep={!skip.has(s.key)} onKeep={v => toggle(s.key, v)} date={dates[s.key] ?? s.date} onDate={v => setDate(s.key, v)} />)}
    </section>)}
    {p.tests.length > 0 && <section className="stack"><h3>Tests</h3>
      {p.tests.map(t => t.exists ? <p key={t.key} className="small muted">{t.key} : déjà dans l’appli</p> : <Entry key={t.key} label={t.key} detail={plural(t.results, 'résultat')}
        dated={t.dated} keep={!skip.has(t.key)} onKeep={v => toggle(t.key, v)} date={dates[t.key] ?? t.date} onDate={v => setDate(t.key, v)} />)}</section>}
  </Sheet>
}

function Entry({ label, detail, dated, keep, onKeep, date, onDate }: { label: string; detail: string; dated: boolean; keep: boolean; onKeep: (v: boolean) => void; date: string; onDate: (v: string) => void }) {
  return <div className="import-entry">
    <Check label={<><strong>{label}</strong>{date && `, ${formatDate(date, { weekday: 'long' })}`}<br /><span className="small muted">{detail}</span></>} checked={keep} onChange={onKeep} />
    {keep && <input className="input" type="date" aria-label={`Date : ${label}`} value={date} onChange={e => onDate(e.target.value)} />}
    {keep && !dated && <small className="badge warn">Date proposée, à vérifier</small>}
  </div>
}
