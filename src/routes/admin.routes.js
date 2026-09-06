const roleCheck = require('../middlewares/roleCheck.middleware');
const {
  createClient, listClients, getClientById, updateClient,
  addClientIp, removeClientIp, regenerateToken,
} = require('../services/client.service');
const { getSettings, updateSettings } = require('../services/settings.service');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function adminRoutes(fastify, options) {
  // ---------------------------------------------------------
  // Gestion des clients (ADMIN uniquement)
  // ---------------------------------------------------------

  // Point 10 : recherche via ?search=nomOuEmail
  fastify.get('/api/admin/clients', { preHandler: roleCheck(['ADMIN']) }, async (request, reply) => {
    const { search } = request.query;
    const clients = await listClients({ search });
    return reply.send({ clients });
  });

  fastify.post('/api/admin/clients', { preHandler: roleCheck(['ADMIN']) }, async (request, reply) => {
    const { email, companyName, contractStart, contractEnd, allowedIps, ceilings, clientType } = request.body; 
    if (!email || !companyName || !contractStart || !contractEnd) {
      return reply.code(400).send({
        error: 'Requête invalide',
        message: 'email, companyName, contractStart et contractEnd sont requis',
      });
    }

    try {
      const created = await createClient({ email, companyName, contractStart, contractEnd, allowedIps: allowedIps || [], ceilings: ceilings || [], clientType: clientType || 'BUSINESS', createdByUserId: request.user.id, });

      return reply.code(201).send({ message: 'Client créé avec succès, email de bienvenue envoyé', client: created });
    } catch (err) {
      request.log.error(err);
      return reply.code(400).send({ error: 'Erreur', message: err.message });
    }
  });

  fastify.get('/api/admin/clients/:id', { preHandler: roleCheck(['ADMIN']) }, async (request, reply) => {
    const client = await getClientById(request.params.id);
    if (!client) {
      return reply.code(404).send({ error: 'Client introuvable' });
    }
    return reply.send({ client });
  });

  // Point 4 : gère maintenant isActive ET contractStart/contractEnd
  fastify.patch('/api/admin/clients/:id', { preHandler: roleCheck(['ADMIN']) }, async (request, reply) => {
    const { isActive, contractStart, contractEnd } = request.body;

    if (isActive === undefined && contractStart === undefined && contractEnd === undefined) {
      return reply.code(400).send({
        error: 'Requête invalide',
        message: 'Au moins un champ requis : isActive, contractStart ou contractEnd',
      });
    }

    try {
      const updated = await updateClient(request.params.id, { isActive, contractStart, contractEnd });

      await prisma.auditLog.create({
        data: {
          userId: request.user.id,
          action: 'CLIENT_UPDATED',
          details: { clientId: request.params.id, isActive, contractStart, contractEnd },
        },
      });

      return reply.send({ message: 'Client mis à jour', client: updated });
    } catch (err) {
      return reply.code(404).send({ error: 'Client introuvable', message: err.message });
    }
  });

  // ---------------------------------------------------------
  // Point 3 : gestion des IP autorisées d'un client
  // ---------------------------------------------------------

  fastify.post('/api/admin/clients/:id/ips', { preHandler: roleCheck(['ADMIN']) }, async (request, reply) => {
    const { ipAddress } = request.body;
    if (!ipAddress) {
      return reply.code(400).send({ error: 'Requête invalide', message: 'ipAddress est requis' });
    }
    try {
      const ip = await addClientIp(request.params.id, ipAddress);
      await prisma.auditLog.create({
        data: { userId: request.user.id, action: 'CLIENT_IP_ADDED', details: { clientId: request.params.id, ipAddress } },
      });
      return reply.code(201).send({ message: 'IP ajoutée', ip });
    } catch (err) {
      return reply.code(400).send({ error: 'Erreur', message: err.message });
    }
  });

  fastify.delete('/api/admin/clients/:id/ips/:ipId', { preHandler: roleCheck(['ADMIN']) }, async (request, reply) => {
    try {
      await removeClientIp(request.params.id, request.params.ipId);
      await prisma.auditLog.create({
        data: { userId: request.user.id, action: 'CLIENT_IP_REMOVED', details: { clientId: request.params.id, ipId: request.params.ipId } },
      });
      return reply.send({ message: 'IP supprimée' });
    } catch (err) {
      return reply.code(404).send({ error: 'Erreur', message: err.message });
    }
  });

  // ---------------------------------------------------------
  // Point 2 : régénération de token API
  // ---------------------------------------------------------

  fastify.post('/api/admin/clients/:id/tokens/:environment/regenerate', { preHandler: roleCheck(['ADMIN']) }, async (request, reply) => {
    const { environment } = request.params;
    try {
      const newToken = await regenerateToken(request.params.id, environment.toUpperCase());
      await prisma.auditLog.create({
        data: {
          userId: request.user.id, action: 'TOKEN_REGENERATED',
          details: { clientId: request.params.id, environment: environment.toUpperCase() },
        },
      });
      return reply.send({
        message: `Token ${environment.toUpperCase()} régénéré — l'ancien est révoqué`,
        token: newToken.token, // affiché UNE SEULE FOIS ici, jamais re-consultable ensuite
        environment: newToken.environment,
      });
    } catch (err) {
      return reply.code(400).send({ error: 'Erreur', message: err.message });
    }
  });

  // ---------------------------------------------------------
  // Point 7 : liste de TOUTES les recharges (tous clients), avec filtres
  // ---------------------------------------------------------

  fastify.get('/api/admin/recharges', { preHandler: roleCheck(['ADMIN', 'AGENT']) }, async (request, reply) => {
    const { operator, status, clientSearch, dateFrom, dateTo, page = 1, pageSize = 25 } = request.query;

    const where = {};
    if (operator) where.operator = operator;
    if (status) where.status = status;
    if (dateFrom || dateTo) {
      where.createdAt = {};
      if (dateFrom) where.createdAt.gte = new Date(dateFrom);
      if (dateTo) where.createdAt.lte = new Date(dateTo);
    }
    if (clientSearch) {
      where.client = { companyName: { contains: clientSearch, mode: 'insensitive' } };
    }

    const skip = (Number(page) - 1) * Number(pageSize);

    const [recharges, total] = await Promise.all([
      prisma.recharge.findMany({
        where, orderBy: { createdAt: 'desc' }, skip, take: Number(pageSize),
        select: {
          id: true, operator: true, amount: true, status: true, failureReason: true,
          createdAt: true, phoneNumber: true,
          client: { select: { companyName: true } },
        },
      }),
      prisma.recharge.count({ where }),
    ]);

    return reply.send({ recharges, total, page: Number(page), pageSize: Number(pageSize) });
  });

  // Détail complet d'une recharge (pour le modal Requête/Réponse — point 11)
  fastify.get('/api/admin/recharges/:id', { preHandler: roleCheck(['ADMIN', 'AGENT']) }, async (request, reply) => {
    const recharge = await prisma.recharge.findUnique({
      where: { id: request.params.id },
      include: { client: { select: { companyName: true } }, voucher: { select: { code: true } } },
    });
    if (!recharge) {
      return reply.code(404).send({ error: 'Recharge introuvable' });
    }
    return reply.send({ recharge });
  });

  // ---------------------------------------------------------
  // Dashboard admin (stats globales + graphiques) — ADMIN + AGENT
  // ---------------------------------------------------------

  fastify.get('/api/admin/dashboard', { preHandler: roleCheck(['ADMIN', 'AGENT']) }, async (request, reply) => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [
  totalStockUnits, activeClientsCount, rechargesToday, rechargesThisMonth,
  echecsAujourdhui, last7DaysRecharges, stockByOperator,
] = await Promise.all([
      prisma.voucherCode.count({ where: { isUsed: false } }),
      prisma.client.count({ where: { isActive: true } }),
      prisma.recharge.count({ where: { status: 'SUCCESS', createdAt: { gte: startOfToday } } }),
      prisma.recharge.count({ where: { status: 'SUCCESS', createdAt: { gte: startOfMonth } } }),
      prisma.recharge.count({ where: { status: { not: 'SUCCESS' }, createdAt: { gte: startOfToday } } }), 
      // Point 8 : données pour le graphique en barres (recharges par jour, 7 derniers jours)
      prisma.recharge.findMany({
        where: { status: 'SUCCESS', createdAt: { gte: sevenDaysAgo } },
        select: { createdAt: true },
      }),
      // Point 8 : données pour le graphique donut (répartition du stock par opérateur)
      prisma.voucherCode.groupBy({
        by: ['operator'],
        where: { isUsed: false },
        _count: { id: true },
      }),
    ]);

    // Regroupe les recharges des 7 derniers jours par date (le frontend n'a plus qu'à tracer)
    const dailyCounts = {};
    for (const r of last7DaysRecharges) {
      const day = r.createdAt.toISOString().slice(0, 10);
      dailyCounts[day] = (dailyCounts[day] || 0) + 1;
    }
    const dailyHistory = Object.entries(dailyCounts).map(([date, count]) => ({ date, count }));
       const totalToday = rechargesToday + echecsAujourdhui; const tauxReussite = totalToday > 0 ? Math.round((rechargesToday / totalToday) * 100) : 100;
    return reply.send({
      totalStockUnits,
      activeClientsCount,
      rechargesToday,
      rechargesThisMonth,
      echecsAujourdhui,
      tauxReussite,
      dailyHistory, // pour le graphique en barres
      stockByOperator: stockByOperator.map((s) => ({ operator: s.operator, count: s._count.id })), // pour le donut
    });
  });

  // ---------------------------------------------------------
  // Logs d'audit (ADMIN uniquement — données sensibles)
  // ---------------------------------------------------------

  fastify.get('/api/admin/logs', { preHandler: roleCheck(['ADMIN']) }, async (request, reply) => {
    const { action, ip, dateFrom, dateTo, page = 1, pageSize = 50 } = request.query;

    const where = {};
    if (action) where.action = action;
    if (ip) where.ipAddress = ip;
    if (dateFrom || dateTo) {
      where.createdAt = {};
      if (dateFrom) where.createdAt.gte = new Date(dateFrom);
      if (dateTo) where.createdAt.lte = new Date(dateTo);
    }

    const skip = (Number(page) - 1) * Number(pageSize);

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where, orderBy: { createdAt: 'desc' }, skip, take: Number(pageSize),
        include: { user: { select: { email: true, role: true } } },
      }),
      prisma.auditLog.count({ where }),
    ]);

    return reply.send({ logs, total, page: Number(page), pageSize: Number(pageSize) });
  });

  // ---------------------------------------------------------
  // Notifications (ADMIN + AGENT)
  // ---------------------------------------------------------
     fastify.get('/api/admin/notifications', { preHandler: roleCheck(['ADMIN', 'AGENT']) }, async (request, reply) => {
  const { unreadOnly, type } = request.query;
  const where = { target: request.user.role };
  if (unreadOnly === 'true') where.isRead = false;
  if (type) where.type = type;

  const notifications = await prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 });
  return reply.send({ notifications });
});

