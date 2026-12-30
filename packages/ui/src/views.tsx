import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { CalendarPlus, Plus, Send, Trash2 } from 'lucide-react'
import {
  EQUIPMENT, EVENT_AVAILABILITY, EVENT_CATEGORIES, EVENT_PRIORITIES, formatDate, hangTargets, leadingNumber, PAYMENT_LABELS,
  PROFILE_SECTIONS, relativeStrength, SLOTS, TESTS, todayIso,
  type AgendaEvent, type AgendaEventInput, type Athlete, type AthleteProfile, type Message, type Notification, type Payment, type Role, type TestInput, type TestSession,
} from '@cruxplan/shared'
import { api, setSession } from './api.ts'
import { Area, Choice, Confirm, Empty, euros, Loading, Num, Select, Sheet, Text, toast, useAction, when } from './components.tsx'
import { Lines } from './charts.tsx'
import { useQuery } from './hooks.ts'
import logo from './logo.webp'

// --- Connexion ---------------------------------------------------------------------

export function Login({ role, onDone }: { role: Role; onDone: () => void }) {
  const [mode, setMode] = useState<'login' | 'activate'>('login')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const { busy, run } = useAction()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      const r = await api('POST', mode === 'login' ? '/login' : '/activate', mode === 'login' ? { email, password } : { email, code, password })
      if (r.user.role !== role) {
        toast(role === 'coach' ? 'Ce compte est un compte athlète : utilise l’appli CruxPlan.' : 'Ce compte est un compte coach : utilise l’appli CruxPlan Coach.')
        return
      }
      setSession(r.token)
      onDone()
    })
  }
  return (
    <main className="login">
      <div><img className="logo" src={logo} width={720} height={437} alt="Vertical Shift, et l’intention devient mouvement" /><h1>CruxPlan</h1><p className="muted">{role === 'coach' ? 'Espace coach' : 'Ton programme d’entraînement'}</p></div>
      <form className="stack" onSubmit={submit}>
        <Text label="E-mail" type="email" autoComplete="username" value={email} onChange={setEmail} />
        {mode === 'activate' && <Text label="Code reçu de ton coach" value={code} onChange={setCode} autoComplete="one-time-code" />}
        <Text label={mode === 'login' ? 'Mot de passe' : 'Choisis un mot de passe'} type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          hint={mode === 'activate' ? '10 caractères minimum' : undefined} value={password} onChange={setPassword} />
        <button className="btn primary block" disabled={busy || !email || !password}>{mode === 'login' ? 'Se connecter' : 'Activer mon compte'}</button>
        {role === 'athlete' && <button type="button" className="btn block" onClick={() => setMode(mode === 'login' ? 'activate' : 'login')}>
          {mode === 'login' ? 'J’ai un code de mon coach' : 'J’ai déjà un mot de passe'}</button>}
      </form>
    </main>
  )
}

export function PasswordForm() {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const { busy, run } = useAction()
  return (
    <form className="card" onSubmit={async e => { e.preventDefault(); if (await run(() => api('POST', '/password', { current, password }), 'Mot de passe changé')) { setCurrent(''); setPassword('') } }}>
      <h2>Changer de mot de passe</h2>
      <Text label="Mot de passe actuel" type="password" autoComplete="current-password" value={current} onChange={setCurrent} />
      <Text label="Nouveau mot de passe" type="password" autoComplete="new-password" hint="10 caractères minimum" value={password} onChange={setPassword} />
      <button className="btn" disabled={busy || !current || password.length < 10}>Changer</button>
    </form>
  )
}

// --- Notifications -----------------------------------------------------------------

export function Notifications({ hrefFor }: { hrefFor: (n: Notification) => string }) {
  const { data, error } = useQuery<Notification[]>('/notifications')
  useEffect(() => { if (data?.some(n => !n.read)) void api('POST', '/notifications/read').catch(() => {}) }, [data])
  if (!data) return <Loading error={error} />
  if (!data.length) return <Empty>Aucune notification pour l’instant.</Empty>
  return <div className="rows">{data.map(n => <a key={n.id} className="line" href={hrefFor(n)}>
    <div className="grow"><div className={n.read ? '' : 'title'}>{n.text}</div><div className="small muted">{when(n.at)}</div></div>{!n.read && <span className="badge">Nouveau</span>}</a>)}</div>
}

