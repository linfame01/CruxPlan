import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import fastifyStatic from '@fastify/static'
import { buildApp } from './app.ts'
import { hashPassword } from './auth.ts'
import { syncCheckouts } from './checkout.ts'
import { Db } from './db.ts'
import { backup, paymentReminders } from './jobs.ts'
import { findPushKey, firebase, startPush } from './push.ts'

const DATA = resolve(process.env.DATA_DIR ?? 'data')
const WEB = resolve(process.env.WEB_DIR ?? 'web')
mkdirSync(DATA, { recursive: true })

const db = new Db(join(DATA, 'cruxplan.sqlite'))

// Le compte du coach est créé au premier démarrage. Son mot de passe se change ensuite dans l'appli.
if (!db.get("SELECT 1 AS x FROM users WHERE role = 'coach'")) {
  const { COACH_NAME = 'Coach', COACH_EMAIL, COACH_PASSWORD } = process.env
  if (!COACH_EMAIL || !COACH_PASSWORD || COACH_PASSWORD.length < 10) {
    console.error('Premier démarrage : renseigne COACH_EMAIL et COACH_PASSWORD (10 caractères minimum) dans la configuration.')
    process.exit(1)
  }
  db.run("INSERT INTO users (role, name, email, password) VALUES ('coach', ?, ?, ?)", COACH_NAME, COACH_EMAIL, await hashPassword(COACH_PASSWORD))
}

const app = buildApp(db, { logger: true })
app.get('/', (_req, reply) => reply.redirect('/app/'))
app.get('/app', (_req, reply) => reply.redirect('/app/'))
app.get('/coach', (_req, reply) => reply.redirect('/coach/'))
for (const [prefix, dir] of [['/app/', 'client'], ['/coach/', 'coach']] as const) {
  const root = join(WEB, dir)
  if (existsSync(root)) app.register(fastifyStatic, { root, prefix, decorateReply: false })
}

const daily = () => {
  try {
    paymentReminders(db)
    backup(db, join(DATA, 'sauvegardes'))
  } catch (e) {
    app.log.error(e)
  }
}
daily()
setInterval(daily, 3_600_000).unref()
// Confirme les paiements en ligne même si l'athlète ne revient pas dans l'appli.
setInterval(() => void syncCheckouts(db).catch(e => app.log.error(e)), 300_000).unref()

const pushKey = findPushKey(DATA)
const stopPush = pushKey && startPush(db, firebase(pushKey, t => app.log.error(t)), t => app.log.error(t))
app.log.info(pushKey ? `Notifications appli fermée : actives (${pushKey.project_id})` : 'Notifications appli fermée : inactives, aucune clé Firebase dans data/')

await app.listen({ host: process.env.HOST ?? '0.0.0.0', port: Number(process.env.PORT ?? 8080) })
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { stopPush?.(); void app.close().then(() => { db.raw.close(); process.exit(0) }) })
