// Service worker du site web (v14.9) : l'application s'ouvre sans réseau.
// - La page (index.html) vient du réseau quand il répond en moins de 4 s, sinon du cache.
// - Les scripts et feuilles versionnés (?v=…&rev=…) et les bibliothèques des CDN viennent
//   du cache, puis du réseau la première fois.
// - Les autres fichiers du site (modèles Excel, images, polices, 3D, Firebase) viennent du
//   cache et sont rafraîchis en arrière-plan.
// Firestore et l'authentification (googleapis) ne passent jamais par ce cache.
// L'application Android/iOS n'enregistre pas ce service worker : ses fichiers sont embarqués.
const CACHE = 'thecol-gestion-v1';
const CDN = ['https://cdnjs.cloudflare.com/', 'https://cdn.sheetjs.com/'];
const PAGE = new URL('index.html', self.registration.scope).href;
const FICHIERS = [
    'manifest.webmanifest',
    'vendor/firebase/firebase-app.js', 'vendor/firebase/firebase-auth.js', 'vendor/firebase/firebase-firestore.js',
    'templates/bl_template.xlsx', 'templates/compta_template.xlsx', 'templates/facture_template.xlsx',
    'icons/icon-192.png', 'icons/icon-512.png',
    ...['logo.jpeg', 'tagline.png', 'contact.png', 'title.png', 'signature.png', 'mountain.png'].map(n => `icons/bl-template/${n}`),
    ...['logo.jpeg', 'contact.png', 'titre.jpeg'].map(n => `icons/facture-template/${n}`),
    'vendor/fonts/Carlito-Regular.ttf'
].map(chemin => new URL(chemin, self.registration.scope).href);

const estCdn = url => CDN.some(prefixe => url.startsWith(prefixe));
const estVersionne = url => /[?&]rev=/.test(url);

// Scripts et feuilles cités par la page (même origine et CDN)
const ressourcesDeLaPage = (html) => {
    const sansCommentaires = html.replace(/<!--[\s\S]*?-->/g, '');
    const urls = new Set();
    for (const m of sansCommentaires.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["']/gi)) {
        const url = new URL(m[1].replace(/&amp;/g, '&'), PAGE).href;
        if (url.startsWith(self.registration.scope) || estCdn(url)) urls.add(url);
    }
    return [...urls];
};

const requete = url => (estCdn(url) ? new Request(url, { mode: 'cors', credentials: 'omit' }) : new Request(url, { cache: 'reload' }));

const mettreEnCache = async (cache, urls) => {
    await Promise.all(urls.map(async url => {
        try {
            const reponse = await fetch(requete(url));
            if (reponse.ok) await cache.put(url, reponse);
        } catch (e) {
            // Fichier indisponible pour l'instant : il sera mis en cache à sa première utilisation
        }
    }));
};

// Garde la nouvelle page et ses ressources ; retire les anciennes versions des scripts
const majPage = async (cache, reponse) => {
    const html = await reponse.clone().text();
    await cache.put(PAGE, reponse.clone());
    const actuelles = ressourcesDeLaPage(html);
    const manquantes = [];
    for (const url of actuelles) if (!(await cache.match(url))) manquantes.push(url);
    await mettreEnCache(cache, manquantes);
    const gardees = new Set(actuelles);
    for (const req of await cache.keys()) {
        if (estVersionne(req.url) && req.url.startsWith(self.registration.scope) && !gardees.has(req.url)) await cache.delete(req);
    }
};

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        try {
            const reponse = await fetch(new Request(PAGE, { cache: 'reload' }));
            if (reponse.ok) await majPage(cache, reponse);
        } catch (e) {
            // Hors ligne pendant l'installation : la page sera mise en cache à la prochaine ouverture
        }
        await mettreEnCache(cache, FICHIERS);
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        for (const nom of await caches.keys()) if (nom !== CACHE) await caches.delete(nom);
        await self.clients.claim();
    })());
});

const pageReseauPuisCache = async (event) => {
    const cache = await caches.open(CACHE);
    const reseau = fetch(event.request).then(reponse => {
        if (reponse.ok) event.waitUntil(majPage(cache, reponse.clone()).catch(() => {}));
        return reponse;
    });
    let delai;
    const attente = new Promise(resolve => { delai = setTimeout(resolve, 4000); });
    try {
        const reponse = await Promise.race([reseau, attente]);
        if (reponse) return reponse;
    } catch (e) {
        // Réseau absent : page du cache
    } finally {
        clearTimeout(delai);
    }
    const enCache = await cache.match(PAGE);
    if (enCache) {
        event.waitUntil(reseau.catch(() => {}));
        return enCache;
    }
    return reseau;
};

const cachePuisReseau = async (request, rafraichir) => {
    const cache = await caches.open(CACHE);
    const enCache = await cache.match(request.url);
    const reseau = fetch(estCdn(request.url) ? requete(request.url) : request).then(async reponse => {
        if (reponse.ok) await cache.put(request.url, reponse.clone());
        return reponse;
    });
    if (enCache) {
        if (rafraichir) reseau.catch(() => {});
        return enCache;
    }
    return reseau;
};

self.addEventListener('fetch', event => {
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = request.url;
    const page = request.mode === 'navigate' || url.split(/[?#]/)[0] === PAGE || url.split(/[?#]/)[0] === self.registration.scope;
    if (url.startsWith(self.registration.scope)) {
        if (page) event.respondWith(pageReseauPuisCache(event));
        else if (!url.endsWith('/sw.js')) event.respondWith(cachePuisReseau(request, !estVersionne(url)));
    } else if (estCdn(url)) {
        event.respondWith(cachePuisReseau(request, false));
    }
});
