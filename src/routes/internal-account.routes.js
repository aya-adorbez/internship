const bcrypt = require('bcryptjs');
const roleCheck = require('../middlewares/roleCheck.middleware');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function internalAccountRoutes(fastify, options) {
  const preHandler = roleCheck(['AGENT', 'ADMIN']);

  fastify.get('/internal/me', { preHandler }, async (request, reply) => {
    const user = await prisma.user.findUnique({
      where: { id: request.user.id },
      select: { id: true, email: true, role: true, createdAt: true },
    });
    return reply.send({ user });
  });

  fastify.post('/internal/change-password', { preHandler }, async (request, reply) => {
    const { currentPassword, newPassword } = request.body || {};
    if (!currentPassword || !newPassword) {
      return reply.code(400).send({ error: 'Requête invalide', message: 'currentPassword et newPassword requis' });
    }
    if (newPassword.length < 8) {
      return reply.code(400).send({ error: 'Requête invalide', message: 'Le nouveau mot de passe doit faire au moins 8 caractères' });
    }
    const user = await prisma.user.findUnique({ where: { id: request.user.id } });
    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) return reply.code(401).send({ error: 'Mot de passe actuel incorrect' });

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
    await prisma.auditLog.create({ data: { userId: user.id, action: 'PASSWORD_CHANGED_SELF' } });
    return reply.send({ message: 'Mot de passe modifié avec succès' });
  });

  fastify.get('/internal/login-activity', { preHandler }, async (request, reply) => {
    const logs = await prisma.auditLog.findMany({
      where: { userId: request.user.id, action: 'LOGIN_SUCCESS' },
      orderBy: { createdAt: 'desc' }, take: 10,
    });
    return reply.send({ logs });
  });
}

module.exports = internalAccountRoutes;