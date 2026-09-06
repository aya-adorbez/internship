const Sentry = require('@sentry/node');

function initSentry() {
  if (!process.env.SENTRY_DSN) {
    console.log('ℹ️  SENTRY_DSN non configuré — suivi des erreurs Sentry désactivé.');
    return false;
  }

  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
    tracesSampleRate: 0.1,
  });

  console.log('✅ Sentry initialisé — suivi des erreurs actif.');
  return true;
}

module.exports = { Sentry, initSentry };