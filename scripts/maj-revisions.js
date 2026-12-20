// Met à jour, dans index.html, la version (?v=) et l'empreinte (&rev=) de chaque
// script et feuille de style : rev = 8 premiers caractères de `git hash-object`.
// Usage : npm run revisions            (garde la version de AGENTS.md)
// Le service worker met en cache les fichiers versionnés : une empreinte à jour
// garantit que chaque appareil charge le fichier modifié.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const racine = path.resolve(__dirname, '..');
const indexHtml = path.join(racine, 'index.html');

const empreinteGit = (fichier) => {
    const contenu = fs.readFileSync(path.join(racine, fichier));
    return crypto.createHash('sha1').update(`blob ${contenu.length}\0`).update(contenu).digest('hex').slice(0, 8);
};

const version = /Current Version:\*\* v([\d.]+)/.exec(fs.readFileSync(path.join(racine, 'AGENTS.md'), 'utf8'))?.[1];
if (!version) throw new Error('Version introuvable dans AGENTS.md (« **Current Version:** vX.Y »)');

const avant = fs.readFileSync(indexHtml, 'utf8');
const apres = avant.replace(/((?:src|href)=")([\w.-]+)\?v=[\d.]+&amp;rev=[0-9a-f]+"/g,
    (_, debut, fichier) => `${debut}${fichier}?v=${version}&amp;rev=${empreinteGit(fichier)}"`);
if (apres !== avant) {
    fs.writeFileSync(indexHtml, apres);
    console.log(`index.html : versions et empreintes mises à jour (v${version})`);
} else {
    console.log('index.html : déjà à jour');
}
