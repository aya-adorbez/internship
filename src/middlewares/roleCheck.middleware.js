function roleCheck(allowedRoles) {
  return async function (request, reply) {
    try {
      await request.jwtVerify();
    } catch (err) {
      return reply.code(401).send({ error: 'Non autorisé', message: 'Token invalide ou manquant' });
    }

    const userRole = request.user.role;

    if (!allowedRoles.includes(userRole)) {
      return reply.code(403).send({
        error: 'Accès refusé',
        message: `Rôle requis : ${allowedRoles.join(' ou ')}`,
      });
    }
  };
}

module.exports = roleCheck;