import { StrictMode, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft } from 'lucide-react'
import type { Role } from '@cruxplan/shared'
import { api, clearSession, flushOutbox, hasSession, setOnExpired, type Me } from './api.ts'
import { Loading, toast, Toaster } from './components.tsx'
import { goBack, refresh, useQuery, useRoute } from './hooks.ts'
import { stopPush } from './push.tsx'
import { Login } from './views.tsx'
import mark from './logo-vs.webp'
import './styles.css'

/** `also` : autre écran pour lequel l'entrée reste allumée. */
export interface NavItem { path: string; also?: string; label: string; icon: ComponentType; badge?: number }

export function Shell({ brand, items, children }: { brand: string; items: NavItem[]; children: ReactNode }) {
  const [root = ''] = useRoute()
  return <div className="shell">
    <nav className="nav" aria-label="Menu"><div className="brand"><img className="mark" src={mark} width={240} height={184} alt="Vertical Shift" /><h1>{brand}</h1></div>{items.map(({ path, also, label, icon: Icon, badge }) =>
      <a key={path} href={`#/${path}`} aria-current={root === path || root === also ? 'page' : undefined}><Icon />{label}{!!badge && <span className="dot"><span className="sr">, non lus : </span>{badge}</span>}</a>)}</nav>
    <main>{children}</main></div>
}

/** `home` : écran d'accueil, avec le logo quand le menu latéral ne l'affiche pas déjà. */
export function Head({ title, back, home, children }: { title: string; back?: string; home?: boolean; children?: ReactNode }) {
  return <div className="head">{back !== undefined && <button className="icon" onClick={() => goBack(back)} aria-label="Retour"><ArrowLeft /></button>}{home && <img className="mark" src={mark} width={240} height={184} alt="Vertical Shift" />}<h1>{title}</h1>{children}</div>
}

/** Session, rechargement automatique et envoi des saisies en attente : commun aux deux applis. */
export function mount(role: Role, App: ComponentType<{ me: Me; logout: () => void }>) {
  document.body.dataset.app = role === 'coach' ? 'coach' : 'client'

  function Root() {
    const [signedIn, setSignedIn] = useState(hasSession())
    const { data: me, error } = useQuery<Me>(signedIn ? '/me' : null)
    const leave = () => { stopPush(); clearSession(); setSignedIn(false); location.hash = '/' }
    useEffect(() => {
      setOnExpired(leave)
      const sync = async () => { if (await flushOutbox()) toast('Tes saisies hors ligne sont envoyées'); refresh() }
      const visible = () => { if (document.visibilityState === 'visible') void sync() }
      const timer = setInterval(visible, 60_000)
      addEventListener('online', sync)
      document.addEventListener('visibilitychange', visible)
      void flushOutbox()
      return () => { clearInterval(timer); removeEventListener('online', sync); document.removeEventListener('visibilitychange', visible) }
    }, [])
    if (!signedIn) return <Login role={role} onDone={() => setSignedIn(true)} />
    if (!me) return <Loading error={error} />
    return <App me={me} logout={() => { void api('POST', '/logout').catch(() => {}); leave() }} />
  }
  createRoot(document.getElementById('root')!).render(<StrictMode><Root /><Toaster /></StrictMode>)
}
