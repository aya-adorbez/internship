const { PrismaClient } = require('@prisma/client');

// Singleton : une seule instance de connexion réutilisée dans toute l'app
// (évite d'épuiser le pool de connexions PostgreSQL)
const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

module.exports = prisma;
