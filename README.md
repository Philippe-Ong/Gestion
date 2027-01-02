# ThéCol Gestion

Application de gestion pour une entreprise de thé froid : stock, commandes, livraisons, production, inventaire, pointage, hygiène et comptabilité. L’interface est entièrement en français.

## Version

**v15.8**

### Nouveautés v15.8

- **⚠️ Remise à zéro débloquée** — La vérification du mot de passe ne coupe plus la synchronisation : « Remettre à zéro… » n’affiche plus à tort « des données viennent de changer ». L’app attend le retour « En direct » et, si une partie à effacer a vraiment changé, la nomme.

### Nouveautés v15.7

- **📐 Paramètres alignés** — Sur ordinateur, « Employés » et « Arômes et recettes » occupent toute la largeur, comme les autres cartes. Les mentions « Terroir Fribourg » et « Inactif » qui passent à la ligne s’alignent sous le nom.
- **🍾 Bouteilles en plus** — Dans Production, onglet « Commandes », le bloc « Bouteilles en plus » ajoute au plan des bouteilles qui ne sont dans aucune commande, par arôme et par format. Elles sont brassées avec celles des commandes et sortent de la saisie une fois produites.
- **👆 Choisir le poste** — Appuyer sur « F1 · Cuve 2 » dans un brassin ouvre la liste des cuves et des casseroles. Un poste occupé échange son contenu, et ce qui ne tient pas dans une casserole passe dans l’autre récipient du brassin.
- **🧹 Production allégée** — Le tableau « Matières nécessaires » quitte la page Production. Chaque brassin indique toujours ce qui manque, et la fenêtre de production montre ce qui sera déduit de l’inventaire.

### Nouveautés v15.6

- **📦 Inventaire sans prévision** — Les mentions « prévu » et « après » sont retirées. « À commander » compare seulement le stock actuel au seuil de chaque article ; la fenêtre de production montre toujours ce qui manque.
- **🍑 Arômes et recettes réunis** — Dans Paramètres, un arôme et sa recette forment une seule fiche : nom, couleur, « Terroir Fribourg » et ingrédients pour 1 litre s’enregistrent ensemble. Supprimer un arôme supprime aussi sa recette. Les recettes existantes sont conservées.
- **🧾 Recettes aux noms de l’inventaire** — Dans Paramètres, menu « ⋯ » de la carte « Arômes et recettes », « Noms de l’inventaire » propose pour chaque ingrédient l’article actuel (« Sucre » → « Paquet de sucre 1kg », « Hibiscus » → « Infusion hibiscus ») et le renomme dans toutes les recettes en une fois. Les quantités ne changent pas.
- **📗 Recettes en Excel** — Le même menu « ⋯ » importe et exporte toutes les recettes dans un classeur à deux feuilles : « Calculateur » (les litres à produire donnent les quantités à peser) et « Recettes » (une ligne par ingrédient, pour 1 litre), relue à l’import. L’aperçu montre chaque changement avant d’enregistrer.
- **⚠️ Zone dangereuse** — En bas des Paramètres, « Remettre à zéro… » efface au choix l’inventaire, le stock et son historique, les commandes et BL, l’hygiène, le pointage, la comptabilité, les clients, les arômes, les employés ou les tâches, et fait repartir les numéros de lot, de commande et de BL. Le mot de passe est redemandé et une sauvegarde est proposée. Un numéro encore utilisé par une fiche conservée n’est jamais redonné.
- **🧾 Pièce comptable dans la fiche** — La liste de l’Inventaire ne montre plus la pièce comptable ; elle reste dans la fiche de l’article et dans « Prix d’achat et pièce comptable ».
- **🏷️ Étiquettes** — Les étiquettes « Noël » sont reliées à l’arôme « Orange sanguine et cannelle » et retirées à ses livraisons. La grille de l’Inventaire montre aussi les étiquettes sans arôme reconnu. Le seuil commun passe de 250 à 100.

### Nouveautés v15.5

- **📄 Modèles Excel dans Firestore** — Les modèles du bulletin de livraison, de la facture et de la comptabilité ne sont plus des fichiers du site : ils s’importent une fois dans Paramètres, carte « Modèles Excel », et servent à tous les appareils, qui en gardent une copie pour exporter sans réseau. « Télécharger » rend le modèle pour le modifier dans Excel ; un fichier non reconnu ou déjà rempli est refusé.
- **✍️ Signature du BL** — Le PDF du bulletin de livraison prend la signature et le nom du signataire dans le modèle Excel. Sans modèle, il s’exporte sans signature, avec un avertissement.
- **🔁 Reprendre le bilan d’ouverture** — Quand des écritures sont ajoutées à une année après la création de la suivante, le Bilan de la suivante l’indique avec les comptes concernés ; « Reprendre le bilan de 2026 » met l’ouverture à jour.
- **📅 Exercice manquant** — Une facture, une écriture ou un règlement daté de l’année suivante propose de créer cet exercice dans la même fenêtre, sans perdre la saisie.
- **💾 Sauvegarde chaque semaine** — Sur un ordinateur avec Chrome ou Edge, un dossier choisi une fois reçoit une copie JSON par semaine à l’ouverture de l’app. Après 7 jours sans sauvegarde, un rappel apparaît sur l’Accueil et dans l’atelier 3D. Supprimer un exercice, effacer les clients ou importer en remplaçant enregistre d’abord une sauvegarde (case à décocher).
- **🧹 Exports plus propres** — Un fichier Excel exporté ne contient que les textes de ses cellules, et « ThéCol » comme auteur.

### Nouveautés v15.4

- **🏷️ Étiquettes** — Chaque étiquette de l’inventaire est reliée à son arôme et à son format par son nom (« Etiquette 25cl poire »), ou à la main sur sa fiche. Confirmer une livraison ou une vente directe retire une étiquette par bouteille et une par bouchon. Le stock s’arrête à 0, sans jamais bloquer ; remettre la commande en « produite » rend les étiquettes retirées.
- **🔢 Grille des étiquettes** — L’Inventaire les montre par arôme et par format, avec ce qu’il manque pour les commandes pas encore livrées. Une étiquette sans seuil choisi passe « à commander » sous 250. Leur prix compte dans le coût et la marge des commandes.
- **🏷️ Noms de l’inventaire comptable** — L’app comprend les noms du classeur : « Bouteilles 100cl », « Bouchon petit » (25 cl), « Bouchon grand » (50 cl et 1 L), « Acide citrique classique ». En remplaçant l’inventaire, un article absent du fichier peut être relié à son nouveau nom (proposé quand il se reconnaît) : il garde son seuil et ses lots, et ses recettes suivent. Renommer un ingrédient sur sa fiche renomme aussi ses recettes. L’export écrit « pce ».
- **🍾 Emballages jamais sous zéro** — Comme les ingrédients, les bouteilles vides et les bouchons s’arrêtent à 0 : la fenêtre de production montre ce qui manque, demande confirmation, et l’annulation rend seulement ce qui a été retiré.

### Nouveautés v15.3

- **♻️ Remplacer à l’import Excel** — Les imports du Pointage, de la Comptabilité et des Clients ont aussi une case pour remplacer les données actuelles, avec confirmation : les heures des personnes du fichier sur la période du fichier, l’exercice du classeur, ou la liste des clients (ceux qui ont des commandes restent).
- **📋 Remplacer l’inventaire** — La fenêtre « Importer un inventaire Excel » propose « Remplacer l’ancien inventaire » : les articles du fichier prennent ses quantités, prix et types, les nouveaux sont ajoutés, et ceux qui n’y sont plus sont supprimés après confirmation (chacun peut être décoché). Un article gardé conserve son seuil, son site d’achat et ses lots.

### Nouveautés v15.2

- **🃏 Cartes simples sur téléphone** — Dans le Stock, le journal de production, l’Inventaire, les Livraisons, les Archives des commandes et l’historique de l’Hygiène, chaque carte tient en deux lignes ; l’appui ouvre une fenêtre avec le détail et les actions.
- **📦 Historique par lot sur téléphone** — Une carte par lot avec les bouteilles restantes, une barre et le dernier mouvement ; l’appui montre tous les mouvements du lot. Les filtres sont derrière « Filtrer ».
- **👆 Actions par glissement** — Sur téléphone, les boutons des lignes (« ⋯ », « Tracer », « Sortie », « Modifier »…) sont cachés et apparaissent en glissant la ligne vers la gauche : journal de production, lots du Stock, Inventaire, bulletins de livraison, plages du Pointage, historique d’Hygiène, journal, créances et dettes de la Comptabilité, fiches des Paramètres. Toucher ailleurs referme la ligne. Sur ordinateur, les boutons restent affichés.
- **🕒 Semaine du Pointage allégée** — Sur téléphone, la grille n’a plus de cadre autour des jours vides ou à venir, ni de ligne « Équipe » (son total est déjà à côté du titre de la semaine).

### Nouveautés v15.1

- **🗑️ Supprimer un exercice comptable** — Le menu « ⋯ » de la Comptabilité propose « Supprimer l’exercice » pour l’exercice affiché, après confirmation : ses écritures sont supprimées avec lui, ses factures sont retirées de leurs BL (qui redeviennent facturables) et les articles d’inventaire liés à une de ses écritures perdent ce lien. La suppression est refusée tant qu’un paiement relie une de ses écritures à un autre exercice. Un exercice recréé ensuite numérote de nouveau son journal depuis la ligne 12.
- **🔒 Clôturer un exercice** — « Clôturer l’exercice » dans le menu « ⋯ » de la Comptabilité : les exercices suivants ne reprennent plus ses factures et dettes ouvertes ni leurs écarts ; seul le bilan d’ouverture compte, soldé par les paiements qui citent ou règlent ses pièces. « Rouvrir l’exercice » annule la clôture. Le sélecteur affiche « (clôturé) ».
- **🙈 Ignorer un écart** — Dans Créances et Dettes, chaque paiement sans pièce a un bouton « Ignorer » à côté de « Rattacher », et la ligne des pièces marquées réglées sans paiement aussi : l’écart est accepté et sort de la liste. Une ligne « N écarts ignorés » permet de les « Rétablir » ; quand il ne reste que des écarts ignorés, l’avertissement disparaît.
- **🔁 Conflits « supprimé ailleurs » réglables** — Dans Paramètres, les modifications refusées parce que la fiche a été supprimée sur un autre appareil (ou d’origine inconnue) sont regroupées par table, avec « Recréer sur le serveur » ou « Abandonner » (copie JSON d’abord). Une fiche supprimée puis remise sur le même appareil (réimport) est désormais recréée même si le serveur avait déjà appliqué la suppression sans que l’appareil le sache.

