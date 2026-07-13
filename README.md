# Distributeur de Recharges — Iwaco

API Node.js (Fastify + Prisma + PostgreSQL) pour la distribution sécurisée de recharges.

## Prérequis
- Node.js 18+
- PostgreSQL installé et démarré

## Installation

```bash
npm install
```

## Configuration

1. Copie `.env.example` vers `.env` :
   ```bash
   cp .env.example .env
   ```
2. Édite `.env` et renseigne tes vrais identifiants PostgreSQL dans `DATABASE_URL`.

## Base de données

```bash
# Crée la base si elle n'existe pas
createdb recharges

# Génère le Prisma Client
npx prisma generate

# Crée les tables (migration)
npx prisma migrate dev --name init
```

## Démarrage

```bash
npm run dev
```

Le serveur démarre sur `http://localhost:3000`.

Vérifie que tout fonctionne :
```bash
curl http://localhost:3000/health
```

Tu dois voir : `{"status":"ok","database":"connected",...}`

## Structure du projet

```
src/
├── app.js              # Point d'entrée
├── config/
│   ├── prisma.js       # Client Prisma (singleton)
│   └── logger.js       # Logger Pino
├── routes/             # Définition des endpoints
├── controllers/        # Logique de traitement des requêtes
├── services/           # Logique métier (ex: anti-collision recharge)
├── middlewares/         # Auth, vérif IP, rate limiting
└── jobs/                # Tâches cron (notifications, seuils)

prisma/
└── schema.prisma       # Schéma de base de données
```

## Prochaines étapes de développement
- [ ] Service d'authentification (JWT)
- [ ] Middleware de vérification IP
- [ ] Endpoint de création de recharge (avec anti-collision)
- [ ] Gestion des plafonds
- [ ] Gestion du stock
- [ ] Système de notifications (cron)
- [ ] Back-office (AdminJS)
