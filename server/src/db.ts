import { DatabaseSync, type SQLInputValue } from 'node:sqlite'

/** Chaque entrée fait passer la base à la version suivante. Ne jamais modifier une entrée déjà livrée : en ajouter une. */
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('coach','athlete')), name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT, active INTEGER NOT NULL DEFAULT 1,
    code_hash TEXT, code_expires TEXT);
  CREATE TABLE tokens (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, expires TEXT NOT NULL);

  CREATE TABLE exercises (
    id INTEGER PRIMARY KEY, category TEXT NOT NULL, name TEXT NOT NULL, key TEXT NOT NULL, data TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0, UNIQUE (category, key));

  CREATE TABLE athletes (
    user_id INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE, coach_id INTEGER NOT NULL REFERENCES users,
    access TEXT NOT NULL DEFAULT 'normal', start_date TEXT NOT NULL, profile TEXT NOT NULL, synthesis TEXT NOT NULL,
    coach_notes TEXT NOT NULL DEFAULT '', plan TEXT NOT NULL DEFAULT 'Mensuelle', price_cents INTEGER NOT NULL DEFAULT 0);

  CREATE TABLE week_plans (athlete_id INTEGER NOT NULL REFERENCES athletes ON DELETE CASCADE, monday TEXT NOT NULL,
    published INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, PRIMARY KEY (athlete_id, monday));
  CREATE TABLE week_checkins (athlete_id INTEGER NOT NULL REFERENCES athletes ON DELETE CASCADE, monday TEXT NOT NULL,
    data TEXT NOT NULL, PRIMARY KEY (athlete_id, monday));

  -- AUTOINCREMENT : un identifiant supprimé n'est jamais réattribué. Sans cela, un retour saisi hors ligne
  -- pourrait s'enregistrer sur un autre exercice.
  CREATE TABLE workouts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, athlete_id INTEGER NOT NULL REFERENCES athletes ON DELETE CASCADE, date TEXT NOT NULL,
    slot TEXT NOT NULL, title TEXT NOT NULL, instructions TEXT NOT NULL, planned_minutes INTEGER);
  CREATE INDEX workouts_by_date ON workouts (athlete_id, date);
  CREATE TABLE items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, workout_id INTEGER NOT NULL REFERENCES workouts ON DELETE CASCADE, position INTEGER NOT NULL, data TEXT NOT NULL);
  CREATE INDEX items_by_workout ON items (workout_id);
  CREATE TABLE workout_feedback (workout_id INTEGER PRIMARY KEY REFERENCES workouts ON DELETE CASCADE,
    data TEXT NOT NULL, at TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE item_feedback (item_id INTEGER PRIMARY KEY REFERENCES items ON DELETE CASCADE, data TEXT NOT NULL);

  CREATE TABLE moves (
    id INTEGER PRIMARY KEY, workout_id INTEGER NOT NULL REFERENCES workouts ON DELETE CASCADE, from_date TEXT NOT NULL,
    to_date TEXT NOT NULL, to_slot TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending');
  CREATE TABLE events (id INTEGER PRIMARY KEY, athlete_id INTEGER NOT NULL REFERENCES athletes ON DELETE CASCADE,
    start TEXT NOT NULL, end TEXT NOT NULL, data TEXT NOT NULL);
  CREATE TABLE tests (id INTEGER PRIMARY KEY, athlete_id INTEGER NOT NULL REFERENCES athletes ON DELETE CASCADE,
    date TEXT NOT NULL, data TEXT NOT NULL);
  CREATE TABLE messages (id INTEGER PRIMARY KEY, athlete_id INTEGER NOT NULL REFERENCES athletes ON DELETE CASCADE,
    sender_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, workout_id INTEGER REFERENCES workouts ON DELETE SET NULL,
    text TEXT NOT NULL, at TEXT NOT NULL);
  CREATE TABLE notifications (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    kind TEXT NOT NULL, text TEXT NOT NULL, athlete_id INTEGER, workout_id INTEGER, at TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0, dedupe TEXT UNIQUE);
  CREATE INDEX notifications_by_user ON notifications (user_id, id);
  CREATE TABLE payments (id INTEGER PRIMARY KEY, athlete_id INTEGER NOT NULL REFERENCES athletes ON DELETE CASCADE,
    label TEXT NOT NULL, amount_cents INTEGER NOT NULL, due TEXT NOT NULL, status TEXT NOT NULL, paid_at TEXT);
  `,
  // Un téléphone par session : se déconnecter ou changer de mot de passe coupe aussi ses notifications.
  `
  CREATE TABLE push_devices (session TEXT PRIMARY KEY REFERENCES tokens ON DELETE CASCADE, token TEXT NOT NULL UNIQUE);
  ALTER TABLE notifications ADD COLUMN pushed INTEGER NOT NULL DEFAULT 1;
  CREATE INDEX notifications_to_push ON notifications (id) WHERE pushed = 0;
  `,
  // Paiement en ligne : session Stripe et son état (voir checkout.ts), réglages du coach et de chaque athlète.
  `
  ALTER TABLE payments ADD COLUMN checkout_id TEXT;
  ALTER TABLE payments ADD COLUMN checkout_state TEXT;
  ALTER TABLE athletes ADD COLUMN pay_methods TEXT;
  CREATE TABLE payment_settings (coach_id INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE, stripe_key TEXT NOT NULL,
    enabled INTEGER NOT NULL, methods TEXT NOT NULL, available TEXT NOT NULL);
  `,
  // Difficulté prévue (RPE) d'une séance : avec la durée prévue, elle donne la charge prévue.
  'ALTER TABLE workouts ADD COLUMN planned_rpe REAL',
]

export type Row = Record<string, any>

export class Db {
  readonly raw: DatabaseSync
  constructor(path: string) {
    this.raw = new DatabaseSync(path)
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
    let version = this.get('PRAGMA user_version')!.user_version as number
    for (; version < MIGRATIONS.length; version++) {
      const v = version
      this.tx(() => {
        this.raw.exec(MIGRATIONS[v]!)
        this.raw.exec(`PRAGMA user_version = ${v + 1}`)
      })
    }
  }
  get(sql: string, ...args: SQLInputValue[]): Row | undefined { return this.raw.prepare(sql).get(...args) as Row | undefined }
  all(sql: string, ...args: SQLInputValue[]): Row[] { return this.raw.prepare(sql).all(...args) as Row[] }
  run(sql: string, ...args: SQLInputValue[]) {
    const r = this.raw.prepare(sql).run(...args)
    return { id: Number(r.lastInsertRowid), changes: Number(r.changes) }
  }
  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE')
    try {
      const r = fn()
      this.raw.exec('COMMIT')
      return r
    } catch (e) {
      this.raw.exec('ROLLBACK')
      throw e
    }
  }
}
