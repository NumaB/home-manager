# Checklist Clerk — développement local et production

Le projet prévoit actuellement le développement local et un seul environnement hébergé : la production. Il n’y a pas d’instance Clerk de recette ni d’application hébergée de recette. La recette pourra être réintroduite ultérieurement, après décision explicite et mise à jour de cette checklist, de l’architecture, du budget et du pipeline.

Ne réutilisez jamais une clé de production en local ou dans les jobs CI de vérification. Les clés de développement ne doivent pas être utilisées en production.

## Instance Clerk de production

- [ ] Créer/sélectionner une instance Clerk dédiée à la production. Vérifier le type d’instance et les domaines personnalisés requis.
- [ ] Configurer Google comme méthode de connexion au lancement. Yahoo est reporté à une éventuelle évolution ; vérifier sa prise en charge par Clerk avant de l’activer ou de le promettre.
- [ ] Configurer le domaine HTTPS de production et les URL de redirection et de connexion/inscription autorisées.
- [ ] Configurer les règles d’accès conformément au produit (l’instance locale actuelle est _Invite-only_). Définir qui peut inviter des membres et comment les invitations seront émises.
- [ ] Préparer les invitations et le processus contrôlé d’amorçage du premier administrateur ; vérifier que l’opération cible la base de production et cette instance Clerk.

## Variables de production

| Variable                     | Où / usage                                                         | Vérifications                                                                                                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_CLERK_PUBLISHABLE_KEY` | Web, au **build** ; clé publique de l’instance Clerk de production | Correspond à l’instance utilisée par l’API. La clé est publique, mais propre à la production.                                                                                                                                                  |
| `CLERK_SECRET_KEY`           | API et serveur web, au **runtime**, comme secret                   | Clé de la même instance que la clé publishable ; ne pas l’inclure dans les images, les artefacts client, le dépôt ou les logs.                                                                                                                 |
| `CLERK_AUTHORIZED_PARTIES`   | API, au runtime                                                    | Définir explicitement l’origine HTTPS exacte du web (schéma + hôte, sans chemin), ou la liste d’origines autorisées séparées par des virgules. Le claim `azp` des jetons doit correspondre. Cette variable est exigée par l’API en production. |
| `WEB_ORIGINS`                | API, au runtime, configuration CORS                                | Origine(s) HTTPS du web de production uniquement ; liste séparée par des virgules si nécessaire. Ce réglage CORS ne remplace pas `CLERK_AUTHORIZED_PARTIES`.                                                                                   |
| `VITE_API_BASE_URL`          | Web, au **build**                                                  | URL HTTPS de l’API de production, avec le préfixe `/api` (par exemple `https://api.example.tld/api`).                                                                                                                                          |

- [ ] Injecter les valeurs depuis le gestionnaire de secrets/configuration de la plateforme, sans les inscrire dans Git. Seules `VITE_CLERK_PUBLISHABLE_KEY` et `VITE_API_BASE_URL` sont destinées au client et peuvent être intégrées au build web.
- [ ] Vérifier que le build web reçoit les valeurs `VITE_*` de production et que l’API et le serveur web reçoivent `CLERK_SECRET_KEY` au démarrage. Le middleware Clerk du serveur web en a besoin même pour les routes publiques.
- [ ] Vérifier que `NODE_ENV=production` est défini et que `CLERK_AUTHORIZED_PARTIES` est injectée explicitement (ne pas compter sur le fallback local).
- [ ] Garder les clés de production hors des jobs CI de vérification ; ne les exposer qu’aux jobs de déploiement qui en ont besoin.

## Vérifications avant la mise en production

- [ ] Valider localement les parcours fonctionnels et faire passer les vérifications et tests CI ; la CI utilise une base PostgreSQL temporaire, jamais la base ni les données de production.
- [ ] Depuis le domaine HTTPS de production, ouvrir une session avec un compte invité autorisé ; confirmer que le navigateur appelle la bonne API.
- [ ] Confirmer qu’un appel authentifié à `/api/auth/me` retourne `200`, crée/récupère le membre attendu et n’attribue que le rôle applicatif par défaut (`USER`).
- [ ] Confirmer qu’une requête sans jeton ou avec un jeton expiré/invalide reçoit `401`, et qu’un compte désactivé reçoit `403`.
- [ ] Vérifier que les requêtes navigateur passent le contrôle CORS et que le `azp` du jeton correspond à `CLERK_AUTHORIZED_PARTIES`.
- [ ] Vérifier les parcours de déconnexion, d’expiration/renouvellement de session et de redirection vers la bonne URL de connexion.
- [ ] Exécuter le processus contrôlé de bootstrap du premier administrateur contre la base de production et l’instance Clerk correspondante ; vérifier son rôle puis conserver une trace d’exploitation, sans stocker de jeton ou de secret.
- [ ] Contrôler que les logs ne contiennent ni `CLERK_SECRET_KEY` ni jetons de session. Ne pas activer en production les logs de diagnostic détaillés de vérification des jetons.
- [ ] Obtenir l’approbation explicite du déploiement en production après validation des contrôles préalables.

## Séparation et évolution éventuelle

- [ ] Documenter les responsables des secrets de production, la procédure de rotation/révocation des clés et le processus de retrait d’un accès/invitation.
- [ ] Ne pas copier de données utilisateurs de production en local ou dans les tests CI.
- [ ] Si une recette est réintroduite ultérieurement : créer une instance/configuration Clerk dédiée, des clés et URL distinctes, une base ou des identifiants de base distincts, puis adapter le stockage des secrets, Terraform, les contrôles et le pipeline. Réévaluer son coût avant activation et ne jamais y copier de données de production.
