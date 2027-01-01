import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import rateLimit from '@fastify/rate-limit'
import Fastify, { type FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  addDays, formatDate, formatLong, mondayOf, normalizeName, todayIso, STATUSES,
  type AthleteProfile, type Dashboard, type Synthesis, type User,
} from '@cruxplan/shared'
import { checkPassword, hashPassword, issueCode, issueToken, normalizeCode, sha, userFromToken } from './auth.ts'
import { importBank, parseBank } from './bank.ts'
import { closeCheckout, closeOpen, exclusive, getSettings, openCheckout, removeKey, RETURN_PAGE, saveSettings, settleBeforeDelete, stripeOf, syncCheckouts } from './checkout.ts'
import type { Db } from './db.ts'
import { downloadSheet } from './google-sheet.ts'
import { importRoadmap, parseRoadmap, previewRoadmap } from './roadmap.ts'
import * as S from './schemas.ts'
import {
  ApiError, asTemplate, athleteRow, createNextPayment, getMoves, getPayments, getWeek, getWorkouts, insertWorkout, isPublished,
  listAthletes, listExercises, notFound, notify, rowToAthlete, rowToExercise, saveWeekPlan, updateWorkout, withSheets,
} from './store.ts'

declare module 'fastify' {
  interface FastifyRequest { user: User }
}

/** Origines des applis Android (Capacitor). Les versions web sont servies par ce même serveur. */
const APP_ORIGINS = ['https://localhost', 'http://localhost:5173', 'http://localhost:5174']

const parse = <T extends z.ZodType>(schema: T, data: unknown): z.output<T> => {
  const r = schema.safeParse(data)
  if (r.success) return r.data
  const issue = r.error.issues[0]!
  throw new ApiError(400, issue.message.startsWith('Invalid') || issue.message.startsWith('Too') ? `Champ incorrect : ${issue.path.join(' › ')}` : issue.message)
}

