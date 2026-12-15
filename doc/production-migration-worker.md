# Doz Manager — worker de migration PostgreSQL

Le worker prépare la base **avant** le déploiement de la nouvelle API. Il exécute exclusivement `prisma migrate deploy` à partir des migrations de son image. Il n’accepte ni commande, ni URL de base, ni données de requête. Il ne se déclenche pas au démarrage de son conteneur ni au démarrage de l’API.

## Construction et vérification locale

Construire la cible `migration-worker` depuis la racine. Pour une livraison, utiliser un checkout propre du commit validé : `RELEASE_SHA` identifie ce build, mais ne prouve pas à lui seul que le contexte était propre. Déployer ensuite l’image immuable dont le digest a été enregistré.

```sh
export RELEASE_SHA="$(git rev-parse HEAD)"
docker build --platform linux/amd64 -f apps/api/Dockerfile \
  --target migration-worker --build-arg RELEASE_SHA \
  -t "doz-manager-migration-worker:$RELEASE_SHA" .
```

`bash scripts/smoke-production-containers.sh` vérifie les migrations dans une base jetable, puis l’API et le web. Le worker local écoute sur un port publié uniquement en loopback ; ce test ne reproduit pas l’authentification de la passerelle Scaleway. Les tests inclus dans `pnpm test` couvrent la concurrence, la vérification de la révision et l’arrêt sur échec, réponse ambiguë ou timeout.

## Contrat HTTP et script de livraison

- `GET /health` renvoie `200` avec `{ "revision": "<SHA>", "outcome": "ready" }`. Cette réponse identifie l’image démarrée ; elle ne teste pas la connexion à la base.
- `POST /migrate` exige `X-Release-Sha` égal au SHA embarqué et aucun corps ni paramètre d’URL. `200` avec `outcome: "succeeded"` et le SHA attendu est la seule réponse de succès. Révision différente : `412`. Migration déjà active sur ce processus : `409`. Échec de Prisma : `500`. Exécution interrompue ou état incertain : `504` si une réponse peut encore être envoyée.
- Le worker ne journalise que le SHA et l’issue. Il ne transmet pas les sorties brutes de Prisma, susceptibles de contenir des détails sensibles. En cas d’incident, vérifier l’état des migrations et le schéma via un accès privé autorisé ; ne pas relancer à l’aveugle. Voir la [procédure d’exploitation](production-operations.md).

Le script `node scripts/invoke-migration-worker.mjs` est destiné à une future étape GitHub Actions protégée. Lui fournir `MIGRATION_WORKER_ORIGIN` (origine HTTPS exacte, sans chemin), `RELEASE_SHA` et `MIGRATION_WORKER_IAM_TOKEN` (secret injecté uniquement dans cette étape). Il envoie `X-Auth-Token` à la passerelle, vérifie `/health`, puis envoie **un** POST, sans suivre de redirection ni réessayer. Il sort avec un code non nul sur tout résultat non confirmé ; le futur workflow doit exiger sa réussite avant de déployer l’API, sans `continue-on-error` ni exécution inconditionnelle.

## Conditions avant tout déploiement

- **IAM obligatoire :** configurer le Serverless Container comme **privé** derrière la passerelle Scaleway, dans un namespace dédié et rattaché au Private Network PostgreSQL. Le code ne valide pas lui-même `X-Auth-Token`. Ne jamais router de trafic non filtré vers ce service. Vérifier côté Scaleway qu’un appel sans clé ou avec une clé hors périmètre est rejeté avant d’autoriser le pipeline. La clé dédiée reçoit uniquement `ContainersPrivateAccess` restreint au namespace ; elle ne va pas dans le conteneur.
- Injecter `DATABASE_URL` comme secret runtime du worker, avec les permissions de migration nécessaires et sans endpoint PostgreSQL public. Ne pas réutiliser la clé Clerk ni rendre le worker accessible depuis le navigateur.
- Sérialiser les livraisons et ne pas annuler automatiquement une migration en cours. Le worker refuse deux appels simultanés dans un même processus ; Prisma garde son verrou consultatif PostgreSQL entre processus. Ce verrou ne déduplique pas deux appels successifs : le pipeline doit déclencher une seule fois et ne jamais retenter automatiquement. Un appel HTTP interrompu ne libère pas le verrou local tant que la commande n’a pas fini.
- Le délai local de **15 min** limite l’exécution de Prisma ; le script attend au plus **16 min** pour le POST. Ce sont des valeurs de préparation, non mesurées en production. Configurer et vérifier un délai Scaleway compatible, supérieur à celui du worker, et un délai de job suffisant. Une expiration ne prouve pas qu’aucun SQL n’a été appliqué.

Aucun workflow de déploiement, secret GitHub, namespace, règle IAM ou service Scaleway n’a été créé. La compatibilité réelle avec l’ingress et le réseau privé Scaleway reste à vérifier après autorisation.

Sources officielles consultées le 13 décembre 2026 : [verrouillage Prisma Migrate](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/development-and-production#advisory-locking), [authentification des conteneurs privés Scaleway](https://www.scaleway.com/en/docs/serverless-containers/network-and-security/create-auth-token-from-console/).
