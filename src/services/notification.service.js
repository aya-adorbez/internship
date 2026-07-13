const { PrismaClient } = require('@prisma/client');
const { sendEmail } = require('./email.service');
const prisma = new PrismaClient();

async function notify({ type, target, clientId, message, metadata, emailTo }) {
  const notification = await prisma.notification.create({
    data: { type, target, clientId, message, metadata },
  });

  if (emailTo) {
    await sendEmail({
      to: emailTo,
      subject: `[Iwaco] ${message}`,
      text: message,
    });
  }

  return notification;
}

// Récupère les emails des admins (pour les notifications ADMIN)
async function getAdminEmails() {
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { email: true } });
  return admins.map((a) => a.email);
}

async function getAgentEmails() {
  const agents = await prisma.user.findMany({ where: { role: 'AGENT' }, select: { email: true } });
  return agents.map((a) => a.email);
}

async function getClientEmail(clientId) {
  const client = await prisma.client.findUnique({ where: { id: clientId }, include: { user: true } });
  return client?.user?.email;
}

module.exports = { notify, getAdminEmails, getAgentEmails, getClientEmail };