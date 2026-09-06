async function buildAdmin() {
  console.log('DEBUG setup.js - avant import adminjs');
  const { default: AdminJS } = await import('adminjs');
  console.log('DEBUG setup.js - après import adminjs, avant import @adminjs/prisma');
  console.log('DEBUG setup.js - après import @adminjs/prisma');
  const { Database, Resource, getModelByName } = await import('@adminjs/prisma');
  const { PrismaClient } = require('@prisma/client');
  const bcrypt = require('bcryptjs');

  AdminJS.registerAdapter({ Database, Resource });

  const prisma = new PrismaClient();

  // Contrôle d'accès générique : les admins voient/font tout,
  // les agents n'ont que les droits explicitement autorisés.
  function accessControl({ agentCanView = false, agentCanEdit = false } = {}) {
    const isAdmin = ({ currentAdmin }) => currentAdmin?.role === 'ADMIN';
    const canView = ({ currentAdmin }) => isAdmin({ currentAdmin }) || (currentAdmin?.role === 'AGENT' && agentCanView);
    const canEdit = ({ currentAdmin }) => isAdmin({ currentAdmin }) || (currentAdmin?.role === 'AGENT' && agentCanEdit);

    return {
      list: { isAccessible: canView, isVisible: canView },
      show: { isAccessible: canView },
      edit: { isAccessible: canEdit },
      new: { isAccessible: isAdmin },
      delete: { isAccessible: isAdmin },
    };
  }

  const admin = new AdminJS({
    resources: [
      {
        resource: { model: getModelByName('User'), client: prisma },
        options: {
          properties: {
            passwordHash: { isVisible: false }, // jamais affiché ni éditable directement
            password: {
              type: 'password',
              isVisible: { list: false, show: false, edit: true, filter: false },
              isRequired: false, // requis manuellement seulement à la création, voir hook ci-dessous
            },
          },
          actions: {
            ...accessControl(), // admin uniquement
            new: {
              ...accessControl().new,
              before: async (request) => {
                if (request.payload && request.payload.password) {
                  request.payload.passwordHash = await bcrypt.hash(request.payload.password, 10);
                  delete request.payload.password;
                } else if (request.method === 'post') {
                  throw new Error('Le mot de passe est requis pour créer un compte');
                }
                return request;
              },
            },
            edit: {
              ...accessControl().edit,
              before: async (request) => {
                // À l'édition, le mot de passe est optionnel : on ne le change que si rempli
                if (request.payload && request.payload.password) {
                  request.payload.passwordHash = await bcrypt.hash(request.payload.password, 10);
                }
                if (request.payload) {
                  delete request.payload.password;
                }
                return request;
              },
            },
          },
        },
      },
      {
        resource: { model: getModelByName('Client'), client: prisma },
        options: { actions: accessControl() }, // admin uniquement
      },
      {
        resource: { model: getModelByName('ClientIp'), client: prisma },
        options: { actions: accessControl() }, // admin uniquement
      },
      {
        resource: { model: getModelByName('ApiToken'), client: prisma },
        options: { actions: accessControl() }, // admin uniquement
      },
      {
        resource: { model: getModelByName('Ceiling'), client: prisma },
        options: { actions: accessControl() }, // admin uniquement
      },
      {
        resource: { model: getModelByName('VoucherCode'), client: prisma },
        options: {
          // Les codes sont ajoutés via l'API (/stock/replenish ou /stock/import), pas
          // depuis AdminJS directement — trop risqué d'éditer un code à la main.
          // Les agents peuvent seulement consulter (savoir ce qui reste, ce qui a été utilisé).
          actions: accessControl({ agentCanView: true }),
        },
      },
      {
        resource: { model: getModelByName('StockThreshold'), client: prisma },
        options: { actions: accessControl({ agentCanView: true, agentCanEdit: true }) },
      },
      {
        resource: { model: getModelByName('StockMovement'), client: prisma },
        options: { actions: accessControl({ agentCanView: true } ) }, // agent : lecture seule
      },
      {
        resource: { model: getModelByName('Recharge'), client: prisma },
        options: { actions: accessControl({ agentCanView: true } ) }, // agent : lecture seule
      },
      {
        resource: { model: getModelByName('Notification'), client: prisma },
        options: { actions: accessControl({ agentCanView: true, agentCanEdit: true }) }, // agent peut marquer comme lu
      },
      {
        resource: { model: getModelByName('AuditLog'), client: prisma },
        options: { actions: accessControl() }, // admin uniquement (logs de sécurité sensibles)
      },
      {
        resource: { model: getModelByName('AppSettings'), client: prisma },
        options: { actions: accessControl() }, // admin uniquement — page Paramètres (point 9)
      },
    ],
    rootPath: '/admin',
    branding: { companyName: 'Iwaco — Recharge System' },
  });

  return admin;
}

module.exports = buildAdmin;
