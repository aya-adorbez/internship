# Changelog — Complétion du projet

## 🔄 Refonte majeure : gestion du stock par VRAIS codes (Option B confirmée)

Suite à la confirmation qu'Iwaco vend un vrai stock de codes de recharge (comme des
cartes à gratter, pas un simple compteur), le système de stock a été entièrement repensé.

### Ce qui a changé dans le schéma (`prisma/schema.prisma`)

- ❌ **Supprimé** : le modèle `Stock` (compteur `quantity` par opérateur/dénomination)
- ✅ **Ajouté** : `VoucherCode` — une ligne par code réel, avec `code` (unique), `isUsed`,
  `usedAt`, et un lien vers la `Recharge` qui l'a consommé
- ✅ **Ajouté** : `StockThreshold` — le seuil d'alerte "stock faible", maintenant séparé
  puisqu'il n'y a plus de ligne "compteur" pour le porter
- ✏️ **Modifié** : `StockMovement` référence maintenant `operator`/`denomination`
  directement (au lieu d'un `stockId`), pour tracer les lots de codes importés
- ✏️ **Modifié** : `Recharge` a maintenant une relation optionnelle vers `VoucherCode`

### Ce qui a changé dans le code

- `recharge.service.js` — Le cœur du changement : la transaction verrouille maintenant
  **un code précis et disponible** (`FOR UPDATE SKIP LOCKED` — bonus : ça améliore aussi
  la concurrence, deux requêtes simultanées prennent chacune un code différent au lieu
  de faire la queue). Ce code est marqué `isUsed: true` uniquement si tout réussit.
- `recharge.route.js` — La réponse API inclut maintenant **`voucherCode`** : le vrai
  code à transmettre au client, uniquement présent si `status: SUCCESS`.
- `stock.service.js` — `replenishStock()` prend maintenant un tableau de **vrais codes**
  (pas une quantité). L'import CSV attend une colonne `code` (voir `examples/stock-import-example.csv`
  mis à jour).
- `stock.route.js` — `/stock/replenish` attend maintenant `{ operator, denomination, codes: [...] }`.
- `admin/setup.js` — AdminJS expose maintenant `VoucherCode` (lecture seule pour les
  agents — trop risqué d'éditer un code à la main) et `StockThreshold` (agents peuvent
  ajuster le seuil).
- `admin.routes.js` — Le dashboard admin compte maintenant les vrais codes non utilisés.
- `prisma/seed.js` — Génère 100 vrais codes de test par opérateur/dénomination
  (corrigé au passage : un bug de double-import `crypto` empêchait le seed de tourner).

### ⚠️ Action requise : nouvelle migration

Le schéma a changé structurellement (table `stock` supprimée, `voucher_codes` et
`stock_thresholds` créées). Il faut relancer une migration :

```powershell
npx prisma migrate dev --name voucher_codes_refactor
npx prisma generate
npm run seed
```

**Note** : cette migration va supprimer ta table `stock` existante. Comme c'est ta base
de développement/test, ce n'est pas grave — mais si tu avais des données de test
précieuses dedans, elles seront perdues (le seed les recréera de toute façon).

### Exemple concret du nouveau comportement

Avant : `{"status": "SUCCESS", "rechargeId": "..."}`
Maintenant : `{"status": "SUCCESS", "rechargeId": "...", "voucherCode": "INWI-10-A3F92B-42"}`

C'est ce `voucherCode` que PayMobile devra transmettre à son utilisateur final pour
qu'il puisse effectivement créditer son téléphone.

---

Ce document liste tout ce qui a été ajouté ou modifié par rapport à ton zip d'origine,
pour couvrir les points manquants identifiés dans le CDC.

## Fichiers créés

- `src/services/client.service.js` — Provisioning complet d'un client (User + Client
  + IPs + Tokens DEV/PROD + Plafonds, en une transaction) + email de bienvenue.
- `src/routes/admin.routes.js` — Routes admin :
  - `GET/POST /admin/clients`, `GET/PATCH /admin/clients/:id`
  - `GET /admin/dashboard` (stats globales)
  - `GET /admin/logs` (audit logs filtrables)
  - `GET /admin/notifications`, `PATCH /admin/notifications/:id/read`, `PATCH /admin/notifications/read-all`
