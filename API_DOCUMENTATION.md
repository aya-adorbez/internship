# Documentation API — Iwaco Distributeur de Recharges

Base URL (développement) : `http://localhost:3000`

## Authentification

| Qui | Comment | Header |
|---|---|---|
| Client externe (entreprise) | Token API fixe | `Authorization: Bearer dev_xxx` ou `prod_xxx` |
| Agent / Admin (back-office) | JWT (après login) | `Authorization: Bearer <jwt>` |
| Client externe (dashboard, humain) | JWT (après login) | `Authorization: Bearer <jwt>` |

**Important** : chaque token API (`dev_` ou `prod_`) donne accès à un pool de codes voucher **séparé et physiquement isolé**. Un token DEV ne peut jamais recevoir un code destiné à un vrai client final, et inversement.

---

## 1. Authentification back-office / dashboard client

### `POST /auth/login`
**Body** : `{ "email": "admin@iwaco.com", "password": "Admin123!" }`

**Réponse 200**
```json
{ "token": "eyJhbGc...", "user": { "id": "...", "email": "...", "role": "ADMIN", "clientId": null } }
```
`clientId` n'est présent (non-null) que si `role: CLIENT`. **Erreurs** : `401` identifiants invalides, `429` après 5 tentatives/minute.

---

## 2. API de recharge (clients externes)

### `POST /recharge`
**Headers** : `Authorization: Bearer <token API>`, `Content-Type: application/json`

**Body**
```json
{ "operator": "INWI", "denomination": 20, "phoneNumber": "0612345678", "idempotencyKey": "identifiant-unique" }
```

**Réponse 200 (succès)**
```json
{
  "status": "SUCCESS", "rechargeId": "uuid", "operator": "INWI", "amount": "20",
  "voucherCode": "INWI-20-A3F92B-12", "failureReason": null,
  "timestamp": "2026-07-30T10:00:00.000Z", "replay": false
}
```
Le code pioché provient automatiquement du pool DEV ou PROD selon le token utilisé.

**Réponses d'échec**
| Code HTTP | `status` | Raison |
|---|---|---|
| 401 | — | Token manquant/invalide |
| 403 | — | IP non autorisée ou contrat expiré |
| 409 | `FAILED_STOCK` | Aucun code disponible dans cet environnement |
| 402 | `FAILED_CEILING` | Plafond (montant ou nombre) dépassé |

Rate limit : configurable dynamiquement via `/api/admin/settings` (20/min par défaut).

---

## 3. Dashboard client (`role: CLIENT`, JWT requis)

### `GET /client/me`
Profil, contrat, IPs autorisées, plafonds, métadonnées des tokens. Inclut `isReadOnly` (true si contrat expiré ou compte désactivé).

