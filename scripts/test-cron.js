/**
 * Permet de déclencher manuellement les vérifications cron, sans attendre
 * leur horaire programmé (8h pour les contrats, toutes les heures pour les auths).
 *
 * Usage :
 *   node scripts/test-cron.js contract   -> teste la vérification des contrats expirants
 *   node scripts/test-cron.js auth       -> teste la détection des échecs d'authentification
 */
require('dotenv').config();
const { checkContractExpiration, checkAuthFailures } = require('../src/jobs/cron');

async function main() {
  const which = process.argv[2];

  if (which === 'contract') {
    await checkContractExpiration();
  } else if (which === 'auth') {
    await checkAuthFailures();
  } else {
    console.log('Usage : node scripts/test-cron.js [contract|auth]');
    process.exit(1);
  }

  console.log('✅ Test terminé.');
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Erreur pendant le test :', err);
  process.exit(1);
});
