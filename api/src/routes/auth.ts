import type {
  FastifyInstance,
  FastifyPluginAsync,
  FastifyRequest,
} from 'fastify'
import {
  getSessionAgent,
  login,
  logout,
  TooManyAttemptsError,
  type Agent,
  type Session,
} from '../services/auth.js'

declare module 'fastify' {
  interface FastifyRequest {
    // The logged-in agent. Set on every route that is not public.
    agent: Agent | null
  }
  interface FastifyContextConfig {
    // Routes anyone can call without logging in, like submitting a complaint.
    public?: boolean
  }
}

// Reads the token from an "Authorization: Bearer <token>" header.
function bearerToken(req: FastifyRequest): string | null {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ')
  return scheme === 'Bearer' && token ? token : null
}

// Every route requires a logged-in agent unless it says { public: true } in
// its config. Closed by default: a new route that forgets to choose stays
// protected instead of open.
//
// Added straight to the root instance (not with register) so the hook covers
// the routes of every plugin registered after it.
export function addAuthentication(fastify: FastifyInstance) {
  fastify.decorateRequest('agent', null)

  fastify.addHook('onRequest', async (req, reply) => {
    if (req.routeOptions.config.public) return

    const token = bearerToken(req)
    const agent = token ? await getSessionAgent(token) : null
    if (!agent) {
      return reply.code(401).send({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Log in to continue',
      })
    }
    req.agent = agent
  })
}

// For handlers of protected routes, where the hook already guaranteed an
// agent.
export function currentAgent(req: FastifyRequest): Agent {
  if (!req.agent) throw new Error(`${req.url} is not a protected route`)
  return req.agent
}

export const authRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post<{ Body: { email: string; password: string } }>(
    '/auth/login',
    {
      config: { public: true },
      schema: {
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', minLength: 1 },
            password: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    async (req, reply) => {
      let session: Session | null
      try {
        session = await login(req.body.email, req.body.password)
      } catch (error) {
        if (error instanceof TooManyAttemptsError) {
          const minutes = Math.ceil(error.retryAfterSeconds / 60)
          // 429 Too Many Requests. Retry-After is the standard header for
          // "try again in this many seconds".
          return reply
            .code(429)
            .header('Retry-After', String(error.retryAfterSeconds))
            .send({
              statusCode: 429,
              error: 'Too Many Requests',
              message: `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
            })
        }
        throw error
      }
      if (!session) {
        // Same answer for an unknown email and a wrong password.
        return reply.code(401).send({
          statusCode: 401,
          error: 'Unauthorized',
          message: 'Wrong email or password',
        })
      }
      return session
    },
  )

  fastify.post('/auth/logout', async (req, reply) => {
    await logout(bearerToken(req)!)
    return reply.code(204).send()
  })

  // Who the token belongs to. The web app uses it to show the agent's name.
  fastify.get('/auth/me', async (req) => currentAgent(req))
}
