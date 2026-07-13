async function buildAdmin() {
  const { default: AdminJS } = await import('adminjs');
  const { Database, Resource, getModelByName } = await import('@adminjs/prisma');
  const { PrismaClient } = require('@prisma/client');

  AdminJS.registerAdapter({ Database, Resource });

  const prisma = new PrismaClient();

  const admin = new AdminJS({
    resources: [
      { resource: { model: getModelByName('User'), client: prisma }, options: { properties: { passwordHash: { isVisible: false } } } },
      { resource: { model: getModelByName('Client'), client: prisma } },
      { resource: { model: getModelByName('ClientIp'), client: prisma } },
      { resource: { model: getModelByName('ApiToken'), client: prisma } },
      { resource: { model: getModelByName('Ceiling'), client: prisma } },
      {
        resource: { model: getModelByName('Stock'), client: prisma },
        options: {
          actions: {
            edit: {
              before: async (request, context) => {
                // On mémorise la quantité AVANT modification
                const { record } = context;
                if (record && record.id()) {
                  const original = await prisma.stock.findUnique({ where: { id: record.id() } });
                  request.payload = request.payload || {};
                  request.payload.__originalQuantity = original ? original.quantity : null;
                }
                return request;
              },
              after: async (response, request, context) => {
                const originalQuantity = request.payload && request.payload.__originalQuantity;
                const updatedRecord = response.record && response.record.params;

                if (updatedRecord && originalQuantity !== null && originalQuantity !== undefined) {
                  const newQuantity = Number(updatedRecord.quantity);
                  const delta = newQuantity - Number(originalQuantity);

                  if (delta !== 0) {
                    const currentAdmin = context.currentAdmin;
                    await prisma.stockMovement.create({
                      data: {
                        stockId: updatedRecord.id,
                        userId: currentAdmin ? currentAdmin.id : null,
                        quantity: delta,
                        type: 'MANUAL',
                      },
                    });
                  }
                }

                return response;
              },
            },
          },
        },
      },
      { resource: { model: getModelByName('StockMovement'), client: prisma } },
      { resource: { model: getModelByName('Recharge'), client: prisma } },
      { resource: { model: getModelByName('Notification'), client: prisma } },
      { resource: { model: getModelByName('AuditLog'), client: prisma } },
    ],
    rootPath: '/admin',
    branding: { companyName: 'Iwaco — Recharge System' },
  });

  return admin;
}

module.exports = buildAdmin;