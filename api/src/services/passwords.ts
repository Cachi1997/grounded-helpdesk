import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  length: number,
) => Promise<Buffer>

const SALT_BYTES = 16
const KEY_BYTES = 64

// scrypt is built into Node and is slow on purpose: checking one password takes
// a few milliseconds, which is nothing for a login but makes guessing millions
// of passwords from a stolen table impractical.
//
// The stored value is "scrypt:<salt>:<hash>". The salt is random per password,
// so the same password never produces the same value twice.
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const hash = await scryptAsync(password, salt, KEY_BYTES)
  return `scrypt:${salt.toString('base64')}:${hash.toString('base64')}`
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [algorithm, salt, hash] = stored.split(':')
  if (algorithm !== 'scrypt' || !salt || !hash) return false

  const expected = Buffer.from(hash, 'base64')
  const actual = await scryptAsync(
    password,
    Buffer.from(salt, 'base64'),
    expected.length,
  )
  // Compares every byte even after a mismatch, so the time it takes does not
  // reveal how much of the hash was right.
  return timingSafeEqual(actual, expected)
}
