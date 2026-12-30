# Sonde temporaire de connexion Serverless → PostgreSQL

Le [run nº 10](https://github.com/NumaB/home-manager/actions/runs/52500560026) a atteint le worker sans résultat final confirmé. L’opérateur a observé `migration: started`, puis un refus PostgreSQL `CONNECT` avec le compte `doz_manager`. Après correction des permissions dans Scaleway, les trois contrôles `CONNECT`, `USAGE` et `CREATE` sont vrais et la connexion DBeaver avec ce compte passe. L’inventaire de `doz_manager` depuis le bastion n’a trouvé ni historique Prisma, ni tables ni enums attendus. Le worker est rattaché au réseau privé. Cela ne prouve pas la cible effective du worker ni l’issue exacte de son POST.

Pour utiliser le secret injecté dans le worker plutôt qu’une copie opérateur, voir le [diagnostic depuis le worker existant](production-worker-db-check.md). Cette option nécessite un redéploiement distinct et ne vérifie pas l’état historique des livraisons.

## Préparation et limites

L’image séparée ne contient ni application ni Prisma. Elle ouvre le port requis par Serverless Containers et retourne toujours `404`, sans action liée aux requêtes HTTP. À chaque démarrage de processus, elle tente une seule connexion avec TLS vérifié et exécute `BEGIN READ ONLY`, un `SELECT` de métadonnées, puis `ROLLBACK`. Le résultat ne contient que des booléens ou une catégorie d’erreur ; jamais d’URL, de nom d’hôte, d’identifiant, de mot de passe, ni de texte d’exception. Un redémarrage de la plateforme peut produire une nouvelle lecture, sans écriture SQL.

Construction locale pour les tests, sans fournir de secret :

```sh
docker buildx build --platform linux/amd64 --load \
  -f scripts/production-db-probe.Dockerfile -t doz-db-probe:local .
node --test scripts/production-db-probe.test.mjs
```

## Publication séparée après autorisation

La tentative de publication locale du 30 décembre 2026 a échoué et le tag dédié n’était pas visible après coup. La cause n’a pas été établie. Le workflow manuel **Publish production DB probe image** utilise le secret de registre déjà configuré dans l’environnement GitHub `production`, uniquement à l’étape de publication.

Après fusion, attendre la CI du SHA exact sur `main` et obtenir l’autorisation de publication. Dans **Actions → Publish production DB probe image → Run workflow**, choisir `main` et la cible `standalone`, puis lancer une seule fois. Le workflow construit sans secret, puis pousse uniquement `db-probe:diagnostic-<SHA>-<RUN_ID>` dans le registre privé et indique la référence et le digest vérifié dans le résumé. Si le push ou la relecture échoue, vérifier l’état du tag avant toute nouvelle tentative.

La publication n’injecte pas `DATABASE_URL`, ne crée pas de conteneur et ne lance ni livraison ni migration. L’autorisation de créer et démarrer le conteneur, et la vérification du coût, sont distinctes. Ne pas utiliser `Production delivery`, une image de migration ni un tag de livraison existant.

## Exécution ponctuelle après autorisation

1. Dans **Serverless → Containers**, projet `doz-manager-production`, Paris, créer un **nouveau** conteneur `doz-db-probe-temp` à partir de l’image dédiée publiée. Ne pas modifier `doz-manager-migrations`.
2. Rattacher le conteneur au **Private Network `doz-manager-production`**, avec port `8080`, health check **TCP** (pas HTTP), visibilité **Private**, HTTPS uniquement, endpoint standard désactivé et aucun endpoint d’entrée privé. Régler **min = 1, max = 1** pour lancer le processus au démarrage sans appel HTTP. La réplique reste active jusqu’à sa suppression et peut être facturée.
3. Dans **Secrets**, saisir la copie fiable de `DATABASE_URL` (endpoint privé, rôle et base `doz_manager`, schéma `public` ou implicite). Ne pas la fournir comme variable ordinaire, argument de build ou de shell. Dans les variables ordinaires, ajouter `POSTGRES_CA_BASE64` avec le certificat CA **public** de cette instance (le même fichier que pour DBeaver), encodé sur une seule ligne. Sur macOS : `base64 < /chemin/vers/ca.pem | tr -d '\n' | pbcopy`. Le client exige une CA et vérifie aussi le nom ou l’adresse de l’endpoint dans le certificat ; privilégier l’hôte certifié de l’endpoint privé, ne jamais désactiver la validation.
4. Déployer **uniquement la sonde** et lire dans Cockpit/Grafana les lignes `Database probe:` de ce conteneur. Les cinq valeurs à `true` confirment la base, le rôle, `CONNECT` et les deux droits de schéma (`USAGE`, `CREATE`). Les images publiées avant l’ajout de `CONNECT` n’affichent que quatre valeurs. Une erreur ou l’absence de logs ne prouve pas que PostgreSQL est inaccessible depuis le worker. En cas d’erreur TLS, vérifier la CA et l’hôte, pas les permissions de migration.
5. Supprimer le conteneur temporaire après lecture du résultat ; vérifier que ses secrets d’exécution ne sont plus associés à une ressource. La suppression éventuelle du tag de diagnostic est distincte : ne toucher à aucune image de livraison.

La sonde réutilise l’hôte, le port et les identifiants de la copie, mais applique ses propres paramètres TLS stricts et ne reproduit pas la chaîne de connexion Prisma octet pour octet. Un succès confirme **sonde Serverless → PostgreSQL** avec ces paramètres, pas la valeur actuellement injectée dans le worker, ni la sûreté d’un nouveau POST. Ne relancer ni la livraison, ni `/migrate`.

Références consultées le 29 décembre 2026 : [Scaleway — déployer un Serverless Container, réseau privé et secrets](https://www.scaleway.com/en/docs/serverless-containers/deployment/deploy-container/), [Scaleway — vérifier le certificat PostgreSQL](https://www.scaleway.com/en/docs/managed-databases-for-postgresql-and-mysql/api-cli/verify-ca-postgresql/), [Scaleway — logs Serverless dans Cockpit](https://www.scaleway.com/en/docs/serverless-containers/monitoring/monitor-container/).
