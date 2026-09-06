const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function login(email, password) {
  const user = await prisma.user.findUnique({ where: { email } });

 if (!user) {
    throw new Error('Identifiants invalides');
}

if (!user.isActive) {
    throw new Error('Compte désactivé');
}

const isValid = await bcrypt.compare(password, user.passwordHash);
  if (!isValid) {
    throw new Error('Identifiants invalides');
  }

  const result = {
    id: user.id,
    email: user.email,
    role: user.role,
  };

  // Si c'est un compte CLIENT, on inclut son clientId : indispensable pour que
  // le dashboard client puisse scoper toutes ses requêtes à ses propres données.
  if (user.role === 'CLIENT') {
    const client = await prisma.client.findUnique({ where: { userId: user.id } });
    if (client) {
      result.clientId = client.id;
    }
  }

  return result;
}

module.exports = { login };