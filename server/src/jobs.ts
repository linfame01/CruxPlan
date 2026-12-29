import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { addDays, formatDate, todayIso } from '@cruxplan/shared'
import type { Db } from './db.ts'
import { notify } from './store.ts'

const KEEP_BACKUPS = 14

/** Rappels de paiement : 3 jours avant l'échéance puis le lendemain. Chaque rappel n'est créé qu'une fois. */
export function paymentReminders(db: Db, today = todayIso()) {
  const rows = db.all(
    `SELECT p.id, p.due, p.label, p.athlete_id, a.coach_id, u.name FROM payments p JOIN athletes a ON a.user_id = p.athlete_id
     JOIN users u ON u.id = p.athlete_id WHERE p.status = 'pending' AND p.checkout_state IS NOT 'processing' AND u.active = 1 AND p.due <= ?`, addDays(today, 3))
  for (const p of rows) {
    const due = formatDate(p.due)
    if (p.due >= today) notify(db, p.athlete_id, 'payment', `Règlement « ${p.label} » à effectuer avant le ${due}.`, { dedupe: `pay-soon-${p.id}` })
    else {
      notify(db, p.athlete_id, 'payment', `Règlement « ${p.label} » attendu depuis le ${due}.`, { dedupe: `pay-late-${p.id}` })
      notify(db, p.coach_id, 'payment', `${p.name} : règlement « ${p.label} » en retard depuis le ${due}.`, { athleteId: p.athlete_id, dedupe: `pay-late-coach-${p.id}` })
    }
  }
}

/** Une copie cohérente de la base par jour, à sauvegarder avec le reste du NAS. */
export function backup(db: Db, dir: string, today = todayIso()) {
  mkdirSync(dir, { recursive: true })
  const name = `cruxplan-${today}.sqlite`
  if (!readdirSync(dir).includes(name)) db.run('VACUUM INTO ?', join(dir, name))
  const old = readdirSync(dir).filter(f => /^cruxplan-\d{4}-\d\d-\d\d\.sqlite$/.test(f)).sort().slice(0, -KEEP_BACKUPS)
  for (const f of old) rmSync(join(dir, f))
}