### Nouveautés v15.0

Version de qualité du code : l’app est la même qu’en v14.9, écran par écran, sauf la grille des bouteilles sur téléphone, les archives des livraisons et les formats retirés des paramètres.

- **🧴 Formats figés** — La carte « Formats » quitte les paramètres : les formats sont définitifs. Ils restent utilisés partout (commandes, stock, production, BL) et dans les sauvegardes.
- **🗄️ Archives des livraisons** — Un BL passe seul dans les archives un mois après sa date, ou tout de suite avec « Archiver » dans son menu « ⋯ ». Le bouton « Archives » de la page Livraisons les montre, avec les mêmes filtres, et « Désarchiver » ramène un BL dans la liste. Rien n’est supprimé.
- **📱 Grille des bouteilles fixe** — Sur téléphone, dans la fenêtre « Nouvelle commande » ou « Modifier commande », la grille arômes × formats tient dans la largeur de l’écran et ne glisse plus de côté, et la ligne des formats reste en haut pendant qu’on descend dans les arômes.
- **✅ Tests automatiques** — 200 tests vérifient les règles métier (stock, lots, production, pointage, inventaire, comptabilité), le rendu de chaque page, onglet, filtre et fenêtre principale, 53 parcours complets (commande, livraison, facture, production, réception, création de lot, confirmation d’hygiène, conflits de synchronisation) sur un Firebase simulé, les 15 exports Excel et PDF, et la cohérence du dépôt. GitHub les lance à chaque modification, avec ESLint.
- **✂️ Fonctions simplifiées** — Les fonctions les plus longues et les plus complexes (livraison, envoi de la file, numérotation, exports des BL et des factures, commandes, inventaire, production, traçabilité, fiches client et BL…) sont découpées en étapes nommées : 19 fonctions dépassent encore 100 lignes, contre 45 au départ, surtout des modèles HTML et le démarrage de la synchronisation.
- **🗂️ Code réparti par sujet** — Les quatre plus gros fichiers (comptabilité et démarrage, synchronisation, Atelier 3D, stock) et les exports et imports Excel ou PDF ont leurs propres fichiers : 32 scripts, le plus long fait 1 750 lignes (contre 4 028 avant).
- **🧹 Nettoyage** — Corrections signalées par ESLint (dont la migration V11, qui rendait la main depuis un `finally`), 70 règles CSS et 2 variables jamais utilisées retirées, `npm run revisions` pour mettre à jour les versions des fichiers dans `index.html`.

### Nouveautés v14.9

- **📉 Ouverture presque sans lecture Firebase** — À l'ouverture, l'app ne relit plus que les fiches modifiées depuis la dernière fois (environ 30 lectures au lieu de toutes les fiches), puis vérifie que le serveur a le même nombre de fiches ; en cas d'écart, la table est relue en entier. Le bouton Sync relit toujours tout, comme une ouverture tous les 7 jours.
- **📴 Démarrage sans réseau** — Firebase est embarqué dans l'app, et le site garde une copie de ses fichiers : l'app s'ouvre sans connexion avec les données de l'appareil, et les saisies partent au retour du réseau.
- **🔒 Code en ligne interdit** — La page n'a plus aucun code JavaScript en ligne (boutons, champs, configuration Firebase) : la protection du navigateur (CSP) bloque désormais tout script injecté.
- **📱 Barres d'actions sur une ligne** — Sur téléphone, les journaux et les actions secondaires de Pointage et d'Inventaire passent dans le menu « ⋯ » ; les boutons tiennent sur une ligne dès 360 px.
- **🛡️ Enregistrements protégés** — Si une table a changé (autre appareil, autre onglet) entre l'ouverture d'un formulaire et son enregistrement, seules les fiches modifiées dans le formulaire sont écrites : les autres changements ne sont plus écrasés.

### Nouveautés v14.8

- **🧾 Factures** — Un bulletin de livraison se facture en un clic (« Facturer ») : articles et prix du client repris, bouteilles offertes à 0 CHF, livraison, envoi par poste et caisses IFCO non rendues, autres lignes au besoin. La facture crée sa créance dans la Comptabilité, dont le n° d'écriture devient le n° de facture, et s'exporte en PDF et en Excel selon le modèle « Facture ». Son état (ouverte, échue, réglée) s'affiche sur le BL.
- **📉 Moins de lectures Firebase** — À l'ouverture et au Sync, chaque fiche n'est plus lue qu'une fois (au lieu de deux), et créer une commande ou un BL ne relit plus toutes les commandes, les BL et l'historique. Le quota gratuit de 50 000 lectures par jour dure ainsi plus longtemps ; s'il est atteint, l'app le dit et garde les saisies sur l'appareil.

## Adresse

**https://philippe-ong.github.io/Gestion/**

