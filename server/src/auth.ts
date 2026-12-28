import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { Role, User } from '@cruxplan/shared'
import type { Db } from './db.ts'

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>
const TOKEN_DAYS = 180
const CODE_DAYS = 14

export const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await scryptAsync(pw, salt, 32)).toString('hex')}`
}

const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(32)}`

/** Fait toujours le calcul, même sans compte, pour ne pas révéler par le temps de réponse quels e-mails existent. */
export async function checkPassword(pw: string, stored: string | null | undefined): Promise<boolean> {
  const [salt, hash] = (stored ?? DUMMY).split(':') as [string, string]
  const got = await scryptAsync(pw, Buffer.from(salt, 'hex'), 32)
  return timingSafeEqual(got, Buffer.from(hash, 'hex')) && !!stored
}

export function issueToken(db: Db, userId: number): string {
  const token = randomBytes(32).toString('base64url')
  db.run('DELETE FROM tokens WHERE expires < ?', new Date().toISOString())
  db.run('INSERT INTO tokens (hash, user_id, expires) VALUES (?, ?, ?)', sha(token), userId, inDays(TOKEN_DAYS))
  return token
}

export function userFromToken(db: Db, token: string): User | null {
  const r = db.get(
    'SELECT u.id, u.role, u.name, u.email FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.hash = ? AND t.expires > ? AND u.active = 1',
    sha(token), new Date().toISOString())
  return r ? { id: r.id, role: r.role as Role, name: r.name, email: r.email } : null
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** Code à usage unique que le coach transmet à l'athlète pour créer (ou refaire) son mot de passe. */
export function issueCode(db: Db, userId: number): string {
  const code = Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
  db.run('UPDATE users SET code_hash = ?, code_expires = ? WHERE id = ?', sha(code), inDays(CODE_DAYS), userId)
  return `${code.slice(0, 5)}-${code.slice(5)}`
}

export const normalizeCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
