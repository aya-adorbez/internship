const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const email = 'client@testcorp.com';
  const newPassword = 'Test1234!';
  const passwordHash = await bcrypt.hash(newPassword, 10);

  const user = await prisma.user.update({
    where: { email },
    data: { passwordHash },
  });

  console.log(`✅ Mot de passe réinitialisé pour ${user.email} (id: ${user.id})`);
}

main()
  .catch((err) => console.error('❌ Erreur :', err.message))
  .finally(() => prisma.$disconnect());