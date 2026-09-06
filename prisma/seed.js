/**
 * Script de seed — crée des données de test :
 * - 1 admin, 1 agent
 * - 1 client complet (compte, IP whitelist, tokens DEV+PROD, plafonds)
 * - du stock de départ pour les 3 opérateurs, dans LES DEUX environnements
 * - les paramètres globaux par défaut
 *
 * Lancer avec : npm run seed
 */

const { PrismaClient } = require('@prisma/client');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

function generateToken(prefix) {
  return `${prefix}_${crypto.randomBytes(24).toString('hex')}`;
}

async function main() {
  console.log('🌱 Démarrage du seed...\n');

  // ------------------------------------------------------------
  // 1. Utilisateurs internes : admin + agent
  // ------------------------------------------------------------
  const adminPasswordHash = await bcrypt.hash('Admin123!', 10);
  const admin = await prisma.user.upsert({
    where: { email: 'admin@iwaco.com' },
    update: {},
    create: { email: 'admin@iwaco.com', passwordHash: adminPasswordHash, role: 'ADMIN' },
  });
  console.log(`✅ Admin créé : ${admin.email} / mot de passe: Admin123!`);

  const agentPasswordHash = await bcrypt.hash('Agent123!', 10);
  const agent = await prisma.user.upsert({
    where: { email: 'agent@iwaco.com' },
    update: {},
    create: { email: 'agent@iwaco.com', passwordHash: agentPasswordHash, role: 'AGENT' },
  });
  console.log(`✅ Agent créé : ${agent.email} / mot de passe: Agent123!`);

  // ------------------------------------------------------------
  // 2. Client de test complet
  // ------------------------------------------------------------
  const clientPasswordHash = await bcrypt.hash('Client123!', 10);
  const clientUser = await prisma.user.upsert({
    where: { email: 'client@testcorp.com' },
    update: {},
    create: { email: 'client@testcorp.com', passwordHash: clientPasswordHash, role: 'CLIENT' },
  });

  const oneYearFromNow = new Date();
  oneYearFromNow.setFullYear(oneYearFromNow.getFullYear() + 1);

  const client = await prisma.client.upsert({
    where: { userId: clientUser.id },
    update: {},
    create: {
      userId: clientUser.id, companyName: 'TestCorp SARL',
      contractStart: new Date(), contractEnd: oneYearFromNow, isActive: true,
    },
  });
  console.log(`✅ Client créé : ${client.companyName} (id: ${client.id})`);

  await prisma.clientIp.upsert({
    where: { clientId_ipAddress: { clientId: client.id, ipAddress: '127.0.0.1' } },
    update: {},
    create: { clientId: client.id, ipAddress: '127.0.0.1' },
  });
  console.log('✅ IP autorisée ajoutée : 127.0.0.1');

  // Tokens API — DEV et PROD, comme le fait le vrai flux de création client
  let devToken = await prisma.apiToken.findFirst({ where: { clientId: client.id, environment: 'DEV' } });
  if (!devToken) {
    devToken = await prisma.apiToken.create({
      data: { clientId: client.id, token: generateToken('dev'), environment: 'DEV' },
    });
  }
  console.log(`✅ Token API (dev) : ${devToken.token}`);

  let prodToken = await prisma.apiToken.findFirst({ where: { clientId: client.id, environment: 'PROD' } });
  if (!prodToken) {
    prodToken = await prisma.apiToken.create({
      data: { clientId: client.id, token: generateToken('prod'), environment: 'PROD' },
    });
  }
  console.log(`✅ Token API (prod) : ${prodToken.token}`);

  // Plafonds — 500 DH OU 50 recharges par mois, pour chaque opérateur
  for (const operator of ['INWI', 'ORANGE', 'IAM']) {
    await prisma.ceiling.upsert({
      where: { clientId_operator_periodType: { clientId: client.id, operator, periodType: 'MONTHLY' } },
      update: {},
      create: { clientId: client.id, operator, periodType: 'MONTHLY', maxAmount: 500, maxCount: 50 },
    });
  }
  console.log('✅ Plafonds créés : 500 DH / 50 recharges par mois (INWI, ORANGE, IAM)');

  // ------------------------------------------------------------
  // 3. Stock de départ — de VRAIS codes voucher, DANS LES DEUX environnements
  // ------------------------------------------------------------
  const denominations = [5, 10, 20];
  const operators = ['INWI', 'ORANGE', 'IAM'];
  const environments = ['DEV', 'PROD'];
  const codesPerCombo = 50; // 50 par environnement = 100 au total par opérateur/dénomination, comme avant

  for (const operator of operators) {
    for (const denomination of denominations) {
      await prisma.stockThreshold.upsert({
        where: { operator_denomination: { operator, denomination } },
        update: {},
        create: { operator, denomination, lowStockThreshold: 10 },
      });

      for (const environment of environments) {
        const codesData = Array.from({ length: codesPerCombo }, (_, i) => ({
          operator, denomination, environment,
          code: `${operator}-${denomination}-${environment}-${crypto.randomBytes(4).toString('hex').toUpperCase()}-${i}`,
        }));
        await prisma.voucherCode.createMany({ data: codesData, skipDuplicates: true });
      }
    }
  }
  console.log(`✅ Stock initialisé : ${codesPerCombo} codes DEV + ${codesPerCombo} codes PROD par opérateur/dénomination`);

  // ------------------------------------------------------------
  // 4. Paramètres globaux par défaut
  // ------------------------------------------------------------
  await prisma.appSettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: { id: 'singleton', rateLimitPerMinute: 20, contractExpiryNoticeDays: 7 },
  });
  console.log('✅ Paramètres globaux initialisés (rate limit 20/min, préavis 7 jours)');

  console.log('\n🌱 Seed terminé avec succès !');
  console.log('\n--- Résumé pour tes tests ---');
  console.log(`Client ID      : ${client.id}`);
  console.log(`Token API dev  : ${devToken.token}`);
  console.log(`Token API prod : ${prodToken.token}`);
  console.log('IP whitelist   : 127.0.0.1');
}

main()
  .catch((e) => {
    console.error('❌ Erreur pendant le seed :', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
