// Modèles Excel fictifs (tests/modeles) : client, signature et coordonnées inventés,
// même structure que les vrais. `enregistrerModeles` les range dans le Firestore en
// mémoire, `brancherIndexedDB` donne à l'app une copie d'appareil en mémoire.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Timestamp } = require('./firestore');

const DOSSIER = path.resolve(__dirname, '..', 'modeles');
const MODELES = ['bl', 'facture', 'compta'];
const cheminModele = (cle) => `syncMeta/mouvement-modele-${cle}`;
const lireModele = (cle) => fs.readFileSync(path.join(DOSSIER, `${cle}.xlsx`));

const enregistrerModeles = (s, cles = MODELES) => {
    for (const cle of cles) {
        s.firestore.ecrire(cheminModele(cle), {
            contenu: lireModele(cle).toString('base64'), updatedAt: Timestamp.fromMillis(s.ctx.Date.now())
        });
    }
};

const brancherIndexedDB = (ctx) => {
    const bases = new Map();
    const plusTard = (demande, type, avant) => setTimeout(() => { avant?.(); demande[type]?.(); }, 0);
    ctx.indexedDB = {
        open(nom) {
            const demande = {};
            plusTard(demande, 'onsuccess', () => {
                const neuve = !bases.has(nom);
                if (neuve) bases.set(nom, new Map());
                const donnees = bases.get(nom);
                demande.result = {
                    createObjectStore() {}, close() {},
                    transaction() {
                        const tx = {
                            objectStore: () => ({
                                get: (cle) => ({ result: donnees.get(cle) }),
                                put: (valeur, cle) => { donnees.set(cle, structuredClone(valeur)); return { result: cle }; }
                            })
                        };
                        plusTard(tx, 'oncomplete');
                        return tx;
                    }
                };
                if (neuve) demande.onupgradeneeded?.();
            });
            return demande;
        },
        deleteDatabase(nom) {
            const demande = {};
            plusTard(demande, 'onsuccess', () => bases.delete(nom));
            return demande;
        }
    };
    return bases;
};

module.exports = { MODELES, cheminModele, lireModele, enregistrerModeles, brancherIndexedDB };