L’APK Android signé est publié dans les [releases GitHub](https://github.com/Philippe-Ong/Gestion/releases) à chaque tag `vX.Y[.Z]`.

## Nouveautés v14.1 à v14.7

### Nouveautés v14.7

- **📦 Types d'articles** — Chaque article de l'inventaire a un type : ingrédient, emballage, nettoyage et hygiène, fourniture ou équipement. Seuls les ingrédients ont des lots fournisseur.
- **📏 Unités** — Rouleau, paquet, boîte, sachet, carton, bidon, flacon, bouteille, feuille, paire et ensemble s'ajoutent aux unités existantes.
- **🗂️ Onglets** — La page Inventaire se filtre par type.
- **📥 Inventaire comptable** — Import de l'ancien classeur Excel (consommables et immobilisés, prix, n° de pièce, année) et export au même format avec les totaux.
- **🔢 Comptage** — « Compter le stock » permet de saisir toutes les quantités sur une page, lot par lot pour les ingrédients, avec l'écart de chaque ligne. Le comptage reste en cours jusqu'à son enregistrement, même en changeant de page. Un article créé pendant le comptage compte comme compté.
- **🧾 Pièce comptable** — Un article peut être lié à une écriture du journal de la Comptabilité, cherchée par n°, libellé, montant ou date, dans le prix d'achat comme dans « + Article ». Le bouton « Pièce n° » de l'article ouvre l'écriture.
- **🔗 Site d'achat** — Chaque article peut garder l'adresse du site où il a été acheté ; le lien s'ouvre depuis la liste.
- **🔠 Noms** — Les noms d'articles commencent par une majuscule.
- **🔎 Suggestions** — Les barres de recherche (Inventaire, Stock, Historique, Livraisons, Comptabilité) et le champ client d'une commande proposent les résultats pendant la frappe.
- **📒 Comptabilité** — L'import s'arrête à la ligne « Total » du journal, ferme les factures absentes de la liste des créances du fichier et relie les paiements de factures des années précédentes (« facture 2025-557 »). L'export accepte toutes les factures ouvertes. L'écart avec le solde du compte des créances ou des dettes est détaillé, avec « Rattacher » pour chaque paiement sans facture. Sur ordinateur, la barre « + Écriture » reste visible en descendant ; chaque vue retrouve sa position, et un bouton rond va tout en bas puis revient en haut.
- **🧪 Hygiène** — Chaque cuve a un ID du type 000123-1 : le n° de lot des bouteilles, fixé à « Confirmer », et l'ordre du récipient dans ce lot.

### Nouveautés v14.6

- **🏭 Production jamais bloquée** — Une matière manquante (bouteilles, bouchons, ingrédient, lot écarté) donne un avertissement à confirmer, sans bloquer la production.
- **🏷️ Plus d'étiquettes** — La production ne déduit plus d'étiquettes et ne les compte plus dans le coût. Le coût matières ne s'affiche que s'il est connu.
- **📄 Bulletins de livraison** — Le PDF reprend la mise en page de l'Excel : mêmes lignes, même nombre de pages, police Carlito (identique à Calibri). Dans l'Excel, les noms longs ne sont plus coupés.
- **🧾 Commandes** — Le tableau des articles est d'une seule teinte.
- **📋 Tableau de bord** — « À faire » à gauche sur toute la hauteur, « À régler » et « Livraisons » à droite.

### Interface (v14.4 et v14.5)

Une version qui regroupe la refonte du style (v14.4) et les retouches de la version mobile.

- **📱 Accueil sur téléphone** — L'application s'ouvre sur le tableau de bord. La barre du bas commence par « Accueil », et l'Atelier 3D passe dans le volet « Plus ».
- **🧭 En-tête plus léger** — Sur téléphone, l'en-tête tient sur une ligne : la recherche s'ouvre avec la loupe, et « Se déconnecter » se trouve en bas du volet « Plus ».
- **🔠 Taille du texte** — L'application Android ne grossit plus l'interface selon la taille de police du téléphone.
- **📋 Tableau de bord allégé** — Sans les tuiles de chiffres ni les cartes « Production à lancer » et « Équipe ».
- **↕️ Navigation** — Chaque page s'ouvre en haut. Les fiches des Paramètres tiennent sur une ligne.
- **🎨 Style « registre »** (v14.4) — Nouvelle présentation plus sobre, police du système, palette au clavier seulement.

### Synchronisation et conflits

- **Champs en conflit conservés** : quand deux appareils modifient le même champ d’une fiche, la valeur du serveur reste active et l’appareil qui a détecté le conflit garde les deux versions. Le choix se fait champ par champ dans **Paramètres → Sauvegarde & Restauration**. Les champs modifiés d’un seul côté sont fusionnés automatiquement.
- **Formulaires** : les formulaires de client, d’employé, de commande et de prix d’achat ne comptent comme saisie que les champs réellement changés, même si une mise à jour arrive pendant l’édition.
- **Confirmations périmées refusées** : une action confirmée après un changement venu d’un autre appareil est refusée au lieu d’écraser ce changement. Les commandes livrées sont protégées lors de la synchronisation.
- **File d’attente robuste** : les opérations locales sont conservées en cas de saturation du stockage et regroupées à l’envoi. Le cache local n’est remplacé qu’après une réponse du serveur, et une synchronisation incomplète est signalée.
- **Pointages et numérotation du journal** sécurisés entre appareils : les numéros sont attribués par transaction.

### Traçabilité

- **Journal des corrections** (v14.3) : les modifications et suppressions de plages de pointage, ainsi que les corrections et retraits du journal des mouvements de stock, sont enregistrées dans `auditJournals/pointages` et `auditJournals/stock`, avec la fiche avant et après. La trace et la modification sont écrites dans la même transaction.
- **Stock et production** : chaque sortie est débitée une seule fois avec son historique ; les stocks, les brassins et les restitutions sont synchronisés ensemble ; les numéros de lots sont réservés ; une écriture locale partielle est annulée en cas de panne.
- **Lots fournisseurs** : les lots à vérifier sont isolés, les quantités réellement attribuées sont déduites et les lots sont distingués à la réception, en production et lors des rappels.
- **Blocages** étendus à tous les formats d’un même lot.

### Ventes, livraisons et comptabilité

- **Acomptes et soldes** (v14.1) : une créance ou une dette peut recevoir plusieurs versements ; elle est réglée quand le solde atteint zéro. Les règlements concurrents sont contrôlés.
- **Transaction de livraison** : elle revalide aussi le client, les tarifs et la durée de vente minimale. Les durées de vente se comptent en jours civils et les dates impossibles sont refusées.
- **Bulletins de livraison** : les articles et le destinataire sont figés au moment du BL ; l’export regroupe les quantités.
- **Ventes et archives** : le chiffre d’affaires partiel et les tarifs inconnus sont distingués.

### Hygiène

- Les relevés et le planning d’hygiène sont contrôlés dans une même transaction.
- Les anciens contrôles se relisent et s’exportent sans modifier leurs originaux.
- La fiche d’hygiène conserve les dates de clôture et de réouverture.

### Sécurité, démarrage et mobile

- **Règles Firestore** : le fichier [`firestore.rules`](firestore.rules) limite l’accès au compte technique et au schéma de gestion (voir [Configuration Firebase](#configuration-firebase)).
- **SheetJS 0.20.3** chargé avec contrôle d’intégrité (SRI) ; la lecture des fichiers clients est sécurisée.
- **Démarrage borné** : si Firebase ne répond pas dans les délais, l’application reste verrouillée et propose de réessayer.
- **Déconnexion** : le cache local est effacé après confirmation que les saisies ont été envoyées.
- **Android et iOS** : les exports (Excel, PDF, JSON, CSV) passent par le partage natif. Les données ThéCol sont exclues des sauvegardes système Android (`allowBackup="false"`).
- **Build mobile reproductible** : `package-lock.json` est suivi et la CI utilise `npm ci` ; une copie mobile incomplète bloque le build.
- **Accessibilité** : les menus mobiles fermés sont retirés de la navigation au clavier et le focus est restitué.

## Fonctionnalités

### Atelier 3D
- Page d’accueil sur ordinateur (`#jumeau`), dans le volet « Plus » sur téléphone : maquette 3D de l’atelier (laboratoire, stock, expédition, magasin, chambre froide, vestiaire) construite à partir des données
- Cuves et casseroles du plan de production, bouteilles réellement en stock, consommables et équipe présente
- Trois niveaux de qualité (Auto, selon l’appareil) ; palette de commandes au clavier `Ctrl/⌘+K`

### Dashboard
- « À faire », « À régler » (priorités, dont les départs oubliés) et « Livraisons »
- Ventes
- Page d’accueil sur téléphone

### Stock
- Gestion des lots de production (arôme, format, quantité)
- Suivi des dates (production, DLV, DLC)
- Statut automatique: OK, DLV proche, Invendable (DLV dépassée), Expiré (DLC dépassée)
- Vente de bouteilles (déstockage)
- Historique de production
- Tableau arôme × format : bouteilles libres, réservées aux commandes et à produire
- Lots groupés par arôme × format, triés par DLV ; lots hors vente à part

### Pointage
- Saisie des heures après le travail : une ou plusieurs plages par jour (début, fin, pause, note)
- Semaine : tableau personnes × jours, une case ouvre la journée ; détail des plages
- Mois : heures, journées, moyenne et cumul depuis janvier par personne
- Année : chiffres clés, heures par personne et par mois, jours de la semaine, heures de la journée, activités citées dans les notes, repères
- Export Excel du mois ou de l'année (synthèse, mois, activités et détail)
- Import Excel des heures (classeur tenu à la main) : aperçu, employé choisi pour chaque personne, doublons et chevauchements sautés
- Arrivée / départ en direct, départs oubliés signalés

### Commandes
- Gestion des commandes clients
- Articles multiples (arôme, format, quantité)
- Affichage par société client
- Suivi du statut (en attente, produite, livrée, annulée)
- Filtres par client et statut

### Livraisons
- Génération de Bulletins de Livraison (BL) depuis les commandes livrées
- Export Excel des BL avec template pré-formaté
- Export PDF des BL — vrai fichier `.pdf` téléchargé directement (jsPDF), avec la même mise en page, les mêmes retours à la ligne et les mêmes pages que l’export Excel
- Remplissage automatique des lignes par arôme/format, triés alphabétiquement
- Saisie des caisses IFCO vertes/noires livrées
- Livraison partielle (reliquat) et bouteilles en plus ou offertes, validées dans une transaction Firestore

### Production
- Planificateur de production avec sélection optionnelle des commandes à produire
  - Panneau dépliant listant toutes les commandes éligibles (non livrées, non annulées)
  - Cases à cocher individuelles par commande
  - Boutons « Tout sélectionner » / « Tout désélectionner »
- Calcul automatique des litres par arôme
- Ingrédients nécessaires selon les recettes
- Répartition par récipients: cuves 25L, casserole 9L et casserole 4L
- Confirmation des quantités réellement produites par format
- Ajout automatique des bouteilles produites au stock
- Déduction automatique de l'inventaire à la validation de production:
  - Ingrédients de recette: **+1.5%** (perte de production)
  - Eau: **ignorée** (pas de déduction)
  - Bouteilles vides: **1 pour 1** selon le format
  - Capsules/Bouchons: **+5%** (arrondi supérieur)
- Si stock inventaire insuffisant: warning affiché, la production continue
- Matching intelligent des bouteilles vides (alias 25cl ↔ 0.25l ↔ 250ml)

### Inventaire
- Suivi des consommables et équipements
- Ajustement rapide des quantités (+/−)
- Alertes de stock bas (seuil configurable)
- Lien avec les recettes : suggestions d'ingrédients à la saisie, « Noms de l’inventaire » dans Paramètres > Arômes et recettes

### Hygiène
- Contrôles saisis par récipient pendant la production (cuve ≥ 95 °C, tête de bouteille ≥ 75 °C, pH ≤ 4,4, lave-vaisselle ≥ 50 °C, pièce < 25 °C, nettoyages)
- Mesures en ajout seul : une valeur hors limite se reprend par une nouvelle mesure
- Onglets Productions, Historique et Fiches de contrôle (7 fiches, export Excel)

### Comptabilité
- Reprise du classeur Excel « Comptabilité SàRL » : plan comptable, journal en partie double, grand livre, bilan et compte de résultat
- Créances et dettes, avec acomptes et soldes
- Statistiques (ventes, charges, résultat, trésorerie, délais de paiement)
- Import et export du classeur Excel ; nouvel exercice à partir du bilan final

### Archives
- Historique des commandes livrées
- Filtres par année et client
- Consultation en lecture seule
- Export Excel des résultats filtrés

### Paramètres
- **Employés**: Ajout, modification, activation/désactivation
- **Arômes et recettes**: une fiche par arôme (couleur, actif, « Terroir Fribourg ») avec ses ingrédients par litre
  - Suggestions d'ingrédients depuis l'inventaire (datalist)
  - Vérification à la sauvegarde: alerte si ingrédient absent de l'inventaire
  - **Importer un Excel / Exporter en Excel**: classeur « Calculateur » et « Recettes »
  - **« Noms de l’inventaire »**: reprend les noms des articles dans toutes les recettes
- **Clients**: 
  - Société, Prénom & Nom, Adresse, NPA & Localité
  - Tarifs (25cl/50cl/100cl), Mode facturation, Coordonnées
  - Import/Export Excel
- **Sauvegarde & Restauration**:
  - Export JSON complet de toutes les données
  - Import depuis un fichier JSON, avec bilan à confirmer
  - Résolution des conflits de synchronisation, champ par champ

## Installation et configuration

### Lancer en local

Depuis la racine du dépôt, démarrez un serveur HTTP local.

```sh
python -m http.server 8000 --bind 127.0.0.1
```

Ouvrez l’[application locale](http://127.0.0.1:8000/) et connectez-vous avec le mot de passe habituel de ThéCol Gestion. Firebase est embarqué dans `vendor/firebase/` ; le navigateur doit pouvoir joindre les serveurs Firebase (`*.googleapis.com`) pour se connecter, et `cdn.sheetjs.com` et `cdnjs.cloudflare.com` pour les exports. Les modèles Excel viennent de Firestore (Paramètres, « Modèles Excel »).

### Configuration Firebase

L’application utilise **Firebase Auth Email/Password** avec un compte technique fixe `gestion@thecol.ch`. L’utilisateur saisit le mot de passe sur l’écran de verrouillage. Ce mot de passe doit rester hors du dépôt. La session est conservée dans le navigateur via `browserLocalPersistence`.

Configuration à faire une fois dans la console Firebase (procédure complète dans `SPEC.md` §7) :

1. Activer **Email/Password** dans Authentication > Sign-in method et désactiver l’inscription libre.
2. Créer l’utilisateur `gestion@thecol.ch` avec un mot de passe fort et relever son UID.
3. Copier [`firestore.rules`](firestore.rules), remplacer `UID_DU_COMPTE_TECHNIQUE` par cet UID, puis publier les règles dans la console. Le dépôt ne les déploie pas automatiquement.
4. **(Recommandé)** Activer **App Check**.

Les règles limitent l’accès aux quinze tables V11 (`tables/{table}/records`), aux journaux de corrections (`auditJournals`, en ajout seul) et aux métadonnées de synchronisation (`syncMeta`). L’ancien format `data/{table}` n’est plus lisible.

### Build mobile (Android / iOS)

L’application web est emballée via **Capacitor 8**. Le code source reste à la racine ; `www/` est généré par `npm run sync`.

- **APK debug** : `npm ci && npm run sync && cd android && .\gradlew.bat assembleDebug`
- **APK signé** : pousser un tag `vX.Y[.Z]` ; le workflow `.github/workflows/android-release.yml` compile l’APK et l’attache à la release.
- **App ID** : `ch.thecol.gestion`
- Voir `MOBILE.md` pour les instructions complètes (prérequis, release, iOS).

## Structure du projet

| Fichier | Rôle |
|---------|------|
| `index.html` | Structure HTML, conteneurs modals/toasts, écran de connexion, initialisation de Firebase (App + Auth + Firestore) |
| `app-core.js`, `app-ui.js` | Règles et utilitaires communs ; navigation, fenêtres, raccourcis et composants partagés |
| `app-sync-local.js`, `app-db.js`, `app-sync-envoi.js`, `app-sync.js` | Configuration Firebase et file hors ligne ; stockage local et numérotation ; envoi et réception de la synchronisation V11 |
| `app-dashboard.js`, `app-jumeau-*.js`, `app-jumeau.js` | Tableau de bord ; Atelier 3D (modèle, moteur, atelier, interface) |
| `app-recherche.js`, `app-stock.js`, `app-historique.js`, `app-tracabilite.js` | Recherche et suggestions ; stock ; historique des mouvements ; traçabilité et rappel |
| `app-commandes.js`, `app-commandes-livraison.js`, `app-livraisons.js`, `app-bl-export.js`, `app-factures.js` | Commandes ; livraison d’une commande ; BL ; export PDF et Excel des BL ; factures |
| `app-production.js`, `app-hygiene.js`, `app-inventaire.js`, `app-inventaire-excel.js` | Production ; hygiène ; inventaire ; inventaire comptable Excel |
| `app-modeles.js` | Modèles Excel (BL, facture, comptabilité) rangés dans Firestore : lecture, copie de l’appareil, import |
| `app-pointage.js`, `app-pointage-import.js`, `app-parametres.js`, `app-recettes-excel.js`, `app-sauvegardes.js`, `app-reinitialisation.js` | Pointage ; import Excel des heures ; paramètres ; import et export Excel des recettes ; sauvegarde et restauration |
| `app-compta.js`, `app-compta-saisie.js`, `app-compta-excel.js` | Comptabilité : vues ; saisie et exercices ; import et export Excel |
| `app.js` | Démarrage, authentification et cycle de vie de la session (chargé en dernier) |
| `tests/` | Tests Node et instantanés (`npm test`) |
| `eslint.config.mjs` | Configuration ESLint (`npm run lint`) |
| `styles.css` | Styles, variables de thème, responsive, écran de connexion |
| `firestore.rules` | Modèle des règles Firestore à publier dans la console |
| `icons/` | Icônes de l’application et images du BL (`icons/bl-template/`) |
| `vendor/three/` | Three.js 0.185.1 (MIT) pour l’Atelier 3D |
| `vendor/fonts/` | Police Carlito du BL PDF et police Roboto de l’application mobile |
| `scripts/copy-web.js` | Copie les fichiers racine vers `www/` pour Capacitor |
| `capacitor.config.json` | Configuration Capacitor (appId, webDir) |
| `android/` `ios/` | Projets natifs Capacitor 8 |
| `www/` | Généré par `npm run sync` (ignoré par Git) |
| `SPEC.md` | Schémas de données et spécifications |
| `MOBILE.md` | Instructions de build mobile |
| `CLAUDE.md`, `AGENTS.md` | Consignes pour les assistants de code |

Les scripts `app-*.js` sont chargés dans l’ordre indiqué dans `index.html`, et `app.js` en dernier.

## Technologies

- HTML5, CSS3, JavaScript sans framework ni build
- Stockage local (localStorage) et synchronisation Firebase Firestore, authentification Firebase Auth
- Three.js (Atelier 3D), SheetJS (Excel), jsPDF (PDF), JSZip
- Capacitor 8 (Android, iOS)
- Hébergement : GitHub Pages

## Sauvegarde

Pour sauvegarder vos données:
1. Allez dans **Paramètres** → **Sauvegarde & Restauration**
2. Cliquez sur **"Sauvegarder tout (JSON)"**
3. Sur un ordinateur avec Chrome ou Edge, **« Choisir un dossier »** : il reçoit ensuite une copie par semaine. Si le navigateur redemande l’accès au dossier, choisissez « Autoriser à chaque visite ».

Pour restaurer:
1. Cliquez sur **"Restaurer depuis JSON"**
2. Sélectionnez votre fichier de sauvegarde
3. Vérifiez le bilan affiché (ajouts, modifications, suppressions par table) puis confirmez. La restauration remplace les données sur **tous les appareils** ; une sauvegarde de l'état actuel est téléchargée juste avant.

Si un conflit de synchronisation est signalé, ouvrez-le dans **Paramètres** → **Sauvegarde & Restauration** et choisissez, champ par champ, la saisie locale ou la valeur du serveur.

## Validation

```bash
npm install
npm run verifier     # ESLint puis tous les tests
npm run test:maj     # régénère les instantanés après un changement visible voulu
npm run revisions    # met à jour ?v= et rev= des scripts et de styles.css dans index.html
```

Les tests chargent les vrais scripts de l’app dans Node avec un jeu de données de référence (`tests/donnees.js`) et l’heure figée au 15.06.2026. Ils comparent les calculs, chaque page et les fenêtres principales à leurs instantanés (`tests/instantanes/`) : un refactoring les laisse identiques, un changement voulu se relit dans leur diff. GitHub Actions lance ESLint et les tests à chaque push et pull request (`.github/workflows/qualite.yml`), et compile l’APK à chaque tag. Les parcours (`tests/parcours.test.js`) jouent les gestes de l’utilisateur sur un Firestore simulé en mémoire et comparent les écritures envoyées, les changements locaux, la file d’attente et les messages ; les exports (`tests/exports.test.js`) comparent le contenu des fichiers Excel et PDF produits. Restent à vérifier à la main : la connexion et le démarrage de Firebase, les écouteurs en direct, la migration V11, l’import du classeur comptable, l’Atelier 3D et les exports ouverts dans le vrai Excel.

## Historique des versions

### Nouveautés v14.0

#### Hygiène

Les contrôles des fiches d’autocontrôle se saisissent dans l’app, cuve par cuve, pendant la production.

- **Confirmer** dans le Planning de l’atelier (page Production) fige les cuves et casseroles du plan. Les contrôles se saisissent ensuite dans la page **Hygiène** : une carte par récipient, avec les contrôles dans l’ordre du procédé : contenu de la cuve (≥ 95 °C), tête de bouteille (≥ 75 °C), pH (≤ 4,4) et nettoyage de la cuve. Viennent ensuite le lave-vaisselle (≥ 50 °C avant, au milieu et à la fin), le sol et la température de la pièce (< 25 °C, une fois par semaine).
- Chaque mesure est enregistrée avec la date et la personne choisie. Une valeur hors limite est signalée et se reprend avec « Nouvelle mesure », qui s’ajoute sans effacer l’ancienne.
- **Reconfirmer** met les cuves à jour si le plan change et garde celles déjà contrôlées. **Terminer** clôt la production.
- La page **Production** a trois onglets : **Commandes**, **Manuel** et **Journal** (le journal des productions). Elle ne montre plus les tuiles de chiffres ni le bloc « À traiter » : le plan commence directement par les commandes à couvrir.
- **Moins de texte** : plus de tuile Équipe au tableau de bord, ni de phrases de conseil ou d’explication dans les états vides et les fenêtres (« Ajoute-en une ci-dessus », « Pas de pointage aujourd’hui », « Glissez un récipient… », notes sous les prix d’achat, etc.).
- La page **Hygiène** a trois onglets : **Productions** (les contrôles en cours), **Historique** (les productions contrôlées, avec le détail et le lot produit) et **Fiches de contrôle** (les 7 fiches de contrôle avec les mêmes titres que les modèles Word, pour un mois ou une année, exportables en Excel).

#### Atelier 3D

Le « jumeau numérique » s’appelle désormais **Atelier 3D**.

- L’entrepôt ne montre que les bouteilles réellement en stock : plus d’emplacements hachurés ni de badges de manque (ce qui reste à produire se lit en Production).
- La chambre froide a sept étagères, toujours en place.
- Les bouteilles vides sont sur trois palettes dans la préparation, une par taille (25 cl, 50 cl, 1 L). Un article compté en pièces montre autant de bouteilles que le stock ; la taille est déduite du nom de l’article (25, 50, 1L).
- Les caisses sont des IFCO 60 × 40 : 50 bouteilles de 25 cl, 40 de 50 cl ou 16 de 1 L.
- Vue éloignée : plus de scintillement des sols ni d’ombres d’arbres coupées.

#### Prix d’achat et marge

L’inventaire enregistre les prix d’achat des consommables, avec un prix facultatif par lot fournisseur. Production affiche le coût matières par bouteille et les détails d’une commande affichent la marge sur matières. Dans le formulaire de commande, les formats sont triés par contenance croissante.

#### Refactorisation interne

Le JavaScript est réparti en 15 scripts (`app.js` et 14 `app-*.js`). `app.js` contient la comptabilité et gère le démarrage et la session. Le pointage, le stock et le jumeau 3D ont chacun leur fichier.

- Le tableau de bord et le pointage annuel partagent le rendu des histogrammes et des indicateurs.
- La saisie manuelle et l’import Excel partagent le contrôle des chevauchements, y compris pour les plages de nuit. L’import continue de sauter les doublons et les plages en conflit.
- Le rappel de lot réutilise les tables déjà lues pour les différents formats. Dans le scénario testé avec deux formats, il passe de 15 à 5 lectures locales.
- Les deux modales BL partagent le calcul de traçabilité. Le PDF, l’Excel du BL et la sauvegarde JSON partagent la fonction de téléchargement.

### Nouveautés v13.6

Comptabilité dans l'app, sur le modèle du classeur Excel « Comptabilité SàRL » : mêmes comptes, même journal, mêmes bilans.

- **📒 Journal** — Les écritures en partie double (date, débit, crédit, libellé, montant CHF / EUR), numérotées comme les lignes du classeur : le n° d'écriture reste le n° de facture. Recherche par n°, montant, libellé ou compte, filtres par compte et par mois.
- **📊 Grand livre, Bilan, Résultat** — Le détail de chaque compte avec son solde ; le bilan et le compte de résultat présentés comme dans le classeur (actifs à gauche, passifs à droite, perte ou bénéfice, totaux égaux), en ouverture ou en clôture.
- **📈 Statistiques** — Ventes, charges, résultat, trésorerie, factures ouvertes et délai moyen de paiement des clients ; graphique mois par mois (ventes, charges, résultat, trésorerie) ; charges par compte, ventes par mode de paiement, factures par client.
- **🧾 Créances et dettes** — Les factures clients et les dettes ouvertes, comme les feuilles Créance-client et Dette fournisseur. « Encaisser » ou « Payer » crée l'écriture « X paye la facture N du jj.mm » et ferme la pièce ; une facture en retard est signalée.
- **📥 Import Excel** — Le classeur s'importe tel quel (plan comptable, bilan d'ouverture, journal, créances, dettes) ; un réimport n'ajoute que les nouvelles écritures.
- **📤 Export Excel** — Le même classeur, avec ses formules et ses mises en forme, prêt à être complété dans Excel ou transmis à la fiduciaire.
- **📋 Menus « ⋯ » toujours accessibles** — Partout dans l'application (tableaux courts, cartes, fenêtre de livraison), la liste d'actions s'affiche par-dessus la page, vers le haut ou le bas selon la place, sans jamais être coupée.
- **🗂️ Plan comptable et exercices** — Les 68 emplacements du plan, le bilan d'ouverture, les données de base, et un nouvel exercice qui reprend le bilan final.

### Nouveautés v13.3

Refonte du pointage, pensée pour remplir ses heures après le travail.

- **🗓️ Semaine** — Un tableau personnes × jours avec le total de chacun et de l'équipe. Touchez une case pour saisir ou corriger la journée ; les jours à venir ne sont pas saisissables. En dessous, les plages de la semaine jour par jour, dans un bloc repliable, avec Modifier et Supprimer dans le menu ⋯.
- **✍️ Une journée en une fois** — La fenêtre « Heures de travail » montre toutes les plages d'une personne pour un jour (ex. 08:30–12:00 et 13:00–17:15), avec la pause et une note facultatives, la durée de chaque plage et le total. Entrée enregistre ; l'employé choisi est retenu sur l'appareil.
- **🛡️ Contrôles** — Une plage qui en chevauche une autre (y compris une plage de nuit de la veille), une pause plus longue que la plage ou un jour à venir sont refusés avec un message clair. L'enregistrement ne touche qu'à la journée ouverte : une saisie faite entre-temps sur un autre appareil n'est pas effacée.
- **📅 Mois** — Heures, journées travaillées, moyenne et cumul depuis janvier par personne, bande des jours et détail des journées. **Exporter Excel** remplace le CSV : synthèse et détail du mois, heures en h:mm et en décimal.
- **⏱️ En direct, toujours possible** — « Pointer maintenant », le tableau de bord, le jumeau et la palette pointent l'arrivée et le départ. Une plage restée ouverte plus de 16 h devient un départ oublié, signalé par un « ! » dans le tableau de la semaine et dans les priorités du tableau de bord, au lieu de bloquer l'arrivée du lendemain.
- **👤 Employés** — Modifier un employé ne perd plus les champs que le formulaire n'affiche pas, et ne recrée plus un employé supprimé sur un autre appareil.
- **🧹 Interface épurée** — Plus aucun texte d'aide dans l'application : les phrases grises sous les tableaux (Stock, Production, Pointage), les notes sous les champs (lots, inventaire, clients, paramètres), la légende du graphique du tableau de bord, l'aide aux gestes et les descriptions du menu Qualité du jumeau 3D disparaissent.

### Nouveautés v13.1

- Synchronisation : les modifications sur des champs distincts sont fusionnées ; un appareil ancien ne recrée plus automatiquement un lot supprimé à distance. Les conflits ambigus sont conservés dans la sauvegarde JSON pour vérification.
- Numéros de commandes et de BL attribués par transaction cloud, avec réessais idempotents et conservation des numéros historiques. Une connexion est nécessaire pour créer ces documents ; tous les appareils doivent recharger cette version.
- Import JSON validé avant confirmation et écriture ; contenances, unités et quantités affichées comme texte.
- Pointage de nuit, validation des pauses et export des archives selon les filtres affichés corrigés, en conservant les évolutions v13.0.

### Nouveautés v13.0

Attribution des bouteilles aux commandes.

- **🎯 Une seule règle** — Les commandes « produite » d'abord, puis « en attente », par date de livraison ; chacune prend les lots vendables à sa date, assez longs pour le client, la DLV la plus proche d'abord. La page Stock (réservé, « Prévu pour » sur chaque lot), la livraison, « ✓ Stock », le planificateur et le jumeau suivent tous cette règle.
- **🚚 Livraison pré-remplie** — La fenêtre « Livrer » propose déjà les lots, avec leur DLV et les jours restants, sans toucher aux bouteilles prévues pour d'autres commandes (signalées si on les prend). Tout reste modifiable.
- **⏳ Durée de vie minimale par client** — Nouveau champ de la fiche client : les lots dont la DLV arrive trop tôt ne lui sont pas proposés.
- **✂️ Livraison partielle** — S'il manque des bouteilles, on livre ce qui est prêt et le reste devient un reliquat (#00048-2, « en attente »), créé dans la même transaction.
- **🎁 Bouteilles en plus** — Dans les menus ⋯ : ajouter des bouteilles sur une ligne ou un article hors commande, facturées ou offertes (les offertes sont tracées mais hors montant).
- **✅ Contrôle avant « produite »** — « Marquer produite » prévient s'il manque des bouteilles libres pour la commande.
- **🛡️ Fiche client** — L'enregistrement ne perd plus les champs que le formulaire n'affiche pas (client ponctuel, e-mail…).

### Nouveautés v12.9

Nouvelle page Inventaire et suivi des lots d'ingrédients.

- **🛒 À commander** — La liste de courses : chaque article qui, après la production prévue par les commandes, passe sous son seuil (ou manque), avec la quantité à commander arrondie au-dessus. Elle signale aussi ce qui fausse le calcul (arôme sans recette, ingrédient absent). « Copier la liste » pour l'envoyer à un fournisseur.
- **🌿 Ingrédients suivis par lot** — À la réception, on saisit le n° de lot du fournisseur (obligatoire), et si on veut le fournisseur et la date limite. La production consomme d'abord le stock sans n° de lot (antérieur au suivi), puis le lot dont la date limite arrive en premier, et note quels lots ont servi.
- **🔗 Traçabilité dans les deux sens** — Tracer et Rappel du lot (et leur export Excel) montrent les lots d'ingrédients utilisés ; la fenêtre d'un ingrédient montre, pour chaque lot, les lots de bouteilles produits avec, et « Rappel fournisseur » retrouve où ils sont partis.
- **📋 Listes claires** — Ingrédients, contenants (bouteilles, bouchons) et équipement (replié) en listes séparées : stock, seuil, consommation prévue et reste après production, avec une barre par rapport au seuil. Les tuiles de comptage et les boutons ±1 disparaissent.
- **✏️ Ajuster** — Réception, recomptage ou sortie avec aperçu du résultat ; un ingrédient se corrige lot par lot, et un lot périmé ou perdu se retire. La modification d'un article ne touche plus à sa quantité ni à ses lots.
- **🛡️ Plus de doublons** — Un inventaire vide n'est plus rempli automatiquement à l'affichage (cela créait des doublons sur un appareil neuf) : un bouton « Créer les articles de base » le fait sur demande. Un nom déjà utilisé est refusé.

### Nouveautés v12.8

Fondations communes à toutes les pages : une interface plus calme et plus lisible, surtout sur téléphone.

- **🧭 Un seul titre par page** — Le titre est celui de la barre du haut (Stock, Production, Historique…) ; les pages n'affichent plus de grand titre ni de carte qui le répète, seulement une barre d'outils : onglets ou mode à gauche, actions à droite.
- **⋯ Suppressions rangées** — Paramètres (employés, arômes, formats, recettes, clients), Inventaire, Livraisons et pointages non clôturés : « Supprimer » passe dans le menu ⋯ de la ligne, comme sur la page Stock. Les exports et l'effacement des clients sans commande sont dans le menu ⋯ des clients. Le rouge est réservé aux confirmations.
- **🏷️ Moins de bruit** — L'étiquette « Actif » n'apparaît plus ; seuls les éléments inactifs (ou ponctuels) sont signalés.
- **👆 Cibles tactiles** — Sur téléphone et écran tactile, boutons, onglets, filtres et champs font au moins 40 px.
- **🔤 Lisibilité** — Plus aucun texte sous 11 px ni libellé en majuscules (sauf le logo, le badge « LIVE » et le jumeau 3D).
- **📦 Inventaire** — L'alerte de seuil s'affiche dans la carte de l'article (elle occupait une case vide de la grille) ; Modifier et Supprimer passent dans le menu ⋯ ; la section Équipement dépliée garde sa grille.
- **🔎 Recherche** — Livraisons et Inventaire : même recherche que Stock et Historique (pas d'interruption du clavier prédictif, curseur conservé).

### Nouveautés v12.7

Refonte de la page Stock : ce qui est libre, ce qui est promis, ce qui doit partir vite.

- **🚨 À traiter** — Un bandeau qui n'apparaît que s'il y a quelque chose à faire : lots à écouler d'abord (DLV dans 7 jours ou moins), bouteilles à produire pour les commandes, lots hors vente, lots dont l'arôme ou le format est absent des Paramètres.
- **📊 Disponible à la vente** — Un tableau arôme × format : les bouteilles libres en grand, puis les réservées, les « à produire » et un signal « DLV proche ». Les commandes ouvertes réservent le stock par date de livraison, les « produite » d'abord (même règle que « ✓ Stock ») ; cette réservation est une prévision, on choisit toujours les lots à la livraison. Une case filtre les lots.
- **📦 Lots vendables** — Groupés par arôme × format et triés par DLV (le premier à sortir est signalé), avec les commandes qui réservent ce stock et ce qui manque. « Sortie » reste à portée de main ; Tracer, Modifier et Supprimer passent dans le menu « ⋯ ».
- **🚫 Hors vente** — Les lots expirés, invendables, bloqués ou à quantité invalide sont rangés à part, avec l'action qui convient (Sortir, Rappel, Modifier).
- **⚠️ Sortie de stock** — La fenêtre indique les bouteilles libres de l'arôme × format et prévient quand une sortie entame le stock réservé aux commandes ; l'enregistrement demande alors une confirmation.
- **🔎 Recherche** — Stock et Historique : on peut de nouveau taper des espaces et des majuscules, la recherche ignore les accents et ne perturbe plus le clavier prédictif du téléphone.
- **🔤 Noms d'arôme** — Le stock compare les noms sans tenir compte de la casse ni des accents : un lot « hibiscus » compte dans « Hibiscus ».

### Nouveautés v12.6

Refonte du tableau de bord : un cockpit du jour, puis les chiffres et tendances.

- **🎯 Cockpit du jour** — Un en-tête qui résume la journée, des raccourcis (+ Commande, + Lot, Pointage) et quatre tuiles cliquables : à produire, livraisons sous 7 jours, stock vendable, livré ce mois (comparé aux mêmes jours du mois précédent).
- **🚨 Priorités** — Commandes en retard ou urgentes, lots expirés, invendables ou à DLV proche, consommables sous le seuil et pointages restés ouverts, du plus critique au moins critique ; un clic ouvre directement la commande, le stock filtré, l'article ou la clôture du pointage.
- **🚚 Livraisons · 7 jours** — Les 7 prochains jours d'un coup d'œil (un jour ouvre les commandes de ce jour) et les prochaines livraisons, retards en tête.
- **🧪 Production à lancer** — Les 4 cuves et 2 casseroles de l'atelier remplies selon le plan, puis par arôme : litres, bouteilles, postes, échéance et recette manquante.
- **👥 Équipe et À faire** — Pointer l'arrivée ou le départ sans quitter le tableau de bord ; tâches avec « Effacer les terminées ».
- **📈 Chiffres & tendances** — CA ou bouteilles livrés sur 12 semaines ou 12 mois, panier moyen, bouteilles produites, meilleurs clients et ventes par arôme ; détail au survol, au toucher ou au clavier, et tableau des données.
- **🛠️ Plan de production plus juste** (aussi dans le jumeau 3D) — Les cuves vont d'abord aux arômes dont le manque est le plus proche (première livraison non couverte par le stock), et non plus à ceux de la commande la plus proche même quand elle est déjà couverte.

### Nouveautés v12.5

Jumeau 3D fluide sur téléphone :

- **📱 Économie par défaut sur téléphones et tablettes** — En Auto, tous les téléphones et tablettes démarrent en Économie (rendu direct sans occlusion ambiante) ; Standard et Haute restent disponibles dans le menu ✦. Auparavant, les iPhone et les Android récents recevaient Standard, trop lourd pour eux.
- **🔋 Plus de rendu en continu** — En Économie, les animations d'ambiance (halos qui pulsent, vapeur, lueur des plaques) sont figées : la scène n'est redessinée que si la caméra bouge ou si les données changent (avant : environ 30 images par seconde en permanence dès qu'une alerte existait). Standard les limite à 15 i/s, Haute à 30 i/s.
- **🐢 Gestes fluides** — Correction d'un bug qui doublait le nombre de rendus à chaque image tant que la caméra glissait après un geste (jusqu'à 30 rendus dans une même image, l'écran se figeait après chaque balayage). Une mise à jour des données sans changement visible ne relance plus 1 s de rendu continu.
- **Auto vraiment adaptatif** — La baisse automatique de qualité se déclenche après 1,5 s de mouvements saccadés (cumulées d'un geste à l'autre) au lieu d'exiger près de 4 s de mouvement continu, et l'Économie réduit encore la définition si besoin.
- **Interface allégée en Économie** — Plus de flou d'arrière-plan sur les boutons, indicateurs et panneaux posés sur la vue 3D (recalculé à chaque image, très coûteux sur mobile).
- **Ouverture** — Les shaders sont compilés en arrière-plan avant la première image et l'indicateur « Construction de l'atelier 3D… » reste affiché jusqu'à ce que l'atelier apparaisse.

### Nouveautés v12.4

Correctifs de l'audit du 23.10.2026 :

- **🛡️ Plus d'effacement des changements des autres appareils** — Confirmer une production malgré un avertissement d'inventaire, ou restaurer une commande, relit désormais les données après la boîte de confirmation. Auparavant, une vente ou une livraison faite sur un autre appareil pendant que la boîte était ouverte pouvait être effacée (lot livré ressuscité, vente supprimée de l'historique, commande supprimée). Une restauration de commande est annulée si la commande a changé entre-temps.
- **✓ Stock** — Les bouteilles des commandes déjà « produites » leur sont réservées : le bouton ne passe plus en « produite » une commande que seul ce stock réservé couvrirait.
- **📂 Restaurer depuis JSON** — Affiche d'abord un bilan à confirmer (ajouts, modifications, suppressions par table, appliqués sur tous les appareils) et télécharge une sauvegarde de l'état actuel avant d'écrire.
- **Clients** — « Effacer tout » devient « Effacer les clients sans commande » : les clients liés à une commande sont conservés, comme pour une suppression unitaire.
- **♻️ Backup pré-synchro retiré** — Le bouton « Restaurer le backup pré-synchro » (synchro legacy) est supprimé et l'ancienne copie locale effacée au démarrage : sa restauration repoussait des valeurs périmées vers le cloud.

### Nouveautés v12.3

- **🎨 Jumeau 3D « maquette premium », calqué sur les photos de l'atelier** — L'étage est reconstruit pièce par pièce comme une maquette d'architecte : labo de production (meubles de labo blancs à lisses vert-de-gris et clips rouges, plans en résine vert sauge, évier et robinetterie de labo, armoires hautes avec les cartons d'Einkochautomat, réfrigérateur, prises industrielles), laverie, stock, couloir, réserve avec chambre froide (évaporateur, étagères inox à clayettes, boîtes hermétiques de fruits séchés, rayonnage noir à tablettes), vestiaire-bureau et expédition avec monte-charge. Les cloisons sont coupées à hauteur d'appui ; les façades côté caméra s'abaissent automatiquement, les autres gardent leurs fenêtres à cadres bronze avec les arbres d'automne dehors. Le quai et le camion disparaissent.
- **Rendu** : ombres douces, occlusion ambiante (GTAO), arêtes adoucies, couleurs neutres, reflets de l'inox sur un environnement d'atelier (réglettes LED, baies vitrées), ciel et terrain. Toutes les matières sont générées par code (linoléum, mosaïque, faïence, crépi, inox brossé, chêne, pelouse, pavés) : aucun fichier image ajouté.
- **Objets fidèles** : cuves 25 L inox à robinet et thermostat sur la paillasse (couvercle relevé quand une production est planifiée), casseroles sur plaques à induction avec **vapeur**, bouteilles en verre au thé ambré avec étiquette ThéCol et bouchon noir dans des casiers noirs, commandes en **caisses vertes ajourées sur chariots bleus** avec bon de livraison (bouteilles visibles une fois produites), consommables rangés selon leur nature (boîtes dont le niveau suit le stock, sacs kraft, packs de bouteilles sous film, cartons de bouchons, rouleaux d'étiquettes, bidons).
- **Équipe** : mannequins en blouse, charlotte, gants bleus et tablier à la couleur de l'employé, à leur poste ; un absent est représenté par sa blouse suspendue au portant du vestiaire.
- **Indicateurs intégrés au décor** : halos d'état au sol, vrais gyrophares sur les commandes en retard ou urgentes, marquage hachuré d'un emplacement vide, étiquettes de rayon à bande d'état et voyant clignotant.
- **✦ Qualité du rendu** — Nouveau menu dans la barre du jumeau : Auto (choisie selon l'appareil), Haute, Standard ou Économie, mémorisée sur l'appareil. En Auto, la qualité baisse d'un cran si les mouvements de caméra deviennent saccadés. Les ombres ne sont recalculées que lorsque la scène change.

### Nouveautés v12.2

- **📏 Jumeau 3D à l'échelle réelle (1 unité = 1 m)** — Corrige les incohérences de proportions : une cuve de 25 L mesure maintenant Ø 34 cm (rebord à 90 cm, à hauteur du plan de travail) au lieu de 1,24 m, les casseroles de 9 L et 4 L ont leur vraie taille, les employés mesurent 1,75 m. Palettes Europe 1,20 × 0,80 m chargées de 8 casiers ou cartons par couche, bouteilles de 20 à 31 cm selon le format, bacs de 60 × 40 cm sur des rayonnages de 2 m, atelier d'environ 24 × 16 m.
- **Pièces corrigées** : les pieds des cuves touchent le fond conique (trépied), le film étirable épouse les cartons réellement présents, les gyrophares et fiches palette sont posés sur un carton ou casier existant, plus d'enseigne ni d'enrouleur encastrés dans un pilier, plus d'extincteur devant une fenêtre, essieu arrière du camion à sa place, étiquettes des plaques fixées au bandeau du plan de travail.
- **Lisibilité** : en vue rapprochée, les étiquettes des objets lointains sont masquées ; la caméra de zoom sur un objet passe au-dessus des employés postés devant.

### Nouveautés v12.1

- **🏭 Jumeau 3D fidèle à l'atelier** — La zone Production montre l'équipement réel : **4 cuves inox de 25 L** et **2 plaques à induction** avec une **casserole de 9 L** (plaque 1) et une **de 4 L** (plaque 2). La production à faire est répartie sur ces postes comme dans le planificateur (cuves de 25 L, casserole pour le reste), par ordre d'urgence ; ce qui ne rentre pas apparaît en « prochaine fournée ». Cuve planifiée = couvercle ouvert, liquide à la couleur de l'arôme et tube de niveau ; plaque planifiée = zone de chauffe allumée.
- **Modèles plus détaillés** partout : plan de travail inox (évier, balance, bocaux, planche), poste d'embouteillage, palettes Europe, casiers avec bouteilles visibles, cartons étiquetés et filmés, rayonnage avec sacs/bidons/boîtes, employés en tablier et charlotte à leur poste, vestiaire avec casiers, quais et camion détaillés, reflets réalistes de l'inox.

### Nouveautés v12.0

- **🏭 Jumeau numérique 3D (`#jumeau`, nouvelle page d'accueil)** — L'atelier est reconstruit en 3D à partir des données synchronisées, et se met à jour en temps réel (flash sur les objets modifiés depuis un autre appareil) :
  - **Production** : une cuve par arôme, remplie des litres restant à produire (commandes actives − stock vendable).
  - **Entrepôt** : une palette par arôme × format, hauteur selon le stock ; anneau rouge pulsé si lots expirés, orange si stock insuffisant, palette fantôme en cas de rupture.
  - **Expédition** : une palette par commande active (carton = en attente, film vert = produite), gyrophare sur les commandes urgentes (≤ 3 j) ou en retard.
  - **Consommables** : bacs sur étagères, niveau et couleur selon le seuil d'alerte.
  - **Équipe** : personnages présents (pointage ouvert) ou absents.
- **Interactions** : survol = info-bulle, clic = inspecteur avec actions directes (vendre/modifier un lot, marquer produite, livrer, ±1/±10 sur un consommable, pointer arrivée/départ), double-clic = zoom sur l'objet, puces de zones et indicateurs cliquables, panneau « Alertes / Objets » navigable au clavier, rotation automatique et plein écran (affichage mural).
- **⚡ Palette de commandes (Ctrl/⌘ + K)** — navigation, actions (nouvelle commande, nouveau lot, pointage…), recherche dans l'atelier 3D et dans les données.
- **⌨️ Raccourcis clavier** — `?` aide, `/` recherche, `G` puis une lettre pour changer de page, `0–5` / `←` `→` / `R` / `F` / `Échap` dans le jumeau.
- **Transitions de page** discrètes (désactivées si « réduire les animations » est actif).
- **Three.js 0.185.1** embarqué dans `vendor/three/` (chargé à la demande, fonctionne hors ligne dans l'APK) ; repli automatique sur la liste des objets si WebGL est indisponible.

### Nouveautés v11.13

- **🔀 Travail à plusieurs sans écrasement** — Les écritures Firestore ne remplacent plus l'enregistrement entier : chaque opération rejoue une **fusion à trois voies** (état serveur de référence / version locale / version distante), **champ par champ**, dans une transaction.
  - Deux personnes qui modifient des champs différents de la même commande conservent **les deux** modifications.
  - Un vrai conflit (même champ modifié différemment) est signalé par un toast et journalisé (`window.v11Debug.conflicts()`) — jamais silencieux.
  - Une suppression locale est annulée si l'enregistrement a été modifié sur un autre appareil entre-temps.
  - Les champs restés inchangés localement prennent automatiquement la valeur distante.

### Nouveautés v11.12

- **📄 Export PDF des BL : vrai fichier téléchargé** — L'export PDF ne passe plus par la fenêtre d'impression du navigateur : l'app génère et télécharge directement un fichier `BL-XXXXX_date.pdf` (même mécanisme que l'export Excel), via la bibliothèque **jsPDF 3.0.3** (CDN cdnjs avec empreinte SRI, conforme au CSP).
  - Rendu identique à la v11.11 : fonds A4 rasterisés du template + données variables aux mêmes positions mm, désormais dessinées en **vectoriel** (texte net et sélectionnable dans le PDF).
  - Les textes trop longs pour leur colonne sont automatiquement réduits au lieu d'être tronqués.
  - Les fonds de page sont chargés une seule fois puis mis en cache (`loadBLTemplateAsset`).
  - Hors-ligne : message d'erreur explicite si la bibliothèque n'est pas chargée.
  - **L'export Excel reste inchangé** et disponible en parallèle.

### Nouveautés v11.11

- **📄 PDF BL pixel-perfect avec fonds A4 rasterisés** — L'export PDF des Bulletins de Livraison (`exportBLPDF`) a été repensé pour un rendu pixel-perfect. Au lieu d'assembler 6 médias individuels (v11.10), il utilise désormais **deux fonds A4 rasterisés** extraits du template Excel :
  - `page-full.png` — fond complet de la dernière page (logo, coordonnées, titre, grille, IFCO, signature, montagne)
  - `page-continuation.png` — fond des pages de continuation
  - Les données variables (numéro BL, date, destinataire, lignes articles, caisses IFCO, marques de facturation, société cliente) sont superposées en **Calibri** aux positions exactes en mm du modèle via des `position: absolute` en CSS.
  - Les lignes articles utilisent une grille CSS avec hauteur de ligne fixe **5,29 mm**.
  - **Pagination** : 18 articles par page de continuation, **5 maximum** sur la dernière page (réduit depuis 11 pour s'aligner au template rasterisé).
  - Typographie `Calibri` pour correspondre au template Excel.
  - Pied de page « BL-XXX · Page X / N » uniquement si plusieurs pages.
  - **L'export Excel reste inchangé** et disponible en parallèle.
  - Les 6 médias individuels de v11.10 (`logo.jpeg`, `contact.png`, `title.png`, `to.jpeg`, signature, `mountain.png`) sont conservés mais ne sont plus utilisés par `exportBLPDF`.

### Nouveautés v11.10

- **📄 PDF BL fidèle au template Excel** — L'aperçu HTML A4 de l'export PDF des Bulletins de Livraison (`exportBLPDF`) a été entièrement repensé pour reproduire fidèlement la mise en page du template Excel `templates/bl_template.xlsx`. Le mécanisme reste HTML + `window.print()` (pas de conversion XLSX→PDF), mais le rendu visuel s'appuie désormais sur 6 médias extraits dans `icons/bl-template/` :
  - **Logo ThéCol** (`logo.jpeg`), **coordonnées** (`contact.png`), **titre « Bulletin de Livraison »** (`title.png`), **glyphe « À »** (`to.jpeg`), **signature**, **décor montagne** (`mountain.png`).
  - **En-tête** : logo et coordonnées à gauche ; titre, numéro BL discret, date et bloc destinataire (avec glyphe « À ») à droite.
  - **Tableau** : fond blanc, grille noire intégrale (pas de fond vert d'en-tête).
  - **IFCO et facturation** : disposition et libellés identiques au template (caisses vertes/noires livrées et retour, cases à cocher facturation).
  - **Bas de page** : société cliente, nom du signataire, image de signature et décor montagne.
  - **Pagination multi-page** conservée avec en-têtes répétés et pied de page « BL-XXX · Page X / N ».
  - **L'export Excel reste inchangé** et disponible en parallèle.

### Nouveautés v11.9

- **📄 Export PDF des Bulletins de Livraison** — Depuis la modale Préparer BL, deux boutons permettent désormais d'exporter au choix : **Exporter Excel** (inchangé) ou **Exporter PDF**. Le PDF n'est pas un fichier généré silencieusement : c'est un aperçu HTML au format A4 qui ouvre la boîte de dialogue d'impression du navigateur, permettant à l'utilisateur d'enregistrer au format PDF ou d'imprimer sur papier.
  - **Mise en page ThéCol** : logo, coordonnées client, numéro BL/date/commande, articles fusionnés et triés par arôme/format, total, caisses IFCO, mode de facturation et zones de signature.
  - **Pagination automatique** : 18 lignes maximum par page ; la dernière page limite à 11 lignes pour laisser la place aux blocs de total, IFCO, facturation et signatures. Les en-têtes (logo, numéro BL, page X/N) sont répétés sur chaque page.
  - **Notes internes** : non imprimées dans le PDF.
  - **Sans dépendance** : pas de bibliothèque externe — le PDF est généré via `window.print()` depuis une fenêtre ouverte. L'export enregistre uniquement la date locale d'export (`thecol_bl_export_dates`) et ne crée pas d'opération V11.
  - **L'export Excel reste inchangé** et disponible en parallèle.

### Nouveautés v11.8

- **🔢 Numéro de lot partagé par arôme et date** — À l'ajout manuel, les lots ayant le même arôme et la même date de production partagent un `numLot` commun, même si le format diffère. Les formats restent des enregistrements de stock distincts. En cas d'arôme+format+date strictement identiques, la quantité est fusionnée avec le lot existant. La DLV et la DLC du lot de référence sont toujours reprises ; si les dates saisies divergent, un avertissement en français est affiché.

### Nouveautés v11.7

- **🕐 Horodatage d'export BL local (navigateur)** — Les dates d'export d'un Bulletin de Livraison sont stockées dans `localStorage` sous la clé `thecol_bl_export_dates`, sans modifier le document Firestore `livraisons`. La lecture est locale d'abord, avec fallback sur l'ancien champ `dateDernierExport` pour rétrocompatibilité. L'horodatage est spécifique au navigateur et n'est pas partagé entre appareils.
- **↩️ Export BL sans opération V11** — Un export BL ne crée plus d'opération dans la file d'attente V11 (`thecol_v11_queue`), évitant toute écriture Firestore superflue et tout conflit de synchronisation.
- **🔇 Suppression de l'écho local dans le listener V11** — Le snapshot temps réel (`onSnapshot`) ne déclenche plus d'alerte de conflit si le document distant reçu est strictement identique au payload de l'opération locale en attente (self-echo). Les vrais conflits concurrents (divergence entre appareils) continuent d'être signalés normalement.

### Nouveautés v11.6

- **⏳ Rendu différé V11** — Les snapshots temps réel de Firestore diffèrent le re-rendu de `#content` lorsqu'un champ de saisie est actif (input, textarea, select). Le rendu est rejoué automatiquement au blur, sans effacer le formulaire en cours de saisie.
- **📋 Livraison : messages d'erreur distincts** — `deliverCommandeTransaction()` vérifie explicitement la session Auth active avant la transaction. Les échecs distinguent désormais session expirée / conflit de transaction (concurrence) / erreur réseau, avec des messages utilisateur en français distincts pour chaque cas.
- **🏭 Production : validation des unités** — La confirmation de production est bloquée si la conversion entre une unité de recette et l'unité d'inventaire correspondante est impossible ou incompatible. Les alertes de stock insuffisant restent confirmables (warning seulement).
- **📥 Import JSON : pré-validation + rollback** — Le fichier est intégralement validé avant toute écriture (y compris les champs `_version` V11). Si une écriture échoue pendant l'import, un rollback synchrone restaure automatiquement les tables locales et les métadonnées V11 (cache, versions, file d'attente, tables protégées) à leur état antérieur.
- **📡 Chargement legacy ignoré** — `DB.loadFromFirebase()` ne lit plus les documents `data/*` (legacy) lorsque V11 est déjà actif (`V11._isReady === true`), évitant tout écrasement involontaire des données synchronisées.

### Nouveautés v11.5

- **🔒 Démarrage sécurisé** — `startApp()` refuse de démarrer si `window.firebaseReady !== true`. Toute tentative d'accès aux données locales sans session Firebase active est bloquée (appel console, script tiers, boot précoce).
- **⬆️ Firebase SDK 12.16.0** — Mise à jour du SDK Firebase de la version 10.8.0 vers 12.16.0, appliquée dans le module inline principal ainsi que dans le chargement dynamique de secours (`app-sync.js`).
- **🔐 Intégrité des dépendances** — Les scripts JSZip et XLSX sont chargés depuis cdnjs avec attributs `integrity` (SRI) et `crossorigin=anonymous` pour prévenir les altérations.
- **🛡️ Content Security Policy** — CSP appliquée via une balise `<meta http-equiv="Content-Security-Policy">` dans `index.html`, avec `unsafe-inline` conservé à titre transitoire pour les gestionnaires inline non encore migrés vers la délégation centralisée. `unsafe-eval` est explicitement interdit.

### Nouveautés v11.4

- **BL Excel dynamique** — L'export des Bulletins de Livraison accepte désormais tous les arômes configurés (actifs ou inactifs) au lieu d'une liste statique de 8 arômes. Les lignes article sont remplies dynamiquement avec insertion de lignes supplémentaires si nécessaire, sans perte du pied de page (facturation, IFCO, société, signature).

### Nouveautés v11.3

- **Validation des restaurations JSON** — Le fichier est contrôlé dans son intégralité avant toute écriture. Un ID non conforme annule la restauration, sans modification partielle des données locales.

### Nouveautés v11.2

- **🔒 Authentification Firebase Email/Password** — L'application utilise un compte technique `gestion@thecol.ch` avec mot de passe partagé. L'email n'est jamais affiché dans l'UI ; le mot de passe est saisi via un écran de verrouillage et n'est jamais stocké dans le dépôt. Session persistée (IndexedDB). Bouton Déconnexion dans l'en-tête et dans Paramètres > Compte.
- **📦 Livraison transactionnelle** — `deliverCommandeTransaction()` exécute une transaction atomique Firestore multi-documents (commande + lots). Exige connexion réseau, session active, et file d'attente vide. Anti-double-clic intégré. En cas d'échec, aucun document n'est modifié.
- **🔧 Délégation des événements** — Tous les gestionnaires `onclick`/`onchange` interpolant des données métier ont été remplacés par des attributs `data-click`/`data-change` avec gestion centralisée. Pas d'interpolation XSS dans les chaînes d'attributs JS.
- **📅 Correction DLV** — `isLotSellable()` vérifie désormais d'abord la DLV (Date Limite de Vente) avant la DLC. Un lot avec DLV expirée est invendable même si sa DLC est encore valide.
- **❌ Stress test retiré** — `stress-test.js` n'est plus copié vers `www/` ni chargé. Il n'est plus disponible dans l'application.
- **🆔 Validation des IDs V11** — Les IDs contenant des caractères non autorisés (hors lettres, chiffres, `_`, `:`, `-`, `.`) sont bloqués à la synchronisation. Les données restent en localStorage.
- **🎨 `safeColor()`** — Nouvelle fonction de validation des couleurs hexadécimales avant interpolation dans `style` (prévient l'injection CSS).

#### Synchronisation Cloud (v11.0 — collaborative)

La synchronisation Firestore a été migrée en **v11.0** d'un modèle « document unique par table » (`data/<table>`) vers un modèle **« un document Firestore par enregistrement métier »** (`tables/<table>/records/<recordId>`).

- **Architecture :** chaque enregistrement (lot, commande, employé…) possède son propre document Firestore, avec un champ `_version` (timestamp) pour la détection de conflit.
- **Migration one-shot :** au démarrage, l'application vérifie l'état de migration dans `syncMeta/schema`. Si non migrée, elle pousse d'abord les modifications locales en attente (legacy `data/<table>`), valide l'intégrité des IDs, puis copie toutes les données vers la nouvelle structure par batches de 500. Les anciens documents `data/<table>` sont conservés intacts (legacy).
- **Verrou de migration :** un lock transactionnel (`syncMeta/migrationLock`, 30 s d'expiration) empêche deux clients de migrer simultanément. Le document contient les champs `locked` (booléen), `owner` (ID de session unique, généré par `generateId()`), `lockedAt` (ISO datetime) et `version` (11). Le champ `owner` permet la libération sécurisée du lock : seules les requêtes du même `_sessionId` peuvent le libérer ou en renouveler le bail (« lease »).
- **Opérations hors-ligne :** les modifications sont persistées dans une file d'attente localStorage (`thecol_v11_queue`) avec sémantique de fusion (upsert après delete, delete après upsert). En ligne, la file est vidée transactionnellement avec détection de conflit par `_version`.
- **Écoute temps réel :** un `onSnapshot` est attaché à chaque collection `tables/{table}/records`. Les modifications distantes sont appliquées à localStorage sans boucle de synchronisation (`DB._applyRemoteSnapshot`), et les opérations locales en attente sont ré-appliquées par-dessus. Le re-rendu est anti-rebond à 300 ms.
- **Bouton "Sync" :** après migration et authentification, `forceFirebaseSync()` vide la file, recharge tous les enregistrements depuis Firestore, redémarre les listeners et nettoie les anciens flags `dirty_tables`.
- **Fonctionnement hybride :** avant migration (ou si Firebase est indisponible), le comportement legacy (tableau complet, `dirty_tables`) reste actif. Une fois V11 activé (`V11._isReady = true`), toutes les écritures passent par la file d'attente différentielle — plus jamais de remplacement de tableau complet.
- **Débogage :** `window.v11Debug` expose `getQueue()`, `flushQueue()`, `mergeOp()`, `runMigration()`, et `status()`.
- **Authentification :** Depuis v11.2, Firebase Auth (Email/Password) est requis. `window.firebaseReady` ne devient `true` qu'après une session active. Voir `SPEC.md` §7 pour les détails de configuration.

#### Procédure : première migration v11.0

La migration est automatique au démarrage, mais **ne doit être exécutée que sur un seul appareil à la fois** :

1. Ouvrir l'application sur **un seul** appareil (bureau, mobile — le premier à démarrer avec v11.0).
2. Vérifier que la connexion Firebase est active (bouton 🔄 Sync visible dans l'en-tête après connexion).
3. La migration s'exécute automatiquement :
   - Push des tables locales modifiées vers l'ancien format `data/<table>`.
   - Validation de tous les IDs (absence d'ID vide, pas de doublon).
   - Fusion des données legacy cloud + locales (legacy sert de base).
   - Écriture par batches de 500 docs dans `tables/{table}/records/{recordId}`.
   - Marquage `syncMeta/schema` comme `ready: true`.
4. **Attendre la fin** (toast « Migration v11 terminée avec succès »). Ne pas fermer l'app pendant la migration.
5. Une fois terminée, les autres appareils peuvent se connecter : ils détecteront `syncMeta/schema.ready = true` et chargeront directement les données depuis la nouvelle structure, sans ré-exécuter la migration.
6. En cas d'échec (ID invalide, erreur batch), un toast d'erreur s'affiche. Les données locales et legacy cloud restent intactes. Corriger les données puis recharger la page (ou exécuter `window.v11Debug.runMigration()` dans la console).
