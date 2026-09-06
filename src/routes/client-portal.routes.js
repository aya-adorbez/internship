const { processRecharge } = require('../services/recharge.service');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const roleCheck = require('../middlewares/roleCheck.middleware');
const { regenerateToken } = require('../services/client.service');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function requireClientId(request, reply) {
  if (!request.user.clientId) {
    return reply.code(403).send({ error: 'Accès refusé', message: "Ce compte n'est lié à aucun client" });
  }
}

async function clientPortalRoutes(fastify, options) {
  const preHandler = [roleCheck(['CLIENT']), requireClientId];

  // ---------------------------------------------------------
  // Profil, contrat, IPs, plafonds du client connecté
  // ---------------------------------------------------------
  fastify.get('/client/me', { preHandler }, async (request, reply) => {
    const client = await prisma.client.findUnique({
      where: { id: request.user.clientId },
      include: {
        ips: { select: { ipAddress: true } },
        ceilings: true,
        tokens: { select: { id: true, environment: true, isRevoked: true, lastUsedAt: true, createdAt: true, token: true } }
      },
    });

    if (!client) {
      return reply.code(404).send({ error: 'Client introuvable' });
    }

    return reply.send({
      companyName: client.companyName,
       clientType: client.clientType,
      contractStart: client.contractStart,
      contractEnd: client.contractEnd,
      isActive: client.isActive,
      isReadOnly: !client.isActive || new Date() > client.contractEnd,
      allowedIps: client.ips.map((i) => i.ipAddress),
      ceilings: client.ceilings,
      tokens: client.tokens.map((t) => ({
        id: t.id,
        environment: t.environment,
        isRevoked: t.isRevoked,
        lastUsedAt: t.lastUsedAt,
        createdAt: t.createdAt,
        masked: t.token ? `${t.token.slice(0, 8)}${'•'.repeat(8)}${t.token.slice(-4)}` : null,
      })), // jamais la valeur réelle du token ici, seulement métadonnées
    });
  });

  // ---------------------------------------------------------
  // Point 2 (self-service) : le client peut régénérer son propre token
  // ---------------------------------------------------------
  fastify.post('/client/tokens/:environment/regenerate', { preHandler }, async (request, reply) => {
    const { environment } = request.params;
    try {
      const newToken = await regenerateToken(request.user.clientId, environment.toUpperCase());
      await prisma.auditLog.create({
        data: {
          userId: request.user.id, action: 'TOKEN_REGENERATED_SELF',
          details: { clientId: request.user.clientId, environment: environment.toUpperCase() },
        },
      });
      return reply.send({
        message: `Token ${environment.toUpperCase()} régénéré — l'ancien est révoqué`,
        token: newToken.token, // affiché UNE SEULE FOIS ici
        environment: newToken.environment,
      });
    } catch (err) {
      return reply.code(400).send({ error: 'Erreur', message: err.message });
    }
  });

  // ---------------------------------------------------------
  // Historique des recharges, avec filtres
  // ---------------------------------------------------------
  fastify.get('/client/history', { preHandler }, async (request, reply) => {
    const { operator, status, dateFrom, dateTo, page = 1, pageSize = 25 } = request.query;

    const where = { clientId: request.user.clientId };
    if (operator) where.operator = operator;
    if (status) where.status = status;
    if (dateFrom || dateTo) {
      where.createdAt = {};
      if (dateFrom) where.createdAt.gte = new Date(dateFrom);
      if (dateTo) where.createdAt.lte = new Date(dateTo);
    }

    const skip = (Number(page) - 1) * Number(pageSize);

    const [recharges, total] = await Promise.all([
      prisma.recharge.findMany({
        where, orderBy: { createdAt: 'desc' }, skip, take: Number(pageSize),
        select: {
          id: true, operator: true, amount: true, status: true,
          failureReason: true, createdAt: true, phoneNumber: true,
        },
      }),
      prisma.recharge.count({ where }),
    ]);

    return reply.send({ recharges, total, page: Number(page), pageSize: Number(pageSize) });
  });

  // ---------------------------------------------------------
  // Détail d'une recharge (scopé au client connecté)
  // ---------------------------------------------------------
  fastify.get('/client/history/:id', { preHandler }, async (request, reply) => {
    const recharge = await prisma.recharge.findUnique({
      where: { id: request.params.id },
      include: { voucher: { select: { code: true } } },
    });
    if (!recharge || recharge.clientId !== request.user.clientId) {
      return reply.code(404).send({ error: 'Recharge introuvable' });
    }
    return reply.send({ recharge });
  });

  // ---------------------------------------------------------
  // Stats de consommation (dashboard)
  // ---------------------------------------------------------
  fastify.get('/client/dashboard', { preHandler }, async (request, reply) => {
    const clientId = request.user.clientId;

    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const [client, rechargesThisMonth, amountThisMonthAgg, byOperator, last30DaysRecharges] = await Promise.all([
      prisma.client.findUnique({ where: { id: clientId }, select: { contractEnd: true } }),
      prisma.recharge.count({ where: { clientId, status: 'SUCCESS', createdAt: { gte: startOfMonth } } }),
      prisma.recharge.aggregate({
        where: { clientId, status: 'SUCCESS', createdAt: { gte: startOfMonth } },
        _sum: { amount: true },
      }),
      prisma.recharge.groupBy({
        by: ['operator'],
        where: { clientId, status: 'SUCCESS', createdAt: { gte: startOfMonth } },
        _count: { id: true }, _sum: { amount: true },
      }),
      prisma.recharge.findMany({
        where: { clientId, status: 'SUCCESS', createdAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } },
        select: { amount: true, operator: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    return reply.send({
      contractEnd: client ? client.contractEnd : null,
      rechargesThisMonth,
      amountThisMonth: Number(amountThisMonthAgg._sum.amount || 0),
      byOperator: byOperator.map((o) => ({ operator: o.operator, count: o._count.id, amount: Number(o._sum.amount || 0) })),
      dailyHistory: last30DaysRecharges,
    });
  });

  // ---------------------------------------------------------
  // Plafonds avec usage courant
  // ---------------------------------------------------------
  function getPeriodStart(periodType) {
    const now = new Date();
    if (periodType === 'DAILY') return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (periodType === 'WEEKLY') {
      const day = now.getDay();
      const diff = now.getDate() - day + (day === 0 ? -6 : 1);
      return new Date(now.getFullYear(), now.getMonth(), diff);
    }
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }

  fastify.get('/client/ceilings', { preHandler }, async (request, reply) => {
    const clientId = request.user.clientId;
    const ceilings = await prisma.ceiling.findMany({ where: { clientId } });
    const result = await Promise.all(
      ceilings.map(async (ceiling) => {
        const periodStart = getPeriodStart(ceiling.periodType);
        const agg = await prisma.recharge.aggregate({
          where: { clientId, operator: ceiling.operator, status: 'SUCCESS', createdAt: { gte: periodStart } },
          _sum: { amount: true },
          _count: { id: true },
        });
        return { ...ceiling, currentAmount: Number(agg._sum.amount || 0), currentCount: agg._count.id || 0 };
      })
    );
    return reply.send({ ceilings: result });
  });

  // ---------------------------------------------------------
  // IP autorisées (self-service)
  // ---------------------------------------------------------
  fastify.get('/client/ips', { preHandler }, async (request, reply) => {
    const ips = await prisma.clientIp.findMany({ where: { clientId: request.user.clientId }, orderBy: { createdAt: 'desc' } });
    return reply.send({ ips });
  });

  fastify.post('/client/ips', { preHandler }, async (request, reply) => {
    const { ipAddress } = request.body || {};
    if (!ipAddress) return reply.code(400).send({ error: 'Requête invalide', message: 'ipAddress requis' });
    try {
      const ip = await prisma.clientIp.create({ data: { clientId: request.user.clientId, ipAddress } });
      await prisma.auditLog.create({ data: { userId: request.user.id, action: 'CLIENT_IP_ADDED_SELF', details: { ipAddress } } });
      return reply.code(201).send({ ip });
    } catch (err) {
      return reply.code(400).send({ error: 'Erreur', message: 'Cette IP est déjà autorisée' });
    }
  });

  fastify.delete('/client/ips/:id', { preHandler }, async (request, reply) => {
    const ip = await prisma.clientIp.findUnique({ where: { id: request.params.id } });
    if (!ip || ip.clientId !== request.user.clientId) {
      return reply.code(404).send({ error: 'IP introuvable' });
    }
    await prisma.clientIp.delete({ where: { id: request.params.id } });
    await prisma.auditLog.create({ data: { userId: request.user.id, action: 'CLIENT_IP_REMOVED_SELF', details: { ipAddress: ip.ipAddress } } });
    return reply.send({ message: 'IP supprimée' });
  });

  // ---------------------------------------------------------
  // Téléchargement d'un rapport CSV de l'historique du client
  // ---------------------------------------------------------
  fastify.get('/client/history/report', { preHandler }, async (request, reply) => {
    const { operator, status, dateFrom, dateTo } = request.query;
    const clientId = request.user.clientId;

    const where = { clientId };
    if (operator) where.operator = operator;
    if (status) where.status = status;
    if (dateFrom || dateTo) {
      where.createdAt = {};
      if (dateFrom) where.createdAt.gte = new Date(dateFrom);
      if (dateTo) where.createdAt.lte = new Date(dateTo);
    }

    const recharges = await prisma.recharge.findMany({
      where, orderBy: { createdAt: 'desc' },
      select: { id: true, operator: true, amount: true, status: true, failureReason: true, createdAt: true, phoneNumber: true },
    });

    const header = 'id,operator,amount,status,failureReason,phoneNumber,createdAt';
    const rows = recharges.map((r) => [
      r.id, r.operator, r.amount, r.status, r.failureReason || '', r.phoneNumber, r.createdAt.toISOString(),
    ].join(','));

    const csv = [header, ...rows].join('\n');
    const filename = `rapport-recharges-${new Date().toISOString().slice(0, 10)}.csv`;

    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="${filename}"`);
    return reply.send('\uFEFF' + csv);
  });

  // ---------------------------------------------------------
  // Point 6 : téléchargement du même rapport, en PDF
  // ---------------------------------------------------------
  fastify.get('/client/history/report/pdf', { preHandler }, async (request, reply) => {
    const PDFDocument = require('pdfkit');
    const { operator, status, dateFrom, dateTo } = request.query;
    const clientId = request.user.clientId;

    const where = { clientId };
    if (operator) where.operator = operator;
    if (status) where.status = status;
    if (dateFrom || dateTo) {
      where.createdAt = {};
      if (dateFrom) where.createdAt.gte = new Date(dateFrom);
      if (dateTo) where.createdAt.lte = new Date(dateTo);
    }

    const [client, recharges] = await Promise.all([
      prisma.client.findUnique({ where: { id: clientId }, select: { companyName: true } }),
      prisma.recharge.findMany({
        where, orderBy: { createdAt: 'desc' },
        select: { operator: true, amount: true, status: true, phoneNumber: true, createdAt: true },
      }),
    ]);

    const filename = `rapport-recharges-${new Date().toISOString().slice(0, 10)}.pdf`;
    reply.header('Content-Type', 'application/pdf');
    reply.header('Content-Disposition', `attachment; filename="${filename}"`);

    const doc = new PDFDocument({ margin: 40 });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));

    const pdfBuffer = new Promise((resolve) => {
      doc.on('end', () => resolve(Buffer.concat(chunks)));
    });

    doc.fontSize(18).text('Rapport de recharges — Iwaco', { align: 'center' });
    doc.moveDown(0.3);
    doc.fontSize(11).fillColor('#555').text(client ? client.companyName : '', { align: 'center' });
    doc.moveDown(1.5);

    doc.fontSize(9).fillColor('#000');
    const colX = { date: 40, operator: 150, amount: 230, status: 300, phone: 400 };
    doc.font('Helvetica-Bold');
    doc.text('Date', colX.date, doc.y, { continued: false });
    doc.text('Opérateur', colX.operator, doc.y - 12);
    doc.text('Montant', colX.amount, doc.y - 12);
    doc.text('Statut', colX.status, doc.y - 12);
    doc.text('Téléphone', colX.phone, doc.y - 12);
    doc.moveDown(0.5);
    doc.font('Helvetica');

    for (const r of recharges) {
      const y = doc.y;
      doc.text(r.createdAt.toLocaleDateString('fr-FR'), colX.date, y);
      doc.text(r.operator, colX.operator, y);
      doc.text(`${r.amount} DH`, colX.amount, y);
      doc.text(r.status, colX.status, y);
      doc.text(r.phoneNumber, colX.phone, y);
      doc.moveDown(0.4);
      if (doc.y > 750) doc.addPage();
    }

    doc.end();
    const buffer = await pdfBuffer;
    return reply.send(buffer);
  });

  // ---------------------------------------------------------
  // Point 5 : notifications du client connecté
  // ---------------------------------------------------------
  fastify.get('/client/notifications', { preHandler }, async (request, reply) => {
    const { unreadOnly, type } = request.query;
    const where = { clientId: request.user.clientId };
    if (unreadOnly === 'true') where.isRead = false;
    if (type) where.type = type;

    const notifications = await prisma.notification.findMany({
      where, orderBy: { createdAt: 'desc' }, take: 100,
    });

    return reply.send({ notifications });
  });

  fastify.patch('/client/notifications/:id/read', { preHandler }, async (request, reply) => {
    // On vérifie que cette notification appartient bien au client connecté
    const notification = await prisma.notification.findUnique({ where: { id: request.params.id } });
    if (!notification || notification.clientId !== request.user.clientId) {
      return reply.code(404).send({ error: 'Notification introuvable' });
    }

    const updated = await prisma.notification.update({
      where: { id: request.params.id }, data: { isRead: true },
    });
    return reply.send({ notification: updated });
  });

  fastify.patch('/client/notifications/read-all', { preHandler }, async (request, reply) => {
    const result = await prisma.notification.updateMany({
      where: { clientId: request.user.clientId, isRead: false },
      data: { isRead: true },
    });
    return reply.send({ message: `${result.count} notification(s) marquée(s) comme lue(s)` });
  });
fastify.post('/client/recharge', { preHandler }, async (request, reply) => {
  const { operator, denomination, phoneNumber } = request.body || {};

  if (!operator || !denomination || !phoneNumber) {
    return reply.code(400).send({ error: 'Requête invalide', message: 'operator, denomination et phoneNumber sont requis' });
  }
  const VALID_OPERATORS = ['INWI', 'ORANGE', 'IAM'];
  if (!VALID_OPERATORS.includes(operator)) {
    return reply.code(400).send({ error: 'Requête invalide', message: `operator doit être l'un de : ${VALID_OPERATORS.join(', ')}` });
  }

  try {
    const result = await processRecharge({
      clientId: request.user.clientId,
      operator,
      denomination,
      phoneNumber,
      idempotencyKey: crypto.randomUUID(), // généré côté serveur, le client web n'en fournit pas
      requestIp: request.ip,
      environment: 'PROD', // le client obtient de VRAIS codes depuis le dashboard, jamais du pool DEV
    });

    const statusCode = result.recharge.status === 'SUCCESS' ? 200
      : result.recharge.status === 'FAILED_STOCK' ? 409
      : result.recharge.status === 'FAILED_CEILING' ? 402
      : 400;

    return reply.code(statusCode).send({
      status: result.recharge.status,
      rechargeId: result.recharge.id,
      operator: result.recharge.operator,
      amount: result.recharge.amount,
      voucherCode: result.voucherCode || null,
      failureReason: result.recharge.failureReason,
      timestamp: result.recharge.createdAt,
    });
  } catch (err) {
    request.log.error(err);
    return reply.code(500).send({ error: 'Erreur serveur', message: 'Une erreur est survenue lors du traitement de la recharge' });
  }
});
  // ---------------------------------------------------------
  // Changement de mot de passe (self-service)
  // ---------------------------------------------------------
  fastify.post('/client/change-password', { preHandler }, async (request, reply) => {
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
}

module.exports = clientPortalRoutes;
