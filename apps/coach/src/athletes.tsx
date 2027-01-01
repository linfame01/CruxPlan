import { useState } from 'react'
import { ChevronRight, KeyRound, Plus, Trash2 } from 'lucide-react'
import { normalizeName, type Athlete, type Synthesis } from '@cruxplan/shared'
import { Analysis, api, ApiError, Area, Check, dropCache, Empty, Events, go, goReplace, Head, Loading, Messages, ProfileForm, Sheet, Tests, Text, toast, useAction, useQuery } from '@cruxplan/ui'
import { AthletePayments } from './finance.tsx'
import { Planning } from './planning.tsx'
import { RoadmapImport } from './roadmap.tsx'

export function Athletes() {
  const { data, error } = useQuery<Athlete[]>('/athletes')
  const [adding, setAdding] = useState(false)
  const [invite, setInvite] = useState<Invite | null>(null)
  return (
    <div className="page narrow">
      <Head title="Athlètes"><button className="btn primary" onClick={() => setAdding(true)}><Plus />Ajouter</button></Head>
      {!data ? <Loading error={error} /> : data.length === 0 ? <Empty>Ajoute ton premier athlète : tu obtiendras un code à lui transmettre.</Empty>
        : <div className="rows">{data.map(a => <a key={a.id} className="line" href={`#/athletes/${a.id}/planning`}>
          <div className="grow"><div className="title">{a.name}</div><div className="small muted">{a.profile.fields.goal || a.email}</div></div>
          {!a.active ? <span className="badge">Archivé</span> : !a.activated ? <span className="badge warn">Pas encore connecté</span> : a.access === 'limited' && <span className="badge bad">Accès suspendu</span>}<ChevronRight /></a>)}</div>}
      {adding && <NewAthlete onClose={() => setAdding(false)} onDone={i => { setAdding(false); setInvite(i) }} />}
      {invite && <InviteSheet invite={invite} onClose={() => { setInvite(null); go(`/athletes/${invite.id}/planning`) }} />}
    </div>
  )
}

interface Invite { id: number; name: string; email: string; code: string }

function NewAthlete({ onClose, onDone }: { onClose: () => void; onDone: (i: Invite) => void }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const { busy, run } = useAction()
  const save = () => run(async () => {
    const r = await api('POST', '/athletes', { name, email: email.trim() })
    onDone({ id: r.athlete.id, name, email: email.trim(), code: r.code })
  })
  return <Sheet title="Nouvel athlète" onClose={onClose} footer={<button className="btn primary" disabled={busy || !name.trim() || !email.trim()} onClick={save}>Créer le compte</button>}>
    <Text label="Prénom et nom" value={name} onChange={setName} /><Text label="E-mail" type="email" value={email} onChange={setEmail} hint="Il servira d’identifiant à l’athlète." /></Sheet>
}

function InviteSheet({ invite, onClose }: { invite: Invite; onClose: () => void }) {
  const text = `Installe l’appli CruxPlan, choisis « J’ai un code de mon coach », puis entre ton e-mail (${invite.email}) et ce code : ${invite.code}. Il est valable 14 jours.`
  const copy = () => navigator.clipboard.writeText(text).then(() => toast('Message copié'), () => toast('Copie impossible : sélectionne le texte'))
  return <Sheet title={`Code de ${invite.name}`} onClose={onClose} footer={<><button className="btn" onClick={copy}>Copier le message</button><button className="btn primary" onClick={onClose}>Terminé</button></>}>
    <p>Envoie ce message à l’athlète. Le code ne sera plus affiché ensuite, mais tu peux en créer un autre depuis sa fiche.</p>
    <p className="card">{text}</p></Sheet>
}

const TABS = [['planning', 'Planning'], ['suivi', 'Suivi'], ['tests', 'Tests'], ['agenda', 'Agenda'], ['messages', 'Messages'], ['profil', 'Profil'], ['reglements', 'Règlements']] as const

export function AthletePage({ id, tab, me }: { id: number; tab: string; me: number }) {
  const { data: a, error } = useQuery<Athlete>(`/athletes/${id}`)
  if (!a) return <div className="page"><Head title="Athlète" back="/athletes" /><Loading error={error} /></div>
  return (
    <div className="page">
      <div className="head"><h1>{a.name}</h1></div>
      <nav className="tabs" aria-label="Rubriques">{TABS.map(([k, l]) => <a key={k} href={`#/athletes/${id}/${k}`} aria-current={tab === k ? 'page' : undefined}>{l}</a>)}</nav>
      {tab === 'planning' && <Planning athlete={a} />}
      {tab === 'suivi' && <Analysis athleteId={id} />}
      {tab === 'tests' && <><Tests athlete={a} role="coach" /><SynthesisForm athlete={a} /></>}
      {tab === 'agenda' && <Events athleteId={id} />}
      {tab === 'messages' && <Messages athleteId={id} me={me} />}
      {tab === 'profil' && <Profile athlete={a} />}
      {tab === 'reglements' && <AthletePayments athlete={a} />}
    </div>
  )
}

