# Build mobile (Android / iOS)

L'appli web est emballée via **Capacitor**. `scripts/copy-web.js` copie les fichiers source de la racine, dont `app.js` et les scripts `app-*.js`, dans `www/`. Capacitor synchronise ensuite ce dossier vers les projets natifs `android/` et `ios/`.

Pour une installation propre de Capacitor, utiliser `npm ci --ignore-scripts` avec le fichier `package-lock.json` versionné. La copie vérifie les fichiers obligatoires, les modèles, les fonds de BL, les icônes, les modules 3D et l’ordre des scripts avant toute modification du répertoire de sortie.

La directive de protection contre l’intégration dans une autre page (`frame-ancestors`) nécessite un en-tête HTTP envoyé par l’hébergement. La balise de politique de contenu dans le HTML ne l’applique pas.

`npm run copy:web` génère `www/` pour vérifier la copie seule. Pour synchroniser les projets natifs, utilise `npm run sync`. Les scripts chargés par `index.html` doivent aussi figurer dans `scripts/copy-web.js`.

## Workflow de dev

1. Modifie les fichiers à la racine comme avant.
2. Synchronise vers les plateformes natives :
   ```
   npm run sync
   ```
3. Ouvre la plateforme cible :
   ```
   npm run open:android   # ouvre Android Studio
   npm run open:ios       # ouvre Xcode (Mac uniquement)
   ```

## Prérequis Android

- **Java JDK 21** (recommandé pour Capacitor 8)
- **Android Studio** (https://developer.android.com/studio) — installe automatiquement le SDK Android
- Variables d'env :
  - `JAVA_HOME` → dossier du JDK
  - `ANDROID_HOME` → typiquement `C:\Users\<toi>\AppData\Local\Android\Sdk`

### Générer un APK de debug

```
npm run sync
cd android
.\gradlew.bat assembleDebug
```

L'APK sera dans `android/app/build/outputs/apk/debug/app-debug.apk` — installable sur n'importe quel téléphone Android (autoriser "sources inconnues").

### Générer un APK de release (signé) pour le Play Store

1. Crée un keystore :
   ```
   keytool -genkey -v -keystore release.keystore -alias gestion -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Dans `android/app/build.gradle`, ajoute la config `signingConfigs.release` pointant vers le keystore.
3. Build :
   ```
   cd android
   .\gradlew.bat bundleRelease
   ```
4. Upload le `.aab` produit dans `android/app/build/outputs/bundle/release/` sur la Play Console.

## Prérequis iOS

- **Mac avec macOS** + **Xcode**. Pas possible depuis Windows.
- **Swift Package Manager**. Le projet iOS résout les dépendances dans Xcode. La synchronisation depuis Windows met aussi les chemins générés par Capacitor au format accepté par Swift.
- Compte développeur Apple (99 $/an) pour publier sur l'App Store.

Sur Mac :
```
npm run sync
npm run open:ios
```
Puis dans Xcode : Product → Archive → Distribute App.

## Notes importantes

- **localStorage fonctionne** dans Capacitor (il utilise WebView native).
- **Firebase Auth** utilise le compte technique avec la méthode Email/Password, comme sur le Web.
- **Ressources externes.** Le SDK Firebase, XLSX, JSZip et jsPDF sont chargés depuis des CDN. Une connexion est nécessaire lorsque ces ressources ne sont pas en cache.
- **Exports natifs.** Les applications utilisent Capacitor Filesystem et Share. Après `npm ci --ignore-scripts` et `npm run sync`, recompiler et réinstaller l’application pour intégrer les modules à Android ou iOS. Les PDF, les classeurs Excel et les sauvegardes JSON sont préparés dans le cache privé de l’application. Le sélecteur du système permet de choisir une destination. Sur le web, le navigateur télécharge le fichier.
- **Taille du texte.** Le module Capacitor Text Zoom fixe le zoom du texte de la WebView à 100 % au démarrage (`fixerZoomTexteNatif` dans `app.js`). Sans lui, Android applique la taille de police du système et l’interface paraît trop grande. Recompiler l’application après `npm run sync` pour l’intégrer.
- **Police.** L’application embarque Roboto (OFL, `vendor/fonts/`) : `app.js` ajoute la classe `app-native` sur `<html>` quand Capacitor tourne en natif, et `styles.css` force alors cette police. Une police personnalisée du téléphone (Samsung, Xiaomi…) ne change donc plus l’interface. Le site web garde la police du système.
- **Fichiers temporaires.** Une annulation efface le fichier du cache. Les fichiers partagés restent disponibles pour l’application destinataire. À l’export suivant, ThéCol retire de son cache les fichiers préparés depuis plus de 24 heures.
- **Confidentialité iOS.** La cible App inclut `PrivacyInfo.xcprivacy` pour l’accès aux dates des fichiers du cache par Filesystem. [Exigences de Filesystem](https://capacitorjs.com/docs/apis/filesystem#apple-privacy-manifest-requirements)
- L'**ID de l'app** est `ch.thecol.gestion` (modifiable dans `capacitor.config.json` + projets natifs).

## Vérifier les exports avant publication

Avec des données de test, exporter un BL PDF, un BL Excel et une sauvegarde JSON sur chaque plateforme. Choisir une destination locale et ouvrir chaque fichier depuis cette destination. Vérifier le nom, la quantité du BL et la lisibilité du classeur et du JSON. Pour Excel, vérifier aussi un classeur de comptabilité et un export de pointages. Annuler ensuite un partage de BL et un partage de sauvegarde préalable. La date du dernier export du BL et les données à restaurer doivent rester intactes.

## Pour mettre à jour après modif du code web

```
npm run sync
```
Puis recompile et réinstalle l’application native, ou relance Live Reload dans ton environnement de développement.
