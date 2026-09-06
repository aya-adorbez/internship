const client = require('prom-client');

// Récupère les métriques par défaut de Node.js (mémoire, CPU, event loop...)
const register = new client.Registry();
client.collectDefaultMetrics({ register });

const rechargeCounter = new client.Counter({
  name: 'recharges_total',
  help: 'Nombre total de recharges traitées, par statut et opérateur',
  labelNames: ['status', 'operator'],
  registers: [register],
});

const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Durée des requêtes HTTP en secondes',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2],
  registers: [register],
});

module.exports = { register, rechargeCounter, httpRequestDuration };