export function buildApp(db: Db, opts: { logger?: boolean; http?: typeof fetch } = {}) {
  // Un seul relais de confiance : le proxy inverse du NAS. Au-delà, l'adresse annoncée pourrait être falsifiée.
  const app = Fastify({ logger: opts.logger ?? false, disableRequestLogging: true, trustProxy: (_addr, hop) => hop < 1, bodyLimit: 2 * 1024 * 1024 })
  app.register(cors, { origin: APP_ORIGINS, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] })
  app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024, files: 1 } })
  app.register(rateLimit, { global: true, max: 600, timeWindow: '1 minute' })

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof ApiError) return reply.code(err.status).send({ error: err.message, code: err.code })
    if (err.statusCode === 429) return reply.code(429).send({ error: 'Trop d’essais. Réessaie dans une minute.' })
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: 'Requête invalide' })
    app.log.error(err)
    return reply.code(500).send({ error: 'Erreur du serveur' })
  })
  app.addHook('onSend', async (_req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'no-referrer').header('X-Frame-Options', 'DENY')
  })

  const strict = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }

  app.register(async pub => {
    pub.get('/api/health', async () => ({ ok: true }))
    pub.get('/paiement/retour', async (_req, reply) => reply.type('text/html; charset=utf-8').send(RETURN_PAGE))
    pub.post('/api/login', strict, async req => {
      const b = parse(S.login, req.body)
      const u = db.get('SELECT * FROM users WHERE email = ? AND active = 1', b.email.trim())
      if (!(await checkPassword(b.password, u?.password)) || !u) throw new ApiError(401, 'E-mail ou mot de passe incorrect')
      return { token: issueToken(db, u.id), user: { id: u.id, role: u.role, name: u.name, email: u.email } }
    })
    pub.post('/api/activate', strict, async req => {
      const b = parse(S.activate, req.body)
      const u = db.get('SELECT * FROM users WHERE email = ? AND active = 1 AND code_hash = ? AND code_expires > ?',
        b.email.trim(), sha(normalizeCode(b.code)), new Date().toISOString())
      if (!u) throw new ApiError(400, 'Code incorrect ou expiré. Demande un nouveau code à ton coach.')
      db.run('UPDATE users SET password = ?, code_hash = NULL, code_expires = NULL WHERE id = ?', await hashPassword(b.password), u.id)
      db.run('DELETE FROM tokens WHERE user_id = ?', u.id)
      return { token: issueToken(db, u.id), user: { id: u.id, role: u.role, name: u.name, email: u.email } }
    })
  })

  app.register(async api => {
    const bearer = (req: FastifyRequest) => req.headers.authorization?.replace(/^Bearer /, '') ?? ''
    api.addHook('onRequest', async req => {
      const user = userFromToken(db, bearer(req))
      if (!user) throw new ApiError(401, 'Session expirée, reconnecte-toi', 'auth')
      req.user = user
    })
    const coachOnly = async (req: FastifyRequest) => {
      if (req.user.role !== 'coach') throw new ApiError(403, 'Réservé au coach')
    }
    const athleteOnly = async (req: FastifyRequest) => {
      if (req.user.role !== 'athlete') throw new ApiError(403, 'À remplir par l’athlète')
    }
    const params = (req: FastifyRequest) => req.params as Record<string, string>

    // --- Compte ---
    api.get('/api/me', async req => {
      if (req.user.role === 'coach') return { user: req.user, athlete: null }
      return { user: req.user, athlete: rowToAthlete(athleteRow(db, req.user.id)!, false) }
    })
    api.post('/api/logout', async req => { db.run('DELETE FROM tokens WHERE hash = ?', sha(bearer(req))); return { ok: true } })
    api.post('/api/password', strict, async req => {
      const b = parse(S.changePassword, req.body)
      const u = db.get('SELECT password FROM users WHERE id = ?', req.user.id)
      if (!(await checkPassword(b.current, u?.password))) throw new ApiError(400, 'Mot de passe actuel incorrect')
      db.run('UPDATE users SET password = ? WHERE id = ?', await hashPassword(b.password), req.user.id)
      db.run('DELETE FROM tokens WHERE user_id = ? AND hash <> ?', req.user.id, sha(bearer(req)))
      return { ok: true }
    })
    api.get('/api/notifications', async req =>
      db.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60', req.user.id)
        .map(n => ({ id: n.id, kind: n.kind, text: n.text, athleteId: n.athlete_id, workoutId: n.workout_id, at: n.at, read: !!n.read })))
    api.post('/api/notifications/read', async req => {
      db.run('UPDATE notifications SET read = 1 WHERE user_id = ?', req.user.id)
      return { ok: true }
    })

    api.post('/api/devices', async req => {
      db.run('INSERT OR REPLACE INTO push_devices (session, token) VALUES (?, ?)', sha(bearer(req)), parse(S.device, req.body).token)
      return { ok: true }
    })

    // --- Banque d'exercices : lecture et écriture réservées au coach.
    // L'athlète reçoit le contenu des exercices de ses séances, pas toute la banque.
    api.register(async bank => {
      bank.addHook('preHandler', coachOnly)
      bank.get('/api/exercises', async () => listExercises(db))
      bank.get('/api/exercises/:id', async req => {
        const row = db.get('SELECT * FROM exercises WHERE id = ?', parse(S.id, params(req).id))
        if (!row) throw notFound()
        return rowToExercise(row)
      })
      const save = (id: number | null, body: unknown) => {
        const { category, name, ...fields } = parse(S.exercise, body)
        const old = id == null ? undefined : db.get('SELECT data FROM exercises WHERE id = ?', id)
        const { sheet, sheetFile } = old ? JSON.parse(old.data) : {}
        const data = { ...fields, sheet: fields.sheet ?? sheet, sheetFile }
        const key = normalizeName(name)
        const clash = db.get('SELECT id, archived FROM exercises WHERE category = ? AND key = ?', category, key)
        if (clash && clash.id !== id) {
          if (!clash.archived) throw new ApiError(409, 'Un exercice porte déjà ce nom dans cette catégorie')
          db.run('DELETE FROM exercises WHERE id = ?', clash.id)
        }
        if (id == null) id = db.run('INSERT INTO exercises (category, name, key, data) VALUES (?, ?, ?, ?)', category, name, key, JSON.stringify(data)).id
        else if (!db.run('UPDATE exercises SET category = ?, name = ?, key = ?, data = ? WHERE id = ?', category, name, key, JSON.stringify(data), id).changes) throw notFound()
        return rowToExercise(db.get('SELECT * FROM exercises WHERE id = ?', id)!)
      }
      bank.post('/api/exercises', async req => save(null, req.body))
      bank.put('/api/exercises/:id', async req => save(parse(S.id, params(req).id), req.body))
      bank.delete('/api/exercises/:id', async req => {
        db.run('UPDATE exercises SET archived = 1 WHERE id = ?', parse(S.id, params(req).id))
        return { ok: true }
      })
      bank.post('/api/exercises/sheets', async req => {
        const { sheets } = parse(S.fiches, req.body)
        let saved = 0
        db.tx(() => { for (const s of sheets) saved += db.run("UPDATE exercises SET data = json_set(data, '$.sheet', ?) WHERE id = ?", s.sheet, s.id).changes })
        return { saved }
      })
      bank.post('/api/exercises/import', async req => {
        const file = await req.file()
        if (!file) throw new ApiError(400, 'Aucun fichier reçu')
        const data = await file.toBuffer()
        let list
        try { list = parseBank(data) } catch { throw new ApiError(400, 'Ce fichier n’est pas un classeur Excel lisible') }
        if (!list.length) throw new ApiError(400, 'Aucun exercice trouvé : les onglets attendus (RENFO, DOIGT, BRAS…) sont absents')
        return importBank(db, list)
      })
    })

    // --- Espace coach ---
    api.register(async coach => {
      coach.addHook('preHandler', coachOnly)
      coach.get('/api/athletes', async req => listAthletes(db, req.user.id))
      coach.post('/api/athletes', async req => {
        const b = parse(S.newAthlete, req.body)
        if (db.get('SELECT 1 AS x FROM users WHERE email = ?', b.email)) throw new ApiError(409, 'Cette adresse e-mail est déjà utilisée')
        const profile: AthleteProfile = { fields: {}, equipment: [], availability: [] }
        const synthesis: Synthesis = { strengths: '', priorities: '', nextCycle: '' }
        const id = db.tx(() => {
          const u = db.run("INSERT INTO users (role, name, email) VALUES ('athlete', ?, ?)", b.name, b.email)
          db.run('INSERT INTO athletes (user_id, coach_id, start_date, profile, synthesis) VALUES (?, ?, ?, ?, ?)',
            u.id, req.user.id, todayIso(), JSON.stringify(profile), JSON.stringify(synthesis))
          return u.id
        })
        return { athlete: rowToAthlete(athleteRow(db, id)!, true), code: issueCode(db, id) }
      })
      // L'appli reçoit le classeur puis l'importe comme un fichier Excel : un navigateur ne peut pas le demander lui-même à Google.
      coach.post('/api/google-sheet', strict, async (req, reply) =>
        reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(await downloadSheet(parse(S.googleSheet, req.body).link)))
      coach.get('/api/moves', async req => getMoves(db, "a.coach_id = ? AND m.status = 'pending'", req.user.id))
      coach.post('/api/moves/:id/decision', async req => {
        const { accept } = parse(S.moveDecision, req.body)
        const m = getMoves(db, 'a.coach_id = ? AND m.id = ?', req.user.id, parse(S.id, params(req).id))[0]
        if (!m) throw notFound()
        if (m.status !== 'pending') throw new ApiError(409, 'Cette demande a déjà été traitée')
        db.tx(() => {
          db.run('UPDATE moves SET status = ? WHERE id = ?', accept ? 'accepted' : 'refused', m.id)
          if (accept) db.run('UPDATE workouts SET date = ?, slot = ? WHERE id = ?', m.toDate, m.toSlot, m.workoutId)
          notify(db, m.athleteId, 'move', accept
            ? `« ${m.workoutTitle} » est déplacée au ${formatLong(m.toDate)}.`
            : `Ta demande de déplacement de « ${m.workoutTitle} » n’a pas été retenue : la séance reste au ${formatLong(m.fromDate)}.`, { workoutId: m.workoutId })
        })
        return { ok: true }
      })
      coach.get('/api/payments', async req => getPayments(db, 'a.coach_id = ?', req.user.id))
      coach.get('/api/payments/online', async req => getSettings(db, req.user.id))
      coach.put('/api/payments/online', strict, async req => saveSettings(db, opts.http, req.user.id, parse(S.onlinePayments, req.body)))
      coach.delete('/api/payments/online', async req => { await removeKey(db, opts.http, req.user.id); return { ok: true } })
      coach.get('/api/dashboard', async req => dashboard(db, req.user.id))
    })

    // --- Données d'un athlète : lui-même, ou son coach ---
    api.register(async one => {
      const aid = (req: FastifyRequest) => Number(params(req).aid)
      const coachOf = (athleteId: number) => db.get('SELECT coach_id FROM athletes WHERE user_id = ?', athleteId)!.coach_id as number

      one.addHook('preHandler', async req => {
        const id = aid(req)
        const a = Number.isInteger(id) ? db.get('SELECT coach_id FROM athletes WHERE user_id = ?', id) : undefined
        const allowed = a && (req.user.role === 'coach' ? a.coach_id === req.user.id : req.user.id === id)
        if (!allowed) throw notFound()
      })
      /** Le coach peut suspendre l'accès au programme ; profil, messages et règlements restent ouverts. */
      const planning = async (req: FastifyRequest) => {
        if (req.user.role === 'athlete' && db.get('SELECT access FROM athletes WHERE user_id = ?', req.user.id)!.access === 'limited') {
          throw new ApiError(403, 'L’accès à ton programme est suspendu. Contacte ton coach.', 'limited')
        }
      }
      /** Une séance n'existe pour l'athlète que si sa semaine est publiée. */
      const workoutOf = (req: FastifyRequest, wid = params(req).wid) => {
        const w = getWorkouts(db, 'w.id = ? AND w.athlete_id = ?', parse(S.id, wid), aid(req))[0]
        if (!w || (req.user.role === 'athlete' && !isPublished(db, w.athleteId, w.date))) throw notFound()
        return withSheets(db, w)
      }

      one.get('/', async req => rowToAthlete(athleteRow(db, aid(req))!, req.user.role === 'coach'))
      one.patch('/', { preHandler: coachOnly }, async req => {
        const b = parse(S.patchAthlete, req.body)
        const id = aid(req)
        if (b.email && db.get('SELECT 1 AS x FROM users WHERE email = ? AND id <> ?', b.email, id)) throw new ApiError(409, 'Cette adresse e-mail est déjà utilisée')
        if (b.payMethods !== undefined) await closeOpen(db, opts.http, 'a.user_id', id)
        db.tx(() => {
          const set = (table: string, key: string, col: string, v: string | number | undefined) =>
            v !== undefined && db.run(`UPDATE ${table} SET ${col} = ? WHERE ${key} = ?`, v, id)
          set('users', 'id', 'name', b.name)
          set('users', 'id', 'email', b.email)
          set('users', 'id', 'active', b.active === undefined ? undefined : Number(b.active))
          set('athletes', 'user_id', 'access', b.access)
          set('athletes', 'user_id', 'start_date', b.startDate)
          set('athletes', 'user_id', 'coach_notes', b.coachNotes)
          set('athletes', 'user_id', 'plan', b.plan)
          set('athletes', 'user_id', 'price_cents', b.priceCents)
          if (b.payMethods !== undefined) db.run('UPDATE athletes SET pay_methods = ? WHERE user_id = ?', b.payMethods && JSON.stringify(b.payMethods), id)
          set('athletes', 'user_id', 'synthesis', b.synthesis && JSON.stringify(b.synthesis))
        })
        return rowToAthlete(athleteRow(db, id)!, true)
      })
      /** Suppression définitive : tout ce qui concerne l'athlète part avec son compte. Pour le garder, le coach l'archive (active = false). */
      one.delete('/', { preHandler: coachOnly }, async req => {
        const id = aid(req)
        await settleBeforeDelete(db, opts.http, id)
        db.tx(() => {
          // Les notifications du coach nomment l'athlète et ne sont pas liées à son compte par la base.
          db.run('DELETE FROM notifications WHERE athlete_id = ?', id)
          db.run("DELETE FROM users WHERE id = ? AND role = 'athlete'", id)
        })
        return { ok: true }
      })
      one.post('/code', { preHandler: coachOnly }, async req => ({ code: issueCode(db, aid(req)) }))
      one.put('/profile', async req => {
        db.run('UPDATE athletes SET profile = ? WHERE user_id = ?', JSON.stringify(parse(S.profile, req.body)), aid(req))
        return { ok: true }
      })

      // Reprise d'une feuille de route Excel : d'abord un aperçu, puis le même fichier avec les choix du coach
      const roadmap = async (req: FastifyRequest) => {
        const file = await req.file()
        if (!file) throw new ApiError(400, 'Aucun fichier reçu')
        const data = await file.toBuffer()
        const field = file.fields.choices
        const choices = field && 'value' in field ? String(field.value) : '{}'
        let r
        try { r = parseRoadmap(data, todayIso()) } catch (e) { app.log.warn(e); throw new ApiError(400, 'Ce fichier n’est pas un classeur Excel lisible') }
        if (!r) throw new ApiError(400, 'Ce classeur n’est pas une feuille de route : les onglets attendus (ATHLETE, PLANNIF, S1…) sont absents')
        return { r, choices }
      }
      one.post('/roadmap/preview', { preHandler: coachOnly }, async req => {
        const { r } = await roadmap(req)
        return previewRoadmap(db, aid(req), db.get('SELECT name FROM users WHERE id = ?', aid(req))!.name, r)
      })
      one.post('/roadmap/import', { preHandler: coachOnly }, async req => {
        const { r, choices } = await roadmap(req)
        let json: unknown
        try { json = JSON.parse(choices) } catch { throw new ApiError(400, 'Requête invalide') }
        return importRoadmap(db, aid(req), r, parse(S.roadmapChoices, json))
      })

      // Semaines : deux moitiés, deux auteurs
      one.get('/weeks', { preHandler: planning }, async req => {
        const { from, to } = parse(S.range, req.query)
        const weeks = []
        for (let m = mondayOf(from), n = 0; m <= to && n < 60; m = addDays(m, 7), n++) {
          const w = getWeek(db, aid(req), m)
          if (req.user.role === 'athlete' && !w.plan.published) {
            // Brouillon : l'athlète sait seulement que la semaine n'est pas prête.
            w.plan = { ...w.plan, instructions: '', vigilance: '', review: '', focus: '', dominants: Array(7).fill('') }
          }
          weeks.push(w)
        }
        return weeks
      })
      one.put('/weeks/:monday', { preHandler: coachOnly }, async req => {
        const m = parse(S.monday, params(req).monday)
        const plan = parse(S.weekPlan, req.body)
        const before = isPublished(db, aid(req), m)
        saveWeekPlan(db, aid(req), m, plan)
        if (plan.published && !before) notify(db, aid(req), 'week', `Ton programme de la semaine du ${formatDate(m)} est disponible.`)
        return { ok: true }
      })
      one.put('/weeks/:monday/checkin', { preHandler: [athleteOnly, planning] }, async req => {
        db.run('INSERT INTO week_checkins VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET data = excluded.data',
          aid(req), parse(S.monday, params(req).monday), JSON.stringify(parse(S.checkin, req.body)))
        return { ok: true }
      })
      one.post('/weeks/:monday/duplicate', { preHandler: coachOnly }, async req => {
        const from = parse(S.monday, params(req).monday)
        const { to, count } = parse(S.duplicateWeeks, req.body)
        const id = aid(req)
        const gap = (Date.parse(to) - Date.parse(from)) / 86_400_000
        const end = addDays(from, count * 7 - 1)
        if (Math.abs(gap) < count * 7) throw new ApiError(400, 'La copie chevaucherait les semaines d’origine')
        const source = getWorkouts(db, 'w.athlete_id = ? AND w.date BETWEEN ? AND ?', id, from, end)
        if (!source.length) throw new ApiError(400, 'Aucune séance à copier')
        db.tx(() => {
          for (const w of source) insertWorkout(db, id, asTemplate(w, addDays(w.date, gap)))
          for (let i = 0; i < count; i++) {
            const target = addDays(to, i * 7)
            if (db.get('SELECT 1 AS x FROM week_plans WHERE athlete_id = ? AND monday = ?', id, target)) continue
            const { plan } = getWeek(db, id, addDays(from, i * 7))
            saveWeekPlan(db, id, target, { ...plan, published: false, milestone: '', review: '' })
          }
        })
        return { copied: source.length }
      })

      // Séances
      one.get('/workouts', { preHandler: planning }, async req => {
        const { from, to } = parse(S.range, req.query)
        const list = getWorkouts(db, 'w.athlete_id = ? AND w.date BETWEEN ? AND ?', aid(req), from, to)
        if (req.user.role === 'coach') return list
        const visible = new Set(db.all('SELECT monday FROM week_plans WHERE athlete_id = ? AND published = 1', aid(req)).map(r => r.monday))
        return list.filter(w => visible.has(mondayOf(w.date)))
      })
      one.get('/workouts/:wid', { preHandler: planning }, async req => workoutOf(req))
      const changed = (athleteId: number, date: string, text: string, workoutId?: number) => {
        if (!isPublished(db, athleteId, date)) return
        // Plusieurs retouches d'affilée ne laissent qu'une notification non lue par séance.
        if (workoutId) db.run("DELETE FROM notifications WHERE user_id = ? AND kind = 'workout' AND workout_id = ? AND read = 0", athleteId, workoutId)
        notify(db, athleteId, 'workout', text, { workoutId })
      }
      one.post('/workouts', { preHandler: coachOnly }, async req => {
        const b = parse(S.workout, req.body)
        const id = db.tx(() => insertWorkout(db, aid(req), b))
        changed(aid(req), b.date, `Nouvelle séance « ${b.title} » le ${formatLong(b.date)}.`, id)
        return workoutOf(req, String(id))
      })
      one.put('/workouts/:wid', { preHandler: coachOnly }, async req => {
        const w = workoutOf(req)
        const b = parse(S.workout, req.body)
        db.tx(() => updateWorkout(db, w.id, b))
        changed(aid(req), b.date, `Ton coach a modifié « ${b.title} » (${formatLong(b.date)}).`, w.id)
        return workoutOf(req)
      })
      one.post('/workouts/:wid/move', { preHandler: coachOnly }, async req => {
        const w = workoutOf(req)
        const b = parse(S.move, req.body)
        db.run('UPDATE workouts SET date = ?, slot = ? WHERE id = ?', b.date, b.slot, w.id)
        if (b.date !== w.date) changed(aid(req), b.date, `« ${w.title} » est déplacée au ${formatLong(b.date)}.`, w.id)
        return { ok: true }
      })
      one.post('/workouts/:wid/duplicate', { preHandler: coachOnly }, async req => {
        const w = workoutOf(req)
        const b = parse(S.duplicate, req.body)
        const target = b.athleteId ?? w.athleteId
        if (!db.get('SELECT 1 AS x FROM athletes WHERE user_id = ? AND coach_id = ?', target, req.user.id)) throw notFound()
        const id = db.tx(() => insertWorkout(db, target, { ...asTemplate(w, b.date), slot: b.slot }))
        changed(target, b.date, `Nouvelle séance « ${w.title} » le ${formatLong(b.date)}.`, id)
        return { id }
      })
      one.post('/workouts/:wid/items/:iid/move', { preHandler: coachOnly }, async req => {
        const from = workoutOf(req)
        const to = workoutOf(req, String(parse(S.moveItem, req.body).workoutId))
        const item = from.items.find(i => i.id === Number(params(req).iid))
        if (!item) throw notFound()
        if (item.feedback) throw new ApiError(409, 'L’athlète a déjà rempli cet exercice')
        db.run('UPDATE items SET workout_id = ?, position = (SELECT COALESCE(MAX(position), -1) + 1 FROM items WHERE workout_id = ?) WHERE id = ?', to.id, to.id, item.id)
        changed(to.athleteId, to.date, `« ${item.name} » passe dans la séance « ${to.title} » (${formatLong(to.date)}).`, to.id)
        return { ok: true }
      })
      one.delete('/workouts/:wid', { preHandler: coachOnly }, async req => {
        const w = workoutOf(req)
        if (w.feedback || w.items.some(i => i.feedback)) throw new ApiError(409, 'L’athlète a déjà rempli cette séance : elle fait partie de son historique.')
        db.run('DELETE FROM workouts WHERE id = ?', w.id)
        changed(aid(req), w.date, `« ${w.title} » du ${formatLong(w.date)} est retirée du programme.`)
        return { ok: true }
      })

      // Retours : écrits par l'athlète uniquement, dans leurs propres tables
      one.put('/workouts/:wid/feedback', { preHandler: [athleteOnly, planning] }, async req => {
        const w = workoutOf(req)
        const b = parse(S.feedback, req.body)
        const known = new Set(w.items.map(i => i.id))
        db.tx(() => {
          for (const [itemId, fb] of Object.entries(b.items)) {
            // Une ligne retirée entre-temps par le coach ne doit pas faire perdre le reste du retour.
            if (known.has(Number(itemId))) db.run('INSERT INTO item_feedback VALUES (?, ?) ON CONFLICT DO UPDATE SET data = excluded.data', Number(itemId), JSON.stringify(fb))
          }
          if (b.workout) {
            db.run('INSERT INTO workout_feedback (workout_id, data, at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET data = excluded.data, at = excluded.at, seen = 0',
              w.id, JSON.stringify(b.workout), new Date().toISOString())
            if (!w.feedback) notify(db, coachOf(w.athleteId), 'feedback', `${req.user.name} : « ${w.title} » ${STATUSES[b.workout.status].toLowerCase()}.`, { athleteId: w.athleteId, workoutId: w.id })
          }
        })
        return workoutOf(req)
      })
      one.post('/workouts/:wid/seen', { preHandler: coachOnly }, async req => {
        db.run('UPDATE workout_feedback SET seen = 1 WHERE workout_id = ?', workoutOf(req).id)
        return { ok: true }
      })
      one.put('/workouts/:wid/items/:iid/comment', { preHandler: coachOnly }, async req => {
        const w = workoutOf(req)
        const item = w.items.find(i => i.id === Number(params(req).iid))
        if (!item) throw notFound()
        const { text } = parse(S.comment, req.body)
        db.run("UPDATE items SET data = json_set(data, '$.coachComment', ?) WHERE id = ?", text, item.id)
        if (text && text !== item.coachComment) changed(w.athleteId, w.date, `Ton coach a commenté « ${item.name} » (${w.title}).`, w.id)
        return { ok: true }
      })

      // Demandes de déplacement
      one.get('/moves', { preHandler: planning }, async req => getMoves(db, 'w.athlete_id = ?', aid(req)))
      one.post('/moves', { preHandler: [athleteOnly, planning] }, async req => {
        const b = parse(S.moveRequest, req.body)
        const w = workoutOf(req, String(b.workoutId))
        if (w.feedback) throw new ApiError(409, 'Cette séance est déjà renseignée')
        db.tx(() => {
          db.run("DELETE FROM moves WHERE workout_id = ? AND status = 'pending'", w.id)
          db.run('INSERT INTO moves (workout_id, from_date, to_date, to_slot, reason) VALUES (?, ?, ?, ?, ?)', w.id, w.date, b.toDate, b.toSlot, b.reason)
          notify(db, coachOf(w.athleteId), 'move', `${req.user.name} propose de déplacer « ${w.title} » au ${formatLong(b.toDate)}.`, { athleteId: w.athleteId, workoutId: w.id })
        })
        return { ok: true }
      })

      // Agenda
      one.get('/events', async req =>
        db.all('SELECT * FROM events WHERE athlete_id = ? ORDER BY start', aid(req)).map(r => ({ id: r.id, start: r.start, end: r.end, ...JSON.parse(r.data) })))
      const splitEvent = (body: unknown) => { const { start, end, ...data } = parse(S.event, body); return [start, end, JSON.stringify(data)] as const }
      one.post('/events', async req => ({ id: db.run('INSERT INTO events (start, end, data, athlete_id) VALUES (?, ?, ?, ?)', ...splitEvent(req.body), aid(req)).id }))
      one.put('/events/:id', async req => {
        if (!db.run('UPDATE events SET start = ?, end = ?, data = ? WHERE id = ? AND athlete_id = ?', ...splitEvent(req.body), parse(S.id, params(req).id), aid(req)).changes) throw notFound()
        return { ok: true }
      })
      one.delete('/events/:id', async req => { db.run('DELETE FROM events WHERE id = ? AND athlete_id = ?', parse(S.id, params(req).id), aid(req)); return { ok: true } })

      // Tests
      one.get('/tests', async req =>
        db.all('SELECT * FROM tests WHERE athlete_id = ? ORDER BY date, id', aid(req)).map(r => ({ id: r.id, date: r.date, ...JSON.parse(r.data) })))
      const splitTest = (body: unknown) => { const { date, ...data } = parse(S.test, body); return [date, JSON.stringify(data)] as const }
      one.post('/tests', async req => {
        const { id } = db.run('INSERT INTO tests (date, data, athlete_id) VALUES (?, ?, ?)', ...splitTest(req.body), aid(req))
        if (req.user.role === 'athlete') notify(db, coachOf(aid(req)), 'test', `${req.user.name} a enregistré un bilan de tests.`, { athleteId: aid(req) })
        return { id }
      })
      one.put('/tests/:id', async req => {
        if (!db.run('UPDATE tests SET date = ?, data = ? WHERE id = ? AND athlete_id = ?', ...splitTest(req.body), parse(S.id, params(req).id), aid(req)).changes) throw notFound()
        return { ok: true }
      })
      one.delete('/tests/:id', { preHandler: coachOnly }, async req => { db.run('DELETE FROM tests WHERE id = ? AND athlete_id = ?', parse(S.id, params(req).id), aid(req)); return { ok: true } })

      // Messagerie
      one.get('/messages', async req => db.all(
        `SELECT m.*, u.name, w.title FROM messages m JOIN users u ON u.id = m.sender_id LEFT JOIN workouts w ON w.id = m.workout_id
         WHERE m.athlete_id = ? ORDER BY m.id DESC LIMIT 200`, aid(req)).reverse().map(m => ({
        id: m.id, athleteId: m.athlete_id, senderId: m.sender_id, senderName: m.name, workoutId: m.workout_id, workoutTitle: m.title, text: m.text, at: m.at,
      })))
      one.post('/messages', async req => {
        const b = parse(S.message, req.body)
        if (b.workoutId) workoutOf(req, String(b.workoutId))
        db.run('INSERT INTO messages (athlete_id, sender_id, workout_id, text, at) VALUES (?, ?, ?, ?, ?)', aid(req), req.user.id, b.workoutId, b.text, new Date().toISOString())
        const to = req.user.role === 'coach' ? aid(req) : coachOf(aid(req))
        notify(db, to, 'message', `${req.user.name} : ${b.text.length > 120 ? `${b.text.slice(0, 117)}…` : b.text}`, { athleteId: aid(req) })
        return { ok: true }
      })

      // Règlements
      one.get('/payments', async req => {
        // De retour de la page de paiement, l'athlète doit voir le nouvel état tout de suite.
        await syncCheckouts(db, opts.http, aid(req)).catch(e => app.log.error(e))
        return getPayments(db, 'p.athlete_id = ?', aid(req))
      })
      one.post('/payments/:id/checkout', { ...strict, preHandler: athleteOnly }, async req => {
        const { native } = parse(S.checkout, req.body)
        const id = parse(S.id, params(req).id)
        if (!db.get('SELECT 1 AS x FROM payments WHERE id = ? AND athlete_id = ?', id, aid(req))) throw notFound()
        const stripe = stripeOf(db, aid(req), opts.http)
        if (!stripe) throw new ApiError(409, 'Le paiement en ligne n’est pas activé. Vois avec ton coach.')
        const local = /^localhost(:|$)/.test(req.host)
        return openCheckout(db, stripe, id, req.user.email, `${local ? 'http' : 'https'}://${req.host}${native ? '/paiement/retour' : '/app/#/compte/reglements'}`)
      })
      /** Avant de changer un règlement, ferme sa page de paiement : l'athlète ne doit pas pouvoir payer l'ancien montant ou payer deux fois. */
      const change = <T>(athleteId: number, id: number, fn: () => T) => exclusive(db, id, async () => {
        const stripe = stripeOf(db, athleteId, opts.http)
        if (stripe) await closeCheckout(db, stripe, id)
        return fn()
      })
      const paid = (p: z.output<typeof S.payment>) => (p.status === 'paid' ? (p.paidAt ?? todayIso()) : null)
      one.post('/payments', { preHandler: coachOnly }, async req => {
        const b = parse(S.payment, req.body)
        db.tx(() => {
          db.run('INSERT INTO payments (athlete_id, label, amount_cents, due, status, paid_at) VALUES (?, ?, ?, ?, ?, ?)', aid(req), b.label, b.amountCents, b.due, b.status, paid(b))
          if (b.status === 'paid') createNextPayment(db, { athlete_id: aid(req), due: b.due })
        })
        return { ok: true }
      })
      one.put('/payments/:id', { preHandler: coachOnly }, async req => {
        const b = parse(S.payment, req.body)
        const id = parse(S.id, params(req).id)
        const find = () => db.get('SELECT * FROM payments WHERE id = ? AND athlete_id = ?', id, aid(req))
        const seen = find()
        if (!seen) throw notFound()
        return change(aid(req), id, () => {
          const old = find()
          if (!old) throw notFound()
          if (old.checkout_state === 'paid' && seen.checkout_state !== 'paid') throw new ApiError(409, 'L’athlète vient de payer en ligne. Recharge ses règlements.')
          db.tx(() => {
            db.run('UPDATE payments SET label = ?, amount_cents = ?, due = ?, status = ?, paid_at = ? WHERE id = ?', b.label, b.amountCents, b.due, b.status, paid(b), old.id)
            if (b.status === 'paid' && old.status !== 'paid') {
              notify(db, aid(req), 'payment', `Règlement « ${b.label} » reçu, merci !`)
              createNextPayment(db, { athlete_id: aid(req), due: b.due })
            }
          })
          return { ok: true }
        })
      })
      one.delete('/payments/:id', { preHandler: coachOnly }, async req => {
        const id = parse(S.id, params(req).id)
        const find = () => db.get('SELECT checkout_state FROM payments WHERE id = ? AND athlete_id = ?', id, aid(req))
        if (!find()) throw notFound()
        return change(aid(req), id, () => {
          if (find()?.checkout_state) throw new ApiError(409, 'Ce règlement a été payé en ligne : garde-le dans l’historique.')
          db.run('DELETE FROM payments WHERE id = ?', id)
          return { ok: true }
        })
      })
    }, { prefix: '/api/athletes/:aid' })
  })

  return app
}

