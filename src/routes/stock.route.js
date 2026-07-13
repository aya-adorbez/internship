const roleCheck = require('../middlewares/roleCheck.middleware');
const { getAllStock, replenishStock } = require('../services/stock.service');

async function stockRoutes(fastify, options) {
  // Visualisation du stock — accessible aux agents et admins
  fastify.get('/stock', { preHandler: roleCheck(['AGENT', 'ADMIN']) }, async (request, reply) => {
    const stock = await getAllStock();
    return reply.send({ stock });
  });

  // Alimentation manuelle du stock — accessible aux agents et admins
  fastify.post('/stock/replenish', { preHandler: roleCheck(['AGENT', 'ADMIN']) }, async (request, reply) => {
    const { operator, denomination, quantity } = request.body;

    if (!operator || !denomination || !quantity || quantity <= 0) {
      return reply.code(400).send({
        error: 'Requête invalide',
        message: 'operator, denomination et quantity (positif) sont requis',
      });
    }

    try {
      const stock = await replenishStock({
        operator,
        denomination,
        quantity,
        userId: request.user.id,
      });

      return reply.send({
        message: 'Stock alimenté avec succès',
        operator: stock.operator,
        denomination: stock.denomination,
        newQuantity: stock.quantity,
      });
    } catch (err) {
      request.log.error(err);
      return reply.code(500).send({ error: 'Erreur serveur', message: 'Une erreur est survenue' });
    }
  });
}

module.exports = stockRoutes;