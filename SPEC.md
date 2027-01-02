# ThéCol Gestion - Spécifications

## 1. Aperçu du projet

- Application web monopage ThéCol Gestion, version v14.7
- Hébergement sur GitHub Pages
- Stockage local dans `localStorage` et synchronisation via Firebase Firestore
- Style minimaliste inspiré de thecol.ch

### Organisation et démarrage

`index.html` charge les scripts classiques dans l'ordre déclaré. `app-core.js`, `app-sync-local.js`,
`app-db.js`, `app-sync-envoi.js`, `app-sync.js` et `app-ui.js` fournissent les fonctions communes, le
stockage local, la synchronisation et l'interface partagée. Les scripts métier suivent (un fichier par
page, ses exports et imports à part), puis les trois fichiers de la comptabilité, et `app.js` pilote le
démarrage et la session. Les déclarations
partagées entre fichiers dépendent de cet ordre de chargement.

Après les scripts classiques, le module de démarrage appelle `initFirebase`. Les imports dynamiques sont regroupés et protégés par un délai de 12 secondes, puis la première réponse de session dispose de 12 secondes. Un échec laisse l’interface verrouillée avec un bouton de reprise. Les bibliothèques d’export chargent indépendamment. Une session active déverrouille l'interface et déclenche `window.startApp()`.
`bootLocal()` initialise les données locales, active la délégation d'événements et affiche la
page indiquée par le fragment d'URL. La synchronisation Firestore V11 démarre ensuite en
arrière-plan.

## 2. Structure des données

### Tables synchronisées (ALL_TABLES)
Les 15 tables persistées dans localStorage et synchronisées avec Firebase Firestore :
`employees`, `aromes`, `formats`, `recettes`, `clients`, `lots`, `commandes`, `pointages`, `inventaire`, `livraisons`, `history`, `todos`, `compta_exercices`, `compta_ecritures`, `hygiene`.

### Tables modifiées localement (legacy, pré-v11)
Clé localStorage hors `ALL_TABLES` : `thecol_dirty_tables`.

Stocke un tableau JSON des noms de tables qui ont été modifiées localement mais pas encore synchronisées avec Firebase Firestore. Gérée par les helpers :
- `getDirtyTables()` — retourne le tableau (parsing JSON, défaut `[]`)
- `markDirty(key)` — ajoute une table à la liste si elle n'y est pas déjà
- `unmarkDirty(key)` — retire une table de la liste

Ces helpers sont utilisés uniquement avant la migration v11 (légacy). Après migration, le suivi local se fait via la file d'attente `thecol_v11_queue`.

### V11 — File d'opérations hors-ligne (`thecol_v11_queue`)
Clé localStorage : `thecol_v11_queue`.

Tableau JSON d'opérations en attente de synchronisation Firestore. Chaque opération :
```json
{
  "id": "string (generateId())",
  "table": "string (nom de table ALL_TABLES)",
  "type": "upsert|delete",
  "recordId": "string (ID de l'enregistrement)",
  "record": "object|null (données complètes pour upsert, null pour delete)",
  "timestamp": "number (Date.now())",
  "knownVersion": "number|null (_version distant au moment du queuing)",
  "base": "object|null (état de référence capturé avant la modification locale — fusion à trois voies)",
  "baseCaptured": "boolean (optionnel, true pour les opérations créées depuis v13.1)",
  "blockedReason": "string (optionnel : remote-deleted|base-unknown|id-collision)",
  "blockedAt": "string (optionnel, date ISO du blocage)"
}
```

**Sémantique de fusion** (v11MergeOp) :
- `upsert` après `delete` pour le même `recordId` → remplace le delete par l'upsert
- `delete` après `upsert` → conserve le delete
- `upsert` après `upsert` → conserve le dernier (et la `base` la plus ancienne)
- `delete` après `delete` → no-op (déjà supprimé)

### V11 — Fusion à trois voies (v11.13)

Le flush n'écrit plus l'enregistrement local en bloc : chaque opération est rejouée
dans une transaction Firestore qui relit le document distant et fusionne **champ par
champ** entre trois versions :

- `base` — état de référence capturé dans l’opération, issu de la fiche affichée pour les formulaires qui mémorisent leur point de départ ;
- `local` — `op.record`, l'enregistrement tel que modifié sur cet appareil ;
- `remote` — le document lu dans la transaction.

Règles par champ :
| Situation | Valeur retenue |
|---|---|
| champ non modifié localement | valeur distante |
| champ non modifié à distance | valeur locale |
| même valeur des deux côtés | valeur commune |
| valeurs différentes des deux côtés | **conflit** : la fiche serveur reste active et la file locale conserve les deux versions |

Conséquences :
- Deux personnes qui modifient **des champs différents** du même enregistrement ne se
  s'écrasent plus : le résultat contient les deux modifications.
- Dans **Paramètres → Sauvegarde & Restauration**, ouvrir le conflit sur l’appareil qui l’a détecté et choisir la saisie locale ou la valeur du serveur pour chaque champ concerné. Les champs modifiés d’un seul côté sont fusionnés. Si une autre modification intervient avant la confirmation de l’envoi, la transaction vérifie à nouveau les valeurs et soumet les nouveaux conflits au même choix.
- Les formulaires de client, d’employé, de commande et de prix d’achat mémorisent la fiche affichée à l’ouverture. Seuls les champs changés dans le formulaire comptent comme saisie, même si une mise à jour arrive pendant l’édition. Les groupes transactionnels comme les sorties de stock, règlements et pointages gardent leurs contrôles métier.
- Une suppression locale n'est pas appliquée si le document a été modifié à distance
  depuis la `base` : l'enregistrement est rétabli et l'utilisateur averti.
- Depuis v13.1, la base est capturée avant la modification locale, y compris avant
  le premier chargement cloud. Elle n'est jamais remplacée par un état distant plus récent.
- Une création porte explicitement `base: null` et `baseCaptured: true`. Une ancienne
  opération sans base fiable est bloquée ; elle ne remplace pas un document distant.
- Si une modification vise un document supprimé à distance, celui-ci n'est pas recréé.
  L'opération est conservée dans la file avec `blockedReason` et `blockedAt`, signalée à
  l'utilisateur et exclue du stock affiché. Les autres opérations continuent à se synchroniser.
- Les modifications en conflit sont incluses dans le champ optionnel `syncConflicts` de
  la sauvegarde JSON et consultables par `window.v11Debug.blocked()`. Leur restauration
  automatique est désactivée : elles doivent être vérifiées avant correction métier.
- Une édition effectuée pendant une transaction est rebasée sur le résultat confirmé si
  ses champs sont compatibles. Les nouvelles divergences sont conservées dans la file.

Helpers : `v11Equal` (égalité profonde), `v11MergeRecord`, `v11GetBase`, `v11SetBase`,
`v11SetBaseFromRemote`, `v11ApplyMergedLocal`. Debug : `window.v11Debug.conflicts()`,
`window.v11Debug.base()`.

### V11 — Structure Firestore (après migration)

#### Collection `tables/{table}/records/{recordId}`
Un document par enregistrement métier. Chaque document contient :
```json
{
  "record": { "id": "string", ... /* les champs métier */ },
  "updatedAt": "string (ISO datetime)",
  "_version": "number (timestamp, utilisé pour le conflit)"
}
```

#### Journal des modifications de pointage et de stock (v14.3)

Les journaux `auditJournals/pointages/records/{id}` et `auditJournals/stock/records/{id}` conservent les corrections et suppressions confirmées par le serveur. Une trace contient la table, l’identifiant de la fiche, l’opération, la fiche précédente et la fiche appliquée (`after: null` pour une suppression). Firestore fournit la date de confirmation. Un identifiant dérivé de l’opération et la vérification du reçu évitent les doublons lors des rejeux.

La trace et la mutation sont écrites dans la même transaction. Ce journal couvre les plages de pointage modifiées ou supprimées, les corrections et retraits du journal des mouvements, les corrections de lots, les annulations de production et les corrections de quantité, de lot fournisseur, d’unité ou suppressions suivies dans l’inventaire. Les ajouts ordinaires figurent dans leurs journaux métier. Le retrait d’un mouvement de l’historique seul garde l’effet sur le stock déjà comptabilisé.

Le bouton **Journal des corrections** dans Pointage et **Journal des modifications** dans Stock, Historique, Inventaire et le journal des productions donnent accès aux états avant et après. La liste est lue par pages en ligne directement depuis Firestore. Les règles permettent au compte technique de lire et d’ajouter des traces. Le journal se trouve en dehors des tables synchronisées et des restaurations JSON. Le compte technique est partagé, donc le journal identifie la fiche concernée et l’opération.

Avant de publier l’application, déployer les règles qui autorisent ce journal. Tant que la transition est en cours, reprendre les droits de production sur `data/` pour le compte technique.

#### Collection `syncMeta/schema`
Document unique indiquant l'état de la migration :
```json
{
  "version": 11,
  "ready": true,
  "migratedAt": "string (ISO datetime)",
  "tables": ["employees", "aromes", ...]
}
```

#### Collection `syncMeta/migrationLock`
Verrou transactionnel pour éviter les migrations concurrentes. Chaque client génère un `_sessionId` unique via `generateId()` :
```json
{
  "locked": true,
  "owner": "string (_sessionId du client qui détient le lock)",
  "lockedAt": "string (ISO datetime)",
  "version": 11
}
```
- `owner` : identifiant de session unique (généré par `V11._sessionId`). Seul le propriétaire du lock peut le libérer ou en renouveler le bail (lease). Les autres clients reçoivent une erreur `LOCKED`.
- Expiration après 30 secondes (`V11.LOCK_EXPIRY_MS`). Si le bail expire, un autre client (ou le même) peut ré-acquérir le lock.

### Clés localStorage v11
| Clé | Rôle |
|-----|------|
| `thecol_v11_queue` | File d'opérations hors-ligne (tableau JSON) |
| `thecol_v11_ready` | Flag local `'1'` si migration v11 confirmée |
| `thecol_dirty_tables` | Flag legacy (pré-v11) des tables modifiées hors-ligne |

L'ancienne clé `thecol_backup_pre_sync` (copie locale avant un pull legacy) n'est plus créée et est supprimée au démarrage depuis v12.4 : sa restauration repoussait des valeurs périmées vers le cloud.

### Architecture de synchronisation
```
DB.set(key, data)
  ├─ V11._isReady ? oui → compute diff → v11EnqueueOp() → setTimeout(v11FlushQueue)
  │                     → v11FlushQueue() → runTransaction() par op → conflit _version
  └─ V11._isReady ? non → DB.syncToFirebase(data/<table>) → markDirty/unmarkDirty

v11BootFirebase() → waitForFirebase → check syncMeta/schema
  ├─ non migré → push dirty legacy → v11RunMigration()
  │               (lock → valider IDs → merge legacy+local → batch write → schema.ready)
  └─ migré     → v11StartAllListeners(true) (onSnapshot par table, attend le 1er instantané
                   serveur de chacune, 30 s au plus) → v11FlushQueue()
```

**Lecture différentielle (v14.9) :** chaque écriture d'une fiche horodate `updatedAt` avec l'heure du serveur. Une table déjà lue en entier sur l'appareil (curseur `thecol_v11_curseurs` : plus grande heure serveur lue et date de la lecture complète) s'abonne seulement aux fiches dont `updatedAt` dépasse le curseur moins 5 minutes, puis compare le nombre de fiches du serveur (`getCountFromServer`, une lecture) aux fiches connues : un écart (suppression par une ancienne version, fiche réécrite sans horodatage) relit la table entière. Avant de supprimer une fiche, l'application l'horodate : les appareils connectés la voient changer puis quitter leur résultat, et une lecture de la fiche confirme la suppression. Le Sync manuel, une table invalide, non synchronisée ou protégée, et une lecture complète de plus de 7 jours relisent tout. Une ouverture coûte ainsi environ 31 lectures (15 abonnements, 15 comptages, le schéma) plus les fiches modifiées. Les fiches écrites avant la v14.9 gardent un `updatedAt` texte : elles sont lues par la lecture complète et ignorées par la lecture différentielle.

**Hors ligne (v14.9) :** le SDK Firebase est embarqué (`vendor/firebase/`) ; sur le site, `sw.js` garde la page et ses fichiers en cache. Sans réseau, l'application s'ouvre avec la session et les données de l'appareil, la file attend l'événement `online`.

**Tableau obsolète (v14.9) :** un tableau rendu par `DB.get` garde le contenu lu ; si la table a changé avant `DB.set` ou `DB.setMany`, seules les fiches ajoutées, modifiées (fusion par champ) ou retirées par l'appelant sont appliquées à la table actuelle.

**Quota de lectures (v14.8) :** le forfait gratuit de Firestore accorde 50 000 lectures par jour (remise à zéro vers minuit, heure du Pacifique) ; une fois épuisé, le serveur répond 429 à tous les appareils. Le premier instantané de chaque abonnement sert donc de lecture initiale : chaque fiche est lue une fois par ouverture ou par Sync manuel (seul le Sync manuel relit en plus, par `v11LoadTableRecords`, les tables legacy « dirty »). Le retour du réseau ne relance pas le démarrage tant que les 15 abonnements sont actifs, et la numérotation des commandes et BL (`createNumberedRecord`) n'interroge le serveur que pour les tables qui ne sont pas suivies en direct. Une erreur `resource-exhausted` est signalée comme « quota Firebase atteint ».

**Rendu différé (v11.6) :** les snapshots `onSnapshot` n'écrasent plus `#content` si un champ de saisie y est actif. Le re-rendu est différé et rejoué automatiquement au blur (`focusout`). Le flag `V11._pendingRender` et `_renderCurrentViewSafe()` coordonnent ce mécanisme.

**Accès legacy (v11.6).** Dans `app-db.js`, `DB.loadFromFirebase()` retourne immédiatement si `V11._isReady === true`. Le schéma V11 actif utilise les documents de `tables/<table>/records/`.

**Écho local supprimé (v11.7) :** le snapshot `onSnapshot` ne déclenche plus d'alerte de conflit si le document distant reçu est strictement identique (`JSON.stringify`) au payload de l'opération locale en attente (self-echo). Seuls les vrais conflits concurrents — divergence réelle entre appareils — sont signalés.

**Écritures de table entière (v12.4) :** `DB.set(key, data)` compare `data` au localStorage courant : tout enregistrement absent de `data` devient une suppression, tout enregistrement différent une réécriture, sans conflit signalé si un instantané distant est arrivé entre-temps (la version connue est déjà à jour). Une fonction qui attend (`await confirmDialog(...)`, `.then(...)`) relit donc ses tables **après** l'attente avant d'écrire : `finaliserProductionFormats`, `restaurerCommande`, `resetClients`.

### Employés
```json
{
  "id": "uuid",
  "nom": "string",
  "prenom": "string",
  "tauxHoraire": "number",
  "actif": "boolean"
}
```

### Arômes
```json
{
  "id": "uuid",
  "nom": "string",
  "couleur": "string (hex)",
  "actif": "boolean",
  "terroirFribourg": "boolean (facultatif)"
}
```

### Formats
```json
{
  "id": "uuid",
  "nom": "string (ex: 50cl, 1L)",
  "contenanceCl": "number"
}
```

### Recettes
```json
{
  "id": "uuid",
  "aromeId": "uuid",
  "nom": "string",
  "ingredients": [
    { "nom": "string", "quantite": "number", "unite": "string" }
  ]
}
```

Les quantités de recette sont exprimées par litre. L’unité « bâton » accepte aussi
les saisies « bâtons », « baton » et « batons ».

### Clients
```json
{
  "id": "uuid",
  "nom": "string",
  "adresse": "string",
  "email": "string",
  "telephone": "string",
  "actif": "boolean"
}
```

Champ client facultatif (v13.0) : `dureeVieMinJours` — durée de vie minimale exigée à la livraison, en jours avant la limite de vente du lot (`clientDureeVieMin`).

### Lots de production (Stock)
```json
{
  "id": "uuid",
  "numLot": "string (optionnel — partagé entre lots de même arôme et même dateProduction, même si le format diffère)",
  "arome": "string (nom de l'arôme)",
  "format": "string (nom du format)",
  "quantite": "number",
  "dateProduction": "date",
  "dlv": "date (date limite de vente)",
  "dlc": "date (date limite de consommation)",
  "bloque": "boolean (optionnel, v11.12 — lot bloqué : invendable et non livrable)",
  "motifBlocage": "string (optionnel, v11.12 — obligatoire à la saisie du blocage)",
  "dateBlocage": "datetime ISO (optionnel, v11.12)"
}
```

