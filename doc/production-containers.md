# Images de production — construction et vérification locale

Les deux Dockerfiles utilisent Node.js 24 et le lockfile pnpm. Le web sert le rendu TanStack Start et ses assets depuis la sortie Nitro `node-server` ; l’API exécute `dist/main.js`. Les deux images tournent sans privilèges root, écoutent sur `0.0.0.0` et utilisent `PORT` (8080 par défaut dans les images). Aucune migration ne s’exécute au démarrage de l’API. Le worker de migration et le déploiement distant ne font pas partie de cette étape.

## Vérification reproductible en local

Depuis la racine, avec Docker, Node.js 24, pnpm et les dépendances du projet installées :

```sh
bash scripts/smoke-production-containers.sh
```

Le script construit les deux images en `linux/amd64` (modifiable via `DOZ_PLATFORM`), utilise des valeurs Clerk fictives et démarre un PostgreSQL temporaire. Il applique les migrations depuis l’hôte, sans utiliser la base de développement persistante. Les ports du test sont publiés uniquement sur la boucle locale, avec attribution dynamique. Le script vérifie :

- API : `200` sur `/api/health`, `401` sans jeton sur `/api/auth/me` et `404` sur `/api/docs` en production ;
- web : rendu HTML de `/` et `/confidentialite`, chargement d’un fichier JavaScript et redirection de `/calendar` vers `/sign-in` sans session.

Les conteneurs, le réseau et le volume temporaire sont supprimés en fin de test ; les images locales sont conservées. Cette vérification ne teste ni une vraie session Clerk, ni un déploiement HTTPS, ni le dimensionnement sous charge.

## Configuration des images

- **Build web** : `VITE_CLERK_PUBLISHABLE_KEY` et `VITE_API_BASE_URL` sont deux arguments Docker obligatoires et publics, intégrés au client. La seconde valeur contient le préfixe `/api`. Les changer nécessite de reconstruire l’image web.
- **Runtime web** : `CLERK_SECRET_KEY` est injectée comme secret serveur ; le middleware Clerk en a besoin même pour le rendu des routes publiques. Ne jamais la passer au build, dans une variable `VITE_*` ou dans le navigateur.
- **Runtime API** : injecter `DATABASE_URL` et `CLERK_SECRET_KEY` comme secrets ; configurer `CLERK_AUTHORIZED_PARTIES` et `WEB_ORIGINS` avec l’origine HTTPS du web. L’API ne contient ni les fichiers de migration ni une étape de migration dans sa commande de démarrage.

La [checklist Clerk](clerk-deployment-checklist.md) détaille les réglages à reprendre plus tard. Aucune image n’est publiée par le script de vérification.