fastify.patch('/api/admin/notifications/:id/read', { preHandler: roleCheck(['ADMIN', 'AGENT']) }, async (request, reply) => {
  const notification = await prisma.notification.findUnique({ where: { id: request.params.id } });
  if (!notification || notification.target !== request.user.role) {
    return reply.code(404).send({ error: 'Notification introuvable' });
  }
  const updated = await prisma.notification.update({ where: { id: request.params.id }, data: { isRead: true } });
  return reply.send({ notification: updated });
});

fastify.patch('/api/admin/notifications/read-all', { preHandler: roleCheck(['ADMIN', 'AGENT']) }, async (request, reply) => {
  const result = await prisma.notification.updateMany({
    where: { isRead: false, target: request.user.role },
    data: { isRead: true },
  });
  return reply.send({ message: `${result.count} notification(s) marquée(s) comme lue(s)` });
});
 

  // ---------------------------------------------------------
  // Point 9 : Paramètres globaux (ADMIN uniquement)
  // ---------------------------------------------------------

  fastify.get('/api/admin/settings', { preHandler: roleCheck(['ADMIN']) }, async (request, reply) => {
    const settings = await getSettings();
    return reply.send({ settings });
  });

  fastify.patch('/api/admin/settings', { preHandler: roleCheck(['ADMIN']) }, async (request, reply) => {
    const { rateLimitPerMinute, contractExpiryNoticeDays } = request.body;

    if (rateLimitPerMinute === undefined && contractExpiryNoticeDays === undefined) {
      return reply.code(400).send({
        error: 'Requête invalide',
        message: 'Au moins un champ requis : rateLimitPerMinute ou contractExpiryNoticeDays',
      });
    }

    const updated = await updateSettings({ rateLimitPerMinute, contractExpiryNoticeDays });

    await prisma.auditLog.create({
      data: { userId: request.user.id, action: 'SETTINGS_UPDATED', details: { rateLimitPerMinute, contractExpiryNoticeDays } },
    });

    return reply.send({ message: 'Paramètres mis à jour', settings: updated });
  });
}

module.exports = adminRoutes;
