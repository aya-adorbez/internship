const cron = require('node-cron');
const { PrismaClient } = require('@prisma/client');
const { notify, notifyGroup, getAdminEmails } = require('../services/notification.service');
const { getCachedNoticeDays } = require('../services/settings.service');
const prisma = new PrismaClient();

// Vérification des contrats qui expirent bientôt — le nombre de jours de
// préavis est maintenant configurable via la page Paramètres admin (point 9).
async function checkContractExpiration() {
  console.log('🕐 Vérification des contrats expirant bientôt...');
  const noticeDays = getCachedNoticeDays();
  const noticeDate = new Date();
  noticeDate.setDate(noticeDate.getDate() + noticeDays);

  const expiringClients = await prisma.client.findMany({
    where: { isActive: true, contractEnd: { lte: noticeDate, gte: new Date() } },
    include: { user: true },
  });

  console.log(`   → ${expiringClients.length} client(s) trouvé(s) avec contrat expirant bientôt`);

  const adminEmails = await getAdminEmails();

  for (const client of expiringClients) {
    const alreadyNotified = await prisma.notification.findFirst({
      where: {
        clientId: client.id,
        type: 'CONTRACT_EXPIRING',
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
    });
    if (alreadyNotified) {
      console.log(`   → Client ${client.companyName} déjà notifié dans les dernières 24h, on saute`);
      continue;
    }

    // Notification CLIENT — une seule personne concernée, on garde notify()
    await notify({
      type: 'CONTRACT_EXPIRING',
      target: 'CLIENT',
      clientId: client.id,
      message: `Le contrat de ${client.companyName} expire le ${client.contractEnd.toLocaleDateString('fr-FR')}`,
      emailTo: client.user.email,
    });

    // Notification ADMIN — un groupe de destinataires, une seule ligne en base
    await notifyGroup({
      type: 'CONTRACT_EXPIRING',
      target: 'ADMIN',
      message: `Contrat de ${client.companyName} expire bientôt (${client.contractEnd.toLocaleDateString('fr-FR')})`,
      metadata: { clientId: client.id },
      emails: adminEmails,
    });

    console.log(`   → Notification créée pour ${client.companyName}`);
  }
}

// Détecte les IP avec 5+ échecs d'authentification dans la dernière heure
async function checkAuthFailures() {
  console.log('🕐 Vérification des échecs d\'authentification...');
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  const failures = await prisma.auditLog.groupBy({
    by: ['ipAddress'],
    where: { action: { in: ['FAILED_AUTH', 'FAILED_IP', 'LOGIN_FAILED'] }, createdAt: { gte: oneHourAgo } },
    _count: { id: true },
    having: { id: { _count: { gte: 5 } } },
  });

  console.log(`   → ${failures.length} IP(s) avec 5+ échecs dans la dernière heure`);

  if (failures.length === 0) return;

  const adminEmails = await getAdminEmails();

  for (const failure of failures) {
    // Une seule ligne Notification en base, un email à chaque admin
    await notifyGroup({
      type: 'AUTH_FAILURE',
      target: 'ADMIN',
      message: `Alerte sécurité : ${failure._count.id} échecs d'authentification depuis l'IP ${failure.ipAddress} (dernière heure)`,
      metadata: { ip: failure.ipAddress, count: failure._count.id },
      emails: adminEmails,
    });
    console.log(`   → Notification créée pour l'IP ${failure.ipAddress}`);
  }
}

function scheduleContractExpirationCheck() {
  cron.schedule('0 8 * * *', checkContractExpiration);
}

function scheduleAuthFailureCheck() {
  cron.schedule('0 * * * *', checkAuthFailures);
}

function startCronJobs() {
  scheduleContractExpirationCheck();
  scheduleAuthFailureCheck();
  console.log('✅ Tâches planifiées (cron) démarrées');
}

module.exports = { startCronJobs, checkContractExpiration, checkAuthFailures };