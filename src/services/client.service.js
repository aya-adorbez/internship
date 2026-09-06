const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { PrismaClient } = require('@prisma/client');
const { sendEmail } = require('./email.service');
const prisma = new PrismaClient();

function generateToken(prefix) {
  return `${prefix}_${crypto.randomBytes(24).toString('hex')}`;
}

function generateTempPassword() {
  return crypto.randomBytes(9).toString('base64').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
}

async function createClient({ email, companyName, contractStart, contractEnd, allowedIps = [], ceilings = [],clientType = 'BUSINESS', createdByUserId }) {
  if (!email || !companyName || !contractStart || !contractEnd) {
    throw new Error('email, companyName, contractStart et contractEnd sont requis');
    if (new Date(contractStart) >= new Date(contractEnd)) {
  throw new Error('La date de fin de contrat doit être postérieure à la date de début');
}
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    throw new Error("Format d'email invalide");
  }
  const client = await tx.client.create({
  data: {
    userId: user.id, companyName, clientType,
    contractStart: new Date(contractStart), contractEnd: new Date(contractEnd),
    isActive: true,
  },
  });
  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser) {
    throw new Error('Un compte avec cet email existe déjà');
  }

  const tempPassword = generateTempPassword();
  const passwordHash = await bcrypt.hash(tempPassword, 10);
  const devToken = generateToken('dev');
  const prodToken = generateToken('prod');

  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({ data: { email, passwordHash, role: 'CLIENT' } });

    const client = await tx.client.create({
      data: {
        userId: user.id, companyName,
        contractStart: new Date(contractStart), contractEnd: new Date(contractEnd),
        isActive: true,
      },
    });

    if (allowedIps.length > 0) {
      await tx.clientIp.createMany({
        data: allowedIps.map((ip) => ({ clientId: client.id, ipAddress: ip })),
      });
    }

    if (clientType === 'BUSINESS') {
  await tx.apiToken.create({ data: { clientId: client.id, token: devToken, environment: 'DEV' } });
  await tx.apiToken.create({ data: { clientId: client.id, token: prodToken, environment: 'PROD' } });
}

    if (ceilings.length > 0) {
      await tx.ceiling.createMany({
        data: ceilings.map((c) => ({
          clientId: client.id, operator: c.operator, periodType: c.periodType,
          maxAmount: c.maxAmount ?? null, maxCount: c.maxCount ?? null,
        })),
      });
    }

    await tx.auditLog.create({
      data: {
        userId: createdByUserId || null, action: 'CLIENT_CREATED',
        details: { clientId: client.id, companyName, email },
      },
    });

    return { user, client };
  });
const tokensSection = clientType === 'BUSINESS' ? `Tokens API :\n Environnement DEV : ${devToken}\n Environnement PROD : ${prodToken}\n\n` : ''
  try {
    await sendEmail({
      to: email,
      subject: `Bienvenue chez Iwaco — Accès API pour ${companyName}`,
      text: `Bonjour,

Votre compte a été créé sur la plateforme de distribution de recharges Iwaco.

Identifiants de connexion (dashboard client) :
  Email : ${email}
  Mot de passe temporaire : ${tempPassword}
  (merci de le changer dès votre première connexion)

${tokensSection}Contrat :
  Début : ${new Date(contractStart).toLocaleDateString('fr-FR')}
  Fin   : ${new Date(contractEnd).toLocaleDateString('fr-FR')}

Documentation technique : ${process.env.APP_BASE_URL || 'http://localhost:3000'}/docs

Cordialement,
L'équipe Iwaco`,
    });
  } catch (emailErr) {
    console.error('⚠️  Échec envoi email de bienvenue (client créé quand même) :', emailErr.message);
  }

  return { clientId: result.client.id, userId: result.user.id, email, tempPassword, devToken, prodToken };
}

// Point 10 : recherche dans la liste des clients (par nom ou email)
async function listClients({ search } = {}) {
  const where = search
    ? {
        OR: [
          { companyName: { contains: search, mode: 'insensitive' } },
          { user: { email: { contains: search, mode: 'insensitive' } } },
        ],
      }
    : {};

  return prisma.client.findMany({
    where,
    include: {
      user: { select: { email: true, isActive: true } },
      _count: { select: { ips: true, tokens: true, ceilings: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
}

async function getClientById(id) {
  const client = await prisma.client.findUnique({
    where: { id },
    include: {
      user: { select: { email: true, isActive: true, createdAt: true } },
      ips: true,
      tokens: { select: { id: true, environment: true, isRevoked: true, lastUsedAt: true, createdAt: true } },
      ceilings: true,
    },
  });

  if (!client) return null;

  // Point : indicateur "lecture seule" calculé, pour le badge visuel frontend
  return { ...client, isReadOnly: !client.isActive || new Date() > client.contractEnd };
}

// Point 4 : mise à jour du statut ET des dates de contrat
async function updateClient(id, { isActive, contractStart, contractEnd }) {
  const data = {};
  if (isActive !== undefined) data.isActive = isActive;
  if (contractStart !== undefined) data.contractStart = new Date(contractStart);
  if (contractEnd !== undefined) data.contractEnd = new Date(contractEnd);

  if (Object.keys(data).length === 0) {
    throw new Error('Aucun champ à mettre à jour (isActive, contractStart ou contractEnd attendu)');
  }
if (data.contractStart && data.contractEnd && data.contractStart >= data.contractEnd) {
  throw new Error('La date de fin de contrat doit être postérieure à la date de début');
}
  return prisma.client.update({ where: { id }, data });
}

// Conservé pour compatibilité avec le code existant qui n'appelait que le statut
async function updateClientStatus(id, isActive) {
  return updateClient(id, { isActive });
}

// Point 3 : gestion CRUD des IP autorisées
async function addClientIp(clientId, ipAddress) {
  if (!ipAddress || typeof ipAddress !== 'string') {
    throw new Error('Une adresse IP valide est requise');
  }
  return prisma.clientIp.create({ data: { clientId, ipAddress } });
}

async function removeClientIp(clientId, ipId) {
  const ip = await prisma.clientIp.findUnique({ where: { id: ipId } });
  if (!ip || ip.clientId !== clientId) {
    throw new Error('IP introuvable pour ce client');
  }
  return prisma.clientIp.delete({ where: { id: ipId } });
}

// Point 2 : régénération d'un token API (révoque l'ancien, en crée un nouveau)
async function regenerateToken(clientId, environment) {
  if (!['DEV', 'PROD'].includes(environment)) {
    throw new Error('Environnement invalide (DEV ou PROD attendu)');
  }

  return prisma.$transaction(async (tx) => {
    await tx.apiToken.updateMany({
      where: { clientId, environment, isRevoked: false },
      data: { isRevoked: true },
    });

    const prefix = environment === 'DEV' ? 'dev' : 'prod';
    const newToken = await tx.apiToken.create({
      data: { clientId, token: generateToken(prefix), environment },
    });

    return newToken;
  });
}

module.exports = {
  createClient, listClients, getClientById, updateClient, updateClientStatus,
  addClientIp, removeClientIp, regenerateToken,
};
