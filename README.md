# CruxPlan

Suivi d'entraînement en escalade : une appli Android pour le coach, une pour ses athlètes, et un serveur à héberger sur un NAS.

| Dossier | Contenu |
|---|---|
| `apps/coach` | Appli **CruxPlan Coach** : planification, banque d'exercices, retours, règlements |
| `apps/client` | Appli **CruxPlan** : programme, chrono, retours de séance, suivi |
| `server` | API et base SQLite (Node 22 ou plus récent) |
| `nas` | Script de démarrage et assemblage du paquet serveur |
| `packages/shared` | Types et calculs communs (dates, chrono, charge, tests) |
| `packages/ui` | Composants et écrans communs aux deux applis |

Le serveur sert aussi les deux applis en version web : `/app/` pour les athlètes (utile sur iPhone), `/coach/` pour le coach.

## Qui remplit quoi

| Coach uniquement | Athlète uniquement | Les deux |
|---|---|---|
| Banque d'exercices, cycles et semaines, séances, commentaires, synthèse des tests, règlements, accès | Retours d'exercices et de séances, disponibilité, sommeil et forme de la semaine, demandes de déplacement | Profil, agenda et objectifs, résultats de tests, messages |

Ces droits sont vérifiés par le serveur. Le prévu et le réalisé sont stockés dans des tables séparées : un retour n'écrase jamais la programmation. L'athlète ne voit une semaine qu'une fois publiée par le coach.

## Installer le serveur sur le NAS (Synology DS220j, sans Docker)

Il faut DSM 7.2 ou plus récent. Le serveur occupe environ 70 Mo de mémoire au démarrage et jusqu'à 135 Mo à l'usage, import de la banque d'exercices compris. Dans le Moniteur de ressources, il apparaît sous le nom `node`.

1. **Centre de paquets** : installer **Node.js v22** et le garder à jour (une faille critique est corrigée depuis la version 22.23.4-1011).
2. Télécharger `CruxPlan-serveur-NAS-….zip` depuis les **Releases**. Avec **File Station**, le déposer puis l'extraire dans un dossier partagé auquel personne d'autre n'a accès, par exemple `apps`. On obtient `/volume1/apps/cruxplan`.
3. Dans ce dossier, copier `cruxplan.conf.exemple` sous le nom `cruxplan.conf` et remplir les trois lignes `COACH_…` (paquet **Éditeur de texte** de DSM, ou depuis un ordinateur).
4. **Panneau de configuration > Planificateur de tâches > Créer > Tâche déclenchée > Script défini par l'utilisateur** :
   - utilisateur : ton compte, propriétaire du dossier (pas `root`), événement : **Démarrage** ;
   - script : `sh /volume1/apps/cruxplan/cruxplan.sh restart`

   Enregistrer, puis sélectionner la tâche et **Exécuter**. Le serveur redémarrera ensuite avec le NAS. En cas de souci, lire `data/cruxplan.log`.
5. Sur la box, rediriger les ports 80 et 443 vers le NAS, et faire pointer `cruxplan.laurouf.com` vers la connexion.
6. **Panneau de configuration > Sécurité > Certificat** : ajouter un certificat Let's Encrypt pour `cruxplan.laurouf.com`. Android refuse les connexions sans certificat valide.
7. **Panneau de configuration > Portail de connexion > Avancé > Proxy inversé** : source `HTTPS`, `cruxplan.laurouf.com`, port `443` ; destination `HTTP`, `localhost`, port `18080`. Puis, dans **Sécurité > Certificat > Paramètres**, associer le certificat à cette entrée.
8. Vérifier que `https://cruxplan.laurouf.com/api/health` répond `{"ok":true}`, se connecter à l'appli coach et importer la banque d'exercices (`.xlsx`) depuis l'écran **Exercices**.

Si `https://cruxplan.laurouf.com` affiche une page Synology « Sorry, the page you are looking for is not found », le domaine arrive bien au NAS mais pas jusqu'à CruxPlan : vérifier que le serveur tourne (`data/cruxplan.log`), puis que le port de destination du proxy inversé est celui de la ligne `PORT` de `cruxplan.conf`.

Après cinq démarrages ratés de suite, le serveur reste arrêté pour ne pas occuper le NAS pour rien. La raison est dans `data/cruxplan.log`.

Mise à jour : extraire le nouveau zip par-dessus l'ancien dossier, puis exécuter à nouveau la tâche. `cruxplan.conf` et `data/` ne sont pas dans le zip, ils sont donc conservés.

### Paiement en ligne (facultatif)

L'athlète règle ses échéances depuis l'appli, sur la page de paiement de [Stripe](https://stripe.com/fr). L'argent arrive sur le compte Stripe du coach. Le règlement passe à « payé », le coach est prévenu et l'échéance suivante est créée. Sans clé, rien ne change : le coach marque les règlements lui-même.

1. Le coach crée son compte Stripe et l'active (identité, IBAN).
2. Dans **Paramètres > Moyens de paiement**, choisir ceux à proposer. Le prélèvement SEPA coûte 0,35 €, une carte européenne standard 1,5 % + 0,25 € ([tarifs](https://stripe.com/fr/pricing), relevés en décembre 2026).
   - **PayPal** s'active au même endroit : **PayPal > Activer**, choisir où arrive l'argent (solde Stripe conseillé), puis relier un compte PayPal professionnel existant ou en créer un. Il apparaît alors sur la page de paiement, sans rien changer sur le NAS. Stripe ajoute 0,2 % + 0,10 € aux [frais de PayPal](https://www.paypal.com/fr/business/paypal-business-fees).
3. Dans **Développeurs > Clés API**, créer une clé limitée à deux droits : **Checkout Sessions** en écriture et **PaymentIntents** en lecture. Commencer par une clé de test.
4. Dans `cruxplan.conf`, ajouter `STRIPE_KEY="la clé"`, puis exécuter à nouveau la tâche du Planificateur.
5. L'écran **Règlements** du coach affiche « mode test ». Payer un règlement avec la carte `4242 4242 4242 4242`, une date future et trois chiffres au choix. Quand tout va bien, remplacer la clé par la vraie.

Le serveur interroge Stripe à l'affichage des règlements et toutes les cinq minutes : aucun webhook à configurer. Un prélèvement SEPA reste « en cours » plusieurs jours. Les remboursements et les contestations se gèrent dans Stripe et ne sont pas reportés dans CruxPlan.

### Données et sauvegardes

Tout est dans `data/`. Une copie de la base est faite chaque jour dans `data/sauvegardes/` et les 14 dernières sont gardées. Inclure ce dossier dans une sauvegarde vers un autre support (Hyper Backup, par exemple).

Pour restaurer : `sh cruxplan.sh stop`, remplacer `data/cruxplan.sqlite` par la copie choisie, supprimer `data/cruxplan.sqlite-wal` et `data/cruxplan.sqlite-shm`, puis `sh cruxplan.sh start`.

## Générer les APK et le paquet serveur

GitHub, onglet **Actions**, **Publier les APK**, **Run workflow**. Les deux APK et le zip du serveur arrivent dans les **Releases**. Les APK se connectent à `https://cruxplan.laurouf.com` ; l'adresse se change dans `.github/workflows/release-apk.yml` (`VITE_API_URL`).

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
- Prélèvement automatique à chaque échéance : l'athlète doit payer chaque règlement lui-même.
- Reprise des anciennes feuilles de route Excel des athlètes.

Ce dépôt est public : ne jamais y déposer de données d'athlètes, la banque d'exercices ou la clé de signature.
