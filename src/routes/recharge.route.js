const VALID_OPERATORS = ['INWI', 'ORANGE', 'IAM'];
const apiAuthMiddleware = require('../middlewares/apiAuth.middleware');
const { processRecharge } = require('../services/recharge.service');
const { getCachedRateLimit } = require('../services/settings.service');

async function rechargeRoutes(fastify, options) {
 fastify.post('/recharge', {
  preHandler: apiAuthMiddleware,
  config: {
    rateLimit: {
      // Limite dynamique (via cache mémoire) : lit la valeur configurée dans
      // la page Paramètres admin au lieu d'un chiffre codé en dur.
      max: () => getCachedRateLimit(),
      timeWindow: '1 minute',
    },
  },
}, async (request, reply) => {
    const { operator, denomination, phoneNumber, idempotencyKey } = request.body;

    if (!VALID_OPERATORS.includes(operator)) {
      return reply.code(400).send({
        error: 'Opérateur invalide',
        message: `operator doit être l'un de : ${VALID_OPERATORS.join(', ')}`,
      });
    }

    if (!operator || !denomination || !phoneNumber || !idempotencyKey) {
      return reply.code(400).send({
        error: 'Requête invalide',
        message: 'operator, denomination, phoneNumber et idempotencyKey sont requis',
      });
    }

    try {
      const result = await processRecharge({
        clientId: request.client.id,
        operator, denomination, phoneNumber, idempotencyKey,
        requestIp: request.ip,
        environment: request.tokenEnvironment || 'PROD',
        requestPayload: request.body,
      });

      const statusCode = result.recharge.status === 'SUCCESS' ? 200
        : result.recharge.status === 'FAILED_STOCK' ? 409
        : result.recharge.status === 'FAILED_CEILING' ? 402
        : 400;

      return reply.code(statusCode).send({
        status: result.recharge.status,
        rechargeId: result.recharge.id,
        operator: result.recharge.operator,
        amount: result.recharge.amount,
        voucherCode: result.voucherCode || null,
        failureReason: result.recharge.failureReason,
        timestamp: result.recharge.createdAt,
        replay: result.isReplay || false,
      });
    } catch (err) {
      request.log.error(err);
      return reply.code(500).send({ error: 'Erreur serveur', message: 'Une erreur est survenue lors du traitement' });
    }
  });
}

module.exports = rechargeRoutes;
