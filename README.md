# Doz Manager

Application privée de gestion de maison Doz Manager. Les décisions d’architecture retenues et les sujets encore ouverts sont détaillés dans [`doc/architecture-decisions.md`](doc/architecture-decisions.md).

## Prérequis

- Node.js **24** (minimum déclaré : 22.22)
- pnpm **10.34.3** (version épinglée dans `package.json`)
- Docker Compose

Le dépôt contient deux applications autonomes dans un monorepo pnpm : `apps/web` (TanStack Start) et `apps/api` (NestJS). Aucun package partagé, Nx ou Turborepo n’est introduit.

## Démarrage local

Depuis la racine :

```sh
pnpm install
cp .env.example .env
pnpm db:up
pnpm --filter @home-manager/api db:migrate:deploy
pnpm dev
```

`pnpm dev` lance les deux applications en parallèle :

- Web : <http://localhost:3000>
- API : <http://localhost:3001/api/health>
- Swagger UI (hors environnement `production`) : <http://localhost:3001/api/docs>
- Document OpenAPI JSON : <http://localhost:3001/api/docs-json>

Commandes séparées, pratiques pour développer dans deux terminaux :

```sh
pnpm db:up       # PostgreSQL local via Docker Compose
pnpm dev:web     # TanStack Start
pnpm dev:api     # NestJS (nécessite PostgreSQL démarré)
```

La base locale est persistée dans un volume Docker nommé `home-manager-postgres`. Pour l’arrêter sans supprimer ses données : `pnpm db:down`. Pour supprimer aussi les données locales : `docker compose down --volumes`.

La base de Compose est réservée au développement : elle n’est publiée que sur l’interface loopback et utilise l’authentification PostgreSQL `trust` pour éviter tout mot de passe dans le dépôt. Ne réutilisez jamais cette configuration pour un environnement partagé ou hébergé.

## Contrôles

```sh
pnpm format     # applique le formatage Prettier
pnpm lint       # vérification du formatage Prettier
pnpm typecheck  # TypeScript et génération du client Prisma
pnpm test       # tests unitaires minimaux des deux applications
pnpm build      # builds des deux applications
pnpm --filter @home-manager/web preview  # prévisualiser le build web localement
pnpm check      # ensemble des contrôles ci-dessus
```

La CI GitHub Actions exécute ces contrôles et des tests de démarrage HTTP sur une base PostgreSQL temporaire dédiée au job. Elle applique les migrations versionnées avec `prisma migrate deploy`; elle n’utilise aucune donnée de production et ne déploie rien. Il n’existe pas d’environnement hébergé de recette : les tests en CI ne sont pas un environnement persistant.

## Images de production

Les Dockerfiles [web](apps/web/Dockerfile) et [API](apps/api/Dockerfile) se construisent depuis la racine du monorepo. Voir le [guide de construction et de vérification locale](doc/production-containers.md). Ces images ne provisionnent ni ne déploient de services cloud.

## Environnement et configuration

`.env.example` ne contient que des valeurs de développement sans secret. Copiez-le en `.env` pour le développement local ; les fichiers `.env` réels sont ignorés par Git. L’API attend `DATABASE_URL` et utilise `API_PORT` (3001 par défaut). Le web utilise `WEB_PORT` (3000 par défaut).

Clerk est intégré à `apps/web` et NestJS. En local, le CLI écrit les clés de développement dans `apps/web/.env.local` (ignoré par Git) ; l’API lit sa clé secrète depuis ce fichier uniquement pour le développement local. Pour un nouveau clone, authentifiez le CLI et récupérez les clés de l’application de développement depuis `apps/web` avec `npx -y clerk@latest env pull`. En production, configurez séparément `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_AUTHORIZED_PARTIES`, `WEB_ORIGINS` et `VITE_API_BASE_URL` avec les valeurs de production. Il n’y a pas d’instance ni de configuration Clerk de recette pour le moment ; une recette pourra être réintroduite ultérieurement avec des clés et des URL qui lui sont propres. La clé publishable et les variables `VITE_*` sont intégrées au build web ; `CLERK_SECRET_KEY` est nécessaire au runtime de l’API et du serveur web, jamais au build ni dans le navigateur. Consultez la [checklist de déploiement Clerk](doc/clerk-deployment-checklist.md) avant une mise en production. Ne partagez pas les clés de développement et de production.

