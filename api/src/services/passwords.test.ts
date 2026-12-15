import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword } from './passwords.js'

describe('passwords', () => {
  it('accepts the password that was hashed', async () => {
    const stored = await hashPassword('correct horse battery')

    expect(await verifyPassword('correct horse battery', stored)).toBe(true)
  })

  it('rejects a different password', async () => {
    const stored = await hashPassword('correct horse battery')

    expect(await verifyPassword('correct horse batterz', stored)).toBe(false)
  })

  it('never stores the password itself', async () => {
    const stored = await hashPassword('correct horse battery')

    expect(stored).not.toContain('correct horse battery')
  })

  it('gives the same password a different hash each time', async () => {
    // Each hash uses a random salt, so two agents with the same password do
    // not end up with the same value in the table.
    const first = await hashPassword('correct horse battery')
    const second = await hashPassword('correct horse battery')

    expect(first).not.toBe(second)
  })

  it('rejects a stored value that is not a hash it made', async () => {
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false)
  })
})