// --- Messagerie --------------------------------------------------------------------

export function Messages({ athleteId, me, workoutId = null }: { athleteId: number; me: number; workoutId?: number | null }) {
  const { data, error } = useQuery<Message[]>(`/athletes/${athleteId}/messages`)
  const [text, setText] = useState('')
  const { busy, run } = useAction()
  const end = useRef<HTMLDivElement>(null)
  const list = data?.filter(m => workoutId === null || m.workoutId === workoutId)
  const count = list?.length
  useEffect(() => { if (workoutId === null) end.current?.scrollIntoView({ block: 'end' }) }, [count, workoutId])
  if (!list) return <Loading error={error} />
  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (await run(() => api('POST', `/athletes/${athleteId}/messages`, { text, workoutId }))) setText('')
  }
  return (
    <div className="stack">
      {list.length === 0 && workoutId === null && <Empty>Pas encore de message.</Empty>}
      <div className="msgs">{list.map(m => <div key={m.id} className={`msg ${m.senderId === me ? 'me' : ''}`}>
        <div className="small muted">{m.senderId === me ? 'Moi' : m.senderName}, {when(m.at)}</div>
        {workoutId === null && m.workoutTitle && <a className="small" href={`#/seance/${athleteId}/${m.workoutId}`}>{m.workoutTitle}</a>}
        <p className="pre">{m.text}</p></div>)}</div>
      <form className={workoutId === null ? 'composer' : 'row'} onSubmit={send}>
        <textarea className="input grow" rows={1} aria-label="Message" placeholder="Écrire un message" value={text} onChange={e => setText(e.target.value)} />
        <button className="btn primary" disabled={busy || !text.trim()} aria-label="Envoyer"><Send /></button>
      </form>
      <div ref={end} />
    </div>
  )
}

// --- Profil ------------------------------------------------------------------------

