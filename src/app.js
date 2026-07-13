require('dotenv').config();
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

// Enregistrement des routes
fastify.register(healthRoutes);
fastify.register(authRoutes);
fastify.register(require('./routes/recharge.route'));
fastify.register(require('./routes/stock.route'));

const start = async () => {
  try {
    // AdminJS — buildAuthenticatedRouter enregistre lui-même cookie/session/formbody
    const admin = await buildAdmin();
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
     startCronJobs();
    const port = process.env.PORT || 3000;
    await fastify.listen({ port, host: '0.0.0.0' });
    fastify.log.info(`Serveur démarré sur le port ${port}`);
    fastify.log.info(`AdminJS disponible sur http://localhost:${port}${admin.options.rootPath}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();