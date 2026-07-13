const apiAuthMiddleware = require('../middlewares/apiAuth.middleware');
const { processRecharge } = require('../services/recharge.service');

async function rechargeRoutes(fastify, options) {
 fastify.post('/recharge', {
  preHandler: apiAuthMiddleware,
  config: {
    rateLimit: {
      max: 20,
      timeWindow: '1 minute',
    },
  },
}, async (request, reply) => {
    const { operator, denomination, phoneNumber, idempotencyKey } = request.body;

    if (!operator || !denomination || !phoneNumber || !idempotencyKey) {
      return reply.code(400).send({
        error: 'Requête invalide',
        message: 'operator, denomination, phoneNumber et idempotencyKey sont requis',
      });
    }

    try {
      const result = await processRecharge({
        clientId: request.client.id,
        operator,
        denomination,
        phoneNumber,
        idempotencyKey,
        requestIp: request.ip,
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