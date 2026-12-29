import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { PushNotifications } from '@capacitor/push-notifications'
import type { Notification } from '@cruxplan/shared'
import { api } from './api.ts'
import { refresh } from './hooks.ts'

/** Sans configuration Firebase dans l'APK, appeler `register` fermerait l'appli : la compilation indique si elle est présente. */
const available = Capacitor.isNativePlatform() && import.meta.env.VITE_PUSH === '1'

const allowed = async () => {
  let { receive } = await PushNotifications.checkPermissions()
  if (receive === 'prompt' || receive === 'prompt-with-rationale') receive = (await PushNotifications.requestPermissions()).receive
  return receive === 'granted'
}

/** Inscrit ce téléphone auprès du serveur et ouvre le bon écran quand on touche une notification. */
export function usePush(hrefFor: (n: Pick<Notification, 'kind' | 'athleteId' | 'workoutId'>) => string) {
  useEffect(() => {
    if (!available) return
    const handles = [
      PushNotifications.addListener('registration', ({ value }) => void api('POST', '/devices', { token: value }).catch(console.error)),
      PushNotifications.addListener('registrationError', e => console.error(e.error)),
      // Appli ouverte : Android n'affiche rien, l'écran se met à jour tout seul.
      PushNotifications.addListener('pushNotificationReceived', refresh),
      PushNotifications.addListener('pushNotificationActionPerformed', ({ notification: { data } }) => {
        location.hash = hrefFor({ kind: String(data?.kind), athleteId: Number(data?.athleteId) || null, workoutId: Number(data?.workoutId) || null })
      }),
    ]
    void (async () => {
      await PushNotifications.createChannel({ id: 'cruxplan', name: 'Programme et messages', importance: 4 })
      if (await allowed()) await PushNotifications.register()
    })().catch(console.error)
    return () => { for (const h of handles) void h.then(l => l.remove()) }
  }, [])
}

/** À la déconnexion, même hors ligne : ce téléphone ne doit plus rien recevoir pour ce compte. */
export function stopPush() {
  if (available) void PushNotifications.unregister().catch(console.error)
}

export function PushBlocked({ app }: { app: string }) {
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    if (available) void PushNotifications.checkPermissions().then(p => setBlocked(p.receive === 'denied')).catch(console.error)
  }, [])
  if (!blocked) return null
  return <section className="card"><h2>Notifications bloquées</h2>
    <p>Ce téléphone ne t’avertit pas quand l’appli est fermée. Pour l’autoriser : Paramètres du téléphone, Applications, {app}, Notifications.</p></section>
}