**Règles d'attribution du `numLot` (v11.8) :** À l'ajout manuel d'un lot, le système attribue un `numLot` commun à tous les lots partageant le même `arome` et la même `dateProduction`, indépendamment du `format`. Chaque format reste un enregistrement de stock distinct (un `id` unique par lot). Si un lot existe déjà avec le même `arome`, `format` et `dateProduction`, sa `quantite` est incrémentée plutôt qu'un nouveau lot créé. Lorsqu'un nouveau format est ajouté sous un `numLot` existant, la DLV et la DLC du lot de référence sont toujours appliquées au nouveau lot ; si les dates saisies divergent, un avertissement en français est affiché (corrigé en v11.12 : ce cas provoquait auparavant une erreur « Erreur lors de la création du lot »).

**Numérotation sans réutilisation (v11.12) :** `nextLotNumero` prend le plus grand `numLot` numérique trouvé dans `lots`, `history`, `commandes[].lotsUtilises` et `livraisons[].lotsTraces` (`maxLotNumero`), puis ajoute 1. Un lot épuisé dont l'entrée `PROD-` a été supprimée ne voit donc jamais son numéro réattribué. Le `numLot` est celui imprimé sur les bouteilles : il ne change jamais lors d'une modification du lot. Affichage via `formatLotNumero` (6 chiffres, ou 6 derniers caractères d'un ancien id opaque) ; comparaison via `normLotNumero` (« 42 » = « 000042 »).

### Commandes
```json
{
  "id": "uuid",
  "numero": "string (optionnel pour les anciennes commandes)",
  "clientId": "uuid",
  "dateCommande": "date",
  "dateLivraison": "date",
  "statut": "en_attente|produite|livrée|annulee",
  "items": [
    { "aromeId": "uuid", "formatId": "uuid", "quantite": "number }
  ],
  "lotsUtilises": [
    {
      "lotId": "string (id du lot)",
      "numLot": "string",
      "arome": "string",
      "format": "string",
      "dateProduction": "date",
      "dlv": "date",
      "dlc": "date",
      "quantite": "number (agrégée par lot)"
    }
  ],
  "dateLivraisonEffective": "datetime ISO (optionnel, v11.12 — horodatage de la transaction de livraison)",
  "clientLivraison": "object (optionnel, v11.12 — instantané { societe, nom, adresse, npa, coord, localite et email facultatifs } du client au moment de la livraison)",
  "etiquettes": "[{ itemId, article, quantite, prixUnitaire?, horsStock? }] (optionnel, v15.4 — étiquettes retirées à la livraison)",
  "numeroBL": "string (optionnel, v11.12 — n° du BL généré pour cette livraison)",
  "blGenerationId": "string (optionnel, v13.1 — nouveau cycle BL après restauration d'une livraison)"
}
```

**Numérotation des commandes et BL (v13.1) :** toute nouvelle commande, duplication ou
création de BL nécessite une connexion, une session authentifiée et la synchronisation V11
prête. Une transaction Firestore écrit ensemble le document métier, le compteur
`syncMeta/numbering-commandes` ou `syncMeta/numbering-livraisons` (`lastNumber`) et une
réservation `syncMeta/number-{table}-{clé}` (`recordId`, `numero`). La clé est l'ID de la
commande pour une commande ; pour un BL, elle combine la commande d'origine et son
`dateLivraisonEffective` (sinon `blGenerationId` après restauration, ou `initial` pour les données anciennes). Les réessais réutilisent
le même document et le même numéro ; deux appareils créant le BL d'une même commande
retrouvent le même BL. Le `numeroBL` est mémorisé sur la commande dans la même transaction.
La régénération d'une même livraison reprend ce numéro ; une nouvelle livraison après
restauration obtient un nouveau numéro. Les compteurs sont initialisés au-dessus des numéros
historiques distants et locaux (BL existants, commandes et historique pour les numéros BL).
Les opérations locales en attente sur le document ciblé ou sa commande doivent être
synchronisées avant création ou réutilisation distante.

Les numéros existants sont conservés. L'édition des documents existants reste possible hors
ligne. Les règles `syncMeta/{document}` déjà décrites couvrent les compteurs et réservations.
Tous les appareils doivent recharger la v13.1 pour participer à cette attribution atomique ;
les anciens clients ne mettent pas ces compteurs à jour. Aucun doublon historique n'est
renuméroté automatiquement.

`lotsUtilises`, `dateLivraisonEffective` et `clientLivraison` sont écrits par `deliverCommandeTransaction` (transaction Firestore). `dateLivraison` reste la date **prévue**. `numeroBL` est mémorisé par `generateBL` / `getOrCreateBL` : un BL supprimé puis régénéré pour la même livraison reprend son numéro. La restauration d'une commande livrée vide `lotsUtilises` et retire `dateLivraisonEffective`, `clientLivraison` et `numeroBL` (ces informations sont conservées dans les entrées `RESTAURE-`).

**Champs v13.0.** Une ligne `items[]` livrée en plus de la commande porte `enPlus: true` (et `offert: true` si elle est gratuite : exclue du montant par `diagnoseCommandeMontant`, mais tracée). Une livraison partielle écrit `reliquatId` sur la commande livrée et crée le reliquat (`reliquatDe`, numéro `<n°>-2`, `-3`…, statut `en_attente`, mêmes client et date). Les lignes `enPlus` sont ignorées par la règle d'attribution, retirées à la restauration et non reprises par « Dupliquer ».

### Livraisons / Bulletins de livraison
```json
{
  "id": "uuid",
  "numeroBL": "string",
  "commandeId": "uuid",
  "clientId": "uuid",
  "dateBL": "date",
  "destinataire": "object (facultatif, copie du destinataire à l’émission)",
  "lignes": [
    { "aromeId": "uuid", "formatId": "uuid", "aromeNom": "string (facultatif)", "formatNom": "string (facultatif)", "quantite": "number", "offert": "boolean (facultatif, interne)" }
  ],
  "caissesVertesLivrees": "number (optionnel)",
  "caissesNoiresLivrees": "number (optionnel)",
  "facturationMode": "'' | 'email' | 'poste' | 'autre' (case cochée « Facturation » du BL)",
  "facturationDestinataire": "string (optionnel — ligne « À » du BL : adresse e-mail ou autre destination ; vide sans mode)",
  "notes": "string (optionnel, interne)",
  "archive": "boolean (optionnel, v15.0 — true : archivé à la main par « Archiver » ; false : gardé dans la liste par « Désarchiver » après l'archivage automatique ; absent : archivé seul un mois après dateBL)",
  "dateDernierExport": "datetime (optionnel, legacy — v11.7: remplacé par la clé locale non synchronisée thecol_bl_export_dates)",
  "lotsTraces": [
    { "lotId": "uuid", "numLot": "string", "arome": "string", "format": "string", "dlv": "date (v11.12)", "dlc": "date", "quantite": "number", "forceStockInsuffisant": "boolean (legacy, plus écrit)" }
  ]
}
```

**Archives des BL (v15.0).** La page Livraisons montre les BL sans `archive` ; son bouton « Archives » (filtre local `livraison_archives`) montre les BL archivés, avec les mêmes filtres d'année, de client et de recherche. Choix de l'utilisateur : un BL passe seul dans les archives un mois après sa date (`CONSTANTS.BL_ARCHIVAGE_MOIS`, même jour du mois suivant, ramené au dernier jour d'un mois plus court ; `blDateArchivageAuto`), calculé à l'affichage sans rien écrire dans Firebase. « Archiver » et « Désarchiver », dans le menu « ⋯ » du BL, fixent `archive` (`true`, ou `false` pour garder dans la liste un BL dont la date d'archivage est passée ; sinon le champ est retiré). Rien n'est supprimé, et l'archivage ne change ni la facture, ni la traçabilité, ni les exports.

`buildLotsTracesForCommande` prépare `lotsTraces` à partir des allocations de quantité positive
de `commande.lotsUtilises`. Pour les modales Détails et Préparer BL, `buildBLTraceSummary` retient
les traces enregistrées si la liste contient des éléments et utilise sinon celles de la commande.
Il calcule les totaux de bouteilles livrées et tracées ainsi que le nombre de lignes avec stock
insuffisant confirmé. Lors de l'enregistrement de la préparation ou de l'ouverture d'un BL
existant depuis sa commande, `syncBLTraceFromCommande` privilégie les traces de la commande et
conserve les traces enregistrées si la commande n'en fournit aucune.

Les numéros de lot restent dans la fiche interne. Depuis v13.1, les compteurs transactionnels
tiennent compte des `numeroBL` des BL existants, des commandes et de l'historique
(`RESTAURE-`). Un numéro supprimé reste réservé à sa livraison.

**Mise en page commune du PDF et de l'Excel des BL :**
Le modèle Excel du BL (voir « Modèles Excel ») est la référence. `prepareBLExport()` fournit aux deux exports les mêmes articles (fusionnés par arôme + format, triés), les mêmes retours à la ligne (`couperTexteBL`) et les mêmes pages (`paginerBL`) ; les cotes communes sont dans `BL_LAYOUT`.

- **Textes longs :** un arôme trop long passe à la ligne et agrandit sa rangée ; le destinataire, la société en bas de page et le format sont réduits ; l'adresse de facturation est réduite, puis passe à la ligne. « À » est placé au-dessus du nom du destinataire.
- **Pagination :** jusqu'à 24 articles, une page, réduite au besoin. Au-delà, pages à 100 % : 28 lignes sur la première, 43 sur les suivantes, 17 sur la dernière avec le bloc facturation / caisses / signature. En-tête QTT / Description répété et pied « BL-XXX · Page X / N ».
- **Export Excel (`exportBLExcel`) :** remplit le modèle ; seules les chaînes partagées encore citées par une cellule restent dans le fichier (v15.5, `finirChaines`).
- **Export PDF (`exportBLPDF`) :** vrai fichier `.pdf` via **jsPDF 3.0.3** (cdnjs, SRI), dessiné en vectoriel aux cotes du modèle, avec les images de `icons/bl-template/`. La signature (image posée à gauche sous le tableau) et le nom du signataire (cellule A56) sont lus dans le modèle Excel (v15.5, `lireSignatureBL`) ; sans modèle, le PDF s'exporte sans signature avec un avertissement. Police Helvetica à 90 %, largeur apparente de Calibri. Sans jsPDF (hors-ligne), un toast d'erreur s'affiche et rien n'est généré.
- **Non imprimés :** numéro de commande, notes internes (`livraison.notes`), total des bouteilles.
- **Horodatage d'export :** seul `recordBLExportDate()` est appelé (clé locale `thecol_bl_export_dates`). Aucune opération V11 ni écriture Firestore.
- **Fonction de dispatch :** `exportPreparedBL(livraisonId, format)` — appelle `exportBLExcel` ou `exportBLPDF` selon le format.

### Modèles Excel (v15.5)
`app-modeles.js`, demande de Philippe. Les modèles du BL, de la facture et de la comptabilité sont rangés dans Firestore, derrière le mot de passe, et non dans le dépôt ni dans les fichiers du site ou de l'APK. Un document par modèle, `syncMeta/mouvement-modele-<bl|facture|compta>` (identifiant déjà permis par les règles publiées) : `{ contenu: "base64 du .xlsx", updatedAt }`, 700 Ko au plus par fichier.

- **Lecture (`chargerModele`) :** le serveur d'abord, une fois par session et par modèle ; s'il ne répond pas, la copie de l'appareil (IndexedDB `thecol-modeles`). Les copies manquantes sont prises après l'ouverture (`prechargerModeles`) et effacées à la déconnexion (`oublierModeles`). `ouvrirModele` rend le classeur JSZip avec « ThéCol » comme auteur.
- **Import (Paramètres, carte « Modèles Excel ») :** un ou plusieurs fichiers, reconnus par le nom de leurs feuilles ; un classeur inconnu ou déjà rempli (facture avec des lignes, journal avec des écritures) est refusé. Remplacer un modèle demande confirmation. « Télécharger » rend le fichier importé tel quel.
- **Tests :** `tests/modeles/` contient des copies fictives (client, signature et banque inventés). Ne jamais y mettre ni ajouter au dépôt un vrai modèle.

### Factures (v14.8)
`app-factures.js`. Un BL se facture depuis sa carte ou sa fiche (« Facturer », puis « Facture »). La facture est **une créance du journal comptable** : écriture au débit de `compteCreances`, au crédit du compte de produit choisi (par défaut celui des dernières factures, sinon un compte « vente »), `piece.texte` = client, `piece.echeance` = date + 30 jours, `livraisonId` = BL. Son **n° est la ligne de l'écriture** (comme dans le classeur « Comptabilité SàRL ») ; le BL et l'écriture partent ensemble comme un mouvement du journal (`reglement`), le serveur réserve la ligne suivante de l'index `syncMeta/journal-<année>` et les exports attendent cette confirmation. L'encaissement se fait dans la Comptabilité (« Factures ouvertes »).

Champ `livraisons[].facture` (copie figée pour l'export) :
```json
{
  "ecritureId": "string", "date": "date", "livreLe": "date",
  "articles": [{ "quantite": 15, "description": "ThéCol - Thé Froid Artisanal", "arome": "Menthe", "format": "50 cl", "prix": 3.8, "offert": "boolean (facultatif)" }],
  "autres": [{ "description": "string", "quantite": 1, "prix": 20 }],
  "choix": { "livraison": "offerte|reduit|km50|km75|plus75|aucune", "poste": true, "caissesVertesRendues": 0, "caissesNoiresRendues": 0 },
  "lignes": ["articles et autres lignes facturés"], "frais": ["livraison, envoi par poste, différence de caisses IFCO"],
  "total": 223.95, "destinataire": { "societe": "", "nom": "", "adresse": "", "localite": "" }, "prive": false
}
```
- **Prix :** prix enregistré à la livraison (`items[].prixVenteUnitaire`), sinon tarif du client ; les bouteilles offertes sont à 0 CHF.
- **Frais du modèle :** livraison offerte (0), tarif réduit (5), - 50 km (25), - 75 km (35), + 75 km (45) ; envoi par poste 1 CHF (coché si le BL est « par poste ») ; caisses IFCO livrées − rendues × 1.50 (vertes) / 3.20 (noires). Le choix de livraison est repris de la facture précédente du client.
- **Client privé (`tarifs: prive`) :** pas de « Livré le », mention « Votre commande sera expédiée après réception de votre paiement » au lieu de « Paiement sous 30 jours ».
- **Modèle :** « Facture » (voir « Modèles Excel »), construit depuis le classeur « Facture » de Philippe (feuille « Listes » et données clients retirées) : 36 lignes d'articles (16-51), sous-total 52, 8 lignes de frais (53-60), total 61, coordonnées bancaires et montagne au pied. Zone d'impression A1:F77, marges de 2,54 cm, ajustée à une page : le QR TWINT de la feuille (colonnes G-H) reste dans l'Excel mais ne s'imprime pas et n'est pas sur le PDF (choix de Philippe). L'export Excel remplit le modèle et masque les lignes vides ; le PDF (jsPDF, Carlito) reprend l'impression Excel avec `icons/facture-template/`.
- **Modification et suppression :** impossibles une fois un paiement lié ; la suppression retire aussi l'écriture. Un BL facturé ne peut être ni supprimé, ni retiré par l'annulation ou la restauration de sa commande, tant que sa facture existe.

### Pointages
```json
{
  "id": "uuid",
  "employeId": "uuid",
  "date": "date",
  "heureDebut": "time",
  "heureFin": "time",
  "pause": "number (minutes)",
  "notes": "string"
}
```

Un enregistrement est **une plage de travail** ; une journée peut en compter plusieurs. `heureFin`
vaut `''` tant que la plage est en cours (arrivée pointée en direct), `notes` est facultatif.

**Pointages de nuit :** Les pointages où `heureFin < heureDebut` (ex. 22:00 → 02:00) sont supportés. La durée est calculée par le helper `computePointageMinutes` qui ajoute 24h (1440 min) à l'heure de fin si elle est antérieure à l'heure de début, avant de soustraire la pause. La plage compte pour le jour d'arrivée (`date`).

**Durée (v13.3) :** `pointageDuree(p, now)` est la règle unique (page Pointage, tableau de bord,
jumeau) : pause déduite ; une plage en cours compte jusqu'à maintenant ; un départ oublié compte 0.

**Départ oublié (v13.3) :** une plage sans `heureFin` ouverte depuis plus de
`CONSTANTS.POINTAGE_OUVERT_MAX_H` (16 h) n'est plus « en cours » (`findPointageEnCours`) : elle
est signalée « départ non saisi » (case « ! » du tableau de la semaine, plages de la semaine,
priorités du tableau de bord via `pointagesAClore`) et n'empêche plus une nouvelle arrivée. Une plage
de la veille ouverte depuis moins longtemps (travail de nuit) reste en cours et peut être terminée
après minuit.

**Contrôles de saisie.** Le début et la fin sont obligatoires, avec une exception pour une plage
déjà en cours. La plage doit avoir une durée positive et dater d'aujourd'hui ou d'un jour passé.
La pause est un nombre entier de minutes compris entre zéro et la durée de la plage. La saisie
et l'import Excel utilisent `pointageJoursVoisins`, `pointageIntervalle` et
`pointageIntervallesChevauchent` pour comparer les plages de la même personne la veille, le jour
même et le lendemain. Deux plages qui se touchent sont autorisées. L'arrivée en direct est
refusée si des heures déjà saisies couvrent ce moment. Le départ en direct vérifie la plage complète,
sa pause et les plages voisines en excluant le pointage en cours. Un conflit ouvre la journée concernée
pour correction et conserve la plage ouverte. Un départ oublié ne reçoit jamais automatiquement
l’heure courante. Une modification concurrente des heures empêche de valider une fenêtre périmée.

**Saisies simultanées.** Les arrivées, départs, corrections, suppressions et imports sont d’abord conservés dans la file locale. Pour confirmer une opération, la transaction Firestore lit un document de révision par employé, relit les dates concernées et les jours voisins, puis met à jour les documents de révision avec les plages. Deux appareils peuvent confirmer des plages contiguës ou travailler sur des employés différents. Si une plage chevauche une saisie déjà confirmée ou si l’original a changé, la saisie refusée reste disponible dans les conflits de synchronisation, dans Paramètres. Les anciens pointages encore en file passent eux aussi par ce contrôle.

**Import Excel (v13.4) :** `lirePointagesExcel` → `analyserPointagesExcel` lit la première
feuille dont une des 20 premières lignes est un en-tête avec une date (« Date »/« Jour »), un
début (« début », « arrivée ») et une fin (« fin », « départ ») ; la personne vient de
« Employé », sinon « Prénom » (+ « Nom »), sinon « ID », la note de « Description »/« Note »,
la pause (minutes, facultative) de « Pause ». Dates Excel ou texte `j.m.aaaa` / `aaaa-mm-jj` ;
heures Excel ou texte `9:10`, `09.10 h`, `9h10` ; une fin à 24:00 devient `00:00` (fin à
minuit, durée correcte). Chaque personne du fichier est rattachée à un employé
(`ptgImportCorrespondance` : nom complet, prénom puis nom, actifs d'abord), à « Ne pas
importer » ou à un nouvel employé créé à l'import. `planPointageImport` classe chaque ligne :
nouvelle, déjà enregistrée (même employé, jour, début et fin), chevauchement (avec une plage
enregistrée ou une ligne précédente du fichier, mêmes règles que la saisie), à corriger (date,
personne ou heure manquante ou illisible, plage vide, pause trop longue, jour à venir) ou
ignorée. Seules les nouvelles plages sont ajoutées (`pause` 0 par défaut, `notes` si la
description existe) : aucun enregistrement existant n'est modifié ni supprimé, et le même
fichier, complété, peut être réimporté. Le classement est refait sur les tables relues au
moment de confirmer.

Les exports d'archives reprennent les filtres année, client et statut de la vue Archives ;
l'export depuis Commandes conserve toutes ses archives.

**Restauration JSON (v13.1) :** les tables, objets, tableaux imbriqués et champs numériques
sont validés avant toute écriture. Un champ numérique contenant du HTML est refusé. Les
prix clients restent des chaînes et les propriétés optionnelles absentes restent acceptées.
Les contenances, seuils, unités et quantités affichés sont échappés indépendamment de cette
validation, y compris pour les anciennes données locales.

### Historique de production
```json
{
  "id": "string ({PROD|VENTE|SORTIE|AJUST|RESTAURE}-{timestamp}-{random})",
  "lotId": "string (uuid or numeric)",
  "numLot": "string",
  "arome": "string",
  "format": "string",
  "quantity": "number (positif ; signé pour AJUST-)",
  "productionDate": "date",
  "dlv": "date (optionnel, v11.12)",
  "dlc": "date (optionnel, v11.12)",
  "dateAdded": "datetime (ISO string)",
  "motif": "string (optionnel, v11.12 — vente | echantillon | casse | destruction | correction)",
  "clientId": "string (optionnel, v11.12 — VENTE-/SORTIE-/RESTAURE-)",
  "clientNom": "string (optionnel, v11.12 — instantané du nom du client)",
  "note": "string (optionnel, v11.12)",
  "commandeId": "string (RESTAURE- uniquement, v11.12)",
  "commandeNumero": "string (RESTAURE- uniquement, v11.12)",
  "numeroBL": "string (RESTAURE- uniquement, v11.12 — n° du BL supprimé, jamais réattribué)",
  "dateLivraison": "datetime ou date (RESTAURE- uniquement, v11.12 — date de la livraison annulée)",
  "productionId": "string (PROD- du planificateur, v12.9 — commun aux formats d'une même production)",
  "ingredients": "[{ itemId, article, unite, lotFournisseurId?, numLot, fournisseur, dateLimite?, quantite, horsStock? }] (PROD-, v12.9 ; itemId v13.2 ; horsStock v14.4 : part au-delà du stock, non déduite car un ingrédient ne descend pas sous zéro, et non rendue à l’annulation)",
  "litres": "number (PROD-, v13.2 — litres en bouteilles de toute la production)",
  "contenants": "[{ itemId, article, unite, quantite, horsStock? }] (PROD-, v13.2 — bouteilles vides et bouchons déduits ; horsStock v15.4 : part au-delà du stock, ni déduite ni rendue à l’annulation, comme pour les ingrédients ; étiquettes sur les productions antérieures)",
  "commandes": "[{ id, numero }] (PROD-, v13.2 — commandes passées « produite » par cette production)"
}
```

Les entrées d'historique sont créées par `buildLotHistoryEntry(prefixe, lot, quantite, extra)`, qui copie `numLot`, `productionDate`, `dlv` et `dlc` du lot : ces données survivent à la suppression du lot épuisé. Le type est lu par `getHistoryType(entry)` et l'effet sur le stock par `getHistoryDelta(entry)`. Préfixes d'ID :
- **`PROD-`** : production d'un lot (ajout de stock). Les anciennes entrées sans préfixe connu sont traitées comme des productions.
- **`VENTE-`** : vente directe depuis le stock (`motif: vente`, client facultatif). Les livraisons de commandes ne créent **pas** d'entrée d'historique : elles sont tracées par `commande.lotsUtilises`.
- **`SORTIE-`** (v11.12) : autre sortie motivée — dégustation/échantillon, casse/perte, destruction/péremption — depuis la modale « Sortie de stock » ou lors de la suppression d'un lot.
- **`AJUST-`** (v11.12) : correction de quantité, `quantity` signée (modification de la quantité d'un lot, ou suppression d'un lot créé par erreur, `motif: correction`).
- **`RESTAURE-`** : restauration d'une commande livrée (re-crédit des quantités aux lots). Depuis v11.12, l'entrée porte la commande, le client, le n° de BL et la date de la livraison annulée. Ces entrées restent masquées dans la timeline Historique (les livraisons n'y figurent pas non plus) mais apparaissent dans la traçabilité du lot et la fiche Rappel.

Sur téléphone (≤ 768 px, v15.2), la page Historique montre une carte par lot (`historiqueLots`, `historiqueLotCarteHtml`) au lieu de la liste par jour : bouteilles en stock sur bouteilles produites (barre absente si la production n'est pas dans l'historique) et dernier mouvement, livraisons et restaurations comprises. Un lot apparaît si un de ses mouvements ou, sans filtre de type, une de ses livraisons correspond aux filtres. L'appui ouvre `showHistoriqueFiche` (tous les mouvements, retrait possible, « Tracer »).

### Tâches du dashboard
```json
{
  "id": "uuid",
  "text": "string",
  "done": "boolean",
  "dateAdded": "datetime (ISO string)"
}
```

### Comptabilité (v13.6)
Reprise du classeur « Comptabilité SàRL » (modèle suisse Buchhaltung v2.4), sans changer sa logique.

**`compta_exercices`** — un enregistrement par exercice, id `exercice-<année>` :
```json
{
  "id": "exercice-2026",
  "annee": 2026,
  "entreprise": "string", "siege": "string",
  "debut": "date", "fin": "date",
  "comptes": [
    { "classe": "actif|passif|charge|produit", "numero": "string", "nom": "string", "remarque": "string", "ouverture": "number" }
  ],
  "compteCreances": "string (ex. 1010)", "compteDettes": "string (ex. 2010)", "compteBanque": "string (ex. 1001)"
}
```
`comptes` contient toujours les 68 emplacements de la feuille « Plan de Compte », dans l'ordre : 15 actifs (lignes 9-23), 18 passifs (25-42), 19 charges (54-72), 16 produits (74-89) — `COMPTA_CLASSES`. Comme dans le classeur, un compte n'existe que s'il a un numéro **et** un nom (`comptaCompteActif`) : les écritures sur un autre compte sont signalées « compte inconnu » et ignorées par les soldes. `ouverture` (actifs et passifs) est le bilan d'ouverture.

**`compta_ecritures`** — une écriture du journal en partie double :
```json
{
  "id": "string (ecr-<année>-<ligne> à l'import, sinon generateId())",
  "annee": 2026,
  "ligne": 710,
  "date": "date", "debit": "string", "credit": "string", "libelle": "string",
  "montant": "number (CHF)", "montantEur": "number (optionnel)",
  "piece": { "texte": "string", "tiers": "string", "echeance": "date", "rappel1": "date", "rappel2": "date" },
  "reglements": [{ "date": "date", "ecritureId": "string", "montant": "number (CHF)" }],
  "regle": { "date": "date | ''", "ecritureId": "string | ''" }
}
```
`ligne` est la ligne Excel du journal (12 à 1619) : c'est le n° d'écriture **et** le n° de facture (« paye la facture 599 du 02.10 »). L’exercice dépend de la date de l’écriture. Une facture est une écriture au débit de `compteCreances`, une dette une écriture au crédit de `compteDettes`. La pièce reste ouverte tant que son solde à la date considérée est non nul. `piece` reprend les colonnes des feuilles Créance-client (Facture texte, De, Payable jusqu'à, avertissements) et Dette fournisseur (texte, En faveur de, Échue le). Supprimer une écriture de paiement rend uniquement son montant au solde de la pièce.

**Numéros de journal.** Les nouvelles écritures, les règlements et les changements d’exercice ou de numéro reçoivent leur ligne dans la transaction Firestore, au moyen d’un index par exercice initialisé à partir des écritures présentes. Les numéros attribués sont conservés dans cet index, y compris après suppression. Jusqu’à confirmation, le journal indique « À confirmer » et l’export Excel de l’exercice concerné attend la synchronisation. Les imports à lignes fixes gardent leurs numéros. En cas de collision, l’écriture refusée reste examinable dans Paramètres. Les versements gardent le lien par identifiant même si un numéro provisoire change.

**Acomptes et soldes (v14.1).** La liste facultative `reglements` rattache chaque acompte à son écriture de journal. Les montants sont comparés en centimes. Le débit et le crédit doivent être distincts et actifs dans l’exercice de paiement. La date ne peut précéder la pièce et la somme des versements ne peut dépasser son montant. Le champ `regle` reprend le dernier versement lorsque le solde atteint zéro. Les clôtures manuelles existantes sans écriture sont conservées. Les anciennes pièces avec un seul lien lisent le montant de l’écriture liée. Les règlements liés se corrigent dans le journal. La clôture manuelle reste réservée aux pièces sans paiement enregistré.

La pièce et les écritures de règlement sont envoyées ensemble avec contrôle de l’état antérieur et des comptes dans une transaction Firestore. En cas de conflit, le journal du serveur prévaut et l’opération refusée reste disponible dans les paramètres. Les listes, les statistiques et les feuilles Excel de créances et de dettes tiennent compte des versements à la clôture de l’exercice. L’import Excel rapproche les références de facture identifiables et signale les soldes discordants. La sauvegarde JSON conserve les liens explicites entre exercices.

### Hygiène (v14.0)
Les nouveaux relevés et productions portent `versionHygiene: 2` (facultatif). Une mesure sur une production ouverte met à jour son `derniereMesureId` dans la même transaction. Le serveur vérifie la production et son plan, y compris après une saisie hors ligne. Deux ajouts indépendants sur le même plan restent possibles. Une clôture, un retrait ou un changement de plan concurrent entraîne un refus conservé dans la file. Une réouverture explicite ajoute la date de la clôture précédente et celle de la réouverture à `reouvertures[]`, affiché dans le détail de la production. Les essais successifs restent des mesures distinctes. Les fiches affichent et exportent l’heure de mesure et, pour les cuves, la fournée et l’identifiant.

Les anciennes entrées `controle` et `cuve` restent intactes dans la table et les sauvegardes. `hygieneArchives` les convertit en lecture seule à chaque affichage, une ligne par identifiant source, et compte les deux formats. L’historique inclut aussi les cuves orphelines et les contrôles non datés. Les fiches et l’onglet Excel « Anciens relevés » reprennent les entrées datées sur la période du contrôle. Un nettoyage collectif ne vaut pas validation individuelle. Aucune mesure ancienne n’est attribuée à un auteur ou une heure supposés.

Autocontrôle repris des 7 fiches de contrôle et de l'analyse de dangers. Une seule table, `hygiene`, avec deux sortes d'enregistrements.

**Production confirmée** — créée par « Confirmer » dans le planificateur, figée ensuite :
```json
{
  "id": "uuid",
  "type": "production",
  "date": "date (jour de la confirmation)",
  "confirmeLe": "datetime ISO",
  "cloture": "datetime ISO ('' tant que la production n'est pas terminée)",
  "cuves": [
    { "id": "uuid", "poste": "Cuve 1 | Casserole 9 L", "posteKind": "cuve|casserole", "posteNumero": "number", "fournee": "number", "arome": "string (nom)", "litres": "number", "numLot": "string (n° de lot réservé, v14.7)", "rang": "number (ordre du récipient dans ce lot, v14.7)" }
  ]
}
```

**ID des cuves (v14.7, choix de l'utilisateur)** — chaque récipient affiche « n° de lot des bouteilles - rang », par exemple `000123-1`, `000123-2` pour deux récipients du même lot (casseroles et fournées suivantes comprises, dans l'ordre du plan). « Confirmer » fixe le n° (`hygieneNumeroterCuves`) : un par arôme, le lot de cet arôme déjà produit ce jour-là, sinon un n° déjà réservé ce jour-là (`hygieneLotReserve`), sinon le suivant. `maxLotNumero` compte ces réservations, donc un autre lot ne les reprend pas, et `productionLotPrevu` les donne au lot produit. Une nouvelle confirmation garde le n° et le rang des cuves conservées. Côté serveur, la confirmation relève le compteur `numbering-lots` jusqu'aux n° réservés et renumérote ceux déjà pris (avertissement, fiche locale et mouvements d'hygiène en attente mis à jour). La production d'un lot réservé reçoit le n° que porte la fiche d'hygiène du serveur, même sous le compteur : l'ordre de validation des brassins ne change donc pas les n°. L'appareil garde le dernier compteur confirmé par le serveur (`thecol_v11_lots_compteur`, plancher de `maxLotNumero`) : un n° réservé puis abandonné (confirmation retirée) n'est pas proposé à nouveau. Affichage (`hygieneCuveIdLot`) : le lot réellement produit prime s'il diffère. Sans `numLot` (anciennes productions), le n° vient du lot produit ce jour-là et le rang de l'ordre des cuves de l'arôme. L'ID figure sur les cartes, dans le détail (colonne « ID ») et dans la colonne « ID cuve » des fiches et de leur export Excel ; `cuveId` reste la clé interne.

**Mesure** — ajout seul : une valeur hors limite se corrige par une nouvelle mesure, l'ancienne reste au registre :
```json
{
  "id": "uuid",
  "type": "mesure",
  "controle": "temp|tete|ph|net|lv|sol|piece",
  "valeur": "number (temp, tete, ph, lv, piece uniquement)",
  "moment": "avant|milieu|fin (lave-vaisselle)",
  "remarque": "string (facultatif, nettoyages)",
  "date": "date",
  "heure": "datetime ISO",
  "par": "string (nom de l'employé)",
  "parId": "uuid",
  "productionId": "uuid (sauf pièce)",
  "cuveId": "uuid (contrôles d'une cuve)"
}
```

Limites (`HYGIENE_REGLES`, analyse de dangers) : contenu de la cuve ≥ 95 °C (point 7), tête de bouteille ≥ 75 °C après retournement de 15 min (point 9), pH ≤ 4,4 (point 12), lave-vaisselle ≥ 50 °C avant, au milieu et à la fin de la production (point 8), pièce < 25 °C une fois par semaine (point 13). Une valeur hors limite est seulement signalée (« Hors limite », « Nouvelle mesure ») : pas de minuterie ni de texte de mesure à prendre (choix de l'utilisateur).

## 3. Pages/Vues

### Navigation principale
- Jumeau 3D (accueil, `#jumeau`)
- Tableau de bord (`#dashboard`)
- Stock
- Pointage (heures)
- Commandes
- Production (plan, atelier, matières, journal, confirmation des cuves pour l'hygiène)
- Hygiène (`#hygiene`)
- Comptabilité (`#comptabilite`)
- Paramètres (employés, aromes, recettes, clients)

### 3.0 Jumeau numérique 3D (v12.0)
Vue 3D de l'atelier, reconstruite par `buildTwinModel()` (lecture seule) à chaque rendu de `renderJumeau()`. Les re-rendus (snapshots V11, actions) mettent à jour la scène sur place sans recréer le contexte WebGL.
- **Zones** (`TWIN_ZONES`) : Production (labo : cuves et plaques), Entrepôt (piles de casiers arôme × format), Expédition (commandes `en_attente`/`produite`), Consommables (réserve et chambre froide, articles d'inventaire `consommable`), Équipe (employés actifs, présents = plage en cours selon `findPointageEnCours`).
- **Équipement réel (v12.1)** : `CONSTANTS.ATELIER_CUVES` cuves de `CUVE_MAX_L` (4 × 25 L) et une casserole par plaque à induction (`CONSTANTS.ATELIER_CASSEROLES_L` = [9, 4] → plaque 1 : 9 L, plaque 2 : 4 L). Depuis v13.2, le jumeau lit le plan commun `buildProductionPlan()` (manques de `planAttributionCommandes`, brassins par échéance du manque, `planifierAtelier`) : la 1re fournée occupe les postes, les récipients des fournées suivantes sont « en attente ». Items : `equip:cuve-N` / `equip:casserole-N` (statut `planned` ou `idle`), détail dans `model.production`.
- **Plan de l'étage (v12.3)** : 1 unité = 1 m ; étage d'environ 24 × 16 m (`TWIN_PLAN`) posé sur un rez-de-chaussée vitré, d'après les photos de l'atelier : labo de production, laverie et stock côté fenêtres, couloir central, réserve avec chambre froide, vestiaire-bureau et expédition (monte-charge). Les cloisons (`TWIN_PARTITIONS`) sont coupées à 1,10 m avec un chapeau sombre ; la partie haute fenêtrée de chaque façade (`TWIN_FACADES`) est masquée quand la caméra est du côté extérieur de ce mur (`twinUpdateCutaways`).
- **Modèles 3D (v12.3)** : paillasse de labo (caissons blancs, lisse vert-de-gris à clips rouges, plan en résine sauge, évier et robinetterie de labo), îlot d'embouteillage, armoires hautes avec cartons d'Einkochautomat ; cuves 25 L inox à robinet et thermostat posées sur la paillasse (Ø 38 cm, `TWIN_CUVE`, couvercle relevé et thé visible si planifiée), casseroles 9 L / 4 L (`TWIN_POTS`) sur plaques à induction avec vapeur ; stock en piles de casiers noirs (8 par couche, ~1,9 m au plus), bouteilles en verre au thé ambré, étiquette ThéCol par arôme et bouchon noir (`twinBottleSpec()`) ; commandes en caisses vertes ajourées sur chariots bleus avec bon de livraison (bouteilles visibles si produite) ; consommables rangés par nature (`twinBinKind`) sur étagères inox (ingrédients, chambre froide) ou rayonnages noirs (emballages) : boîtes hermétiques dont le niveau suit le stock, sacs kraft, packs de bouteilles sous film, cartons de bouchons, rouleaux d'étiquettes, bidons ; mannequins en blouse, charlotte, gants et tablier à la couleur de l'employé ; absent = blouse suspendue au portant du vestiaire. Les pièces répétées sont instanciées (`InstancedMesh`) et la sélection passe par des volumes invisibles hors scène.
- **Statuts** (`getLotStatus`) : lot expiré (DLC) ou invendable (DLV dépassée) → halo rouge pulsé ; DLV proche → halo orange pâle ; stock < demande → halo orange, emplacement vide hachuré si plus rien ; commande en retard (date passée) ou urgente (`en_attente`, ≤ 3 j) → gyrophare ; consommable ≤ seuil → critique, ≤ 2 × seuil → bas (bande d'état et voyant sur l'étiquette de rayon).
- **Inspecteur** : actions réutilisant les gestionnaires existants (`sell-lot`, `edit-lot`, `show-lot-trace`, `marquer-commande-produite`, `livrer-commande`, `update-inventaire-qty`, `show-inventaire-modal`) et `clockInEmployee` / `clockOutEmployee`.
- **Préférences locales** (non synchronisées) : `thecol_filter_twin_zone`, `thecol_filter_twin_tab`, `thecol_filter_twin_panel`, `thecol_filter_twin_quality` (vide = Auto).
- **Moteur** : Three.js 0.185.1 embarqué (`vendor/three/`), importé dynamiquement ; rendu à la demande (boucle arrêtée quand rien ne bouge, une seule image planifiée à la fois, animations d'ambiance cadencées par la qualité — `ambient` : 30 i/s en Haute, 15 i/s en Standard, figées en Économie —, respect de `prefers-reduced-motion`). Les étiquettes HTML ne sont repositionnées que si la caméra ou le cadre change ; un re-rendu sans changement de niveau de cuve ne relance aucune animation. À l'ouverture et à chaque changement de qualité, les shaders sont compilés en arrière-plan (`twinWarmUp`, extension `KHR_parallel_shader_compile`, garde de 5 s) et l'indicateur de chargement reste affiché jusqu'à la première image. Sans WebGL 2 : repli sur la liste des objets et l'inspecteur.
- **Rendu (v12.3)** : lumière « jour + plafonniers » (soleil à ~55°, ombres douces PCF recalculées seulement quand la scène change), carte de reflets d'atelier générée (`twinEnvironmentMap`), rendu des couleurs neutre (`NeutralToneMapping`), ciel, terrain et arbres d'automne. Toutes les textures sont procédurales (`twinNoise`, linoléum, mosaïque, faïence, crépi, inox brossé, chêne, pelouse, pavés…) et plaquées en coordonnées monde ; les boîtes reçoivent des arêtes adoucies par shader (`twinPatchMaterial`).
- **Qualité** (`TWIN_QUALITY_LEVELS`, bouton ✦ du jumeau) : Haute (occlusion ambiante GTAO pleine résolution, ombres 4096, textures 1024), Standard (GTAO en demi-résolution, 2048, 512), Économie (rendu direct sans post-traitement, 1024, 256, bouteilles simplifiées, animations d'ambiance figées, HUD sans flou d'arrière-plan via la classe `twin--lite`). Auto choisit selon l'appareil (`twinDetectQuality` : Économie sur téléphones et tablettes — pointeur tactile ou écran ≤ 768 px — et rendu logiciel, sinon selon le GPU) et descend d'un niveau quand plus de 60 % des images d'un mouvement de caméra passent sous ~24 i/s sur 1,5 s de mouvement cumulé (`twinMonitorPerf`, `twinStepDown`) ; en Économie, le rapport de pixels du rendu est alors ramené à 1 (`Twin.dprCap`, Auto uniquement, le temps de la session). Un changement reconstruit le monde sans recréer le contexte WebGL (`twinApplyQuality`).

### 3.0bis Palette de commandes et raccourcis (v12.0)
- `Ctrl/⌘ + K` : palette, au clavier seulement depuis la v14.4 (pages, actions, pointage par employé, zones du jumeau, objets de l'atelier, résultats de la recherche globale).
- `?` aide · `/` recherche · `G` puis `J/D/C/P/S/L/H/I/A/R` navigation · jumeau : `0–5` zones, `←/→` objet suivant, `R` vue d'ensemble, `F` plein écran, `Échap` fermer l'inspecteur.
- Les actions d'enregistrement (lots, commandes, inventaire, clients) re-rendent la vue courante (`renderCurrentView()`), ce qui permet de les déclencher depuis n'importe quelle page.

### 3.1 Tableau de bord (v12.6)
Cockpit du jour puis « Ventes » (v14.4, anciennement « Chiffres & tendances »). Pas de salutation : la date ouvre la page. Rendu en lecture seule par `renderDashboard()` à partir de `buildDashboardModel()`, qui réutilise `buildTwinModel()` (mêmes règles que le jumeau 3D) ; le jumeau reste la page d'accueil sur ordinateur, le tableau de bord sur téléphone.
- **En-tête** : date, résumé (priorités critiques, commandes à livrer sous 7 jours, litres à produire) ; actions « + Commande » (`showCommandeModal`), « + Lot » (`showNouveauLotModal`), « Pointage ».
- **Tuiles, Production à lancer et Équipe** : retirées (choix de l'utilisateur, décembre 2026) ; les besoins de production restent dans le résumé de l'en-tête, la page Production et le jumeau, le pointage dans la page Pointage.
- **À régler** (priorités, titre v14.4) : alertes du jumeau (commandes en retard ou urgentes, lots expirés / invendables / DLV proche, consommables sous le seuil ou bas) et départs oubliés (`pointagesAClore`, même règle que la page Pointage), triés critique → attention → à surveiller (icône + libellé, jamais la couleur seule) ; 6 visibles puis « Voir N autres ». Chaque ligne ouvre l'action existante : `show-commande-details`, `twin-goto-stock` (stock filtré), `show-inventaire-modal`, `cloturer-pointage`.
- **Livraisons · 7 jours** : bande des 7 jours (commandes et bouteilles par jour ; un jour ouvre Commandes filtrée sur ce jour via `weekCalendarSelectedDate`) puis les 6 prochaines commandes, retards en tête.
- **À faire** : tâches (`todos`) ; « Effacer les terminées » demande confirmation et relit la table après l'attente. La saisie en cours et le focus clavier survivent aux re-rendus temps réel.
- **Ventes** : commandes livrées, datées par `dateLivraisonEffective` (repli sur `dateLivraison`) ; période 12 semaines (lundi → dimanche) ou 12 mois et mesure CA ou bouteilles (CA désactivé sans tarif), préférences locales `thecol_filter_dash_periode` / `thecol_filter_dash_mesure`. Chiffres de la fenêtre : CA (livraisons sans tarif signalées), bouteilles livrées (+ ventes directes `VENTE-`), livraisons, panier moyen, bouteilles produites (`PROD-`). Histogramme à une série (période en cours plus claire ; infobulle au survol, au toucher ou au clavier avec ← → ; tableau « Voir les données »), meilleurs clients (5) et ventes par arôme (6, part en %).
- **Mise en page** : requêtes de conteneur (`container: dash`) — sur 2 colonnes quand la largeur le permet : « À faire » à gauche sur toute la hauteur, « À régler » puis « Livraisons » à droite (choix de l'utilisateur) ; 1 colonne sur téléphone (À régler, Livraisons, À faire).

### 3.2 Gestion du Stock
- Page organisée en quatre zones (v12.7) :
  - **À traiter** : bandeau affiché seulement s'il y a une action (lots à écouler d'abord, bouteilles à produire, lots hors vente, lots dont l'arôme ou le format est absent des Paramètres)
  - **Disponible à la vente** : barres arôme × format (v14.4 ; `buildStockOverview`, noms comparés par `normalizeName`) — une barre par arôme × format avec stock vendable, réservations ou besoin de production : libres (vendables − réservées), réservées, à produire, signal « DLV proche », longueur relative au plus gros total ; une barre filtre les lots (filtre `stockCell`). Chaque arôme actif a au moins une ligne (barre vide et « 0 bt » sans stock, ou ses formats hors vente) ; les formats hors vente d'un arôme qui a des barres tiennent sur une ligne
  - **Lots vendables** : groupés par arôme × format, triés par DLV (FEFO), avec les commandes qui réservent ce stock ; actions « Sortie » et menu ⋯ (Tracer, Modifier, Supprimer)
  - **Hors vente** : lots expirés, invendables, bloqués ou à quantité invalide, avec l'action adaptée (Sortir, Rappel, Modifier)
- Réservation : les commandes ouvertes réservent le stock par date de livraison, les « produite » d'abord puis les « en attente » (même règle que « Attribuer le stock ») ; c'est une prévision, la livraison choisit toujours ses lots. La modale « Sortie » affiche le stock libre et demande une confirmation si la sortie entame des bouteilles réservées (relecture des lots après la confirmation)
- Ajouter nouveau lot
- Statut par lot (DLV d'abord, repli DLC pour les lots sans DLV) : OK, DLV proche (moins de 7 jours, ou moins de 30 jours avant la DLC sur un lot sans DLV), Invendable (DLV dépassée, DLC valide), Expiré (DLC dépassée)
- Durée de vie (`lotShelfLifeHtml`, aussi dans l'inspecteur du jumeau) : phrase « Vendable encore N j » / « DLV dépassée de N j » / « DLC dépassée de N j » et frise Prod. → DLV → DLC (vert : vente, jaune : DLV proche, gris puis rouge après la DLV) avec un repère « aujourd'hui »
- Bouton « Sortie » : le motif « vente » n'est proposé que si le lot est vendable (ni bloqué, ni DLV/DLC dépassée)

### 3.3 Pointage (Heures) — v13.3
Les heures se saisissent surtout après le travail ; pointer en direct reste possible.
- **Barre d'outils** : « Semaine » / « Mois » / « Année » (`thecol_filter_pointage_vue` : `semaine`, `mois`, `annee` ; préférence locale) ; « Pointer maintenant » (vue Semaine) ou « Importer Excel » et « Exporter Excel » (vues Mois et Année) ; « + Saisir des heures ».
- **En cours** (vue Semaine) : arrivées pointées en direct, durée mise à jour toutes les 30 s ; « Départ » et ⋯ « Corriger les heures ».
- **Semaine** (`buildPointageSemaine`) : navigation semaine par semaine (pas au-delà de la semaine en cours). Tableau personnes × jours (employés actifs dans l'ordre et les couleurs du jumeau, puis inactifs ou supprimés qui ont des heures), total par personne et par jour ; une case ouvre la journée ; jours à venir non saisissables ; repères « en cours » et « départ non saisi ». Sur téléphone (requête de conteneur `ptg`), nom et total passent au-dessus des 7 jours. Puis « Plages de la semaine », bloc repliable (fermé par défaut, état mémorisé sur l'appareil : `thecol_filter_pointage_plages`), jour par jour, ⋯ Modifier / Supprimer (confirmation, relecture après l'attente). Un départ oublié s'y corrige en ouvrant sa journée (case « ! » ou ⋯ Modifier) ; la priorité du tableau de bord ouvre la même fenêtre (`cloturer-pointage`).
- **Mois** (`buildPointageMois`) : par personne, heures du mois, journées travaillées, moyenne par journée, cumul depuis janvier, bande des jours et « Détail des journées » (une journée ouvre la saisie).
- **Année** (v13.4, `buildPointageAnnee`) : navigation année par année (pas au-delà de l'année en cours, « Cette année » pour revenir). Chiffres clés : heures (écart avec l'année précédente, à la même date pour l'année en cours, si elle a des heures), journées travaillées (personne × jour) et jours d'activité, moyenne par journée, moyenne par semaine (semaines écoulées), plages et durée moyenne. Par personne : heures, journées, moyenne, part de l'équipe et bande des douze mois. Histogrammes du tableau de bord (`pointageChartHtml`, infobulle `bindBarChart`, « Voir les données ») : heures par mois (détail par personne dans l'infobulle et le tableau ; un mois du tableau s'ouvre dans la vue Mois), par jour de la semaine et par heure de la journée (chaque plage répartie heure par heure, pause au prorata, plage de nuit après minuit). Activités : les dix plus citées dans les notes (`pointageActivites` : notes découpées sur `,` `;` `+` `/` `&` « et », pluriels regroupés), en nombre de plages. Repères : mois et semaine les plus chargés, plus longue journée. Une plage compte pour son jour d'arrivée ; un départ oublié ne compte pas. Deux colonnes quand le conteneur `ptg` dépasse 820 px. Année sans heure : « Aucune heure saisie en AAAA. »
- **Fenêtre « Heures de travail »** (`showPointageJourModal`) : employé (mémorisé localement, `thecol_filter_pointage_employe`) et jour ; toutes les plages de ce jour (début, fin, pause, note), « + Ajouter une plage », ✕ pour retirer, durée de chaque plage et total en direct ; Entrée enregistre. Changer d'employé ou de jour recharge ses plages et garde celles ajoutées. L'enregistrement relit la table, ne supprime que les plages chargées dans la fenêtre et refuse une journée modifiée entre-temps sur un autre appareil.
- **Export Excel** (`exportPointagesMois`) : `pointages_AAAA-MM.xlsx`, feuilles « Synthèse » (journées, heures en h:mm et en décimal, depuis janvier, total) et « Détail » (date, jour, employé, début, fin, pause, durée, note ; `pointageDetailRows`). Vue Année (`exportPointagesAnnee`) : `pointages_AAAA.xlsx`, feuilles « Synthèse » (heures en h:mm et en décimal, journées, moyenne par journée, plages, part en %, total), « Par mois » (heures décimales par personne et total), « Activités » et « Détail ».
- **Import Excel** (v13.4, aussi depuis la palette « Importer des heures depuis Excel ») : fenêtre « Importer des heures » avec le fichier (feuille, lignes, période), chaque personne du fichier et l'employé choisi (« Ne pas importer », un employé, ou « Nouvel employé » si aucun ne correspond), son nombre de plages et ses heures à importer ; bilan (à importer, déjà enregistrées, chevauchements, à corriger, ignorées) et « Lignes à vérifier » (numéro de ligne Excel et motif) ; « Importer N plages ». Règles : voir § Pointages, Import Excel.

### 3.4 Commandes
- Liste des commandes avec filtres
- Créer nouvelle commande (sélectionner client, articles, date)
- Voir détails commande
- Statut modifiable
- **« Attribuer le stock » (v12.4, libellé v14.4 ; anciennement « ✓ Stock ») :** passe en « produite » les commandes en attente couvertes par le stock libre, par date de livraison. Les bouteilles des commandes déjà « produites » (pas encore livrées, donc toujours dans les lots) leur restent réservées et ne comptent pas comme libres.

### 3.5 Production (v13.2)
- **Page (v14.0)** : trois onglets, « Commandes » et « Manuel » (les deux modes du plan) et « Journal » (le journal des productions seul ; `thecol_filter_production_vue`). Le plan commence directement par les commandes à couvrir (ou la saisie manuelle), sans tuiles de chiffres ni bloc « À traiter » (choix de l'utilisateur).
- **Deux modes** (`thecol_filter_productionMode`) : « Commandes » (auto) et « Manuel » (formats par contenance croissante, total des litres par arôme actualisé pendant la saisie).
- **Plan commun** `buildProductionPlan()` : utilisé par la page, le tableau de bord (« Production à lancer ») et le jumeau 3D. En mode auto, les bouteilles à produire sont les manques de `planAttributionCommandes` (commandes « produites » d'abord, puis par date de livraison, lots vendables à la livraison, `dureeVieMinJours` du client) — la même règle que la page Stock.
- **Commandes à couvrir** : seules les commandes avec un manque sont listées, avec case à cocher. Une commande décochée sort du plan mais garde le stock qui lui est réservé.
- **Bouteilles en plus (v15.7, demande de l'utilisateur)** : bloc repliable du mode « Commandes » (`productionEnPlusHtml`, même grille que le mode manuel). Les quantités (`productionBouteillesEnPlus`, option `enPlus` du plan) s'ajoutent aux manques des commandes ; `besoin.enPlus` les distingue (« dont 12 en plus »). Une production couvre d'abord les commandes, le reste diminue la saisie. Réglage de la page, en mémoire : le tableau de bord et le jumeau ne le voient pas.
- **Brassins** : un par arôme, triés par échéance (première livraison non couverte). Volume brassé = litres en bouteilles arrondis au demi-litre supérieur, découpé par `getProductionRecipients()`. Les bouteilles de chaque format sont réparties entre récipients au prorata des litres (plus forts restes, total exact). Curseur par récipient (les autres compensent).
- **Planning de l'atelier** (`planifierAtelier`) : récipients placés sur `ATELIER_CUVES` cuves et les casseroles `ATELIER_CASSEROLES_L`, fournée après fournée (premier poste libre de la première fournée qui a de la place ; une casserole sans plaque libre prend une cuve libre).
- **Déplacement des récipients** : glisser-déposer ou sélectionner le poste de départ puis celui d’arrivée. Un poste d’arrivée occupé déclenche un échange si les deux volumes tiennent dans leur poste de destination. Depuis la v15.7 (demande de l'utilisateur), le poste affiché sur chaque récipient d'un brassin (« F1 · Cuve 2 ») est aussi une liste des cuves et casseroles (`choisirPosteRecipient`), et ce qui ne tient pas dans un poste plus petit passe dans les autres récipients du même brassin (`litresApresDeplacement`) ; un poste impossible est grisé. Déplacement et échange fonctionnent entre les fournées du plan courant.
- **Contrôle des matières** (`controlerMatieresProduction`) : la déduction réelle (`deduireInventaireProduction` : recette × litres × `PRODUCTION_LOSS`, bouteilles vides, bouchons + `BOUCHON_MARGIN`) simulée sur une copie de l'inventaire, brassin après brassin. Chaque brassin affiche « Matières disponibles » ou « Manque : … » ; le tableau « Matières nécessaires » a été retiré de la page (v15.7, choix de l'utilisateur), le détail reste dans la fenêtre de validation.
- **Validation** (`showProductionModal` → `finaliserProductionFormats`) : un récipient (« Produite ») ou tout le brassin (« Produire tout »). La fenêtre affiche postes, n° de lot et DLV/DLC prévus, bouteilles modifiables, ingrédients à peser, déduction d'inventaire en direct et les commandes en attente que la production rend entièrement couvertes (`commandesPretesApresProduction`, attribution rejouée avec les lots simulés) : celles cochées passent « produite ». En mode manuel, les quantités produites sortent de la saisie.
- **Confirmer (v14.0)** (`confirmerProductionHygiene`, bouton du Planning de l'atelier, seul élément d'hygiène de la page Production) : fige les récipients occupés du plan (toutes fournées) dans une production `hygiene`, à contrôler dans la page Hygiène. « Reconfirmer » remplace les cuves de la production du jour par le plan actuel en gardant celles déjà contrôlées (même poste, fournée et arôme : même identifiant) ; une production d'un autre jour encore ouverte est terminée d'abord.
- **Journal des productions** (`getProductionsJournal`) : entrées `PROD-` groupées par `productionId` (12 dernières). Sur téléphone (≤ 768 px, v15.2), « ⋯ » et « Tracer » apparaissent en glissant la ligne vers la gauche (`.glisse`), comme les actions des lignes de Stock, Inventaire, Livraisons, Pointage, Hygiène (historique), Comptabilité et Paramètres ; sur ordinateur, elles restent dans la ligne. « Annuler la production » (menu ⋯, `annulerProduction`) tant que toutes les bouteilles sont encore dans leurs lots et qu'aucune commande liée n'est livrée : lots diminués (supprimés à 0), ingrédients rendus à leurs lots fournisseur, contenants rendus, commandes liées remises « en attente », entrées `PROD-` retirées. Les productions antérieures à v13.2 (sans `contenants`) et les lots saisis à la main ne s'annulent pas. Sur téléphone, les lignes du journal, du Stock, de l'Inventaire et des Livraisons sont des cartes à deux lignes (`carteTelHtml`) dont l'appui ouvre la fenêtre de détail (`showFiche`).

### 3.6 Paramètres
- **Employés:** CRUD, activer/désactiver
- **Arômes et recettes** (v15.6, choix de l’utilisateur : « c'est la même chose ») **:** une seule carte et une seule fenêtre (`showAromeModal`, `saveArome`) : nom, couleur, activer/désactiver, case « Terroir Fribourg » et ingrédients pour 1 litre. Les données restent dans les tables `aromes` et `recettes`, écrites ensemble (`DB.setMany`) ; la recette porte le nom de l’arôme et n’est réécrite que si elle a changé (`appliquerRecetteArome`). Retirer tous les ingrédients supprime la recette ; supprimer un arôme supprime sa recette, sauf s’il est utilisé dans une commande (refusé). Un arôme sans recette porte « Sans recette » et sa fenêtre propose Eau, Sucre, Thé noir et Acide citrique, enregistrés seulement si une quantité est saisie. Une recette dont l’arôme n’existe plus, ou en double, reste listée et peut seulement être supprimée. La case remplace l’acide citrique standard par l’article d’inventaire « Acide citrique terroir » dans la recette utilisée, la simulation et la déduction de production.
- **Formats:** plus dans les paramètres depuis v15.0 (choix de l'utilisateur : formats définitifs) ; la table `formats` reste synchronisée, sauvegardée et utilisée partout. Ajouter ou modifier un format demande une modification du code ou une restauration JSON.
- **Noms des ingrédients:** « Noms de l’inventaire » (v15.6, menu « ⋯ » de la carte « Arômes et recettes », `showRecettesNomsModal`) liste chaque ingrédient cité par les recettes avec l’article d’inventaire proposé (même nom, nom équivalent, sinon nom ressemblant, préféré à un ancien article sans stock) ; « Enregistrer » renomme l’ingrédient dans toutes les recettes, sans toucher aux quantités, et ajoute à l’inventaire seulement les articles choisis ainsi. L’acide des arômes « Terroir Fribourg » n’y figure pas.
- **Recettes en Excel (v15.6, `app-recettes-excel.js`):** même menu, « Importer un Excel » et « Exporter en Excel », même classeur dans les deux sens. « Recettes » : une ligne par ingrédient (Arôme, Ingrédient, Quantité pour 1 litre, Unité), seule feuille relue (toute feuille avec ces quatre titres est acceptée). « Calculateur » : un bloc par arôme, « Pour produire : X litres » et « Il faut : », formules qui lisent « Recettes ». L’aperçu compare chaque arôme (nom exact, sinon tous les mots du nom ou synonyme : « Noël » → « Orange sanguine et cannelle »), propose les noms de l’inventaire, signale les ingrédients absents et bloque une recette dont une quantité ou une unité est illisible. Une recette importée remplace celle de l’arôme ; un arôme inconnu est créé, actif. Les arômes absents du fichier ne sont supprimés que si leur case est cochée, jamais s’ils sont dans une commande ou en stock. Confirmation avec sauvegarde dès qu’une recette existante change.
- **Clients:** CRUD, activer/désactiver ; « Effacer les clients sans commande » supprime en masse les clients non référencés (les clients liés à une commande sont conservés, comme pour une suppression unitaire)
- **Sauvegarde & Restauration:** export JSON de toutes les tables ; « Restaurer depuis JSON » affiche un bilan (ajouts, modifications, suppressions par table) à confirmer et enregistre une sauvegarde de l'état actuel avant d'écrire (v12.4)
- **Zone dangereuse (v15.6, `app-reinitialisation.js`, demande de l’utilisateur) :** « Remettre à zéro… » ouvre une fenêtre à cases : Inventaire, Stock et historique, Commandes et BL, Hygiène, Pointage, Comptabilité, Clients, Arômes et recettes, Employés, Tâches, numéros de lot, numéros de commande et de BL. Le mot de passe est vérifié par Firebase (`verifierMotDePasse`) dans une session à part, en mémoire (v15.8) : réauthentifier la session de l’app relançait les écouteurs et faisait refuser l’effacement. L’app doit être « En direct » sans opération en attente ; après la vérification et la sauvegarde, elle attend ce retour 15 s au plus, puis ne refuse que si une partie à effacer a changé (nommée dans le message) ; une sauvegarde est cochée par défaut et un échec annule tout. Parties liées refusées seules : BL facturés sans Comptabilité, clients ou arômes utilisés par des commandes, arômes ayant du stock, employés ayant des heures. Comptabilité seule : les factures sont retirées des BL et les pièces des articles. Les compteurs `numbering-*` reprennent au plus grand numéro encore utilisé par une fiche conservée (0 s’il n’y en a plus) ; les verrous `blocage-lot-*` des numéros libérés sont supprimés. Chaque appareil suit `numbering-lots` en direct pour oublier son ancien plancher. Les formats et les modèles Excel ne sont pas touchés.
- **Copie hebdomadaire et rappel (v15.5, `app-sauvegardes.js`) :** `showDirectoryPicker` (Chrome et Edge sur ordinateur) choisit un dossier, gardé avec la date de sa dernière copie dans IndexedDB `thecol-sauvegardes`. `verifierSauvegarde` (après l'ouverture, puis toutes les heures) y écrit `sauvegarde_<date>_<heure>.json` quand la dernière copie a `CONSTANTS.SAUVEGARDE_JOURS` (7) jours, seulement si les 15 tables sont suivies en direct et sans anomalie. Sans accès accordé, aucune question n'est posée : le rappel s'affiche et le clic redemande l'accès. La date de la dernière sauvegarde, copie ou téléchargement, est partagée par `syncMeta/mouvement-sauvegarde` (lue seulement quand la date locale a plus de 7 jours). Le rappel (`sauvegardeRappel`) est en tête de « À régler » et des alertes du jumeau, jamais sur téléphone ni dans l'app native. Les anciennes copies ne sont jamais supprimées.
- **Sauvegarde avant une action (v15.5) :** `confirmDialog(..., { sauvegarde: true })` ajoute une case cochée « Enregistrer une sauvegarde avant » (suppression d'un exercice, imports qui remplacent, effacement des clients) ; l'action est abandonnée si la sauvegarde échoue.

### 3.7 Comptabilité (v13.6)
`renderComptabilite()` (`#comptabilite`, raccourci G F) ; sur ordinateur, la barre des vues et des actions (« + Écriture ») reste collée sous la barre du haut en descendant (v14.7, `--entete-h` mesuré par `suivreHauteurEntete`) ; chaque vue (et chaque compte du grand livre) retient sur l'appareil la ligne en haut de l'écran, son décalage et le journal affiché en entier (`compta_position`, `comptaMemoriserPosition`), rétablis au retour sur la page, au changement de vue et après chaque rafraîchissement ; un bouton rond flottant en bas à droite va tout en bas (journal affiché en entier) puis, une fois en bas, revient tout en haut ; vues choisies par `compta_vue` : **Journal** (le plus récent en haut, recherche n° / montant / libellé / compte, filtres compte et mois, 150 lignes puis « Afficher les … écritures »), **Grand livre** (un compte : solde d'ouverture, mouvements, solde progressif), **Bilan** (présentation de la feuille Bilan Final, en T : actifs à gauche, passifs à droite, un montant par compte, comptes à zéro masqués, perte ou bénéfice du côté qui équilibre, totaux égaux ; boutons Ouverture / Clôture, `compta_bilan_mode` — choix de l'utilisateur ; « Modifier » saisit le bilan d'ouverture dans ce même tableau, comme la feuille Bilan d'ouverture : une case par compte, totaux et écart en direct, Entrée passe au compte suivant, confirmation si actifs ≠ passifs, brouillon gardé si la vue se redessine, `comptaOuvertureEditionHtml`), **Résultat** (même présentation : charges / produits, `comptaDeuxCotesHtml`), **Statistiques** (`comptaStatsModele`, tout calculé depuis le journal : chiffres clés — ventes des comptes de produits nommés « vente », charges, résultat en % des ventes, trésorerie caisse + banque, factures ouvertes, délai moyen de paiement des factures réglées —, histogramme mensuel Ventes / Charges / Résultat / Trésorerie fin de mois avec barres sous zéro pour les mois en perte (`comptaChartHtml`, infobulle `bindBarChart`, « Voir les données »), classements charges par compte (les deux côtés d'un virement entre charges comptent), ventes par mode de paiement (contrepartie du compte de ventes) et factures par client ; comparaison des ventes avec l'exercice précédent quand il est dans l'app), **Créances** et **Dettes** (pièces ouvertes de l'exercice et des précédents — n° « 2026-651 » hors de l'exercice —, Encaisser / Payer qui crée l'écriture de paiement « X paye la facture N du jj.mm », écart signalé avec le solde du compte et détaillé par `comptaDetailEcart` (v14.7) : paiements du journal sur ce compte rattachés à aucune pièce, chacun avec « Rattacher » qui ouvre l'écriture sur « Facture réglée » / « Dette réglée » ; solde d'ouverture du compte différent des pièces antérieures encore ouvertes, moins les paiements de pièces d'exercices absents de l'app (« facture 2025-557 ») ; pièces marquées réglées sans paiement au journal ; reste), **Plan comptable** (68 emplacements ; changer un numéro propose de le reporter sur les écritures). Calculs : `comptaCalcul` reproduit les formules du classeur (actifs et charges débit − crédit, passifs et produits crédit − débit, résultat = produits − charges).

- **Saisie** (`showComptaEcritureModal`) : champs dans l'ordre du journal — date, débit → crédit (encadré commun avec une flèche, verticale sur téléphone), libellé (suggestions des libellés déjà saisis), montant en CHF (champ texte aligné à droite, virgule ou point, espaces et apostrophes acceptés, remis au format suisse en quittant le champ, `comptaLireMontant`) ; le montant en euros n'apparaît qu'avec « + EUR » ou si l'écriture en a un. Débit du compte de créances : client et échéance ; crédit du compte de dettes : objet et « en faveur de » (« noah a payé … » est découpé tout seul) ; crédit du compte de créances ou débit du compte de dettes : « Facture réglée » / « Dette réglée » pré-remplit montant et libellé. « Enregistrer et nouvelle » garde la date. Relecture des écritures juste avant d'écrire.
- **Import** (`lireComptaExcel` → `analyserComptaClasseur` → `planComptaImport`) : feuilles reconnues par leur nom (Donnée de base, Plan de Compte, Bilan d'ouverture, Journal, Créance-client, Dette fournisseur), positions fixes du modèle. Ajout et mise à jour seulement, jamais de suppression : les écritures déjà présentes (même ligne, même contenu) sont ignorées, celles modifiées dans le fichier ne sont remplacées que sur demande, comme le plan et le bilan d'ouverture d'un exercice existant. Une pièce listée dans le fichier reste ouverte ; une pièce du fichier absente de la liste est réglée (paiement retrouvé par « facture N » / « N du jj.mm » dans les libellés) ; si les paiements ne la couvrent pas exactement (paiement groupé, n° cité deux fois, petit reste), elle est réglée quand même, comme dans Excel, sans lien de paiement, et son n° est listé dans « Règlements à vérifier ». Un paiement qui cite une pièce d'un exercice précédent avec l'année (« facture 2025-557 », « 2025.505 ») la règle si elle est dans l'app et que le montant correspond exactement (`comptaReferencesAnterieures`). La lecture du journal s'arrête à la ligne « Total » (elle peut être avant la ligne 1620 si des lignes ont été supprimées dans Excel) ; une ligne « Total » importée par une version précédente est retirée. Lignes à vérifier : dates hors exercice, comptes inconnus, montants manquants. Réimporter le classeur exporté ne change rien.
- **Export** (`exporterComptaExcel`) : une cellule à écrire absente du modèle (le classeur d'origine n'a pas C25 ni B52 dans Créance-client) est ajoutée à sa place avec le style de la cellule du dessus (`comptaXmlAjouterCellule`). Le modèle « Comptabilité » (voir « Modèles Excel ») est le classeur d'origine vidé de ses données (formules, styles et feuilles conservés, calcChain et métadonnées SharePoint retirés, `fullCalcOnLoad`). Le Journal n'y garde que la ligne 12 : l'export recopie ses formules (noms de comptes et grand livre en T) sur les lignes 12 à 1619, en formules simples — Excel refuse les formules partagées qui citent une autre feuille. Les valeurs calculées (noms, bilans, résultat, totaux, créances, dettes) sont écrites en cache pour un affichage correct en mode protégé. Créance-client et Dette fournisseur listent les pièces ouvertes à la fin de l'exercice. Fichier « Comptabilité SàRL <année>.xlsx », ouvert sur les dernières écritures.
- **Nouvel exercice** (`creerComptaExercice`) : plan repris, bilan d'ouverture = bilan final, résultat ajouté au compte « Report » (2200).
- **Reprise de l'ouverture (v15.5)** : l'ouverture est une copie ; `comptaEcartsOuverture` la compare, par numéro de compte, au bilan final actuel de l'exercice précédent (résultat reporté). La vue Bilan affiche les écarts et « Reprendre le bilan de <année> » (`reprendreComptaOuverture`), qui remplace toute l'ouverture et ajoute au plan les comptes apparus entre-temps. Pas d'avertissement quand l'exercice précédent est clôturé ; la confirmation de clôture signale alors l'écart.
- **Exercice manquant (v15.5)** : dans les fenêtres de facture, d'écriture et de règlement, une date de l'année qui suit le dernier exercice affiche « Créer l'exercice <année> » (`majComptaExerciceManquant`), sans fermer la fenêtre.
- **Supprimer l'exercice** (v15.1, `supprimerComptaExercice`, menu « ⋯ », demande de l'utilisateur) : supprime l'exercice affiché et toutes ses écritures après confirmation ; retire `facture` des BL facturés par ces écritures et `ecritureId` des articles d'inventaire qui y sont liés. Refusée quand un paiement relie une de ses écritures à une écriture d'un autre exercice (`comptaLiensSuppressionExercice`). Les écritures, BL et articles partent comme opérations simples de la file, l'exercice en dernier : à la suppression de l'exercice, le serveur réécrit l'index `syncMeta/journal-<année>` avec les seules écritures restées sur le serveur (`v11IndexJournalServeur`), pour qu'un exercice recréé numérote de nouveau depuis la ligne 12.
- **Clôture** (v15.1, demande de l'utilisateur, `basculerClotureComptaExercice`, menu « ⋯ ») : `compta_exercices[].cloture` = date de clôture. Pour un exercice suivant, un exercice clôturé est traité comme absent de l'app : `comptaPieces` ignore ses pièces (Créances, Dettes, report, pièces marquées réglées), les paiements qui citent une de ses pièces (« facture 2025-557 ») ou qui règlent une de ses pièces (`reglements`) soldent le solde d'ouverture (`comptaDetailEcart`). « Rouvrir » retire le champ.
- **Écarts ignorés** (v15.1, demande de l'utilisateur) : « Ignorer » met `ecartIgnore: true` sur l'écriture (paiement sans pièce, ou toutes les pièces marquées réglées sans paiement) ; `comptaDetailEcart` les sort de la liste et de « Autre », les compte dans « N écarts ignorés » (« Rétablir » retire le champ) ; l'avertissement n'apparaît plus s'il ne reste que des écarts ignorés.
- **Recréation après suppression** (v15.1) : une modification qui remplace une suppression encore en file (`v11MergeOp`) porte `recreation: true` ; si le serveur a déjà supprimé la fiche, elle est créée au lieu d'être refusée (`remote-deleted`), et une écriture du journal recréée réserve sa ligne dans l'index. Paramètres regroupe les modifications simples refusées (`remote-deleted`, `base-unknown`, `id-collision`) par table : « Recréer sur le serveur » (remote-deleted : repart en création, `base: null`) ou « Abandonner » (copie JSON puis retrait de la file).

### 3.8 Hygiène (v14.0)
`renderHygiene()` (`#hygiene`), trois onglets (`hygiene_vue`) :
- **Productions** : les contrôles d'une production non terminée, s'il y en a une — une carte par récipient avec, dans l'ordre du procédé, le contenu de la cuve, la tête de bouteille, le pH et le nettoyage (possible dès que le contenu est conforme) ; puis lave-vaisselle (avant, milieu, fin), sol et pièce ; mesures saisies au nom de la personne choisie (« Par », employés actifs, présents d'après le pointage ; `thecol_filter_hygiene_par`) ; en-tête sans compteur de contrôles ; « Terminer » ferme la production (confirmation s'il manque des contrôles) — sinon, la température de la pièce de la semaine ; seules la date et la personne sont affichées pour une mesure, pas l'heure.
- **Historique** : le tableau des productions contrôlées (date et personnes, cuves et arômes, conformité par contrôle : « n/n », « corrigé » ou « hors limite », nettoyages) avec « Détails » (toutes les valeurs, cuve par cuve, et le lot produit ce jour-là pour l'arôme, d'après le journal `PROD-`) et le menu ⋯ (Terminer / Rouvrir ; retirer la confirmation tant qu'aucune mesure n'est enregistrée).
- **Fiches de contrôle** : les 7 fiches avec les titres des modèles Word (températures du contenu des cuves, des têtes de bouteilles, pH, lave-vaisselle, nettoyages cuves, nettoyages sol, pièce), leurs colonnes plus cuve, arôme et personne, pour un mois ou une année (`hygiene_periode`). « Exporter » écrit un classeur Excel, une feuille par fiche, avec la date et la conformité de chaque mesure.

## 4. Design

### Style « registre » (v14.4)
Fond gris clair, blocs blancs à filet fin (coins 6 px, sans ombre), filets entre les lignes, pas de dégradé, statuts en texte coloré, onglets et filtres soulignés. Les jetons sont dans `:root` de `styles.css`, les règles des composants dans la section « Style registre » en fin de fichier.

### Couleurs
- **Primaire (actions):** #3F5A2A (olive foncé)
- **Fond de page:** #F4F3EF ; blocs #FFFFFF ; fonds secondaires #F6F5F1 / #EFEDE7
- **Texte:** #1D1D1B ; secondaire #5E5C57
- **Filets:** #DEDBD3 / #E9E7E1
- **Danger:** #B3261E · **Attention:** #A86A00 · **Info:** #2F5F8A

### Typographie
- **Police:** police système (`system-ui`, San Francisco, Roboto, Segoe UI), chiffres tabulaires ; aucune police web
- **Titres:** 600-700 weight
- **Corps:** 400 weight

### Layout
- Sidebar navigation (250px)
- Header avec titre et actions
- Contenu principal avec cards
- Tables responsives

### Composants
- En-tête de page (v12.8) : le titre est celui de la barre du haut ; la page n'affiche qu'une barre d'outils (`pageToolbar`) — onglets ou sélecteur de mode à gauche, actions à droite, l'action principale en dernier
- Actions secondaires d'une ligne dans un menu « ⋯ » (`rowMenuHtml`) ; les suppressions y sont rangées. Le rouge est réservé aux boîtes de confirmation
- Textes ≥ 11 px, pas de libellés en majuscules (sauf logo, badge « LIVE » et jumeau 3D) ; cibles tactiles ≥ 40 px sur téléphone et écrans tactiles
- Pas de texte d'aide (v13.3) : ni paragraphe explicatif, ni note sous un champ, ni légende qui décrit le fonctionnement. Restent les données, les états vides, les alertes et les confirmations
- Boutons: olive foncé plein pour l'action principale, contour gris pour les autres, border-radius 4px
- Inputs: border gris, focus vert
- Sections: filet en haut, sans ombre ni coins arrondis ; statuts en texte coloré, sans pastille
- Tables: stripe alterné, hover highlight
- Modals: overlay semi-transparent

## 5. Fonctionnalités clés

### Production Planner
Voir §3.5 (v13.2). Répartition d'un brassin en récipients (`getProductionRecipients`) :
- Jusqu'à 25L: cuve 25L partielle ou pleine
- Reste jusqu'à 4L: casserole 4L
- Reste jusqu'à 9L: casserole 9L
- Reste supérieur à 9L: cuves 25L équilibrées

7. **Déduction des bouchons :** Lors de la confirmation de production, les bouchons sont déduits de l'inventaire par taille :
   - **"Bouchon petit"** pour les formats dont la contenance est < 50 cl
   - **"Bouchon grand"** pour les formats ≥ 50 cl
   - Une marge de 5 % est ajoutée au nombre de bouchons déduits
   - Comme les ingrédients, bouteilles vides et bouchons s’arrêtent à 0 (v15.4, choix de l’utilisateur) : la part manquante est tracée `horsStock: true`
   - Ces articles sont créés ou migrés automatiquement depuis l'ancien nom "Capsules" par `ensureContainerConsommables`

8. **Étiquettes (v15.4, choix de l’utilisateur, remplace « pas d’étiquettes » de la v14.6).** La production ne retire aucune étiquette : elles se collent juste avant la livraison, voir « Étiquettes ». L’annulation d’une production rend uniquement les quantités enregistrées dans `contenants`, y compris les étiquettes déduites par d’anciennes productions.

### Pointage
1. Après le travail : toucher sa case du jour (ou « + Saisir des heures »)
2. Saisir une ou plusieurs plages (début, fin, pause facultative, note facultative)
3. En direct, au choix : « Arrivée » puis « Départ » (tableau de bord, page Pointage, jumeau, palette)
4. Calcul automatique : fin − début − pause, par plage (fin le lendemain si elle précède le début)

### Stock
1. Nouveau lot: arôme, format, quantité, dates
2. Mise à jour statut automatique (invendable si DLV passée, expiré si DLC passée)
3. Historique de production
4. Recherche par n° de lot (« 42 » ou « 000042 »), arôme ou format, sans tenir compte des accents ; la saisie est conservée telle quelle et la liste n'est re-rendue qu'après une pause, jamais pendant une composition (clavier prédictif) — même comportement dans l'Historique (`data-live-search`). Les lots épuisés sont retrouvés via les commandes, les BL et l'historique
5. Lots bloqués rangés dans « Hors vente » (v12.7)

### Traçabilité des bouteilles (v11.12)

**Parcours lot → client.** Production (`PROD-`) → stock (`lots`) → livraison (`commande.lotsUtilises`, avec `dateLivraisonEffective` et instantané `clientLivraison`) → BL (`livraison.lotsTraces`). Les sorties hors commande sont journalisées : vente directe (`VENTE-`), autres sorties motivées (`SORTIE-`), corrections (`AJUST-`), livraisons annulées (`RESTAURE-`).

**Parcours client/BL → lots.** Détail d'une commande livrée (« Lots utilisés ») et détail d'un BL (« Traçabilité interne ») : chaque n° de lot ouvre sa traçabilité. La recherche des Livraisons et la recherche globale trouvent un BL par n° de lot.

**Modale Tracer** (`data-click="show-lot-trace"`, `data-id` = id du lot — contrat inchangé) : `getLotTraceData(lotId)` assemble arôme, format, dates (DLV/DLC retrouvées même pour un lot épuisé), statut de blocage, livraisons clients (date effective, ou date prévue signalée « (prévue) »), ventes/sorties/ajustements avec client et note, livraisons annulées. Bilan : produit + ajustements − livré − ventes − sorties − stock = « Écart non expliqué » (affiché seulement s'il est non nul ; les retours n'entrent pas dans le bilan car la livraison annulée a déjà été retirée et le stock re-crédité).

**Fiche Rappel de lot** (`data-click="show-lot-rappel"`, `data-num` = numLot), ouverte depuis la modale Tracer : regroupe tous les enregistrements portant le même `numLot` (tous formats, y compris épuisés) via `getLotRappelData(numLot)` :
- synthèse (produit, livré, ventes et sorties, stock, nombre de destinataires connus) ;
- tableau par format avec accès au détail ;
- clients livrés avec adresse et coordonnées (client actuel, sinon instantané de livraison), commande, BL, format, quantité ;
- ventes directes, sorties et ajustements (motif, client, note) ;
- livraisons annulées ;
- avertissement si le numéro est partagé par plusieurs arômes ou dates ;
- **Exporter Excel** (`exportLotRappelExcel`) : classeur `rappel_lot_<n°>_<date>.xlsx` (feuilles Synthèse, Par format, Clients livrés, Sorties, Annulations).

`readLotTraceTables()` charge une fois les tables `lots`, `history`, `commandes`, `clients` et
`livraisons` lors du rappel. `getLotTraceData` réutilise ces données pour établir la trace de
chaque lot.

**Blocage d'un lot.** « Bloquer le stock restant » (motif obligatoire) pose `bloque`, `motifBlocage` et `dateBlocage` sur tous les enregistrements en stock du numéro. Un lot bloqué est exclu par `isLotSellable` (stock vendable, planificateur, modale de livraison, vente directe) et refusé par `deliverCommandeTransaction` (vérification sur la donnée distante). Seules les sorties hors vente (casse, destruction…) restent possibles. « Débloquer le stock » retire ces champs après confirmation.

**Sortie de stock** (bouton « Sortie » sur une carte de lot, actions `sell-lot` / `vendre-lot`) : motif (vente directe, dégustation/échantillon, casse/perte, destruction/péremption), quantité, client facultatif, note. La vente n'est proposée que si le lot est vendable.

**Suppression d'un lot** : la modale demande ce que deviennent les bouteilles restantes — destruction/péremption ou casse/perte (`SORTIE-`), ou lot créé par erreur (`AJUST-` négatif) — avant de supprimer l'enregistrement.

**Modification d'un lot** : un changement de quantité crée un `AJUST-` signé (note facultative) ; un changement d'arôme, de format ou de dates est répercuté sur les entrées d'historique du lot. Le `numLot` ne change pas et les livraisons déjà effectuées gardent leurs informations d'origine.

### Attribution des bouteilles aux commandes (v13.0)

**Règle unique** (`planAttributionCommandes`) : commandes ouvertes, « produite » d'abord puis « en attente », par date de livraison ; chaque ligne prend les lots vendables à sa date de livraison dont la limite de vente laisse au moins `dureeVieMinJours` jours civils au client, y compris aux changements d’heure (`createStockPool(…).takeLots(key, qty, date, minJours)`), DLV la plus proche d'abord. Rien n'est réservé en base : c'est une prévision. Elle alimente la page Stock (réservé, à produire, « Prévu pour » sur chaque lot), la fenêtre de livraison et le contrôle avant « Marquer produite » ; « Attribuer le stock », le planificateur et le jumeau appliquent la même durée de vie minimale et les mêmes noms normalisés.

**Fenêtre « Livrer »** (`showLivraisonBouteillesModal`, `confirmerLivraison`) : lots pré-remplis, DLV la plus proche d'abord, parmi les lots vendables aujourd'hui, assez longs pour le client et non prévus pour d'autres commandes ; les lots trop courts sont affichés sans saisie, ceux prévus pour une autre commande sont signalés. Une ligne ne peut pas dépasser la commande, sauf via ⋯ « Ajouter des bouteilles en plus » (avec « offertes ») ; ⋯ en pied de fenêtre « Ajouter un article hors commande ». Moins que commandé : livraison partielle, le reste devient un reliquat.

**Transaction de livraison** (`deliverCommandeTransaction`). La confirmation relit la commande, le client, les arômes, les formats, le stock et les blocages dans la transaction. Elle contrôle les quantités, les suppléments et les dates. Le minimum du client se compte en jours civils à partir de la livraison effective, jusqu’à la DLV ou, à défaut, la DLC. Une limite égale au minimum convient. Une modification de la commande, du destinataire, du tarif applicable, du minimum, des références, du numéro ou des dates du lot depuis l’ouverture de la fenêtre impose de rouvrir la livraison.

La transaction écrit ensemble les lignes livrées, les suppléments, le tarif et les coordonnées en vigueur, les lots restants et le reliquat éventuel. Elle renvoie `{ lotsUtilises, reliquat }`. Le cache reprend les fiches de lots complètes en préservant les modifications locales en attente et les mises à jour plus récentes.

**« Marquer produite »** : si le plan (commande traitée comme produite) laisse un manque, une confirmation détaille les bouteilles manquantes.

### Traçabilité amont : lots d'ingrédients (v12.9)

**Articles suivis.** Les ingrédients de l'inventaire (`isLotSuiviArticle` : articles de type ingrédient, sauf l'eau ; voir « Types d'articles et comptage ») portent `lots: [{ id, numLot, quantite, quantiteRecue, dateReception, fournisseur?, dateLimite?, dateRetrait? }]`. `quantite` de l'article reste le total ; la part non couverte par les lots est le stock « sans n° de lot » (`invSansLot`), antérieur au suivi.

**Réception** (`showReceptionModal` / `saveReception`) : quantité, n° de lot du fournisseur (obligatoire pour un ingrédient), fournisseur et date limite facultatifs. Un même numéro chez deux fournisseurs donne deux lots distincts, identifiés par leur propre `id`. Un complément compatible conserve l’identifiant initial. Une date discordante ou un ancien retrait impose de vérifier les dates et de confirmer un nouveau lot. En cas de choix ambigu, la réception nécessite une date. Les réceptions simultanées sur des origines distinctes s’additionnent. Un conflit sur la même origine reste à examiner.

**Consommation** (`consommerLotsIngredient`) : d'abord le stock sans n° de lot, puis les lots par date limite croissante (repli : date de réception). Appelée par `deduireInventaireProduction` (production confirmée), qui renvoie `ingredients: [{ itemId, article, unite, lotFournisseurId?, numLot, fournisseur, dateLimite?, quantite }]`, et par le ± du jumeau (`updateInventaireQty`). Chaque entrée `PROD-` d'une production porte `productionId` et ces `ingredients` (quantités pour toute la production, tous formats).

**Disponibilité des ingrédients.** Une date limite fournisseur dépassée ou invalide écarte le lot du stock disponible pour la production et du calcul des achats. Le stock physique reste visible. Le jour indiqué reste inclus et une date non renseignée reste admise. La simulation et la confirmation utilisent les mêmes lots. Un manque, même en présence d’un lot écarté, ne bloque pas la production : il s’affiche comme avertissement à confirmer et l’excédent est tracé hors stock. Le formulaire signale le fournisseur, le numéro et la date à vérifier. Cette règle provisoire ne distingue pas les types de dates fournisseur.

**Changement d’unité.** Les lots en stock verrouillent l’unité de l’article. Pour les autres articles, la conversion du stock, du seuil et des quantités des lots épuisés se fait ensemble. Le seuil reste saisi dans l’unité affichée sur son libellé jusqu’à la sauvegarde. Les prix conservent leur unité d’achat. Un changement incompatible ou non représentable à quatre décimales est refusé pour les quantités existantes. L’annulation d’une ancienne production convertit les quantités du journal dans l’unité actuelle avant de les restituer.

La quantité déduite de chaque article est la somme des allocations enregistrées, arrondies à quatre décimales dans son unité. L’annulation restitue ces mêmes quantités.

**Origine des matières.** Chaque allocation numérotée conserve les identifiants de l’article et du lot fournisseur, même si le nom de l’article change. Les rappels et les annulations utilisent ces identifiants. Pour les anciennes lignes, la recherche se fait par nom si l’identifiant article manque, puis par numéro et fournisseur si l’identifiant du lot manque. Les origines ambiguës apparaissent à part et empêchent une restitution automatique. Les réceptions déjà fusionnées dans l’historique restent intactes.

**Lecture.** Tracer et Rappel du lot affichent « Ingrédients utilisés » (dédoublonnés par `productionId`) ; l'export Excel ajoute la feuille Ingrédients. Côté inventaire, la fenêtre d'un ingrédient liste les lots en stock dans l'ordre d'utilisation, le stock sans n° de lot, les lots épuisés ou retirés, et pour chacun les lots de bouteilles produits avec (`getUsagesLotIngredient`) ; « Rappel fournisseur » ouvre la liste de ces lots de bouteilles avec l'accès à leur rappel. Chaque lot se corrige (recomptage) ou se retire (périmé, perdu : `dateRetrait`).

**Limites.** Les lots de bouteilles créés avec « + Lot » ne déduisent pas l'inventaire et n'ont donc pas d'ingrédients rattachés ; les productions antérieures à v12.9 non plus.

### Types d'articles et comptage (v14.7)

**Types.** Chaque article porte un type choisi sur sa fiche (`invTypeArticle`, `INV_TYPES`) : Ingrédient, Emballage (bouteilles, bouchons, cartons), Nettoyage et hygiène, Fourniture ou Équipement. Les consommables gardent `categorie: 'consommable'` et enregistrent `type` ; l'équipement garde `categorie: 'equipement'` sans `type`. Un article sans `type` (données antérieures) est classé comme avant : emballage si son nom commence par bouteille, bouchon, étiquette, capsule, carton, caisse ou couvercle, sinon ingrédient. Le nom prend une majuscule initiale (`invMajuscule`) à l'enregistrement, à l'import et à l'affichage. Seuls les ingrédients sont suivis par lot et proposés dans les recettes. Un ingrédient qui a des lots en stock ne peut pas changer de type. Le champ « Bouteille vide » est retiré de la fiche (choix de l'utilisateur) : l'atelier 3D déduit la taille du nom, et l'enregistrement d'une fiche efface un ancien `bouteilleCl`.

**Site d'achat.** Champ facultatif « Site d’achat » de la fiche (`urlAchat`) : seules les adresses http(s) sont acceptées, « https:// » est ajouté si on tape l'adresse sans (`invUrlAchat`). La ligne de l'article affiche le nom du site, qui ouvre la page dans un nouvel onglet (`rel="noopener noreferrer"`) ; la recherche de l'inventaire trouve aussi le nom du site. Pas dans l'export comptable (colonnes fixes).

**Unités.** En plus de g, kg, mL, L, pcs, m, caisse(s) et bâton : rouleau, paquet, boîte, sachet, carton, bidon, flacon, bouteille, feuille, paire et ensemble (`UNITES_COMPTAGE`). Chacune forme sa propre famille : aucune conversion entre elles.

**Page.** Des onglets soulignés (`inventaire_type`) filtrent par type (Tout, puis chaque type présent, avec le nombre d'articles) ; « + Article » propose le type de l'onglet. Dans « Tout », l'équipement reste replié.

**Comptage.** « Compter le stock » ouvre une page de saisie de toutes les quantités, par type, avec la recherche et les onglets. Un ingrédient suivi se compte lot par lot (plus le stock sans n° de lot s'il y en a) ; les autres articles sur une ligne. « + Article » crée un article trouvé pendant le comptage, compté avec la quantité saisie ; « = stock » reprend la quantité enregistrée ; chaque ligne affiche l'écart. Le brouillon (`inventaire_comptage`, propre à l'appareil) survit aux changements de page et aux rechargements. « Enregistrer » applique les quantités saisies en une seule écriture (`DB.setMany`, trace « comptage d'inventaire ») après relecture de l'inventaire : un lot compté prend la quantité saisie, le total d'un ingrédient devient la somme de ses lots et du stock sans n° de lot, un article non saisi garde son stock. « Abandonner » efface le brouillon sans toucher au stock.

**Étiquettes (v15.4, `app-etiquettes.js`, demande de l'utilisateur).** Un article nommé « Etiquette … » en pièces est relié par son nom (`etiquetteLien`) : taille (« 25cl », « 1L ») et mots de l'arôme, sans accents ni pluriel, s'ils ne désignent qu'un arôme (« poire » → « Poire à botzi ») ; « bouchon » = une par bouteille, tous arômes et formats ; « Noël » = l'arôme « Orange sanguine et cannelle » (`ETIQUETTE_SYNONYMES`, v15.6, choix de l'utilisateur). La liste « Étiquette de » de la fiche corrige ce lien (`etiquette` : `bouchon`, `aucune` ou `aromeId|formatId`).
- *Retrait* : dans la transaction de livraison (`lireEtiquettesLivraison`) et à la vente directe (motif « vente » seulement), une étiquette d'arôme et une de bouchon par bouteille, offertes et en plus comprises. Arrêt à 0 ; rien ne bloque : une fiche en conflit, en attente d'envoi ou absente du serveur est laissée telle quelle, avec un message. La trace va dans `commande.etiquettes` ou dans l'entrée VENTE (`etiquettes` : `[{ itemId, article, quantite, prixUnitaire?, horsStock? }]`).
- *Fenêtre de livraison* : aucune saisie (choix de l'utilisateur), un avertissement seulement quand il en manque.
- *Restauration d'une commande livrée* : rend les étiquettes retirées, pas les `horsStock`.
- *Synchronisation* : une vente ou une restauration en attente ajoute son mouvement au stock du serveur, sans descendre sous 0 (`v11ApplyEtiquettes`).
- *Alerte* : seuil de 100 depuis la v15.6 (`CONSTANTS.ETIQUETTE_SEUIL`, `invSeuil` ; 250 avant) tant que la fiche n'en a pas un autre (la valeur commune laissée telle quelle n'est pas enregistrée) ; 0 saisi sur la fiche le désactive (`sansAlerte`).
- *Coût* : prix des étiquettes ajouté au coût matières et à la marge des commandes, estimés ou livrés.
- *Page* : section « Étiquettes » avec une grille arôme × format, puis bouchons et dates en lignes. Une étiquette qui a un format mais aucun arôme reconnu a sa propre ligne dans la grille (v15.6, demande de l'utilisateur) ; elle n'est retirée à la livraison que si un arôme lui correspond ou est choisi sur sa fiche. Aucune impression (choix de l'utilisateur).

**Inventaire comptable (import et export Excel).** Le menu « ⋯ » de la page propose « Importer un inventaire Excel » et « Exporter l'inventaire comptable », au format du classeur de l'utilisateur : bloc des consommables à gauche et bloc des immobilisés à droite (titre contenant « immobilisés »), colonnes Nom, Quantité, Prix, unité, numéro de pièce, année, Total CHF. L'import (`analyserInventaireExcel`) repère chaque en-tête « Nom / Quantité », lit les prix écrits « montant / quantité » (prix unitaire), convertit les unités (pce → pcs, gr → g, « 10 pces » → paquet, set → ensemble), propose un type par mot-clé (immobilisé → équipement) modifiable ligne par ligne, et n'ajoute que les noms absents de l'inventaire, avec ou sans les quantités du fichier. « Remplacer l'ancien inventaire » (v15.3, `invImportRemplacer`) reprend aussi les noms déjà présents : la fiche garde son id (productions annulables), son seuil, son site d'achat et ses lots, et prend la quantité, le prix, le type et la pièce du fichier (convertis dans l'unité de l'article ; sans conversion possible, l'article passe à l'unité du fichier et perd ses lots, son seuil et son prix). Une baisse puise dans les lots dans l'ordre d'utilisation, une hausse va au stock sans n° de lot. Les articles absents du fichier sont listés, cochés pour suppression (sauf l'équipement si le fichier n'a pas de bloc d'immobilisés, et inversement) ; ceux d'une recette, les bouteilles et les bouchons portent « utilisé en production ». Une confirmation donne le nombre d'articles supprimés, remplacés et ajoutés, puis tout est enregistré en une écriture. Noms du classeur (v15.4) : `cleArticleInventaire` reconnaît « Bouteilles 50cl » pour « Bouteilles vides 50cl », « Bouchon petit » pour les 25 cl, « Bouchon grand » pour les 50 cl et 1 L, « Acide citrique classique » pour « Acide citrique » ; une bouteille « vendable » n'est jamais une bouteille vide. Au remplacement, chaque article absent a une liste « Nouveau nom » (`choix.liens`) qui le relie à une ligne nouvelle du fichier, pré-remplie par `invImportSuggestion` (mêmes mots, même type, unités convertibles, sans ambiguïté) : il est alors renommé au lieu d'être supprimé, avec son id, et `renommerDansRecettes` met ses recettes à jour dans la même écriture. L'eau n'est jamais cochée pour suppression. Les lignes « Article (lot X) » de l'export sont regroupées dans leur article (`invImportRegrouperLots`). Il enregistre `prixAchat`, `refPiece` et `refAnnee`. L'export (`exporterInventaireComptable`) écrit la quantité, le prix d'achat (une ligne par lot d'ingrédient qui a son propre prix) et la formule du total, puis « Total stock » et « Total matériel ». Le n° de pièce et l'année se modifient dans la fenêtre du prix d'achat, ouverte aussi pour l'équipement. Le champ « Pièce comptable » de cette fenêtre lie l'article à une écriture du journal de la Comptabilité (`ecritureId`, `invRefComptable`), par un champ à suggestions (on tape un n°, une date, un mot du libellé, un montant ou un compte ; flèches, Entrée ou clic pour choisir ; vider ou modifier le champ retire le lien, ainsi que le n° et l'année repris de l'écriture ; un texte tapé sans choisir d'écriture bloque l'enregistrement avec un message), aussi présent dans la fiche d'un nouvel article ; la fiche d'un article existant ouvre cette fenêtre par un bouton, refusé tant qu'elle a des modifications non enregistrées ; son n° et son année priment alors dans la fiche de l'article, où un bouton « Pièce n° … » ouvre l'écriture, et dans l'export. La liste n'affiche plus la pièce (v15.6, choix de l'utilisateur).

**Remplacement à l'import des autres classeurs (v15.3).** Case décochée au départ, puis confirmation avec le nombre de fiches supprimées ; annuler ramène à la fenêtre, choix gardés.

| Import | Portée | Conservé |
|---|---|---|
| Heures (`planImportHeures`) | Plages des personnes importées, du premier au dernier jour du fichier | Une plage en cours ; l'id d'une plage identique |
| Comptabilité (`comptaPlanRemplacement`, `remplacerComptaExercice`) | L'exercice du classeur : écritures, plan comptable, bilan d'ouverture | L'id de chaque n° ; pour une écriture de mêmes n°, comptes et montant : BL, pièce, écart ignoré et paiements d'un autre exercice |
| Clients (`planImportClients`) | Toute la liste | Un client retrouvé (société et nom) garde sa fiche et prend les colonnes du fichier ; un absent qui a des commandes reste |

Les écritures qui disparaissent suivent les règles de la suppression d'un exercice : refus si un paiement les relie à un autre exercice, factures retirées de leurs BL, lien enlevé des articles d'inventaire. La suppression d'une écriture libère son n° dans `syncMeta/journal-<année>` pour un import ; `derniere` ne recule pas, donc une nouvelle facture ne reprend jamais un n° déjà donné. L'import des clients passe désormais par une fenêtre.

**Suggestions de recherche (v14.7).** Chaque barre de recherche de page (`data-live-search` : Inventaire, lots du Stock, Historique, Livraisons, journal de la Comptabilité) affiche sous le champ, pendant la frappe, jusqu'à 8 termes connus qui contiennent tous les mots tapés : articles, lots et fournisseurs ; arômes, formats et lots ; clients ; n° de BL ; libellés et n° d'écritures (`SUGGESTIONS_SOURCES`). Clic, ou flèches puis Entrée, remplit le champ et filtre la page ; Échap ferme la liste. Le champ « Rechercher un client… » de la fenêtre de commande propose de même les clients (chaque mot tapé est cherché dans la société, le nom, le contact, l'adresse et l'e-mail ; « Aucun résultat » si rien ne correspond ; et « Client ponctuel ») et sélectionne celui choisi (`brancherSuggestionsChamp` dans `app-ui.js`, utilisable pour tout champ hors `data-live-search`). La recherche globale de l'en-tête garde sa propre liste de résultats.

### Prix d’achat, coût matières et marge (v13.7)

Dans Inventaire, chaque consommable peut porter un `prixAchat` facultatif (`{ montant, unite }`, en CHF par unité). Le même champ sur un lot fournisseur prime sur le prix de référence de l’article. Lors d’une réception, un prix saisi pour un complément du même lot fournisseur s’applique à tout ce lot. Un montant nul indique la gratuité et un champ vide indique un prix inconnu.

Le coût matières d’un brassin reprend les quantités de recette et les pertes appliquées à la production, avec le prix des lots consommés. Le coût du liquide est réparti selon le volume. Par format, le calcul ajoute les bouteilles vides, et les bouchons réellement déduits. L’eau est valorisée si elle figure dans la recette. La main-d’œuvre et les autres charges sont hors calcul.

Production affiche le coût par format avant validation lorsque tous ses prix sont connus (sinon rien, sans liste des données manquantes) et l’enregistre dans les entrées `PROD-` avec `coutMatiereUnitaire` en CHF par bouteille. Le lot de stock porte le même champ facultatif avec le coût moyen pondéré de ses bouteilles restantes. Une entrée de stock de coût inconnu rend cette moyenne indisponible. Une annulation conserve un coût recalculable lorsque les productions restantes expliquent la totalité du stock du lot.

La transaction de livraison conserve aussi `items[].articleLivraison` (facultatif, arôme et format avec contenance). Le BL reprend ces libellés et le destinataire de livraison. La préparation permet de corriger le destinataire sur ce seul BL. Les anciens BL conservent leurs libellés et utilisent en priorité l’instantané de la commande, puis la fiche actuelle à vérifier avant export. Les deux exports regroupent les quantités par arôme et format, cadeaux compris sans mention particulière.

Le CA connu additionne les montants des lignes tarifées. Une ligne payante sans prix rend la livraison incomplète. Le tableau de bord et les archives indiquent les lignes et bouteilles concernées. Le panier moyen retient uniquement les livraisons complètes, y compris une livraison entièrement offerte à zéro franc. La comparaison mensuelle du CA exige les tarifs complets des deux périodes.

Le détail d’une commande ouverte estime le coût d’une nouvelle production aux prix disponibles. À la livraison, la transaction fige `coutMatiereUnitaire` dans `lotsUtilises[]` et `prixVenteUnitaire` dans `items[]` (0 pour les bouteilles offertes, `null` si le tarif est inconnu). La marge sur matières est la vente moins le coût des bouteilles livrées, cadeaux compris. Le pourcentage rapporte cette différence au montant de vente. Les anciens lots restent sans coût historique et les données manquantes rendent la marge indisponible.

## 6. Déploiement GitHub Pages

La publication utilise directement les sources statiques du dépôt, sans étape de compilation.

1. Utiliser la racine de la branche de publication comme source GitHub Pages.
   Conserver les chemins relatifs de `index.html`, `styles.css`, `manifest.webmanifest`, des
   scripts référencés par la page et des dossiers `icons/` et `vendor/`.
2. Mettre à jour dans `index.html` le paramètre `rev` de chaque ressource JavaScript ou CSS
   modifiée, puis pousser la révision vers la branche de publication.
3. Vérifier le chargement de l'écran de connexion et des ressources depuis l'URL GitHub Pages
   après la publication.

## 7. Contraintes techniques

- HTML5, CSS3, Vanilla JavaScript (ES6+)
- Pas de framework (simplicité)
- localStorage pour persistance locale
- Firebase Firestore via le SDK 12.16.0 pour la synchronisation des données
- Three.js 0.185.1 (licence MIT) embarqué dans `vendor/three/` pour le jumeau 3D — les modules complémentaires (`OrbitControls.js`, post-traitement `EffectComposer`/`RenderPass`/`GTAOPass`/`OutputPass` et leurs shaders) importent `./three.module.min.js` et leurs voisins en chemins relatifs (imports réécrits, arborescence aplatie, pas d'importmap)
- **Firebase Auth — Authentification par mot de passe partagé (Email/Password) :**
  - L'application utilise un compte technique fixe `gestion@thecol.ch` (Email/Password).
  - La constante `FIREBASE_AUTH_EMAIL` est définie dans le script classique de configuration d'`index.html` et utilisée lors de l'appel d'authentification.
  - Le mot de passe est saisi par l'utilisateur via l'écran de verrouillage (connexion). **Il n'est jamais stocké dans le code ni dans le dépôt.**
  - La session est conservée dans le navigateur via `browserLocalPersistence`.
  - **Limites :** mot de passe partagé, pas d'audit individuel (tous les utilisateurs partagent la même identité Firestore). L'email ne doit pas être changé sans mettre à jour la constante dans `index.html` et les règles Firestore.
  - La déconnexion volontaire ferme la session Firebase et efface les données locales de ThéCol dans le profil de cet appareil. En présence de saisies en attente, l’application tente de les synchroniser si la connexion le permet. La déconnexion est suspendue si une saisie, un conflit ou une donnée locale reste à vérifier. Une expiration de session conserve les saisies locales pour la prochaine connexion. Les sauvegardes et exports enregistrés comme fichiers doivent être protégés séparément.

- **Règles Firestore.** Le modèle [firestore.rules](firestore.rules) limite les accès au compte technique par UID, aux quinze tables V11 et aux métadonnées utilisées par l’application. Les écritures des tables portent le même identifiant dans la fiche et dans le chemin. Les lectures de collection restent possibles pour les tables V11. La consultation des métadonnées se fait document par document. Les compteurs, confirmations d’opération et index de journal ne sont pas supprimables depuis le client.
- **Vérification avant publication.**
  1. Dans la [console Firebase](https://console.firebase.google.com/project/thecol-gestion/firestore/rules), sélectionner la base utilisée par l’application. Conserver une copie datée des règles actives et vérifier si elles autorisent d’autres applications.
  2. Dans **Authentication → Users**, relever l’UID de `gestion@thecol.ch`. Remplacer `UID_DU_COMPTE_TECHNIQUE` dans une copie du modèle. Conserver la méthode Email/Password.
  3. Vérifier que les postes utilisent le schéma V11. Le modèle ferme `data/` par défaut. Si une migration V11 reste nécessaire, autoriser temporairement la lecture par document en mettant `migrationDepuisAncienFormat()` à `true`, puis la refermer après vérification de la migration. Cette ouverture ne permet ni les écritures héritées ni la lecture de toute la collection `data`.
  4. Valider le modèle sur une base de test avec le compte technique et un autre UID. Contrôler la lecture des tables, la livraison, le journal et les pointages, puis confirmer que l’autre compte et les sessions anonymes sont refusés. [Tests des règles avec l’émulateur Firestore](https://firebase.google.com/docs/firestore/security/test-rules-emulator)
  5. Publier manuellement dans la console après comparaison avec les règles actives. Tester la synchronisation dans l’application. En cas de refus inattendu pour le compte technique, reprendre les règles précédemment sauvegardées et examiner le chemin qui échoue avant une nouvelle publication.

Le dépôt ne déploie pas ces règles automatiquement. Le compte technique reste une identité partagée par les postes.

- **Stress-test retiré :** `stress-test.js` a été exclu des fichiers copiés vers `www/` (`scripts/copy-web.js`) et n'est plus chargé même en localhost. Le stress test n'est plus disponible dans l'application.

- **Livraison transactionnelle :** `deliverCommandeTransaction()` exécute une transaction atomique Firestore multi-documents qui exige :
  - Une connexion réseau active (refus immédiat si `navigator.onLine === false`)
  - Firebase Auth authentifié (session active) — vérification explicite du fournisseur Auth (objet `window.firebaseAuth` et méthode `isAuthenticated()`) avant la transaction
  - V11 prêt (synchronisation collaborative active)
  - File d'attente vide pour les documents concernés, y compris les références client et articles.
  - Le refus de la transaction laisse tous les documents intacts. Si la confirmation réseau se perd, il faut synchroniser et vérifier le statut de la commande avant de réessayer.
    - **Session expirée / refusée** (`permission-denied`, `unauthenticated`)
    - **Conflit de concurrence** (`aborted`, `failed-precondition`) — un autre appareil a modifié les mêmes documents
    - **Erreur réseau** (`unavailable`, `deadline-exceeded`)

- **Correction DLV :** la fonction `isLotSellable()` vérifie désormais d'abord la **DLV** (Date Limite de Vente) avant la DLC (Date Limite de Consommation). Si la DLV est présente et expirée, le lot est considéré invendable même si la DLC est encore valide. La DLV est la date de vente primaire ; la DLC reste la date ultime de consommation. Dans `restaurerCommande()`, le champ `dlv` est préservé depuis les données distantes (fallback sur `dlc` pour les lots legacy).

- **Délégation des événements (event delegation) :** tous les `onclick`/`onchange`/`oninput`/`onkeydown` interpolant des données métier ont été migrés vers un système central de délégation au niveau document :
  - Les éléments portent des attributs `data-click` / `data-change` avec une clé d'action.
  - Les paramètres sont lus via `data-*` supplémentaires (jamais d'interpolation dans des chaînes d'attributs JS).
  - Le gestionnaire `initEventDelegation()` est appelé dans `bootLocal()`.
  - Avantages : pas de XSS par interpolation d'attributs JS, fonctionne sur le contenu re-rendu (notamment les modales), réduit les fuites mémoire.
  - Depuis la v14.9, il ne reste aucun gestionnaire en ligne ni bloc `<script>` dans la page (configuration Firebase en tête de `app-sync-local.js`, chargement à la fin de `app.js`) : la CSP n'autorise plus `'unsafe-inline'` pour les scripts, ce qui bloque un gestionnaire injecté (`<img onerror>`) même si un texte échappait à `escapeHtml`. S'y ajoutent `data-input`, `data-toggle` et `<form data-no-submit>`.

- **Validation des IDs V11 :** la fonction `v11ValidateId()` vérifie désormais que les IDs contiennent uniquement des caractères autorisés : lettres, chiffres, `_`, `:`, `-`, `.` (1-128 caractères). Un ID invalide bloque la synchronisation mais les données restent en localStorage.
- **Sorties de stock.** La saisie d’une vente ou d’une autre sortie enregistre un mouvement dans `thecol_v11_queue` avec son identifiant, son motif et les états avant et après modification. Les envois restent ordonnés pour un même lot. La transaction Firestore relit la quantité et l’identité du lot, vérifie la vente, applique la variation et écrit l’historique et la décision dans `syncMeta/mouvement-<id>`. Une reprise consulte cette décision avant tout débit. Un refus rétablit les valeurs distantes et conserve la demande dans la file. Paramètres permet de l’examiner, de télécharger son détail puis de la retirer de la file de l’appareil.
- **Mouvements liés.** Pour la production, son annulation, la restitution d’une livraison, les corrections, les retraits et les rappels, `DB.setMany` enregistre dans la file une opération regroupant les fiches concernées avant de modifier les tables locales. L’envoi met à jour les documents dans une seule transaction Firestore. Une production simultanée applique les variations de quantité aux articles et aux lots fournisseur réellement utilisés. Une incohérence ou un manque apparu entre-temps entraîne le refus de l’ensemble du mouvement. Une erreur d’écriture locale déclenche un retour contrôlé à l’état initial.
- **Numéros et rappels.** Pour une nouvelle production, le numéro affiché hors ligne est provisoire. La transaction réserve le numéro définitif via `syncMeta/numbering-lots`, initialisé à partir des lots, de l’historique, des commandes et des BL. Les mouvements liés en attente suivent le numéro confirmé. Un rappel enregistre le blocage dans `syncMeta/blocage-lot-<numéro normalisé>`. La vente, la fabrication et la livraison consultent ce blocage dans leur transaction. Une restitution le reprend. Les anciens blocages présents sur les formats restent pris en compte localement. L’historique interdit la suppression isolée des lignes de production. L’annulation vérifie la cohérence du volume et des consommations du brassin.
- **Commandes.** Les changements de statut sont vérifiés à la confirmation. Une annulation ou une restauration est interrompue si la commande ou ses bulletins ont changé localement. Un changement de statut incompatible détecté dans la transaction de synchronisation laisse la demande en conflit dans la file.
- **File de synchronisation.** `DB.set` prépare les différences d’une table et écrit sa file en une fois. Si l’écriture de la file échoue, l’application tente de rétablir la table précédente, suspend son abonnement et conserve les opérations déjà enregistrées. Vérifier le stockage et sauvegarder les données avant de recharger la page.
- **État de la synchronisation.** Les lectures et abonnements V11 ne remplacent une table locale qu’après confirmation du serveur et intégration des modifications en attente. Une collection vide confirmée est valide. La mention « En direct » suppose que les abonnements de toutes les tables ont reçu cette confirmation, sans erreur ni opération en attente. Les paramètres indiquent les tables en erreur, le nombre d’opérations en attente et la dernière réponse du serveur pendant la session.
- **Sauvegarde JSON.** L’export contient les tables de `ALL_TABLES`, les opérations bloquées dans `syncConflicts` et les autres opérations en attente dans `syncPending`. Ces deux listes sont conservées pour examen. L’import accepte les anciens fichiers et ne rejoue pas ces opérations.
- **Restauration JSON.** L’import vérifie la structure du fichier et les identifiants avant de présenter le bilan. Si une table visée change sur l’appareil pendant la confirmation, un nouveau bilan est soumis à validation. Une table protégée ou un conflit local bloqué dans le périmètre empêche la restauration. L’application lance le téléchargement d’une sauvegarde avant toute écriture. Si une écriture échoue, elle tente de rétablir les tables, les caches et la file, puis vérifie le résultat. Un retour incomplet déclenche une alerte et suspend la synchronisation des tables visées. Cette procédure locale ne verrouille pas les autres appareils.

- **Capacitor 8** pour emballage mobile Android/iOS
- **`safeColor()`** — nouvelle fonction utilitaire qui valide les couleurs hexadécimales avant interpolation dans les attributs `style` (prévient l'injection CSS). Fallback sur `#cccccc` si la valeur est invalide.
- **Responsive (mobile first)**
- **Works offline après premier chargement** (les opérations hors-ligne sont mises en file d'attente dans `thecol_v11_queue`)
- **Validation des unités en production (v11.6) :** la confirmation de production vérifie la compatibilité des unités entre chaque ingrédient de recette et l'article d'inventaire correspondant via `areUnitsCompatible()`. Si les unités sont incompatibles (ex. grammes vs litres) ou si la conversion échoue, la production est bloquée avec un toast d'erreur et la liste des ingrédients en échec. Les alertes de stock insuffisant restent des warnings confirmables.
