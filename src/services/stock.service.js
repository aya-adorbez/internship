const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function getAllStock() {
  return prisma.stock.findMany({
    orderBy: [{ operator: 'asc' }, { denomination: 'asc' }],
  });
}

async function replenishStock({ operator, denomination, quantity, userId }) {
  return prisma.$transaction(async (tx) => {
    const stock = await tx.stock.upsert({
      where: { operator_denomination: { operator, denomination } },
      update: { quantity: { increment: quantity } },
      create: { operator, denomination, quantity, lowStockThreshold: 10 },
    });

    await tx.stockMovement.create({
      data: {
        stockId: stock.id,
        userId,
        quantity,
        type: 'MANUAL',
      },
    });

    return stock;
  });
}

module.exports = { getAllStock, replenishStock };