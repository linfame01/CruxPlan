# CruxPlan

Suivi d'entraînement en escalade : une appli Android pour le coach, une pour ses athlètes, et un serveur à héberger sur un NAS.

| Dossier | Contenu |
|---|---|
| `apps/coach` | Appli **CruxPlan Coach** : planification, banque d'exercices, retours, règlements |
| `apps/client` | Appli **CruxPlan** : programme, chrono, retours de séance, suivi |
| `server` | API et base SQLite (Node 24) |
| `packages/shared` | Types et calculs communs (dates, chrono, charge, tests) |
| `packages/ui` | Composants et écrans communs aux deux applis |

Le serveur sert aussi les deux applis en version web : `/app/` pour les athlètes (utile sur iPhone), `/coach/` pour le coach.

## Qui remplit quoi

| Coach uniquement | Athlète uniquement | Les deux |
|---|---|---|
| Banque d'exercices, cycles et semaines, séances, commentaires, synthèse des tests, règlements, accès | Retours d'exercices et de séances, disponibilité, sommeil et forme de la semaine, demandes de déplacement | Profil, agenda et objectifs, résultats de tests, messages |

Ces droits sont vérifiés par le serveur. Le prévu et le réalisé sont stockés dans des tables séparées : un retour n'écrase jamais la programmation. L'athlète ne voit une semaine qu'une fois publiée par le coach.

## Installer le serveur sur le NAS

Il faut un NAS capable de faire tourner Docker, avec Docker Compose.

```sh
git clone https://github.com/linfame01/CruxPlan.git && cd CruxPlan
cp .env.example .env        # renseigner l'e-mail et le mot de passe du coach
mkdir -p data
docker compose up -d --build
```

1. Faire pointer `cruxplan.laurouf.com` vers la connexion du NAS, avec le port 443 redirigé vers lui.
2. Créer un certificat HTTPS pour ce nom. Android refuse les connexions sans certificat valide.
3. Dans le proxy inverse du NAS, envoyer `https://cruxplan.laurouf.com` vers `http://localhost:8080`. Ne pas ouvrir le port 8080 sur Internet.
4. Vérifier que `https://cruxplan.laurouf.com/api/health` répond `{"ok":true}`.
5. Se connecter à l'appli coach, puis importer la banque d'exercices (`.xlsx`) depuis l'écran **Exercices**.

Mise à jour : `git pull && docker compose up -d --build`.

### Données et sauvegardes

Tout est dans `data/`. Une copie de la base est faite chaque jour dans `data/sauvegardes/` et les 14 dernières sont gardées. Inclure ce dossier dans la sauvegarde du NAS vers un autre support.

Pour restaurer : `docker compose down`, remplacer `data/cruxplan.sqlite` par la copie choisie, supprimer `data/cruxplan.sqlite-wal` et `data/cruxplan.sqlite-shm`, puis `docker compose up -d`.

## Générer les APK

GitHub, onglet **Actions**, **Publier les APK**, **Run workflow**. Les deux APK arrivent dans les **Releases**. Elles se connectent à `https://cruxplan.laurouf.com` ; l'adresse se change dans `.github/workflows/release-apk.yml` (`VITE_API_URL`).

### Clé de signature

Android n'accepte une mise à jour que si elle est signée avec la même clé que la version installée. Sans clé enregistrée, chaque release utilise une clé provisoire et il faut désinstaller l'appli avant d'installer la suivante. À faire une seule fois, avant de distribuer l'appli :

```sh
keytool -genkeypair -keystore cruxplan.jks -alias cruxplan -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=CruxPlan"
base64 -w0 cruxplan.jks
```

Dans **Settings > Secrets and variables > Actions**, créer `KEYSTORE_BASE64` (le texte affiché) et `KEYSTORE_PASSWORD`. Garder `cruxplan.jks` et son mot de passe hors du dépôt : perdus, ils ne se remplacent pas.

## Développer

```sh
npm ci
COACH_EMAIL=coach@example.com COACH_PASSWORD=motdepasse-coach npm run dev:server
npm run dev:coach     # http://localhost:5173
npm run dev:client    # http://localhost:5174
npm test && npm run typecheck
```

## Pas encore fait

- Notifications quand l'appli est fermée : seuls les rappels de séance fonctionnent ainsi. Les autres notifications apparaissent à l'ouverture.
- Paiement en ligne : le coach marque lui-même les règlements reçus.
- Reprise des anciennes feuilles de route Excel des athlètes.

Ce dépôt est public : ne jamais y déposer de données d'athlètes, la banque d'exercices ou la clé de signature.