L’instance Clerk de développement est en mode **Invite-only**. La connexion se fait sur `/sign-in` et une inscription requiert un lien d’invitation valide. Les routes web sous `/_app` redirigent les visiteurs non authentifiés vers la connexion. NestJS vérifie le jeton Bearer Clerk sur toutes les routes sauf celles marquées explicitement publiques (`/api/health`), rattache l’identité à un membre PostgreSQL et attribue par défaut le rôle `USER`. `/api/auth/me` expose le membre courant et synchronise au mieux son nom depuis Clerk ; `useApiClient()` transmet le jeton de session aux appels REST.

Les rôles applicatifs restent en base. Aucun rôle n’est modifiable depuis le navigateur. Le calendrier des réservations est implémenté sur `/calendar` : affichage mensuel, création, modification et annulation, signalement non bloquant des chevauchements et votes lorsque l’approbation est activée. Les endpoints d’administration du réglage d’approbation et de désactivation des membres sont réservés aux `ADMIN` ; la page d’administration correspondante reste à développer.

### Bootstrap du premier administrateur

1. Envoyez une invitation à la personne depuis le Dashboard Clerk et faites-la se connecter à l’application. Au premier appel à `/api/auth/me`, son membre `USER` est créé en base.
2. Récupérez son identifiant Clerk (`user_...`) dans le Dashboard, puis exécutez depuis la racine :

   ```sh
   pnpm --filter @home-manager/api bootstrap:admin -- --clerk-user-id user_...
   ```

La commande vérifie que l’identifiant existe dans Clerk avant d’attribuer le rôle `ADMIN` en base. Elle ne crée aucun endpoint public de promotion.

## Versions et compromis du squelette

Versions directes retenues lors de la génération : TanStack Start 1.169.3, TanStack Router 1.170.45, Clerk TanStack Start 1.7.8 et `@clerk/backend` 3.26.4, React 19.3.1, Vite 8.3.4, NestJS 12.2.0, `@nestjs/swagger` 12.0.2, Prisma et `@prisma/client` 7.10.1, PostgreSQL 17.6 (image Docker) et TypeScript 5.9.3. Les dépendances sont épinglées précisément et le lockfile pnpm fait foi.

Prisma 7 utilise le générateur JavaScript `prisma-client-js` et l’adaptateur PostgreSQL `@prisma/adapter-pg`. Le générateur JavaScript conventionnel est gardé pour la compatibilité directe avec la compilation CommonJS de NestJS ; le nouveau générateur TypeScript nécessiterait un ajustement spécifique de la compilation/runtime. Les migrations Prisma sont versionnées dans `apps/api/prisma/migrations`; utilisez `db:migrate:dev` en développement et `db:migrate:deploy` avant un déploiement.

## Sujets explicitement encore ouverts

Ce dépôt n’entérine pas les décisions non prises dans le document d’architecture :

- vérifier avant tout plan réel les produits Scaleway à Paris, le moteur PostgreSQL et les contraintes du volume ; un squelette Terraform local existe dans [`infra/terraform`](infra/terraform/README.md), mais aucun plan ni provisionnement n’a eu lieu ;
- configurer le workspace et l’état distant HCP Terraform après la fusion de l’infrastructure sur `main` : le service est rétabli et l’organisation Free est prête, mais aucun workspace n’existe ; voir les [décisions d’architecture](doc/architecture-decisions.md) ;
- terminer la configuration Clerk de production après la mise en ligne HTTPS du web et de l’API ; l’instance de production existe déjà, mais Google OAuth reste en Testing (voir la [checklist de déploiement Clerk](doc/clerk-deployment-checklist.md)) ; Yahoo est reporté ;
- mettre en œuvre le workflow GitHub Actions de livraison ; la responsabilité prévue est Terraform pour l’infrastructure et les namespaces, GitHub Actions pour les ressources conteneur. Le dépôt ne contient encore aucun workflow de livraison ;
- tester le déploiement manuel en production, l’exécution privée des migrations, la restauration de la base et la procédure de retour arrière ;
- automatisation éventuelle des invitations Clerk depuis l’interface d’administration (les invitations se gèrent pour l’instant dans Clerk).

La PWA est une exigence du produit, mais le présent squelette n’ajoute pas encore de manifeste, service worker ou politique de cache hors ligne ; ces éléments restent une prochaine étape technique et ne sont pas implicites dans le rendu web minimal.

Seuls le développement local et la production sont actuellement prévus ; aucune recette hébergée n’est configurée. La base PostgreSQL hébergée est réservée à la production. Une recette pourra être réintroduite ultérieurement, après décision sur son coût, son isolation (base et identifiants distincts) et sa configuration Clerk ; aucune donnée de production ne devra y être copiée. Les tests de CI utilisent une base temporaire, pas un environnement hébergé.
