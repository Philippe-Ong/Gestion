// ESLint (npm run lint). Les scripts de l'app sont des scripts classiques qui
// partagent leur portée globale : les noms déclarés au premier niveau d'un
// fichier app*.js (et les window.x = …) sont des globales connues des autres.
import fs from 'node:fs';
import js from '@eslint/js';
import globals from 'globals';

const globalesApplication = () => {
    const noms = {};
    for (const fichier of fs.readdirSync('.').filter(f => /^app[\w-]*\.js$/.test(f))) {
        const source = fs.readFileSync(fichier, 'utf8');
        for (const m of source.matchAll(/^(?:async\s+)?(?:const|let|var|function\*?|class)\s+([A-Za-z_$][\w$]*)/gm)) noms[m[1]] = 'writable';
        for (const m of source.matchAll(/\bwindow\.([A-Za-z_$][\w$]*)\s*=[^=]/g)) noms[m[1]] = 'writable';
    }
    return noms;
};

const regles = {
    'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', vars: 'local', ignoreRestSiblings: true }],
    'no-empty': ['error', { allowEmptyCatch: true }],
    eqeqeq: ['error', 'smart'],
    'no-var': 'error'
};
// prefer-const ne voit pas les réaffectations faites dans un autre fichier : une
// variable globale `let` lui semblerait constante. Réservée aux tests et scripts.
const reglesNode = { ...regles, 'prefer-const': ['error', { destructuring: 'all' }] };

export default [
    { ignores: ['www/**', 'android/**', 'ios/**', 'vendor/**', 'node_modules/**'] },
    js.configs.recommended,
    {
        files: ['app*.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'script',
            globals: {
                ...globals.browser,
                ...globalesApplication(),
                // Bibliothèques chargées par index.html (CDN) ou par l'app native
                XLSX: 'readonly', JSZip: 'readonly', jspdf: 'readonly', Capacitor: 'readonly'
            }
        },
        rules: { ...regles, 'no-redeclare': 'off' }
    },
    {
        files: ['sw.js'],
        languageOptions: { ecmaVersion: 2024, sourceType: 'script', globals: globals.serviceworker },
        rules: regles
    },
    {
        files: ['tests/**/*.js', 'scripts/**/*.js'],
        languageOptions: { ecmaVersion: 2024, sourceType: 'commonjs', globals: globals.node },
        rules: reglesNode
    }
];
