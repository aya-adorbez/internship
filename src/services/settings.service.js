const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const SETTINGS_ID = 'singleton';

// Cache en mémoire — évite une requête base de données à chaque appel,
// et permet un accès SYNCHRONE (utile pour la config du rate limiting).
let cache = {
  rateLimitPerMinute: 20,
  contractExpiryNoticeDays: 7,
};

async function getSettings() {
  const row = await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: {},
    create: { id: SETTINGS_ID },
  });
  cache = { rateLimitPerMinute: row.rateLimitPerMinute, contractExpiryNoticeDays: row.contractExpiryNoticeDays };
  return row;
}

function getCachedRateLimit() {
  return cache.rateLimitPerMinute;
}

function getCachedNoticeDays() {
  return cache.contractExpiryNoticeDays;
}

async function updateSettings({ rateLimitPerMinute, contractExpiryNoticeDays }) {
  const data = {};
  if (rateLimitPerMinute !== undefined) data.rateLimitPerMinute = rateLimitPerMinute;
  if (contractExpiryNoticeDays !== undefined) data.contractExpiryNoticeDays = contractExpiryNoticeDays;

  const row = await prisma.appSettings.upsert({
    where: { id: SETTINGS_ID },
    update: data,
    create: { id: SETTINGS_ID, ...data },
  });

  cache = { rateLimitPerMinute: row.rateLimitPerMinute, contractExpiryNoticeDays: row.contractExpiryNoticeDays };
  return row;
}

async function initSettingsCache() {
  try {
    await getSettings();
    console.log(`✅ Paramètres chargés : rate limit ${cache.rateLimitPerMinute}/min, préavis contrat ${cache.contractExpiryNoticeDays}j`);
  } catch (err) {
    console.error('⚠️  Impossible de charger les paramètres, valeurs par défaut utilisées :', err.message);
  }
}

module.exports = { getSettings, updateSettings, getCachedRateLimit, getCachedNoticeDays, initSettingsCache };
