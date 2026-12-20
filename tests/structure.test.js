// Cohérence du dépôt : ordre des scripts, version et empreintes des fichiers
// cités par index.html, absence de code en ligne (CSP), gestionnaires déclarés.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chargerApp, scriptsApplication, RACINE } = require('./outils/charger');

const lire = (fichier) => fs.readFileSync(path.join(RACINE, fichier), 'utf8');
const html = lire('index.html');
const htmlSansCommentaires = html.replace(/<!--[\s\S]*?-->/g, '');
const scripts = scriptsApplication();

// Empreinte de `git hash-object` : sha1 de « blob <taille>\0<contenu> »
const empreinteGit = (fichier) => {
    const contenu = fs.readFileSync(path.join(RACINE, fichier));
    return crypto.createHash('sha1').update(`blob ${contenu.length}\0`).update(contenu).digest('hex');
};

test('scripts/copy-web.js copie les scripts de index.html dans le même ordre', () => {
    const source = lire('scripts/copy-web.js');
    const liste = source.slice(source.indexOf('const FILES = ['), source.indexOf('];', source.indexOf('const FILES = [')));
    const copies = [...liste.matchAll(/'([^']+\.js)'/g)].map(m => m[1]);
    assert.deepEqual(copies, scripts);
});

test('chaque fichier versionné de index.html porte la version et l’empreinte de son contenu', () => {
    const version = /Current Version:\*\* v([\d.]+)/.exec(lire('AGENTS.md'))[1];
    const references = [...htmlSansCommentaires.matchAll(/(?:src|href)="([\w.-]+)\?v=([\d.]+)&amp;rev=([0-9a-f]+)"/g)];
    assert.ok(references.length >= scripts.length + 1, 'styles.css et tous les scripts sont versionnés');
    for (const [, fichier, v, rev] of references) {
        assert.equal(v, version, `${fichier} : ?v=${v} au lieu de ${version}`);
        assert.equal(rev, empreinteGit(fichier).slice(0, 8), `${fichier} : rev= ne correspond pas au contenu (git hash-object)`);
    }
});

test('aucun script ni gestionnaire en ligne (CSP stricte)', () => {
    assert.doesNotMatch(htmlSansCommentaires, /<script(?![^>]*\bsrc=)[^>]*>/i, 'bloc <script> en ligne');
    const enLigne = /\son(?:click|change|input|submit|keydown|keyup|toggle|load|error|focus|blur)\s*=\s*["']/i;
    assert.doesNotMatch(htmlSansCommentaires, enLigne);
    for (const fichier of scripts) assert.doesNotMatch(lire(fichier), enLigne, fichier);
});

test('chaque data-click / data-change / data-input / data-toggle statique a son gestionnaire', () => {
    const app = chargerApp();
    const tables = { click: 'CLICK_HANDLERS', change: 'CHANGE_HANDLERS', input: 'INPUT_HANDLERS', toggle: 'TOGGLE_HANDLERS' };
    const sources = [htmlSansCommentaires, ...scripts.map(lire)].join('\n');
    const manquants = [];
    for (const [attribut, table] of Object.entries(tables)) {
        const connus = new Set(app.evaluer(`Object.keys(${table})`));
        for (const [, action] of sources.matchAll(new RegExp(`data-${attribut}="([\\w.-]+)"`, 'g'))) {
            if (!connus.has(action)) manquants.push(`data-${attribut}="${action}"`);
        }
    }
    assert.deepEqual([...new Set(manquants)], []);
});
