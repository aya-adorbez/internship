const { login } = require('../services/auth.service');

async function authRoutes(fastify, options) {
    fastify.post('/auth/login', {
  config: {
    rateLimit: {
      max: 5,               // 5 tentatives
      timeWindow: '1 minute',
    },
  },
}, async (request, reply) => {
    const { email, password } = request.body;

    if (!email || !password) {
      return reply.code(400).send({ error: 'Email et mot de passe requis' });
    }

  try {
      const user = await login(email, password);

      const token = fastify.jwt.sign(
        { id: user.id, email: user.email, role: user.role },
        { expiresIn: '8h' }
      );

      const { PrismaClient } = require('@prisma/client');
      const prisma = new PrismaClient();
      await prisma.auditLog.create({
        data: {
          userId: user.id,
          action: 'LOGIN_SUCCESS',
          details: { email: user.email, role: user.role },
          ipAddress: request.ip,
        },
      });

      return reply.send({ token, user });
    } catch (err) {
      await require('../config/prisma').auditLog.create({
        data: {
          action: 'LOGIN_FAILED',
          details: { email, reason: err.message },
          ipAddress: request.ip,
        },
      }).catch(() => {});
      return reply.code(401).send({ error: err.message });
    }
  });
}

module.exports = authRoutes;