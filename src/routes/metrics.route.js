const { register } = require('../config/metrics');

// IMPORTANT : en production, cet endpoint doit être restreint au réseau interne
// (firewall, VPN, ou IP whitelist au niveau du reverse-proxy) plutôt que protégé
// par JWT — un scraper Prometheus ne gère pas nativement l'authentification JWT.
async function metricsRoutes(fastify, options) {
  fastify.get('/metrics', async (request, reply) => {
    reply.header('Content-Type', register.contentType);
    return reply.send(await register.metrics());
  });
}

module.exports = metricsRoutes;
