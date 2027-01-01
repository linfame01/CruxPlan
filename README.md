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

## Archiver ou supprimer un athlète

Dans l'appli coach, fiche de l'athlète, onglet **Profil** :

- décocher **Athlète actif** l'archive : il ne peut plus se connecter, son historique est gardé et il peut être réactivé ;
- **Supprimer définitivement** efface son compte et toutes ses données, règlements compris, après avoir écrit son nom. C'est irréversible. Les sauvegardes quotidiennes du NAS le contiennent encore pendant 14 jours. Un prélèvement en cours de confirmation bloque la suppression.

## Installer le serveur sur le NAS (Synology DS220j, sans Docker)

Il faut DSM 7.2 ou plus récent. Le serveur occupe environ 70 Mo de mémoire au démarrage et jusqu'à 145 Mo à l'usage, imports Excel compris. Dans le Moniteur de ressources, il apparaît sous le nom `node`.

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

L'athlète règle ses échéances depuis l'appli, sur la page de paiement de [Stripe](https://stripe.com/fr), par carte, PayPal ou prélèvement SEPA. L'argent arrive sur le compte Stripe du coach. Le règlement passe à « payé », le coach est prévenu et l'échéance suivante est créée. Tout est désactivé au départ : le coach marque alors les règlements lui-même.

Le coach règle tout dans son appli, écran **Règlements > Paiement en ligne** :

1. Créer un compte Stripe et l'activer (identité, IBAN).
2. Dans Stripe, **Clés API > Créer une clé secrète**, avec des autorisations personnalisées : **Checkout Sessions** en écriture et **PaymentIntents** en lecture. Commencer par une clé de test, et la coller dans l'appli.
3. Cocher les moyens à proposer. L'appli indique les frais de chacun et signale ceux qui restent à activer dans Stripe. Pour PayPal, il faut y relier un compte PayPal professionnel.
4. Activer le paiement en ligne. Pour une exception, ouvrir la fiche de l'athlète, rubrique **Règlements**.
5. Avec la clé de test, payer un règlement avec la carte `4242 4242 4242 4242`, une date future et trois chiffres au choix. Quand tout va bien, remplacer la clé par la vraie.

Le serveur interroge Stripe à l'affichage des règlements et toutes les cinq minutes : aucun webhook à configurer. Un prélèvement SEPA reste « en cours » plusieurs jours. Les remboursements et les contestations se gèrent dans Stripe et ne sont pas reportés dans CruxPlan. La clé est enregistrée dans la base, donc aussi dans ses sauvegardes : en cas de fuite, la supprimer dans Stripe.

### Données et sauvegardes

Tout est dans `data/`. Une copie de la base est faite chaque jour dans `data/sauvegardes/` et les 14 dernières sont gardées. Inclure ce dossier dans une sauvegarde vers un autre support (Hyper Backup, par exemple).

Pour restaurer : `sh cruxplan.sh stop`, remplacer `data/cruxplan.sqlite` par la copie choisie, supprimer `data/cruxplan.sqlite-wal` et `data/cruxplan.sqlite-shm`, puis `sh cruxplan.sh start`.

## Générer les APK et le paquet serveur

La version à publier est le champ `version` de `package.json`. Augmenter ce numéro dans une pull request, puis la fusionner dans `main` : GitHub teste, compile et signe, et les deux APK et le zip du serveur arrivent dans les **Releases**. Une fusion qui ne change pas ce numéro ne publie rien. Pour lancer la publication à la main : onglet **Actions**, **Publier les APK**, **Run workflow**.

Les APK se connectent à `https://cruxplan.laurouf.com` ; l'adresse se change dans `.github/workflows/release-apk.yml` (`VITE_API_URL`).

### Notifications appli fermée

Android ne laisse qu'un service de Google, Firebase Cloud Messaging, réveiller une appli fermée. Il est gratuit. Sans cette configuration, tout fonctionne, mais les notifications n'apparaissent qu'à l'ouverture de l'appli (les rappels de séance, programmés sur le téléphone, ne sont pas concernés). À faire une seule fois :

1. Sur [console.firebase.google.com](https://console.firebase.google.com), créer un projet `CruxPlan`. Google Analytics est inutile.
2. Dans le projet, ajouter une application **Android** avec le nom de package `com.laurouf.cruxplan`, puis une seconde avec `com.laurouf.cruxplan.coach`. Ignorer les étapes de code proposées.
3. **Paramètres du projet > Général** : télécharger `google-services.json` **après** avoir ajouté les deux applis. L'ouvrir avec le Bloc-notes, tout copier, et le coller dans un secret GitHub nommé `GOOGLE_SERVICES_JSON` (**Settings > Secrets and variables > Actions**).
4. **Paramètres du projet > Comptes de service > Générer une nouvelle clé privée**. Déposer le fichier `.json` obtenu dans le dossier `data/` de CruxPlan sur le NAS, sans le renommer. Cette clé est secrète : ne l'envoyer à personne et ne jamais la mettre dans le dépôt.
5. Publier une nouvelle version, installer le zip du serveur puis les deux APK. `data/cruxplan.log` doit indiquer « Notifications appli fermée : actives ».

Google reçoit le titre et le texte des notifications, dont le nom de l'athlète et celui de la séance. Le contenu des messages n'est pas transmis : la notification dit seulement qui a écrit.

### Clé de signature

Android n'accepte une mise à jour que si elle est signée avec la même clé que la version installée. Sans clé enregistrée, chaque release utilise une clé provisoire et il faut désinstaller l'appli avant d'installer la suivante. À faire une seule fois, avant de distribuer l'appli.

**1. Créer la clé.** `keytool` est fourni avec Java. Il demande de choisir un mot de passe : 6 caractères minimum, uniquement des lettres sans accent, des chiffres et des signes simples comme `-` ou `_`. Sinon il répond « Password is not ASCII ».

Sous Windows, dans PowerShell :

```powershell
winget install EclipseAdoptium.Temurin.21.JDK
```

Fermer puis rouvrir PowerShell, et lancer :

```powershell
keytool -genkeypair -keystore "$HOME\cruxplan.jks" -alias cruxplan -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=CruxPlan"
keytool -list -keystore "$HOME\cruxplan.jks"
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\cruxplan.jks")) | Set-Clipboard
```

La deuxième commande vérifie le mot de passe et doit afficher une entrée `cruxplan`. La troisième copie la clé, sous forme de texte, dans le presse-papiers.

Sous Linux ou macOS :

```sh
keytool -genkeypair -keystore ~/cruxplan.jks -alias cruxplan -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=CruxPlan"
keytool -list -keystore ~/cruxplan.jks
base64 < ~/cruxplan.jks | tr -d '\n'
```

**2. L'enregistrer dans GitHub.** Dans le dépôt : **Settings > Secrets and variables > Actions**, onglet **Secrets** (pas **Variables**, dont le contenu reste lisible), partie **Repository secrets** (pas **Environment secrets**, que l'action n'utilise pas), bouton **New repository secret**. En créer deux :

| Name | Secret |
| --- | --- |
| `KEYSTORE_BASE64` | Le long texte obtenu avec la dernière commande |
| `KEYSTORE_PASSWORD` | Le mot de passe choisi à la création de la clé |

**3. Garder une copie** de `cruxplan.jks` et de son mot de passe en lieu sûr, hors du dépôt. GitHub ne les réaffiche jamais, et sans eux il n'est plus possible de mettre à jour les applis installées.

La release suivante sera signée avec cette clé. Les versions déjà installées avec une clé provisoire sont à désinstaller une dernière fois.

## Fiches d'exercice

Chaque exercice de la banque peut avoir une fiche, lue dans l'appli par le coach et par l'athlète, y compris hors ligne pour une séance déjà ouverte. Le coach la modifie dans l'écran **Exercices** ; la correction apparaît aussi dans les séances déjà créées.

Pour reprendre des fiches Word : importer d'abord la banque, dont l'onglet `INVENTAIRE FICHES` indique quel fichier va avec quel exercice, puis **Exercices > Importer les fiches** et choisir les `.zip` téléchargés depuis Google Drive, sans les extraire. Les fichiers sont lus sur l'appareil et seul leur texte est envoyé au NAS. Les images ne sont pas reprises.

## Reprendre une ancienne feuille de route (Excel ou Google Sheets)

Dans l'appli coach : créer l'athlète, ouvrir sa fiche, onglet **Profil**, puis, sous « Ancienne feuille de route », choisir un fichier Excel ou coller un lien Google Sheets. Un aperçu montre ce qui sera repris ; rien n'est enregistré avant validation.

- Lien Google Sheets : dans Google Sheets, **Partager > Accès général > Tous les utilisateurs disposant du lien**, à retirer après l'import. Le NAS télécharge la feuille chez Google. Sans partager : **Fichier > Télécharger > Microsoft Excel**, puis importer ce fichier. La banque d'exercices s'importe des deux mêmes façons.
- Repris : semaines et séances, consignes, retours et commentaires, fiche athlète, tests, agenda, planification à venir.
- L'import ne remplace jamais ce qui est déjà dans l'appli : une semaine qui a déjà des séances est laissée telle quelle. L'athlète ne reçoit aucune notification.
- Une séance sans jour dans la feuille, ou un test sans date, reçoit une date proposée, à vérifier dans l'aperçu.
- Une séance dont au moins un exercice a un retour est marquée « Réalisée » si le bilan n'est pas rempli.
- Importer la banque d'exercices avant : les exercices de même nom y sont alors reliés.
- Non repris : les règlements, car la feuille n'indique pas les montants.

## Développer

```sh
npm ci
COACH_EMAIL=coach@example.com COACH_PASSWORD=motdepasse-coach npm run dev:server
npm run dev:coach     # http://localhost:5173
npm run dev:client    # http://localhost:5174
npm test && npm run typecheck
```

## Pas encore fait

- Prélèvement automatique à chaque échéance : l'athlète doit payer chaque règlement lui-même.

Ce dépôt est public : ne jamais y déposer de données d'athlètes, la banque d'exercices ou la clé de signature.
