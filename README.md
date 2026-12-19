# BrelhenBot0

Application privée de veille de prospects utilisant OpenStreetMap et Supabase. Le déploiement Vercel s’appuie sur la protection SSO du projet; le serveur local utilise un mot de passe partagé.

## Configuration

Configurez ces variables **côté serveur uniquement** dans l’environnement du processus local ou dans les paramètres de l’environnement Vercel. Un fichier `.env` local peut être utilisé si vous chargez ses valeurs vous-même; aucun chargeur `.env` n’est inclus.

- `APP_PASSWORD` — secret aléatoire d’au moins 32 caractères hexadécimaux, requis pour le serveur local. Générez-le avec `openssl rand -hex 32`.
- `SUPABASE_SERVICE_ROLE_KEY` — clé secrète/service-role du projet Supabase. Elle ne doit jamais être ajoutée au navigateur, au dépôt, ni à une variable Vercel exposée au client.
- `SUPABASE_URL` — URL HTTPS du projet Supabase. Elle est obligatoire.
- `VERCEL_SSO_PROTECTED=true` — marqueur à définir uniquement sur ce projet Vercel tant que la protection SSO est activée. Les routes Vercel n’acceptent les requêtes sans mot de passe applicatif que derrière cette protection.

En local, le mot de passe est demandé dans l’interface et envoyé aux routes API en en-tête `Authorization: Bearer …`; il reste en mémoire dans l’onglet et sera redemandé après rechargement. En production, Vercel SSO protège l’interface et les routes API. Ne désactivez pas cette protection et n’ajoutez pas de domaine personnalisé sans protection équivalente.

La clé service-role contourne les politiques RLS et reste uniquement côté serveur. La migration `supabase/migrations/20261219153657_restrict_leads_public_access.sql` retire l’accès direct aux prospects pour `anon` et `authenticated`; les fonctions serveur utilisent le rôle service-role derrière l’accès protégé.

## Démarrage local

1. Définissez les variables ci-dessus dans l’environnement du processus (par exemple, exportez-les depuis votre fichier `.env` local).
2. Lancez `npm start` puis ouvrez `http://localhost:3000`.
3. Entrez la valeur de `APP_PASSWORD` dans l’écran de connexion.

## Tests

```sh
npm test
```

Les tests utilisent le runner intégré de Node.js (`node --test`).
