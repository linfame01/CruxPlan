import { useRef, useState } from 'react'
import { FileUp, Link } from 'lucide-react'
import { googleSheet, Text } from '@cruxplan/ui'

/** Un classeur, au choix : fichier Excel de l'appareil ou lien Google Sheets. */
export function WorkbookPicker({ busy, onPick }: { busy: boolean; onPick: (load: () => Promise<File>) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [link, setLink] = useState('')
  // Gardé en mémoire : sur Android, un fichier du cloud peut ne plus être lisible au moment de valider.
  const local = (f: File) => onPick(async () => new File([await f.arrayBuffer()], f.name, { type: f.type }))
  return <div className="stack">
    <input ref={input} type="file" hidden accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e => { const f = e.target.files?.[0]; if (f) local(f); e.target.value = '' }} />
    <div className="row"><button className="btn" disabled={busy} onClick={() => input.current?.click()}><FileUp />Choisir un fichier Excel</button></div>
    <Text label="Ou lien Google Sheets" type="url" value={link} onChange={setLink} placeholder="https://docs.google.com/spreadsheets/d/…"
      hint="La feuille doit être partagée : Partager, Accès général, « Tous les utilisateurs disposant du lien ». Tu peux retirer ce partage après l’import." />
    <div className="row"><button className="btn" disabled={busy || !link.trim()} onClick={() => onPick(() => googleSheet(link.trim()))}><Link />{busy ? 'Lecture en cours' : 'Lire la feuille Google'}</button></div>
  </div>
}
