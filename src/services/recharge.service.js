const { PrismaClient } = require('@prisma/client');
const { notify, notifyGroup, getAdminEmails, getAgentEmails, getClientEmail } = require('./notification.service');
const { rechargeCounter } = require('../config/metrics');
const prisma = new PrismaClient();

function getPeriodStart(periodType) {
  const now = new Date();
  if (periodType === 'DAILY') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  if (periodType === 'WEEKLY') {
    const day = now.getDay();
    const diff = now.getDate() - day + (day === 0 ? -6 : 1);
    return new Date(now.getFullYear(), now.getMonth(), diff);
  }
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

function sendPostRechargeNotifications(result, { clientId, operator, denomination }) {
  (async () => {
    try {
      const clientEmail = await getClientEmail(clientId);
      const adminEmails = await getAdminEmails();

      if (result.failed && result.reason === 'STOCK') {
        await notify({
          type: 'RECHARGE_REFUSED', target: 'CLIENT', clientId,
          message: `Recharge refusée : stock insuffisant pour ${operator} ${denomination} DH`,
          metadata: { operator, denomination }, emailTo: clientEmail,
        });
      }

      if (result.failed && result.reason === 'CEILING') {
  await notify({
    type: 'RECHARGE_REFUSED', target: 'CLIENT', clientId,
    message: `Recharge refusée : plafond atteint pour ${operator}`,
    metadata: { operator, denomination }, emailTo: clientEmail,
  });
  await notifyGroup({
    type: 'CEILING_REACHED', target: 'ADMIN',
    message: `Plafond atteint pour le client ${clientId} (${operator})`,
    metadata: { operator, denomination }, emails: adminEmails,
  });
}

if (!result.failed && result.remainingAfter <= result.lowStockThreshold) {
  const agentEmails = await getAgentEmails();
  await notifyGroup({
    type: 'LOW_STOCK', target: 'ADMIN',
    message: `Stock faible : ${operator} ${denomination} DH (reste ${result.remainingAfter} code(s))`,
    metadata: { operator, denomination, quantity: result.remainingAfter }, emails: adminEmails,
  });
  await notifyGroup({
    type: 'LOW_STOCK', target: 'AGENT',
    message: `Stock faible : ${operator} ${denomination} DH (reste ${result.remainingAfter} code(s))`,
    metadata: { operator, denomination, quantity: result.remainingAfter }, emails: agentEmails,
  });
}
}
    
     catch (notifErr) {
      console.error('❌ Erreur notification (arrière-plan, non bloquante) :', notifErr.message);
    }
  })();
}

async function processRecharge({
  clientId, operator, denomination, phoneNumber, idempotencyKey, requestIp,
  environment = 'PROD',
  requestPayload = null,
}) {
  const existing = await prisma.recharge.findUnique({
    where: { idempotencyKey },
    include: { voucher: { select: { code: true } } },
  });
  if (existing) {
    return { recharge: existing, voucherCode: existing.voucher?.code || null, isReplay: true };
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Verrouille UN code dispo, DANS LE BON ENVIRONNEMENT (jamais mélangé)
      const availableRows = await tx.$queryRaw`
        SELECT * FROM voucher_codes
        WHERE operator = ${operator}::"Operator"
          AND denomination = ${denomination}
          AND environment = ${environment}::"TokenEnvironment"
          AND "isUsed" = false
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      `;

      const voucher = availableRows[0];

      if (!voucher) {
        const failed = await tx.recharge.create({
          data: {
            clientId, operator, amount: denomination, phoneNumber,
            status: 'FAILED_STOCK', failureReason: `Stock insuffisant (aucun code ${environment} disponible)`,
            requestIp, idempotencyKey, requestPayload,
          },
        });
        return { recharge: failed, failed: true, reason: 'STOCK', voucherCode: null };
      }

      const ceilings = await tx.ceiling.findMany({ where: { clientId, operator } });

      for (const ceiling of ceilings) {
        const periodStart = getPeriodStart(ceiling.periodType);
        const agg = await tx.recharge.aggregate({
          where: { clientId, operator, status: 'SUCCESS', createdAt: { gte: periodStart } },
          _sum: { amount: true }, _count: { id: true },
        });
        const currentAmount = Number(agg._sum.amount || 0);
        const currentCount = agg._count.id || 0;

        if (ceiling.maxAmount && currentAmount + Number(denomination) > Number(ceiling.maxAmount)) {
          const failed = await tx.recharge.create({
            data: {
              clientId, operator, amount: denomination, phoneNumber,
              status: 'FAILED_CEILING', failureReason: `Plafond montant (${ceiling.periodType}) dépassé`,
              requestIp, idempotencyKey, requestPayload,
            },
          });
          return { recharge: failed, failed: true, reason: 'CEILING', voucherCode: null };
        }

        if (ceiling.maxCount && currentCount + 1 > ceiling.maxCount) {
          const failed = await tx.recharge.create({
            data: {
              clientId, operator, amount: denomination, phoneNumber,
              status: 'FAILED_CEILING', failureReason: `Plafond nombre (${ceiling.periodType}) dépassé`,
              requestIp, idempotencyKey, requestPayload,
            },
          });
          return { recharge: failed, failed: true, reason: 'CEILING', voucherCode: null };
        }
      }

      const success = await tx.recharge.create({
        data: {
          clientId, operator, amount: denomination, phoneNumber, status: 'SUCCESS',
          requestIp, idempotencyKey, requestPayload,
        },
      });

      await tx.voucherCode.update({
        where: { id: voucher.id },
        data: { isUsed: true, usedAt: new Date(), rechargeId: success.id },
      });

      const remainingAfter = await tx.voucherCode.count({
        where: { operator, denomination, environment, isUsed: false },
      });

      const threshold = await tx.stockThreshold.findUnique({
        where: { operator_denomination: { operator, denomination } },
      });

      return {
        recharge: success, failed: false, voucherCode: voucher.code, remainingAfter,
        lowStockThreshold: threshold ? threshold.lowStockThreshold : 10,
      };
    });

    rechargeCounter.inc({ status: result.recharge.status, operator });
    sendPostRechargeNotifications(result, { clientId, operator, denomination });

    // Enregistre le détail de la réponse envoyée, pour le modal de détail admin
    const responsePayload = {
      status: result.recharge.status,
      rechargeId: result.recharge.id,
      operator: result.recharge.operator,
      amount: String(result.recharge.amount),
      voucherCode: result.voucherCode || null,
      failureReason: result.recharge.failureReason,
      timestamp: result.recharge.createdAt,
    };
    prisma.recharge.update({
      where: { id: result.recharge.id },
      data: { responsePayload },
    }).catch(() => {});

    return { ...result, isReplay: false };
  } catch (err) {
    if (err.code === 'P2002') {
      const raceExisting = await prisma.recharge.findUnique({
        where: { idempotencyKey },
        include: { voucher: { select: { code: true } } },
      });
      return { recharge: raceExisting, voucherCode: raceExisting?.voucher?.code || null, isReplay: true };
    }
    throw err;
  }
}

module.exports = { processRecharge };
