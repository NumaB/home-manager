# Doz Manager — procédure d’exploitation en production

Procédure validée pour la préparation du déploiement. Elle n’est ni implémentée ni testée en production : aucun service ni snapshot de production n’existe actuellement. Voir les [décisions d’architecture](architecture-decisions.md) et la [passation de déploiement](production-deployment-next-agent-prompt.md).

## Avant chaque livraison

- Noter le SHA Git, les digests web et API réellement en service, le dernier état de migration connu et les paramètres runtime non sensibles nécessaires au redéploiement. Ne consigner ni jeton, ni clé, ni URL PostgreSQL avec identifiants.
- Conserver au moins le dernier couple web/API validé dans le registre privé. Si le déploiement Scaleway par digest n’est pas pris en charge, utiliser un tag unique non réécrit et vérifier qu’il pointe vers le digest prévu. Valider ce mécanisme de redéploiement avant de s’y fier ; intégrer le stockage des images au budget.
- Sérialiser les livraisons. La livraison normale suit l’ordre migration unique, API vérifiée, puis web. Le rollback applicatif redéploie une image connue **sans invoquer le worker ni annuler les migrations**. Le déclenchement du rollback doit rester manuel et protégé, comme la livraison de production.
- Pour une première livraison sans image précédente validée, prévoir un correctif en avant ou maintenir l’application hors service : aucun rollback applicatif n’est alors disponible.

## Incident : bloquer les nouvelles livraisons, puis choisir la réponse

Ne pas interrompre automatiquement une migration en cours. Ouvrir une trace d’incident avec les heures, les versions attendues et observées, les symptômes et les décisions, sans données personnelles ni secrets.

- **Migration en échec, timeout ou résultat ambigu.** Ne déployer ni l’API ni le web. Vérifier si le worker s’exécute encore, puis examiner ses logs, l’historique Prisma et le schéma réel. Une migration peut avoir appliqué seulement une partie du SQL. Ni relance automatique, ni changement d’état Prisma tant que l’état réel et la marche à suivre ne sont pas établis. Si l’ancienne API ne fonctionne plus en toute sécurité, suspendre les écritures.
- **Nouvelle API défectueuse après une migration réussie.** Si le schéma et les données actuels sont compatibles avec l’ancienne API, redéployer son image validée sans invoquer le worker. Si le nouveau web est déjà servi, revenir d’abord au web précédent lorsque celui-ci est compatible avec la nouvelle API ; tenir compte des clients qui utilisent encore le nouveau web. Si aucune transition sûre n’est possible, privilégier un correctif en avant.
- **Web seul défectueux.** Redéployer le web précédent et conserver la nouvelle API si elle reste compatible avec lui. Ne pas modifier PostgreSQL.
- **Données perdues ou corrompues.** Suspendre les écritures et préserver l’instance d’origine. Évaluer une réparation ciblée avant d’envisager une restauration. Ne pas restaurer automatiquement.

### Vérifier le retour au service

1. Confirmer que les révisions attendues sont réellement servies et que l’accueil et la politique de confidentialité répondent en HTTPS.
2. Vérifier `/api/health` : ce contrôle confirme que NestJS répond, pas que PostgreSQL est accessible.
3. Depuis le web de production, vérifier une lecture authentifiée du calendrier avec un compte autorisé. Contrôler les erreurs web et API avant de déclarer l’incident résolu.
4. Noter le résultat des vérifications et ne rouvrir les livraisons qu’après validation de la stabilité et de l’état des migrations.

## Compatibilité des migrations

Procéder en trois temps : **ajouter**, **migrer**, puis **retirer**. Ajouter les nouvelles structures sans supprimer les anciennes. Faire évoluer les données sans casser les lectures ou les écritures de l’API précédente. Retirer les anciennes structures dans une livraison séparée, seulement quand ni l’API en service ni l’image de secours retenue n’en dépendent. Par exemple, pour renommer une colonne, ajouter la nouvelle et maintenir les deux cohérentes pendant la transition, y compris si l’ancienne API écrit encore dans l’ancienne colonne.

Pour une livraison qui modifie le schéma ou le contrat API, vérifier en CI, sur PostgreSQL temporaire et avec des données synthétiques :

- Appliquer le schéma précédent, insérer des données représentatives et exécuter la migration candidate.
- Vérifier les lectures et les écritures de l’ancienne API sur le schéma migré, y compris après des écritures de la nouvelle API. Vérifier en particulier que de nouvelles valeurs ou de nouveaux états métier ne rendent pas les données illisibles pour l’ancienne API.
- Vérifier que le web précédent fonctionne avec la nouvelle API pendant la transition. Prévoir la coexistence des clients déjà chargés après un redéploiement.

Ces vérifications restent à mettre en œuvre. Si la compatibilité ne peut pas être assurée, ne pas traiter la livraison comme un déploiement ordinaire avec rollback : prévoir une transition dédiée et la faire valider avant de livrer.

## Restauration PostgreSQL : procédure distincte

Scaleway restaure un snapshot Block Storage vers une **nouvelle instance**. Une bascule vers cette instance peut écarter les écritures postérieures à l’horodatage du snapshot. Avant toute décision, identifier les écritures potentiellement perdues, vérifier s’il est possible de les réconcilier et confirmer le réseau privé et l’absence d’endpoint public de la cible. Vérifier l’intégrité des données et la compatibilité de l’API avant toute bascule. Conserver l’instance d’origine pendant la validation ; décider du nettoyage séparément.

Le test de restauration reste requis avant la mise en production. Il ne sera planifié que lorsqu’un snapshot existera, que le coût de l’instance temporaire et de ses volumes sera connu et que l’utilisateur aura explicitement autorisé sa création. L’utilisateur a accepté la cible budgétaire de 20 €/mois HT hors domaine, mais le coût complet reste incertain ; cette procédure n’autorise ni provisionnement ni dépense.

## Références officielles

Consultées le 13 décembre 2026 :

- [Scaleway — déployer une image Serverless Containers](https://www.scaleway.com/en/docs/serverless-containers/deployment/deploy-container/)
- [Scaleway — gérer les snapshots PostgreSQL](https://www.scaleway.com/en/docs/managed-databases-for-postgresql-and-mysql/how-to/manage-snapshots/)
- [Prisma — diagnostiquer une migration de production en échec](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/patching-and-hotfixing)