### `POST /client/tokens/:environment/regenerate`
Le client régénère lui-même son token DEV ou PROD (révoque l'ancien). `:environment` = `dev` ou `prod`. Le nouveau token n'est affiché **qu'une seule fois**, dans la réponse.

### `GET /client/history?operator=&status=&dateFrom=&dateTo=&page=&pageSize=`
Historique du client connecté uniquement. Tous les filtres sont optionnels.

### `GET /client/history/report`
Export CSV de l'historique filtré.

### `GET /client/history/report/pdf`
Export PDF de l'historique filtré.

### `GET /client/dashboard`
Stats : recharges/montant du mois, répartition par opérateur, historique quotidien (30 jours).

### `GET /client/notifications?unreadOnly=true&type=CEILING_REACHED`
Notifications du client connecté uniquement.

### `PATCH /client/notifications/:id/read`
Marque une notification du client comme lue.

---

## 4. Administration (`role: ADMIN`, JWT requis sauf mention contraire)

### `GET /api/admin/clients?search=nomOuEmail`
Liste les clients, avec recherche optionnelle par nom ou email.

### `POST /api/admin/clients`
Crée un client complet (User + Client + IPs + Tokens DEV/PROD + Plafonds) et envoie un email de bienvenue avec lien vers `/docs`.

### `GET /api/admin/clients/:id`
Détail complet, inclut `isReadOnly` calculé.

### `PATCH /api/admin/clients/:id`
Body : `{ "isActive": false, "contractStart": "...", "contractEnd": "..." }` — tous les champs sont optionnels, au moins un requis.

### `POST /api/admin/clients/:id/ips`
Ajoute une IP autorisée. Body : `{ "ipAddress": "41.248.10.5" }`

### `DELETE /api/admin/clients/:id/ips/:ipId`
Retire une IP autorisée.

### `POST /api/admin/clients/:id/tokens/:environment/regenerate`
L'admin régénère le token DEV ou PROD d'un client (révoque l'ancien).

### `GET /api/admin/recharges?operator=&status=&clientSearch=&dateFrom=&dateTo=&page=&pageSize=`
Liste de **toutes** les recharges, tous clients confondus, avec filtres.

### `GET /api/admin/recharges/:id`
Détail complet d'une recharge, incluant `requestPayload`/`responsePayload` bruts (pour un modal de détail type Postman).

### `GET /api/admin/dashboard`
Stats globales + `dailyHistory` (recharges des 7 derniers jours, pour un graphique en barres) + `stockByOperator` (répartition du stock, pour un donut).

### `GET /api/admin/logs?action=&ip=&dateFrom=&dateTo=&page=`
Logs d'audit filtrables.

### `GET /api/admin/notifications?unreadOnly=true&type=`
### `PATCH /api/admin/notifications/:id/read`
### `PATCH /api/admin/notifications/read-all`
(`role: ADMIN` ou `AGENT`)

### `GET /api/admin/settings`
Paramètres globaux actuels (rate limit, préavis d'expiration de contrat).

### `PATCH /api/admin/settings`
Body : `{ "rateLimitPerMinute": 30, "contractExpiryNoticeDays": 10 }` — au moins un champ requis. Effet immédiat, sans redémarrage.

---

## 5. Gestion du stock (`role: ADMIN` ou `AGENT`, JWT requis)

### `GET /stock`
Vue agrégée : codes non utilisés par opérateur/dénomination/**environnement**.

### `POST /stock/replenish`
```json
{ "operator": "INWI", "denomination": 10, "codes": ["CODE-1", "CODE-2"], "environment": "PROD" }
```
`environment` optionnel, `PROD` par défaut.

### `POST /stock/import`
Upload CSV (`multipart/form-data`, champ `file`). Format :
```csv
operator,denomination,code,environment
INWI,10,8X92-KL03-99AZ,PROD
ORANGE,20,QQ12-ZZ00-11XY,DEV
```
La colonne `environment` est optionnelle (défaut `PROD` si absente).

---

## 6. Divers

### `GET /health` — pas d'authentification requise
### `GET /metrics` — Prometheus, à restreindre au réseau interne en production
### `GET /docs` — cette documentation, en HTML, publique

---

## Codes d'erreur communs

| Code | Signification |
|---|---|
| 400 | Requête mal formée |
| 401 | Authentification manquante ou invalide |
| 403 | Accès refusé (rôle, IP, contrat expiré) |
| 404 | Ressource introuvable |
| 409 | Conflit (ex : stock insuffisant) |
| 429 | Trop de requêtes (rate limit) |
| 500 | Erreur serveur |

## Notes pour l'intégrateur (client externe)

- Toujours générer un `idempotencyKey` unique par tentative logique de recharge.
- Le `voucherCode` doit être transmis à l'utilisateur final immédiatement ; non re-consultable plus tard.
- **Tester d'abord avec le token DEV** avant de passer en PROD — les deux pools de codes sont totalement séparés, aucun risque de gaspiller un vrai code pendant les tests d'intégration.