- `src/routes/client-portal.routes.js` — Dashboard client :
  - `GET /client/me` (profil, contrat, IPs, plafonds)
  - `GET /client/history` (historique filtrable)
  - `GET /client/dashboard` (stats de consommation)
  - Toutes ces routes sont scopées au `clientId` du token JWT — jamais modifiable par le client.
- `src/config/metrics.js` + `src/routes/metrics.route.js` — Monitoring Prometheus (`GET /metrics`).
- `scripts/test-cron.js` — Permet de tester manuellement les cron jobs sans attendre leur horaire.
- `examples/stock-import-example.csv` — Exemple de fichier pour tester l'import CSV.

## Fichiers modifiés

- `src/services/auth.service.js` — Le login renvoie maintenant `clientId` si le compte est un CLIENT.
- `src/routes/auth.routes.js` — Le JWT signé inclut maintenant `clientId`.
- `src/services/stock.service.js` — Ajout de `importStockFromCsv()`.
- `src/routes/stock.route.js` — Ajout de `POST /stock/import` (upload de fichier).
- `src/admin/setup.js` — **Important** : ce fichier ne contenait PAS encore la séparation
  des droits Agent/Admin qu'on avait pourtant préparée ensemble avant. C'est corrigé :
  les agents n'ont accès qu'à Stock (lecture+écriture), StockMovement (lecture),
  Recharge (lecture), Notification (lecture+écriture). Tout le reste (Client, User,
  ApiToken, Ceiling, ClientIp, AuditLog) est réservé aux admins uniquement.
- `src/jobs/cron.js` — Les fonctions `checkContractExpiration` et `checkAuthFailures`
  sont maintenant exportées séparément pour pouvoir être testées manuellement.
- `src/app.js` — Enregistrement des nouvelles routes + plugin `@fastify/multipart`.
- `package.json` — Ajout de `@fastify/multipart` et `prom-client`.

## ⚠️ Correction importante par rapport au document qu'on t'avait donné

Le document affirmait qu'il manquait le package `pg`. **C'est faux** : Prisma utilise
son propre moteur interne (Rust) pour parler à PostgreSQL, il n'a jamais besoin du
package `pg`. Je ne l'ai donc pas ajouté — ça aurait été une dépendance inutile.

## Ce qui n'a PAS été fait (à faire toi-même ou à décider avec ton encadrant)

- **Frontend React** — Comme confirmé dans l'analyse précédente, aucune interface
  React n'existe dans ce projet. Tout ce qu'on a construit ici est le **backend/API**
  uniquement. Il faudra un vrai projet frontend séparé (React, Vue, ou autre) qui
  consomme ces routes.
- **Sentry** — Nécessite un vrai compte Sentry (gratuit mais à créer). Le monitoring
  de base est couvert par `/metrics` (Prometheus) à la place, qui ne nécessite aucun compte.
- Les questions posées à ton encadrant (crédit réel opérateur télécom, priorités, etc.)
  restent à clarifier — certaines pourraient changer l'architecture.

## Comment installer chez toi

```powershell
npm install
npx prisma generate
# Le schéma n'a pas changé, donc pas besoin de nouvelle migration
npm run seed          # si pas déjà fait
npm run dev
```

### Tester les nouvelles routes (exemples)

```powershell
# Dashboard admin (avec un token admin)
curl http://localhost:3000/admin/dashboard -H "Authorization: Bearer TON_JWT_ADMIN"

# Créer un client
curl -X POST http://localhost:3000/admin/clients `
  -H "Authorization: Bearer TON_JWT_ADMIN" -H "Content-Type: application/json" `
  -d '{"email":"nouveau@client.com","companyName":"Nouveau Client SARL","contractStart":"2026-01-01","contractEnd":"2027-01-01","allowedIps":["127.0.0.1"],"ceilings":[{"operator":"INWI","periodType":"MONTHLY","maxAmount":500,"maxCount":50}]}'

# Import CSV du stock (nécessite un outil comme Postman pour l'upload de fichier,
# curl fonctionne aussi avec -F)
curl -X POST http://localhost:3000/stock/import `
  -H "Authorization: Bearer TON_JWT_AGENT_OU_ADMIN" `
  -F "file=@examples/stock-import-example.csv"

# Tester les cron jobs manuellement
npm run test:cron:contract
npm run test:cron:auth

# Métriques Prometheus
curl http://localhost:3000/metrics
```
