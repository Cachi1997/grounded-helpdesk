import Fastify from 'fastify'
import { pool } from './db.js'

const fastify = Fastify({
  logger: true,
})

fastify.get('/health', async () => ({ status: 'ok' }))
fastify.get('/health/db', async () => {
  await pool.query('SELECT 1')
  return { db: 'ok' }
})

fastify.listen({ port: 3001, host: '0.0.0.0' }, (err, address) => {
  if (err) {
    fastify.log.error(err)
    process.exit(1)
  }
})