function dashboard(db: Db, coachId: number): Dashboard {
  const today = todayIso()
  const monday = mondayOf(today)
  const athletes = new Map(listAthletes(db, coachId).filter(a => a.active).map(a => [a.id, a.name]))
  const ids = JSON.stringify([...athletes.keys()])
  const recent = getWorkouts(db, 'w.athlete_id IN (SELECT value FROM json_each(?)) AND w.date BETWEEN ? AND ?', ids, addDays(today, -21), addDays(monday, 13))
  const published = new Set(db.all('SELECT athlete_id, monday FROM week_plans WHERE published = 1').map(r => `${r.athlete_id}|${r.monday}`))
  const visible = recent.filter(w => published.has(`${w.athleteId}|${mondayOf(w.date)}`))
  const ref = (w: (typeof recent)[number]) => ({ athleteId: w.athleteId, athleteName: athletes.get(w.athleteId)!, workoutId: w.id })
  const payments = getPayments(db, 'a.coach_id = ?', coachId)
  const sum = (list: typeof payments) => list.reduce((t, p) => t + p.amountCents, 0)

  const unpublished: Dashboard['unpublished'] = []
  for (const [athleteId, athleteName] of athletes) {
    for (const m of [monday, addDays(monday, 7)]) {
      if (!published.has(`${athleteId}|${m}`)) unpublished.push({ athleteId, athleteName, monday: m, workouts: recent.filter(w => w.athleteId === athleteId && mondayOf(w.date) === m).length })
    }
  }
  return {
    today: visible.filter(w => w.date === today).map(w => ({ ...ref(w), title: w.title, slot: w.slot, status: w.feedback?.status ?? null })),
    toReview: recent.filter(w => w.feedback && !w.feedback.seen)
      .map(w => ({ ...ref(w), title: w.title, date: w.date, rpe: w.feedback!.rpe, fatigue: w.feedback!.fatigue, pain: w.feedback!.pain })),
    moves: getMoves(db, "a.coach_id = ? AND m.status = 'pending'", coachId),
    tired: recent.filter(w => w.feedback && w.date >= addDays(today, -7) && (w.feedback.fatigue === 'Élevée' || w.feedback.muscleFatigue === 'Élevée' || w.feedback.pain))
      .map(w => ({ ...ref(w), date: w.date, reason: w.feedback!.pain ? `Gêne : ${w.feedback!.pain}` : 'Fatigue élevée' })),
    late: visible.filter(w => w.date < today && w.date >= addDays(today, -14) && !w.feedback).map(w => ({ ...ref(w), title: w.title, date: w.date })),
    unpublished,
    payments: payments.filter(p => p.status === 'overdue' || p.status === 'check' || (p.status === 'pending' && p.due <= addDays(today, 14))),
    finance: {
      activeAthletes: athletes.size,
      receivedMonthCents: sum(payments.filter(p => p.status === 'paid' && p.paidAt?.slice(0, 7) === today.slice(0, 7))),
      pendingCents: sum(payments.filter(p => p.status === 'pending' || p.status === 'check')),
      overdueCents: sum(payments.filter(p => p.status === 'overdue')),
    },
  }
}
