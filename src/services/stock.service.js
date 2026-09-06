const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const VALID_OPERATORS = ['INWI', 'ORANGE', 'IAM'];
const VALID_ENVIRONMENTS = ['DEV', 'PROD'];

async function getAllStock() {
  const grouped = await prisma.voucherCode.groupBy({
    by: ['operator', 'denomination', 'environment'],
    where: { isUsed: false },
    _count: { id: true },
  });

  const thresholds = await prisma.stockThreshold.findMany();
  const thresholdMap = new Map(
    thresholds.map((t) => [`${t.operator}_${t.denomination}`, t.lowStockThreshold])
  );

  return grouped.map((g) => ({
    operator: g.operator,
    denomination: g.denomination,
    environment: g.environment,
    quantity: g._count.id,
    lowStockThreshold: thresholdMap.get(`${g.operator}_${g.denomination}`) ?? 10,
  }));
}

async function replenishStock({ operator, denomination, codes, userId, environment = 'PROD' }) {
  if (!Array.isArray(codes) || codes.length === 0) {
    throw new Error('Au moins un code est requis pour alimenter le stock');
  }
  if (!VALID_ENVIRONMENTS.includes(environment)) {
    throw new Error(`Environnement invalide : ${environment} (attendu DEV ou PROD)`);
  }

  return prisma.$transaction(async (tx) => {
    const result = await tx.voucherCode.createMany({
      data: codes.map((code) => ({ operator, denomination, environment, code: code.trim() })),
      skipDuplicates: true,
    });

    await tx.stockMovement.create({
      data: { operator, denomination, environment, userId, quantity: result.count, type: 'MANUAL' },
    });

    await tx.stockThreshold.upsert({
      where: { operator_denomination: { operator, denomination } },
      update: {},
      create: { operator, denomination, lowStockThreshold: Number(process.env.DEFAULT_LOW_STOCK_THRESHOLD) || 10 },
    });

    return { insertedCount: result.count, skippedCount: codes.length - result.count };
  });
}

function parseVoucherCsv(csvText) {
  const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length === 0) throw new Error('Fichier CSV vide');

  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const expectedColumns = ['operator', 'denomination', 'code'];
  const hasValidHeader = expectedColumns.every((col) => header.includes(col));
  if (!hasValidHeader) throw new Error(`En-tête CSV invalide. Attendu au minimum : ${expectedColumns.join(',')}`);

  const operatorIdx = header.indexOf('operator');
  const denominationIdx = header.indexOf('denomination');
  const codeIdx = header.indexOf('code');
  const environmentIdx = header.indexOf('environment'); // -1 si absente : PROD par défaut

  const groups = new Map();
  const errors = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const operator = (cols[operatorIdx] || '').toUpperCase();
    const denomination = Number(cols[denominationIdx]);
    const code = cols[codeIdx];
    const environment = environmentIdx >= 0 && cols[environmentIdx] ? cols[environmentIdx].toUpperCase() : 'PROD';

    if (!VALID_OPERATORS.includes(operator)) {
      errors.push({ line: i + 1, reason: `Opérateur invalide : ${operator}` });
      continue;
    }
    if (!Number.isFinite(denomination) || denomination <= 0) {
      errors.push({ line: i + 1, reason: `Dénomination invalide : ${cols[denominationIdx]}` });
      continue;
    }
    if (!code || code.length < 4) {
      errors.push({ line: i + 1, reason: `Code invalide ou trop court : "${code}"` });
      continue;
    }
    if (!VALID_ENVIRONMENTS.includes(environment)) {
      errors.push({ line: i + 1, reason: `Environnement invalide : ${environment}` });
      continue;
    }

    const key = `${operator}_${denomination}_${environment}`;
    if (!groups.has(key)) groups.set(key, { operator, denomination, environment, codes: [] });
    groups.get(key).codes.push(code);
  }

  return { groups: Array.from(groups.values()), errors };
}

async function importStockFromCsv(csvText, userId) {
  const { groups, errors } = parseVoucherCsv(csvText);
  let insertedCount = 0;
  let skippedCount = errors.length;

  for (const group of groups) {
    const result = await replenishStock({
      operator: group.operator, denomination: group.denomination,
      environment: group.environment, codes: group.codes, userId,
    });
    insertedCount += result.insertedCount;
    skippedCount += result.skippedCount;
  }

  return { insertedCount, skippedCount, errors };
}
function generateTestCodes({ operator, denomination, quantity, environment }) {
  const codes = [];
  for (let i = 0; i < quantity; i++) {
    const rand = require('crypto').randomBytes(4).toString('hex').toUpperCase();
    codes.push(`${operator}-${denomination}-TEST-${rand}-${i}`);
  }
  return codes;
}
module.exports.generateTestCodes = generateTestCodes;
module.exports = { getAllStock, replenishStock, importStockFromCsv };
