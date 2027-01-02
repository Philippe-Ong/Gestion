const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const www = path.join(root, 'www');

if (process.argv.includes('--spm-paths')) {
  if (process.platform === 'win32' && process.env.CAPACITOR_PLATFORM_NAME === 'ios') {
    const manifest = path.join(root, 'ios', 'App', 'CapApp-SPM', 'Package.swift');
    if (fs.existsSync(manifest)) {
      const contenu = fs.readFileSync(manifest, 'utf8');
      const portable = contenu.replace(/(\.package\(name: "[^"]+", path: ")([^"\r\n]+)"/g,
        (_, debut, chemin) => debut + chemin.replaceAll('\\', '/') + '"');
      if (portable !== contenu) fs.writeFileSync(manifest, portable);
    }
  }
  process.exit(0);
}

const FILES = [
  'index.html', 'styles.css', 'manifest.webmanifest',
  'app-core.js', 'app-sync-local.js', 'app-db.js', 'app-sync-envoi.js', 'app-sync.js', 'app-ui.js', 'app-dashboard.js', 'app-jumeau-modele.js', 'app-jumeau-moteur.js', 'app-jumeau-atelier.js', 'app-jumeau.js',
  'app-recherche.js', 'app-stock.js', 'app-historique.js', 'app-tracabilite.js', 'app-pointage.js', 'app-pointage-import.js', 'app-commandes.js', 'app-commandes-livraison.js', 'app-livraisons.js', 'app-modeles.js', 'app-bl-export.js', 'app-factures.js',
  'app-production.js', 'app-hygiene.js', 'app-inventaire.js', 'app-etiquettes.js', 'app-inventaire-excel.js', 'app-parametres.js', 'app-recettes-excel.js', 'app-sauvegardes.js', 'app-reinitialisation.js', 'app-compta.js', 'app-compta-saisie.js', 'app-compta-excel.js', 'app.js'
];
const DIRS = ['icons', 'vendor'];

const assets = [
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  ...['logo.jpeg', 'tagline.png', 'contact.png', 'title.png', 'mountain.png'].map(name => `icons/bl-template/${name}`),
  ...['logo.jpeg', 'contact.png', 'titre.jpeg'].map(name => `icons/facture-template/${name}`),
  'vendor/fonts/roboto-latin-wght-normal.woff2', 'vendor/fonts/roboto-latin-ext-wght-normal.woff2',
  'vendor/fonts/Carlito-Regular.ttf', 'vendor/fonts/LICENSE-Carlito.txt',
  ...['firebase-app', 'firebase-auth', 'firebase-firestore'].map(name => `vendor/firebase/${name}.js`),
  ...['three.core.min', 'three.module.min', 'CopyShader', 'EffectComposer', 'GTAOPass',
    'GTAOShader', 'MaskPass', 'OrbitControls', 'OutputPass', 'OutputShader', 'Pass',
    'PoissonDenoiseShader', 'RenderPass', 'ShaderPass', 'SimplexNoise'].map(name => `vendor/three/${name}.js`)
];

const missing = [...FILES, ...assets].filter(file => {
  const stat = fs.statSync(path.join(root, file), { throwIfNoEntry: false });
  return !stat?.isFile() || stat.size === 0;
});
if (missing.length) throw new Error(`Ressources absentes ou vides : ${missing.join(', ')}`);

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const scripts = [...html.matchAll(/<script\b[^>]*\bsrc=["'](?:\.\/)?(app[\w-]*\.js)(?:\?[^"']*)?["']/gi)].map(m => m[1]);
if (scripts.join('|') !== FILES.filter(file => file.endsWith('.js')).join('|')) {
  throw new Error('La liste ou l’ordre des scripts diffère entre index.html et scripts/copy-web.js');
}

fs.mkdirSync(www, { recursive: true });

// Nettoyer un éventuel stress-test.js d'une build antérieure
const oldStressTest = path.join(www, 'stress-test.js');
if (fs.existsSync(oldStressTest)) {
  fs.rmSync(oldStressTest);
  console.log('cleaned www/stress-test.js');
}

// Modèles Excel des builds d'avant la v15.5 : ils ne sont plus embarqués
fs.rmSync(path.join(www, 'templates'), { recursive: true, force: true });

for (const f of FILES) {
  const src = path.join(root, f);
  fs.copyFileSync(src, path.join(www, f));
  console.log(`copied ${f}`);
}

for (const d of DIRS) {
  const src = path.join(root, d);
  const dst = path.join(www, d);
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true });
  console.log(`copied ${d}/`);
}