export function ProfileForm({ athlete }: { athlete: Athlete }) {
  const [p, setP] = useState<AthleteProfile>(athlete.profile)
  const { busy, run } = useAction()
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v])
  const dirty = JSON.stringify(p) !== JSON.stringify(athlete.profile)
  return (
    <form className="stack" onSubmit={e => { e.preventDefault(); void run(() => api('PUT', `/athletes/${athlete.id}/profile`, p), 'Profil enregistré') }}>
      {PROFILE_SECTIONS.map(s => <section key={s.title} className="card"><h2>{s.title}</h2><div className="fields">{s.fields.map(f => {
        const value = p.fields[f.key] ?? ''
        const set = (v: string) => setP({ ...p, fields: { ...p.fields, [f.key]: v } })
        if (f.kind === 'choice') return <Select key={f.key} label={f.label} empty="Non renseigné" options={f.options!} value={value} onChange={set} />
        if (f.kind === 'long') return <Area key={f.key} label={f.label} value={value} onChange={set} />
        return <Text key={f.key} label={f.label} type={f.kind === 'date' ? 'date' : 'text'} inputMode={f.kind === 'number' ? 'decimal' : undefined} value={value} onChange={set} />
      })}</div></section>)}
      <section className="card"><h2>Matériel disponible</h2>{Object.entries(EQUIPMENT).map(([group, items]) => <div key={group} className="field" role="group" aria-label={group}><span>{group}</span>
        <div className="chips">{items.map(i => <button type="button" key={i} className="chip" aria-pressed={p.equipment.includes(i)} onClick={() => setP({ ...p, equipment: toggle(p.equipment, i) })}>{i}</button>)}</div></div>)}</section>
      <section className="card"><h2>Créneaux disponibles</h2><div className="scroll"><table className="table"><thead><tr><th></th>{['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => <th key={i}>{d}</th>)}</tr></thead>
        <tbody>{SLOTS.map(slot => <tr key={slot}><td>{slot}</td>{Array.from({ length: 7 }, (_, d) => {
          const key = `${d}-${slot}`
          return <td key={d}><label className="check"><input type="checkbox" aria-label={`${slot}, jour ${d + 1}`} checked={p.availability.includes(key)} onChange={() => setP({ ...p, availability: toggle(p.availability, key) })} /></label></td>
        })}</tr>)}</tbody></table></div></section>
      <button className="btn primary block" disabled={busy || !dirty}>{dirty ? 'Enregistrer le profil' : 'Profil à jour'}</button>
    </form>
  )
}

// --- Agenda ------------------------------------------------------------------------

const newEvent = (): AgendaEventInput => ({ start: todayIso(), end: todayIso(), category: '', title: '', availability: '', priority: '', details: '' })

export function Events({ athleteId }: { athleteId: number }) {
  const base = `/athletes/${athleteId}/events`
  const { data, error } = useQuery<AgendaEvent[]>(base)
  const [edit, setEdit] = useState<(AgendaEventInput & { id?: number }) | null>(null)
  const { busy, run } = useAction()
  if (!data) return <Loading error={error} />
  const today = todayIso()
  const upcoming = data.filter(e => e.end >= today)
  const past = data.filter(e => e.end < today).reverse()
  const list = (l: AgendaEvent[]) => <div className="rows">{l.map(e => <button key={e.id} className="line" onClick={() => setEdit(e)}>
    <div className="grow"><div className="title">{e.title || e.category}</div><div className="small muted">{formatDate(e.start)}{e.end !== e.start && ` au ${formatDate(e.end)}`}, {e.category.toLowerCase()}</div></div>
    <span className={`badge ${e.availability === 'Sans entraînement' ? 'bad' : e.availability === 'Entraînement adapté' ? 'warn' : ''}`}>{e.availability}</span></button>)}</div>
  const set = (patch: Partial<AgendaEventInput>) => setEdit(e => e && { ...e, ...patch })
  const save = async () => {
    const { id, ...body } = edit!
    if (await run(() => api(id ? 'PUT' : 'POST', id ? `${base}/${id}` : base, body), 'Agenda enregistré')) setEdit(null)
  }
  return (
    <div className="stack">
      <div className="row between"><h2>Agenda et objectifs</h2><button className="btn" onClick={() => setEdit(newEvent())}><CalendarPlus />Ajouter</button></div>
      {upcoming.length ? list(upcoming) : <Empty>Compétitions, vacances, déplacements : tout ce qui influence l’entraînement se note ici.</Empty>}
      {past.length > 0 && <details><summary>Événements passés ({past.length})</summary>{list(past)}</details>}
      {edit && <Sheet title={edit.id ? 'Modifier l’événement' : 'Nouvel événement'} onClose={() => setEdit(null)} footer={<>
        {edit.id && <button className="btn danger" aria-label="Supprimer" disabled={busy} onClick={async () => { if (await run(() => api('DELETE', `${base}/${edit.id}`), 'Événement supprimé')) setEdit(null) }}><Trash2 /></button>}
        <button className="btn primary" disabled={busy || !edit.category || !edit.availability} onClick={save}>Enregistrer</button></>}>
        <Choice label="Catégorie" options={EVENT_CATEGORIES} value={edit.category} onChange={category => set({ category })} />
        <Text label="Intitulé" value={edit.title} onChange={title => set({ title })} />
        <div className="fields">
          <Text label="Début" type="date" value={edit.start} onChange={start => set({ start, end: edit.end < start ? start : edit.end })} />
          <Text label="Fin" type="date" value={edit.end} onChange={end => set({ end })} />
        </div>
        <Choice label="Disponibilité" options={EVENT_AVAILABILITY} value={edit.availability} onChange={availability => set({ availability })} />
        <Choice label="Priorité, pour un objectif" options={EVENT_PRIORITIES} value={edit.priority} onChange={priority => set({ priority })} />
        <Area label="Précisions" value={edit.details} onChange={details => set({ details })} />
      </Sheet>}
    </div>
  )
}

// --- Tests -------------------------------------------------------------------------

const newTest = (weight: number | null): TestInput => ({ date: todayIso(), weight, notes: '', results: {}, custom: [] })
const signed = (n: number) => (n > 0 ? `+${n} kg de lest` : n < 0 ? `${-n} kg de délestage` : 'poids du corps')

export function Tests({ athlete, role }: { athlete: Athlete; role: Role }) {
  const base = `/athletes/${athlete.id}/tests`
  const { data, error } = useQuery<TestSession[]>(base)
  const [edit, setEdit] = useState<(TestInput & { id?: number }) | null>(null)
  const [remove, setRemove] = useState<number | null>(null)
  const [shown, setShown] = useState('')
  const { busy, run } = useAction()
  if (!data) return <Loading error={error} />

  const last = data.at(-1)
  const targets = last && hangTargets(last)
  const customLabels = [...new Set(data.flatMap(t => t.custom.map(c => c.label)).filter(Boolean))]
  const defs = [...TESTS.map(t => ({ id: t.key, label: t.label, unit: t.unit, ratio: t.withBodyweight, get: (s: TestSession) => s.results[t.key] ?? '' })),
    ...customLabels.map(l => ({ id: `c:${l}`, label: l, unit: data.flatMap(t => t.custom).findLast(c => c.label === l)!.unit, ratio: false, get: (s: TestSession) => s.custom.find(c => c.label === l)?.value ?? '' }))]
    .filter(d => data.some(s => d.get(s)))
  const chart = defs.find(d => d.id === shown) ?? defs[0]
  const { synthesis } = athlete

  return (
    <div className="stack">
      <div className="row between"><h2>Tests</h2><button className="btn" onClick={() => setEdit(newTest(leadingNumber(athlete.profile.fields.weight ?? '')))}><Plus />Nouveau bilan</button></div>
      {data.length === 0 && <Empty>Aucun bilan. Les résultats se comparent d’un bilan à l’autre dès le deuxième.</Empty>}
      {targets && <section className="card"><div><h3>Charges de travail en semi-arqué</h3><p className="small muted">Calculées sur le bilan du {formatDate(last.date)}</p></div>
        <div className="stats">
          <div className="stat"><span className="small muted">Charge totale</span><b className="num">{targets.total.toLocaleString('fr-FR')} kg</b><span className="small">{targets.ratio.toFixed(2).replace('.', ',')} × le poids du corps</span></div>
          <div className="stat"><span className="small muted">Cible 60 %</span><b className="num">{targets.p60.load} kg</b><span className="small">{signed(targets.p60.delta)}</span></div>
          <div className="stat"><span className="small muted">Cible 90 %</span><b className="num">{targets.p90.load} kg</b><span className="small">{signed(targets.p90.delta)}</span></div>
        </div></section>}
      {chart && <>
        <Select label="Évolution d’un test" value={chart.id} onChange={setShown} options={defs.map(d => ({ value: d.id, label: d.label }))} />
        <Lines title={chart.label} note={chart.unit} labels={data.map(t => formatDate(t.date, { day: '2-digit', month: '2-digit', year: '2-digit' }))}
          series={[{ key: 'v', label: chart.unit || 'Résultat', color: 'var(--series-1)', values: data.map(t => leadingNumber(chart.get(t))) }]} />
        <div className="card scroll"><table className="table num"><thead><tr><th>Test</th>{data.map(t => <th key={t.id}><button className="btn" onClick={() => setEdit(t)}>{formatDate(t.date, { day: 'numeric', month: 'short', year: '2-digit' })}</button></th>)}</tr></thead>
          <tbody><tr><td>Poids (kg)</td>{data.map(t => <td key={t.id}>{t.weight ?? '–'}</td>)}</tr>
            {defs.map(d => <tr key={d.id}><td>{d.label}<div className="small muted">{d.unit}</div></td>{data.map(t => {
              const v = d.get(t)
              const r = d.ratio ? relativeStrength(t.weight, v) : null
              return <td key={t.id}>{v || '–'}{r && <div className="small muted">{Math.round(r * 100)} % PDC</div>}</td>
            })}</tr>)}</tbody></table></div>
      </>}
      {role === 'athlete' && (synthesis.strengths || synthesis.priorities || synthesis.nextCycle) && <section className="card"><h2>L’analyse de ton coach</h2>
        {([['Points forts', synthesis.strengths], ['Axes prioritaires', synthesis.priorities], ['Prochain cycle', synthesis.nextCycle]] as const).map(([t, v]) => v && <div key={t}><h3>{t}</h3><p className="pre">{v}</p></div>)}</section>}

      {edit && <TestSheet value={edit} role={role} busy={busy} onClose={() => setEdit(null)} onRemove={() => setRemove(edit.id!)}
        onSave={async v => { const { id, ...body } = v; if (await run(() => api(id ? 'PUT' : 'POST', id ? `${base}/${id}` : base, body), 'Bilan enregistré')) setEdit(null) }} />}
      {remove && <Confirm title="Supprimer ce bilan ?" text="Tous ses résultats seront effacés." action="Supprimer" busy={busy} onClose={() => setRemove(null)}
        onConfirm={async () => { if (await run(() => api('DELETE', `${base}/${remove}`), 'Bilan supprimé')) { setRemove(null); setEdit(null) } }} />}
    </div>
  )
}

function TestSheet({ value, role, busy, onClose, onSave, onRemove }: { value: TestInput & { id?: number }; role: Role; busy: boolean; onClose: () => void; onSave: (v: TestInput & { id?: number }) => void; onRemove: () => void }) {
  const [t, setT] = useState(value)
  const set = (patch: Partial<TestInput>) => setT({ ...t, ...patch })
  const setCustom = (i: number, patch: object) => set({ custom: t.custom.map((c, k) => (k === i ? { ...c, ...patch } : c)) })
  const clean = () => onSave({ ...t, results: Object.fromEntries(Object.entries(t.results).filter(([, v]) => v.trim())), custom: t.custom.filter(c => c.label.trim() && c.value.trim()) })
  return (
    <Sheet title={value.id ? 'Bilan de tests' : 'Nouveau bilan'} onClose={onClose} footer={<>
      {value.id && role === 'coach' && <button className="btn danger" onClick={onRemove} aria-label="Supprimer"><Trash2 /></button>}
      <button className="btn primary" disabled={busy} onClick={clean}>Enregistrer</button></>}>
      <div className="fields"><Text label="Date" type="date" value={t.date} onChange={date => set({ date })} /><Num label="Poids (kg)" step={0.1} value={t.weight} onChange={weight => set({ weight })} /></div>
      <p className="notice small">Pour les tests lestés, note seulement le lest ajouté : le poids du corps est compté automatiquement.</p>
      {[...new Set(TESTS.map(d => d.day))].map(day => <div key={day} className="stack"><h3>{day}</h3><div className="fields">
        {TESTS.filter(d => d.day === day).map(d => <Text key={d.key} label={`${d.label} (${d.unit})`} inputMode={d.text ? 'text' : 'decimal'} value={t.results[d.key] ?? ''} onChange={v => set({ results: { ...t.results, [d.key]: v } })} />)}</div></div>)}
      <h3>Tests personnalisés</h3>
      {t.custom.map((c, i) => <div key={i} className="fields"><Text label="Test" value={c.label} onChange={label => setCustom(i, { label })} /><Text label="Résultat" value={c.value} onChange={v => setCustom(i, { value: v })} /><Text label="Unité" value={c.unit} onChange={unit => setCustom(i, { unit })} /></div>)}
      <button className="btn" onClick={() => set({ custom: [...t.custom, { label: '', value: '', unit: '' }] })}><Plus />Ajouter un test</button>
      <Area label="Notes" value={t.notes} onChange={notes => set({ notes })} />
    </Sheet>
  )
}

// --- Règlements ---------------------------------------------------------------------

const PAY_CLASS = { paid: 'good', pending: '', overdue: 'bad', check: 'warn' } as const
export function PaymentRow({ p, showName, onClick, action }: { p: Payment; showName?: boolean; onClick?: () => void; action?: ReactNode }) {
  const inner = <><div className="grow"><div className="title">{showName ? p.athleteName : p.label}</div>
    <div className="small muted">{showName && `${p.label}, `}{p.paidAt ? `réglé ${p.online === 'paid' ? 'en ligne ' : ''}le ${formatDate(p.paidAt)}` : `échéance le ${formatDate(p.due, { day: 'numeric', month: 'short', year: 'numeric' })}`}</div></div>
    <b className="num">{euros(p.amountCents)}</b>{p.online === 'processing' && p.status === 'pending' ? <span className="badge">Paiement en cours</span> : !(action && p.status === 'pending') && <span className={`badge ${PAY_CLASS[p.status]}`}>{PAYMENT_LABELS[p.status]}</span>}{action}</>
  return onClick ? <button className="line" onClick={onClick}>{inner}</button> : <div className="line">{inner}</div>
}

