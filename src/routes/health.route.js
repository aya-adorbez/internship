const prisma = require('../config/prisma');

async function healthRoutes(fastify) {
  fastify.get('/health', async (request, reply) => {
    try {
      // Vérifie que la connexion PostgreSQL fonctionne
      await prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', database: 'connected', timestamp: new Date().toISOString() };
    } catch (err) {
      reply.code(503);
      return { status: 'error', database: 'disconnected', error: err.message };
    }
  });
}

module.exports = healthRoutes;
