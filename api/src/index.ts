import Fastify from 'fastify'
import { pool } from './db.js'
import { addAuthentication, authRoutes } from './routes/auth.js'
import { documentRoutes } from './routes/documents.js'
import { ticketRoutes } from './routes/tickets.js'
import { createProviders } from './providers.js'
import { answerQuestion } from './services/answering.js'
import { searchChunks } from './services/retrieval.js'

const fastify = Fastify({
  logger: true,
})

const { voyage, generator, reranker } = createProviders()

// From here on every route requires a logged-in agent, except the ones marked
// { public: true }.
addAuthentication(fastify)

fastify.get('/health', { config: { public: true } }, async () => ({
  status: 'ok',
}))
fastify.get('/health/db', { config: { public: true } }, async () => {
  await pool.query('SELECT 1')
  return { db: 'ok' }
})

fastify.post<{ Body: { question: string } }>(
  '/search',
  {
    schema: {
      body: {
        type: 'object',
        required: ['question'],
        properties: {
          question: { type: 'string', minLength: 1 },
        },
      },
    },
  },
  async (req, reply) => {
    const { question } = req.body
    const results = await searchChunks(voyage, question)
    return { results }
  },
)

fastify.post<{ Body: { question: string } }>(
  '/ask',
  {
    schema: {
      body: {
        type: 'object',
        required: ['question'],
        properties: {
          question: { type: 'string', minLength: 1 },
        },
      },
    },
  },
  async (req) => {
    const { question } = req.body
    return answerQuestion(voyage, generator, question, reranker)
  },
)

fastify.register(authRoutes)
// Documents are indexed by the worker too.
fastify.register(documentRoutes)
// Complaints are triaged by the worker (worker.ts), a separate process.
fastify.register(ticketRoutes)

fastify.listen({ port: 3001, host: '0.0.0.0' }, (err, address) => {
  if (err) {
    fastify.log.error(err)
    process.exit(1)
  }
})

// docker stop sends SIGTERM and Ctrl+C sends SIGINT. Finish the requests in
// flight and close the database connections before exiting, instead of
// cutting them off.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, async () => {
    await fastify.close()
    await pool.end()
    process.exit(0)
  })
}
