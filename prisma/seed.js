/**
 * Script de seed — crée des données de test :
 * - 1 admin, 1 agent
 * - 1 client complet (compte, IP whitelist, token API, plafonds)
 * - du stock de départ pour les 3 opérateurs
 *
 * Lancer avec : npm run seed
 */

const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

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
    create: {
      email: 'admin@iwaco.com',
      passwordHash: adminPasswordHash,
      role: 'ADMIN',
    },
  });
  console.log(`✅ Admin créé : ${admin.email} / mot de passe: Admin123!`);

  const agentPasswordHash = await bcrypt.hash('Agent123!', 10);
  const agent = await prisma.user.upsert({
    where: { email: 'agent@iwaco.com' },
    update: {},
    create: {
      email: 'agent@iwaco.com',
      passwordHash: agentPasswordHash,
      role: 'AGENT',
    },
  });
  console.log(`✅ Agent créé : ${agent.email} / mot de passe: Agent123!`);

  // ------------------------------------------------------------
  // 2. Client de test complet
  // ------------------------------------------------------------
  const clientPasswordHash = await bcrypt.hash('Client123!', 10);
  const clientUser = await prisma.user.upsert({
    where: { email: 'client@testcorp.com' },
    update: {},
    create: {
      email: 'client@testcorp.com',
      passwordHash: clientPasswordHash,
      role: 'CLIENT',
    },
  });

  const oneYearFromNow = new Date();
  oneYearFromNow.setFullYear(oneYearFromNow.getFullYear() + 1);

  const client = await prisma.client.upsert({
    where: { userId: clientUser.id },
    update: {},
    create: {
      userId: clientUser.id,
      companyName: 'TestCorp SARL',
      contractStart: new Date(),
      contractEnd: oneYearFromNow,
      isActive: true,
    },
  });
  console.log(`✅ Client créé : ${client.companyName} (id: ${client.id})`);

  // IP whitelist — 127.0.0.1 pour les tests locaux
  await prisma.clientIp.upsert({
    where: {
      clientId_ipAddress: { clientId: client.id, ipAddress: '127.0.0.1' },
    },
    update: {},
    create: { clientId: client.id, ipAddress: '127.0.0.1' },
  });
  console.log('✅ IP autorisée ajoutée : 127.0.0.1');

  // Token API (mode dev)
  const existingToken = await prisma.apiToken.findFirst({
    where: { clientId: client.id, environment: 'DEV' },
  });
  let devToken = existingToken;
  if (!devToken) {
    devToken = await prisma.apiToken.create({
      data: {
        clientId: client.id,
        token: generateToken('dev'),
        environment: 'DEV',
      },
    });
  }
  console.log(`✅ Token API (dev) : ${devToken.token}`);

  // Plafonds — 500 DH OU 50 recharges par mois, pour chaque opérateur
  for (const operator of ['INWI', 'ORANGE', 'IAM']) {
    await prisma.ceiling.upsert({
      where: {
        clientId_operator_periodType: {
          clientId: client.id,
          operator,
          periodType: 'MONTHLY',
        },
      },
      update: {},
      create: {
        clientId: client.id,
        operator,
        periodType: 'MONTHLY',
        maxAmount: 500,
        maxCount: 50,
      },
    });
  }
  console.log('✅ Plafonds créés : 500 DH / 50 recharges par mois (INWI, ORANGE, IAM)');

  // ------------------------------------------------------------
  // 3. Stock de départ
  // ------------------------------------------------------------
  const denominations = [5, 10, 20];
  const operators = ['INWI', 'ORANGE', 'IAM'];

  for (const operator of operators) {
    for (const denomination of denominations) {
      await prisma.stock.upsert({
        where: { operator_denomination: { operator, denomination } },
        update: {},
        create: {
          operator,
          denomination,
          quantity: 100, // 100 recharges disponibles par défaut
          lowStockThreshold: 10,
        },
      });
    }
  }
  console.log('✅ Stock initialisé : 100 unités par opérateur/dénomination (5, 10, 20 DH)');

  console.log('\n🌱 Seed terminé avec succès !');
  console.log('\n--- Résumé pour tes tests ---');
  console.log(`Client ID     : ${client.id}`);
  console.log(`Token API dev : ${devToken.token}`);
  console.log('IP whitelist  : 127.0.0.1');
}

main()
  .catch((e) => {
    console.error('❌ Erreur pendant le seed :', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });