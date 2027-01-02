import { App as Native } from '@capacitor/app'
import { CalendarDays, ChartNoAxesColumn, CircleUser, MessageCircle } from 'lucide-react'
import type { Notification } from '@cruxplan/shared'
import { Analysis, Head, Messages, mount, Notifications, Shell, Tests, usePush, useQuery, useRoute, type Me } from '@cruxplan/ui'
import { Account } from './account.tsx'
import { Program } from './program.tsx'
import { useReminders } from './reminders.ts'
import { Today } from './today.tsx'
import { WorkoutPage } from './workout.tsx'
import './client.css'

void Native.addListener('backButton', ({ canGoBack }) => (canGoBack ? history.back() : Native.exitApp())).catch(() => {})

const hrefFor = (n: Pick<Notification, 'kind' | 'athleteId' | 'workoutId'>) => (n.kind === 'message' ? '#/messages' : n.kind === 'payment' ? '#/compte/reglements' : n.kind === 'week' || n.kind === 'move' ? '#/semaine' : '#/')

// Lien « Ouvrir CruxPlan » de la page affichée après un paiement.
void Native.addListener('appUrlOpen', ({ url }) => { if (url.startsWith('cruxplan://reglements')) location.hash = '/compte/reglements' }).catch(() => {})

function App({ me, logout }: { me: Me; logout: () => void }) {
  const [page, a, b, c] = useRoute()
  const athlete = me.athlete!
  usePush(hrefFor)
  const { data: notes } = useQuery<Notification[]>('/notifications')
  const unread = notes?.filter(n => !n.read) ?? []
  useReminders(athlete.id)
  const screen = () => {
    if (page === 'seance' && b) return <WorkoutPage key={b} athleteId={athlete.id} id={Number(b)} me={athlete.id} step={Number(c) || undefined} />
    if (page === 'suivi') return <div className="page"><Head title="Suivi" /><nav className="tabs" aria-label="Rubriques">
      {[['', 'Charge et progression'], ['tests', 'Tests']].map(([k, l]) => <a key={k} href={`#/suivi/${k}`} aria-current={(a ?? '') === k ? 'page' : undefined}>{l}</a>)}</nav>
      {a === 'tests' ? <Tests athlete={athlete} role="athlete" /> : <Analysis athleteId={athlete.id} />}</div>
    if (page === 'messages') return <div className="page narrow"><Head title="Messages" /><Messages athleteId={athlete.id} me={athlete.id} /></div>
    if (page === 'compte') return <Account athlete={athlete} tab={a ?? ''} logout={logout} />
    if (page === 'notifications') return <div className="page narrow"><Head title="Notifications" back="/" /><Notifications hrefFor={hrefFor} /></div>
    if (page === 'semaine') return <Program athlete={athlete} monday={a} unread={unread.length} />
    return <Today athlete={athlete} unread={unread.length} />
  }
  return <Shell brand="CruxPlan" items={[
    { path: '', also: 'semaine', label: 'Programme', icon: CalendarDays }, { path: 'suivi', label: 'Suivi', icon: ChartNoAxesColumn },
    { path: 'messages', label: 'Messages', icon: MessageCircle, badge: unread.filter(n => n.kind === 'message').length }, { path: 'compte', label: 'Profil', icon: CircleUser },
  ]}>{screen()}</Shell>
}
mount('athlete', App)
