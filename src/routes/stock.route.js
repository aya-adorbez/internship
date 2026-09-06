const roleCheck = require('../middlewares/roleCheck.middleware');
const { getAllStock, replenishStock, importStockFromCsv, generateTestCodes } = require('../services/stock.service');

async function stockRoutes(fastify, options) {
  fastify.get('/stock', { preHandler: roleCheck(['AGENT', 'ADMIN']) }, async (request, reply) => {
    const stock = await getAllStock();
    return reply.send({ stock });
  });

  fastify.post('/stock/replenish', { preHandler: roleCheck(['AGENT', 'ADMIN']) }, async (request, reply) => {
    const { operator, denomination, codes, environment } = request.body;

    if (!operator || !denomination || !Array.isArray(codes) || codes.length === 0) {
      return reply.code(400).send({
        error: 'Requête invalide',
        message: 'operator, denomination et codes (tableau non vide de vrais codes) sont requis',
      });
    }

    try {
      const result = await replenishStock({
        operator, denomination, codes, environment: environment || 'PROD',
        userId: request.user.id,
      });

      return reply.send({
        message: `Stock alimenté : ${result.insertedCount} code(s) ajouté(s), ${result.skippedCount} doublon(s) ignoré(s)`,
        operator, denomination, environment: environment || 'PROD',
        ...result,
      });
    } catch (err) {
      request.log.error(err);
      return reply.code(500).send({ error: 'Erreur serveur', message: 'Une erreur est survenue lors de l\'alimentation du stock' });
    }
  });

  // Import CSV — format : operator,denomination,code (+ environment optionnel)
  // Gère aussi le cas où AdminJS a déjà consommé le flux multipart avant nous.
  fastify.post('/stock/import', { preHandler: roleCheck(['AGENT', 'ADMIN']) }, async (request, reply) => {
    let data = null;

    if (request.isMultipart()) {
      try {
        data = await request.file();
      } catch (e) {
        data = null;
      }
    }

    if (!data && request.body && request.body.file) {
      data = request.body.file;
    }

    if (!data) {
      return reply.code(400).send({ error: 'Requête invalide', message: 'Aucun fichier reçu (champ "file" attendu)' });
    }

    const buffer = typeof data.toBuffer === 'function' ? await data.toBuffer() : (data.value ?? data);
    const csvText = Buffer.isBuffer(buffer) ? buffer.toString('utf-8') : String(buffer);

    try {
      const result = await importStockFromCsv(csvText, request.user.id);
      return reply.send({
        message: `Import terminé : ${result.insertedCount} code(s) ajouté(s), ${result.skippedCount} ligne(s) ignorée(s)`,
        ...result,
      });
    } catch (err) {
      return reply.code(400).send({ error: 'Erreur import CSV', message: err.message });
    }
  });

  // ---------------------------------------------------------
  // Historique des alimentations de stock
  // ---------------------------------------------------------
  fastify.get('/stock/movements', { preHandler: roleCheck(['AGENT', 'ADMIN']) }, async (request, reply) => {
    const { operator, environment, dateFrom, dateTo, page = 1, pageSize = 25 } = request.query;
    const { PrismaClient } = require('@prisma/client');
    const prisma = new PrismaClient();

    const where = {};
    if (operator) where.operator = operator;
    if (environment) where.environment = environment;
    if (dateFrom || dateTo) {
      where.createdAt = {};
      if (dateFrom) where.createdAt.gte = new Date(dateFrom);
      if (dateTo) where.createdAt.lte = new Date(dateTo);
    }

    const skip = (Number(page) - 1) * Number(pageSize);
    const [movements, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where, orderBy: { createdAt: 'desc' }, skip, take: Number(pageSize),
        include: { user: { select: { email: true } } },
      }),
      prisma.stockMovement.count({ where }),
    ]);

    return reply.send({ movements, total, page: Number(page), pageSize: Number(pageSize) });
  });

  // ---------------------------------------------------------
  // Génération de codes de TEST (démo/soutenance uniquement)
  // ---------------------------------------------------------
  fastify.post('/stock/generate-test-codes', { preHandler: roleCheck(['AGENT', 'ADMIN']) }, async (request, reply) => {
    const { operator, denomination, quantity, environment } = request.body || {};
    if (!operator || !denomination || !quantity) {
      return reply.code(400).send({ error: 'Requête invalide', message: 'operator, denomination et quantity requis' });
    }
    if (quantity > 1000) {
      return reply.code(400).send({ error: 'Requête invalide', message: 'Maximum 1000 codes de test à la fois' });
    }

    const codes = generateTestCodes({ operator, denomination, quantity: Number(quantity), environment: environment || 'DEV' });
    const result = await replenishStock({
      operator, denomination, codes, environment: environment || 'DEV', userId: request.user.id,
    });

    return reply.send({ message: `${result.insertedCount} code(s) de TEST généré(s)`, ...result });
  });
}

module.exports = stockRoutes;