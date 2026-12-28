import { useEffect } from 'react'
import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { addDays, todayIso, type Slot, type Workout } from '@cruxplan/shared'
import { refresh, useQuery } from '@cruxplan/ui'

const KEY = 'reminders'
/** Heure du rappel selon le créneau de la séance. */
const HOUR: Record<Slot, number> = { Matin: 7, Midi: 11, 'Après-midi': 13, Soir: 17 }

export const remindersOn = () => localStorage.getItem(KEY) === '1'

export async function setReminders(on: boolean): Promise<boolean> {
  if (on) {
    if (!Capacitor.isNativePlatform()) return false
    const { display } = await LocalNotifications.requestPermissions()
    if (display !== 'granted') return false
  }
  localStorage.setItem(KEY, on ? '1' : '0')
  if (!on) await clear()
  refresh()
  return true
}

async function clear() {
  if (!Capacitor.isNativePlatform()) return
  const { notifications } = await LocalNotifications.getPending()
  if (notifications.length) await LocalNotifications.cancel({ notifications })
}

/** Reprogramme les rappels des deux prochaines semaines à chaque mise à jour du programme. */
export function useReminders(athleteId: number) {
  const from = todayIso()
  const { data } = useQuery<Workout[]>(`/athletes/${athleteId}/workouts?from=${from}&to=${addDays(from, 14)}`)
  const signature = data && JSON.stringify(data.filter(w => !w.feedback).map(w => [w.id, w.date, w.slot, w.title]))
  useEffect(() => {
    if (!signature || !remindersOn() || !Capacitor.isNativePlatform()) return
    const list = JSON.parse(signature) as [number, string, Slot, string][]
    void (async () => {
      await clear()
      const notifications = list.map(([id, date, slot, title]) => {
        const [y, m, d] = date.split('-').map(Number) as [number, number, number]
        return { id, title: 'Séance prévue aujourd’hui', body: `${title}, ${slot.toLowerCase()}`, schedule: { at: new Date(y, m - 1, d, HOUR[slot]) } }
      }).filter(n => n.schedule.at.getTime() > Date.now())
      if (notifications.length) await LocalNotifications.schedule({ notifications })
    })().catch(console.error)
  }, [signature])
}
