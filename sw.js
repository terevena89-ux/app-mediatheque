// =========================================================
// Service worker : un petit « gardien » qui tourne en arrière-plan.
// Il garde une copie des fichiers de l'appli pour qu'elle s'ouvre
// même sans réseau. (Les données, elles, sont gérées par Firebase.)
// À CHAQUE NOUVELLE VERSION : changer le numéro ci-dessous.
// =========================================================
const CACHE = "mediatheque-v0.21.11";
const LIBS = "mediatheque-libs-v1";

// Fichiers de l'appli à garder dès l'installation
const FICHIERS = [
  "./", "index.html", "style.css", "app.js", "sources.js", "frise.js",
  "decouvrir.js", "outils.js", "champs-mobile.js", "notes-idees.js", "reglages-communs.js", "CHANGELOG.md", "garde-fiche.js", "excel-style.js", "firebase-config.js",
  "manifest.json", "icones/icone.svg", "icones/icone-192.png"
];
const BIBLIOTHEQUES = [
  "https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js",
  "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js",
  "https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js"
];

// Bibliothèques à version fixe : cache à part, gardé d'une version à l'autre
// (sinon elles sont effacées à chaque mise à jour et l'appli ne s'ouvre plus hors ligne juste après — audit B11).
// Changer ce nom seulement si on change de version de Firebase ou d'ExcelJS.
const LIBS_DEPART = BIBLIOTHEQUES;
const FIXES = ["www.gstatic.com", "cdnjs.cloudflare.com", "fonts.googleapis.com", "fonts.gstatic.com"];
const bonne = rep => rep && (rep.ok || rep.type === "opaque");

// IMPORTANT : GitHub autorise le téléphone à garder chaque fichier 10 minutes
// sans revérifier. On demande donc toujours au serveur (« reload » / « no-cache »).
self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: "reload" }))))
      .then(() => caches.open(LIBS)).then(c => Promise.all(LIBS_DEPART.map(u =>
        c.match(u).then(d => d || fetch(u).then(rep => bonne(rep) && c.put(u, rep))).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

// Supprime les copies des anciennes versions (sauf les bibliothèques, gardées d'une version à l'autre)
self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      // Caches shared by all my apps (same github.io origin): only delete our own prefix, else the others die offline
      .then(noms => Promise.all(noms.filter(n => n.startsWith("mediatheque-") && n !== CACHE && n !== LIBS).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Bibliothèques : versions fixes, la copie suffit.
  // Copie « opaque » refusée à une demande cors (module) : sinon page blanche.
  if (FIXES.includes(url.hostname)) {
    e.respondWith(
      caches.match(req).then(copie => (copie && !(copie.type === "opaque" && req.mode === "cors")) ? copie : fetch(req).then(rep => {
        if (bonne(rep)) { const clone = rep.clone(); caches.open(LIBS).then(c => c.put(req, clone)); }
        return rep;
      }))
    );
    return;
  }

  // Fichiers de l'appli : réseau d'abord, copie en secours.
  // Réseau faible (métro…) : au bout de 3 s on sert la copie, sinon chargement sans fin.
  // (req.url et pas req : le navigateur refuse de modifier une demande d'ouverture de page)
  if (url.origin === location.origin) {
    const reseau = fetch(req.url, { cache: "no-cache" }).then(rep => {
      if (!url.search && bonne(rep)) {
        const clone = rep.clone();
        caches.open(CACHE).then(c => c.put(req, clone));
      }
      return rep;
    });
    const copie = () => caches.match(req, { ignoreSearch: true });
    const attente = new Promise(ok => setTimeout(ok, 3000)).then(copie).then(c => c || reseau);
    e.respondWith(Promise.race([reseau, attente]).catch(() => copie().then(c => c || Response.error())));
    e.waitUntil(reseau.catch(() => {}));   // laisse le temps de ranger la réponse tardive
  }
  // Le reste (connexion Google, base de données) passe sans être touché.
});
