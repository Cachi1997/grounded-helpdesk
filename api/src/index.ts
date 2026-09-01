import Fastify from 'fastify'
import { pool } from './db.js'
import { createVoyageEmbeddingProvider } from './services/embeddings.js'
import { ingestDocument } from './services/ingestion.js'

const fastify = Fastify({
  logger: true,
})

const voyageKey = process.env.VOYAGE_API_KEY
if (!voyageKey) {
  throw new Error('VOYAGE_API_KEY is not set')
}
const voyage = createVoyageEmbeddingProvider(voyageKey)

fastify.get('/health', async () => ({ status: 'ok' }))
fastify.get('/health/db', async () => {
  await pool.query('SELECT 1')
  return { db: 'ok' }
})

fastify.post<{ Body: { title: string; text: string } }>(
  '/documents',
  {
    schema: {
      body: {
        type: 'object',
        required: ['title', 'text'],
        properties: {
          title: { type: 'string', minLength: 1 },
          text: { type: 'string', minLength: 1 },
        },
      },
    },
  },
  async (req, reply) => {
    const { title, text } = req.body
    const documentId = await ingestDocument(voyage, title, text)
    return reply.code(201).send({ id: documentId })
  },
)

fastify.listen({ port: 3001, host: '0.0.0.0' }, (err, address) => {
  if (err) {
    fastify.log.error(err)
    process.exit(1)
  }
})
