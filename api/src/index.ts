// ESM
import Fastify from 'fastify'

const fastify = Fastify({
  logger: true
})

fastify.get('/health', async () => ({ status: 'ok' }))

fastify.listen({ port: 3001, host: '0.0.0.0' }, (err, address)  => {
  if (err) {
    fastify.log.error(err)
    process.exit(1)
  }
})