function SynthesisForm({ athlete }: { athlete: Athlete }) {
  const [s, setS] = useState<Synthesis>(athlete.synthesis)
  const { busy, run } = useAction()
  return <section className="card"><div><h2>Synthèse</h2><p className="small muted">Visible par l’athlète, sous ses résultats de tests.</p></div>
    <Area label="Points forts" value={s.strengths} onChange={strengths => setS({ ...s, strengths })} />
    <Area label="Axes prioritaires" value={s.priorities} onChange={priorities => setS({ ...s, priorities })} />
    <Area label="Orientations du prochain cycle" value={s.nextCycle} onChange={nextCycle => setS({ ...s, nextCycle })} />
    <button className="btn" disabled={busy || JSON.stringify(s) === JSON.stringify(athlete.synthesis)} onClick={() => run(() => api('PATCH', `/athletes/${athlete.id}`, { synthesis: s }), 'Synthèse enregistrée')}>Enregistrer la synthèse</button></section>
}

function Profile({ athlete: a }: { athlete: Athlete }) {
  const [name, setName] = useState(a.name)
  const [email, setEmail] = useState(a.email)
  const [startDate, setStart] = useState(a.startDate)
  const [coachNotes, setNotes] = useState(a.coachNotes!)
  const [active, setActive] = useState(a.active)
  const [invite, setInvite] = useState<Invite | null>(null)
  const [deleting, setDeleting] = useState(false)
  const { busy, run } = useAction()
  const body = { name, email, startDate, coachNotes, active }
  const dirty = (Object.keys(body) as (keyof typeof body)[]).some(k => body[k] !== a[k])
  return <div className="stack">
    <section className="card"><h2>Suivi</h2>
      <div className="fields"><Text label="Nom" value={name} onChange={setName} /><Text label="E-mail" type="email" value={email} onChange={setEmail} /><Text label="Début de suivi" type="date" value={startDate} onChange={setStart} /></div>
      <Area label="Notes privées" hint="Jamais visibles par l’athlète." value={coachNotes} onChange={setNotes} />
      <Check label="Athlète actif. Décoché : son compte est archivé et ne peut plus se connecter." checked={active} onChange={setActive} />
      <div className="row"><button className="btn primary" disabled={busy || !dirty} onClick={() => run(() => api('PATCH', `/athletes/${a.id}`, body), 'Fiche enregistrée')}>Enregistrer</button>
        <button className="btn" disabled={busy} onClick={() => run(async () => setInvite({ id: a.id, name: a.name, email: a.email, code: (await api('POST', `/athletes/${a.id}/code`)).code }))}><KeyRound />{a.activated ? 'Réinitialiser son mot de passe' : 'Nouveau code de connexion'}</button></div>
    </section>
    <RoadmapImport athlete={a} />
    <ProfileForm athlete={a} />
    <section className="card"><div><h2>Supprimer l’athlète</h2><p className="small muted">Efface définitivement son compte et toutes ses données. Pour garder son historique, décoche plutôt « Athlète actif » plus haut : il sera archivé.</p></div>
      <button className="btn danger" onClick={() => setDeleting(true)}><Trash2 />Supprimer définitivement</button></section>
    {deleting && <DeleteAthlete athlete={a} onClose={() => setDeleting(false)} />}
    {invite && <InviteSheet invite={invite} onClose={() => setInvite(null)} />}
  </div>
}

const sameName = (a: string, b: string) => normalizeName(a) === normalizeName(b)

function DeleteAthlete({ athlete: a, onClose }: { athlete: Athlete; onClose: () => void }) {
  const [typed, setTyped] = useState('')
  const { busy, run } = useAction()
  const remove = () => run(async () => {
    try { await api('DELETE', `/athletes/${a.id}`) } catch (e) {
      // Réponse d'un serveur qui ne connaît pas encore cette action.
      if (e instanceof ApiError && e.status === 404 && e.message === 'Not Found') throw new ApiError(404, 'Le serveur doit d’abord être mis à jour pour pouvoir supprimer un athlète.')
      throw e
    }
    dropCache()
    goReplace('/athletes')
  }, 'Athlète supprimé')
  return <Sheet title={`Supprimer ${a.name} ?`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Annuler</button><button className="btn danger" disabled={busy || !sameName(typed, a.name)} onClick={remove}><Trash2 />Supprimer</button></>}>
    <p>Son compte, ses séances, ses retours, ses tests, son agenda, ses messages et ses règlements seront effacés. Il ne pourra plus se connecter. C’est irréversible.</p>
    <p>Si tu as besoin de ses règlements pour ta comptabilité, note-les avant.</p>
    <Text label={`Pour confirmer, écris son nom : ${a.name}`} value={typed} onChange={setTyped} autoComplete="off" /></Sheet>
}
