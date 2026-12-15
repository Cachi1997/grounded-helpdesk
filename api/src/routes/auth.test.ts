import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import { createAgent } from '../services/auth.js'
import { addAuthentication, authRoutes } from './auth.js'

const app = Fastify()
addAuthentication(app)
app.register(authRoutes)

const PASSWORD = 'a long test password'

async function logIn(email: string, password: string) {
  return app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { email, password },
  })
}

beforeAll(async () => {
  await app.ready()
})

beforeEach(async () => {
  await pool.query('TRUNCATE agents, sessions, failed_logins, tickets CASCADE')
  await createAgent('ana@example.test', 'Ana', PASSWORD)
})

afterAll(async () => {
  await app.close()
  await pool.end()
})

describe('auth routes', () => {
  it('logs in and returns a token that identifies the agent', async () => {
    const response = await logIn('ana@example.test', PASSWORD)

    expect(response.statusCode).toBe(200)
    const { token, agent } = response.json()
    expect(agent).toMatchObject({ email: 'ana@example.test', name: 'Ana' })

    const me = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: { authorization: `Bearer ${token}` },
    })
    expect(me.json()).toMatchObject({ name: 'Ana' })
  })

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrongPassword = await logIn('ana@example.test', 'not the password')
    const unknownEmail = await logIn('nobody@example.test', PASSWORD)

    expect(wrongPassword.statusCode).toBe(401)
    expect(unknownEmail.statusCode).toBe(401)
    expect(wrongPassword.json()).toEqual(unknownEmail.json())
  })

  it('answers 429 with Retry-After once an email is locked', async () => {
    for (let i = 0; i < 5; i++) {
      await logIn('ana@example.test', 'not the password')
    }

    const response = await logIn('ana@example.test', PASSWORD)

    expect(response.statusCode).toBe(429)
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0)
    expect(response.json().message).toBe(
      'Too many failed attempts. Try again in 15 minutes.',
    )
  })

  it('refuses /auth/me without a token', async () => {
    const response = await app.inject({ method: 'GET', url: '/auth/me' })

    expect(response.statusCode).toBe(401)
  })

  it('makes the token useless after logging out', async () => {
    const { token } = (await logIn('ana@example.test', PASSWORD)).json()
    const headers = { authorization: `Bearer ${token}` }

    const logout = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers,
    })
    const me = await app.inject({ method: 'GET', url: '/auth/me', headers })

    expect(logout.statusCode).toBe(204)
    expect(me.statusCode).toBe(401)
  })
})
