import { App as Native } from '@capacitor/app'
import { Dumbbell, House, Users, Wallet } from 'lucide-react'
import type { Notification } from '@cruxplan/shared'
import { Head, mount, Notifications, PasswordForm, PushBlocked, Shell, usePush, useQuery, useRoute, type Me } from '@cruxplan/ui'
import { AthletePage, Athletes } from './athletes.tsx'
import { Bank } from './bank.tsx'
import { Finance } from './finance.tsx'
import { Home } from './home.tsx'
import { WorkoutPage } from './workout.tsx'

void Native.addListener('backButton', ({ canGoBack }) => (canGoBack ? history.back() : Native.exitApp())).catch(() => {})

const hrefFor = (n: Pick<Notification, 'kind' | 'athleteId' | 'workoutId'>) =>
  n.workoutId && n.athleteId && n.kind === 'feedback' ? `#/seance/${n.athleteId}/${n.workoutId}`
    : n.kind === 'move' ? '#/'
      : n.athleteId ? `#/athletes/${n.athleteId}/${n.kind === 'message' ? 'messages' : n.kind === 'test' ? 'tests' : n.kind === 'payment' ? 'reglements' : 'planning'}` : '#/'

function App({ me, logout }: { me: Me; logout: () => void }) {
  const [page, a, b] = useRoute()
  usePush(hrefFor)
  const { data: notes } = useQuery<Notification[]>('/notifications')
  const unread = notes?.filter(n => !n.read).length ?? 0
  const screen = () => {
    if (page === 'athletes' && a) return <AthletePage key={a} id={Number(a)} tab={b ?? 'planning'} me={me.user.id} />
    if (page === 'athletes') return <Athletes />
    if (page === 'seance' && a && b) return <WorkoutPage key={b} athleteId={Number(a)} id={Number(b)} me={me.user.id} />
    if (page === 'banque') return <Bank />
    if (page === 'reglements') return <Finance />
    if (page === 'notifications') return <div className="page narrow"><Head title="Notifications" back="/" /><Notifications hrefFor={hrefFor} /></div>
    if (page === 'compte') return <div className="page narrow"><Head title="Mon compte" back="/" /><div className="card"><p className="title">{me.user.name}</p><p className="muted">{me.user.email}</p><button className="btn" onClick={logout}>Se déconnecter</button></div><PushBlocked app="CruxPlan Coach" /><PasswordForm /></div>
    return <Home unread={unread} />
  }
  return <Shell brand="CruxPlan Coach" items={[
    { path: '', label: 'Accueil', icon: House, badge: unread }, { path: 'athletes', label: 'Athlètes', icon: Users },
    { path: 'banque', label: 'Exercices', icon: Dumbbell }, { path: 'reglements', label: 'Règlements', icon: Wallet },
  ]}>{screen()}</Shell>
}
mount('coach', App)
