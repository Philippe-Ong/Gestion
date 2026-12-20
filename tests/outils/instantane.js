// Instantanés : la première exécution (ou MAJ_INSTANTANES=1) écrit la valeur de
// référence dans tests/instantanes/ ; les suivantes exigent une valeur identique.
// Un refactoring ne doit changer aucun instantané. Un changement voulu se relit
// dans le diff des fichiers .json / .html régénérés.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DOSSIER = path.resolve(__dirname, '..', 'instantanes');
// « npm run test:maj » (ou MAJ_INSTANTANES=1) régénère les instantanés
const MAJ = process.env.MAJ_INSTANTANES === '1' || process.env.npm_lifecycle_event === 'test:maj';

// HTML lisible dans un diff : espaces réduits, une balise ouvrante par ligne
const formaterHtml = (html) => String(html).replace(/\s+/g, ' ').replace(/ ?</g, '\n<').trim() + '\n';

const verifier = (nom, contenu) => {
    const fichier = path.join(DOSSIER, nom);
    if (MAJ || !fs.existsSync(fichier)) {
        fs.mkdirSync(path.dirname(fichier), { recursive: true });
        fs.writeFileSync(fichier, contenu);
        return;
    }
    const attendu = fs.readFileSync(fichier, 'utf8');
    assert.equal(contenu, attendu, `Instantané ${nom} différent (MAJ_INSTANTANES=1 pour le régénérer)`);
};

const instantaneJson = (nom, valeur) => verifier(`${nom}.json`, JSON.stringify(valeur, null, 1) + '\n');
const instantaneHtml = (nom, html) => verifier(`${nom}.html`, formaterHtml(html));

module.exports = { instantaneJson, instantaneHtml, formaterHtml };
