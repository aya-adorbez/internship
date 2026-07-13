const cron = require('node-cron');
const { PrismaClient } = require('@prisma/client');
const { notify, getAdminEmails } = require('../services/notification.service');
const prisma = new PrismaClient();

// Tous les jours à 8h : contrats qui expirent dans les 7 jours
function scheduleContractExpirationCheck() {
  cron.schedule('0 8 * * *', async () => {
    console.log('🕐 Vérification des contrats expirant bientôt...');
    const in7Days = new Date();
    in7Days.setDate(in7Days.getDate() + 7);

    const expiringClients = await prisma.client.findMany({
      where: { isActive: true, contractEnd: { lte: in7Days, gte: new Date() } },
      include: { user: true },
    });

    const adminEmails = await getAdminEmails();

    for (const client of expiringClients) {
      // Évite les doublons : vérifie si une notif similaire existe déjà dans les dernières 24h
      const alreadyNotified = await prisma.notification.findFirst({
        where: {
          clientId: client.id,
          type: 'CONTRACT_EXPIRING',
          createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        },
      });
      if (alreadyNotified) continue;

      await notify({
        type: 'CONTRACT_EXPIRING',
        target: 'CLIENT',
        clientId: client.id,
        message: `Le contrat de ${client.companyName} expire le ${client.contractEnd.toLocaleDateString('fr-FR')}`,
        emailTo: client.user.email,
      });

      for (const adminEmail of adminEmails) {
        await notify({
          type: 'CONTRACT_EXPIRING',
          target: 'ADMIN',
          clientId: client.id,
          message: `Contrat de ${client.companyName} expire bientôt (${client.contractEnd.toLocaleDateString('fr-FR')})`,
          emailTo: adminEmail,
        });
      }
    }
  });
}

// Toutes les heures : détecte les clients/IP avec plusieurs échecs d'authentification
function scheduleAuthFailureCheck() {
  cron.schedule('0 * * * *', async () => {
    console.log('🕐 Vérification des échecs d\'authentification...');
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    const failures = await prisma.auditLog.groupBy({
      by: ['ipAddress'],
      where: { action: { in: ['FAILED_AUTH', 'FAILED_IP'] }, createdAt: { gte: oneHourAgo } },
      _count: { id: true },
      having: { id: { _count: { gte: 5 } } },
    });

    if (failures.length === 0) return;

    const adminEmails = await getAdminEmails();

    for (const failure of failures) {
      for (const adminEmail of adminEmails) {
        await notify({
          type: 'AUTH_FAILURE',
          target: 'ADMIN',
          message: `Alerte sécurité : ${failure._count.id} échecs d'authentification depuis l'IP ${failure.ipAddress} (dernière heure)`,
          metadata: { ip: failure.ipAddress, count: failure._count.id },
          emailTo: adminEmail,
        });
      }
    }
  });
}

function startCronJobs() {
  scheduleContractExpirationCheck();
  scheduleAuthFailureCheck();
  console.log('✅ Tâches planifiées (cron) démarrées');
}

module.exports = { startCronJobs };