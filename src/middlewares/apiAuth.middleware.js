const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function apiAuthMiddleware(request, reply) {
  const authHeader = request.headers['authorization'];

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return reply.code(401).send({ error: 'Token manquant', message: 'Header Authorization requis (Bearer <token>)' });
  }

  const token = authHeader.replace('Bearer ', '').trim();

  // 1. Vérification du token
  const apiToken = await prisma.apiToken.findUnique({
    where: { token },
    include: { client: { include: { ips: true } } },
  });

  if (!apiToken || apiToken.isRevoked) {
    await prisma.auditLog.create({
      data: {
        action: 'FAILED_AUTH',
        details: { reason: 'Token invalide ou révoqué' },
        ipAddress: request.ip,
      },
    });
    return reply.code(401).send({ error: 'Non autorisé', message: 'Token invalide ou révoqué' });
  }

  const client = apiToken.client;

  // 2. Vérification du contrat actif
  if (!client.isActive || new Date() > client.contractEnd) {
    await prisma.auditLog.create({
      data: {
        userId: null,
        action: 'FAILED_AUTH',
        details: { reason: 'Contrat inactif ou expiré', clientId: client.id },
        ipAddress: request.ip,
      },
    });
    return reply.code(403).send({ error: 'Accès refusé', message: 'Contrat client inactif ou expiré' });
  }

  // 3. Vérification IP whitelist
function normalizeIp(ip) {
  return ip?.startsWith('::ffff:') ? ip.slice(7) : ip;
}
const requestIp = normalizeIp(request.ip);
const isIpAllowed = client.ips.some((ip) => normalizeIp(ip.ipAddress) === requestIp);
  if (!isIpAllowed) {
    await prisma.auditLog.create({
      data: {
        action: 'FAILED_IP',
        details: { reason: 'IP non autorisée', clientId: client.id, ip: request.ip },
        ipAddress: request.ip,
      },
    });
    return reply.code(403).send({ error: 'Accès refusé', message: `IP ${request.ip} non autorisée pour ce client` });
  }

  // 4. Mise à jour lastUsedAt (asynchrone, pas besoin d'attendre)
  prisma.apiToken.update({
    where: { id: apiToken.id },
    data: { lastUsedAt: new Date() },
  }).catch(() => {});

  // On attache le client à la requête pour l'utiliser dans la route
  // Traçabilité complète : on journalise aussi les accès réussis
   prisma.auditLog.create({
    data: {
      action: 'API_ACCESS',
      details: { clientId: client.id, route: request.url, method: request.method },
      ipAddress: request.ip,
    },
  });

  // On attache le client ET l'environnement du token (DEV/PROD) à la requête —
  // c'est ce qui permet à la route de recharge de piocher dans le bon pool de codes.
  request.client = client;
  request.tokenEnvironment = apiToken.environment;
}

module.exports = apiAuthMiddleware;