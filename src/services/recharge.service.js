const { PrismaClient } = require('@prisma/client');
const { notify, getAdminEmails, getAgentEmails, getClientEmail } = require('./notification.service');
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

// --- Notifications envoyées EN ARRIÈRE-PLAN, jamais attendues avant de répondre au client ---
function sendPostRechargeNotifications(result, { clientId, operator, denomination }) {
  // On ne met PAS de "await" devant cet appel dans processRecharge : c'est voulu.
  (async () => {
    try {
      const clientEmail = await getClientEmail(clientId);
      const adminEmails = await getAdminEmails();

      if (result.failed && result.reason === 'STOCK') {
        await notify({
          type: 'RECHARGE_REFUSED',
          target: 'CLIENT',
          clientId,
          message: `Recharge refusée : stock insuffisant pour ${operator} ${denomination} DH`,
          metadata: { operator, denomination },
          emailTo: clientEmail,
        });
      }

      if (result.failed && result.reason === 'CEILING') {
        await notify({
          type: 'RECHARGE_REFUSED',
          target: 'CLIENT',
          clientId,
          message: `Recharge refusée : plafond atteint pour ${operator}`,
          metadata: { operator, denomination },
          emailTo: clientEmail,
        });
        for (const adminEmail of adminEmails) {
          await notify({
            type: 'CEILING_REACHED',
            target: 'ADMIN',
            clientId,
            message: `Plafond atteint pour le client ${clientId} (${operator})`,
            metadata: { operator, denomination },
            emailTo: adminEmail,
          });
        }
      }

      if (!result.failed && result.stockAfter <= result.lowStockThreshold) {
        const agentEmails = await getAgentEmails();
        for (const email of [...adminEmails, ...agentEmails]) {
          await notify({
            type: 'LOW_STOCK',
            target: 'AGENT',
            message: `Stock faible : ${result.operator} ${result.denomination} DH (reste ${result.stockAfter})`,
            metadata: { operator: result.operator, denomination: result.denomination, quantity: result.stockAfter },
            emailTo: email,
          });
        }
      }
    } catch (notifErr) {
      console.error('❌ Erreur notification (arrière-plan, non bloquante) :', notifErr.message);
    }
  })();
}

async function processRecharge({ clientId, operator, denomination, phoneNumber, idempotencyKey, requestIp }) {
  const existing = await prisma.recharge.findUnique({ where: { idempotencyKey } });
  if (existing) {
    return { recharge: existing, isReplay: true };
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const stockRows = await tx.$queryRaw`
        SELECT * FROM stock
        WHERE operator = ${operator}::"Operator" AND denomination = ${denomination}
        FOR UPDATE
      `;

      const stock = stockRows[0];

      if (!stock || stock.quantity <= 0) {
        const failed = await tx.recharge.create({
          data: {
            clientId, operator, amount: denomination, phoneNumber,
            status: 'FAILED_STOCK', failureReason: 'Stock insuffisant',
            requestIp, idempotencyKey,
          },
        });
        return { recharge: failed, failed: true, reason: 'STOCK' };
      }

      const ceilings = await tx.ceiling.findMany({ where: { clientId, operator } });

      for (const ceiling of ceilings) {
        const periodStart = getPeriodStart(ceiling.periodType);

        const agg = await tx.recharge.aggregate({
          where: { clientId, operator, status: 'SUCCESS', createdAt: { gte: periodStart } },
          _sum: { amount: true },
          _count: { id: true },
        });

        const currentAmount = Number(agg._sum.amount || 0);
        const currentCount = agg._count.id || 0;

        if (ceiling.maxAmount && currentAmount + Number(denomination) > Number(ceiling.maxAmount)) {
          const failed = await tx.recharge.create({
            data: {
              clientId, operator, amount: denomination, phoneNumber,
              status: 'FAILED_CEILING', failureReason: `Plafond montant (${ceiling.periodType}) dépassé`,
              requestIp, idempotencyKey,
            },
          });
          return { recharge: failed, failed: true, reason: 'CEILING' };
        }

        if (ceiling.maxCount && currentCount + 1 > ceiling.maxCount) {
          const failed = await tx.recharge.create({
            data: {
              clientId, operator, amount: denomination, phoneNumber,
              status: 'FAILED_CEILING', failureReason: `Plafond nombre (${ceiling.periodType}) dépassé`,
              requestIp, idempotencyKey,
            },
          });
          return { recharge: failed, failed: true, reason: 'CEILING' };
        }
      }

      await tx.stock.update({ where: { id: stock.id }, data: { quantity: { decrement: 1 } } });

      const success = await tx.recharge.create({
        data: { clientId, operator, amount: denomination, phoneNumber, status: 'SUCCESS', requestIp, idempotencyKey },
      });

      return {
        recharge: success,
        failed: false,
        stockAfter: stock.quantity - 1,
        lowStockThreshold: stock.lowStockThreshold,
        operator: stock.operator,
        denomination: stock.denomination,
      };
    });

    // Notifications déclenchées SANS "await" : la réponse API part immédiatement,
    // les emails partent juste après, en arrière-plan.
    sendPostRechargeNotifications(result, { clientId, operator, denomination });

    return { ...result, isReplay: false };
  } catch (err) {
    if (err.code === 'P2002') {
      const raceExisting = await prisma.recharge.findUnique({ where: { idempotencyKey } });
      return { recharge: raceExisting, isReplay: true };
    }
    throw err;
  }
}

module.exports = { processRecharge };