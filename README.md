# BrelhenBot0

Application privée de veille de prospects utilisant OpenStreetMap et Supabase. Le mot de passe applicatif (`APP_PASSWORD`) est exigé par toutes les routes API, y compris sur le domaine de production `*.vercel.app` : la protection SSO de Vercel ne couvre que les déploiements *preview*. Le serveur local utilise le même mot de passe.

## Configuration

Configurez ces variables **côté serveur uniquement** dans l’environnement du processus local ou dans les paramètres de l’environnement Vercel. Un fichier `.env` local peut être utilisé si vous chargez ses valeurs vous-même; aucun chargeur `.env` n’est inclus.

- `APP_PASSWORD` — secret aléatoire d’au moins 32 caractères hexadécimaux, requis pour toutes les routes API (local et production). Générez-le avec `openssl rand -hex 32`.
- `SUPABASE_SERVICE_ROLE_KEY` — clé secrète/service-role du projet Supabase. Elle ne doit jamais être ajoutée au navigateur, au dépôt, ni à une variable Vercel exposée au client.
- `SUPABASE_URL` — URL HTTPS du projet Supabase. Elle est obligatoire.
- `CRON_SECRET` — secret aléatoire d’au moins 32 caractères, utilisé par la route `/api/cron/scan`. Vercel envoie automatiquement `Authorization: Bearer <CRON_SECRET>` à chaque exécution du cron. Si la variable est absente, la route répond 503.
- `GEMINI_API_KEY` — clé Gemini (sensitive). Sans elle, les pitches utilisent le gabarit local.
- `GEMINI_MODEL` — modèle Gemini à utiliser (plain). Valeur par défaut : `gemini-3.5-flash-lite`.

## Authentification

- Les routes `/api/leads`, `/api/scan` et `/api/pitch` exigent `Authorization: Bearer <APP_PASSWORD>`.
- La route `/api/cron/scan` exige `Authorization: Bearer <CRON_SECRET>` — jamais le mot de passe utilisateur, jamais d’accès libre.
- L’interface demande le mot de passe à l’ouverture; il reste en mémoire dans l’onglet et sera redemandé après rechargement.

La clé service-role contourne les politiques RLS et reste uniquement côté serveur. La migration `supabase/migrations/20261219153657_restrict_leads_public_access.sql` retire l’accès direct aux prospects pour `anon` et `authenticated`; les fonctions serveur utilisent le rôle service-role derrière l’accès protégé.

## Ciblage premium B2B / construction

BrelhenBot0 est volontairement resserré sur les prospects à forte valeur : vente et location de voitures, agences/gestion immobilière, entreprises de bâtiment et travaux, matériaux/quincaillerie, logistique/import-export/transitaires, et professions libérales (avocats, notaires, comptables, architectes, bureaux d’études, assurance). La requête Overpass n’élargit plus à tous les `shop=*` ; les résultats affichés sont filtrés sur ces catégories. Les anciennes fiches hors cible restent en base mais n’apparaissent plus dans la liste.

La stratégie retenue : vendre un site vitrine convaincant — réalisations/références, formulaire ou WhatsApp de demande de devis/essai/visite, Google Maps, coordonnées visibles.

## Téléphones togolais

Les numéros `+228` commençant par `7` ou `9` sont traités comme mobiles (et donc potentiellement WhatsApp). Tout autre indicatif local togolais à 8 chiffres est traité comme un fixe : le bot n’affiche pas de lien `wa.me` et n’accorde pas le bonus WhatsApp. Un numéro `whatsapp` saisi dans OpenStreetMap n’est pris en compte pour le score que s’il est aussi classé mobile.

## Vérification manuelle

L’interface affiche un badge `Vu aujourd’hui`, `Vu hier`, `Vu il y a N j` (ou `Jamais vu`) à partir de `last_seen`. `last_seen` ne prouve pas que le commerce est ouvert : cela signifie seulement qu’il était encore présent dans OpenStreetMap lors du dernier scan.

Utilisez les statuts manuels :

- `a_verifier` — badge/bouton « À vérifier » : à confirmer avant de perdre du temps en pitch ;
- `ferme` — bouton « Fermé » : établissement visiblement fermé ;
- `nowa` — aucune réponse WhatsApp ;
- `contacte`, `gagne`, `perdu` — cycle commercial.

Le CSV d’export inclut `vu_le` (`last_seen` sinon `first_seen`) et le statut.

## Scan quotidien (cron)

`vercel.json` déclare un cron `0 6 * * *` (06:00 UTC, soit 06:00 à Lomé) qui appelle `GET /api/cron/scan`. Le scan est **idempotent** : les prospects sont identifiés par leur id OpenStreetMap (`node/12345`, `way/67890`) et seules les nouveautés sont insérées, donc une livraison en double ne crée aucun doublon. La route déclare `maxDuration: 60` et le moteur s’arrête avant 55 s.

Sur le plan Hobby, Vercel autorise une exécution par jour. Pour une fréquence supérieure, utilisez un planificateur externe (cron-job.org, GitHub Actions, UptimeRobot…) qui appelle la même route avec le même en-tête.

## Démarrage local

1. Définissez les variables ci-dessus dans l’environnement du processus (par exemple, exportez-les depuis votre fichier `.env` local).
2. Lancez `npm start` puis ouvrez `http://localhost:3000`.
3. Entrez la valeur de `APP_PASSWORD` dans l’écran de connexion.
4. Pour tester le cron localement : `curl -H "Authorization: Bearer <CRON_SECRET>" http://localhost:3000/api/cron/scan`.

## Tests

```sh
npm test
```

Les tests utilisent le runner intégré de Node.js (`node --test`).
