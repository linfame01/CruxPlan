import { useRef, useState } from 'react'
import { FileUp } from 'lucide-react'
import { matchFiches, readWordFiles, type Exercise } from '@cruxplan/shared'
import { api, Check, Sheet, toast, useAction } from '@cruxplan/ui'

type Found = ReturnType<typeof matchFiches> & { unreadable: string[] }
const plural = (n: number, one: string) => `${n} ${one}${n > 1 ? 's' : ''}`

/** Reprise des fiches Word. Elles sont lues sur l'appareil : le NAS ne reçoit que leur texte. */
export function FicheImport({ exercises, onClose }: { exercises: Exercise[]; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [found, setFound] = useState<Found | null>(null)
  const [reading, setReading] = useState<number | null>(null)
  const [replace, setReplace] = useState(false)
  const { busy, run } = useAction()
  const read = async (files: File[]) => {
    setReading(0)
    try {
      const { fiches, unreadable } = await readWordFiles(files, setReading)
      setFound({ ...matchFiches(fiches, exercises), unreadable })
    } catch { toast('Ces fichiers ne sont pas lisibles') } finally { setReading(null) }
  }
  const already = found?.found.filter(f => f.exercise.hasSheet).length ?? 0
  const list = found?.found.filter(f => replace || !f.exercise.hasSheet) ?? []
  const save = () => run(async () => {
    for (let i = 0; i < list.length; i += 100) await api('POST', '/exercises/sheets', { sheets: list.slice(i, i + 100).map(f => ({ id: f.exercise.id, sheet: f.sheet })) })
    toast(`${plural(list.length, 'fiche')} dans l’appli`)
    onClose()
  })
  return <Sheet title="Importer les fiches Word" onClose={onClose} footer={found && <button className="btn primary" disabled={busy || !list.length} onClick={save}>{list.length ? `Enregistrer ${plural(list.length, 'fiche')}` : 'Aucune fiche à enregistrer'}</button>}>
    <p>Dans Google Drive, télécharge le dossier des fiches : tu obtiens un ou plusieurs fichiers .zip. Choisis-les ici tels quels, ou choisis des fiches Word une par une.</p>
    {!exercises.some(e => e.sheetFile) && <p className="notice"><span><b>Importe d’abord la banque d’exercices.</b> Son inventaire indique quelle fiche va avec quel exercice. Sans lui, seules les fiches qui portent exactement le nom de l’exercice sont reconnues.</span></p>}
    <input ref={input} type="file" hidden multiple accept=".zip,.docx" onChange={e => { const files = [...e.target.files ?? []]; if (files.length) void read(files); e.target.value = '' }} />
    <div className="row"><button className="btn" disabled={busy || reading !== null} onClick={() => input.current?.click()}><FileUp />{reading === null ? 'Choisir les fichiers' : `Lecture en cours : ${plural(reading, 'fiche')}`}</button></div>
    {found && <>
      <p role="status"><b>{plural(found.found.length, 'exercice')}</b> sur {exercises.length} {found.found.length > 1 ? 'ont' : 'a'} une fiche dans ces fichiers.</p>
      {already > 0 && <Check label={`Remplacer aussi ${already > 1 ? `les ${already} fiches` : 'la fiche'} déjà dans l’appli, avec tes corrections éventuelles`} checked={replace} onChange={setReplace} />}
      <Names title="Exercices sans fiche dans ces fichiers" names={found.missing.filter(e => !e.hasSheet).map(e => e.name)} />
      <Names title="Fichiers sans exercice correspondant" names={found.unused} />
      <Names title="Fichiers illisibles" names={found.unreadable} />
    </>}
  </Sheet>
}

const Names = ({ title, names }: { title: string; names: string[] }) => names.length > 0 &&
  <details className="card"><summary>{title} ({names.length})</summary><ul className="small">{names.map((n, i) => <li key={i}>{n}</li>)}</ul></details>
