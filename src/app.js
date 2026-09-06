require('dotenv').config();
const { Sentry, initSentry } = require('./config/sentry');
initSentry();

const Fastify = require('fastify');
const fastifyJwt = require('@fastify/jwt');
const fastifyRateLimit = require('@fastify/rate-limit');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const buildAdmin = require('./admin/setup');
const logger = require('./config/logger');
const healthRoutes = require('./routes/health.route');
const authRoutes = require('./routes/auth.routes');
const { startCronJobs } = require('./jobs/cron');
const { initSettingsCache } = require('./services/settings.service');
const prisma = new PrismaClient();

const fastify = Fastify({
  loggerInstance: logger,
});

// Plugin JWT
fastify.register(fastifyJwt, {
  secret: process.env.JWT_SECRET,
});

// Plugin Rate Limit
fastify.register(fastifyRateLimit, {
  global: false,
});

// Décorateur pour protéger une route
fastify.decorate('authenticate', async function (request, reply) {
  try {
    await request.jwtVerify();
  } catch (err) {
    reply.code(401).send({ error: 'Non autorisé', message: 'Token invalide ou manquant' });
  }
});

fastify.setErrorHandler((error, request, reply) => {
  Sentry.captureException(error, {
    extra: { url: request.url, method: request.method, params: request.params },
  });
  request.log.error(error);

  const statusCode = error.statusCode || 500;
  reply.code(statusCode).send({
    error: 'Erreur serveur',
    message: statusCode === 500 ? 'Une erreur inattendue est survenue' : error.message,
  });
});

process.on('unhandledRejection', (reason) => {
  Sentry.captureException(reason);
  console.error('Unhandled Rejection:', reason);
});
process.on('uncaughtException', (err) => {
  Sentry.captureException(err);
  console.error('Uncaught Exception:', err);
});

// Enregistrement des routes
fastify.register(healthRoutes);
fastify.register(authRoutes);
fastify.register(require('./routes/recharge.route'));
fastify.register(require('./routes/admin.routes'));
fastify.register(require('./routes/client-portal.routes'));
fastify.register(require('./routes/metrics.route'));
fastify.register(require('./routes/docs.route'));
fastify.register(require('./routes/internal-account.routes'));
const start = async () => {
  try {
    console.log('DEBUG - avant buildAdmin');
    const admin = await buildAdmin();
    console.log('DEBUG - après buildAdmin, avant buildAuthenticatedRouter');
    const AdminJSFastify = await import('@adminjs/fastify');

    await AdminJSFastify.buildAuthenticatedRouter(
      admin,
      {
        authenticate: async (email, password) => {
          const user = await prisma.user.findUnique({ where: { email } });
          if (user && (user.role === 'ADMIN' || user.role === 'AGENT')) {
            const valid = await bcrypt.compare(password, user.passwordHash);
            if (valid) return user;
          }
          return null;
        },
        cookiePassword: process.env.JWT_SECRET,
      },
      fastify,
      {
        secret: process.env.JWT_SECRET,
        saveUninitialized: true,
        resave: true,
      }
    );

    console.log('DEBUG - après buildAuthenticatedRouter, avant stock.route');
    fastify.register(require('./routes/stock.route'));
    console.log('DEBUG - avant startCronJobs');
    startCronJobs();
    console.log('DEBUG - avant initSettingsCache');
    await initSettingsCache();
    console.log('DEBUG - avant fastify.listen');

    const port = process.env.PORT || 3000;
    await fastify.listen({ port, host: '0.0.0.0' });
    fastify.log.info(`Serveur démarré sur le port ${port}`);
    fastify.log.info(`AdminJS disponible sur http://localhost:${port}${admin.options.rootPath}`);
  } catch (err) {
    console.error('❌ Erreur au démarrage du serveur :', err);
    fastify.log.error(err);
    process.exit(1);
  }
};

start();