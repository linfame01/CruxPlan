import { useMemo, useState } from 'react'
import { Archive, Check, FileText, FileUp, Plus, Video } from 'lucide-react'
import { CATEGORIES, guessTimer, normalizeName, type Exercise } from '@cruxplan/shared'
import { api, Area, CATEGORY_LABEL, Empty, Fiche, Field, Head, Loading, Select, Sheet, Swatch, Text, toast, useAction, useQuery } from '@cruxplan/ui'
import { FicheImport } from './fiche-import.tsx'
import { TimerEditor } from './timer-editor.tsx'
import { WorkbookPicker } from './workbook-picker.tsx'

const blank: Omit<Exercise, 'id'> = { category: 'DOIGT', name: '', objective: '', description: '', instructions: '', modalities: '', intensity: '', progression: '', zone: '', material: '', videoUrl: '', sheetUrl: '', timer: null, sheet: '' }
const PAGE = 60

/** Recherche commune à l'écran Exercices et au choix d'exercices dans une séance. */
export function ExerciseList({ onPick, picked }: { onPick: (e: Exercise) => void; picked?: Set<number> }) {
  const { data, error } = useQuery<Exercise[]>('/exercises')
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [zone, setZone] = useState('')
  const [material, setMaterial] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const index = useMemo(() => (data ?? []).map(e => ({ e, text: normalizeName(`${e.name} ${e.objective} ${e.zone} ${e.material} ${e.description}`) })), [data])
  if (!data) return <Loading error={error} />
  const words = normalizeName(q).split(' ').filter(Boolean)
  const inCategory = data.filter(e => !category || e.category === category)
  const uniq = (l: string[]) => [...new Set(l.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'))
  const found = index.filter(({ e, text }) => (!category || e.category === category) && (!zone || e.zone === zone) && (!material || e.material.split(', ').includes(material)) && words.every(w => text.includes(w)))
    // Les exercices dont le nom correspond passent avant ceux trouvés dans la description.
    .map(x => ({ ...x, hit: words.length > 0 && words.every(w => normalizeName(x.e.name).includes(w)) })).sort((a, b) => Number(b.hit) - Number(a.hit))
  const pick = (set: (v: string) => void) => (v: string) => { set(v); setLimit(PAGE) }
  return (
    <div className="stack">
      <div className="fields">
        <Text label="Rechercher" type="search" value={q} onChange={pick(setQ)} placeholder="Nom, muscle, objectif" />
        <Select label="Catégorie" empty="Toutes" options={CATEGORIES.map(c => ({ value: c, label: CATEGORY_LABEL[c]! }))} value={category} onChange={v => { pick(setCategory)(v); setZone('') }} />
        <Select label="Zone" empty="Toutes" options={uniq(inCategory.map(e => e.zone))} value={zone} onChange={pick(setZone)} />
        <Select label="Matériel" empty="Tous" options={uniq(data.flatMap(e => e.material.split(', ')))} value={material} onChange={pick(setMaterial)} />
      </div>
      <p className="small muted num">{found.length} exercice{found.length > 1 ? 's' : ''}</p>
      {found.length > 0 && <div className="rows">{found.slice(0, limit).map(({ e }) => <button key={e.id} className="line" aria-pressed={picked?.has(e.id)} onClick={() => onPick(e)}>
        <Swatch category={e.category} /><div className="grow"><div className="title">{e.name}</div><div className="small muted">{[e.objective, e.material].filter(Boolean).join(', ')}</div></div>
        {e.videoUrl && <Video aria-label="Avec vidéo" size={18} />}{picked?.has(e.id) && <Check style={{ color: 'var(--accent)' }} />}</button>)}</div>}
      {found.length > limit && <button className="btn" onClick={() => setLimit(limit + PAGE)}>Afficher la suite</button>}
    </div>
  )
}

export function Bank() {
  const { data } = useQuery<Exercise[]>('/exercises')
  const [edit, setEdit] = useState<(Omit<Exercise, 'id'> & { id?: number }) | null>(null)
  const [importing, setImporting] = useState(false)
  const [importingFiches, setImportingFiches] = useState(false)
  const [preview, setPreview] = useState(false)
  const { busy, run } = useAction()
  // Un serveur pas encore à jour ne connaît pas les fiches : l'appli garde alors les liens.
  const fiches = !!data?.some(e => e.hasSheet !== undefined)
  const open = (e: Exercise) => {
    setPreview(!!e.hasSheet)
    setEdit(e)
    // Tant que le texte n'est pas arrivé, il n'est ni affiché ni renvoyé : enregistrer ne peut pas l'effacer.
    if (e.hasSheet) void run(async () => { const { sheet } = await api<Exercise>('GET', `/exercises/${e.id}`); setEdit(x => (x?.id === e.id ? { ...x, sheet } : x)) })
    else if (fiches) setEdit({ ...e, sheet: '' })
  }
  const create = () => { setPreview(false); setEdit(blank) }
  const upload = (load: () => Promise<File>) => run(async () => {
    const form = new FormData()
    form.append('file', await load())
    const r = await api('POST', '/exercises/import', form)
    toast(`${r.added} exercices ajoutés, ${r.updated} mis à jour`)
    setImporting(false)
  })
  const save = async () => {
    const { id, ...body } = edit!
    if (await run(() => api(id ? 'PUT' : 'POST', id ? `/exercises/${id}` : '/exercises', body), 'Exercice enregistré')) setEdit(null)
  }
  const set = (patch: Partial<Exercise>) => setEdit(e => e && { ...e, ...patch })
  return (
    <div className="page">
      <Head title="Exercices"><button className="btn" onClick={() => setImporting(true)}><FileUp />Importer</button>{fiches && <button className="btn" onClick={() => setImportingFiches(true)}><FileText />Importer les fiches</button>}<button className="btn primary" onClick={create}><Plus />Créer</button></Head>
      {data?.length === 0 ? <Empty><p>La banque est vide. Importe ton classeur « Banque d’exercices », Excel ou Google Sheets.</p><button className="btn primary" onClick={() => setImporting(true)}><FileUp />Importer la banque</button></Empty> : <ExerciseList onPick={open} />}
      {importingFiches && data && <FicheImport exercises={data} onClose={() => setImportingFiches(false)} />}
      {importing && <Sheet title="Importer la banque" onClose={() => setImporting(false)}><WorkbookPicker busy={busy} onPick={upload} /></Sheet>}
      {edit && <Sheet title={edit.id ? 'Modifier l’exercice' : 'Nouvel exercice'} onClose={() => setEdit(null)} footer={<>
        {edit.id && <button className="btn danger" disabled={busy} onClick={async () => { if (await run(() => api('DELETE', `/exercises/${edit.id}`), 'Exercice retiré de la banque')) setEdit(null) }}><Archive />Retirer</button>}
        <button className="btn primary" disabled={busy || !edit.name.trim()} onClick={save}>Enregistrer</button></>}>
        <Text label="Nom" value={edit.name} onChange={name => set({ name })} />
        <div className="fields"><Select label="Catégorie" options={CATEGORIES.map(c => ({ value: c, label: CATEGORY_LABEL[c]! }))} value={edit.category} onChange={category => set({ category })} />
          <Text label="Zone" value={edit.zone} onChange={zone => set({ zone })} list={[...new Set(data?.map(e => e.zone) ?? [])]} /><Text label="Matériel" value={edit.material} onChange={material => set({ material })} /></div>
        <Area label="Objectif" value={edit.objective} onChange={objective => set({ objective })} />
        <Area label="Description" value={edit.description} onChange={description => set({ description })} />
        <Area label="Consignes" value={edit.instructions} onChange={instructions => set({ instructions })} />
        <Area label="Modalités" value={edit.modalities} onChange={modalities => set({ modalities })} />
        <TimerEditor value={edit.timer} onChange={timer => set({ timer })} guess={() => guessTimer(edit.modalities)} />
        <Area label="Intensité" value={edit.intensity} onChange={intensity => set({ intensity })} />
        <Area label="Progression" value={edit.progression} onChange={progression => set({ progression })} />
        <Text label="Lien vidéo" type="url" value={edit.videoUrl} onChange={videoUrl => set({ videoUrl })} />
        {fiches && edit.sheet !== undefined && <>
          <div className="row between"><h3>Fiche détaillée</h3>{edit.sheet.trim() && <button className="btn" onClick={() => setPreview(!preview)}>{preview ? 'Modifier la fiche' : 'Aperçu'}</button>}</div>
          {preview && edit.sheet.trim() ? <div className="card"><Fiche text={edit.sheet} /></div>
            : <Field label="Texte de la fiche" wide hint="Une ligne en majuscules devient un titre, « REPOS : 3 min » une rubrique, et une ligne qui commence par • ou par un tiret une puce."><textarea className="input" rows={12} value={edit.sheet} onChange={e => set({ sheet: e.target.value })} /></Field>}</>}
        <Text label="Lien fiche détaillée" type="url" value={edit.sheetUrl} onChange={sheetUrl => set({ sheetUrl })} />
      </Sheet>}
    </div>
  )
}
