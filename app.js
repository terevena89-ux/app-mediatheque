// =========================================================
// Médiathèque — le « cerveau » de l'appli.
// Plan du fichier :
//   1. Réglages de base, mots, petits outils
//   2. Les données (une fiche = un jeu, un film, une série ou un livre)
//   3. Stockage (Firebase, ou mode démo local)
//   4. Navigation (adresses #…, téléphone / PC)
//   5. Affichage : barre de gauche, en-tête, outils, listes, tableau, frise
//   6. La fiche (panneau à droite sur PC, fenêtre du bas sur téléphone)
//   7. Fenêtres : Ajouter, Modifier, Réglages, Thème, Supports
//   8. Gestes et animations (glisser entre les pages, menu du titre…)
//   9. Clics, saisie, clavier
//  10. Export / import Excel
//  11. Démarrage
// =========================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, onSnapshot, setDoc, updateDoc, writeBatch, serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { simplifier, echapper, titreNu } from "./outils.js";
import { chargerExcelJS, ajouterFeuille, telechargerClasseur, lireClasseur, lireFeuille } from "./excel-style.js";
import { chercherEnLigne, chercherAffiches, voirAussi, copierImage, reduireFichier, dateDeSortie, sortieFrance, saisonsTVmaze } from "./sources.js";
import { dessinerFrise } from "./frise.js";
import { CATEGORIES } from "./decouvrir.js";

// ---------- 1. Réglages de base, mots, petits outils ----------

const VERSION = "v0.21.12";
const NOM_APPLI = "app-mediatheque";   // nom du dossier dans Firestore et des fichiers Excel

// Ordre de départ ; trié sur place par ordonnerTypes() (Réglages › Affichage › Ordre des types)
const TYPES = [
  { id: "film", nom: "Films", un: "Film" },
  { id: "serie", nom: "Séries", un: "Série" },
  { id: "jeu", nom: "Jeux", un: "Jeu" },
  { id: "livre", nom: "Livres", un: "Livre" },
  // Courts métrages + épisodes de séries d'anthologie (Black Mirror…) : caché sous l'onglet Séries (appui long)
  { id: "court", nom: "Courts & anthologies", un: "Court", court: "Courts" }
];
const typeDe = id => TYPES.find(t => t.id === id) || TYPES.find(t => t.id === "film");

// Les mots changent un peu selon le type : « À voir » / « À jouer » / « À lire »…
const MOTS = {
  film:  { avoir: "À voir",   fini: "Vu",   vus: "Vus",   passage: "Vu",   revoir: "À revoir" },
  serie: { avoir: "À voir",   fini: "Vue",  vus: "Vues",  passage: "Vu",   revoir: "À revoir" },
  jeu:   { avoir: "À jouer",  fini: "Fini", vus: "Joués", passage: "Joué", revoir: "À rejouer" },
  livre: { avoir: "À lire",   fini: "Lu",   vus: "Lus",   passage: "Lu",   revoir: "À relire" },
  court: { avoir: "À voir",   fini: "Vu",   vus: "Vus",   passage: "Vu",   revoir: "À revoir" }
};
// « abandon » (clé gardée pour les anciennes fiches) = « / Découvert » : essayé, let's play, étudié…
const STATUTS = ["avoir", "encours", "fini", "reserve", "abandon"];
function nomStatut(s, type) {
  const m = MOTS[type] || MOTS.film;
  return { avoir: m.avoir, encours: "En cours", fini: m.fini, reserve: "En réserve", abandon: type === "serie" ? "Découverte" : "Découvert" }[s] || "";
}
// Les 3 pages de chaque type : À voir (+ en réserve en bas), En cours, Vus (+ découverts en bas)
const PAGES = [
  { id: "avoir", statuts: ["avoir"], bas: "reserve", icone: "savoir" },
  { id: "encours", statuts: ["encours"], bas: null, icone: "sencours" },
  { id: "vus", statuts: ["fini"], bas: "abandon", icone: "ok" }
];
const nomPage = (i, type) => i === 0 ? MOTS[type].avoir : i === 1 ? "En cours" : MOTS[type].vus;
const couleurPage = i => `var(--st-${["avoir", "encours", "fini"][i]})`;
const pageDuStatut = s => s === "encours" ? 1 : (s === "fini" || s === "abandon") ? 2 : 0;
// Les films n'ont pas de statut « En cours » (un film se regarde d'une traite) : 2 pages seulement.
// Les numéros de page restent 0 (À voir), 1 (En cours), 2 (Vus) ; « pagesDe » dit lesquelles existent.
// Films et courts se regardent d'une traite : pas de statut « En cours »
const dUneTraite = type => type === "film" || type === "court";
const pagesDe = type => dUneTraite(type) ? [0, 2] : [0, 1, 2];
const statutsDe = type => dUneTraite(type) ? STATUTS.filter(s => s !== "encours") : STATUTS;
const pageValide = () => { if (!pagesDe(ui.type).includes(ui.page)) ui.page = 0; };

const TRIS = { titre: "Titre", sortie: "Date de sortie", ajout: "Date d'ajout", vu: "Dernier vu", note: "Note" };
// Tris possibles par page (0 À voir, 1 En cours, 2 Vus) ; le premier = tri de départ
const TRIS_PAGE = { 0: ["titre", "sortie", "ajout"], 1: ["titre"], 2: ["vu", "titre", "note", "sortie", "ajout"] };
const VUES = [
  { id: "liste", nom: "Liste", icone: "vliste" }, { id: "compact", nom: "Compacte", icone: "vcompact" },
  { id: "mosa", nom: "Mosaïque", icone: "vmosa" }, { id: "tab", nom: "Tableau", icone: "vtab" }
];
const FRISES = [{ id: "ligne", nom: "Ligne" }, { id: "horiz", nom: "Horizontale" }, { id: "mur", nom: "Mur" }];
const ACCENTS = [
  { id: "nuit", nom: "Bleu nuit" }, { id: "sapin", nom: "Sapin" }, { id: "bordeaux", nom: "Bordeaux" },
  { id: "petrole", nom: "Pétrole" }, { id: "indigo", nom: "Indigo" }
];
// Supports (seulement pour les jeux) : liste de départ, modifiable dans Réglages › Supports
const SUPPORTS_DEPART = ["PC", "Téléphone", "Switch", "Switch 2", "Wii", "NDS", "Game Boy", "PS1", "PS2", "PS3", "PS4", "PS5", "Autres"];
// Ancienne liste (v0.1 à v0.3, pour tous les types) : remplacée une fois par la nouvelle
const ANCIENS_SUPPORTS = ["Cinéma", "Netflix", "Canal+", "Prime Video", "Disney+", "Apple TV+", "HBO Max", "MUBI",
  "Blu-ray", "PC", "Switch", "PS5", "Steam Deck", "Papier", "Kindle", "Bibliothèque"];

// Réglages de ressenti, gardés sur CET appareil seulement (pas synchronisés)
const CLE_REGLAGES = "mediatheque-reglages";
let reglages = {
  theme: "auto", accent: null, police: "plex", onglets: "t2", animations: "completes", vibrations: "oui",
  fichePC: "bandeau", frise: "horiz", vues: {}, trisPage: {}, type: "film", page: 0,
  // PC : taille du texte et des jaquettes (curseurs), largeurs réglées en glissant les bords
  texte: 1.1, jaquettes: 1, largCote: null, largPanneau: null, colonnes: {}
};
try { Object.assign(reglages, JSON.parse(localStorage.getItem(CLE_REGLAGES)) || {}); } catch (e) { /* valeurs par défaut */ }
function changerReglage(nom, valeur) {
  reglages[nom] = valeur;
  try { localStorage.setItem(CLE_REGLAGES, JSON.stringify(reglages)); } catch (e) { /* stockage bloqué */ }
}

// Courts : toujours juste après Séries (même onglet sur téléphone)
const ordreTypes = () => TYPES.filter(t => t.id !== "court").map(t => t.id);
function ordonnerTypes() {
  const o = Array.isArray(reglages.ordreTypes) ? reglages.ordreTypes : [];
  const rang = t => { const id = t.id === "court" ? "serie" : t.id, i = o.indexOf(id); return (i < 0 ? 9 : i) + (t.id === "court" ? .5 : 0); };
  TYPES.sort((a, b) => rang(a) - rang(b));
}
if (reglages.ordreTypes) ordonnerTypes();

const $ = id => document.getElementById(id);
const ic = (nom, classe = "") => `<svg class="ic ${classe}"><use href="#i-${nom}"></use></svg>`;
// Identifiant de fiche : 12 caractères tirés au hasard par le navigateur (pas de doublon possible en pratique — audit B16)
const nouvelId = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "") : Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 12);
// Lien d'image : http: passe en https: (sinon bloqué ou signalé sur une page https — audit A6)
const lienValide = u => { const s = String(u || "").trim(); return /^https?:\/\/\S+$/i.test(s) ? s.replace(/^http:/i, "https:") : ""; };
const etoiles = n => n ? `<span class="etoiles">${"★".repeat(n)}<i>${"★".repeat(5 - n)}</i></span>` : "";
const deuxChiffres = n => String(n).padStart(2, "0");
const moisActuel = () => { const d = new Date(); return `${d.getFullYear()}-${deuxChiffres(d.getMonth() + 1)}`; };
const jourActuel = () => { const d = new Date(); return `${moisActuel()}-${deuxChiffres(d.getDate())}`; };

// Mode « moins d'animations » : réglage de l'appli OU réglage du téléphone
const animOK = () => reglages.animations !== "simples" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
function animer(el, images, options) {
  if (!el || !animOK() || !el.animate) return null;
  try { return el.animate(images, options); } catch (e) { return null; }
}
const DOUX = "cubic-bezier(.22,.9,.25,1)", RESSORT = "cubic-bezier(.3,1.5,.5,1)";
// Petite vibration (téléphone Android) quand on change de page ou de catégorie.
// Dans le tri, chaque choix a sa propre vibration (on « sent » ce qu'on a fait sans regarder) :
const VIBRATIONS = {
  pas: 8,                // changer de page, d'onglet…
  etoile: 7,             // chaque étoile qui s'allume
  vu: [14, 50, 22],      // double tape franche : « Vu »
  non: 34,               // une seule, plus longue : « Pas intéressé »
  avoir: [10, 40, 10],   // deux petites : « À voir »
  reserve: [6, 30, 6, 30, 6],   // trois légères : « En réserve »
  seuil: 5,              // la carte a assez glissé pour choisir
  enregistre: [6, 60, 12]       // avis enregistré
};
function vibrer(sorte = "pas") {
  if (reglages.vibrations === "non" || !estTel()) return;
  try { navigator.vibrate && navigator.vibrate(VIBRATIONS[sorte] ?? sorte); } catch (e) { /* pas de vibreur */ }
}

// ---------- Dates souples et périodes ----------
// Un « bout » de date peut être plus ou moins précis :
//   "2024-03-12" (jour), "2024-03" (mois), "2024" (année)
// Un passage = un bout seul, ou une période « de … à … » écrite avec une barre :
//   "2024-10/2024-12" (d'octobre à décembre), "2019/2021-03", et "2025-03/" = commencé, pas fini (en cours)
// Les saisons ne sont qu'un raccourci pour remplir une période (hiver 2025 = déc. 2024 → févr. 2025).
const NOMS_MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const MOIS_COURTS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const SAISONS = { hiver: { nom: "Hiver", de: -1, a: 1 }, printemps: { nom: "Printemps", de: 2, a: 4 }, ete: { nom: "Été", de: 5, a: 7 }, automne: { nom: "Automne", de: 8, a: 10 } };
// Période d'une saison (mois de 0 à 11 ; -1 = décembre de l'année d'avant)
function periodeSaison(cle, an) {
  const s = SAISONS[cle], bout = m => m < 0 ? `${an - 1}-12` : `${an}-${deuxChiffres(m + 1)}`;
  return { de: bout(s.de), a: bout(s.a) };
}
const moisNum = () => { const d = new Date(); return d.getFullYear() * 12 + d.getMonth(); };
function lireBout(s) {
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) return { precision: "jour", an: +m[1], mois: (+m[1]) * 12 + (+m[2] - 1), jour: +m[3] };
  if ((m = /^(\d{4})-(\d{2})$/.exec(s)) && +m[2] >= 1 && +m[2] <= 12) return { precision: "mois", an: +m[1], mois: (+m[1]) * 12 + (+m[2] - 1) };
  if ((m = /^(\d{4})$/.exec(s))) return { precision: "annee", an: +m[1], mois: (+m[1]) * 12 + 6 };
  return null;
}
// Lit un passage. Pour une période, les infos (mois, jour, précision) sont celles de la FIN
// (c'est là qu'on l'a fini) ; « debut » = numéro du mois de début ; « ouvert » = pas encore fini.
// Deux « blocs » sans date précise :
//   « enfance »     = vu quand j'étais petit : rangé tout au début de la frise
//   « adolescence » = vu ado (à partir de 2010) : rangé juste avant 2010 (après d'éventuelles dates d'avant 2010)
const ENFANCE = "enfance", ADO = "adolescence", ADO_AN = 2010;
const estBloc = p => p === ENFANCE || p === ADO;
function lireDate(s) {
  s = String(s || "");
  if (s === ENFANCE) return { precision: "enfance", enfance: true, bloc: "Enfance", an: null, mois: 0, jour: 0 };
  if (s === ADO) return { precision: "ado", ado: true, bloc: "Adolescence", an: null, mois: ADO_AN * 12 - 1, jour: 0 };
  if (!s.includes("/")) return lireBout(s);
  const [x, y] = s.split("/"), de = lireBout(x), fin = y ? lireBout(y) : null;
  if (!de || (y && !fin)) return null;
  if (!fin) return { ...de, mois: Math.max(moisNum(), de.mois), jour: 0, periode: true, ouvert: true, de, debut: de.mois };
  return { ...fin, periode: true, de, fin, debut: de.mois };
}
const dateValide = s => !!lireDate(String(s || "").trim());
const estOuvert = p => !!lireDate(p)?.ouvert;
// Valeur pour trier les dates (plus grand = plus récent)
// (Adolescence : après tout décembre 2009, avant janvier 2010)
const valeurDate = s => { const d = lireDate(s); return !d ? -1 : d.ado ? d.mois + .99 : d.mois + (d.jour ? d.jour / 32 : .5); };
const valeurBout = s => { const d = lireBout(s); return d ? d.mois + (d.jour ? d.jour / 32 : d.precision === "annee" ? 0 : .5) : -1; };
// « 12 mars 2024 », « mars 2024 », « 2024 »
function texteBout(d, court, avecAn = true) {
  const mois = (court ? MOIS_COURTS : NOMS_MOIS)[d.mois % 12], an = avecAn ? ` ${d.an}` : "";
  if (d.precision === "jour") return `${d.jour} ${mois}${an}`;
  if (d.precision === "mois") return `${mois}${an}`;
  return `${d.an}`;
}
// Passage en texte : « mars 2024 », « oct. → déc. 2023 », « déc. 2024 → févr. 2025 », « depuis mars 2025 »
function texteDate(s, court = false) {
  const d = lireDate(s);
  if (!d) return "";
  if (d.bloc) return d.bloc;
  if (!d.periode) return texteBout(d, court);
  if (d.ouvert) return `depuis ${texteBout(d.de, court)}`;
  // Même année des deux côtés : l'année n'est écrite qu'une fois, à la fin
  const memeAn = d.de.an === d.fin.an && d.de.precision !== "annee" && d.fin.precision !== "annee";
  return `${texteBout(d.de, true, !memeAn)} → ${texteBout(d.fin, true)}`;
}
// Anciennes dates « 2024-ete » (avant la v0.7) → période de la saison
function migrerDate(s) {
  const m = /^(\d{4})-(hiver|printemps|ete|automne)$/.exec(String(s || "").trim());
  if (!m) return String(s || "").trim();
  const p = periodeSaison(m[2], +m[1]);
  return `${p.de}/${p.a}`;
}
// L'inverse (pour l'import Excel) : « mars 2024 » → "2024-03", « oct. → déc. 2023 » → "2023-10/2023-12"
function boutDuTexte(s, anSecours) {
  const mois = mot => NOMS_MOIS.findIndex(x => simplifier(x).startsWith(mot));
  if (lireBout(s)) return s;
  let m, i;
  if ((m = /^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/.exec(s)) && (i = mois(m[2])) >= 0 && (m[3] || anSecours)) return `${m[3] || anSecours}-${deuxChiffres(i + 1)}-${deuxChiffres(+m[1])}`;
  if ((m = /^([a-z]+)(?: (\d{4}))?$/.exec(s)) && (i = mois(m[1])) >= 0 && (m[2] || anSecours)) return `${m[2] || anSecours}-${deuxChiffres(i + 1)}`;
  return "";
}
function dateDuTexte(t) {
  const s = simplifier(t).replace(/\./g, "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  if (dateValide(s)) return s;
  let m;
  if ((m = /^(hiver|printemps|ete|automne) (\d{4})$/.exec(s))) return migrerDate(`${m[2]}-${m[1]}`);
  if ((m = /^depuis (.+)$/.exec(s))) { const b = boutDuTexte(m[1]); return b ? `${b}/` : ""; }
  if (/→|->/.test(s)) {
    const [x, y] = s.split(/ ?(?:→|->) ?/);
    const fin = boutDuTexte(y), de = boutDuTexte(x, lireBout(fin)?.an);
    return de && fin ? `${de}/${fin}` : "";
  }
  return boutDuTexte(s);
}

// ---------- 2. Les données ----------
// Une fiche = { id, type, titre, annee, createur, genres[], image, miniature, statut, revoir, note, coeur,
//               passages[], support, tags[], avis, saisons { actif, liste[] }, saga, tome, cree,
//               sortie, sortieFr, sortieMain }
//   sortie    : « 2026-12-16 », « 2026-12 » ou « 2026 » (pas pour les livres) ; sortieFr = date valable en France ;
//               sortieMain = tapée à la main : la mise à jour des dates n'y touche jamais
//   image     : adresse de l'affiche sur le web
//   miniature : petite copie de l'affiche (~10 Ko) gardée dans la fiche
//   passages  : dates ou périodes où je l'ai vu / joué / lu (plusieurs si revu) ;
//               « 2025-03/ » = commencé en mars, pas encore fini (posé tout seul en passant « En cours »)
let medias = new Map();
let donnees = { supports: [...SUPPORTS_DEPART], idees: "", rejetes: [], sagas: [], sagasRassemblees: false };

function normaliser(id, d) {
  const liste = v => Array.isArray(v) ? [...new Set(v.map(x => String(x || "").trim()).filter(Boolean))] : [];
  const s = d.saisons || {};
  const m = {
    id,
    type: TYPES.some(t => t.id === d.type) ? d.type : "film",
    titre: String(d.titre || "").trim().slice(0, 200),
    annee: Number.isFinite(+d.annee) && +d.annee > 0 ? Math.round(+d.annee) : null,
    createur: String(d.createur || "").trim(),
    genres: liste(d.genres),
    image: lienValide(d.image),
    miniature: typeof d.miniature === "string" && d.miniature.startsWith("data:image/") ? d.miniature : "",
    mq: +d.mq || 0,   // qualité de la copie : 2 = nouvelle copie plus nette (v0.3.1)
    mqEssais: +d.mqEssais || 0,   // copies ratées (on arrête après 3 lancements)
    // true = j'ai choisi / modifié / enlevé l'affiche moi-même (sinon : affiche trouvée automatiquement).
    // Rien d'affiché pour l'instant : servira à passer en revue les affiches automatiques.
    afficheChoisie: !!d.afficheChoisie,
    // Jeux (v0.10.3) : images à part pour la cartouche / le disque (cart) et pour la boîte (boite) ; vide = l'affiche
    // fiche (v0.19) : image facultative montrée seulement en haut de la fiche (vide = la boîte)
    imgs: Object.fromEntries(["cart", "boite", "fiche"].map(k => [k, {
      image: lienValide(d.imgs?.[k]?.image),
      miniature: typeof d.imgs?.[k]?.miniature === "string" && d.imgs[k].miniature.startsWith("data:image/") ? d.imgs[k].miniature : "",
      essais: +d.imgs?.[k]?.essais || 0   // copies ratées (image venue de l'Excel), retentées 3 fois au plus
    }])),
    // true = ajoutée par « Trier › Vérifier » et pas encore validée : cachée partout ailleurs
    aVerifier: !!d.aVerifier,
    // Saga : identifiant de la saga, numéro de tome ; wd = identifiant Wikidata de l'œuvre (gardé pour ne pas le rechercher) ;
    // sagaCherchee = la recherche automatique a déjà été faite ; sagaManuel = j'ai choisi moi-même (on n'y touche plus)
    saga: String(d.saga || ""), tome: Number.isFinite(+d.tome) && +d.tome > 0 ? +d.tome : null, wd: String(d.wd || ""),
    sagaCherchee: !!d.sagaCherchee, sagaManuel: !!d.sagaManuel,
    // (v0.9.2 : un film « En cours » passe en « Vu » ; sa période « depuis … » devient sa date de visionnage)
    statut: STATUTS.includes(d.statut) ? (dUneTraite(d.type) && d.statut === "encours" ? "fini" : d.statut) : "avoir",
    revoir: !!d.revoir,
    infini: d.type === "jeu" && !!d.infini && !d.revoir,   // jeux : « Infini ∞ » = toujours bon pour une petite partie
    note: Math.max(0, Math.min(5, Math.round(+d.note || 0))),
    // « ? » : je ne peux pas noter pour l'instant (le mode Trier ne la redemande plus)
    notePlusTard: !d.note && !!d.notePlusTard,
    coeur: !!d.coeur,
    // « En priorité » (v0.17) : remonte en haut de « À voir », 5 au plus par type ; s'enlève toute seule (prioPossible)
    prio: !!d.prio,
    // Trier › « Enfance ? » (provisoire) : j'ai confirmé que c'était bien l'enfance (ne plus la proposer)
    enfanceOK: !!d.enfanceOK,
    passages: fusionnerDebut(liste(d.passages).map(migrerDate).map(p => dUneTraite(d.type) && p.endsWith("/") ? p.slice(0, -1) : p).filter(dateValide),
      lireBout(String(d.debut || "")) ? d.debut : "", dUneTraite(d.type) && d.statut === "encours" ? "fini" : d.statut),
    support: String(d.support || "").trim(),
    tags: liste(d.tags),
    avis: String(d.avis || ""),
    saisons: lireSaisons(s, d.statut),
    cree: typeof d.cree === "number" ? d.cree : 0
  };
  m.sortie = m.type !== "livre" && lireBout(String(d.sortie || "")) ? String(d.sortie) : "";
  m.sortieFr = !!m.sortie && !!d.sortieFr;
  m.sortieMain = !!m.sortie && !!d.sortieMain;
  // Série suivie par saison : son statut se déduit de celui de ses saisons
  if (suiviSaisons(m)) m.statut = statutSerie(m);
  if (m.prio && !prioPossible(m)) m.prio = false;
  return m;
}
function normaliserDonnees(d) {
  let supports = Array.isArray(d.supports) ? d.supports.map(String).filter(Boolean) : [...SUPPORTS_DEPART];
  // v0.4 : les supports ne servent plus qu'aux jeux. On remplace l'ancienne liste par la nouvelle,
  // en gardant ceux que j'avais ajoutés moi-même (sauf films / séries / livres de la liste de départ).
  if (!d.supportsJeux) supports = [...new Set([...SUPPORTS_DEPART, ...supports.filter(s => !ANCIENS_SUPPORTS.includes(s))])];
  return {
    supports,
    supportsJeux: true,
    idees: typeof d.idees === "string" ? d.idees : "",   // Réglages › Notes
    // « Pas intéressé » (mode Découvrir) : invisibles dans l'appli, gardés pour ne plus les proposer
    // et pour l'onglet de l'export Excel. { type, titre, annee, cat, date }
    rejetes: (Array.isArray(d.rejetes) ? d.rejetes : []).filter(r => r && r.titre).map(r => ({
      type: TYPES.some(t => t.id === r.type) ? r.type : "film", titre: String(r.titre), annee: +r.annee || null, cat: String(r.cat || ""), date: String(r.date || "") })),
    // Sagas (titres d'une même série) : { id, type, nom, note (la note de la saga, indépendante des titres),
    // couverture : image (lien collé) ou miniature (fichier) ou couv (fiche dont l'affiche sert), sinon celle du n° 1 ;
    // ordre : "chrono" (date de sortie) ou "manuel" (manuel = identifiants des fiches dans l'ordre) ; wd = ancien identifiant Wikidata }
    sagas: (Array.isArray(d.sagas) ? d.sagas : []).filter(s => s && s.id && s.nom).map(s => ({
      id: String(s.id), type: TYPES.some(t => t.id === s.type) ? s.type : "livre", nom: String(s.nom).slice(0, 120),
      image: lienValide(s.image), miniature: typeof s.miniature === "string" && s.miniature.startsWith("data:image/") ? s.miniature : "",
      couv: String(s.couv || ""), note: Math.max(0, Math.min(5, Math.round(+s.note || 0))), wd: String(s.wd || ""),
      ordre: s.ordre === "manuel" ? "manuel" : "chrono", manuel: Array.isArray(s.manuel) ? s.manuel.map(String) : [] })),
    sagasRassemblees: !!d.sagasRassemblees   // le grand rassemblement des fiches existantes a déjà eu lieu
  };
}
// ---------- Saisons des séries ----------
// saisons = { actif : suivi saison par saison, liste : [{ n, statut, note, image, passages[] }] }
// Statut d'une saison : "fini" (vue, vert), "encours" (violet), "avoir" (à voir, bleu), "arrete" (arrêtée / pas vue, gris)
const STATUTS_SAISON = ["fini", "encours", "avoir", "arrete"];
const NOMS_SAISON = { fini: "Vue", encours: "En cours", avoir: "À voir", arrete: "Pas vue" };
function lireSaisons(s = {}, statutSerie = "") {
  let liste;
  if (Array.isArray(s.liste)) {
    liste = s.liste.filter(x => x && +x.n > 0).map(x => ({
      n: Math.round(+x.n), statut: STATUTS_SAISON.includes(x.statut) ? x.statut : "avoir",
      note: Math.max(0, Math.min(5, Math.round(+x.note || 0))), image: lienValide(x.image),
      passages: (Array.isArray(x.passages) ? x.passages : []).map(String).filter(dateValide)
    }));
  } else {
    // Ancien format (avant la v0.10.1) : { total, vues[] } → une saison par numéro
    const total = Math.max(0, Math.round(+s.total || 0)), vues = new Set((Array.isArray(s.vues) ? s.vues : []).map(Number));
    const prochaine = Math.max(0, ...vues) + 1;
    liste = Array.from({ length: total }, (_, k) => {
      const n = k + 1;
      const statut = vues.has(n) ? "fini" : statutSerie === "encours" && n === prochaine ? "encours" : statutSerie === "abandon" ? "arrete" : "avoir";
      return { n, statut, note: 0, image: "", passages: [] };
    });
  }
  liste.sort((a, b) => a.n - b.n);
  return { actif: !!s.actif && liste.length > 0, liste };
}
const suiviSaisons = m => m.type === "serie" && m.saisons.actif && m.saisons.liste.length > 0;
// Les statuts « présents » d'une fiche : une série suivie par saison peut être à la fois vue, en cours et à voir
function statutsDe1(m) {
  if (!suiviSaisons(m)) return new Set([m.statut]);
  const s = new Set(m.saisons.liste.map(x => x.statut === "arrete" ? null : x.statut).filter(Boolean));
  if (m.statut === "reserve" && !s.has("fini") && !s.has("encours")) return new Set(["reserve"]);
  if (!s.size) s.add("abandon");   // toutes les saisons arrêtées
  return s;
}
// Modifier une saison (puis le statut de la série suit)
function majSaison(m, n, modif) {
  majFiche(m, x => { const s = x.saisons.liste.find(y => y.n === n); if (s) modif(s, x); if (suiviSaisons(x)) x.statut = statutSerie(x); });
}
// Saisons cherchées sur TVmaze (nouvelles saisons + images), sans toucher à ce que j'ai déjà rempli.
// Statut de départ des nouvelles saisons : d'après celui de la série.
async function chargerSaisons(m) {
  ui.chargeSaisons = true; rendreFiche();
  let trouvees = [];
  try { trouvees = await saisonsTVmaze(m.titre); } catch (e) { /* pas de réseau */ }
  ui.chargeSaisons = false;
  const x0 = medias.get(m.id);
  if (!x0) { rendreFiche(); return; }
  const defaut = x0.statut === "fini" ? "fini" : x0.statut === "abandon" ? "arrete" : "avoir";
  majFiche(x0, x => {
    const liste = x.saisons.liste;
    for (const t of trouvees) {
      const deja = liste.find(s => s.n === t.n);
      if (deja) { if (!deja.image && t.image) deja.image = t.image; }
      else liste.push({ n: t.n, statut: defaut, note: 0, image: t.image, passages: [] });
    }
    if (!liste.length) liste.push({ n: 1, statut: defaut, note: 0, image: "", passages: [] });
    if (x.statut === "encours" && !liste.some(s => s.statut === "encours")) { const p = liste.find(s => s.statut === "avoir"); if (p) p.statut = "encours"; }
    liste.sort((a, b) => a.n - b.n);
    x.saisons.actif = true;
    x.statut = statutSerie(x);
  });
  if (!trouvees.length) afficherToast("Saisons introuvables en ligne : ajoute-les avec « + Saison »");
}
// Le statut « principal » d'une série suivie par saison (pour le tri, l'Excel…)
function statutSerie(m) {
  const s = statutsDe1(m);
  return s.has("encours") ? "encours" : s.has("fini") ? "fini" : s.has("reserve") ? "reserve" : s.has("avoir") ? "avoir" : "abandon";
}
const trierPassages = l => [...new Set(l)].sort((a, b) => valeurDate(a) - valeurDate(b));
// Avant la v0.7, « Commencé » était une date à part (champ debut). Elle devient le début d'une période :
//   en cours → « depuis [début] … » ; vu → la dernière date devient « [début] → [date] ».
function fusionnerDebut(passages, debut, statut) {
  passages = trierPassages(passages);
  if (!debut) return passages;
  if (statut === "encours") return passages.some(estOuvert) ? passages : trierPassages([...passages, `${debut}/`]);
  const k = passages.length - 1, der = passages[k];
  if (der && !der.includes("/") && valeurBout(debut) < valeurBout(der)) passages[k] = `${debut}/${der}`;
  return trierPassages(passages);
}
// Changement de statut : « Vu » / « Découvert » ferme une période en cours (au mois actuel),
// « À voir » / « En réserve » l'enlève. « En cours » n'ajoute plus rien tout seul (v0.18 : le pop-up
// « Ajouter une date ? » demande quand on a commencé).
function periodeSelonStatut(x, statut) {
  const mois = moisActuel();
  if (statut === "encours") return;
  if (statut === "avoir" || statut === "reserve") { x.passages = x.passages.filter(p => !estOuvert(p)); return; }
  const ouvert = x.passages.find(estOuvert);
  if (ouvert) {
    const de = ouvert.slice(0, -1);
    x.passages = trierPassages(x.passages.map(p => p === ouvert ? (de.startsWith(mois) ? de : `${de}/${mois}`) : p));
  }
}
const dernierPassage = m => m.passages[m.passages.length - 1] || "";

// Couleur de remplacement quand il n'y a pas d'affiche (calculée d'après le titre)
function teinte(t) { let h = 0; for (const c of String(t)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
const degrade = t => { const h = teinte(t); return `linear-gradient(170deg,hsl(${h} 30% 56%),hsl(${(h + 30) % 360} 28% 36%))`; };
const initiale = t => (String(t).replace(/^(le |la |les |l'|the )/i, "").match(/[\p{L}\p{N}]/u) || ["?"])[0].toUpperCase();
// Perf : data: (~20 Ko) → adresse blob: courte, créée une fois. Sinon chaque redessin recolle des Mo d'images dans le HTML.
// Affichage seulement : les données, l'Excel et la synchro gardent le data:.
const adressesImages = new Map();
function adresseImage(src) {
  if (!src || !src.startsWith("data:")) return src;
  let u = adressesImages.get(src);
  if (!u) {
    try {
      const k = src.indexOf(","), brut = atob(src.slice(k + 1)), o = new Uint8Array(brut.length);
      for (let i = 0; i < brut.length; i++) o[i] = brut.charCodeAt(i);
      u = URL.createObjectURL(new Blob([o], { type: src.slice(5, src.indexOf(";")) }));
    } catch (e) { u = src; }
    adressesImages.set(src, u);
  }
  return u;
}
// Affiche d'une fiche (copie gardée, sinon adresse web, sinon couleur + initiale).
// hd = grande affiche (fiche) : on prend l'image du site, plus nette, et la copie gardée
// sert de secours (hors ligne, ou si le site a changé l'adresse).
function vignette(m, classe = "", hd = false, cartouche = false, dessus = "") {
  // Jeux, dans les listes (cartouche = true) : l'affiche devient l'étiquette d'une cartouche, d'un disque
  // ou d'une boîte à la forme du support (bouton de la barre d'outils : cartouches / boîtes / affiches)
  const mode = cartouche ? modeJeux() : "affiche", forme = mode !== "affiche" && formeCartouche(m, mode);
  const perso = forme && (m.imgs?.[mode]?.miniature || m.imgs?.[mode]?.image);   // image choisie pour ce mode
  // Jeux (v0.16) : plus d'affiche à part, l'image d'un jeu c'est sa boîte (jeu PC : l'affiche sert de boîte)
  const boite = m.type === "jeu" && !perso && (hd ? m.imgs?.boite?.image || m.imgs?.boite?.miniature : m.imgs?.boite?.miniature || m.imgs?.boite?.image);
  const src = adresseImage(perso || boite || (hd && m.image ? m.image : (m.miniature || m.image)));
  // id lu dans data-sid (échappé) et jamais collé dans le code du onerror (audit A4)
  const secours = hd && m.image && m.miniature && m.id ? "secoursImage(this,this.dataset.sid)" : "this.remove()";
  const dedans = `<b>${echapper(initiale(m.titre))}</b>${src ? `<img referrerpolicy="no-referrer" src="${echapper(src)}" data-sid="${echapper(m.id)}" alt="" loading="lazy" decoding="async" onerror="${secours}">` : ""}`;
  // Vraie boîte (image avec déjà le logo de la console) : pas de bandeau dessiné en plus (ct-vraie)
  // Vraie photo de cartouche / disque / icône (v0.19) : montrée seule, sans coque dessinée autour (ct-photo)
  if (forme) return `<span class="vg ct ${classe}"><span class="ct-o ct-${forme.replace(/ /g, " ct-")}${perso && mode === "boite" ? " ct-vraie" : ""}${perso && mode === "cart" ? " ct-photo" : ""}"><span class="ct-c" data-s="${echapper(m.support)}"><span class="ct-e" style="background:${degrade(m.titre)}">${dedans}</span>${dessus}</span></span></span>`;
  return `<span class="vg ${classe}" style="background:${degrade(m.titre)}">${dedans}</span>${dessus}`;
}
// Forme d'après le nom du support (les supports sont modifiables dans Réglages : on reconnaît donc des mots,
// pas une liste fixe). Pour chaque support : [mots, forme « cartouche / disque », forme « boîte »].
// Support inconnu ou absent : affiche normale.
const CARTOUCHES = [
  [/switch ?2/, "switch s2", "boitier bsw2"], [/switch/, "switch", "boitier bsw"],
  [/3ds/, "ds d3", "boitier b3ds"], [/\bn?ds\b|\bdsi\b|nintendo ds/, "ds", "boitier bds"],
  [/advance|\bgba\b/, "gba", "carton"], [/game ?boy|\bgbc?\b/, "gb", "carton"],
  [/ps ?5|playstation 5/, "disque", "boitier br ps5"], [/ps ?4|playstation 4/, "disque", "boitier br ps4"], [/ps ?3|playstation 3/, "disque", "boitier br ps3"],
  [/ps ?2|playstation 2/, "disque", "boitier ps2"], [/psp/, "disque mini", "boitier br ps3"], [/vita/, "ds", "boitier br ps4"],
  [/ps ?1|ps ?one|psx|playstation/, "disque noir", "cd"], [/dreamcast|saturn|mega ?cd/, "disque", "cd"],
  [/wii ?u/, "disque", "boitier wiiu"], [/wii/, "disque", "boitier wii"], [/gamecube|\bn?gc\b/, "disque mini", "boitier gc"], [/xbox/, "disque", "boitier xbox"],
  [/\bs?nes\b|super nintendo|nintendo 64|\bn64\b|mega ?drive|genesis|master system|atari|neo ?geo|famicom|cartouche/, "retro", "carton large"],
  [/\bpc\b|steam|\bmac\b|linux|windows|ordi/, "icone", "pc"],   // PC : icône comme sur le bureau, pas de disque
  [/telephone|mobile|android|\bios\b|iphone|ipad|tablette/, "tel", "tel"]
];
// Mode d'affichage des jeux, gardé sur cet appareil : cart (cartouches et disques), boite, affiche
const MODES_JEUX = [{ id: "cart", nom: "Cartouches et disques", court: "Cartouches", icone: "cartouche" }, { id: "boite", nom: "Boîtes", court: "Boîtes", icone: "boitier" }];
// (Réglages › Jeux › « Formes » sur Non : tout revient aux affiches simples, et le bouton disparaît)
const formesJeux = () => true;   // (v0.16 : plus de réglage « Formes », toujours cartouches ou boîtes)
const voirAussiActif = () => reglages.voirAussi !== "non";   // Réglages › Voir aussi (par appareil)
const modeJeux = () => !formesJeux() ? "affiche" : MODES_JEUX.some(x => x.id === reglages.jeux) ? reglages.jeux : "cart";
const jaquette = (m, classe = "", dessus = "") => vignette(m, classe, false, true, dessus);
function formeCartouche(m, mode = modeJeux()) {
  if (m.type !== "jeu" || !m.support || mode === "affiche") return "";
  const s = simplifier(m.support);
  return (CARTOUCHES.find(([motif]) => motif.test(s)) || [])[mode === "boite" ? 2 : 1] || "";
}
// Fiche d'un jeu (v0.19) : la boîte (ou l'image « Fiche ») à plat, dans un cadre qui prend la forme de l'image
// (même surface qu'une affiche : une boîte couchée devient plus large, quitte à pousser le titre).
// La forme est retenue (par adresse d'image) pour que la fiche ne « saute » pas quand on la redessine.
const formesImages = new Map();
function imageFiche(m) {
  if (m.type !== "jeu") return vignette(m, "fi-aff", true);
  const f = m.imgs?.fiche, x = f && (f.image || f.miniature) ? { ...m, imgs: { ...m.imgs, boite: f } } : m;
  const html = vignette(x, "fi-aff fa-jeu", true);
  const r = formesImages.get((/ src="([^"]*)"/.exec(html) || [])[1]);
  return html.replace('class="vg fi-aff fa-jeu" style="', `class="vg fi-aff fa-jeu${r ? ` fa-r" style="--r:${r};` : '" style="'}`)
    .replace("<img ", `<img onload="formeCadre(this)" `);
}
window.formeCadre = img => {
  const r = Math.min(3, Math.max(.33, img.naturalWidth / img.naturalHeight || 0));
  if (!img.naturalWidth) return;
  formesImages.set(img.getAttribute("src"), r.toFixed(3));
  const v = img.closest(".vg"); v.style.setProperty("--r", r.toFixed(3)); v.classList.add("fa-r");
};
window.secoursImage = (img, id) => {
  const m = medias.get(id);
  const mini = adresseImage(m?.miniature);
  if (mini && img.src !== mini) img.src = mini; else img.remove();
};

// Relief des cartouches (mosaïque) : à la souris, la cartouche survolée penche vers le pointeur ;
// son épaisseur (--sx, --sy) et son reflet (--gx, --gy) suivent. Au doigt : elle se soulève quand on appuie (style.css).
let penchee = null;
function redresser() { if (penchee) { penchee.classList.remove("penche"); penchee.removeAttribute("style"); penchee = null; } }
document.addEventListener("pointermove", e => {
  if (e.pointerType !== "mouse" || reglages.relief === "non") return;
  const o = e.target.closest?.(".mc")?.querySelector(".vg.ct > .ct-o") || null;
  if (o !== penchee) redresser();
  if (!o) return;
  penchee = o;
  const r = o.parentNode.getBoundingClientRect();
  const x = Math.max(-.5, Math.min(.5, (e.clientX - r.left) / r.width - .5)), y = Math.max(-.5, Math.min(.5, (e.clientY - r.top) / r.height - .5));
  o.classList.add("penche");
  o.style.cssText = `--ry:${(x * 44).toFixed(1)}deg;--rx:${(-y * 32).toFixed(1)}deg;--sx:${(x * 4.4).toFixed(2)}px;--sy:${(y * 4.4).toFixed(2)}px;--gx:${(50 - x * 90).toFixed(0)}%;--gy:${(50 - y * 90).toFixed(0)}%`;
}, { passive: true });
document.addEventListener("pointerleave", redresser);
window.addEventListener("scroll", redresser, { capture: true, passive: true });

// ---------- 3. Stockage ----------
// Rangement dans Firestore :
//   users/{mon uid}/app-mediatheque/donnees               -> { supports, idees, rejetes }
//   users/{mon uid}/app-mediatheque/donnees/medias/{id}   -> une fiche par document
// Hors ligne, Firestore garde les modifications et les envoie au retour du réseau.
// Si deux appareils modifient la même fiche : la dernière modification gagne.
const MODE_DEMO = new URLSearchParams(location.search).has("demo");
let db = null, auth = null, uid = null;
let chargeMedias = false, chargeDonnees = false;
const refDonnees = () => doc(db, "users", uid, NOM_APPLI, "donnees");
const refMedia = id => doc(db, "users", uid, NOM_APPLI, "donnees", "medias", id);
const pret = () => chargeMedias && chargeDonnees;

// (hors ligne, Firestore garde l'envoi pour plus tard : une erreur ici = refus du serveur, droits ou quota)
function erreurEcriture(err) { console.error(err); afficherToast("Pas enregistré (refusé par le serveur) : recharge l'appli et réessaie", null, "", true); }
const pourEnvoi = m => { const { id, ...reste } = m; return { ...reste, maj: serverTimestamp() }; };

// (une fiche commencée, vue, mise en réserve… perd sa priorité : on le fait ici, pour tous les chemins d'enregistrement)
const verifierPrio = m => { if (m.prio && !prioPossible(m)) m.prio = false; };
function ecrireMedias(liste) {
  liste.forEach(m => { verifierPrio(m); medias.set(m.id, m); });
  if (MODE_DEMO) { sauverDemo(); return; }
  for (let i = 0; i < liste.length; i += 300) {
    const lot = writeBatch(db);
    liste.slice(i, i + 300).forEach(m => lot.set(refMedia(m.id), pourEnvoi(m)));
    lot.commit().catch(erreurEcriture);
  }
}
const ecrireMedia = m => ecrireMedias([m]);
// Dates de sortie : on n'envoie QUE ces champs (jamais la fiche entière) : un appareil en retard
// n'écrase pas une note ou un statut changé ailleurs. liste = [{ id, champs }]
function ecrireSorties(liste) {
  const envois = [];
  for (const { id, champs } of liste) {
    const m = medias.get(id);
    if (!m) continue;
    const c = { ...champs };
    // L'année suit seulement une sortie à venir (La La Land reste « 2016 », sorti en 2017 en France)
    if (c.annee === undefined && c.sortie && (!m.annee || finBout(c.sortie) > jourActuel())) c.annee = +c.sortie.slice(0, 4);
    Object.assign(m, c);
    envois.push([id, c]);
  }
  if (MODE_DEMO) { sauverDemo(); return; }
  const un = ([id, c]) => updateDoc(refMedia(id), { ...c, maj: serverTimestamp() }).catch(e => { if (e.code !== "not-found") erreurEcriture(e); });   // (supprimée ailleurs : rien à faire)
  // Par lots (sinon un redessin par fiche) ; une seule fiche supprimée ailleurs fait échouer tout le lot → une par une
  for (let i = 0; i < envois.length; i += 300) {
    const bout = envois.slice(i, i + 300);
    if (bout.length === 1) { un(bout[0]); continue; }
    const lot = writeBatch(db);
    bout.forEach(([id, c]) => lot.update(refMedia(id), { ...c, maj: serverTimestamp() }));
    lot.commit().catch(e => { if (e.code === "not-found") bout.forEach(un); else erreurEcriture(e); });
  }
}
// Import / annulation d'import : lots attendus un par un (50 fiches, miniatures comprises < 10 Mo).
// Une erreur lève une exception AVANT toute suppression : on ne perd jamais de fiche (audit B1).
async function ecrireMediasAttendu(liste, taille = 50) {
  liste.forEach(m => { verifierPrio(m); medias.set(m.id, m); });
  if (MODE_DEMO) { sauverDemo(); return; }
  for (let i = 0; i < liste.length; i += taille) {
    const lot = writeBatch(db);
    liste.slice(i, i + taille).forEach(m => lot.set(refMedia(m.id), pourEnvoi(m)));
    await lot.commit();
  }
}
function effacerMedias(ids) {
  ids.forEach(id => medias.delete(id));
  if (MODE_DEMO) { sauverDemo(); return; }
  for (let i = 0; i < ids.length; i += 300) {
    const lot = writeBatch(db);
    ids.slice(i, i + 300).forEach(id => lot.delete(refMedia(id)));
    lot.commit().catch(erreurEcriture);
  }
}
let videHorsLigne = false;  // 1er lancement sans réseau : réglages pas encore reçus
function sauverDonnees() {
  if (MODE_DEMO) { sauverDemo(); return; }
  if (videHorsLigne) return;   // écraserait mes vrais réglages au retour du réseau
  setDoc(refDonnees(), { ...donnees, maj: serverTimestamp() }).catch(erreurEcriture);
}
function sauverDemo() {
  try { localStorage.setItem("mediatheque-demo", JSON.stringify({ donnees, medias: [...medias.values()] })); }
  catch (e) { afficherToast("Mémoire du navigateur pleine"); }
}
function demarrerDemo() {
  try {
    const d = JSON.parse(localStorage.getItem("mediatheque-demo")) || {};
    donnees = normaliserDonnees(d.donnees || {});
    medias = new Map((d.medias || []).map(m => [m.id, normaliser(m.id, m)]));
  } catch (e) { console.error(e); /* on part de zéro */ }
  infoCompte = "Mode démo : données gardées sur cet appareil seulement.";
  chargeMedias = chargeDonnees = true;
  $("appli").hidden = false;
  router();
  rafraichir();
}
let infoCompte = "";
function demarrerFirebase() {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = initializeFirestore(app, {
    ignoreUndefinedProperties: true,
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
  });
  onAuthStateChanged(auth, user => {
    if (!user) {
      // Session perdue sans rechargement (déconnecté ailleurs…) : on repart propre, sans écouteurs ni données en mémoire (audit B9)
      if (uid) { location.reload(); return; }
      $("ecran-connexion").hidden = false; $("appli").hidden = true; return;
    }
    uid = user.uid;
    infoCompte = `Connecté : ${user.displayName || user.email}`;
    $("ecran-connexion").hidden = true; $("appli").hidden = false;

    // Base qui ne répond pas : un message plutôt qu'un écran vide (audit B3)
    const messageContenu = t => { if (!pret()) $("contenu").innerHTML = `<div class="vide-page">${t}</div>`; };
    const erreurLecture = err => { console.error(err); erreurSynchro = true; majSynchro(); messageContenu(`Impossible de lire tes fiches (${echapper(err.code || err.message)}).`); };
    setTimeout(() => messageContenu(navigator.onLine ? "Chargement… (le serveur met du temps à répondre)" : "Hors ligne : la première synchro se fera au retour du réseau."), 8000);

    onSnapshot(refDonnees(), { includeMetadataChanges: true }, snap => {
      metaDonnees = snap.metadata; majSynchro();
      const avant = chargeDonnees ? JSON.stringify(donnees) : "";
      if (!snap.exists()) {
        // Première utilisation : on crée les réglages de départ (seulement si la réponse
        // vient du serveur, pour ne jamais écraser mes données en étant hors ligne)
        if (snap.metadata.fromCache) {
          // Hors ligne et rien en mémoire : appli vide + bandeau, au lieu d'attendre sans fin
          if (chargeDonnees) return;
          videHorsLigne = true; GardeFiche.horsLigne(true);
          donnees = normaliserDonnees({});
          chargeMedias = true;   // les fiches arriveront avec le réseau
        } else {
          videHorsLigne = false; GardeFiche.horsLigne(false);
          donnees = normaliserDonnees({});
          sauverDonnees();
        }
      } else {
        if (videHorsLigne) { videHorsLigne = false; GardeFiche.horsLigne(false); }
        donnees = normaliserDonnees(snap.data());
        NotesIdees.maj(donnees.idees);
        if (!snap.data().supportsJeux && !snap.metadata.fromCache) sauverDonnees();   // nouvelle liste de supports enregistrée une fois
      }
      chargeDonnees = true;
      if (JSON.stringify(donnees) !== avant) rafraichir();   // simple accusé de réception : rien à redessiner
    }, erreurLecture);
    onSnapshot(collection(db, "users", uid, NOM_APPLI, "donnees", "medias"), { includeMetadataChanges: true }, snap => {
      metaMedias = snap.metadata; majSynchro();
      if (snap.empty && snap.metadata.fromCache && !chargeMedias && navigator.onLine) return;   // hors ligne : appli vide plutôt qu'attente
      // Perf : seules les fiches changées sont relues ; accusé de réception seul = rien à redessiner
      const changees = new Set(snap.docChanges().map(c => c.doc.id));
      if (chargeMedias && !changees.size) return;
      medias = new Map(snap.docs.map(d => [d.id, medias.has(d.id) && !changees.has(d.id) ? medias.get(d.id) : normaliser(d.id, d.data())]));
      chargeMedias = true;
      rafraichir();
    }, erreurLecture);
  });
}
async function seConnecter() {
  const fournisseur = new GoogleAuthProvider();
  $("connexion-erreur").hidden = true;
  try { await signInWithPopup(auth, fournisseur); }
  catch (err) {
    if (err.code === "auth/popup-blocked" || err.code === "auth/operation-not-supported-in-this-environment") signInWithRedirect(auth, fournisseur);
    else if (err.code !== "auth/popup-closed-by-user" && err.code !== "auth/cancelled-popup-request") {
      $("connexion-erreur").textContent = "Connexion impossible : " + err.message;
      $("connexion-erreur").hidden = false;
    }
  }
}
// Indicateur de synchro (dans Réglages) : synchronisé / en attente / hors ligne
let metaDonnees = null, metaMedias = null, erreurSynchro = false;
function etatSynchro() {
  if (MODE_DEMO) return { c: "off", i: "nuage-off", t: "Mode démo : pas de synchro" };
  if (erreurSynchro) return { c: "off", i: "nuage-off", t: "Erreur de lecture : recharge l'appli" };
  if (!navigator.onLine) return { c: "off", i: "nuage-off", t: "Hors ligne" };
  if (metaDonnees?.hasPendingWrites || metaMedias?.hasPendingWrites) return { c: "attente", i: "nuage-att", t: "En attente d'envoi" };
  // « Synchronisé » seulement quand les deux écouteurs ont eu une réponse du serveur (pas juste la copie locale)
  if (!metaDonnees || !metaMedias || metaDonnees.fromCache || metaMedias.fromCache) return { c: "attente", i: "nuage-att", t: "Connexion au serveur…" };
  return { c: "ok", i: "nuage-ok", t: "Synchronisé" };
}
function majSynchro() {
  const s = etatSynchro();
  document.querySelectorAll(".synchro").forEach(el => { el.className = "synchro " + s.c; el.innerHTML = ic(s.i) + `<span>${s.t}</span>`; });
}
addEventListener("online", majSynchro);
addEventListener("offline", majSynchro);

// ---------- 4. Navigation ----------
// Téléphone ou PC : la mise en page change avec la largeur de l'écran.
const largePC = matchMedia("(min-width: 900px)");
const estPC = () => largePC.matches;
const estTel = () => !largePC.matches;
function majMiseEnPage() {
  document.body.classList.toggle("pc", estPC());
  document.body.classList.toggle("tel", estTel());
}
largePC.addEventListener("change", () => { majMiseEnPage(); rendreTout(); });

// Chaque fenêtre a son adresse (#fiche=ID, #ajout, #reglages…) : le bouton « retour »
// du téléphone ferme la fenêtre ouverte, comme dans une vraie appli.
//   « frise » peut se combiner avec une fiche : #frise&fiche=ID
let aNavigue = false;
function aller(adresse) { aNavigue = true; location.hash = adresse; }
function retour() {
  if (aNavigue) { history.back(); return; }
  // Page ouverte directement sur une fenêtre : on revient à la fiche si on était sur « Choisir l'affiche »
  location.replace("#" + (adresse.affiche && adresse.fiche ? adresseFiche(adresse.fiche) : ""));
}
function lireAdresse() {
  let brut = "";
  try { brut = decodeURIComponent(location.hash.slice(1)); } catch (e) { /* adresse abîmée (lien tronqué) : accueil */ }
  const parts = brut.split("&").filter(Boolean);
  const r = { frise: false, fiche: null, fenetre: null, id: null };
  parts.forEach(p => {
    if (p === "frise") r.frise = true;
    else if (p.startsWith("fiche=")) r.fiche = p.slice(6);
    else if (p.startsWith("modifier=")) { r.fenetre = "modifier"; r.id = p.slice(9); }
    else if (p.startsWith("saga=")) { r.fenetre = "saga"; r.id = p.slice(5); }   // Réglages › Sagas › une saga
    else if (p === "affiche") r.affiche = true;   // « Choisir l'affiche », par-dessus la fiche
    else r.fenetre = p;   // ajout, reglages, supports
  });
  return r;
}
// Adresse d'une fiche en gardant la frise ouverte si on y est
//   PC : « ajout » aussi (#ajout&fiche=ID) : la recherche reste ouverte à côté de la fiche, même après « Modifier »
const adresseFiche = id => {
  const a = lireAdresse(), duo = estPC() && (a.fenetre === "ajout" || (a.fenetre === "modifier" && ajRetour));
  return (duo ? "ajout&" : a.frise ? "frise&" : "") + "fiche=" + id;
};

let ui = {
  type: TYPES.some(t => t.id === reglages.type) ? reglages.type : "film",
  page: [0, 1, 2].includes(reglages.page) ? reglages.page : 0,
  recherche: "", filtres: new Set(), friseTypes: new Set(),
  vaOnglet: "proches",
  seriesOuvertes: new Set(),   // séries déroulées (saisons)
  sagasType: ""   // Réglages › Sagas : type affiché
};
let adresse = lireAdresse();
let vaRetour = null;   // { id de la fiche de départ, onglet de Voir aussi }
let ficheAffichee = null;   // id de la fiche ouverte (pour ne l'animer qu'à l'ouverture)

function router() {
  if (!pret()) return;
  // On quitte « Modifier » après avoir changé quelque chose (retour, Annuler, fond…) : on remet son adresse et on demande
  if (brouillon?.hash && !sortieModif && $("voile").dataset.quoi === "modifier" && lireAdresse().fenetre !== "modifier"
      && photoModif() !== brouillon.photo) {
    history.pushState(null, "", brouillon.hash);
    GardeFiche.demander().then(r => {
      if (r === "enregistrer") enregistrerModif();
      else if (r === "jeter") { sortieModif = true; history.back(); }
    });
    return;
  }
  sortieModif = false;
  const avant = adresse;
  adresse = lireAdresse();
  // Recherche fermée à côté d'une fiche : ses étapes restées dans l'historique ne doivent pas la rouvrir
  if (ajFerme && adresse.fenetre === "ajout") {
    if (adresse.fiche) location.replace("#fiche=" + adresse.fiche); else { ajFerme = false; retour(); }
    return;
  }
  if (avant.fiche !== adresse.fiche) { ui.vaOnglet = "proches"; ui.vaOuvert = false; }
  // Retour sur la fiche d'où on avait ouvert un titre de « Voir aussi » : la liste est rouverte
  if (vaRetour && adresse.fiche === vaRetour.id) { ui.vaOuvert = true; ui.vaOnglet = vaRetour.onglet; vaRetour = null; }
  if (!adresse.fiche) vaRetour = null;
  if (!adresse.fiche && adresse.fenetre !== "ajout" && adresse.fenetre !== "modifier") ajRetour = null;
  // Fenêtre « Choisir l'affiche » (2e couche, au-dessus de la fiche)
  const m = adresse.fiche && medias.get(adresse.fiche);
  if (adresse.affiche && m && affChoix?.id !== m.id) ouvrirAffiche(m);
  if (!adresse.affiche) { $("voile2").hidden = true; $("voile2").innerHTML = ""; affChoix = null; }
  fermerMenu(true);
  fermerDemande(null);   // bouton retour du téléphone : annule la petite fenêtre ouverte
  rendreTout();
  if (rechargerApres && peutRecharger()) location.reload();
}
addEventListener("hashchange", router);

// Redessine quand des données arrivent, sans casser une saisie en cours
function rafraichir() {
  if (!pret()) return;
  rendreTout({ doux: true });
  if (!ameliorationLancee) { ameliorationLancee = true; setTimeout(ameliorerMiniatures, 6000); setTimeout(verifHebdo, 12000); }
}

// Les copies d'affiches faites avant la v0.3.1 étaient plus petites (floues en grand) :
// on les refait une par une, tranquillement en arrière-plan, quand le réseau est là.
let ameliorationLancee = false;
async function ameliorerMiniatures() {
  const aRefaire = [...medias.values()].filter(m => m.image && m.mq < 2 && m.mqEssais < 3).map(m => m.id);
  for (const id of aRefaire) {
    if (!navigator.onLine) return;
    const m = medias.get(id);
    if (!m || !m.image || m.mq >= 2) continue;
    const mini = await copierImage(m.image);
    const actuelle = medias.get(id);
    // Copie ratée (réseau instable) : retentée aux lancements suivants, 3 fois au plus (audit B14)
    if (actuelle && actuelle.image === m.image) {
      if (mini) { actuelle.mq = 2; actuelle.miniature = mini; } else actuelle.mqEssais++;
      if (mini || navigator.onLine) ecrireMedia(actuelle);
    }
    await new Promise(r => setTimeout(r, 400));   // sans surcharger le téléphone ni les sites
  }
  // Jeux : images boîte / cartouche reçues par l'Excel (adresse seule) → petite copie gardée dans la fiche
  const jeux = [...medias.values()].filter(m => m.type === "jeu" && ["cart", "boite", "fiche"].some(k => m.imgs[k].image && !m.imgs[k].miniature && m.imgs[k].essais < 3)).map(m => m.id);
  for (const id of jeux) {
    for (const k of ["boite", "cart", "fiche"]) {
      if (!navigator.onLine) return;
      const m = medias.get(id), v = m?.imgs[k];
      if (!v?.image || v.miniature || v.essais >= 3) continue;
      const mini = await copierImage(v.image);
      const x = medias.get(id);
      if (x && x.imgs[k].image === v.image) {
        x.imgs = { ...x.imgs, [k]: mini ? { image: v.image, miniature: mini, essais: 0 } : { ...v, essais: v.essais + 1 } };
        if (mini || navigator.onLine) ecrireMedia(x);
      }
      await new Promise(r => setTimeout(r, 400));
    }
  }
  if (aRefaire.length || jeux.length) rafraichir();
}

// ---------- 5. Affichage ----------

// Fiches visibles d'une page (type actuel, recherche, filtres, tri)
// (bêta) Filtres pour trier mes données : fiches incomplètes…
const FILTRES_BETA = {
  image:    { nom: "Sans affiche",       test: m => !m.image && !m.miniature },
  note:     { nom: "Sans note",          test: m => !m.note },
  date:     { nom: "Sans date",          test: m => !m.passages.length },
  genre:    { nom: "Sans genre",         test: m => !m.genres.length },
  tag:      { nom: "Sans tag",           test: m => !m.tags.length },
  createur: { nom: "Sans créateur",      test: m => !m.createur },
  annee:    { nom: "Sans année",         test: m => !m.annee },
  support:  { nom: "Sans support",       test: m => !m.support, jeux: true }
};
// Tous les mots tapés sont dans la fiche (titre, créateur, genres ou tags) ?
function contientMots(m, texte) {
  const mots = simplifier(texte).split(/\s+/).filter(Boolean);
  if (!mots.length) return true;
  const t = simplifier([m.titre, m.createur, m.genres.join(" "), m.tags.join(" ")].join(" "));
  return mots.every(x => t.includes(x));
}
// « Filtrer la liste » n'existe que sur PC : fenêtre rétrécie en vue téléphone, le filtre ne s'applique plus
const texteFiltre = () => estPC() ? ui.recherche : "";
function correspond(m) {
  if (!contientMots(m, texteFiltre())) return false;
  for (const f of ui.filtres) {
    const [genre, valeur] = [f[0], f.slice(2)];
    if (genre === "f" && !m.coeur) return false;
    if (genre === "t" && !m.tags.includes(valeur)) return false;
    if (genre === "g" && !m.genres.includes(valeur)) return false;
    if (genre === "b" && !FILTRES_BETA[valeur]?.test(m)) return false;
  }
  return true;
}
const rangSupport = m => { if (!m.support) return 1e4; const i = donnees.supports.indexOf(m.support); return i < 0 ? 1e3 : i; };
// trisPage = { film: { 0: "titre", 2: "vu" } }, triDepart = { 0, 2 } (Réglages). Anciennes clés tris / triDefaut ignorées exprès.
const triDe = page => [reglages.trisPage?.[ui.type]?.[page], reglages.triDepart?.[page]].find(t => TRIS_PAGE[page].includes(t)) || TRIS_PAGE[page][0];
// Jeux « Par plateforme » : s'ajoute au tri choisi (jamais dans En cours)
const parPlateforme = page => ui.type === "jeu" && page !== 1 && !!reglages.parPlateforme;
const fr = new Intl.Collator("fr", { sensitivity: "base", numeric: true });
function trier(liste, page, plateformes = parPlateforme(page)) {
  const tri = triDe(page);
  const f = {
    ajout: (a, b) => b.cree - a.cree,
    titre: (a, b) => fr.compare(a.titre, b.titre),
    // Prochaines sorties d'abord (la plus proche en premier), puis les titres déjà sortis, du plus récent au plus ancien
    sortie: (a, b) => {
      const x = cleSortie(a), y = cleSortie(b);
      return y.avenir - x.avenir || (x.avenir ? x.d.localeCompare(y.d) : y.d.localeCompare(x.d)) || fr.compare(a.titre, b.titre);
    },
    note: (a, b) => b.note - a.note || fr.compare(a.titre, b.titre),
    vu: (a, b) => valeurDate(dernierPassage(b)) - valeurDate(dernierPassage(a)) || b.cree - a.cree
  }[tri];
  // Plateformes dans l'ordre de la liste des supports (Réglages), sans plateforme à la fin
  return liste.sort(plateformes ? (a, b) => rangSupport(a) - rangSupport(b) || fr.compare(a.support || "", b.support || "") || f(a, b) : f);
}
// Catégories de la page « À voir / À jouer / À lire » : chacune a sa section,
// et les pastilles en haut de la page permettent d'en mélanger plusieurs.
const CATS_AVOIR = type => [
  { cle: "avoir", titre: MOTS[type].avoir },
  { cle: "revoir", titre: MOTS[type].revoir },
  ...(type === "jeu" ? [{ cle: "infini", titre: "Infini ∞" }] : []),
  { cle: "reserve", titre: "En réserve", pale: true }
];
function catsChoisies(type) {
  const c = reglages.categories?.[type];
  const possibles = CATS_AVOIR(type).map(x => x.cle);
  return Array.isArray(c) && c.some(x => possibles.includes(x)) ? c.filter(x => possibles.includes(x)) : possibles;
}
// Dans quelle catégorie de « À voir » tombe une fiche (une seule) ?
const categorieAvoir = m => statutsDe1(m).has("avoir") ? "avoir" : m.statut === "reserve" ? "reserve"
  : (m.type === "jeu" && m.infini) ? "infini" : m.revoir ? "revoir" : null;
// « En priorité » : seulement pour ce qui reste à voir (À voir, ou déjà vu mais À revoir / Infini)
const PRIO_MAX = 5;
const prioPossible = m => !m.aVerifier && (m.statut === "avoir" || (m.statut === "fini" && (m.revoir || (m.type === "jeu" && m.infini))));
const nbPrio = type => [...medias.values()].filter(x => x.type === type && x.prio && !x.aVerifier).length;
function basculerPrio(m) {
  if (!m.prio) {
    if (!prioPossible(m)) { afficherToast(`Seulement pour ce qui est ${MOTS[m.type].avoir.toLowerCase()}`); return; }
    if (nbPrio(m.type) >= PRIO_MAX) { afficherToast(`${PRIO_MAX} en priorité au maximum (${typeDe(m.type).nom.toLowerCase()}) : enlèves-en une d'abord`); vibrer("non"); return; }
  }
  majFiche(m, x => { x.prio = !x.prio; });
  vibrer("pas");
}
// Contenu d'une page : des sections { cle, titre, liste, pale }
function contenuPage(i, type = ui.type) {
  // (Menu de l'onglet Séries › « Mélanger » : les courts & anthologies apparaissent aussi dans les séries)
  const melange = type === "serie" && reglages.melangeCourts;
  const duType = [...medias.values()].filter(m => (m.type === type || (melange && m.type === "court")) && !m.aVerifier && correspond(m));
  let sections, prio = [];
  if (i === 0) {
    const choix = catsChoisies(type);
    // Les fiches en priorité sortent de leur catégorie et passent dans une section à part, tout en haut
    const enPrio = m => m.prio && prioPossible(m);
    prio = trier(duType.filter(m => enPrio(m) && choix.includes(categorieAvoir(m))), i, false);
    sections = CATS_AVOIR(type).filter(c => choix.includes(c.cle)).map(c => ({ ...c, liste: trier(duType.filter(m => categorieAvoir(m) === c.cle && !enPrio(m)), i) }));
  } else if (i === 1) {
    sections = [{ cle: "encours", titre: "", liste: trier(duType.filter(m => statutsDe1(m).has("encours")), i) }];
  } else {
    sections = [{ cle: "fini", titre: "", liste: trier(duType.filter(m => statutsDe1(m).has("fini")), i) },
      { cle: "abandon", titre: type === "serie" ? "Découvertes" : "Découverts", liste: trier(duType.filter(m => statutsDe1(m).has("abandon")), i), pale: true }];
  }
  sections = sections.filter(s => s.liste.length);
  // Menu Tags › « Tout mélangé » : une seule liste triée (les fiches en réserve / découvertes restent grisées)
  if (reglages.melange?.[type] && sections.length > 1) sections = [{ cle: "tout", titre: "", liste: trier(sections.flatMap(s => s.liste), i) }];
  if (prio.length) sections.unshift({ cle: "prio", titre: "En priorité", liste: prio });
  return { sections, tous: sections.flatMap(s => s.liste) };
}
// Fiche grisée dans les listes : en réserve ou découverte
const estPale = m => m.statut === "reserve" || m.statut === "abandon";
const vueActuelle = () => {
  const v = reglages.vues[ui.type] || "liste";
  return v === "tab" && !estPC() ? "liste" : v;
};

// Fin de la période d'une date partielle, comparable en texte (« 2026-12 » → « 2026-12-31 »)
const finBout = s => s.length === 4 ? `${s}-12-31` : s.length === 7 ? `${s}-31` : s;
// Pas encore sorti, avec une date plus précise que l'année
const sortAvenir = m => m.sortie.length > 4 && finBout(m.sortie) > jourActuel();
// (tri) sans date précise, l'année sert ; l'année en cours seule = on ne sait pas, donc rangée avec les titres sortis
function cleSortie(m) {
  const s = m.sortie || (m.annee ? String(m.annee) : ""), avenir = !!s && (s.length > 4 ? sortAvenir(m) : +s > new Date().getFullYear());
  return { s, avenir, d: s && finBout(s) };
}
const anOuSortie = m => sortAvenir(m) ? texteBout(lireBout(m.sortie), true) : m.annee;
// Petite ligne grise sous le titre : « 2024 · Science-fiction · S2/4 » (pas encore sorti : « 16 déc. 2026 »)
function meta(m) {
  const morceaux = [anOuSortie(m), m.genres[0]];
  return morceaux.filter(Boolean).map(echapper).join(" · ");
}
// Petit mot à côté du titre : « à revoir », « ∞ infini »
const marque = m => (m.type === "jeu" && m.infini) ? `<span class="rev">∞ infini</span>` : m.revoir ? `<span class="rev">${echapper(MOTS[m.type].revoir.toLowerCase())}</span>` : "";
// opts.page = page affichée (ruban « aussi en cours » des séries) ; opts.statut = montrer le statut (tomes d'une pile)
function ligneHTML(m, pale, opts = {}) {
  const saisons = suiviSaisons(m) ? `${bandeauHTML(m)}<span class="bande-txt">${echapper(resumeSaisons(m))}</span>` : "";
  const droite = opts.statut && m.statut !== "fini" ? `<span class="pastille-st-mini" style="--c:var(--st-${m.statut})">${nomStatut(m.statut, m.type)}</span>` : `${m.coeur ? ic("coeur", "coeur") : ""}${etoiles(m.note)}`;
  return `<button class="it ${pale ? "pale" : ""}" data-fiche="${m.id}">${jaquette(m)}
    <span class="it-txt"><span class="it-ti">${echapper(m.titre)}${marque(m)}</span><span class="it-me">${meta(m)}</span>${saisons}</span>
    <span class="it-rt">${rubanHTML(m, opts.page)}${droite}</span></button>`;
}
function carteHTML(m, pale) {
  return `<button class="mc ${pale ? "pale" : ""}" data-fiche="${m.id}">${jaquette(m, "grand", `${m.coeur ? `<span class="mc-coeur">${ic("coeur")}</span>` : ""}${(m.type === "jeu" && m.infini) ? `<span class="mc-rev">∞</span>` : m.revoir ? `<span class="mc-rev">${echapper(MOTS[m.type].revoir.replace("À ", ""))}</span>` : ""}`)}
    ${suiviSaisons(m) ? bandeauHTML(m) : ""}<span class="mc-ti">${echapper(m.titre)}</span>${etoiles(m.note)}</button>`;
}
// « Étape » d'une fiche selon le tri choisi : les listes sont coupées en paquets (★★★★★, 2019, M…)
// et la barre de défilement rapide montre l'étape où l'on arrive.
function etapeDe(m, tri) {
  if (tri === "note") return m.note ? "★".repeat(m.note) : "Sans note";
  if (tri === "sortie") {
    const { s, avenir } = cleSortie(m);
    return !s ? "Sans date" : !avenir ? s.slice(0, 4) : s.length === 4 ? `Courant ${s}` : texteBout(lireBout(s.slice(0, 7)), false);
  }
  if (tri === "titre") { const c = simplifier(m.titre).charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : "#"; }
  if (tri === "vu") {
    const d = lireDate(dernierPassage(m));
    return !d ? "Pas de date" : d.bloc || String(Math.floor(d.mois / 12));
  }
  if (!m.cree) return "Plus ancien";
  const d = new Date(m.cree);
  return `${NOMS_MOIS[d.getMonth()]} ${d.getFullYear()}`;
}
// Une liste avec ses titres d'étapes (seulement s'il y a au moins 2 étapes différentes).
// Chaque élément = { m } (une fiche), { m, saga } (une pile) ou { m, saison } (une saison seule).
// Tri par titre : pas de titres A, B, C dans la liste ; la lettre est seulement notée sur la 1re fiche
// de chaque lettre (data-etape) pour la bulle de la barre de défilement rapide.
// Jeux par plateforme : seulement les titres de plateformes (sinon titres en cascade).
function avecEtapes(elements, dessiner, page) {
  const plateformes = parPlateforme(page), tri = plateformes ? "" : triDe(page);
  const etapes = elements.map(e => plateformes ? e.m.support || "Sans plateforme" : etapeDe(e.m, tri));
  const plusieurs = plateformes || new Set(etapes).size > 1;
  const nouvelle = k => plusieurs && etapes[k] !== etapes[k - 1];
  if (tri === "titre") return elements.map((e, k) => nouvelle(k) ? dessiner(e).replace(/^(\s*<[a-z]+)/, `$1 data-etape="${echapper(etapes[k])}"`) : dessiner(e)).join("");
  return elements.map((e, k) => (nouvelle(k) ? `<div class="etape">${echapper(etapes[k])}</div>` : "") + dessiner(e)).join("");
}
// Statut d'une saison → section de page où elle va quand les saisons sont « séparées »
const SECTION_SAISON = { fini: "fini", encours: "encours", avoir: "avoir", arrete: "abandon" };
const PAGE_SECTIONS = { 0: ["avoir"], 1: ["encours"], 2: ["fini", "abandon"] };
// Transforme la liste d'une section en éléments : piles de sagas (mode groupé), saisons séparées…
function elementsDe(liste, cle, page) {
  const vus = new Set(), out = [];
  for (const m of liste) {
    // Séries suivies par saison, mode « séparé » : une ligne par saison de cette section
    if (suiviSaisons(m) && !groupe("serie")) {
      const voulues = cle === "tout" ? PAGE_SECTIONS[page] : [cle];
      const saisons = m.saisons.liste.filter(s => voulues.includes(SECTION_SAISON[s.statut]));
      if (saisons.length && ["fini", "encours", "avoir", "abandon", "tout"].includes(cle)) { saisons.forEach(s => out.push({ m, saison: s })); continue; }
    }
    const saga = TYPES_SAGA.includes(m.type) && groupe(m.type) ? sagaActive(m) : null;
    if (!saga) { out.push({ m }); continue; }
    if (vus.has(saga.id)) continue;   // la pile est déjà placée (à l'endroit de son 1er tome)
    vus.add(saga.id);
    out.push({ m, saga });
  }
  return out;
}
function pageHTML(i) {
  // (les catégories affichées et « Tout mélangé » se choisissent dans le menu Tags)
  const { sections } = contenuPage(i);
  if (!sections.length) {
    // Page vide : un bouton Ajouter pour savoir par où commencer (audit E1)
    return `<div class="vide-page">${texteFiltre() || ui.filtres.size ? "Aucun résultat"
      : `Rien ici pour l'instant<br><button class="btn pri vide-ajout" data-action="ajouter">${ic("plus", "s")}Ajouter</button>`}</div>`;
  }
  const vue = vueActuelle();
  // Titre de section : seulement s'il y a plusieurs sections (ou pour « Découverts »)
  const titre = (s, k) => s.cle === "prio" ? `<div class="sec sec-prio">${ic("epingle", "s")}${echapper(s.titre)}<span>${s.liste.length}/${PRIO_MAX}</span></div>`
    : s.cle === "abandon" ? `<div class="sec sec-prio sec-dec">${ic("barre", "s")}${echapper(s.titre)}</div>`
    : s.titre && (sections.length > 1 || i !== 0) && !(i === 2 && k === 0) ? `<div class="sec">${echapper(s.titre)}</div>` : "";
  // Section « En priorité » : ni piles de sagas ni titres d'étapes (5 fiches au plus)
  const corps = (s, dessiner) => s.cle === "prio" ? s.liste.map(m => dessiner({ m })).join("") : avecEtapes(elementsDe(s.liste, s.cle, i), dessiner, i);
  if (vue === "mosa") {
    const cols = zoomDe("mosa");
    const carte = e => e.saga ? pileHTML(e.saga, true) : e.saison ? carteSaisonHTML(e.m, e.saison) : carteHTML(e.m, estPale(e.m), i);
    return `<div class="mosa" style="--cols:${cols}" data-cols="${cols}">${sections.map((s, k) => titre(s, k) + corps(s, carte)).join("")}</div>`;
  }
  const ligne = e => e.saga ? pileHTML(e.saga, false) : e.saison ? ligneSaisonHTML(e.m, e.saison) : ligneHTML(e.m, estPale(e.m), { page: i });
  return `<div class="liste ${vue === "compact" ? "compacte" : ""} z${zoomDe(vue)}">${sections.map((s, k) => titre(s, k) + corps(s, ligne)).join("")}</div>`;
}

// --- Séries suivies par saison : bandeau (une case par saison) et petit résumé ---
function bandeauHTML(m) {
  return `<span class="bandeau">${m.saisons.liste.map(s => `<i class="b-${s.statut}" title="Saison ${s.n} : ${NOMS_SAISON[s.statut]}"></i>`).join("")}</span>`;
}
// « S1–2 vues · S3 en cours · S4 pas vue »
function resumeSaisons(m) {
  const morceaux = [];
  for (const s of m.saisons.liste) {
    const der = morceaux[morceaux.length - 1];
    if (der && der.statut === s.statut && der.fin === s.n - 1) der.fin = s.n; else morceaux.push({ statut: s.statut, debut: s.n, fin: s.n });
  }
  const mot = (st, plus) => ({ fini: plus ? "vues" : "vue", encours: "en cours", avoir: "à voir", arrete: plus ? "pas vues" : "pas vue" }[st]);
  return morceaux.map(x => `S${x.debut}${x.fin > x.debut ? `–${x.fin}` : ""} ${mot(x.statut, x.fin > x.debut)}`).join(" · ");
}
// Ruban « aussi en cours » : la série apparaît aussi dans une autre page
function rubanHTML(m, page) {
  if (!suiviSaisons(m) || page == null) return "";
  const s = statutsDe1(m), autres = [];
  if (page !== 1 && s.has("encours")) autres.push("en cours");
  if (page !== 2 && s.has("fini")) autres.push("vue");
  if (page !== 0 && s.has("avoir")) autres.push("à voir");
  return autres.length ? `<span class="ruban">aussi ${autres.join(", ")}</span>` : "";
}
function ligneSaisonHTML(m, s) {
  const v = { titre: m.titre, image: s.image || m.image, miniature: s.image ? "" : m.miniature };
  return `<button class="it une-saison ${s.statut === "arrete" ? "pale" : ""}" data-fiche="${m.id}">${vignette(v)}
    <span class="it-txt"><span class="it-ti">${echapper(m.titre)} <b class="num-s">S${s.n}</b></span><span class="it-me">Saison ${s.n} · ${NOMS_SAISON[s.statut]}</span></span>
    <span class="it-rt">${etoiles(s.note)}</span></button>`;
}
function carteSaisonHTML(m, s) {
  const v = { titre: m.titre, image: s.image || m.image, miniature: s.image ? "" : m.miniature };
  return `<button class="mc une-saison ${s.statut === "arrete" ? "pale" : ""}" data-fiche="${m.id}">${vignette(v, "grand")}<span class="mc-s">S${s.n}</span>
    <span class="mc-ti">${echapper(m.titre)}</span>${etoiles(s.note)}</button>`;
}

// --- Piles de sagas (mode groupé) : cartes empilées + bandeau « SAGA · 8 films » ; toucher = la bulle ---
function pileHTML(s, mosa) {
  const tomes = tomesDe(s), couv = { ...couvertureSaga(s, tomes), type: s.type, support: tomes.find(t => formeCartouche(t))?.support };   // jeux : cartouche du 1er titre qui a un support
  const nb = nbTitres(s.type, tomes.length);
  if (mosa) {
    // (cartouches et disques de jeux : pas de bandeau sur une forme découpée, juste le nombre)
    const marque = formeCartouche(couv) ? `<span class="nb">${tomes.length}</span>` : `<span class="saga-bandeau"><b>SAGA</b><span>${nb}</span></span>`;
    return `<button class="mc pile" data-pile="${s.id}">${jaquette(couv, "grand")}${marque}
      <span class="mc-ti">${echapper(s.nom)}</span>${etoiles(s.note)}</button>`;
  }
  const finis = tomes.filter(t => t.statut === "fini").length;
  const lus = finis ? `${finis} ${MOTS[s.type].fini.toLowerCase()}${finis > 1 ? "s" : ""}` : "";
  const prog = `<span class="prog">${tomes.map(t => `<i class="b-${t.statut}"></i>`).join("")}</span>`;
  return `<button class="it pile" data-pile="${s.id}"><span class="pile-vg">${jaquette(couv)}</span>
    <span class="it-txt"><span class="it-ti">${echapper(s.nom)}</span><span class="it-me"><b class="tag-saga">SAGA</b>${[nb, lus, tomes[0]?.createur].filter(Boolean).map(echapper).join(" · ")}</span>${prog}</span>
    <span class="it-rt">${etoiles(s.note)}</span></button>`;
}

// ---------- Zoom des listes (pincer à deux doigts ; sur PC : Ctrl + molette) ----------
// Liste et Compacte : 4 niveaux (0 grande, 1 normale, 2 petite, 3 deux colonnes).
// Mosaïque : nombre de colonnes, de 2 (gros) à 6 (petit). Gardé par type et par appareil.
function zoomDe(vue) {
  const z = reglages.zooms?.[`${ui.type}-${vue === "mosa" ? "mosa" : "liste"}`];
  return vue === "mosa" ? (z >= 2 && z <= 6 ? z : 4) : (z >= 0 && z <= 3 ? z : 1);
}
// pas > 0 = zoomer (plus gros), < 0 = dézoomer (plus petit, plus de titres à l'écran).
// Renvoie le nombre de crans vraiment faits (0 si on est déjà au bout).
// depart = échelle de départ de l'animation (pour finir en douceur un pincement), origine = point fixe
function changerZoom(pas, { depart = null, origine = "50% 0" } = {}) {
  const vue = vueActuelle();
  if (vue === "tab" || adresse.frise) return 0;
  const mosa = vue === "mosa", z = zoomDe(vue);
  const n = mosa ? Math.max(2, Math.min(6, z - pas)) : Math.max(0, Math.min(3, z - pas));
  if (n === z) return 0;
  changerReglage("zooms", { ...(reglages.zooms || {}), [`${ui.type}-${mosa ? "mosa" : "liste"}`]: n });
  // On garde à peu près l'endroit où l'on était dans la liste
  const p = pageAffichee(), ratio = p ? p.scrollTop / Math.max(1, p.scrollHeight - p.clientHeight) : 0;
  rendreContenu();
  const p2 = pageAffichee(), el = p2?.firstElementChild;
  if (p2) p2.scrollTop = ratio * (p2.scrollHeight - p2.clientHeight);
  if (el) {
    el.style.transformOrigin = origine;
    animer(el, [{ transform: `scale(${depart ?? (pas > 0 ? .92 : 1.08)})` }, { transform: "none" }], { duration: 260, easing: DOUX });
  }
  vibrer();
  return z - n;
}

// --- Barre de gauche (PC) ---
function rendreCote() {
  if (!estPC()) { $("cote").innerHTML = ""; return; }
  if (!$("recherche-pc")) {
    $("cote").innerHTML = `<div class="logo"><img referrerpolicy="no-referrer" src="icones/icone.svg" alt="" width="22" height="22">Médiathèque</div>
      <label class="chercher">${ic("cherche", "s")}<input id="recherche-pc" type="search" placeholder="Filtrer la liste" aria-label="Filtrer la liste"></label>
      <div id="cote-nav" class="cote-nav"></div>`;
  }
  $("recherche-pc").value = ui.recherche;
  $("cote-nav").innerHTML = `<div class="groupe">Bibliothèque</div>
    ${TYPES.map(t => `<button class="nav ${!adresse.frise && t.id === ui.type ? "on" : ""}" data-type="${t.id}">${ic(t.id)}${t.nom}</button>`).join("")}
    <div class="groupe">Historique</div>
    <button class="nav ${adresse.frise ? "on" : ""}" data-action="frise">${ic("frise")}Frise</button>
    <button class="nav bas" data-aller="reglages">${ic("regl")}Réglages</button>`;
}

// --- En-tête ---
// La page affichée (élément HTML) dans la piste
const pageAffichee = () => document.querySelector(`#piste .page[data-page-num="${ui.page}"]`);
function rendreEntete() {
  pageValide();
  const t = typeDe(ui.type);
  if (adresse.frise) {
    const seg = `<div class="seg frise-choix">${FRISES.map(f => `<button data-frise="${f.id}" aria-pressed="${reglages.frise === f.id}">${f.nom}</button>`).join("")}</div>`;
    $("entete").innerHTML = estPC()
      ? `<div class="pc-tete"><h1>Frise</h1>${seg}<span class="sp"></span></div>`
      : `<div class="tel-tete"><button class="btn-icone" data-action="fermer-frise" aria-label="Retour">${ic("retour")}</button><h1 class="frise-titre">Frise</h1>${seg}</div>`;
    return;
  }
  if (estPC()) {
    retenir(".statuts .sind");
    $("entete").innerHTML = `<div class="pc-tete"><h1>${t.nom}</h1>
      <div class="statuts">${pagesDe(ui.type).map(i => `<button class="st ${i === ui.page ? "on" : ""}" data-page="${i}" style="--c:${couleurPage(i)}">${ic(PAGES[i].icone)}${nomPage(i, ui.type)}</button>`).join("")}<i class="sind"></i></div>
      <span class="sp"></span><button class="btn pri" data-action="recherche" title="Chercher dans ma collection ou ajouter un titre (Ctrl K)">${ic("cherche", "s")}Chercher / Ajouter</button></div>`;
    poserTraitStatut();
  } else {
    $("entete").innerHTML = `<div class="tel-tete"><div class="titreS"><small>${t.nom}</small>
        <button class="dtitre" id="dtitre" style="color:${couleurPage(ui.page)}"><span class="dmot">${nomPage(ui.page, ui.type)}</span>${ic("bas", "s")}</button></div>
      <button class="btn-icone" data-action="frise" aria-label="Frise">${ic("frise")}</button>
      <button class="btn-icone" data-aller="reglages" aria-label="Réglages">${ic("regl")}</button></div>
      <div class="points">${pagesDe(ui.type).map(i => `<i class="${i === ui.page ? "on" : ""}" data-page="${i}" style="--c:${couleurPage(i)}"></i>`).join("")}</div>`;
  }
}
// Les « plaquettes » (trait sous le statut, pastille des vues, onglet du bas) glissent
// d'un choix à l'autre. Quand la barre est redessinée, la nouvelle plaquette repart
// de l'ancienne position, puis glisse jusqu'au nouveau choix.
const anciennes = {};
function retenir(sel) { const p = document.querySelector(sel); if (p && p.style.width) anciennes[sel] = { l: p.style.left, w: p.style.width }; }
function poserPlaquette(selPlaquette, selChoix) {
  const p = document.querySelector(selPlaquette), on = document.querySelector(selChoix);
  if (!p) return;
  if (!on) { p.style.opacity = 0; return; }
  p.style.opacity = 1;
  const a = anciennes[selPlaquette];
  delete anciennes[selPlaquette];
  if (a && !p.style.width && animOK()) {
    p.style.transition = "none"; p.style.left = a.l; p.style.width = a.w;
    p.getBoundingClientRect();          // force le navigateur à poser l'ancienne position
    p.style.transition = "";
  }
  p.style.left = on.offsetLeft + "px"; p.style.width = on.offsetWidth + "px";
}
const poserTraitStatut = () => poserPlaquette(".statuts .sind", ".statuts .st.on");

// --- Outils : tags, tri, vues ---
// Jeux : un seul bouton, sa bulle réunit plateformes, sagas et cartouches / boîtes
function ouvrirMenuJeux(ancre) {
  const inter = on => `<i class="m-inter ${on ? "on" : ""}"></i>`;
  const items = [
    ...(ui.page !== 1 ? [{ html: `${ic("console", "s")}Par plateforme${inter(parPlateforme(ui.page))}`, faire: () => changerReglage("parPlateforme", !reglages.parPlateforme) }] : []),
    { html: `${ic("pile", "s")}Sagas groupées${inter(groupe("jeu"))}`, faire: () => changerReglage("groupes", { ...(reglages.groupes || {}), jeu: !groupe("jeu") }) },
    ...MODES_JEUX.map(m => ({ html: `${ic(m.icone, "s")}${m.court}`, coche: modeJeux() === m.id, faire: () => changerReglage("jeux", m.id) }))
  ];
  ouvrirMenu(ancre, items, i => { items[i].faire(); rendreOutils(); rendreContenu(); vibrer(); });
}
function rendreOutils() {
  if (adresse.frise) {
    $("outils").innerHTML = `<div class="puces">${TYPES.map(t => `<button class="puce" data-frise-type="${t.id}" aria-pressed="${ui.friseTypes.has(t.id)}">${ic(t.id, "s")}${t.nom}</button>`).join("")}</div>`;
    return;
  }
  const vues = VUES.filter(v => v.id !== "tab" || estPC());
  const vue = vueActuelle();
  retenir(".vues .vind");
  $("outils").innerHTML = `<button class="btn outil ${ui.filtres.size ? "actif" : ""}" data-action="menu-tags">${ic("tag", "s")}Tags${ui.filtres.size ? `<i class="pastille"></i>` : ""}</button>
    ${ui.page === 1 ? "" : `<button class="btn outil" data-action="menu-tri">${ic("tri", "s")}<span class="tri-nom">${!estPC() ? TRIS[triDe(ui.page)].replace(/^Date d(e |')/, "").replace(/^./, c => c.toUpperCase()) : TRIS[triDe(ui.page)]}</span>${ic("bas", "s fl")}</button>`}
    <span class="sp"></span>
    ${ui.type === "jeu" ? `<button class="btn outil menu-jeux" data-action="menu-jeux" title="Affichage des jeux" aria-label="Affichage des jeux">${ic("jeu", "s")}${estPC() ? "<span>Affichage</span>" : ""}${ic("bas", "s fl")}</button>`
      : TYPES_SAGA.includes(ui.type) || ui.type === "serie" ? `<button class="pile-btn ${groupe(ui.type) ? "on" : ""}" data-action="pile" title="${groupe(ui.type) ? (ui.type === "serie" ? "Séries groupées (toucher : saisons séparées)" : "Sagas groupées (toucher : tomes séparés)") : "Séparé (toucher : grouper)"}" aria-label="Grouper ou séparer">${ic("pile", "s")}</button>` : ""}
    <div class="vues"><i class="vind"></i>${vues.map(v => `<button data-vue="${v.id}" class="${v.id === vue ? "on" : ""}" title="${v.nom}" aria-label="${v.nom}">${ic(v.icone, "s")}${estPC() && v.id === vue ? `<span>${v.nom}</span>` : ""}</button>`).join("")}</div>`;
  poserPastilleVues();
}
const poserPastilleVues = () => poserPlaquette(".vues .vind", ".vues button.on");

// --- Contenu : les 3 pages côte à côte (qu'on fait glisser), le tableau, ou la frise ---
let tableauEnEdition = false;
function rendreContenu() {
  if (adresse.frise) { rendreFrise(); return; }
  if (vueActuelle() === "tab") { if (!tableauEnEdition) rendreTableau(); return; }
  // On garde la position de défilement de chaque page quand on redessine
  const defil = {};
  document.querySelectorAll("#contenu .page").forEach(p => { defil[p.dataset.pageNum] = p.scrollTop; });
  pageValide();
  const vis = pagesDe(ui.type), pages = vis.map(pageHTML), decalage = `translateX(${-vis.indexOf(ui.page) * 100 / vis.length}%)`;
  // Perf : mêmes pages déjà à l'écran → on ne remplace que celles dont le HTML a changé (_html = dernier HTML posé)
  const piste = $("piste");
  if (piste && [...piste.children].map(p => p.dataset.pageNum).join() === vis.join()) {
    [...piste.children].forEach((p, k) => {
      if (p._html === pages[k]) return;
      p.innerHTML = p._html = pages[k];
      if (defil[vis[k]]) p.scrollTop = defil[vis[k]];
    });
    // (page changée sans allerPage : on se cale sans glisser)
    if (piste._page !== ui.page) { piste.style.transition = "none"; piste.style.transform = decalage; piste._page = ui.page; }
    marquerSel(); majDefil();
    return;
  }
  $("contenu").innerHTML = `<div class="piste" id="piste" style="width:${vis.length * 100}%;transform:${decalage}">${vis.map((i, k) =>
    `<div class="page" data-page-num="${i}" style="width:${100 / vis.length}%">${pages[k]}</div>`).join("")}</div>
    <div class="defil" id="defil" hidden><i class="defil-poignee"></i><span class="defil-bulle"></span></div>`;
  $("piste")._page = ui.page;
  document.querySelectorAll("#contenu .page").forEach((p, k) => { p._html = pages[k]; if (defil[p.dataset.pageNum]) p.scrollTop = defil[p.dataset.pageNum]; });
  marquerSel(); majDefil();
}
// Fiche ouverte surlignée : hors du HTML des pages, sinon ouvrir une fiche les ferait toutes redessiner
function marquerSel() {
  document.querySelectorAll("#piste .sel").forEach(e => e.classList.remove("sel"));
  if (adresse.fiche) document.querySelectorAll(`#piste [data-fiche="${CSS.escape(adresse.fiche)}"]:not(.une-saison)`).forEach(e => e.classList.add("sel"));
}
// Retour du réseau : les affiches qui avaient échoué (img retirée) sont retentées
addEventListener("online", () => { if (!$("piste")) return; [...$("piste").children].forEach(p => { p._html = null; }); rendreContenu(); });

// --- Onglets du bas (téléphone) ---
function rendreOnglets() {
  if (estPC()) { $("onglets").innerHTML = ""; return; }
  retenir("#onglets .oind");
  // L'onglet Séries devient « Courts » quand on est dans les courts & anthologies (appui long = choisir)
  $("onglets").innerHTML = `<i class="oind"></i>${TYPES.filter(t => t.id !== "court").map(t => {
    const id = t.id === "serie" && ui.type === "court" ? "court" : t.id, tt = typeDe(id);
    return `<button class="og ${id === ui.type && !adresse.frise ? "on" : ""}" data-type="${id}" ${t.id === "serie" ? "data-sous-type" : ""}>${ic(id)}<span>${tt.court || tt.nom}</span></button>`;
  }).join("")}`;
  poserPlaquetteOnglets();
}
const poserPlaquetteOnglets = () => poserPlaquette("#onglets .oind", "#onglets .og.on");

// --- Le tableau (PC) : on écrit directement dans les cases ---
function rendreTableau() {
  const { sections, tous } = contenuPage(ui.page);
  const pales = new Set(tous.filter(estPale));
  const ligne = m => `<tr data-id="${m.id}" class="${adresse.fiche === m.id ? "sel" : ""} ${pales.has(m) ? "pale" : ""}">
    <td data-col="vg">${jaquette(m, "mini")}</td>
    <td data-col="titre" class="t-titre">${echapper(m.titre)}</td>
    <td data-col="annee"${sortAvenir(m) ? ` title="${texteBout(lireBout(m.sortie), false)}"` : ""}>${sortAvenir(m) ? m.sortie.split("-").map((x, i) => i ? x : x.slice(2)).reverse().join("/") : m.annee || ""}</td>
    <td data-col="statut"><span class="pil"><i class="dot" style="background:var(--st-${m.statut})"></i>${nomStatut(m.statut, m.type)}</span></td>
    <td data-col="note">${etoiles(m.note) || `<span class="vide-n">—</span>`}</td>
    <td data-col="coeur" class="t-coeur ${m.coeur ? "on" : ""}">${ic("coeur")}</td>
    ${ui.page === 0 ? `<td data-col="prio" class="t-prio ${m.prio ? "on" : ""}" title="${prioPossible(m) ? "En priorité" : ""}">${prioPossible(m) ? ic("epingle") : ""}</td>` : ""}
    <td data-col="vu">${echapper(m.passages.map(texteCourt).join(" · "))}</td>
    <td data-col="support">${echapper(m.support)}</td>
    <td data-col="tags">${echapper(m.tags.join(", "))}</td></tr>`;
  // Colonnes : largeur réglée en glissant le bord de l'en-tête (le titre prend la place qui reste)
  const COLS = [["vg", "", 44], ["titre", "Titre", null], ["annee", "Année", 78], ["statut", "Statut", 118], ["note", "Note", 88],
    ["coeur", "♥", 36], ...(ui.page === 0 ? [["prio", "Prio", 44]] : []), ["vu", MOTS[ui.type].passage, 140], ["support", "Support", 110], ["tags", "Tags", 120]];
  // Le titre garde toujours au moins 160 px : s'il manque de place, le tableau défile de côté
  const fixe = COLS.reduce((s, [k, , w]) => s + (w ? (reglages.colonnes[k] || w) : 0), 0);
  $("contenu").innerHTML = `<div class="tab-wrap"><table class="tableau" style="min-width:${fixe + 160}px">
    <colgroup>${COLS.map(([k, , w]) => `<col data-col="${k}" ${w ? `style="width:${reglages.colonnes[k] || w}px"` : ""}>`).join("")}</colgroup>
    <thead><tr>${COLS.map(([k, n, w], i) => `<th>${n}${w && k !== "vg" ? `<i class="redim-col" data-col="${k}" title="Glisser pour élargir"></i>` : ""}</th>`).join("")}</tr></thead>
    <tbody>${tous.map(ligne).join("")}
      <tr class="nouveau"><td>${ic("plus", "s")}</td><td colspan="${COLS.length - 1}"><input id="tab-nouveau" placeholder="Nouveau titre… (Entrée pour ajouter)" autocomplete="off"></td></tr></tbody></table></div>`;
}

// --- La frise ---
function evenementsFrise() {
  const evs = [];
  medias.forEach(m => {
    if (ui.friseTypes.size && !ui.friseTypes.has(m.type)) return;
    m.passages.forEach((p, k) => {
      const d = lireDate(p);
      if (!d || d.ouvert || m.aVerifier) return;   // pas encore fini (ou pas encore vérifié) : pas dans la frise
      evs.push({ id: m.id, titre: m.titre, type: m.type, enfance: !!d.enfance, ado: !!d.ado, bloc: d.bloc || "", mois: d.mois, precision: d.precision, jour: d.jour,
        libelle: d.periode ? texteDate(p, true).replace(/ \d{4}$/, "") : "", debut: d.periode ? d.debut : null, note: m.note, coeur: m.coeur, fois: k + 1, vignette: vignette(m, "fv"), tri: valeurDate(p) });
    });
    // Séries suivies par saison : chaque date de saison est un événement « Série · S2 »
    if (suiviSaisons(m) && !m.aVerifier) m.saisons.liste.forEach(s => s.passages.forEach(p => {
      const d = lireDate(p);
      if (!d || d.ouvert) return;
      const v = vignette({ titre: m.titre, image: s.image || m.image, miniature: s.image ? "" : m.miniature }, "fv");
      evs.push({ id: m.id, titre: `${m.titre} · S${s.n}`, type: m.type, enfance: !!d.enfance, ado: !!d.ado, bloc: d.bloc || "", mois: d.mois, precision: d.precision, jour: d.jour,
        libelle: d.periode ? texteDate(p, true).replace(/ \d{4}$/, "") : "", debut: d.periode ? d.debut : null, note: s.note, coeur: false, fois: 1, vignette: v, tri: valeurDate(p) });
    }));
  });
  return evs.sort((a, b) => b.tri - a.tri);
}
function rendreFrise() {
  $("contenu").innerHTML = `<div class="frise frise-${reglages.frise}">${dessinerFrise(reglages.frise, evenementsFrise(), { pc: estPC(), types: ordreTypes() })}</div>`;
  // La frise horizontale s'ouvre sur aujourd'hui (tout à droite)
  const d = document.querySelector(".fh-defile");
  if (d) d.scrollLeft = d.scrollWidth;
}

// Dessine tout l'écran (doux = données arrivées : pas d'animation, on ne casse pas une saisie)
function rendreTout(opts = {}) {
  majMiseEnPage();
  document.body.dataset.frise = adresse.frise ? "oui" : "non";
  rendreCote();
  rendreEntete();
  rendreOutils();
  rendreContenu();
  rendreOnglets();
  $("fab").hidden = estPC() || !!adresse.frise;
  rendreFiche(opts);
  rendreFenetre(opts);
}

// ---------- 6. La fiche ----------
function ficheHTML(m) {
  const mots = MOTS[m.type];
  // À voir / en réserve : pas encore vu, donc ni note ni dates (l'avis reste, pour noter une envie)
  const pasEncoreVu = m.statut === "avoir" || m.statut === "reserve";
  const src = adresseImage(m.miniature || m.image);
  const supports = [...new Set([...donnees.supports, m.support].filter(Boolean))];
  const tousTags = [...new Set([...medias.values()].flatMap(x => x.tags))].sort((a, b) => a.localeCompare(b, "fr"));
  const s = m.saisons;
  // Séries : suivi saison par saison (chaque saison a son statut, sa note, son image, ses dates)
  const saisons = m.type !== "serie" ? "" : `
    <div class="bloc"><span class="k">Par saison</span><span class="v"><button class="tog ${s.actif ? "on" : ""}" data-action="saisons" role="switch" aria-checked="${s.actif}" aria-label="Suivre par saison"></button>
      ${ui.chargeSaisons ? `<span class="aj-info">Recherche des saisons…</span>` : ""}</span></div>
    ${s.actif ? `<div class="saisons-l">${s.liste.map(x => `
      <div class="saison-l ${x.statut === "arrete" ? "pale" : ""}">
        <button class="saison-img" data-saison-menu="${x.n}" aria-label="Saison ${x.n} : image, dates…">${vignette({ titre: m.titre, image: x.image || m.image, miniature: x.image ? "" : m.miniature }, "s-vg")}<b class="s-n">S${x.n}</b></button>
        <span class="saison-mid"><span class="note">${[1, 2, 3, 4, 5].map(i => `<button class="et ${i <= x.note ? "on" : ""}" data-saison-note="${x.n}:${i}" aria-label="${i} étoile${i > 1 ? "s" : ""}">★</button>`).join("")}</span>
          <span class="saison-dates">${x.passages.map(p => echapper(texteCourt(p))).join(" · ")}</span></span>
        <button class="saison-st st-${x.statut}" data-saison-statut="${x.n}">${NOMS_SAISON[x.statut]}${ic("bas", "s")}</button></div>`).join("")}
      <div class="saisons-bas"><button class="chip plus" data-action="saison-plus">+ Saison</button><button class="chip" data-action="saisons-tvmaze">${ic("cherche", "s")}Mettre à jour</button></div></div>` : ""}`;
  const passages = m.passages.map((p, k) => pastilleDate(p, `data-passage="${k}"`)).join("");
  return `<div class="fi-fond" style="background:${degrade(m.titre)}">${src ? `<img referrerpolicy="no-referrer" src="${echapper(src)}" alt="" onerror="this.remove()">` : ""}</div>
    <div class="fi-tete"><button class="fi-aff-btn" data-action="choisir-affiche" aria-label="Changer l'affiche">${imageFiche(m)}<span class="fi-crayon">${ic("crayon")}</span></button>
      <div class="fi-tt"><h2>${echapper(m.titre)}</h2>
        <div class="fi-me">${[m.annee, m.createur].filter(Boolean).map(echapper).join(" · ")}${sagaPar(m.saga) ? `<br><span class="fi-saga">${ic("pile", "s")}${echapper(sagaPar(m.saga).nom)} · ${MOT_UN[m.type]} n° ${numeroDans(sagaPar(m.saga), m)}</span>` : ""}${m.genres.length ? `<br>${echapper(m.genres.join(", "))}` : ""}</div></div>
      <div class="fi-btns"><button class="btn-icone" data-action="menu-fiche" aria-label="Plus d'actions">${ic("dots")}</button>
        ${estPC() ? `<button class="btn-icone" data-action="fermer-fiche" aria-label="Fermer">${ic("x")}</button>` : ""}</div></div>
    <div class="fi-actions">
      <button class="btn" data-action="ajout-passage">${ic("oeil", "s")}+ ${mots.passage}</button>
      <button class="btn coeur-btn ${m.coeur ? "on" : ""}" data-action="coeur" aria-label="Coup de cœur">${ic("coeur")}</button></div>
    <!-- Statut (grande pastille avec son icône) et « À revoir / À rejouer / À relire » (petit, discret) au même niveau -->
    <div class="duo">
      <button class="pastille-st" data-action="menu-statut" style="--c:var(--st-${m.statut})">${ic(ICONE_STATUT[m.statut])}<span>${nomStatut(m.statut, m.type)}<small>Statut</small></span>${ic("bas", "s fl")}</button>
      ${m.type === "jeu"
        // Jeux : un seul petit bouton, au choix « À rejouer » ou « Infini ∞ » (ou rien)
        ? `<button class="pastille-rev ${m.revoir || m.infini ? "on" : ""}" data-action="menu-rejouer">${m.infini ? `${ic("infini", "s")}Infini` : `${ic("rejouer", "s")}À rejouer`}${ic("bas", "s")}</button>`
        : `<button class="pastille-rev ${m.revoir ? "on" : ""}" data-action="revoir" aria-pressed="${m.revoir}">${ic("rejouer", "s")}${mots.revoir}</button>`}
      ${prioPossible(m) ? `<button class="pastille-rev prio-btn ${m.prio ? "on" : ""}" data-action="prio" aria-pressed="${m.prio}" title="Remonte en haut de « ${MOTS[m.type].avoir} » (${PRIO_MAX} au plus)">${ic("epingle", "s")}Priorité</button>` : ""}
    </div>
    <div class="fi-blocs">
      ${pasEncoreVu ? "" : `<div class="bloc"><span class="k">Note</span><span class="v note">${[1, 2, 3, 4, 5].map(i => `<button class="et ${i <= m.note ? "on" : ""}" data-note="${i}" aria-label="${i} étoile${i > 1 ? "s" : ""}">★</button>`).join("")}
        <button class="et-q ${m.notePlusTard ? "on" : ""}" data-action="note-plustard" aria-pressed="${m.notePlusTard}" title="Je noterai plus tard" aria-label="Je noterai plus tard">?</button>
        <button class="coeur-btn b-coeur ${m.coeur ? "on" : ""}" data-action="coeur" aria-label="Coup de cœur">${ic("coeur")}</button></span></div>`}
      ${m.type === "livre" || !(m.sortie || m.annee) ? "" : `<div class="bloc"><span class="k">Sortie</span><span class="v">${m.sortie ? texteBout(lireBout(m.sortie), false) : m.annee}</span></div>`}
      ${saisons}
      ${pasEncoreVu ? "" : `<div class="bloc"><span class="k">${mots.passage}</span><span class="v passages">${passages}<button class="chip plus" data-action="ajout-passage">+ Ajouter</button></span></div>`}
      ${m.type !== "jeu" ? "" : `<div class="bloc"><span class="k">Support</span><span class="v"><select data-champ="support" aria-label="Support">
        <option value="">—</option>${supports.map(x => `<option ${x === m.support ? "selected" : ""}>${echapper(x)}</option>`).join("")}<option value="__autre">Ajouter un support…</option></select></span></div>`}
      <div class="bloc"><span class="k">Tags</span><span class="v tags">${m.tags.map(t => `<button class="chip tag" data-suppr-tag="${echapper(t)}" title="Enlever">${echapper(t)}<span class="x">×</span></button>`).join("")}
        <input data-champ="tag" list="liste-tags" placeholder="+ tag" aria-label="Ajouter un tag"><datalist id="liste-tags">${tousTags.map(t => `<option value="${echapper(t)}">`).join("")}</datalist></span></div>
      <textarea class="avis" data-champ="avis" rows="2" placeholder="Mon avis…" aria-label="Mon avis">${echapper(m.avis)}</textarea>
      <!-- « Voir aussi » : un bouton sous la fiche, qui la déplie (comme « lire la suite ») -->
      ${voirAussiActif() ? `<button class="va-btn ${ui.vaOuvert ? "ouvert" : ""}" data-action="voir-aussi" aria-expanded="${!!ui.vaOuvert}">${ic("etoile", "s")}Voir aussi${ic("bas", "s fl")}</button>
      <div class="va" id="va" ${ui.vaOuvert ? "" : "hidden"}>${ui.vaOuvert ? vaHTML(m) : ""}</div>` : ""}
    </div>`;
}
const ICONE_STATUT = { avoir: "savoir", encours: "sencours", fini: "ok", reserve: "boite", abandon: "barre" };

// --- Saisir une date ou une période (fiche, saisons et mode Trier) ---
// Grille : bandeau d'années + 12 mois (+ jours) ; 1re touche = début, 2e = fin (période), mois comme jours. Case à taper en haut.
// État : { de, a : bouts ("2023", "2023-10", "2023-10-12" ; a vide = date seule), an : année de la grille,
//   clic : 1 = la prochaine touche donne la fin, ouvert : « en cours », jour / saisons : rangées dépliées,
//   texte : ce qui est tapé, remplace : n° du passage modifié }
function etatPeriode(passage = "", remplace = null) {
  const e = { de: "", a: "", an: new Date().getFullYear(), clic: 0, ouvert: false, jour: false, saisons: false, texte: "", remplace };
  if (!passage || estBloc(passage)) return e;
  const [x, y = ""] = passage.split("/");
  return { ...e, de: x, a: y, an: +(y || x).slice(0, 4) || e.an, ouvert: passage.endsWith("/"), jour: x.length > 7 || y.length > 7 };
}
// Le passage saisi (ou "" si la saisie est incomplète)
function lirePeriode(e) {
  if (e.texte.trim() && !lireSaisie(e.texte)) return "";
  let de = e.de, a = e.a;
  if (!lireBout(de) || (a && !lireBout(a))) return "";
  if (!a) return e.ouvert ? `${de}/` : de;
  if (a === de) return de;
  if (valeurBout(a) < valeurBout(de)) [de, a] = [a, de];
  return `${de}/${a}`;
}
// Texte tapé : tout ce que lit l'import Excel, plus « mars 24 », « 3/24 », « 12/03/2024 », « oct - déc 23 »,
// « du 3 au 18 déc 26 », « 3/12 - 18/12/26 » (début incomplet : complété par la fin)
function lireSaisie(t) {
  const an = y => y.length === 2 ? (+y <= new Date().getFullYear() % 100 ? 2000 : 1900) + +y : +y;
  const bout = x => {
    let m;
    if ((m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{2}|\d{4})$/.exec(x))) return `${an(m[3])}-${deuxChiffres(+m[2])}-${deuxChiffres(+m[1])}`;
    if ((m = /^(\d{1,2})[/.](\d{2}|\d{4})$/.exec(x))) return `${an(m[2])}-${deuxChiffres(+m[1])}`;
    return x.replace(/([a-z.]) (\d{2})$/, (_, l, y) => `${l} ${an(y)}`);
  };
  const s = simplifier(t).replace(/\s+/g, " ").trim().replace(/^du /, "").replace(/\b1er\b/g, "1")
    .replace(/^(\d{1,2}) ?[-–] ?(\d{1,2}) (?=[a-z])/, "$1 → $2 ").replace(/ (?:-|–|a|au|jusqu'a) /g, " → ");
  if (!s) return "";
  const l = s.split(" → ");
  if (l.length === 2) {
    const fin = boutDuTexte(bout(l[1]).replace(/\./g, "")), m = /^(\d{1,2})(?:[/.](\d{1,2}))?$/.exec(l[0]);
    if (m && fin.length === 10 && (!m[2] || +m[2] <= 12)) l[0] = `${fin.slice(0, 4)}-${m[2] ? deuxChiffres(+m[2]) : fin.slice(5, 7)}-${deuxChiffres(+m[1])}`;
  }
  const v = dateDuTexte(l.map(bout).join(" → "));
  return v && !estBloc(v) && dateValide(v) ? v : "";
}
// Affichage court des dates (pastilles) : « oct. – déc. 2023 », « déc. 24 – févr. 25 », « depuis sept. 2026 »
// (texteDate garde l'ancien format : c'est celui de l'Excel, relu à l'import)
function texteCourt(s) {
  const d = lireDate(s);
  if (!d) return "";
  if (d.bloc) return d.bloc;
  if (!d.periode) return texteBout(d, false);
  if (d.ouvert) return `depuis ${texteBout(d.de, true)}`;
  const { de, fin } = d;
  if (de.precision === "annee" || fin.precision === "annee") return `${texteBout(de, true)} – ${texteBout(fin, true)}`;
  if (de.an === fin.an) return `${texteBout(de, true, false)} – ${texteBout(fin, true)}`;
  const aa = b => `${texteBout(b, true, false)} ${String(b.an).slice(2)}`;
  return `${aa(de)} – ${aa(fin)}`;
}
const pastilleDate = (p, attr = "") => `<${attr ? "button" : "span"} class="chip date ${estOuvert(p) ? "ouvert" : ""}" ${attr}>${echapper(texteCourt(p))}</${attr ? "button" : "span"}>`;
// Mois couverts par un bout (une année = ses 12 mois)
const bornes = b => { const d = lireBout(b); return !d ? null : d.precision === "annee" ? [d.an * 12, d.an * 12 + 11] : [d.mois, d.mois]; };
function periodeHTML(e, ou, texteOK) {
  // Raccourcis : « Récemment… » et « À sa sortie » ouvrent un petit pop-up ; « Enfance » / « Adolescence » ajoutent tout de suite
  const rapides = [["recent", `${ic("calendrier", "s")}Récemment…`], ["sortie", "À sa sortie"], ["enfance", "Enfance"], ["ado", "Adolescence"]];
  return `<div class="per" id="per-${ou}">
    <input class="per-texte" data-per-texte data-ou="${ou}" value="${echapper(e.texte)}" placeholder="Taper : mars 24, 2019, été 2023…" enterkeyhint="done" aria-label="Taper une date">
    <div class="per-rapides">${rapides.map(([k, n]) => `<button class="per-rap ${k === "recent" ? "fort" : ""}" data-per-rapide="${k}" data-ou="${ou}">${n}</button>`).join("")}</div>
    <div class="per-corps" id="per-corps-${ou}">${corpsPeriode(e, ou)}</div>
    <div class="per-bas"><span class="per-res" id="per-res-${ou}">${resPeriode(e)}</span>
      <button class="btn pri" data-per="ok" data-ou="${ou}">${texteOK}</button></div></div>`;
}
function resPeriode(e) {
  const v = lirePeriode(e);
  return v ? pastilleDate(v) : `<span class="vide">${e.texte.trim() ? "?" : "—"}</span>`;
}
function corpsPeriode(e, ou) {
  const maintenant = moisNum(), anNow = new Date().getFullYear(), type = mediaPer(ou)?.type;
  const bDe = bornes(e.de), bA = e.a ? bornes(e.a) : null;
  const lo = bDe ? Math.min(bDe[0], bA ? bA[0] : Infinity) : null;
  const hi = bDe ? (e.ouvert && !e.a ? maintenant : Math.max(bDe[1], bA ? bA[1] : -Infinity)) : null;
  const bout = b => b && b.length >= 7 ? lireBout(b).mois : null;
  const bouts = [bout(e.de), bout(e.a)];
  const premier = Math.min(1950, +(e.de || "9999").slice(0, 4));
  const ans = [];
  for (let y = premier; y <= anNow; y++) ans.push(y);
  const anDans = y => lo != null && y * 12 + 11 >= lo && y * 12 <= hi;
  // Jours : ceux du mois du dernier bout touché qui a un mois
  const cible = bout(e.a) != null ? "a" : bout(e.de) != null ? "de" : "";
  let jours = "";
  if (e.jour && cible) {
    const mo = lireBout(e[cible]).mois, an = Math.floor(mo / 12), n = new Date(an, mo % 12 + 1, 0).getDate();
    const auj = new Date(), dernier = mo === maintenant ? auj.getDate() : n;
    // Colorés seulement quand la période est complète (fin au jour près, ou « Depuis… »)
    const num = b => { const d = lireBout(b); return d.mois * 32 + (d.jour || 0); }, bs = [e.de, e.a].filter(b => b.length === 10).map(num);
    const plein = e.a.length === 10 || (e.ouvert && !e.a), x = num(e.de), y = e.a ? num(e.a) : Infinity;
    const clsJour = i => bs.includes(mo * 32 + i) ? "bout" : plein && i <= dernier && mo * 32 + i > Math.min(x, y) && mo * 32 + i < Math.max(x, y) ? "dans" : "";
    jours = `<div class="per-jours ${e.ouvert ? "ouvert" : ""}">${Array.from({ length: n }, (_, i) => `<button data-per-jour="${i + 1}" data-ou="${ou}" class="${clsJour(i + 1)}" ${i + 1 > dernier ? "disabled" : ""}>${i + 1}</button>`).join("")}</div>`;
  }
  // (plus de boutons « Toute l'année » ni « Saisons » : « 2019 » ou « été 2023 » se tapent dans la case)
  return `<div class="per-ans" id="per-ans-${ou}">${ans.map(y => `<button data-per-an="${y}" data-ou="${ou}" class="${y === e.an ? "on" : anDans(y) ? "dans" : ""}">${y}</button>`).join("")}</div>
    <div class="per-mois ${e.ouvert ? "ouvert" : ""}">${MOIS_COURTS.map((n, i) => {
      const num = e.an * 12 + i, cls = bouts.includes(num) ? "bout" : lo != null && num >= lo && num <= hi ? "dans" : "";
      return `<button data-per-mois="${e.an}-${deuxChiffres(i + 1)}" data-ou="${ou}" class="${cls}" ${num > maintenant ? "disabled" : ""}>${n}</button>`;
    }).join("")}</div>
    ${cible ? `<div class="per-liens"><button class="per-lien ${e.jour ? "on" : ""}" data-per="jour" data-ou="${ou}">Jour</button></div>` : ""}
    ${jours}
    ${dUneTraite(type) ? "" : `<button class="per-depuis ${e.ouvert ? "on" : ""}" data-per="ouvert" data-ou="${ou}" role="switch" aria-checked="${e.ouvert}">${ic("sablier", "s")}<span>Depuis…<small>pas encore fini</small></span><i class="tog ${e.ouvert ? "on" : ""}"></i></button>`}`;
}
// Le formulaire de date vit dans le mode Trier (« tri ») ou dans le pop-up centré (« pop », voir ouvrirPopDate)
const etatPer = ou => ou === "tri" ? tri?.per : ou === "pop" ? popDate?.e : null;
const mediaPer = ou => ou === "tri" ? ficheTri() : ou === "pop" ? medias.get(popDate?.id) || null : null;
// Bandeau d'années : l'année choisie au milieu
function centrerAn(ou, doux = true) {
  const b = $(`per-ans-${ou}`), on = b?.querySelector(".on");
  if (on) b.scrollTo({ left: on.offsetLeft - b.clientWidth / 2 + on.offsetWidth / 2, behavior: doux && animOK() ? "smooth" : "auto" });
}
// Tout le formulaire (après un raccourci) ou seulement la grille + le résultat (pendant la frappe : la case garde le focus)
function majPeriode(ou, grilleSeule = false) {
  const e = etatPer(ou);
  if (!e) return;
  const scroll = $(`per-ans-${ou}`)?.scrollLeft;
  if (grilleSeule) { if ($(`per-corps-${ou}`)) $(`per-corps-${ou}`).innerHTML = corpsPeriode(e, ou); }
  else if ($(`per-${ou}`)) $(`per-${ou}`).outerHTML = periodeHTML(e, ou, e.remplace != null ? "OK" : "Ajouter");
  majResPeriode(ou);
  const b = $(`per-ans-${ou}`);
  if (scroll != null && b) { b.dataset.c = 1; b.scrollLeft = scroll; }
}
// Tout bandeau d'années qui apparaît (pop-up, Trier…) s'ouvre centré sur l'année choisie
new MutationObserver(() => document.querySelectorAll(".per-ans:not([data-c])").forEach(b => { b.dataset.c = 1; centrerAn(b.id.slice(8), false); }))
  .observe(document.body, { childList: true, subtree: true });
function majResPeriode(ou) {
  const r = $(`per-res-${ou}`), e = etatPer(ou);
  if (!r || !e) return;
  const neuf = resPeriode(e);
  if (r.innerHTML === neuf) return;
  r.innerHTML = neuf;
  animer(r.firstElementChild, [{ opacity: 0, transform: "translateY(4px) scale(.94)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: RESSORT });
}
// Une touche sur un mois : 1re = début, 2e = fin (retoucher le début = date seule).
// En mode « Depuis… », chaque touche choisit le mois de début.
function toucherBout(e, b) {
  if (e.ouvert) Object.assign(e, { de: b, a: "", clic: 0 });
  else if (!e.clic || !e.de) Object.assign(e, { de: b, a: "", clic: 1 });
  // Jour de début déjà choisi : le mois sert à aller chercher le jour de fin (remis dans l'ordre au choix du jour)
  else if (e.de.length === 10 && e.jour) e.a = e.de.startsWith(b) ? "" : b;
  else {
    if (b !== e.de) { e.a = b; if (valeurBout(e.a) < valeurBout(e.de)) [e.de, e.a] = [e.a, e.de]; }
    e.clic = 0;
  }
}
// Une touche sur un jour (du mois affiché) : 1re = début, 2e = fin, 3e = on recommence
function toucherJour(e, n) {
  const jour = `${(e.a.length >= 7 ? e.a : e.de).slice(0, 7)}-${deuxChiffres(n)}`;
  if (e.ouvert) { e.de = jour; return; }
  if (e.a.length === 7 || (e.clic && !e.a && e.de.length === 10)) {
    e.a = jour === e.de ? "" : jour;
    if (e.a && valeurBout(e.a) < valeurBout(e.de)) [e.de, e.a] = [e.a, e.de];
    e.clic = 0;
  } else Object.assign(e, { de: jour, a: "", clic: 1 });
}
function clicPeriode(el, d) {
  const ou = d.ou, e = etatPer(ou);
  // (un appui dans la case à taper passe aussi par ici : ne rien redessiner)
  if (!e || !(d.per || d.perAn || d.perMois || d.perJour || d.perRapide)) return;
  if (d.per === "ok") { validerPeriode(ou); return; }
  if (d.perRapide === "enfance") { validerPeriode(ou, ENFANCE); return; }
  if (d.perRapide === "ado") { validerPeriode(ou, ADO); return; }
  if (d.perRapide === "recent") { ouvrirRecemment({ type: mediaPer(ou)?.type, mode: e.ouvert ? "debut" : "fin", ajouter: date => validerPeriode(ou, date) }); return; }
  if (d.perRapide === "sortie") { const m = mediaPer(ou); if (m?.sortie?.length > 4) validerPeriode(ou, m.sortie); else if (m) ouvrirSortie(m, date => validerPeriode(ou, date)); return; }
  const anAvant = e.an;
  e.texte = "";
  if (d.perAn) e.an = +d.perAn;
  else if (d.perMois) toucherBout(e, d.perMois);
  else if (d.per === "jour") e.jour = !e.jour;
  else if (d.per === "ouvert") {
    // « Depuis… » : la période reste ouverte (en cours) ; sans mois choisi, on part de ce mois-ci
    e.ouvert = !e.ouvert;
    if (e.ouvert) { e.a = ""; e.clic = 0; if (!e.de) { e.de = moisActuel(); e.an = new Date().getFullYear(); } }
  }
  else if (d.perJour) toucherJour(e, +d.perJour);
  majPeriode(ou);
  if (e.an !== anAvant && !d.perAn) centrerAn(ou);
  if (d.perAn) centrerAn(ou);
  // Le mois (ou l'année) touché fait un petit « pop »
  const sel = d.perMois ? `[data-per-mois="${d.perMois}"]` : d.perJour ? `[data-per-jour="${d.perJour}"]` : d.perAn ? `[data-per-an="${d.perAn}"]` : "";
  if (sel) animer($(`per-${ou}`)?.querySelector(sel), [{ transform: "scale(.82)" }, { transform: "scale(1.08)", offset: .6 }, { transform: "none" }], { duration: 320, easing: DOUX });
  if (d.perAn) animer($(`per-corps-${ou}`)?.querySelector(".per-mois"), [{ opacity: .3, transform: `translateX(${(e.an - anAvant) > 0 ? 10 : -10}px)` }, { opacity: 1, transform: "none" }], { duration: 220, easing: DOUX });
  vibrer(d.perMois || d.perJour ? 6 : "pas");
}
// Frappe dans la case : la grille suit ce qui est lu
function saisiePeriode(t) {
  const ou = t.dataset.ou, e = etatPer(ou);
  if (!e) return;
  e.texte = t.value;
  const v = lireSaisie(t.value);
  if (v) {
    const [x, y = ""] = v.split("/");
    Object.assign(e, { de: x, a: y, ouvert: v.endsWith("/"), clic: 0, an: +(y || x).slice(0, 4), jour: x.length > 7 || y.length > 7 });
  }
  majPeriode(ou, true);
  if (v) centrerAn(ou);
}
// date = valeur imposée (Enfance, Adolescence, Récemment, À sa sortie) ; sinon ce qui est saisi dans les cases
function validerPeriode(ou, imposee = "") {
  const e = etatPer(ou), date = imposee || (e ? lirePeriode(e) : "");
  if (!date) { afficherToast("Date incomplète"); return; }
  if (ou === "tri") {
    const mt = ficheTri();
    if (!mt) return;
    const r = tri.per?.remplace;
    Object.assign(tri, { per: etatPeriode(), perOuvert: false, pop: date, vuDate: date });
    majFicheTri(mt, x => { const l = r != null ? x.passages.filter((_, i) => i !== r) : x.passages; x.passages = trierPassages([...l, date]); });
    vibrer(6);
    return;
  }
  const p = popDate;
  if (!p) return;
  fermerPopDate(false);
  const m = medias.get(p.id);
  if (!m) return;
  // Date d'une saison : elle devient vue (ou en cours si « Depuis… »)
  if (p.saison != null) { majSaison(m, p.saison, s => { s.passages = trierPassages([...s.passages, date]); s.statut = estOuvert(date) ? "encours" : "fini"; }); return; }
  const final = ajouterPassage(m, date, p.e.remplace);
  if (adresse.fiche !== m.id) { afficherToast(`« ${m.titre} » : ${texteCourt(final)}`); return; }
  const chips = document.querySelectorAll(".passages .chip:not(.plus)");
  animer(chips[medias.get(m.id).passages.indexOf(final)], [{ transform: "scale(.4)", opacity: 0 }, { transform: "scale(1.12)", offset: .6 }, { transform: "none", opacity: 1 }], { duration: 380 });
}

// --- Pop-ups centrés (dates) : carte au milieu de l'écran, fond sombre, sur téléphone comme sur PC ---
// Fond, ✕, Échap ou touche retour du téléphone = fermer (surFermer est alors appelé).
// local(bouton) : clics gérés par le pop-up lui-même (sinon ils passent à l'écouteur général de l'appli).
let pops = [];
function ouvrirPop(html, { classe = "", titre = "", surFermer = null, local = null } = {}) {
  const v = document.createElement("div");
  v.className = "dm-voile centre pop-voile";
  v.innerHTML = `<div class="dm pop ${classe}" role="dialog" aria-label="${echapper(titre)}">${html}</div>`;
  document.body.appendChild(v);
  const p = { v, surFermer };
  p.jeton = GardeFiche.ouvrir(() => { fermerPop(p); return true; });
  v.addEventListener("click", e => {
    if (e.target === v || e.target.closest("[data-pop-fermer]")) { e.stopPropagation(); fermerPop(p); return; }
    if (local) { e.stopPropagation(); const b = e.target.closest("button"); if (b && !b.disabled) local(b, p); }
  });
  v.addEventListener("keydown", e => { if (e.key === "Escape") { e.stopPropagation(); fermerPop(p); } });
  pops.push(p);
  // (le focus va dans la carte, sans ouvrir le clavier du téléphone : Échap et Tab restent dans le pop-up)
  const carte = v.firstElementChild;
  carte.tabIndex = -1;
  carte.focus({ preventScroll: true });
  animer(carte, [{ opacity: 0, transform: "scale(.95)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: DOUX });
  return p;
}
// appel = false : fermé par l'appli (choix fait), surFermer n'est pas appelé
function fermerPop(p, appel = true) {
  if (!p || !pops.includes(p)) return;
  pops = pops.filter(x => x !== p);
  GardeFiche.fermer(p.jeton);
  p.v.remove();
  if (appel) p.surFermer?.();
}
// Pop-up à boutons : renvoie le data-choix du bouton touché, ou null (fermé / annulé)
function choisirPop(html, opts = {}) {
  return new Promise(resolve => {
    ouvrirPop(html, { ...opts, surFermer: () => resolve(null), local: (b, p) => { if (b.dataset.choix !== undefined) { fermerPop(p, false); resolve(b.dataset.choix); } } });
  });
}
const tetePop = titre => `<div class="pop-tete"><h3>${echapper(titre)}</h3><button class="btn-icone" data-pop-fermer aria-label="Fermer">${ic("x")}</button></div>`;

// --- Ajouter / modifier une date (fiche, saison, ou après un changement de statut) : pop-up centré ---
let popDate = null;   // { id, saison, e (état de la grille), pop, siAnnule }
function ouvrirPopDate(m, { passage = "", remplace = null, saison = null, statut = null, siAnnule = null } = {}) {
  if (popDate) fermerPopDate(false);
  const e = etatPeriode(passage, remplace);
  if (statut === "encours" && !dUneTraite(m.type)) e.ouvert = true;
  const titre = remplace != null ? "Modifier la date" : saison != null ? `Saison ${saison} : ajouter une date` : statut === "encours" ? "Commencé quand ?" : "Ajouter une date";
  popDate = { id: m.id, saison, e, siAnnule };
  popDate.pop = ouvrirPop(tetePop(titre) + periodeHTML(e, "pop", remplace != null ? "OK" : "Ajouter"), {
    classe: "pop-date", titre, surFermer: () => { const p = popDate; popDate = null; p?.siAnnule?.(); }
  });
}
function fermerPopDate(annule) {
  const p = popDate;
  if (!p) return;
  popDate = null;
  fermerPop(p.pop, false);
  if (annule) p.siAnnule?.();
}

// --- « Récemment… » : les 2 dernières semaines (semaine d'avant + celle-ci, du lundi au dimanche) ---
// mode "fin" (Fini le…) ou "debut" (Commencé le… : la date devient « depuis … ») ; films : seulement « Vu le… »
// ajouter(date) : ce qu'on fait du jour touché ; plusTot : bouton « Plus tôt… » (sinon il n'apparaît pas)
function ouvrirRecemment({ type, mode = "fin", ajouter, plusTot = null, siAnnule = null }) {
  const debutOK = !dUneTraite(type);
  if (!debutOK) mode = "fin";
  const auj = new Date(); auj.setHours(12, 0, 0, 0);
  const lundi = new Date(auj); lundi.setDate(auj.getDate() - (auj.getDay() + 6) % 7 - 7);
  const jours = Array.from({ length: 14 }, (_, i) => { const d = new Date(lundi); d.setDate(lundi.getDate() + i); return d; });
  const cle = d => `${d.getFullYear()}-${deuxChiffres(d.getMonth() + 1)}-${deuxChiffres(d.getDate())}`;
  const hier = new Date(auj); hier.setDate(auj.getDate() - 1);
  const petit = (d, i) => cle(d) === cle(auj) ? "auj." : cle(d) === cle(hier) ? "hier" : (i === 0 || d.getDate() === 1) ? MOIS_COURTS[d.getMonth()] : "";
  const fini = MOTS[type || "film"].fini;
  const html = `${tetePop("Récemment")}
    ${debutOK ? `<div class="seg rec-mode"><button data-rec-mode="fin" aria-pressed="${mode === "fin"}">${echapper(fini)} le…</button><button data-rec-mode="debut" aria-pressed="${mode === "debut"}">Commencé le…</button></div>` : ""}
    <div class="rec-grille">${["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."].map(j => `<span>${j}</span>`).join("")}
      ${jours.map((d, i) => `<button data-rec-jour="${cle(d)}" class="${cle(d) === cle(auj) ? "auj" : ""}" ${d > auj ? "disabled" : ""}>${d.getDate()}${petit(d, i) ? `<small>${petit(d, i)}</small>` : ""}</button>`).join("")}</div>
    <p class="rec-aide">Touche le jour : il est ajouté tout de suite.</p>
    <div class="dm-btns">${plusTot ? `<button class="btn" data-rec="plus-tot">Plus tôt…</button>` : ""}<span class="sp"></span><button class="btn" data-pop-fermer>Annuler</button></div>`;
  ouvrirPop(html, {
    classe: "pop-rec " + (mode === "debut" ? "debut" : ""), titre: "Récemment", surFermer: siAnnule,
    local: (b, p) => {
      if (b.dataset.recMode) {
        mode = b.dataset.recMode;
        p.v.querySelectorAll("[data-rec-mode]").forEach(x => x.setAttribute("aria-pressed", x === b));
        p.v.firstElementChild.classList.toggle("debut", mode === "debut");
        vibrer("pas");
      } else if (b.dataset.recJour) {
        fermerPop(p, false);
        ajouter(mode === "debut" ? `${b.dataset.recJour}/` : b.dataset.recJour);
        vibrer(6);
      } else if (b.dataset.rec === "plus-tot") { fermerPop(p, false); plusTot(mode); }
    }
  });
}

const horsFrance = type => type === "serie" ? "pays d'origine" : "hors France";
const memoSortie = m => ({ sortie: m.sortie, sortieFr: m.sortieFr, sortieMain: m.sortieMain, annee: m.annee });
// Fiche tout juste ajoutée : sa date de sortie arrive après, sans bloquer
function chercherSortie({ id, type, titre, annee, sortie }) {
  if (type === "livre" || sortie || !navigator.onLine) return;
  sortieFrance(type, titre, annee).then(r => {
    const m = medias.get(id);
    if (!r || !m || m.titre !== titre || m.type !== type || m.sortie) return;   // supprimée, corrigée ou datée entre-temps
    ecrireSorties([{ id, champs: { sortie: r.date, sortieFr: r.france, sortieMain: false } }]);
    rafraichir();
  }).catch(() => { /* pas de réseau : la prochaine mise à jour des dates s'en chargera */ });
}

// --- Réglages › Dates de sortie : revérifier les titres à venir ---
// Rien ne change sans validation. Une fois par semaine, même recherche en silence : le résultat attend dans Réglages.
// Gardé par appareil : dernier = jour de la dernière vérification complète ; liste = changements à valider ; refus = dates refusées
const CLE_DATES = "mediatheque-dates";
// tout = « Vérifier toutes les fiches » commencé : { faits, introuvables } (ids), pour reprendre
let memDates = { dernier: "", liste: [], refus: {}, tout: null };
try { Object.assign(memDates, JSON.parse(localStorage.getItem(CLE_DATES)) || {}); } catch (e) { /* on repart de zéro */ }
const sauverDates = () => { try { localStorage.setItem(CLE_DATES, JSON.stringify(memDates)); } catch (e) { /* stockage bloqué */ } };
let verif = null;        // vérification en cours : { fait, total }
let bilanDates = null;   // dernière vérification : { introuvables: [id], arret: "reseau" | "service" | "", rates }
const jourMoins = n => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${deuxChiffres(d.getMonth() + 1)}-${deuxChiffres(d.getDate())}`; };
// À vérifier : à venir, sorti depuis moins de 30 jours (report de dernière minute), ou « À voir » récent sans date précise
const datable = m => m.type !== "livre" && !m.aVerifier && !m.sortieMain;
// Provisoire : bouton « Vérifier toutes les fiches », visible dans cette version seulement (à supprimer du code ensuite)
const VERIF_TOUT = VERSION === "v0.21.7";
function aRevoirDate(m) {
  if (!datable(m)) return false;
  if (m.sortie.length > 4) return finBout(m.sortie) >= jourMoins(30);
  return (m.statut === "avoir" || m.statut === "reserve") && +(m.sortie || m.annee || 0) >= new Date().getFullYear();
}
// Vaut la peine d'être proposé ? (pas une date moins précise que la mienne, ni une date étrangère à la place d'une française)
const dateDiffere = (m, r) => r.date !== m.sortie && !(m.sortie && m.sortie.startsWith(r.date)) && !(m.sortie.length > 4 && m.sortieFr && !r.france)
  && !(r.date.length === 4 && !m.sortie && +r.date === m.annee);
const datesEnAttente = () => memDates.liste.filter(x => { const m = medias.get(x.id); return m && (x.tout ? datable(m) : aRevoirDate(m)) && dateDiffere(m, x); });
const donneesFraiches = () => navigator.onLine && (MODE_DEMO || (metaMedias && !metaMedias.fromCache));
async function verifierDates(tout = false) {
  if (verif) return;
  bilanDates = null;
  if (!donneesFraiches()) { bilanDates = { introuvables: [], arret: "reseau", rates: 0 }; majDates(); return; }
  const garde = tout ? datable : aRevoirDate, deja = new Set(tout ? memDates.tout?.faits : []);
  const ids = [...medias.values()].filter(m => garde(m) && !deja.has(m.id)).map(m => m.id), total = ids.length + deja.size;
  const faits = new Set(), trouves = [], bilan = { introuvables: tout ? [...memDates.tout?.introuvables || []] : [], arret: "", rates: 0 };
  let k = 0, suite = 0;
  verif = { fait: deja.size, total };
  majDates();
  // Pas vérifiés cette fois (panne, appli fermée) : on garde ce qui avait été trouvé avant
  const anciens = memDates.liste;
  const garder = () => {
    memDates.liste = [...trouves, ...anciens.filter(x => !faits.has(x.id))];
    if (tout) memDates.tout = { faits: [...deja, ...faits], introuvables: bilan.introuvables };
    sauverDates();
  };
  const equipe = async () => {
    while (k < ids.length && !bilan.arret) {
      const m = medias.get(ids[k++]);
      if (m) {
        const { id, titre } = m;
        try {
          const r = await sortieFrance(m.type, titre, m.annee), x = medias.get(id);
          suite = 0;
          faits.add(id);
          if (x && x.titre === titre && garde(x)) {
            if (!r) { if (!tout || x.sortie.length <= 4) bilan.introuvables.push(id); }
            else if (dateDiffere(x, r)) trouves.push({ id, date: r.date, france: r.france, coche: memDates.refus[id] !== r.date, ...(tout && { tout }) });
          }
        } catch (e) {
          bilan.rates++;
          if (!navigator.onLine) bilan.arret = "reseau"; else if (++suite >= 4) bilan.arret = "service";   // en panne : inutile d'insister
        }
      }
      verif.fait++;
      if (tout && faits.size % 10 === 0) garder();
      majDates();
      await new Promise(f => setTimeout(f, 150));   // sans surcharger les sites
    }
  };
  await Promise.all([equipe(), equipe()]);   // deux à la fois
  garder();
  if (!bilan.arret) {
    memDates.dernier = jourActuel();
    if (tout && !bilan.rates) memDates.tout = null;   // terminé
    sauverDates();
  }
  verif = null; bilanDates = bilan;
  majDates();
}
function verifHebdo() { if (pret() && medias.size && donneesFraiches() && memDates.dernier <= jourMoins(7)) verifierDates(); }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") setTimeout(verifHebdo, 12000); });
const nbDates = n => `${n} date${n > 1 ? "s" : ""}`;
function etatDates() { const n = datesEnAttente().filter(x => x.coche).length; return verif ? "en cours…" : n ? `${n} à valider` : ""; }
function ouvrirDates() {
  ouvrirVoile("dates", estPC() ? "centre" : "plein", `<div class="fenetre regl dates-regl" role="dialog" aria-label="Dates de sortie">
    <div class="fhd"><button class="btn-icone" data-action="fermer" aria-label="Retour">${ic("retour")}</button><h2>Dates de sortie</h2></div>
    <div id="dates-corps"></div></div>`);
  majDates();
}
// Redessine l'écran s'il est ouvert (pendant la recherche : seulement la barre)
function majDates() {
  const z = $("dates-corps");
  if (!z) return;
  if (verif) {
    const pct = verif.total ? Math.round(100 * verif.fait / verif.total) : 0;
    if (z.querySelector(".dt-barre")) { z.querySelector(".dt-barre i").style.width = pct + "%"; z.querySelector(".dt-n").textContent = `${verif.fait} / ${verif.total}`; return; }
    z.innerHTML = `<p class="dt-etat">Recherche des dates… <span class="dt-n">${verif.fait} / ${verif.total}</span></p><div class="dt-barre"><i style="width:${pct}%"></i></div>`;
    return;
  }
  const cle = x => medias.get(x.id).sortie || String(medias.get(x.id).annee || "") || "9999";
  const liste = datesEnAttente().sort((a, b) => a.date.localeCompare(b.date) || cle(a).localeCompare(cle(b))), n = liste.filter(x => x.coche).length, b = bilanDates;
  const texte = d => texteBout(lireBout(d), true);
  const panne = b?.arret === "reseau" ? "Pas de réseau : vérification pas terminée." : b?.arret ? "Le service de recherche ne répond pas : réessaie plus tard." : b?.rates ? `${b.rates} titre${b.rates > 1 ? "s" : ""} sans réponse : réessaie plus tard.` : "";
  z.innerHTML = `${panne ? `<p class="dt-etat ko">${panne}</p>` : liste.length ? "" : `<p class="dt-etat">${b ? "Rien à changer." : memDates.dernier ? `Dernière vérification : ${texte(memDates.dernier)}` : "Pas encore vérifié."}</p>`}
    ${liste.length > 1 ? `<button class="btn dt-tout" data-action="dates-cocher">${n === liste.length ? "Tout décocher" : "Tout cocher"}</button>` : ""}
    ${liste.length ? `<div class="groupe">${liste.map(x => { const m = medias.get(x.id), avant = m.sortie || (m.annee ? String(m.annee) : "");
      return `<button class="reg as-l ${x.coche ? "on" : ""}" data-date-coche="${m.id}" role="checkbox" aria-checked="${!!x.coche}"><span class="as-case">${ic("ok", "s")}</span>${vignette(m)}
        <span class="sr-t">${echapper(m.titre)}<small class="petit-gris">${avant ? texte(avant) : "sans date"} → <b class="dt-apres">${texte(x.date)}</b>${x.france ? "" : ` · ${horsFrance(m.type)}`}</small></span></button>`; }).join("")}</div>` : ""}
    ${b?.introuvables.length ? `<button class="btn sg-bouton" data-action="dates-introuvables">${b.introuvables.length} introuvable${b.introuvables.length > 1 ? "s" : ""}…</button>` : ""}
    ${VERIF_TOUT ? `<button class="btn sg-bouton" data-action="dates-tout">${memDates.tout ? `Reprendre toutes les fiches (${memDates.tout.faits.length} faites)` : "Vérifier toutes les fiches"}</button>` : ""}
    <div class="dt-pied"><button class="btn" data-action="dates-verifier">${ic("rejouer", "s")}Revérifier</button>${liste.length ? `<button class="btn pri" data-action="dates-appliquer" ${n ? "" : "disabled"}>Changer ${nbDates(n)}</button>` : ""}</div>`;
}
function appliquerDates() {
  if (!donneesFraiches()) { afficherToast("Hors ligne : réessaie avec du réseau", null, "", true); return; }
  const liste = datesEnAttente(), oui = liste.filter(x => x.coche), ancienne = structuredClone(memDates);
  if (!oui.length) return;
  const avant = oui.map(x => ({ id: x.id, champs: memoSortie(medias.get(x.id)) }));
  ecrireSorties(oui.map(x => ({ id: x.id, champs: { sortie: x.date, sortieFr: x.france, sortieMain: false } })));
  liste.forEach(x => { if (x.coche) delete memDates.refus[x.id]; else memDates.refus[x.id] = x.date; });   // refusée : plus cochée la prochaine fois
  memDates.liste = memDates.liste.filter(x => !x.coche);
  sauverDates(); majDates(); rendreContenu();
  afficherToast(`${nbDates(oui.length)} changée${oui.length > 1 ? "s" : ""}`, () => { ecrireSorties(avant); memDates = ancienne; sauverDates(); majDates(); rendreContenu(); });
}
function montrerIntrouvables() {
  const l = (bilanDates?.introuvables || []).map(id => medias.get(id)).filter(Boolean).sort((a, b) => a.titre.localeCompare(b.titre, "fr"));
  choisirPop(`${tetePop("Introuvables")}<div class="dt-pop">${l.map(m => `<button class="reg" data-choix="${m.id}"><span class="sr-t">${echapper(m.titre)}<small class="petit-gris">${[typeDe(m.type).un, m.annee].filter(Boolean).join(" · ")}</small></span>${ic("droite", "s")}</button>`).join("")}</div>`, { titre: "Introuvables" })
    .then(id => { if (id && medias.has(id)) aller(adresseFiche(id)); });
}

// --- « À sa sortie » : la date trouvée en ligne, à vérifier / corriger avant de l'ajouter ---
// (seulement si la fiche n'a pas de date précise)
function ouvrirSortie(m, ajouter) {
  const html = `${tetePop("Date de sortie")}
    <p class="sor-info" id="sor-info">Recherche…</p>
    <input class="dm-champ sor-champ" id="sor-champ" type="text" placeholder="ex. 28 février 2024, mars 2024…" autocomplete="off" enterkeyhint="done" aria-label="Date de sortie">
    <p class="sor-lu" id="sor-lu"></p>
    <button class="btn sor-google" data-sor="google">${ic("cherche", "s")}Vérifier sur Google</button>
    <div class="dm-btns"><button class="btn" data-pop-fermer>Annuler</button><button class="btn pri" data-sor="ok">Ajouter</button></div>`;
  const p = ouvrirPop(html, {
    classe: "pop-sortie", titre: "Date de sortie",
    local: b => {
      if (b.dataset.sor === "google") ouvrirDansNavigateur("https://www.google.com/search?q=" + encodeURIComponent(`${m.titre} ${m.annee || ""} date de sortie France`.replace(/\s+/g, " ")));
      else if (b.dataset.sor === "ok") valider();
    }
  });
  const champ = p.v.querySelector("#sor-champ"), lu = p.v.querySelector("#sor-lu");
  const lire = () => lireSaisie(champ.value);
  const majLu = () => { const v = lire(); lu.textContent = champ.value.trim() ? (v ? `→ ${texteCourt(v)}` : "Date illisible") : ""; lu.classList.toggle("ko", !!champ.value.trim() && !v); };
  const valider = () => {
    const v = lire();
    if (!v) { afficherToast("Date illisible"); champ.focus(); return; }
    fermerPop(p, false);
    ajouter(v);
  };
  champ.addEventListener("input", e => { e.stopPropagation(); majLu(); });
  champ.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); valider(); } });
  // Mois de sortie cherché en ligne (Wikidata / TVmaze) : en France si on le trouve, sinon la 1re sortie
  dateDeSortie(m.type, m.titre, m.annee).then(r => {
    if (!pops.includes(p)) return;
    const info = p.v.querySelector("#sor-info");
    if (r?.date) {
      if (!champ.value.trim()) champ.value = texteBout(lireBout(r.date), false);
      info.textContent = r.source === "annee" ? "Seule l'année est connue : précise-la si besoin."
        : r.france ? "Trouvée en ligne : sortie en France." : m.type === "serie" ? "Trouvée en ligne : pays d'origine (France : souvent le lendemain)." : "Trouvée en ligne, mais pas la date française.";
    } else info.textContent = "Introuvable : tape-la (Google peut aider).";
    majLu();
    champ.focus();
  });
}

// --- « Voir aussi » : titres proches + même réalisateur / studio / auteur / chaîne ---
// Les suggestions sont cherchées une fois par fiche (gardées en mémoire tant que l'appli est ouverte).
const vaCache = new Map();   // id de la fiche -> { etat, proches, createur }
const NOM_CREATEUR = { film: "Même réalisateur", jeu: "Même studio", livre: "Même auteur", serie: "Même chaîne" };
function vaHTML(m) {
  const v = vaCache.get(m.id);
  const onglets = [["proches", "Titres proches"], ...(m.createur ? [["createur", NOM_CREATEUR[m.type]]] : [])];
  if (!onglets.some(o => o[0] === ui.vaOnglet)) ui.vaOnglet = "proches";
  const liste = v?.[ui.vaOnglet] || [];
  return `${onglets.length > 1 ? `<div class="seg va-onglets">${onglets.map(([k, n]) => `<button data-va="${k}" aria-pressed="${ui.vaOnglet === k}">${n}</button>`).join("")}</div>` : ""}
    ${!v || v.etat === "charge" ? `<div class="aj-info">Recherche de suggestions…</div>`
      : v.etat === "erreur" ? `<div class="aj-info">Suggestions indisponibles (pas de réseau ?)</div>`
      : !liste.length ? `<div class="aj-info">Aucune suggestion trouvée.</div>`
      : liste.map((r, i) => ligneResultat(r, m.type, `data-va-res="${i}"`, "va-" + i, true)).join("")}`;
}
function majVoirAussi() {
  const m = ficheOuverte();
  if (m && $("va") && ui.vaOuvert) $("va").innerHTML = vaHTML(m);
}
function chargerVoirAussi(m) {
  if (vaCache.has(m.id)) return;
  vaCache.set(m.id, { etat: "charge" });
  voirAussi(m)
    .then(r => vaCache.set(m.id, { etat: "fini", proches: sansRejetes(r.proches, m.type), createur: sansRejetes(r.createur, m.type) }))
    .catch(() => vaCache.set(m.id, { etat: "erreur" }))
    .finally(() => { if (adresse.fiche === m.id) majVoirAussi(); });
}

// --- Choisir l'affiche (toucher l'affiche dans la fiche) ---
// Une grille avec l'affiche actuelle et celles trouvées en ligne (seulement en hauteur),
// plus « Photo / fichier » et « Coller un lien ».
let affChoix = null;   // { id, liste: [{ image, legende }] }
function ouvrirAffiche(m) {
  affChoix = { id: m.id, liste: [], cible: m.type === "jeu" ? "boite" : "affiche" };   // cible (jeux) : boite ou cart
  const v2 = $("voile2");
  v2.className = "voile " + (estPC() ? "centre" : "bas");
  v2.innerHTML = `<div class="fenetre affiches" role="dialog" aria-label="Choisir ${m.type === "jeu" ? "l'image" : "l'affiche"}">
    <div class="fhd"><h2>Choisir ${m.type === "jeu" ? "l'image" : "l'affiche"}</h2><button class="btn-icone" data-action="fermer" aria-label="Fermer">${ic("x")}</button></div>
    ${m.type === "jeu" ? `<div class="seg aff-cible" id="aff-cible"></div>` : ""}
    <div class="aff-info">${ic("info", "s")}<span id="aff-info-txt"></span></div>
    <div class="aff-grille" id="aff-grille"></div>
    <div class="aff-lien" id="aff-lien" hidden><input id="aff-url" type="text" inputmode="url" placeholder="https://… (adresse de l'image)" autocomplete="off" spellcheck="false">
      <button class="btn pri" data-action="aff-url-ok">OK</button></div>
    <div class="trois aff-bas"><button class="btn" data-action="aff-google">${ic("cherche", "s")}Google Images</button>
      <button class="btn" data-action="aff-coller">${ic("lien", "s")}Coller</button>
      <button class="btn" data-action="aff-fichier">${ic("photo", "s")}Fichier</button></div>
    <input type="file" id="aff-fichier" accept="image/*" hidden></div>`;
  v2.hidden = false;
  animer(v2.querySelector(".fenetre"), estPC() ? [{ opacity: 0, transform: "scale(.96)" }, { opacity: 1, transform: "none" }] : [{ transform: "translateY(100%)" }, { transform: "none" }], { duration: 320, easing: DOUX });
  majGrilleAffiches(m, true);
  // Seulement des affiches DU MÊME TITRE (autres éditions, autres posters…)
  const source = { serie: "TVmaze", livre: "Édition", film: "Wikipédia", jeu: "Wikipédia" }[m.type];
  chercherAffiches(m.type, m.titre).then(urls => {
    if (!affChoix || affChoix.id !== m.id) return;
    affChoix.liste = urls.filter(u => u !== m.image).map((u, i) => ({ image: u, legende: m.type === "livre" ? `${source} ${i + 1}` : source }));
    majGrilleAffiches(m, false);
  }).catch(() => majGrilleAffiches(m, false, true));
}
// Une image qui n'est pas en hauteur (logo, couverture vide…) est retirée de la grille
// (pour l'image d'une cartouche ou d'une boîte de jeu, on garde tout : les étiquettes sont souvent larges)
window.verifierHauteur = img => { if (affChoix?.cible === "affiche" && img.naturalHeight < img.naturalWidth * 1.15) img.closest(".aff")?.remove(); };
const NOMS_CIBLE = { affiche: "Affiche", cart: "Cartouche / disque", boite: "Boîte", fiche: "Fiche" };
// Jeux (v0.19) : le 2e onglet porte le nom de ce qu'on cherche pour ce support (disque, icône ou cartouche)
function nomCart(m) {
  const f = formeCartouche(m, "cart");
  return /^disque/.test(f) ? "Disque" : /^(icone|tel)/.test(f) ? "Icône" : "Cartouche";
}
const nomCible = (m, cible) => cible === "cart" && m ? nomCart(m) : NOMS_CIBLE[cible];
// L'image actuelle de la cible choisie (jeux : affiche, cartouche ou boîte)
const imageCible = (m, cible = affChoix?.cible || "affiche") => cible === "affiche" ? { image: m.image, miniature: m.miniature } : (m.imgs?.[cible] || { image: "", miniature: "" });
function majGrilleAffiches(m, enCours, erreur) {
  if (!$("aff-grille")) return;
  const cible = affChoix.cible, act = imageCible(m);
  $("aff-grille").dataset.cible = cible;   // jeux : images montrées entières (cartouches, artworks larges)
  if ($("aff-cible")) $("aff-cible").innerHTML = ["boite", "cart", "fiche"].map(k => `<button data-aff-cible="${k}" aria-pressed="${k === cible}">${nomCible(m, k)}</button>`).join("");
  $("aff-info-txt").textContent = cible === "affiche" ? "Seulement des affiches en hauteur : les images larges (logos, captures) sont écartées."
    : cible === "cart" ? `Image montrée en mode « Cartouches » : ${nomCart(m) === "Disque" ? "le disque" : nomCart(m) === "Icône" ? "l'icône du jeu" : "la cartouche"}, montrée telle quelle. Sans image ici, c'est la boîte qui sert, dans une ${nomCart(m) === "Disque" ? "forme de disque" : "coque"} dessinée.`
    : cible === "fiche" ? "Facultatif : image montrée seulement en haut de la fiche (artwork, capture…). Sans image ici, c'est la boîte."
    : "Image du jeu : en mode « Boîtes » et dans la fiche (jeu PC : son affiche).";
  const actuelle = (act.miniature || act.image) ? `<div class="aff"><span class="aff-v on">${vignette({ titre: m.titre, ...act })}<span class="coche">${ic("ok")}</span></span><small>Actuelle${cible !== "affiche" ? ` · <button class="lien-txt" data-action="aff-enlever">enlever</button>` : ""}</small></div>` : "";
  $("aff-grille").innerHTML = actuelle + affChoix.liste.filter(a => a.image !== act.image).map(a => `<button class="aff" data-aff="${affChoix.liste.indexOf(a)}">
      <span class="aff-v">${vignette({ titre: m.titre, image: a.image, miniature: "" }).replace(' loading="lazy"', "").replace("<img ", `<img onload="verifierHauteur(this)" `)}</span><small>${echapper(a.legende)}</small></button>`).join("")
    + (enCours ? `<div class="aff-attente">Recherche…</div>` : erreur ? `<div class="aff-attente">Recherche indisponible</div>`
      : !affChoix.liste.length ? `<div class="aff-attente">Aucune autre affiche trouvée</div>` : "");
}
// fermer = false : on reste où on est (mode Trier)
function appliquerAffiche(m, { image = "", miniature = "" }, fermer = true) {
  const cible = affChoix?.id === m.id ? affChoix.cible : m.type === "jeu" ? "boite" : "affiche";   // jeu : son image = sa boîte
  if (cible !== "affiche") return appliquerImageJeu(m, cible, { image, miniature });
  const avant = { image: m.image, miniature: m.miniature, afficheChoisie: m.afficheChoisie };
  m.image = image; m.miniature = miniature; m.mq = 2; m.afficheChoisie = true;
  ecrireMedia(m);
  if (image && !miniature) copierImage(image).then(mini => {
    const x = medias.get(m.id);
    if (mini && x && x.image === image) { x.miniature = mini; x.mq = 2; ecrireMedia(x); rafraichir(); if (tri) majTri(); }
  });
  if (fermer) retour();
  afficherToast("Affiche changée", () => { Object.assign(m, avant); ecrireMedia(m); rafraichir(); if (tri) majTri(); });
}
// Jeux : image de la cartouche / du disque ou de la boîte (la fenêtre reste ouverte pour enchaîner les trois)
function appliquerImageJeu(m, cible, { image = "", miniature = "" }) {
  const avant = { ...m.imgs[cible] };
  const poser = v => { m.imgs = { ...m.imgs, [cible]: v }; ecrireMedia(m); rafraichir(); majGrilleAffiches(m, false); };
  poser({ image, miniature });
  if (image && !miniature) copierImage(image).then(mini => {
    const x = medias.get(m.id);
    if (mini && x && x.imgs[cible].image === image) { x.imgs = { ...x.imgs, [cible]: { image, miniature: mini } }; ecrireMedia(x); rafraichir(); }
  });
  afficherToast(image || miniature ? `Image « ${nomCible(m, cible)} » changée` : `Image « ${nomCible(m, cible)} » enlevée`, () => poser(avant));
}
// Google Images : ouvre la recherche « titre (année) affiche / couverture » dans un nouvel onglet.
// Jeux (v0.19) : « titre support boîte / disque png / cartouche png / icône png / artwork » selon l'image choisie
// (png : images détourées, sans fond blanc autour de la cartouche).
// Saison d'une série : « titre saison N affiche ».
// Là-bas : appui long sur l'image › « Copier l'adresse de l'image », puis revenir et toucher « Coller ».
function ouvrirGoogleImages(m, cible = "boite", saison = 0) {
  const mot = m.type === "jeu" ? { boite: "boîte", cart: nomCart(m).toLowerCase() + " png", fiche: "artwork" }[cible] || "boîte"
    : saison ? `saison ${saison} affiche` : { film: "affiche", serie: "affiche", livre: "couverture" }[m.type];
  const q = [m.titre, m.type === "jeu" && m.support ? m.support : m.annee, mot].filter(Boolean).join(" ");
  ouvrirDansNavigateur("https://www.google.com/search?tbm=isch&q=" + encodeURIComponent(q));
}
// Ouvre une adresse dans le navigateur principal du téléphone (pas dans une petite fenêtre au sein
// de l'appli). Sur Android : un « intent » demande au système d'ouvrir le lien avec le navigateur
// par défaut. Sur PC (ou si ça échoue) : nouvel onglet.
function ouvrirDansNavigateur(url) {
  if (/Android/i.test(navigator.userAgent)) {
    const sans = url.replace(/^https:\/\//, "");
    location.href = `intent://${sans}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=${encodeURIComponent(url)};end`;
    return;
  }
  window.open(url, "_blank", "noopener");
}
// « Coller » : lit l'adresse d'image copiée ; si le téléphone refuse, on montre la case pour la coller à la main
async function collerAffiche(m, fermer, caseLien) {
  let texte = "";
  try { texte = await navigator.clipboard.readText(); } catch (e) { /* lecture refusée */ }
  const url = lienValide((texte.match(/https?:\/\/\S+/) || [""])[0]);
  if (url) { appliquerAffiche(m, { image: url }, fermer); return; }
  if (caseLien) { caseLien.hidden = false; caseLien.querySelector("input")?.focus(); }
  afficherToast(texte ? "Ce qui est copié n'est pas une adresse d'image" : "Copie d'abord l'adresse de l'image (appui long › Copier l'adresse de l'image)");
}

// Affiche (ou met à jour) la fiche ouverte : panneau à droite sur PC, fenêtre du bas sur téléphone.
// Elle ne s'anime qu'à l'ouverture : toucher un bouton dedans ne la « rouvre » jamais.
function rendreFiche(opts = {}) {
  const m = adresse.fiche ? medias.get(adresse.fiche) : null;
  // Ne pas redessiner pendant qu'on tape dans la fiche (sinon le texte saute)
  const conteneur = estPC() ? $("panneau") : $("voile");
  const saisie = conteneur.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (opts.doux && saisie && m && ficheAffichee === m.id) return;
  document.body.classList.toggle("duo-aj", estPC() && !!m && adresse.fenetre === "ajout");
  if (estPC() && adresse.fenetre === "ajout") majAjout();   // statut changé dans la fiche, ligne surlignée

  if (!m) {
    $("panneau").hidden = $("redim-panneau").hidden = true; $("panneau").innerHTML = "";
    if ($("voile").dataset.quoi === "fiche") fermerVoile();
    ficheAffichee = null;
    return;
  }
  const nouvelle = ficheAffichee !== m.id;
  ficheAffichee = m.id;
  if (voirAussiActif()) chargerVoirAussi(m);   // « Voir aussi » est cherché tout de suite, en arrière-plan : le bouton ne fait qu'afficher
  if (estPC()) {
    if ($("voile").dataset.quoi === "fiche") fermerVoile();
    $("panneau").hidden = $("redim-panneau").hidden = false;
    $("panneau").className = "panneau fi-" + reglages.fichePC;
    const defil = $("panneau").scrollTop;
    $("panneau").innerHTML = `<div class="fiche">${ficheHTML(m)}</div>`;
    if (!nouvelle) $("panneau").scrollTop = defil;
    else animer($("panneau").firstChild, [{ opacity: 0, transform: "translateX(12px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: DOUX });
  } else {
    $("panneau").hidden = $("redim-panneau").hidden = true;
    const deja = $("voile").dataset.quoi === "fiche" && !$("voile").hidden;
    const feuille = deja ? $("voile").querySelector(".feuille") : null;
    if (feuille) {
      const defil = feuille.scrollTop;
      feuille.innerHTML = `<div class="poignee"></div><div class="fiche">${ficheHTML(m)}</div>`;
      feuille.scrollTop = defil;
    } else {
      ouvrirVoile("fiche", "bas", `<div class="feuille fiche-tel" role="dialog" aria-label="${echapper(m.titre)}"><div class="poignee"></div><div class="fiche">${ficheHTML(m)}</div></div>`);
      animer($("voile"), [{ backgroundColor: "rgba(0,0,0,0)" }, { backgroundColor: "rgba(10,12,18,.45)" }], { duration: 250 });
      animer($("voile").querySelector(".feuille"), [{ transform: "translateY(100%)" }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(.3,1.2,.5,1)" });
    }
  }
}

// ---------- 7. Fenêtres ----------
function ouvrirVoile(quoi, forme, html) {
  $("voile").dataset.quoi = quoi;
  $("voile").className = "voile " + forme;
  $("voile").innerHTML = html;
  $("voile").hidden = false;
}
function fermerVoile() { $("voile").hidden = true; $("voile").innerHTML = ""; $("voile").dataset.quoi = ""; }

// --- Petite fenêtre maison : remplace prompt() / confirm() du navigateur (audit E2) ---
// Téléphone : panneau en bas (clavier juste au-dessus) ; PC : petite carte centrée.
// demander() -> texte saisi ou null (annulé) ; confirmer() -> true / false.
// Pas d'adresse #… à elle : le bouton retour du téléphone l'annule (voir router).
let demandeOuverte = null;
function petiteFenetre({ titre, texte = "", champ = null, ok = "OK", danger = false, coller = false }) {
  fermerDemande(null);
  return new Promise(resolve => {
    const v = document.createElement("div");
    v.className = "dm-voile " + (estPC() ? "centre" : "bas");
    v.innerHTML = `<form class="dm" role="dialog" aria-label="${echapper(titre)}">
      <h3>${echapper(titre)}</h3>${texte ? `<p>${echapper(texte)}</p>` : ""}
      ${champ ? `<div class="dm-ligne"><input class="dm-champ" type="text" ${champ.nombre ? 'inputmode="decimal"' : ""} placeholder="${echapper(champ.aide || "")}" value="${echapper(champ.valeur ?? "")}" autocomplete="off">
        ${coller ? `<button type="button" class="btn" data-dm="coller">${ic("lien", "s")}Coller</button>` : ""}</div>` : ""}
      <div class="dm-btns"><button type="button" class="btn" data-dm="non">Annuler</button><button type="submit" class="btn ${danger ? "rouge" : "pri"}">${echapper(ok)}</button></div></form>`;
    document.body.appendChild(v);
    demandeOuverte = { v, resolve, vide: champ ? null : false };
    demandeOuverte.jeton = GardeFiche.ouvrir(() => { fermerDemande(null); return true; });   // retour = Annuler
    const input = v.querySelector(".dm-champ");
    // (les clics et touches restent dans la fenêtre : rien ne doit toucher la fiche en dessous)
    v.addEventListener("click", async e => {
      e.stopPropagation();
      if (e.target === v || e.target.closest('[data-dm="non"]')) fermerDemande(demandeOuverte?.vide);
      else if (e.target.closest('[data-dm="coller"]')) {
        try { input.value = (await navigator.clipboard.readText()).trim(); input.focus(); }
        catch (err) { afficherToast("Presse-papiers inaccessible : colle à la main", null, "", true); }
      }
    });
    v.addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Escape") fermerDemande(demandeOuverte?.vide); });
    v.querySelector("form").addEventListener("submit", e => { e.preventDefault(); fermerDemande(input ? input.value.trim() : true); });
    animer(v.firstElementChild, estPC() ? [{ opacity: 0, transform: "scale(.96)" }, { opacity: 1, transform: "none" }]
      : [{ transform: "translateY(100%)" }, { transform: "none" }], { duration: 220, easing: DOUX });
    setTimeout(() => { if (input) { input.focus(); input.select(); } else v.querySelector("[type=submit]").focus(); }, 60);
  });
}
function fermerDemande(valeur) {
  if (!demandeOuverte) return;
  const { v, resolve, vide, jeton } = demandeOuverte;
  demandeOuverte = null;
  GardeFiche.fermer(jeton);
  v.remove();
  resolve(valeur === null || valeur === undefined ? vide : valeur);
}
const demander = (titre, valeur = "", opts = {}) => petiteFenetre({ titre, ...opts, champ: { valeur, aide: opts.aide, nombre: opts.nombre } });
const confirmer = (titre, texte = "", opts = {}) => petiteFenetre({ titre, texte, ...opts });

let fenetreAffichee = "";
function rendreFenetre(opts = {}) {
  const f = adresse.fenetre;
  if (!f) {
    if ($("voile").dataset.quoi && $("voile").dataset.quoi !== "fiche") fermerVoile();
    fenetreAffichee = "";
    return;
  }
  const cle = f + (adresse.id || "");
  // Une fenêtre déjà ouverte ne se redessine pas quand des données arrivent (on y tape peut-être)
  if (opts.doux && fenetreAffichee === cle) { if (f === "reglages") majSynchro(); return; }
  const nouvelle = fenetreAffichee !== cle;
  fenetreAffichee = cle;
  if (f === "ajout") {
    if (estTel() && adresse.fiche && medias.has(adresse.fiche)) return;   // fenêtre rétrécie : la fiche prend la place
    if (nouvelle) ouvrirAjout(); else if (!$("aj-res")) { ajRetour = aj; ouvrirAjout(); }
    return;
  }
  if (f === "trier") { if (nouvelle) ouvrirTri(); return; }
  if (f === "modifier") { const m = medias.get(adresse.id); if (m) ouvrirModifier(m); else retour(); return; }
  if (f === "reglages") ouvrirReglages();
  else if (f === "supports") ouvrirSupports();
  else if (f === "ordre") ouvrirOrdre();
  else if (f === "dates") ouvrirDates();
  else if (f === "sagas") ouvrirSagas();
  else if (f === "saga") { const s = sagaPar(adresse.id); if (s) ouvrirSaga(s); else { retour(); return; } }
  if (nouvelle) animer($("voile").querySelector(".fenetre"), [{ opacity: 0, transform: "scale(.96) translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: DOUX });
}

// --- 4 petites icônes de statut (Ajouter et « Voir aussi ») ---
// À voir (marque-page), En cours (lecture), Vu (coche), Réserve (boîte).
// Un titre déjà dans ma médiathèque montre son statut : toucher une autre icône le change.
const STATUTS_AJOUT = [["avoir", "savoir"], ["encours", "sencours"], ["fini", "ok"], ["abandon", "barre"], ["reserve", "boite"]];
// Même œuvre ? même titre (sans ponctuation) et, si les deux années sont connues, à un an près
// (« Le Roi lion » 1994 ≠ « Le Roi lion » 2019)
const memeOeuvre = (titreA, anA, titreB, anB) => titreNu(titreA) === titreNu(titreB) && (!anA || !anB || Math.abs(anA - anB) <= 1);
const dejaLa = (type, titre, annee) => [...medias.values()].find(x => x.type === type && !x.aVerifier && memeOeuvre(x.titre, x.annee, titre, annee));
const dansListe = (type, titre, annee) => [...medias.values()].some(x => x.type === type && memeOeuvre(x.titre, x.annee, titre, annee));
const estRejete = (type, titre, annee) => donnees.rejetes.some(r => r.type === type && memeOeuvre(r.titre, r.annee, titre, annee));
// Les « pas intéressé » sont cachés partout : recherche, Voir aussi, Découvrir
const sansRejetes = (liste, type) => (liste || []).filter(r => !estRejete(type, r.titre, r.annee));
function boutonsStatut(type, titre, attribut, annee) {
  const m = dejaLa(type, titre, annee);
  return `<span class="st4 ${m ? "fait" : ""}">${STATUTS_AJOUT.filter(([s]) => statutsDe(type).includes(s)).map(([s, i]) =>
    `<button ${attribut} data-statut="${s}" class="${m?.statut === s ? "on" : ""}" style="--c:var(--st-${s})" title="${nomStatut(s, type)}" aria-label="${nomStatut(s, type)}">${ic(i)}</button>`).join("")}</span>`;
}
async function ajouterAvecStatut(infos, type, statut, bouton) {
  if (dejaLa(type, infos.titre, infos.annee)?.statut === statut) return;
  // En cours / Vu : « Ajouter une date ? » d'abord (Annuler = la fiche n'est pas ajoutée / ne change pas)
  const sel = bouton && bouton.closest("[data-ligne]")?.dataset.ligne;
  const choix = await choixDateStatut(infos.titre, type, statut);
  if (!choix) return;
  const m = dejaLa(type, infos.titre, infos.annee);
  let fiche;
  if (m) {
    if (m.statut === statut) return;
    const avant = structuredClone(m);   // Annuler remet aussi les dates touchées par le statut (audit B13)
    m.statut = statut;
    if (choix === "non") periodeSelonStatut(m, statut);
    ecrireMedia(m);
    afficherToast(`« ${m.titre} » : ${nomStatut(statut, type)}`, () => { ecrireMedia(structuredClone(avant)); apresAjout(); });
    fiche = m;
  } else {
    fiche = creerFiche(infos, type, statut);
    afficherToast(`« ${fiche.titre} » ajouté`, () => { effacerMedias([fiche.id]); apresAjout(); });
  }
  apresAjout();
  apresChoixDate(fiche, statut, choix);
  // L'icône choisie « saute » un peu
  if (sel) animer(document.querySelector(`[data-ligne="${sel}"] .st4 button.on`), [{ transform: "scale(.6)" }, { transform: "scale(1.25)", offset: .55 }, { transform: "none" }], { duration: 380 });
}
// Après un ajout : listes, fenêtre Ajouter et « Voir aussi » se mettent à jour
function apresAjout() { majAjout(); majVoirAussi(); majVaDec(); rendreContenu(); }

// --- Chercher / Ajouter : une seule fenêtre, deux onglets (v0.21) ---
//   "mien"  = « Ma collection » (par défaut) : mes fiches, tous types et tous statuts
//   "ajout" = « Ajouter » : recherche en ligne + ajout à la main, un type à la fois
let aj = null;   // { onglet, typeMien, type, texte, resultats, etat, minuteur, controle }
let ajDepart = "mien";   // onglet à montrer à la prochaine ouverture
function ouvrirRecherche(onglet = "mien") { ajRetour = null; ajFerme = false; ajDepart = onglet; aller("ajout"); }
// Retour depuis une fiche ouverte dans Ajouter : on retrouve la recherche telle quelle
let ajRetour = null;
let ajFerme = false;   // PC : recherche fermée alors que la fiche reste (voir router)
const garderRecherche = () => { ajRetour = { onglet: aj.onglet, typeMien: aj.typeMien, type: aj.type, texte: aj.texte, resultats: aj.resultats, etat: aj.etat === "charge" ? "" : aj.etat }; };
function ouvrirAjout(prerempli = "") {
  const reprise = ajRetour;
  ajRetour = null;
  // (titre déjà rempli = partage depuis Android : on vient pour ajouter)
  aj = reprise || { onglet: prerempli ? "ajout" : ajDepart, typeMien: "tous", type: ui.type, texte: prerempli, resultats: [], etat: "" };
  ajDepart = "mien";
  ouvrirVoile("ajout", estPC() ? "centre" : "plein", `<div class="fenetre ajout" role="dialog" aria-label="Chercher ou ajouter">
    <div class="fhd"><h2 id="aj-titre"></h2><button class="btn-icone" data-action="fermer" aria-label="Fermer">${ic("x")}</button></div>
    <div class="seg aj-onglets"><button data-aj-onglet="mien">Ma collection</button><button data-aj-onglet="ajout">Ajouter</button></div>
    <div id="aj-types" class="seg aj-types"></div>
    <label class="aj-champ">${ic("cherche")}<input id="aj-texte" type="search" autocomplete="off"></label>
    <div id="aj-res" class="aj-res"></div></div>`);
  $("aj-texte").value = aj.texte;
  majAjout();
  if (reprise) return;   // (pas de clavier qui surgit au retour)
  if (prerempli) lancerRecherche();
  setTimeout(() => $("aj-texte")?.focus(), 60);
}
function majAjout() {
  dessinerAjout();
  if (estPC() && adresse.fiche) document.querySelectorAll("#aj-res [data-ouvrir]").forEach(l => l.classList.toggle("vue", l.dataset.ouvrir === adresse.fiche));
}
function dessinerAjout() {
  if (!aj || !$("aj-res")) return;   // fenêtre fermée entre-temps
  const mien = aj.onglet === "mien", choisi = mien ? aj.typeMien : aj.type;
  $("aj-titre").textContent = mien ? "Chercher" : "Ajouter";
  document.querySelectorAll("[data-aj-onglet]").forEach(b => b.setAttribute("aria-pressed", b.dataset.ajOnglet === aj.onglet));
  // « Tous » seulement dans Ma collection (en ligne, chaque type a son propre service de recherche)
  $("aj-types").innerHTML = (mien ? [{ id: "tous", un: "Tous" }, ...TYPES] : TYPES).map(t =>
    `<button data-aj-type="${t.id}" aria-pressed="${t.id === choisi}">${mien ? "" : ic(t.id, "s")}${t.un}</button>`).join("");
  $("aj-texte").placeholder = mien ? "Titre, créateur, genre, tag…" : "Titre à ajouter…";
  $("aj-texte").setAttribute("aria-label", mien ? "Chercher dans ma collection" : "Titre à ajouter");
  const t = aj.texte.trim();
  if (mien) { $("aj-res").innerHTML = resultatsMiens(t); return; }
  $("aj-res").innerHTML = !t ? `<div class="aj-info">Tape un titre : l'appli cherche l'affiche et les infos.</div>` :
    `<div class="aj-r manuel" data-ligne="aj-m"${attrOuvrir(aj.type, t)}>${ic("plus")}<span class="aj-t"><b>« ${echapper(t)} »</b><small>sans recherche</small></span>${boutonsStatut(aj.type, t, "data-aj-manuel")}</div>
    ${aj.etat === "charge" ? `<div class="aj-info">Recherche…</div>` : aj.etat === "erreur" ? `<div class="aj-info">Recherche en ligne indisponible : ajoute à la main.</div>`
      : aj.etat === "fini" && !aj.resultats.length ? `<div class="aj-info">Aucun résultat en ligne.</div>` : ""}
    ${aj.resultats.map((r, i) => ligneResultat(r, aj.type, `data-aj-res="${i}"`, "aj-" + i, true)).join("")}`;
}
// Onglet « Ma collection » : mes fiches qui contiennent les mots tapés.
// D'abord les titres qui commencent par le texte, puis ceux qui le contiennent, puis le reste (créateur, genre, tag).
const MAX_MIENS = 60;
function resultatsMiens(t) {
  if (!t) return `<div class="aj-info">Tape un titre, un créateur, un genre ou un tag.</div>`;
  const q = simplifier(t);
  const rang = m => { const x = simplifier(m.titre); return x.startsWith(q) ? 0 : x.includes(q) ? 1 : 2; };
  const liste = [...medias.values()]
    .filter(m => !m.aVerifier && (aj.typeMien === "tous" || m.type === aj.typeMien) && contientMots(m, t))
    .map(m => ({ m, r: rang(m) }))
    .sort((a, b) => a.r - b.r || a.m.titre.localeCompare(b.m.titre, "fr", { numeric: true }));
  const ou = aj.typeMien === "tous" ? "ta collection" : `tes ${typeDe(aj.typeMien).nom.toLowerCase()}`;
  return liste.slice(0, MAX_MIENS).map(({ m }) => `<button class="aj-r" data-ouvrir="${echapper(m.id)}">${vignette(m)}
      <span class="aj-t" title="${echapper(m.titre)}"><b>${echapper(m.titre)}</b><small>${echapper([aj.typeMien === "tous" ? typeDe(m.type).un : "", m.annee, m.createur].filter(Boolean).join(" · "))}</small></span>
      ${pastilleSt(m)}</button>`).join("")
    + (liste.length > MAX_MIENS ? `<div class="aj-info">${liste.length - MAX_MIENS} autres : précise la recherche.</div>` : "")
    + (liste.length ? "" : `<div class="aj-info">« ${echapper(t)} » n'est pas dans ${ou}.</div><button class="btn plein aj-passer" data-aj-onglet="ajout">${ic("plus", "s")}L'ajouter</button>`);
}
// Changer d'onglet : le texte tapé reste ; le type choisi dans Ma collection est repris pour ajouter
function changerOngletAjout(onglet) {
  if (!aj || aj.onglet === onglet) return;
  aj.onglet = onglet;
  if (onglet === "ajout") { if (aj.typeMien !== "tous") aj.type = aj.typeMien; lancerRecherche(); }
  else majAjout();
  $("voile").querySelector(".fenetre").scrollTop = 0;
}
// Titre déjà dans ma liste : toucher la ligne ouvre sa fiche (Ajouter, Voir aussi de la fiche)
const attrOuvrir = (type, titre, annee) => { const m = dejaLa(type, titre, annee); return m ? ` data-ouvrir="${echapper(m.id)}"` : ""; };
// Une ligne de résultat (Ajouter, « Voir aussi ») : affiche, titre, infos, 4 icônes de statut
function ligneResultat(r, type, attribut, cle, ouvrable = false) {
  return `<div class="aj-r" data-ligne="${cle}"${ouvrable ? attrOuvrir(type, r.titre, r.annee) : ""}>
    <span class="vg" style="background:${degrade(r.titre)}"><b>${echapper(initiale(r.titre))}</b>${r.image ? `<img referrerpolicy="no-referrer" src="${echapper(r.image)}" alt="" loading="lazy" onerror="this.remove()">` : ""}</span>
    <span class="aj-t" title="${echapper(r.titre)}"><b>${echapper(r.titre)}</b><small>${echapper(r.info || [r.annee, r.createur].filter(Boolean).join(" · "))}</small></span>
    ${boutonsStatut(type, r.titre, attribut, r.annee)}</div>`;
}
function lancerRecherche() {
  clearTimeout(aj.minuteur);
  aj.controle?.abort();
  const texte = aj.texte.trim();
  if (texte.length < 2) { aj.resultats = []; aj.etat = ""; majAjout(); return; }
  aj.etat = "charge"; majAjout();
  aj.minuteur = setTimeout(async () => {
    const controle = aj.controle = new AbortController();
    try {
      const res = await chercherEnLigne(aj.type, texte, controle.signal);
      if (controle.signal.aborted || !aj) return;
      aj.resultats = sansRejetes(res, aj.type); aj.etat = "fini";
    } catch (e) {
      if (controle.signal.aborted || !aj) return;
      aj.resultats = []; aj.etat = "erreur";
    }
    majAjout();
  }, 450);
}
// Crée une fiche (depuis la recherche, l'ajout à la main, le tableau ou le partage)
function creerFiche(infos, type, statut) {
  const m = normaliser(nouvelId(), { ...infos, type, statut, cree: Date.now() });
  periodeSelonStatut(m, statut);
  ecrireMedia(m);
  // Copie de l'affiche en arrière-plan (la fiche est déjà enregistrée)
  if (m.image) copierImage(m.image).then(mini => {
    const actuelle = medias.get(m.id);
    if (mini && actuelle) { actuelle.miniature = mini; actuelle.mq = 2; ecrireMedia(actuelle); rafraichir(); }
  });
  chercherSortie(m);
  return m;
}
// Année corrigée à la main, trop loin de la date de sortie : celle-ci ne vaut plus rien
const accorderAnnee = (m, avant) => { if (m.annee !== avant && m.sortie && m.annee && Math.abs(+m.sortie.slice(0, 4) - m.annee) > 1) Object.assign(m, { sortie: "", sortieFr: false, sortieMain: false }); };

// --- Modifier : titre, type, année, créateur, image, genres ---
let brouillon = null;
const sortieTexte = m => m.sortie ? texteBout(lireBout(m.sortie), false) : "";
function ouvrirModifier(m) {
  if (fenetreAffichee === "modifier" + m.id && $("voile").dataset.quoi === "modifier") return;
  brouillon = { ...m };
  ouvrirVoile("modifier", estPC() ? "centre" : "plein", `<div class="fenetre modif" role="dialog" aria-label="Modifier">
    <div class="fhd"><h2>Modifier</h2><button class="btn-icone" data-action="fermer" aria-label="Fermer">${ic("x")}</button></div>
    <div class="modif-haut"><span id="mo-apercu">${vignette(m, "mo-aff")}</span>
      <div class="modif-img"><div class="modif-btns"><button class="btn" data-action="chercher-affiche">${ic("cherche", "s")}Chercher l'affiche</button>
        <button class="btn" data-action="choisir-image">${ic("photo", "s")}Fichier</button></div>
        <input id="mo-image" type="text" inputmode="url" placeholder="ou coller l'adresse d'une image" value="${echapper(m.image)}" autocomplete="off" spellcheck="false">
        <input type="file" id="mo-fichier" accept="image/*" hidden></div></div>
    <div id="mo-res" class="mo-res" hidden></div>
    <label class="champ"><span>Titre</span><input id="mo-titre" value="${echapper(m.titre)}" autocomplete="off"></label>
    <div class="champs2">
      <label class="champ"><span>Type</span><select id="mo-type">${TYPES.map(t => `<option value="${t.id}" ${t.id === m.type ? "selected" : ""}>${t.un}</option>`).join("")}</select></label>
      <label class="champ"><span>Année</span><input id="mo-annee" type="number" inputmode="numeric" value="${m.annee || ""}"></label></div>
    <div class="champs2 mo-l2 ${m.type === "livre" ? "sans-sortie" : ""}">
    <label class="champ mo-sor"><span>Sortie</span><input id="mo-sortie" value="${echapper(sortieTexte(m))}" placeholder="16 déc. 2026" autocomplete="off"></label>
    <label class="champ"><span>${m.type === "livre" ? "Auteur" : m.type === "jeu" ? "Studio" : m.type === "serie" ? "Chaîne / plateforme" : "Réalisation"}</span><input id="mo-createur" value="${echapper(m.createur)}" autocomplete="off"></label></div>
    <label class="champ"><span>Genres (séparés par des virgules)</span><input id="mo-genres" value="${echapper(m.genres.join(", "))}" autocomplete="off"></label>
    <div class="fbas"><button class="btn" data-action="fermer">Annuler</button><button class="btn pri" data-action="enregistrer-modif">Enregistrer</button></div></div>`);
  $("mo-type").addEventListener("change", e => $("voile").querySelector(".mo-l2").classList.toggle("sans-sortie", e.target.value === "livre"));
  brouillon.hash = location.hash;
  brouillon.photo = photoModif();
}
// Empreinte de « Modifier » : sert à demander « Enregistrer ? » en quittant (voir router)
const photoModif = () => GardeFiche.photo($("voile"), brouillon.miniatureChoisie);
let sortieModif = false;   // « Ne pas enregistrer » choisi : on laisse partir
// « Chercher l'affiche » : affiches trouvées en ligne pour ce titre, on touche la bonne
async function chercherAffiche() {
  const zone = $("mo-res");
  zone.hidden = false;
  zone.innerHTML = `<div class="aj-info">Recherche…</div>`;
  try {
    const res = (await chercherEnLigne($("mo-type").value, $("mo-titre").value)).filter(r => r.image);
    brouillon.affiches = res;
    zone.innerHTML = res.length ? res.map((r, i) => `<button class="mo-choix" data-mo-res="${i}" title="${echapper(r.titre)}">
      <span class="vg"><img referrerpolicy="no-referrer" src="${echapper(r.image)}" alt="" loading="lazy" onerror="this.closest('button').remove()"></span>
      <small>${echapper(r.titre)}${r.annee ? ` · ${echapper(r.annee)}` : ""}</small></button>`).join("")
      : `<div class="aj-info">Aucune affiche trouvée : colle l'adresse d'une image ci-dessus.</div>`;
  } catch (e) { zone.innerHTML = `<div class="aj-info">Recherche en ligne indisponible.</div>`; }
}
function enregistrerModif() {
  const m = medias.get(brouillon.id);
  if (!m) { retour(); return; }
  const titre = $("mo-titre").value.trim();
  if (!titre) { $("mo-titre").focus(); return; }
  // Date tapée = « à la main » (plus jamais revérifiée) ; case pas touchée = date et suivi gardés
  const texteSor = $("mo-sortie").value.trim(), sorChange = $("mo-type").value !== "livre" && texteSor !== sortieTexte(brouillon), sor = sorChange ? lireSaisie(texteSor) : "";
  if (sorChange && texteSor && !lireBout(sor)) { afficherToast("Date de sortie illisible"); $("mo-sortie").focus(); return; }
  const image = lienValide($("mo-image").value);
  const changeImage = image !== m.image, anAvant = m.annee;
  Object.assign(m, normaliser(m.id, {
    ...m, titre, type: $("mo-type").value, annee: $("mo-annee").value, createur: $("mo-createur").value,
    genres: $("mo-genres").value.split(","), image,
    miniature: brouillon.miniatureChoisie ?? (changeImage ? "" : m.miniature), mq: brouillon.miniatureChoisie ? 2 : m.mq,
    afficheChoisie: m.afficheChoisie || changeImage || brouillon.miniatureChoisie !== undefined,
    ...(sorChange && { sortie: sor, sortieFr: !!sor, sortieMain: !!sor })
  }));
  if (!sor) accorderAnnee(m, anAvant);
  else if (!m.annee || (m.annee === anAvant && finBout(sor) > jourActuel())) m.annee = +sor.slice(0, 4);   // comme ecrireSorties
  ecrireMedia(m);
  brouillon.hash = null;   // enregistré : plus rien à demander en partant
  vaCache.delete(m.id);   // titre ou créateur ont pu changer : on recherchera les suggestions
  if (changeImage && image && brouillon.miniatureChoisie === undefined) copierImage(image).then(mini => {
    if (mini && medias.get(m.id)) { medias.get(m.id).miniature = mini; medias.get(m.id).mq = 2; ecrireMedia(medias.get(m.id)); rafraichir(); }
  });
  if (m.type !== ui.type) { ui.type = m.type; changerReglage("type", m.type); }
  // « Modifier » est empilé sur sa fiche : reculer. Remplacer laisserait la fiche 2 fois dans l'historique (retour sans effet, fiche supprimée encore affichée)
  if (aNavigue) history.back(); else location.replace("#" + adresseFiche(m.id));
}

function seDeconnecter() {
  confirmer("Se déconnecter ?", metaDonnees?.hasPendingWrites || metaMedias?.hasPendingWrites
    ? "Attention : des modifications ne sont pas encore envoyées (hors ligne ?). En te déconnectant maintenant, elles risquent de ne pas partir."
    : "Tes fiches restent en sécurité dans ton compte.", { ok: "Se déconnecter", danger: true }).then(oui => oui &&
    signOut(auth).then(() => location.reload()).catch(err => afficherToast("Déconnexion impossible : " + err.message, null, "", true)));
}
// --- Réglages : écran dessiné par reglages-communs.js (même ordre dans toutes mes applis) ---
const noeud = html => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };
ReglagesCommuns.init({
  appli: NOM_APPLI, nom: "Médiathèque", version: VERSION,
  classes: { titre: "sect", groupe: "groupe", ligne: "reg", valeur: "val", segments: "seg", boutons: "reg rg-btns", bouton: "btn",
    panneau: "fenetre regl", tete: "fhd", retour: "btn-icone" },
  classeEcran: "voile rc-m",
  icone: nom => ({ chevron: ic("droite"), exporter: ic("telecharger", "s"), importer: ic("envoyer", "s") })[nom] || "",
  theme: { lire: () => reglages.theme, changer: v => { changerReglage("theme", v); window.appliquerTheme(v); } },
  // (vraies notes pas encore reçues : ouvertes vides, elles seraient remplacées au retour du réseau)
  notes: () => videHorsLigne ? afficherToast("Notes pas encore reçues : attends le retour du réseau", null, "", true)
    : NotesIdees.ouvrir(donnees.idees, texte => { donnees.idees = texte; sauverDonnees(); }),
  excel: { exporter: exporterExcel, importer: () => $("fichier-import").click() },
  compte: { info: () => infoCompte, synchro: noeud(`<div class="reg"><span>Synchro</span><span class="synchro"></span></div>`),
    deconnecter: MODE_DEMO ? null : seDeconnecter },
  reinit: { cles: [CLE_REGLAGES, "mediatheque-dates"] },
  pret: () => pret() && medias.size > 0,
  apres: () => majSynchro()
});
const regl = (nom, defaut, apres = () => {}) => ({ lire: () => reglages[nom] ?? defaut, changer: v => { changerReglage(nom, v); apres(v); } });
const interOuiNon = (titre, nom, apres) => ({ nom: titre, interrupteur: true, lire: () => reglages[nom] !== "non", changer: v => { changerReglage(nom, v ? "oui" : "non"); apres?.(); } });
const racine = document.documentElement.dataset;
const curseur = (titre, nom, min, max) => ({ element: noeud(`<div class="reg"><span>${titre}</span><span class="curseur"><input type="range" min="${min}" max="${max}" step="0.05" value="${reglages[nom]}" data-curseur="${nom}" aria-label="Taille : ${titre}"><b>${Math.round(reglages[nom] * 100)} %</b></span></div>`) });
function ouvrirReglages() {
  ouvrirVoile("reglages", estPC() ? "centre" : "plein", `<div class="fenetre regl" role="dialog" aria-label="Réglages">
    <div class="fhd"><h2>Réglages</h2><button class="btn-icone" data-action="fermer" aria-label="Fermer">${ic("x")}</button></div>
    <div id="reglages-communs"></div>
    <input type="file" id="fichier-import" accept=".xlsx" hidden></div>`);
  ReglagesCommuns.dessiner($("reglages-communs"), {
    avant: [
      { titre: "Fiches", lignes: [
        { nom: "Trier mes fiches", sous: "compléter, découvrir, vérifier une liste", valeur: () => aVerifierListe().length ? `${aVerifierListe().length} à vérifier` : "bêta", ouvrir: () => aller("trier") },
        { nom: "Dates de sortie", sous: "mettre à jour les titres à venir", valeur: etatDates, ouvrir: () => aller("dates") },
        { nom: "Mes sagas", sous: "créer, remplir, ordre, couverture", valeur: () => String(donnees.sagas.length), ouvrir: () => aller("sagas") },
        { nom: "Supports", valeur: () => String(donnees.supports.length), ouvrir: () => aller("supports") },
        // Vaut pour tous les types : les tris choisis à la main sur cette page repartent de là
        ...[[0, "à voir"], [2, "vus"]].map(([p, nom]) => ({
          nom: `Tri par défaut, ${nom}`, liste: TRIS_PAGE[p].map(t => [t, TRIS[t]]), lire: () => reglages.triDepart?.[p] || TRIS_PAGE[p][0],
          changer: v => {
            changerReglage("triDepart", { ...reglages.triDepart, [p]: v });
            changerReglage("trisPage", Object.fromEntries(Object.entries(reglages.trisPage || {}).map(([t, x]) => [t, { ...x, [p]: null }])));
            rendreOutils(); rendreContenu();
          }
        })),
        { ...interOuiNon("Voir aussi", "voirAussi"), sous: "suggestions sous la fiche" }
      ] }
    ],
    affichage: [
      { element: noeud(`<div class="reg"><span>Couleur</span><span class="accents">${ACCENTS.map(a => `<button class="pastille-acc" data-accent="${a.id}" aria-pressed="${racine.accent === a.id}" title="${a.nom}" aria-label="${a.nom}"></button>`).join("")}</span></div>`) },
      ...(estPC() ? [
        curseur("Texte", "texte", 0.85, 1.5), curseur("Jaquettes", "jaquettes", 0.7, 2),
        { element: noeud(`<button class="reg" data-action="largeurs"><span>Largeurs (barre, fiche, colonnes)</span><span class="val">Remettre</span></button>`) },
        { nom: "Police", choix: [["plex", "IBM Plex Sans"], ["figtree", "Figtree"]], ...regl("police", "plex", v => { racine.police = v; }) },
        { nom: "Fiche", choix: [["bandeau", "Bandeau"], ["flou", "Fond flou"], ["simple", "Simple"]], ...regl("fichePC", "bandeau") }
      ] : []),
      { nom: "Ordre des types", valeur: () => ordreTypes().map(id => typeDe(id).nom).join(", "), ouvrir: () => aller("ordre") },
      { nom: "Frise", choix: FRISES.map(f => [f.id, f.nom]), ...regl("frise", "horiz", () => { if (adresse.frise) { rendreEntete(); rendreContenu(); } }) },
      { nom: "Relief", sous: "jeux, en mosaïque", choix: [["penche", "Penché"], ["survol", "Survol"], ["non", "Non"]], ...regl("relief", "penche", v => { racine.relief = v; redresser(); }) },
      { nom: "Animations", choix: [["completes", "Complètes"], ["simples", "Simples"]], ...regl("animations", "completes", v => { racine.anim = v; }) },
      estPC() ? null : interOuiNon("Vibration", "vibrations", () => vibrer())
    ],
    donnees: [{ element: noeud(compteurHTML()) }]
  });
}
// Compteur : fiches par type, images gardées, poids des données (et part de l'espace gratuit Firebase)
function compteurHTML() {
  const liste = [...medias.values()];
  const parType = TYPES.map(t => `${t.nom} ${liste.filter(m => m.type === t.id).length}`).join(" · ");
  const images = liste.filter(m => m.miniature).length;
  const octets = new Blob([JSON.stringify({ donnees, medias: liste })]).size;
  const poids = octets < 1e6 ? `${Math.max(1, Math.round(octets / 1024))} Ko` : `${(octets / 1048576).toFixed(1).replace(".", ",")} Mo`;
  const part = octets / (1024 ** 3) * 100;   // espace gratuit de Firestore : 1 Go
  const partTexte = part < 0.1 ? "moins de 0,1 %" : `${part.toFixed(1).replace(".", ",")} %`;
  return `<div class="compteur">
    <div class="reg"><span>Fiches</span><span class="val">${liste.length}</span></div>
    <div class="reg"><span class="resume">${parType}</span></div>
    <div class="reg"><span>Images gardées</span><span class="val">${images}</span></div>
    <div class="reg"><span>Poids</span><span class="val">${poids} · ${partTexte} de l'espace gratuit</span></div></div>`;
}
// --- Réglages › Ordre des types (par appareil) ---
function ouvrirOrdre() {
  if ($("voile").querySelector(".ot-l.glisse")) return;
  ouvrirVoile("ordre", estPC() ? "centre" : "plein", `<div class="fenetre regl" role="dialog" aria-label="Ordre des types">
    <div class="fhd"><button class="btn-icone" data-action="fermer" aria-label="Retour">${ic("retour")}</button><h2>Ordre des types</h2></div>
    <div class="groupe ot">${ordreTypes().map(id => `<div class="reg ot-l" data-ot="${id}">${ic(id)}<span class="ot-n">${typeDe(id).nom}</span><span class="sg-poignee" tabindex="0" role="button" aria-label="Déplacer ${typeDe(id).nom} (flèches haut et bas)">${ic("poignee")}</span></div>`).join("")}</div></div>`);
}
function poserOrdre(ids) {
  changerReglage("ordreTypes", ids);
  ordonnerTypes(); ouvrirOrdre(); rendreCote(); rendreOnglets();
  if (adresse.frise) { rendreOutils(); rendreContenu(); }
}
// Lignes de même hauteur : la ligne suit le doigt, les autres s'écartent (transform), le DOM ne change qu'au lâcher
document.addEventListener("pointerdown", e => {
  const ligne = e.target.closest(".ot-l .sg-poignee")?.closest(".ot-l");
  if (!ligne || e.button > 0 || ligne.parentElement.querySelector(".glisse")) return;
  e.preventDefault();
  const lignes = [...ligne.parentElement.children], de = lignes.indexOf(ligne), h = ligne.offsetHeight, y0 = e.clientY;
  let vers = de;
  ligne.classList.add("glisse");
  const bouge = ev => {
    if (ev.pointerId !== e.pointerId) return;
    const dy = Math.max(-de * h, Math.min((lignes.length - 1 - de) * h, ev.clientY - y0));
    ligne.style.transform = `translateY(${dy}px)`;
    vers = de + Math.round(dy / h);
    lignes.forEach((l, i) => { if (l !== ligne) l.style.transform = i > de && i <= vers ? `translateY(${-h}px)` : i < de && i >= vers ? `translateY(${h}px)` : ""; });
  };
  const fin = ev => {
    if (ev.pointerId !== e.pointerId) return;
    removeEventListener("pointermove", bouge); removeEventListener("pointerup", fin); removeEventListener("pointercancel", fin);
    ligne.classList.remove("glisse");
    const ids = lignes.map(l => l.dataset.ot);
    if (ev.type === "pointerup") ids.splice(vers, 0, ids.splice(de, 1)[0]);
    if (ev.type === "pointerup" && vers !== de) { poserOrdre(ids); vibrer(); } else lignes.forEach(l => { l.style.transform = ""; });
  };
  addEventListener("pointermove", bouge); addEventListener("pointerup", fin); addEventListener("pointercancel", fin);
});
document.addEventListener("keydown", e => {
  const l = e.target.closest?.(".ot-l"), sens = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!l || !sens) return;
  e.preventDefault();
  const ids = ordreTypes(), id = l.dataset.ot, i = ids.indexOf(id), j = i + sens;
  if (j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  poserOrdre(ids);
  $("voile").querySelector(`[data-ot="${id}"] .sg-poignee`)?.focus();
});
function ouvrirSupports() {
  if ($("voile").querySelector(".supports")?.contains(document.activeElement)) return;
  ouvrirVoile("supports", estPC() ? "centre" : "plein", `<div class="fenetre regl supports" role="dialog" aria-label="Supports">
    <div class="fhd"><button class="btn-icone" data-action="fermer" aria-label="Retour">${ic("retour")}</button><h2>Supports</h2></div>
    <div class="groupe">${donnees.supports.map((s, i) => `<div class="reg ligne-sup"><input value="${echapper(s)}" data-sup="${i}" aria-label="Support"><button class="btn-icone" data-suppr-sup="${i}" aria-label="Supprimer">${ic("poubelle")}</button></div>`).join("")}</div>
    <button class="btn" data-action="ajout-support">${ic("plus", "s")}Ajouter</button></div>`);
}

// --- Menus flottants (statut, tri, tags, ⋯, menu du titre) ---
let menu = null;   // { el, items, choisir, ancre }
function ouvrirMenu(ancre, items, choisir, { classe = "" } = {}) {
  fermerMenu(true);
  const el = $("menu");
  el.className = "menu-flottant " + classe;
  el.innerHTML = items.map((it, i) => it.titre ? `<div class="m-titre">${echapper(it.titre)}</div>` :
    `<button data-m="${i}" class="${it.coche ? "coche" : ""} ${it.danger ? "danger" : ""}">${it.html || echapper(it.nom)}${it.coche ? ic("ok", "m-ok") : ""}</button>`).join("");
  el.hidden = false;
  // Placé sous le bouton, sans dépasser de l'écran.
  // (si la page entière était agrandie avec un « zoom », les positions mesurées seraient déjà
  //  agrandies : on les divise par ce zoom ; aujourd'hui seul #appli est zoomé, pas les menus)
  const z = parseFloat(getComputedStyle(document.body).zoom) || 1;
  const r = ancre.getBoundingClientRect();
  const l = el.offsetWidth * z, h = el.offsetHeight * z;
  let x = Math.max(8, Math.min(r.left, innerWidth - l - 8)), y = r.bottom + 6;
  if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 6);
  el.style.left = x / z + "px"; el.style.top = y / z + "px";
  el.style.transformOrigin = `${(r.left - x) / z + 20}px ${y > r.top ? 0 : h / z}px`;
  menu = { el, items, choisir, ancre, jeton: GardeFiche.ouvrir(() => { fermerMenu(true); return true; }) };   // retour = ferme le menu
  animer(el, [{ opacity: 0, transform: "scale(.92) translateY(-4px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: DOUX });
  [...el.querySelectorAll("button")].forEach((b, i) => animer(b, [{ opacity: 0, transform: "translateX(-6px)" }, { opacity: 1, transform: "none" }], { duration: 220, delay: 30 + i * 30, easing: DOUX, fill: "backwards" }));
}
function fermerMenu(tout_de_suite) {
  if (!menu) return;
  const el = menu.el;
  GardeFiche.fermer(menu.jeton);
  menu = null;
  document.querySelector(".dtitre")?.classList.remove("ouvert");
  if (tout_de_suite || !animOK()) { el.hidden = true; return; }
  const a = animer(el, [{ opacity: 1 }, { opacity: 0, transform: "scale(.96)" }], { duration: 130, easing: "ease-in" });
  setTimeout(() => { if (!menu) el.hidden = true; }, a ? 120 : 0);
}

// ---------- PC : tailles (curseurs) et largeurs (bords à glisser) ----------
// « Texte » = zoom de l'écran de l'appli (texte, boutons, espaces).
// « Jaquettes » = taille des affiches ; on la divise par le zoom du texte pour qu'elle n'en dépende pas.
function appliquerTailles() {
  const r = document.documentElement.style;
  r.setProperty("--zt", reglages.texte);
  r.setProperty("--jq", reglages.jaquettes / reglages.texte);
  if (reglages.largCote) r.setProperty("--larg-cote", reglages.largCote + "px"); else r.removeProperty("--larg-cote");
  if (reglages.largPanneau) r.setProperty("--larg-panneau", reglages.largPanneau + "px"); else r.removeProperty("--larg-panneau");
  poserTraitStatut(); poserPastilleVues();
}
// Bords à attraper : barre de gauche, panneau de la fiche, colonnes du tableau.
// Double-clic sur un bord = largeur de départ.
const BORNES = { cote: [150, 380], panneau: [280, 720], col: [36, 600] };
let redim = null;
document.addEventListener("pointerdown", e => {
  const h = e.target.closest(".redim, .redim-col");
  if (!h || !estPC() || e.button > 0) return;
  e.preventDefault();
  const type = h.dataset.redim || "col";
  const el = type === "cote" ? $("cote") : type === "panneau" ? $("panneau") : document.querySelector(`.tableau col[data-col="${h.dataset.col}"]`);
  if (!el) return;
  redim = { type, h, el, x0: e.clientX, depart: type === "col" ? parseFloat(el.style.width) : el.offsetWidth, w: null, col: h.dataset.col };
  h.classList.add("actif"); document.body.classList.add("redim-en-cours");
  try { h.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
});
document.addEventListener("pointermove", e => {
  if (!redim) return;
  const dx = (e.clientX - redim.x0) / reglages.texte;   // le zoom du texte agrandit aussi les mouvements
  const [mini, maxi] = BORNES[redim.type];
  const w = Math.round(Math.max(mini, Math.min(maxi, redim.depart + (redim.type === "panneau" ? -dx : dx))));
  redim.w = w;
  if (redim.type === "cote") document.documentElement.style.setProperty("--larg-cote", w + "px");
  else if (redim.type === "panneau") document.documentElement.style.setProperty("--larg-panneau", w + "px");
  else {
    redim.el.style.width = w + "px";
    // la largeur minimale du tableau suit (titre ≥ 160 px)
    const t = redim.el.closest("table");
    const fixe = [...t.querySelectorAll("col")].reduce((s, c) => s + (parseFloat(c.style.width) || 0), 0);
    t.style.minWidth = fixe + 160 + "px";
  }
  poserTraitStatut(); poserPastilleVues();
});
document.addEventListener("pointerup", () => {
  if (!redim) return;
  const r = redim; redim = null;
  r.h.classList.remove("actif"); document.body.classList.remove("redim-en-cours");
  if (r.w === null) return;
  if (r.type === "cote") changerReglage("largCote", r.w);
  else if (r.type === "panneau") changerReglage("largPanneau", r.w);
  else { reglages.colonnes[r.col] = r.w; changerReglage("colonnes", reglages.colonnes); }
});
document.addEventListener("dblclick", e => {
  const h = e.target.closest(".redim, .redim-col");
  if (!h) return;
  const type = h.dataset.redim || "col";
  if (type === "cote") changerReglage("largCote", null);
  else if (type === "panneau") changerReglage("largPanneau", null);
  else { delete reglages.colonnes[h.dataset.col]; changerReglage("colonnes", reglages.colonnes); rendreContenu(); }
  appliquerTailles();
});

// ---------- Sagas (titres d'une même série : livres, films, jeux, anthologies) ----------
// Une saga est rangée dans donnees.sagas ; chaque titre garde sa fiche (champ saga).
// v0.19 : tout se fait à la main (Réglages › Sagas, ou ⋯ › Saga… d'une fiche), plus de recherche automatique.
// Ordre : chronologique (date de sortie) ; « Manuel » = s.manuel, identifiants des fiches dans l'ordre choisi.
// En mode « groupé » (bouton pile), les titres s'affichent en une seule pile ; la toucher ouvre sa bulle.
// Saga d'un seul titre = fiche normale (pas de pile).
const TYPES_SAGA = ["livre", "film", "jeu", "court"];
// Mots selon le type : « Tome n° 3 », « 7 tomes », « 5 films »…
const MOT_UN = { livre: "Tome", film: "Film", jeu: "Jeu", court: "Épisode" };
const MOT_TOMES = { livre: "tomes", film: "films", jeu: "jeux", court: "épisodes" };
const nbTitres = (type, n) => n ? `${n} ${n > 1 ? MOT_TOMES[type] : MOT_UN[type].toLowerCase()}` : `aucun ${MOT_UN[type].toLowerCase()}`;
const collFr = new Intl.Collator("fr", { sensitivity: "base", numeric: true });
const sagaPar = id => donnees.sagas.find(s => s.id === id) || null;
// Date de sortie (l'année), puis l'ancien numéro trouvé (même année), puis le titre
const chrono = (a, b) => (a.annee || 9999) - (b.annee || 9999) || (a.tome ?? 1e9) - (b.tome ?? 1e9) || collFr.compare(a.titre, b.titre);
function tomesDe(s) {
  const liste = [...medias.values()].filter(m => m.saga === s.id && !m.aVerifier).sort(chrono);
  if (s.ordre !== "manuel") return liste;
  // (un titre ajouté et pas encore placé va à la fin, dans l'ordre chronologique)
  const rang = new Map(s.manuel.map((id, k) => [id, k]));
  return liste.map((m, k) => [m, rang.get(m.id) ?? 1e6 + k]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
}
const numeroDans = (s, m) => tomesDe(s).findIndex(x => x.id === m.id) + 1;
const sagaActive = m => { const s = m.saga ? sagaPar(m.saga) : null; return s && tomesDe(s).length >= 2 ? s : null; };
// Groupé (piles / séries d'un bloc) ou séparé (chaque titre / saison à part) : bouton « pile », par type
const groupe = type => reglages.groupes?.[type] !== false;
// Couverture : celle choisie (lien, fichier, ou affiche d'un des titres), sinon celle du n° 1
function couvertureSaga(s, tomes = tomesDe(s)) {
  if (s.image || s.miniature) return { titre: s.nom, image: s.image, miniature: s.miniature };
  const t = s.couv && medias.get(s.couv);
  if (t && t.saga === s.id) return t;
  return tomes[0] || { titre: s.nom, image: "", miniature: "" };
}
const sagasDuType = type => donnees.sagas.filter(s => s.type === type).sort((a, b) => collFr.compare(a.nom, b.nom));
const cherche = (texte, q) => !q || simplifier(texte).includes(simplifier(q).trim());

// Numéro dans un titre : « Toy Story 2 », « Dune, tome 3 », « One Piece T5 » → { base, n }
// (sert à proposer un nom de saga)
function numeroDansTitre(titre) {
  let r = /^(.+?)[\s,:.\-–]*\b(?:tome|t\.?|vol\.?|volume|livre|partie|chapitre)\s*(\d{1,3})\b/i.exec(titre);
  if (r && r[1].trim().length > 1) return { base: r[1].trim(), n: +r[2] };
  r = /^(.+?)\s+(\d{1,2})(?:\s*[:\-–].*)?$/.exec(titre);
  if (r) return { base: r[1].trim(), n: +r[2] };
  return null;
}
function creerSaga(type, nom) {
  const s = { id: nouvelId(), type, nom: nom.slice(0, 120), image: "", miniature: "", couv: "", note: 0, wd: "", ordre: "chrono", manuel: [] };
  donnees.sagas.push(s);
  return s;
}
// Ranger des fiches dans une saga (ordre manuel : à la fin) / les en sortir
function rangerDans(s, fiches) {
  fiches.forEach(m => {
    const avant = sagaPar(m.saga);
    if (avant && avant !== s) avant.manuel = avant.manuel.filter(id => id !== m.id);
    m.saga = s.id; m.sagaManuel = true;
    if (s.ordre === "manuel" && !s.manuel.includes(m.id)) s.manuel.push(m.id);
  });
  ecrireMedias(fiches); sauverDonnees();
}
function sortirDe(fiches) {
  fiches.forEach(m => {
    const s = sagaPar(m.saga);
    if (s) { s.manuel = s.manuel.filter(id => id !== m.id); if (s.couv === m.id) s.couv = ""; }
    m.saga = ""; m.tome = null; m.sagaManuel = true;
  });
  ecrireMedias(fiches); sauverDonnees();
}

// --- 2e couche (#voile2) : bulle d'une saga, choix de saga, ajout de titres, couverture ---
let jetonSaga = null;
function ouvrirV2(html, forme) {
  const v2 = $("voile2");
  v2.className = "voile voile2 " + forme;
  v2.dataset.quoi = "saga";
  v2.innerHTML = html;
  v2.hidden = false;
  if (!jetonSaga) jetonSaga = GardeFiche.ouvrir(() => { fermerVoile2(); return true; });
  return v2.firstElementChild;
}
function fermerVoile2() { const v2 = $("voile2"); v2.hidden = true; v2.innerHTML = ""; v2.dataset.quoi = ""; GardeFiche.fermer(jetonSaga); jetonSaga = null; }
const fermerV2 = `<button class="btn-icone" data-action="saga-aff-fermer" aria-label="Fermer">${ic("x")}</button>`;
const pastilleSt = t => `<span class="pastille-st-mini" style="--c:var(--st-${t.statut})">${nomStatut(t.statut, t.type)}</span>`;

// Bulle d'une saga (toucher une pile). Téléphone : elle part de l'affiche (une pointe la montre),
// titres en petites affiches sur 4 colonnes. PC : petite fenêtre centrée, titres en liste compacte.
function bulleSagaHTML(s, pc) {
  const tomes = tomesDe(s), mot = MOT_UN[s.type];
  const vus = tomes.filter(t => t.statut === "fini").length;
  const resume = [nbTitres(s.type, tomes.length), vus ? `${vus} ${MOTS[s.type].vus.toLowerCase()}` : "", s.ordre === "manuel" ? "ordre manuel" : "par date de sortie"].filter(Boolean).join(" · ");
  const tete = `<div class="bs-tete">${pc ? vignette(couvertureSaga(s, tomes)) : ""}
    <div class="bs-tt"><h3>${echapper(s.nom)}</h3><div class="bs-me">${resume}</div>${s.note ? `<div class="bs-note">${etoiles(s.note)}</div>` : ""}</div>
    <button class="btn-mini" data-saga-modifier="${s.id}">${ic("crayon", "s")}${pc ? "Modifier la saga" : "Modifier"}</button>${fermerV2}</div>`;
  const corps = pc
    ? `<div class="bs-liste">${tomes.map((t, k) => `<button class="bs-l" data-fiche="${t.id}"><span class="bs-n">${k + 1}</span>${vignette(t)}
        <span class="bs-ti">${echapper(t.titre)}</span><span class="bs-an">${t.annee || ""}</span>${pastilleSt(t)}<span class="bs-et">${etoiles(t.note)}</span></button>`).join("")}</div>`
    : `<div class="bs-grille">${tomes.map((t, k) => `<button class="bs-c" data-fiche="${t.id}"><span class="bs-v">${vignette(t)}<span class="bs-num">${mot} n° ${k + 1}</span></span>
        <span class="bs-et">${etoiles(t.note)}</span><span class="bs-bas">${pastilleSt(t)}<span class="bs-an">${t.annee || ""}</span></span></button>`).join("")}</div>`;
  return `<div class="bulle-saga ${pc ? "pc" : ""}" role="dialog" aria-label="${echapper(s.nom)}">${pc ? "" : `<span class="bs-queue"></span>`}${tete}${corps}</div>`;
}
function ouvrirBulleSaga(s, ancre) {
  const pc = estPC();
  const b = ouvrirV2(bulleSagaHTML(s, pc), pc ? "centre" : "bulle");
  if (pc) { animer(b, [{ opacity: 0, transform: "scale(.96)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: DOUX }); return; }
  // Sous l'affiche touchée (au-dessus s'il y a plus de place), sans dépasser de l'écran
  const r = (ancre.querySelector(".vg") || ancre).getBoundingClientRect();
  const h = b.offsetHeight, dessous = innerHeight - r.bottom - 22, dessus = r.top - 22;
  const enBas = h <= dessous || dessous >= dessus;
  const place = enBas ? dessous : dessus;
  if (h > place) b.style.maxHeight = Math.max(160, place) + "px";
  if (enBas) b.style.top = Math.min(r.bottom + 12, innerHeight - 170) + "px"; else b.style.bottom = Math.min(innerHeight - r.top + 12, innerHeight - 170) + "px";
  const bl = b.getBoundingClientRect().left, cx = r.left + r.width / 2 - bl;
  const q = b.querySelector(".bs-queue");
  q.classList.add(enBas ? "haut" : "bas");
  q.style.left = Math.max(14, Math.min(b.offsetWidth - 30, cx - 8)) + "px";
  b.style.transformOrigin = `${cx}px ${enBas ? "0" : "100%"}`;
  animer(b, [{ opacity: 0, transform: "scale(.4)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: "cubic-bezier(.3, 1.35, .5, 1)" });
}

// --- ⋯ › « Saga… » d'une fiche : toutes les sagas du type, avec une recherche (v0.19 : plus de limite à 30) ---
function listeRangerHTML(m, q) {
  const l = sagasDuType(m.type).filter(s => s.id !== m.saga && cherche(s.nom, q));
  return l.map(s => `<button class="reg" data-saga-ranger="${s.id}" data-pour="${m.id}"><span>${echapper(s.nom)}</span><span class="val">${nbTitres(s.type, tomesDe(s).length)}</span></button>`).join("")
    || `<div class="reg petit-gris">${q ? "Aucune saga trouvée" : "Aucune autre saga"}</div>`;
}
function ouvrirRangerSaga(m) {
  const actuelle = sagaPar(m.saga), n = sagasDuType(m.type).length;
  ouvrirV2(`<div class="fenetre regl ranger-saga" role="dialog" aria-label="Saga">
    <div class="fhd"><h2>${actuelle ? "Changer de saga" : "Ranger dans une saga"}</h2>${fermerV2}</div>
    ${actuelle ? `<div class="groupe"><div class="reg"><span>${echapper(actuelle.nom)}<small class="petit-gris">${MOT_UN[m.type]} n° ${numeroDans(actuelle, m)}</small></span>
      <button class="btn-mini rouge-t" data-saga-sortir="${m.id}">${ic("x", "s")}Sortir de la saga</button></div></div>` : ""}
    <label class="cherche-saga">${ic("cherche", "s")}<input id="rs-cherche" data-pour="${m.id}" type="search" placeholder="Chercher parmi ${n} saga${n > 1 ? "s" : ""}" autocomplete="off" aria-label="Chercher une saga"></label>
    <div class="groupe"><button class="reg acc-t" data-saga-nouvelle-pour="${m.id}"><span>${ic("plus", "s")} Nouvelle saga…</span></button><div id="rs-liste">${listeRangerHTML(m, "")}</div></div></div>`,
    estPC() ? "centre" : "bas");
}

// --- Réglages › Sagas : la liste ---
function listeSagasHTML(type, q) {
  return sagasDuType(type).filter(s => cherche(s.nom, q)).map(s => {
    const tomes = tomesDe(s);
    return `<button class="reg saga-reg" data-aller="saga=${s.id}">${vignette(couvertureSaga(s, tomes))}
      <span class="sr-t">${echapper(s.nom)}<small class="petit-gris">${nbTitres(s.type, tomes.length)}${s.ordre === "manuel" ? " · ordre manuel" : ""}</small></span>
      <span class="val">${etoiles(s.note)}${ic("droite")}</span></button>`;
  }).join("") || `<div class="reg petit-gris">${q ? "Aucune saga trouvée" : "Aucune saga pour l'instant"}</div>`;
}
function ouvrirSagas() {
  if (!TYPES_SAGA.includes(ui.sagasType)) ui.sagasType = TYPES_SAGA.includes(ui.type) ? ui.type : "film";
  const type = ui.sagasType;
  ouvrirVoile("sagas", estPC() ? "centre" : "plein", `<div class="fenetre regl sagas-regl" role="dialog" aria-label="Sagas">
    <div class="fhd"><button class="btn-icone" data-action="fermer" aria-label="Retour">${ic("retour")}</button><h2>Sagas</h2></div>
    <div class="seg sagas-types">${TYPES_SAGA.map(t => `<button data-sagas-type="${t}" aria-pressed="${t === type}">${typeDe(t).court || typeDe(t).nom}</button>`).join("")}</div>
    <label class="cherche-saga">${ic("cherche", "s")}<input id="sagas-cherche" type="search" placeholder="Chercher une saga" autocomplete="off" aria-label="Chercher une saga"></label>
    <div class="groupe"><button class="reg acc-t" data-action="saga-nouvelle"><span>${ic("plus", "s")} Nouvelle saga…</span></button><div id="sagas-liste">${listeSagasHTML(type, "")}</div></div></div>`);
}

// --- Réglages › Sagas › une saga ---
function ouvrirSaga(s) {
  const tomes = tomesDe(s), mot = MOT_UN[s.type], manuel = s.ordre === "manuel";
  ouvrirVoile("saga", estPC() ? "centre" : "plein", `<div class="fenetre regl saga-regl" role="dialog" aria-label="${echapper(s.nom)}">
    <div class="fhd"><button class="btn-icone" data-action="fermer" aria-label="Retour">${ic("retour")}</button><h2>${echapper(s.nom)}</h2></div>
    <div class="sg-tete"><button class="sg-couv" data-saga-couv="${s.id}" aria-label="Changer la couverture">${vignette(couvertureSaga(s, tomes), "", true)}<span class="fi-crayon">${ic("crayon")}</span></button>
      <div class="sg-infos"><button class="sg-nom" data-saga-renommer="${s.id}">${echapper(s.nom)}${ic("crayon", "s")}</button>
        <span class="petit-gris">${typeDe(s.type).court || typeDe(s.type).nom} · ${nbTitres(s.type, tomes.length)}</span>
        <span class="note">${[1, 2, 3, 4, 5].map(i => `<button class="et ${i <= s.note ? "on" : ""}" data-saga-note="${s.id}:${i}" aria-label="Saga : ${i} étoile${i > 1 ? "s" : ""}">★</button>`).join("")}</span>
        <button class="btn-mini" data-saga-couv="${s.id}">${ic("photo", "s")}Changer la couverture</button></div></div>
    <div class="sect">Ordre</div>
    <div class="seg sg-ordre">${[["chrono", "Chronologique"], ["manuel", "Manuel"]].map(([v, n]) => `<button data-saga-ordre="${s.id}:${v}" aria-pressed="${s.ordre === v}">${n}</button>`).join("")}</div>
    <p class="petit-gris sg-aide">${manuel ? "Glisse les titres par la poignée. Revenir en Chronologique garde ton ordre de côté." : "Par date de sortie. Passe en Manuel pour les ranger toi-même."}</p>
    <div class="groupe sg-titres" data-saga="${s.id}">${tomes.map((t, k) => `<div class="reg sg-t" data-id="${t.id}">
      ${manuel ? `<span class="sg-poignee" aria-label="Déplacer">${ic("poignee")}</span>` : ""}<span class="sg-n">${mot} n° ${k + 1}</span>${vignette(t)}
      <span class="sg-ti">${echapper(t.titre)}</span><span class="sg-an">${t.annee || ""}</span>
      <button class="btn-icone" data-saga-retirer="${t.id}" aria-label="Retirer de la saga">${ic("x", "s")}</button></div>`).join("")
      || `<div class="reg petit-gris">Aucun titre pour l'instant</div>`}</div>
    <button class="btn sg-bouton" data-saga-ajouter="${s.id}">${ic("plus", "s")}Ajouter des ${MOT_TOMES[s.type]}</button>
    <button class="btn sg-bouton rouge-t" data-saga-supprimer="${s.id}">${ic("poubelle", "s")}Supprimer la saga</button>
    <p class="petit-gris sg-aide">Supprimer la saga ne supprime aucun titre : ils redeviennent des fiches séparées.</p></div>`);
}
// Redessine la page de la saga (en gardant le défilement) et la collection
function majSaga(s) {
  if (adresse.fenetre === "saga" && adresse.id === s.id) {
    const y = $("voile").querySelector(".fenetre")?.scrollTop || 0;
    ouvrirSaga(s);
    const f = $("voile").querySelector(".fenetre"); if (f) f.scrollTop = y;
  }
  rendreContenu();
}
// Ordre manuel : glisser un titre par sa poignée (doigt ou souris)
document.addEventListener("pointerdown", e => {
  const p = e.target.closest(".sg-t .sg-poignee");
  if (!p || e.button > 0) return;
  const ligne = p.closest(".sg-t"), boite = ligne.parentElement, s = sagaPar(boite.dataset.saga), f = boite.closest(".fenetre");
  if (!s) return;
  e.preventDefault();
  ligne.classList.add("glisse");
  const bouge = ev => {
    const autres = [...boite.querySelectorAll(".sg-t")].filter(x => x !== ligne);
    const apres = autres.find(x => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
    if (apres) { if (ligne.nextElementSibling !== apres) boite.insertBefore(ligne, apres); }
    else if (boite.lastElementChild !== ligne) boite.appendChild(ligne);
    const r = f.getBoundingClientRect();   // près du bord : la fenêtre défile
    if (ev.clientY < r.top + 70) f.scrollTop -= 10; else if (ev.clientY > r.bottom - 50) f.scrollTop += 10;
  };
  const fin = () => {
    removeEventListener("pointermove", bouge); removeEventListener("pointerup", fin); removeEventListener("pointercancel", fin);
    ligne.classList.remove("glisse");
    s.manuel = [...boite.querySelectorAll(".sg-t")].map(x => x.dataset.id);
    sauverDonnees(); majSaga(s); vibrer();
  };
  addEventListener("pointermove", bouge); addEventListener("pointerup", fin); addEventListener("pointercancel", fin);
});

// --- Ajouter des titres de ma collection (cases à cocher) ---
let ajoutSaga = null;   // { id, coches: Set }
function listeAjoutHTML(s, q) {
  const l = [...medias.values()].filter(m => m.type === s.type && !m.aVerifier && m.saga !== s.id && cherche(m.titre, q)).sort(chrono);
  const plus = l.length > 150;
  return l.slice(0, 150).map(m => { const on = ajoutSaga.coches.has(m.id), autre = sagaPar(m.saga);
    return `<button class="reg as-l ${on ? "on" : ""}" data-as="${m.id}"><span class="as-case">${ic("ok", "s")}</span>${vignette(m)}
      <span class="sr-t">${echapper(m.titre)}<small class="petit-gris">${[m.annee, autre ? `déjà dans « ${echapper(autre.nom)} »` : ""].filter(Boolean).join(" · ")}</small></span></button>`; }).join("")
    + (plus ? `<div class="reg petit-gris">${l.length - 150} autres : précise la recherche</div>` : "")
    || `<div class="reg petit-gris">${q ? "Rien trouvé dans ta collection" : "Rien à ajouter"}</div>`;
}
function libelleAjout(s) { const n = ajoutSaga.coches.size; return n ? `Ajouter ${nbTitres(s.type, n)}` : `Coche des ${MOT_TOMES[s.type]}`; }
function ouvrirAjoutSaga(s) {
  ajoutSaga = { id: s.id, coches: new Set() };
  const q = numeroDansTitre(s.nom)?.base || s.nom;
  ouvrirV2(`<div class="fenetre regl ajout-saga" role="dialog" aria-label="Ajouter des ${MOT_TOMES[s.type]}">
    <div class="fhd"><h2>Ajouter des ${MOT_TOMES[s.type]}</h2>${fermerV2}</div>
    <label class="cherche-saga">${ic("cherche", "s")}<input id="as-cherche" type="search" value="${echapper(q)}" placeholder="Chercher dans ma collection" autocomplete="off" aria-label="Chercher dans ma collection"></label>
    <div class="groupe" id="as-liste">${listeAjoutHTML(s, q)}</div>
    <button class="btn pri as-ok" data-action="saga-ajout-ok" disabled>${libelleAjout(s)}</button></div>`, estPC() ? "centre" : "bas");
}

// --- Couverture : affiche d'un des titres, Google Images + Coller, ou fichier ---
// (lien collé : seule l'adresse est gardée ; fichier : petite copie gardée dans la saga)
function ouvrirCouvSaga(s) {
  const tomes = tomesDe(s), mot = MOT_UN[s.type];
  const actuelle = s.image || s.miniature ? "" : (s.couv && tomes.some(t => t.id === s.couv) ? s.couv : tomes[0]?.id);
  const avecImage = tomes.filter(t => t.image || t.miniature);
  ouvrirV2(`<div class="fenetre regl couv-saga" role="dialog" aria-label="Couverture de la saga">
    <div class="fhd"><h2>Couverture · ${echapper(s.nom)}</h2>${fermerV2}</div>
    <div class="sect">L'affiche d'un des ${MOT_TOMES[s.type]}</div>
    <div class="cs-grille">${avecImage.map(t => `<button class="cs-c ${actuelle === t.id ? "on" : ""}" data-saga-couv-tome="${s.id}:${t.id}">${vignette(t)}<span>${mot} n° ${tomes.indexOf(t) + 1}</span></button>`).join("")
      || `<p class="petit-gris cs-vide">Aucun titre n'a d'affiche.</p>`}</div>
    <div class="sect">Ailleurs</div>
    <div class="trois"><button class="btn" data-saga-google="${s.id}">${ic("cherche", "s")}Google Images</button><button class="btn" data-saga-coller="${s.id}">${ic("lien", "s")}Coller</button><button class="btn" data-saga-fichier="${s.id}">${ic("photo", "s")}Fichier</button></div>
    <p class="petit-gris sg-aide">Google Images : appui long sur l'image › « Copier l'adresse de l'image », puis reviens et touche Coller.</p>
    ${s.image || s.miniature || s.couv ? `<button class="btn sg-bouton" data-saga-couv-tome="${s.id}:">Revenir à celle du n° 1</button>` : ""}
    <input type="file" id="saga-fichier" accept="image/*" hidden data-saga="${s.id}"></div>`, estPC() ? "centre" : "bas");
}
function poserCouv(s, { image = "", miniature = "", couv = "" }) {
  Object.assign(s, { image, miniature, couv });
  sauverDonnees(); fermerVoile2(); majSaga(s);
}

// Clics des sagas (bulle, Réglages › Sagas, choix de saga, ajout, couverture) : true = traité
function actionSaga(el, d) {
  if (d.action === "saga-aff-fermer") { fermerVoile2(); return true; }
  if (d.pile) { const s = sagaPar(d.pile); if (s) { ouvrirBulleSaga(s, el); vibrer(); } return true; }
  if (d.sagaModifier) { fermerVoile2(); aller("saga=" + d.sagaModifier); return true; }
  if (d.sagasType) { ui.sagasType = d.sagasType; ouvrirSagas(); return true; }
  if (d.action === "saga-nouvelle") {
    const type = ui.sagasType || "film";
    demander(`Nouvelle saga (${(typeDe(type).court || typeDe(type).nom).toLowerCase()})`, "", { aide: "Nom de la saga", ok: "Créer" }).then(nom => {
      if (!nom) return;
      const s = creerSaga(type, nom); sauverDonnees(); aller("saga=" + s.id);
    });
    return true;
  }
  // Fiche › ⋯ › Saga… : ranger, sortir, nouvelle
  if (d.sagaRanger) {
    const s = sagaPar(d.sagaRanger), m = medias.get(d.pour);
    if (s && m) { rangerDans(s, [m]); fermerVoile2(); rendreTout(); afficherToast(`Rangé dans « ${s.nom} »`); }
    return true;
  }
  if (d.sagaSortir) {
    const m = medias.get(d.sagaSortir), s = m && sagaPar(m.saga);
    if (s) { sortirDe([m]); fermerVoile2(); rendreTout(); afficherToast(`Sorti de « ${s.nom} »`, () => { rangerDans(s, [m]); rendreTout(); }); }
    return true;
  }
  if (d.sagaNouvellePour) {
    const m = medias.get(d.sagaNouvellePour);
    if (m) demander("Nom de la nouvelle saga", numeroDansTitre(m.titre)?.base || m.titre, { ok: "Créer" }).then(nom => {
      if (!nom) return;
      const s = creerSaga(m.type, nom); rangerDans(s, [m]); fermerVoile2(); rendreTout(); afficherToast(`Saga « ${s.nom} » créée`);
    });
    return true;
  }
  // Ajouter des titres : cocher, puis valider
  if (d.as && ajoutSaga) {
    const s = sagaPar(ajoutSaga.id); if (!s) return true;
    const on = !ajoutSaga.coches.has(d.as);
    on ? ajoutSaga.coches.add(d.as) : ajoutSaga.coches.delete(d.as);
    el.classList.toggle("on", on);
    const b = $("voile2").querySelector(".as-ok");
    if (b) { b.disabled = !ajoutSaga.coches.size; b.textContent = libelleAjout(s); }
    return true;
  }
  if (d.action === "saga-ajout-ok") {
    const s = sagaPar(ajoutSaga?.id), fiches = [...(ajoutSaga?.coches || [])].map(id => medias.get(id)).filter(Boolean);
    if (s && fiches.length) { rangerDans(s, fiches); fermerVoile2(); majSaga(s); afficherToast(`${nbTitres(s.type, fiches.length)} ajouté${fiches.length > 1 ? "s" : ""}`); }
    return true;
  }
  // Réglages d'une saga
  const s = sagaPar(d.sagaNote?.split(":")[0] || d.sagaRenommer || d.sagaOrdre?.split(":")[0] || d.sagaAjouter || d.sagaSupprimer
    || d.sagaCouv || d.sagaCouvTome?.split(":")[0] || d.sagaGoogle || d.sagaColler || d.sagaFichier || "");
  if (d.sagaRetirer) {
    const t = medias.get(d.sagaRetirer), x = t && sagaPar(t.saga);
    if (x) {
      const manuel = [...x.manuel], couv = x.couv;
      sortirDe([t]); majSaga(x);
      afficherToast(`« ${t.titre} » retiré de la saga`, () => { rangerDans(x, [t]); x.manuel = manuel; x.couv = couv; sauverDonnees(); majSaga(x); });
    }
    return true;
  }
  if (!s) return false;
  if (d.sagaNote) { const n = +d.sagaNote.split(":")[1]; s.note = n === s.note ? 0 : n; sauverDonnees(); majSaga(s); vibrer("etoile"); return true; }
  if (d.sagaRenommer) { demander("Nom de la saga", s.nom, { ok: "Renommer" }).then(nom => { if (nom) { s.nom = nom.slice(0, 120); sauverDonnees(); majSaga(s); } }); return true; }
  if (d.sagaOrdre) {
    const v = d.sagaOrdre.split(":")[1];
    if (s.ordre !== v) {
      if (v === "manuel" && !s.manuel.length) s.manuel = tomesDe(s).map(t => t.id);   // on part de l'ordre chronologique
      s.ordre = v; sauverDonnees(); majSaga(s); vibrer();
    }
    return true;
  }
  if (d.sagaAjouter) { ouvrirAjoutSaga(s); return true; }
  if (d.sagaSupprimer) {
    const tomes = tomesDe(s);
    confirmer(`Supprimer la saga « ${s.nom} » ?`, tomes.length ? `Les ${nbTitres(s.type, tomes.length)} restent dans ta collection, en fiches séparées.` : "", { ok: "Supprimer", danger: true }).then(oui => {
      if (!oui) return;
      const manuel = [...s.manuel], couv = s.couv;
      sortirDe(tomes);
      donnees.sagas = donnees.sagas.filter(x => x !== s); sauverDonnees();
      retour(); rendreContenu();
      afficherToast(`Saga « ${s.nom} » supprimée`, () => { donnees.sagas.push(s); rangerDans(s, tomes); s.manuel = manuel; s.couv = couv; sauverDonnees(); rendreTout(); });
    });
    return true;
  }
  if (d.sagaCouv) { ouvrirCouvSaga(s); return true; }
  if (d.sagaCouvTome) { poserCouv(s, { couv: d.sagaCouvTome.split(":")[1] || "" }); return true; }
  if (d.sagaGoogle) {
    const mot = { film: "affiche", court: "affiche", jeu: "jaquette", livre: "couverture" }[s.type];
    ouvrirDansNavigateur("https://www.google.com/search?tbm=isch&q=" + encodeURIComponent(`${s.nom} saga ${mot}`));
    return true;
  }
  if (d.sagaColler) {
    demander("Adresse de l'image", "", { coller: true, aide: "https://…", ok: "Choisir" }).then(u => {
      if (u == null || u === "") return;
      const url = lienValide(u);
      if (url) poserCouv(s, { image: url }); else afficherToast("Ce n'est pas une adresse d'image (https://…)");
    });
    return true;
  }
  if (d.sagaFichier) { $("saga-fichier")?.click(); return true; }
  return false;
}

// ---------- Mode « Trier » (Réglages › Trier mes fiches) ----------
// Les fiches incomplètes défilent une par une (comme des cartes) : je remplis ce que j'ai choisi
// (note, date pour la frise, affiche, tags). La carte ne passe qu'avec le bouton « Suivant »
// (« Précédent » pour revenir) : rien ne bouge tout seul.
const CHAMPS_TRI = {
  note:    { nom: "Note",         applique: m => ["fini", "abandon"].includes(m.statut), manque: m => !m.note && !m.notePlusTard },
  date:    { nom: "Date (frise)", applique: m => ["fini", "abandon"].includes(m.statut), manque: m => !m.passages.length && !(suiviSaisons(m) && m.saisons.liste.some(s => s.passages.length)) },
  affiche: { nom: "Affiche",      applique: () => true, manque: m => !m.image && !m.miniature },
  tags:    { nom: "Tags",         applique: () => true, manque: m => !m.tags.length }
};
let tri = null;   // { etape: "choix" | "cartes" | "fin", types, champs, ids, i, affiches, per (date en saisie), faites }
const aCompleter = (m, champs) => [...champs].filter(c => CHAMPS_TRI[c].applique(m) && CHAMPS_TRI[c].manque(m));
const ficheTri = () => tri && tri.mode !== "decouvrir" && tri.etape === "cartes" ? medias.get(tri.ids[tri.i]) : null;
function candidatsTri() {
  return [...medias.values()].filter(m => tri.types.has(m.type) && !m.aVerifier && aCompleter(m, tri.champs).length)
    .sort((a, b) => TYPES.findIndex(t => t.id === a.type) - TYPES.findIndex(t => t.id === b.type) || a.titre.localeCompare(b.titre, "fr"));
}
function ouvrirTri() {
  tri = tri || { types: new Set([ui.type]), champs: new Set(["note", "date", "affiche"]), affiches: new Map() };
  // Retour depuis une fiche ouverte pendant le tri : on reprend à la même carte
  if (tri.reprendre) tri.reprendre = false;
  else Object.assign(tri, { etape: "choix", ids: [], i: 0, faites: 0, per: etatPeriode() });
  ouvrirVoile("trier", estPC() ? "centre" : "plein", `<div class="fenetre tri" role="dialog" aria-label="Trier mes fiches">
    <div class="fhd"><h2>Trier mes fiches</h2><button class="btn-icone" data-action="fermer" aria-label="Fermer">${ic("x")}</button></div>
    <div id="tri-corps"></div></div>`);
  majTri();
}
function majTri() {
  if (!tri || !$("tri-corps")) return;
  if (tri.mode === "decouvrir") { majDecouvrir(); return; }
  if (tri.mode === "verifier") { majVerifier(); return; }
  if (tri.mode === "enfance") { majEnfance(); return; }
  if (tri.etape === "choix") {
    const n = candidatsTri().length;
    $("tri-corps").innerHTML = `${ongletsTri()}<div class="sect">Quoi</div>
      <div class="puces tri-puces">${TYPES.map(t => `<button class="puce" data-tri-type="${t.id}" aria-pressed="${tri.types.has(t.id)}">${ic(t.id, "s")}${t.nom}</button>`).join("")}</div>
      <div class="sect">À compléter</div>
      <div class="puces tri-puces">${Object.entries(CHAMPS_TRI).map(([k, c]) => `<button class="puce" data-tri-champ="${k}" aria-pressed="${tri.champs.has(k)}">${c.nom}</button>`).join("")}</div>
      <p class="tri-compte">${n ? `${n} fiche${n > 1 ? "s" : ""} à compléter` : "Rien à compléter avec ces choix"}</p>
      <button class="btn pri tri-go" data-action="tri-go" ${n ? "" : "disabled"}>Commencer</button>
      <p class="tri-aide">Note et date : seulement pour ce qui est vu ou découvert (pas pour la watchlist ni les fiches en cours).</p>`;
    return;
  }
  if (tri.etape === "fin") {
    const sautees = Object.values(tri.etats || {}).filter(x => x === "saute").length;
    $("tri-corps").innerHTML = `<div class="tri-fin"><span class="tri-fin-rond">${ic("ok")}</span><b>C'est trié</b>
      <p>${tri.faites} fiche${tri.faites > 1 ? "s" : ""} complétée${tri.faites > 1 ? "s" : ""}${sautees ? `, ${sautees} passée${sautees > 1 ? "s" : ""}` : ""}.</p>
      <div class="deux"><button class="btn" data-action="tri-encore">Recommencer</button><button class="btn pri" data-action="fermer">Fermer</button></div></div>`;
    return;
  }
  const m = ficheTri();
  if (!m) { tri.etape = "fin"; majTri(); return; }
  // Blocs remplis = verts (coche) ; seul ce qui vient d'être rempli est animé (rien à la 1re apparition de la carte)
  const champs = [...tri.champs].filter(c => CHAMPS_TRI[c].applique(m));
  const okMaintenant = new Set(champs.filter(c => !CHAMPS_TRI[c].manque(m)));
  const complete = !aCompleter(m, tri.champs).length;
  const avant = tri.vu?.id === m.id ? tri.vu : null;
  const neufs = new Set(avant ? [...okMaintenant].filter(c => !avant.ok.has(c)) : []);
  const vientDeFinir = !!avant && complete && !avant.complete;
  tri.vu = { id: m.id, ok: okMaintenant, complete };
  const blocs = champs.map(c => blocTri(c, m, okMaintenant.has(c), neufs.has(c))).join("");
  tri.pop = "";   // (la pastille de date qui vient d'être ajoutée n'est animée qu'une fois)
  const n = tri.ids.length, etats = tri.etats || {};
  // Progression : une case par fiche (verte = complétée, grise = passée) ; au-delà de 40 fiches, une barre
  const prog = n <= 40 ? `<span class="tri-segs">${tri.ids.map((id, k) => `<i class="${k === tri.i ? "ici" : etats[id] || ""}"></i>`).join("")}</span>`
    : `<i><b style="width:${Math.round(tri.i / n * 100)}%"></b></i>`;
  $("tri-corps").innerHTML = `<div class="tri-prog"><span>${tri.i + 1} / ${n}</span>${prog}</div>
    <div class="tri-carte ${complete ? "complete" : ""}" id="tri-carte">
      ${complete ? `<span class="tri-tampon ${vientDeFinir ? "neuf" : ""}">Complète</span>` : ""}
      <button class="tri-tete" data-action="tri-fiche" aria-label="Ouvrir la fiche">${vignette(m, "tri-aff", true)}<span class="fi-tt"><h3>${echapper(m.titre)}</h3>
        <span class="fi-me">${[typeDe(m.type).un, m.annee, m.createur].filter(Boolean).map(echapper).join(" · ")}<br>
          <i class="dot" style="background:var(--st-${m.statut})"></i> ${nomStatut(m.statut, m.type)}</span></span><span class="tri-ouvrir">${ic("droite", "s")}</span></button>
      ${blocs}</div>
    <div class="deux tri-bas"><button class="btn" data-action="tri-precedent" ${tri.i ? "" : "disabled"}>${ic("retour", "s")}Précédent</button>
      ${complete ? `<button class="btn valide ${vientDeFinir ? "onde" : ""}" data-action="tri-suivant">${ic("ok", "s")}Suivant</button>` : `<button class="btn" data-action="tri-suivant">Passer${ic("droite", "s")}</button>`}</div>`;
  if (vientDeFinir) vibrer("vu");
  if (tri.champs.has("affiche") && !tri.affiches.has(m.id)) {
    tri.affiches.set(m.id, null);
    chercherAffiches(m.type, m.titre).then(urls => { tri.affiches.set(m.id, urls); if (ficheTri()?.id === m.id) majAffichesTri(m); })
      .catch(() => { tri.affiches.set(m.id, []); if (ficheTri()?.id === m.id) majAffichesTri(m); });
  }
}
// ok = bloc rempli (vert, avec une coche) ; neuf = il vient de l'être (la coche se dessine)
function blocTri(c, m, ok = false, neuf = false) {
  const etat = `${ok ? "ok" : ""} ${neuf ? "neuf" : ""}`;
  const coche = ok ? `<span class="tri-coche">${ic("ok", "s")}</span>` : "";
  if (c === "note") return `<div class="tri-bloc col ${etat}"><span class="k">Note${coche}</span><span class="v note">${[1, 2, 3, 4, 5].map(i => `<button class="et ${i <= m.note ? "on" : ""}" data-tri-note="${i}" aria-label="${i} étoile${i > 1 ? "s" : ""}">★</button>`).join("")}
    <button class="et-q ${m.notePlusTard ? "on" : ""}" data-action="tri-noteq" aria-pressed="${m.notePlusTard}" title="Je noterai plus tard" aria-label="Je noterai plus tard">?</button>
    <button class="coeur-btn ${m.coeur ? "on" : ""}" data-action="tri-coeur" aria-label="Coup de cœur">${ic("coeur")}</button>
    <button class="pastille-rev tri-rev ${m.revoir ? "on" : ""}" data-action="tri-revoir" aria-pressed="${m.revoir}">${ic("rejouer", "s")}${MOTS[m.type].revoir}</button></span></div>
    <div class="tri-bloc col"><span class="k">Avis<span class="tri-ok" id="tri-avis-ok" hidden>${ic("ok", "s")}Enregistré</span></span>
      <textarea class="avis tri-avis" data-tri-avis rows="2" placeholder="Mon avis…" aria-label="Mon avis">${echapper(m.avis)}</textarea></div>`;
  if (c === "date") {
    // Une date ajoutée referme la grille : la pastille apparaît, avec « Modifier » (la dernière date) et « + » (une autre date)
    const ouvert = !m.passages.length || tri.perOuvert;
    const e = tri.per || (tri.per = etatPeriode());
    const pastilles = m.passages.map(x => pastilleDate(x).replace('class="chip date', `class="chip date ${x === tri.pop ? "pop" : ""}`)).join("");
    const actions = !m.passages.length ? "" : ouvert
      ? `<button class="tri-lien" data-action="tri-date-fermer">Annuler</button>`
      : `<button class="tri-lien" data-action="tri-date-modif">Modifier</button><button class="tri-plus" data-action="tri-date-plus" aria-label="Ajouter une autre date">${ic("plus", "s")}</button>`;
    return `<div class="tri-bloc col ${etat}"><span class="k">${MOTS[m.type].passage}${coche}</span>
      ${m.passages.length ? `<span class="v passages tri-dates">${pastilles}${actions}</span>` : ""}
      ${ouvert ? periodeHTML(e, "tri", e.remplace != null ? "OK" : "Ajouter") : ""}</div>`;
  }
  if (c === "affiche") return `<div class="tri-bloc col ${etat}"><span class="k">Affiche${coche}</span><div class="tri-affs" id="tri-affs">${affichesTriHTML(m)}</div>
    <div class="trois"><button class="btn" data-action="tri-google">${ic("cherche", "s")}Google Images</button><button class="btn" data-action="tri-coller">${ic("lien", "s")}Coller</button><button class="btn" data-action="tri-fichier">${ic("photo", "s")}Fichier</button></div>
    <div class="aff-lien" id="tri-lien" hidden><input id="tri-url" type="text" inputmode="url" placeholder="https://… (adresse de l'image)" autocomplete="off" spellcheck="false"><button class="btn pri" data-action="tri-url-ok">OK</button></div>
    <input type="file" id="tri-fichier" accept="image/*" hidden></div>`;
  return `<div class="tri-bloc ${etat}"><span class="k">Tags${coche}</span><span class="v tags">${m.tags.map(t => `<button class="chip tag" data-tri-suppr-tag="${echapper(t)}">${echapper(t)}<span class="x">×</span></button>`).join("")}
    <input data-tri-tag list="liste-tags-tri" placeholder="+ tag" aria-label="Ajouter un tag"><datalist id="liste-tags-tri">${[...new Set([...medias.values()].flatMap(x => x.tags))].map(t => `<option value="${echapper(t)}">`).join("")}</datalist></span></div>`;
}
function affichesTriHTML(m) {
  const urls = tri.affiches.get(m.id);
  if (urls === undefined || urls === null) return `<span class="aj-info">Recherche d'affiches…</span>`;
  if (!urls.length) return `<span class="aj-info">Aucune affiche trouvée : essaie Google Images.</span>`;
  return urls.map((u, i) => `<button class="tri-a ${u === m.image ? "on" : ""}" data-tri-aff="${i}"><img referrerpolicy="no-referrer" src="${echapper(u)}" alt="" onload="verifierHauteur(this)" onerror="this.closest('button').remove()"></button>`).join("");
}
function majAffichesTri(m) { if ($("tri-affs")) $("tri-affs").innerHTML = affichesTriHTML(m); }
// Avis enregistré : petite coche « Enregistré » qui apparaît puis s'efface
function avisEnregistre() {
  const ok = $("tri-avis-ok");
  if (!ok) return;
  ok.hidden = false;
  vibrer("enregistre");
  animer(ok, [{ opacity: 0, transform: "translateX(-6px) scale(.8)" }, { opacity: 1, transform: "none", offset: .25 }, { opacity: 1, offset: .8 }, { opacity: 0 }], { duration: 1800, easing: DOUX });
  animer(ok.querySelector(".ic"), [{ strokeDashoffset: 24 }, { strokeDashoffset: 0 }], { duration: 380, delay: 80, easing: DOUX, fill: "backwards" });
  clearTimeout(avisEnregistre.t);
  avisEnregistre.t = setTimeout(() => { if ($("tri-avis-ok")) $("tri-avis-ok").hidden = true; }, 1850);
}
// Après une modif dans le mode Trier : on enregistre et on redessine (la carte reste : on passe avec « Suivant »)
function majFicheTri(m, modif) {
  modif(m);
  ecrireMedia(m);
  majTri();
  rendreContenu();
}
function avancerTri(sens, complete = false) {
  if (complete) tri.faites++;
  // (progression : la fiche quittée en avançant est verte si complétée, grise si passée)
  if (sens > 0) { tri.etats = tri.etats || {}; tri.etats[tri.ids[tri.i]] = complete ? "ok" : "saute"; }
  const carte = $("tri-carte");
  const suite = () => {
    tri.i = Math.max(0, tri.i + sens);
    Object.assign(tri, { per: etatPeriode(), perOuvert: false, pop: "", vuDate: "" });
    if (tri.i >= tri.ids.length) tri.etape = "fin";
    majTri();
    animer($("tri-carte"), [{ opacity: 0, transform: `translateX(${sens * 40}px)` }, { opacity: 1, transform: "none" }], { duration: 260, easing: DOUX });
  };
  const a = animer(carte, [{ transform: carte?.style.transform || "none", opacity: 1 }, { transform: `translateX(${-sens * 120}%) rotate(${-sens * 8}deg)`, opacity: 0 }], { duration: 260, easing: "ease-in", fill: "forwards" });
  // (un minuteur plutôt que « fin d'animation » : la carte passe même si l'animation est interrompue)
  if (a) setTimeout(suite, 270); else suite();
  vibrer();
}

// ---------- Mode « Découvrir » (Trier mes fiches › Découvrir, bêta) ----------
// Des films connus (listes de decouvrir.js), un par un, seulement ceux qui ne sont pas déjà dans ma liste
// ni rejetés. Glisser à droite = Vu, à gauche = Pas intéressé ; boutons À voir / Réserve ; « Voir aussi ».
// Les « pas intéressé » vont dans donnees.rejetes : cachés partout dans l'appli, gardés pour l'Excel.
let dec = null;   // { file: [{ titre, annee, cat }], i, infos: Map(clé -> résultat en ligne | null), vaOuvert, va, vaOnglet, faits }
// (4e onglet provisoire « Enfance ? » : seulement tant qu'il reste des fiches datées Enfance à trier)
const ongletsTri = () => `<div class="seg tri-modes">${[["completer", "Compléter"], ["decouvrir", "Découvrir"], ["verifier", "Vérifier"],
  ...(tri.mode === "enfance" || enfanceATrier().length ? [["enfance", "Enfance ?"]] : [])].map(([k, n]) =>
  `<button data-tri-mode="${k}" aria-pressed="${(tri.mode || "completer") === k}">${n}</button>`).join("")}</div>`;
const cleFilm = f => `${f.titre}|${f.annee}`;
const catsDec = () => new Set(Array.isArray(reglages.decCats) && reglages.decCats.length ? reglages.decCats : ["disney"]);
// Films à proposer pour ces catégories (sans ceux déjà dans ma liste ou rejetés, sans doublons entre catégories)
function filmsDec(cats) {
  const pris = new Set();
  return CATEGORIES.filter(c => cats.has(c.id)).flatMap(c => c.films.map(f => ({ ...f, cat: c.id })))
    .filter(f => {
      const k = titreNu(f.titre) + f.annee;
      if (pris.has(k) || dansListe("film", f.titre, f.annee) || estRejete("film", f.titre, f.annee)) return false;
      pris.add(k); return true;
    });
}
// Les cartes passent dans l'ordre alphabétique (sans tenir compte des accents ni des majuscules)
const alphabetique = t => t.sort((a, b) => a.titre.localeCompare(b.titre, "fr", { sensitivity: "base", numeric: true }) || a.annee - b.annee);
const filmDec = () => dec && tri?.mode === "decouvrir" && tri.etape === "cartes" ? dec.file[dec.i] || null : null;
// Affiche, réalisateur, genres : cherchés en ligne (Wikipédia), gardés en mémoire ; null = recherche en cours
function infosDec(f) {
  const k = cleFilm(f);
  if (dec.infos.has(k)) return dec.infos.get(k);
  dec.infos.set(k, null);
  chercherEnLigne("film", `${f.titre} ${f.annee}`)
    .then(res => res.find(r => memeOeuvre(r.titre, r.annee, f.titre, f.annee)) || res.find(r => r.annee === f.annee) || {})
    .catch(() => ({}))
    .then(r => {
      dec.infos.set(k, r);
      prechargerImage(r.image);
      if (filmDec() && cleFilm(filmDec()) === k) majCarteDec();
    });
  return null;
}
// Le navigateur télécharge l'image à l'avance : elle s'affiche tout de suite quand la carte arrive
function prechargerImage(url) { if (url) { const im = new Image(); im.decoding = "async"; im.src = url; } }
// Sur l'affiche : × = enlever cette affiche (pas la bonne), crayon = en choisir une autre (sous la carte)
function carteDecHTML(f) {
  const r = dec.infos.get(cleFilm(f));
  const cat = CATEGORIES.find(c => c.id === f.cat);
  return `<div class="dec-carte" id="dec-carte">
    <span class="dec-etiq vu">Vu</span><span class="dec-etiq non">Non</span>
    <div class="dec-aff-bloc">${vignette({ titre: f.titre, image: r?.image || "", miniature: "" }, "dec-aff", true).replace(" loading=\"lazy\"", "")}
      ${r?.image ? `<button class="dec-mini suppr" data-action="dec-aff-suppr" aria-label="Enlever cette affiche">${ic("x", "s")}</button>` : ""}
      <button class="dec-mini modif ${dec.affOuvert ? "on" : ""}" data-action="dec-aff-modif" aria-label="Choisir une autre affiche">${ic("crayon", "s")}</button></div>
    <h3>${echapper(f.titre)}</h3>
    <div class="dec-me">${[f.annee, r?.createur, cat?.nom].filter(Boolean).map(echapper).join(" · ")}</div></div>
    ${dec.affOuvert ? affDecHTML(f) : ""}`;
}
function majCarteDec() {
  const f = filmDec();
  if (f && $("dec-zone")) $("dec-zone").innerHTML = carteDecHTML(f);
}
// Choisir une autre affiche : bande d'affiches trouvées en ligne + Google Images / Coller / lien
function affDecHTML(f) {
  const urls = dec.affiches.get(cleFilm(f)), actuelle = dec.infos.get(cleFilm(f))?.image;
  const bande = urls == null ? `<span class="aj-info">Recherche d'affiches…</span>`
    : !urls.length ? `<span class="aj-info">Aucune affiche trouvée : essaie Google Images.</span>`
    : urls.map((u, i) => `<button class="tri-a ${u === actuelle ? "on" : ""}" data-dec-aff="${i}"><img referrerpolicy="no-referrer" src="${echapper(u)}" alt="" onload="verifierHauteur(this)" onerror="this.closest('button').remove()"></button>`).join("");
  return `<div class="dec-affs"><div class="tri-affs">${bande}</div>
    <div class="trois"><button class="btn" data-action="dec-aff-google">${ic("cherche", "s")}Google Images</button><button class="btn" data-action="dec-aff-coller">${ic("lien", "s")}Coller</button><button class="btn" data-action="dec-aff-fermer">${ic("ok", "s")}OK</button></div>
    <div class="aff-lien" id="dec-lien" hidden><input id="dec-url" type="text" inputmode="url" placeholder="https://… (adresse de l'image)" autocomplete="off" spellcheck="false"><button class="btn pri" data-action="dec-aff-url">OK</button></div></div>`;
}
function ouvrirAffDec() {
  const f = filmDec();
  if (!f) return;
  dec.affOuvert = !dec.affOuvert;
  const k = cleFilm(f);
  if (dec.affOuvert && !dec.affiches.has(k)) {
    dec.affiches.set(k, null);
    chercherAffiches("film", f.titre).catch(() => []).then(urls => {
      dec.affiches.set(k, urls);
      if (filmDec() && cleFilm(filmDec()) === k && dec.affOuvert) majCarteDec();
    });
  }
  majCarteDec();
}
// Change l'affiche du film affiché ("" = sans affiche) ; elle servira pour la fiche créée
function changerAffDec(url) {
  const f = filmDec();
  if (!f) return;
  const k = cleFilm(f);
  dec.infos.set(k, { ...(dec.infos.get(k) || {}), image: url, choisie: true });
  majCarteDec();
}
async function collerAffDec() {
  let texte = "";
  try { texte = await navigator.clipboard.readText(); } catch (e) { /* lecture refusée */ }
  const url = lienValide((texte.match(/https?:\/\/\S+/) || [""])[0]);
  if (url) { changerAffDec(url); return; }
  const l = $("dec-lien"); if (l) { l.hidden = false; l.querySelector("input")?.focus(); }
  afficherToast(texte ? "Ce qui est copié n'est pas une adresse d'image" : "Copie d'abord l'adresse de l'image (appui long › Copier l'adresse de l'image)");
}
function majDecouvrir() {
  const c = $("tri-corps");
  if (tri.etape === "choix") {
    const cats = catsDec(), n = filmsDec(cats).length;
    c.innerHTML = `${ongletsTri()}<div class="sect">Films à découvrir</div>
      <div class="dec-cats">${CATEGORIES.map(cat => {
        const k = filmsDec(new Set([cat.id])).length;
        return `<button class="dec-cat ${cats.has(cat.id) ? "on" : ""}" data-dec-cat="${cat.id}" aria-pressed="${cats.has(cat.id)}"><span class="ck">${ic("ok", "s")}</span><span class="dec-nom">${cat.nom}</span><span class="n">${k}</span></button>`;
      }).join("")}</div>
      <button class="btn pri tri-go" data-action="dec-go" ${n ? "" : "disabled"}>${n ? `Commencer · ${n} film${n > 1 ? "s" : ""}` : "Rien à découvrir ici"}</button>`;
    return;
  }
  // On saute les films ajoutés entre-temps (par « Voir aussi » par exemple)
  while (dec.i < dec.file.length && (dansListe("film", dec.file[dec.i].titre, dec.file[dec.i].annee) || estRejete("film", dec.file[dec.i].titre, dec.file[dec.i].annee))) dec.i++;
  const f = filmDec();
  if (!f) {
    c.innerHTML = `<div class="tri-fin"><b>C'est tout</b><p>${dec.faits} film${dec.faits > 1 ? "s" : ""} rangé${dec.faits > 1 ? "s" : ""}.</p>
      ${dec.hist.length ? `<p><button class="btn" data-action="dec-retour">${ic("rejouer", "s")}Revenir au dernier film</button></p>` : ""}
      <div class="deux"><button class="btn" data-action="dec-encore">Autres catégories</button><button class="btn pri" data-action="fermer">Fermer</button></div></div>`;
    return;
  }
  const n = dec.file.length;
  c.innerHTML = `<div class="tri-prog"><span>${dec.i + 1} / ${n}</span><i><b style="width:${Math.round(dec.i / n * 100)}%"></b></i></div>
    <div id="dec-zone">${carteDecHTML(f)}</div>
    <div class="dec-ronds">
      <button class="dec-rond petit retour" data-action="dec-retour" aria-label="Revenir au film précédent" ${dec.hist.length ? "" : "disabled"}>${ic("rejouer", "s")}<small>Retour</small></button>
      <button class="dec-rond non" data-dec="rejet" aria-label="Pas intéressé">${ic("x")}<small>Non</small></button>
      <button class="dec-rond petit" data-dec="avoir" style="--c:var(--st-avoir)">${ic("savoir", "s")}<small>À voir</small></button>
      <button class="dec-rond petit" data-dec="reserve" style="--c:var(--st-reserve)">${ic("boite", "s")}<small>Réserve</small></button>
      <button class="dec-rond vu" data-dec="fini" aria-label="Vu">${ic("ok")}<small>Vu</small></button></div>
    ${voirAussiActif() ? `<button class="va-btn ${dec.vaOuvert ? "ouvert" : ""}" data-action="dec-va" aria-expanded="${dec.vaOuvert}">${ic("etoile", "s")}Voir aussi${ic("bas", "s fl")}</button>
    <div class="va" id="dec-va" ${dec.vaOuvert ? "" : "hidden"}>${dec.vaOuvert ? decVaHTML() : ""}</div>` : ""}`;
  // Infos et affiche du film affiché + des 5 suivants, chargées à l'avance (pour que ça défile sans attendre)
  infosDec(f);
  dec.file.slice(dec.i + 1, dec.i + 6).forEach(infosDec);
}
function lancerDecouvrir() {
  dec = { file: alphabetique(filmsDec(catsDec())), i: 0, hist: [], infos: new Map(), affiches: new Map(), affOuvert: false, vaOuvert: false, va: null, vaOnglet: "proches", faits: 0 };
  tri.etape = "cartes";
  majTri();
}
// Ranger le film affiché : "fini" (Vu), "avoir", "reserve" ou "rejet" (pas intéressé)
function actionDec(statut) {
  const f = filmDec();
  if (!f) return;
  const r = dec.infos.get(cleFilm(f)) || {};
  let annuler;
  if (statut === "rejet") {
    const rej = { type: "film", titre: f.titre, annee: f.annee, cat: f.cat, date: jourActuel() };
    donnees.rejetes.push(rej);
    sauverDonnees();
    annuler = () => { donnees.rejetes = donnees.rejetes.filter(x => x !== rej); sauverDonnees(); };
  } else {
    const m = creerFiche({ titre: f.titre, annee: f.annee, createur: r.createur || "", genres: r.genres || [], image: r.image || "", afficheChoisie: !!r.choisie }, "film", statut);
    annuler = () => effacerMedias([m.id]);
  }
  // Chaque choix est gardé dans une pile : « Retour » les annule un par un, aussi loin qu'on veut
  const h = { i: dec.i, annuler };
  dec.hist.push(h);
  dec.faits++;
  afficherToast(`« ${f.titre} » : ${statut === "rejet" ? "pas intéressé" : nomStatut(statut, "film")}`, () => {
    if (dec.hist[dec.hist.length - 1] === h) retourDec();
  });
  rendreContenu();
  // La carte s'en va : à droite (Vu), à gauche (Non), vers le haut (À voir / Réserve)
  const carte = $("dec-carte");
  const fin = statut === "fini" ? "translateX(130%) rotate(12deg)" : statut === "rejet" ? "translateX(-130%) rotate(-12deg)" : "translateY(-40%) scale(.7)";
  const suite = () => {
    dec.i++; dec.vaOuvert = false; dec.va = null; dec.affOuvert = false;
    majTri();
    animer($("dec-carte"), [{ opacity: 0, transform: "scale(.92)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: DOUX });
  };
  const a = animer(carte, [{ transform: carte?.style.transform || "none", opacity: 1 }, { transform: fin, opacity: 0 }], { duration: 260, easing: "ease-in", fill: "forwards" });
  if (a) setTimeout(suite, 270); else suite();
  vibrer(statut === "fini" ? "vu" : statut === "rejet" ? "non" : statut);
}
// « Retour » : annule le dernier choix et fait revenir sa carte (depuis la gauche)
function retourDec() {
  const h = dec?.hist.pop();
  if (!h) return;
  h.annuler();
  dec.i = h.i; dec.faits = Math.max(0, dec.faits - 1);
  dec.vaOuvert = false; dec.va = null; dec.affOuvert = false;
  rendreContenu();
  majTri();
  animer($("dec-carte"), [{ opacity: 0, transform: "translateX(-70%) rotate(-8deg)" }, { opacity: 1, transform: "none" }], { duration: 340, easing: RESSORT });
  vibrer("pas");
}
// « Voir aussi » sous la carte (comme dans la fiche)
function decVaHTML() {
  const f = filmDec(), v = dec.va;
  if (!f || !v || v.etat === "charge") return `<div class="aj-info">Recherche de suggestions…</div>`;
  if (v.etat === "erreur") return `<div class="aj-info">Suggestions indisponibles (pas de réseau ?)</div>`;
  const r = dec.infos.get(cleFilm(f)) || {};
  const onglets = [["proches", "Titres proches"], ...(r.createur ? [["createur", NOM_CREATEUR.film]] : [])];
  if (!onglets.some(o => o[0] === dec.vaOnglet)) dec.vaOnglet = "proches";
  const liste = v[dec.vaOnglet] || [];
  return `${onglets.length > 1 ? `<div class="seg va-onglets">${onglets.map(([k, n]) => `<button data-dec-va-onglet="${k}" aria-pressed="${dec.vaOnglet === k}">${n}</button>`).join("")}</div>` : ""}
    ${!liste.length ? `<div class="aj-info">Aucune suggestion trouvée.</div>` : liste.map((x, i) => ligneResultat(x, "film", `data-dec-va-res="${i}"`, "dva-" + i)).join("")}`;
}
function majVaDec() {
  const el = $("dec-va");
  if (!el || !dec) return;
  el.hidden = !dec.vaOuvert;
  el.innerHTML = dec.vaOuvert ? decVaHTML() : "";
  const b = document.querySelector('[data-action="dec-va"]');
  b?.classList.toggle("ouvert", dec.vaOuvert); b?.setAttribute("aria-expanded", dec.vaOuvert);
}
function basculerVaDec() {
  const f = filmDec();
  if (!f) return;
  dec.vaOuvert = !dec.vaOuvert;
  if (dec.vaOuvert && !dec.va) {
    const r = dec.infos.get(cleFilm(f)) || {}, cle = cleFilm(f);
    dec.va = { etat: "charge" };
    const pourCeFilm = () => filmDec() && cleFilm(filmDec()) === cle;
    voirAussi({ type: "film", titre: f.titre, createur: r.createur || "", genres: r.genres || [] })
      .then(x => { if (pourCeFilm()) dec.va = { etat: "fini", proches: sansRejetes(x.proches, "film"), createur: sansRejetes(x.createur, "film") }; })
      .catch(() => { if (pourCeFilm()) dec.va = { etat: "erreur" }; })
      .finally(() => { if (pourCeFilm()) majVaDec(); });
  }
  majVaDec();
  if (dec.vaOuvert) $("dec-va")?.scrollIntoView({ block: "nearest", behavior: animOK() ? "smooth" : "auto" });
}
// Glisser la carte : à droite = Vu, à gauche = Pas intéressé (l'étiquette apparaît en glissant)
let glisseDec = null;
document.addEventListener("pointerdown", e => {
  const c = e.target.closest("#dec-carte");
  if (c) glisseDec = { x0: e.clientX, dx: 0, c };
});
document.addEventListener("pointermove", e => {
  if (!glisseDec) return;
  const dx = glisseDec.dx = e.clientX - glisseDec.x0;
  if (Math.abs(dx) < 6) return;
  glisseDec.c.style.transform = `translateX(${dx}px) rotate(${dx / 25}deg)`;
  glisseDec.c.style.setProperty("--vu", Math.max(0, Math.min(1, dx / 90)));
  glisseDec.c.style.setProperty("--non", Math.max(0, Math.min(1, -dx / 90)));
  // petite vibration quand la carte a assez glissé pour choisir (et le tampon VU / NON est plein)
  const passe = Math.abs(dx) >= 90;
  if (passe && !glisseDec.seuil) vibrer("seuil");
  glisseDec.seuil = passe;
});
function finGlisseDec(annule) {
  if (!glisseDec) return;
  const { dx, c } = glisseDec;
  glisseDec = null;
  if (Math.abs(dx) >= 6) { bloquerClic = true; setTimeout(() => { bloquerClic = false; }, 60); }
  if (!annule && dx > 90) tri?.mode === "verifier" ? actionVer(true) : tri?.mode === "enfance" ? actionEnf(true) : actionDec("fini");
  else if (!annule && dx < -90) tri?.mode === "verifier" ? actionVer(false) : tri?.mode === "enfance" ? actionEnf(false) : actionDec("rejet");
  else {
    c.style.transition = `transform .3s ${DOUX}`; c.style.transform = "none";
    c.style.setProperty("--vu", 0); c.style.setProperty("--non", 0);
    setTimeout(() => { c.style.transition = ""; }, 320);
  }
}
document.addEventListener("pointerup", () => finGlisseDec(false));
document.addEventListener("pointercancel", () => finGlisseDec(true));

// ---------- Mode « Enfance ? » (Trier mes fiches, provisoire) ----------
// Les fiches datées « Enfance » défilent une par une : glisser à gauche = garder Enfance (la fiche ne revient
// plus : enfanceOK), à droite = « Adolescence » à la place. L'onglet disparaît quand il n'y a plus rien à trier.
let enf = null;   // { ids, i, hist: [{ i, copie }], faits }
const enfanceATrier = () => [...medias.values()].filter(m => !m.aVerifier && !m.enfanceOK && m.passages.includes(ENFANCE))
  .sort((a, b) => TYPES.findIndex(t => t.id === a.type) - TYPES.findIndex(t => t.id === b.type) || a.titre.localeCompare(b.titre, "fr"));
const ficheEnf = () => enf && tri?.mode === "enfance" ? medias.get(enf.ids[enf.i]) || null : null;
function majEnfance() {
  const c = $("tri-corps");
  if (!enf) enf = { ids: enfanceATrier().map(m => m.id), i: 0, hist: [], faits: 0 };
  const m = ficheEnf(), n = enf.ids.length;
  const retour = `<button class="dec-rond petit retour" data-action="enf-retour" aria-label="Revenir au précédent" ${enf.hist.length ? "" : "disabled"}>${ic("rejouer", "s")}<small>Retour</small></button>`;
  if (!m) {
    c.innerHTML = `${ongletsTri()}<div class="tri-fin"><b>${n ? "C'est trié" : "Rien à trier"}</b>
      <p>${n ? `${enf.faits} fiche${enf.faits > 1 ? "s" : ""} passée${enf.faits > 1 ? "s" : ""} en Adolescence.` : "Aucune fiche datée « Enfance » à revoir."}</p>
      ${enf.hist.length ? `<p><button class="btn" data-action="enf-retour">${ic("rejouer", "s")}Revenir au dernier</button></p>` : ""}
      <div class="deux"><button class="btn pri" data-action="fermer">Fermer</button></div></div>`;
    return;
  }
  c.innerHTML = `${ongletsTri()}<div class="tri-prog"><span>Vu enfant ou ado ? · ${enf.i + 1} / ${n}</span><i><b style="width:${Math.round(enf.i / n * 100)}%"></b></i></div>
    <div id="dec-zone"><div class="dec-carte enf-carte" id="dec-carte">
      <span class="dec-etiq vu">Ado</span><span class="dec-etiq non">Enfance</span>
      ${vignette(m, "dec-aff", true).replace(" loading=\"lazy\"", "")}
      <h3>${echapper(m.titre)}</h3>
      <span class="dec-me">${[typeDe(m.type).un, m.annee].filter(Boolean).map(echapper).join(" · ")}${m.note ? ` · ${"★".repeat(m.note)}` : ""}</span></div></div>
    <div class="dec-ronds">${retour}
      <button class="dec-rond non enf-garder" data-enf="enfance" aria-label="Garder Enfance">${ic("retour")}<small>Enfance</small></button>
      <button class="dec-rond vu enf-ado" data-enf="ado" aria-label="Passer en Adolescence">${ic("droite")}<small>Ado</small></button></div>`;
}
function actionEnf(ado) {
  const m = ficheEnf();
  if (!m) return;
  enf.hist.push({ i: enf.i, copie: structuredClone(m), ado });
  if (ado) { m.passages = trierPassages(m.passages.map(p => p === ENFANCE ? ADO : p)); enf.faits++; }
  else m.enfanceOK = true;
  ecrireMedia(m);
  rendreContenu();
  const carte = $("dec-carte");
  const suite = () => { enf.i++; majTri(); animer($("dec-carte"), [{ opacity: 0, transform: "scale(.92)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: DOUX }); };
  const a = animer(carte, [{ transform: carte?.style.transform || "none", opacity: 1 }, { transform: ado ? "translateX(130%) rotate(12deg)" : "translateX(-130%) rotate(-12deg)", opacity: 0 }],
    { duration: 260, easing: "ease-in", fill: "forwards" });
  if (a) setTimeout(suite, 270); else suite();
  vibrer(ado ? "vu" : "non");
}
function retourEnf() {
  const h = enf?.hist.pop();
  if (!h) return;
  ecrireMedia(structuredClone(h.copie));
  if (h.ado) enf.faits = Math.max(0, enf.faits - 1);
  enf.i = h.i;
  rendreContenu();
  majTri();
  vibrer("pas");
}

// ---------- Mode « Vérifier » (Trier mes fiches › Vérifier) ----------
// Je colle une liste (une ligne par titre, préparée avec Claude) : chaque ligne devient une fiche
// « à vérifier » (aVerifier), cachée partout ailleurs. Les cartes défilent : droite = valider (la fiche
// rejoint ma médiathèque), gauche = ignorer (la fiche est effacée). Toucher la carte ouvre la vraie fiche
// pour tout compléter (statut, note, dates, avis, affiche).
// Format d'une ligne :  Type | Titre | Année | Statut | Note | Date(s) | Avis   (seul le titre est obligatoire)
let ver = null;   // { ids, i, hist, bilan, recherche: { fait, total } }
const aVerifierListe = () => [...medias.values()].filter(m => m.aVerifier).sort((a, b) => a.cree - b.cree);
const ficheVer = () => ver && tri?.mode === "verifier" && tri.etape === "cartes" ? medias.get(ver.ids[ver.i]) || null : null;
const MOTS_TYPES = { court: /^(courts?|court metrage|courts metrages|episode|anthologie)$/, film: /^films?$/, serie: /^(series?|serie tv|anime|animes)$/, jeu: /^(jeux?|jeu video|jeux video)$/, livre: /^(livres?|bd|manga|mangas|roman|comics?)$/ };
const MOTS_STATUTS = [[/^(a voir|a jouer|a lire|watchlist|envie)$/, "avoir"], [/^(en cours|commence)$/, "encours"],
  [/^(vus?|vues?|joues?|lus?|lues?|fini|finis?|termine)$/, "fini"], [/^(reserve|en reserve)$/, "reserve"], [/^(abandon|abandonnee?s?|decouverte?s?)$/, "abandon"]];
// Une ligne de texte → les infos d'une fiche (ou null si illisible)
function lireLigneVer(ligne) {
  const c = ligne.split("|").map(x => x.trim());
  if (!c.join("")) return null;
  const typeDuMot = t => Object.keys(MOTS_TYPES).find(k => MOTS_TYPES[k].test(simplifier(t)));
  let type = typeDuMot(c[0]);
  if (type) c.shift(); else type = ui.type;
  const [titre, annee, statutTxt = "", noteTxt = "", datesTxt = "", ...avis] = c;
  if (!titre) return null;
  let statut = MOTS_STATUTS.find(([re]) => re.test(simplifier(statutTxt)))?.[1] || (datesTxt || noteTxt ? "fini" : "avoir");
  if (dUneTraite(type) && statut === "encours") statut = "fini";
  const etoiles = (noteTxt.match(/★/g) || []).length;
  const note = etoiles || Math.max(0, Math.min(5, parseInt(noteTxt, 10) || 0));
  const passages = datesTxt.split(";").map(dateDuTexte).filter(Boolean);
  return { type, titre, annee: +annee || null, statut, note, notePlusTard: noteTxt.trim() === "?", passages, avis: avis.join(" | ") };
}
// Coller : crée les fiches à vérifier (sauf celles déjà dans ma liste), puis cherche leurs infos en ligne
function collerListeVer(texte) {
  const bilan = { ajoutes: 0, deja: [], illisibles: [] };
  const nouvelles = [];
  texte.split(/\r?\n/).forEach((ligne, k) => {
    if (!ligne.trim()) return;
    const infos = lireLigneVer(ligne);
    if (!infos) { bilan.illisibles.push(ligne.trim()); return; }
    if (dansListe(infos.type, infos.titre, infos.annee) || nouvelles.some(m => m.type === infos.type && memeOeuvre(m.titre, m.annee, infos.titre, infos.annee))) { bilan.deja.push(infos.titre); return; }
    const m = normaliser(nouvelId(), { ...infos, aVerifier: true, cree: Date.now() + k });
    nouvelles.push(m);
  });
  if (nouvelles.length) ecrireMedias(nouvelles);
  bilan.ajoutes = nouvelles.length;
  ver = { ...(ver || {}), bilan };
  completerVer(nouvelles);
  majTri();
}
// Infos de base cherchées en ligne, une fiche après l'autre (affiche, créateur, genres, année)
async function completerVer(liste) {
  if (!liste.length) return;
  ver.recherche = { fait: 0, total: liste.length };
  for (const m of liste) {
    try {
      // (l'année aide Wikipédia à trouver le bon film ou jeu ; TVmaze et Open Library veulent le titre seul)
      const res = await chercherEnLigne(m.type, m.type === "film" || m.type === "court" || m.type === "jeu" ? `${m.titre} ${m.annee || ""}`.trim() : m.titre);
      const r = res.find(x => memeOeuvre(x.titre, x.annee, m.titre, m.annee)) || res.find(x => titreNu(x.titre) === titreNu(m.titre)) || null;
      const x = medias.get(m.id);
      if (r && x) {
        Object.assign(x, { image: x.image || r.image || "", createur: x.createur || r.createur || "", genres: x.genres.length ? x.genres : (r.genres || []), annee: x.annee || r.annee || null });
        ecrireMedia(x);
        if (x.image) copierImage(x.image).then(mini => { const y = medias.get(m.id); if (mini && y) { y.miniature = mini; y.mq = 2; ecrireMedia(y); } });
        if (ficheVer()?.id === m.id && $("dec-zone")) $("dec-zone").innerHTML = carteVerHTML(x);
      }
    } catch (e) { /* pas de réseau : la fiche reste avec ce que j'ai donné */ }
    ver.recherche.fait++;
    if (tri?.mode === "verifier" && tri.etape === "choix") majTri();
  }
}
function carteVerHTML(m) {
  const dates = m.passages.map(texteCourt).join(" · ");
  return `<div class="dec-carte ver-carte" id="dec-carte">
    <span class="dec-etiq vu">Ajouter</span><span class="dec-etiq non">Ignorer</span>
    <button class="ver-ouvrir" data-action="ver-fiche" aria-label="Ouvrir la fiche pour compléter">
      ${vignette(m, "dec-aff", true).replace(" loading=\"lazy\"", "")}
      <h3>${echapper(m.titre)}</h3>
      <span class="dec-me">${[typeDe(m.type).un, m.annee, m.createur].filter(Boolean).map(echapper).join(" · ")}</span>
      <span class="ver-infos"><span><i class="dot" style="background:var(--st-${m.statut})"></i>${nomStatut(m.statut, m.type)}</span>
        ${m.note ? etoiles(m.note) : m.notePlusTard ? `<span class="ver-q">note : plus tard</span>` : ""}${m.coeur ? ic("coeur", "coeur") : ""}
        ${dates ? `<span>${echapper(dates)}</span>` : ""}</span>
      ${m.avis ? `<span class="ver-avis">« ${echapper(m.avis)} »</span>` : ""}
      <span class="ver-toucher">${ic("crayon", "s")}Toucher pour compléter</span></button></div>`;
}
function majVerifier() {
  const c = $("tri-corps"), enAttente = aVerifierListe().length;
  if (tri.etape === "choix") {
    const b = ver?.bilan, r = ver?.recherche;
    c.innerHTML = `${ongletsTri()}<div class="sect">Coller une liste</div>
      <textarea id="ver-texte" class="ver-texte" rows="6" placeholder="Film | Titre | Année | Statut | Note | Date | Avis" spellcheck="false"></textarea>
      <button class="btn plein" data-action="ver-coller">${ic("plus", "s")}Ajouter à vérifier</button>
      ${b ? `<p class="ver-bilan">${b.ajoutes} ajouté${b.ajoutes > 1 ? "s" : ""}${b.deja.length ? ` · déjà dans ta liste : ${b.deja.map(echapper).join(", ")}` : ""}${b.illisibles.length ? ` · lignes illisibles : ${b.illisibles.map(echapper).join(" / ")}` : ""}</p>` : ""}
      ${r && r.fait < r.total ? `<p class="ver-bilan">Recherche des affiches et infos… ${r.fait} / ${r.total}</p>` : ""}
      <p class="tri-compte">${enAttente ? `${enAttente} titre${enAttente > 1 ? "s" : ""} à vérifier` : "Rien à vérifier"}</p>
      <button class="btn pri tri-go" data-action="ver-go" ${enAttente ? "" : "disabled"}>Commencer</button>`;
    return;
  }
  const m = ficheVer();
  if (!m) {
    c.innerHTML = `<div class="tri-fin"><b>C'est vérifié</b><p>${ver.faits} titre${ver.faits > 1 ? "s" : ""} ajouté${ver.faits > 1 ? "s" : ""}.</p>
      ${ver.hist.length ? `<p><button class="btn" data-action="ver-retour">${ic("rejouer", "s")}Revenir au dernier</button></p>` : ""}
      <div class="deux"><button class="btn" data-action="ver-encore">Coller une autre liste</button><button class="btn pri" data-action="fermer">Fermer</button></div></div>`;
    return;
  }
  const n = ver.ids.length;
  c.innerHTML = `<div class="tri-prog"><span>${ver.i + 1} / ${n}</span><i><b style="width:${Math.round(ver.i / n * 100)}%"></b></i></div>
    <div id="dec-zone">${carteVerHTML(m)}</div>
    <div class="dec-ronds">
      <button class="dec-rond petit retour" data-action="ver-retour" aria-label="Revenir au précédent" ${ver.hist.length ? "" : "disabled"}>${ic("rejouer", "s")}<small>Retour</small></button>
      <button class="dec-rond non" data-ver="non" aria-label="Ignorer">${ic("x")}<small>Ignorer</small></button>
      <button class="dec-rond vu" data-ver="oui" aria-label="Ajouter">${ic("ok")}<small>Ajouter</small></button></div>`;
}
function lancerVerifier() {
  ver = { ...(ver || {}), ids: aVerifierListe().map(m => m.id), i: 0, hist: [], faits: 0 };
  tri.etape = "cartes";
  majTri();
}
// Valider (oui = true) ou ignorer la carte affichée
function actionVer(oui) {
  const m = ficheVer();
  if (!m) return;
  const copie = structuredClone(m);
  if (oui) { m.aVerifier = false; m.cree = Date.now(); ecrireMedia(m); } else effacerMedias([m.id]);
  const h = { i: ver.i, oui, annuler: () => { medias.set(copie.id, copie); ecrireMedia(copie); } };
  ver.hist.push(h);
  if (oui) ver.faits++;
  afficherToast(`« ${m.titre} » : ${oui ? "ajouté" : "ignoré"}`, () => { if (ver.hist[ver.hist.length - 1] === h) retourVer(); });
  rendreContenu();
  const carte = $("dec-carte");
  const suite = () => { ver.i++; majTri(); animer($("dec-carte"), [{ opacity: 0, transform: "scale(.92)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: DOUX }); };
  const a = animer(carte, [{ transform: carte?.style.transform || "none", opacity: 1 }, { transform: oui ? "translateX(130%) rotate(12deg)" : "translateX(-130%) rotate(-12deg)", opacity: 0 }],
    { duration: 260, easing: "ease-in", fill: "forwards" });
  if (a) setTimeout(suite, 270); else suite();
  vibrer(oui ? "vu" : "non");
}
function retourVer() {
  const h = ver?.hist.pop();
  if (!h) return;
  h.annuler();
  if (h.oui) ver.faits = Math.max(0, ver.faits - 1);
  ver.i = h.i;
  rendreContenu();
  majTri();
  animer($("dec-carte"), [{ opacity: 0, transform: "translateX(-70%) rotate(-8deg)" }, { opacity: 1, transform: "none" }], { duration: 340, easing: RESSORT });
  vibrer("pas");
}

// --- Nom complet d'un résultat (Ajouter, Voir aussi) : appui long = petite bulle (PC : survol) ---
let appuiLong = null;
document.addEventListener("pointerdown", e => {
  const l = e.target.closest(".aj-r");
  if (!l || e.pointerType === "mouse" || e.target.closest(".st4")) return;
  clearTimeout(appuiLong?.t);
  appuiLong = { x: e.clientX, y: e.clientY, t: setTimeout(() => montrerBulle(l), 450) };
});
document.addEventListener("pointermove", e => {
  if (appuiLong && Math.hypot(e.clientX - appuiLong.x, e.clientY - appuiLong.y) > 8) { clearTimeout(appuiLong.t); appuiLong = null; }
});
["pointerup", "pointercancel", "scroll"].forEach(ev => document.addEventListener(ev, () => {
  if (appuiLong) { clearTimeout(appuiLong.t); appuiLong = null; }
  const b = $("bulle");
  // doigt relâché après la bulle du titre complet : ce clic-là n'ouvre pas la fiche
  if (b && !b.hidden) { bloquerClic = true; setTimeout(() => { bloquerClic = false; }, 250); }
  if (b) b.hidden = true;
}, true));
// (pas de menu « copier / sélectionner » du téléphone sur un appui long)
document.addEventListener("contextmenu", e => { if (e.target.closest(".aj-r")) e.preventDefault(); });

// --- Listes : appui long (téléphone) ou clic droit (PC) sur une fiche = petit menu (priorité, statut) ---
const LIGNE_FICHE = "#contenu .it[data-fiche], #contenu .mc[data-fiche]";
let appuiFiche = null, menuParAppui = 0;
function menuFiche(el) {
  const m = medias.get(el.dataset.fiche);
  if (!m || Date.now() - menuParAppui < 800) return;   // (déjà ouvert par l'autre chemin)
  menuParAppui = Date.now();
  vibrer("seuil");
  const items = [{ titre: m.titre }], actions = [];
  if (prioPossible(m)) {
    items.push({ html: `${ic("epingle", "s")}${m.prio ? "Retirer de la priorité" : "Mettre en priorité"}` });
    actions.push(() => basculerPrio(m));
  }
  statutsDe(m.type).forEach(s => {
    items.push({ html: `<i class="dot" style="background:var(--st-${s})"></i>${nomStatut(s, m.type)}`, coche: s === m.statut });
    actions.push(() => changerStatut(m, s));
  });
  ouvrirMenu(el, items, i => actions[i - 1]?.());
}
document.addEventListener("pointerdown", e => {
  const l = e.target.closest(LIGNE_FICHE);
  if (!l || e.pointerType === "mouse") return;
  clearTimeout(appuiFiche?.t);
  appuiFiche = { x: e.clientX, y: e.clientY, t: setTimeout(() => { appuiFiche.fait = true; menuFiche(l); }, 480) };
});
document.addEventListener("pointermove", e => {
  if (appuiFiche && !appuiFiche.fait && Math.hypot(e.clientX - appuiFiche.x, e.clientY - appuiFiche.y) > 8) { clearTimeout(appuiFiche.t); appuiFiche = null; }
});
["pointerup", "pointercancel", "scroll"].forEach(ev => document.addEventListener(ev, () => {
  if (!appuiFiche) return;
  clearTimeout(appuiFiche.t);
  // doigt relâché après le menu : ce clic-là n'ouvre pas la fiche
  if (appuiFiche.fait) { bloquerClic = true; setTimeout(() => { bloquerClic = false; }, 250); }
  appuiFiche = null;
}, true));
// Clic droit sur PC ; sur Android, l'appui long envoie aussi « contextmenu » (menuFiche n'ouvre qu'une fois)
document.addEventListener("contextmenu", e => {
  const l = e.target.closest(LIGNE_FICHE);
  if (!l) return;
  e.preventDefault();
  if (appuiFiche) { clearTimeout(appuiFiche.t); appuiFiche.fait = true; }
  menuFiche(l);
});
function montrerBulle(l) {
  const t = l.querySelector(".aj-t");
  if (!t) return;
  let b = $("bulle");
  if (!b) { b = document.createElement("div"); b.id = "bulle"; b.className = "bulle-titre"; document.body.appendChild(b); }
  b.innerHTML = `${echapper(t.querySelector("b")?.textContent || "")}<small>${echapper(t.querySelector("small")?.textContent || "")}</small>`;
  b.hidden = false;
  const r = l.getBoundingClientRect(), h = b.offsetHeight;
  b.style.left = Math.max(8, r.left + 8) + "px";
  b.style.maxWidth = Math.min(innerWidth - 16, 420) + "px";
  b.style.top = (r.top - h - 8 > 8 ? r.top - h - 8 : r.bottom + 8) + "px";
  vibrer();
}

// ---------- 8. Gestes et animations ----------

// Changer de page (À voir / En cours / Vus) : la liste glisse, le titre change avec un petit fondu
// (n = numéro de page : 0 À voir, 1 En cours, 2 Vus ; une page qui n'existe pas pour ce type est sautée)
function allerPage(n, { glisse = false } = {}) {
  const vis = pagesDe(ui.type);
  n = Math.max(0, Math.min(2, n));
  if (!vis.includes(n)) n = n > ui.page ? vis.find(p => p > ui.page) ?? ui.page : [...vis].reverse().find(p => p < ui.page) ?? ui.page;
  const dir = Math.sign(n - ui.page) || 1, change = n !== ui.page;
  ui.page = n; changerReglage("page", n);
  if (change) { vibrer(); rendreOutils(); }
  if (vueActuelle() === "tab") { rendreEntete(); rendreTableau(); return; }
  const piste = $("piste"), pos = vis.indexOf(n);
  if (piste) {
    piste._page = n;
    piste.style.transition = animOK() ? `transform .42s ${DOUX}` : "none";
    piste.style.transform = `translateX(${-pos * 100 / vis.length}%)`;
  }
  // En-tête
  const mot = document.querySelector(".dmot"), titre = $("dtitre");
  if (mot && change) {
    animer(mot, [{ transform: "none", opacity: 1 }, { transform: `translateX(${-dir * 16}px)`, opacity: 0 }], { duration: 130, easing: "ease-in" });
    setTimeout(() => {
      mot.textContent = nomPage(n, ui.type); titre.style.color = couleurPage(n);
      animer(mot, [{ transform: `translateX(${dir * 16}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 260, easing: DOUX });
    }, animOK() ? 130 : 0);
  }
  document.querySelectorAll(".points i").forEach(p => p.classList.toggle("on", +p.dataset.page === n));
  document.querySelectorAll(".statuts .st").forEach(s => s.classList.toggle("on", +s.dataset.page === n));
  poserTraitStatut();
  // Les lignes de la nouvelle page arrivent en cascade
  if (change && piste) cascade(piste.children[pos]);
  majDefil();
}
function cascade(page) {
  if (!page || !animOK()) return;
  [...page.querySelectorAll(".it, .mc")].slice(0, 14).forEach((el, i) =>
    animer(el, [{ transform: "translateY(8px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 300, delay: 40 + i * 22, easing: DOUX, fill: "backwards" }));
}
function changerType(t) {
  if (t === ui.type && !adresse.frise) return;
  ui.type = t; changerReglage("type", t);
  ui.filtres.clear();
  vibrer();
  if (adresse.frise || adresse.fiche) { location.hash = ""; return; }   // le routeur redessine
  rendreTout();
  cascade(pageAffichee());
  const og = document.querySelector("#onglets .og.on .ic");
  animer(og, [{ transform: "none" }, { transform: "translateY(-4px)", offset: .4 }, { transform: "none" }], { duration: 420, easing: RESSORT });
}

// Glisser la liste du doigt (téléphone) : la page suit le doigt, puis se cale
let glisse = null;   // { x0, y0, dx, t0, actif }
$("contenu").addEventListener("pointerdown", e => {
  if (estPC() || !$("piste") || e.button > 0) return;
  glisse = { x0: e.clientX, y0: e.clientY, dx: 0, t0: performance.now(), actif: false, id: e.pointerId };
});
$("contenu").addEventListener("pointermove", e => {
  if (!glisse) return;
  const dx = e.clientX - glisse.x0, dy = e.clientY - glisse.y0;
  if (!glisse.actif) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { glisse = null; return; }  // défilement vertical
    if (Math.abs(dx) < 10) return;
    glisse.actif = true;
    try { $("contenu").setPointerCapture(glisse.id); } catch (err) { /* rien */ }
  }
  const vis = pagesDe(ui.type), pos = vis.indexOf(ui.page);
  let d = dx;
  if ((pos === 0 && d > 0) || (pos === vis.length - 1 && d < 0)) d *= .3;   // élastique aux bords
  glisse.dx = d;
  const p = $("piste");
  p.style.transition = "none";
  p.style.transform = `translateX(calc(${-pos * 100 / vis.length}% + ${d}px))`;
});
function finGlisse() {
  if (!glisse) return;
  const g = glisse; glisse = null;
  if (!g.actif) return;
  bloquerClic = true; setTimeout(() => { bloquerClic = false; }, 60);
  const vis = pagesDe(ui.type), pos = vis.indexOf(ui.page);
  const vite = Math.abs(g.dx) / (performance.now() - g.t0) > .5;
  const cible = (Math.abs(g.dx) > $("contenu").clientWidth * .22 || (vite && Math.abs(g.dx) > 24)) ? pos - Math.sign(g.dx) : pos;
  const n = vis[Math.max(0, Math.min(vis.length - 1, cible))];
  const avant = ui.page;
  allerPage(n, { glisse: true });
  if (n === avant) { const p = $("piste"); p.style.transition = `transform .35s ${DOUX}`; p.style.transform = `translateX(${-pos * 100 / vis.length}%)`; }
}
$("contenu").addEventListener("pointerup", finGlisse);
$("contenu").addEventListener("pointercancel", finGlisse);

// Pincer à deux doigts : pendant le geste, la liste grossit / rétrécit en suivant les doigts (sans
// rien redessiner, donc fluide) ; au lâcher, elle se cale sur le niveau le plus proche.
let pince = null;
const ecart = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
const CRAN = 1.25;   // écarter les doigts de 25 % = un cran de zoom
$("contenu").addEventListener("touchstart", e => {
  if (e.touches.length !== 2 || adresse.frise || vueActuelle() === "tab") return;
  const el = pageAffichee()?.firstElementChild;
  if (!el) return;
  // Point fixe du zoom : entre les deux doigts
  const r = el.getBoundingClientRect();
  const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2, cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
  pince = { d0: ecart(e.touches), el, echelle: 1, origine: `${cx - r.left}px ${cy - r.top}px` };
  el.style.transformOrigin = pince.origine;
  el.style.willChange = "transform";
  // (le 2e doigt ne doit pas faire glisser les pages)
  if (glisse?.actif) { const p = $("piste"), vis = pagesDe(ui.type); p.style.transition = `transform .3s ${DOUX}`; p.style.transform = `translateX(${-vis.indexOf(ui.page) * 100 / vis.length}%)`; }
  glisse = null;
}, { passive: true });
$("contenu").addEventListener("touchmove", e => {
  if (!pince || e.touches.length !== 2) return;
  e.preventDefault();
  pince.echelle = Math.max(.45, Math.min(2.2, ecart(e.touches) / pince.d0));
  pince.el.style.transform = `scale(${pince.echelle})`;
}, { passive: false });
$("contenu").addEventListener("touchend", e => {
  if (e.touches.length >= 2 || !pince) return;
  const { el, echelle, origine } = pince;
  pince = null;
  bloquerClic = true; setTimeout(() => { bloquerClic = false; }, 250);
  el.style.willChange = "";
  // Nombre de crans selon l'écartement des doigts
  const pas = echelle >= 1 ? Math.floor(Math.log(echelle) / Math.log(CRAN) + .25) : -Math.floor(Math.log(1 / echelle) / Math.log(CRAN) + .25);
  const fait = pas ? changerZoom(pas, { depart: echelle / Math.pow(CRAN, pas), origine }) : 0;
  if (!fait) {
    // Pas assez pincé (ou déjà au bout) : la liste revient à sa taille en douceur
    animer(el, [{ transform: `scale(${echelle})` }, { transform: "none" }], { duration: 240, easing: DOUX });
    el.style.transform = "";
  }
});
// PC : Ctrl + molette sur la liste
let dernierZoomMolette = 0;
$("contenu").addEventListener("wheel", e => {
  if (!e.ctrlKey || adresse.frise) return;
  e.preventDefault();
  if (performance.now() - dernierZoomMolette < 180) return;
  dernierZoomMolette = performance.now();
  changerZoom(e.deltaY < 0 ? 1 : -1);
}, { passive: false });

// ---------- Barre de défilement rapide (téléphone) ----------
// Une poignée à droite qu'on attrape pour aller vite n'importe où ; en glissant, une bulle montre
// l'étape (★★★★, 2019, M…). Elle apparaît quand on fait défiler une liste assez longue.
let defilVeille = null, defilPrise = null;
function majDefil() {
  const b = $("defil"), p = pageAffichee();
  if (!b) return;
  const max = p ? p.scrollHeight - p.clientHeight : 0;
  b.hidden = estPC() || !p || max < p.clientHeight * 1.2;
  if (b.hidden) return;
  const poignee = b.querySelector(".defil-poignee");
  poignee.style.transform = `translateY(${(p.scrollTop / max) * (b.clientHeight - poignee.offsetHeight)}px)`;
}
function reveillerDefil() {
  const b = $("defil");
  if (!b || b.hidden) return;
  b.classList.add("actif");
  clearTimeout(defilVeille);
  if (!defilPrise) defilVeille = setTimeout(() => b.classList.remove("actif"), 1400);
}
// Étape visible en haut de la page (le dernier titre d'étape passé)
function etapeEnHaut(p) {
  const haut = p.getBoundingClientRect().top + 8;
  let etape = "";
  const nom = e => e.dataset.etape ?? e.textContent;
  for (const e of p.querySelectorAll(".etape, [data-etape]")) { if (e.getBoundingClientRect().top <= haut) etape = nom(e); else break; }
  const premiere = p.querySelector(".etape, [data-etape]");
  return etape || (premiere ? nom(premiere) : "");
}
document.addEventListener("scroll", e => {
  if (e.target === pageAffichee()) { majDefil(); reveillerDefil(); }
}, true);
document.addEventListener("pointerdown", e => {
  const b = e.target.closest("#defil");
  if (!b || !b.classList.contains("actif")) return;
  e.stopPropagation();
  defilPrise = { b, id: e.pointerId, etape: "" };
  b.classList.add("prise");
  try { b.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
  allerAuDoigt(e.clientY);
}, true);
function allerAuDoigt(y) {
  const { b } = defilPrise, p = pageAffichee();
  if (!p) return;
  const r = b.getBoundingClientRect(), h = b.querySelector(".defil-poignee").offsetHeight;
  const ratio = Math.max(0, Math.min(1, (y - r.top - h / 2) / (r.height - h)));
  p.scrollTop = ratio * (p.scrollHeight - p.clientHeight);
  majDefil();
  const etape = etapeEnHaut(p), bulle = b.querySelector(".defil-bulle");
  bulle.textContent = etape;
  bulle.hidden = !etape;
  bulle.style.top = (ratio * (r.height - h) + h / 2) + "px";
  if (etape && etape !== defilPrise.etape) { defilPrise.etape = etape; vibrer(); }
}
document.addEventListener("pointermove", e => { if (defilPrise) { e.preventDefault(); allerAuDoigt(e.clientY); } }, true);
["pointerup", "pointercancel"].forEach(ev => document.addEventListener(ev, () => {
  if (!defilPrise) return;
  defilPrise.b.classList.remove("prise");
  defilPrise = null;
  reveillerDefil();
}, true));
let bloquerClic = false;   // un glisser ne doit pas ouvrir la fiche touchée au départ

// Appui long sur l'onglet Séries : choisir Séries ou Courts & anthologies (et les mélanger ou non)
let appuiOnglet = null, ongletAppuiLong = false;
document.addEventListener("pointerdown", e => {
  const og = e.target.closest("#onglets [data-sous-type]");
  if (!og) return;
  ongletAppuiLong = false;
  clearTimeout(appuiOnglet);
  appuiOnglet = setTimeout(() => {
    appuiOnglet = null;
    ongletAppuiLong = true;   // le clic qui suit (en lâchant le doigt) ne doit pas changer d'onglet
    vibrer("seuil");
    ouvrirMenu(og, [
      { html: `${ic("serie", "s")}<span>Séries</span>`, coche: ui.type === "serie" },
      { html: `${ic("court", "s")}<span>Courts &amp; anthologies<small>épisodes d'anthologie, courts métrages</small></span>`, coche: ui.type === "court" },
      { html: `<span>Mélanger les courts dans les séries</span>`, coche: !!reglages.melangeCourts }
    ], k => {
      if (k === 2) { changerReglage("melangeCourts", !reglages.melangeCourts); rendreContenu(); return; }
      changerType(k === 0 ? "serie" : "court");
      rendreOnglets();
    }, { classe: "menu-long" });
  }, 450);
});
["pointerup", "pointercancel", "pointerleave"].forEach(ev => document.addEventListener(ev, () => { clearTimeout(appuiOnglet); appuiOnglet = null; }));

// Menu du titre (téléphone) : toucher = ouvrir ; appuyer, glisser vers le choix, lâcher = choisir
let appuiTitre = null;
function menuTitre(ancre) {
  ancre.classList.add("ouvert");
  const vis = pagesDe(ui.type);
  ouvrirMenu(ancre, vis.map(i => ({
    html: `<i class="dot" style="background:${couleurPage(i)}"></i><span>${nomPage(i, ui.type)}<small>${["+ en réserve", "", ui.type === "serie" ? "+ découvertes" : "+ découverts"][i]}</small></span>`, coche: i === ui.page
  })), k => allerPage(vis[k]), { classe: "menu-titre" });
}
document.addEventListener("pointerdown", e => {
  const t = e.target.closest("#dtitre");
  if (!t) return;
  appuiTitre = { x: e.clientX, y: e.clientY, etaitOuvert: !!menu && menu.ancre === t, bouge: false, survol: -1 };
  if (!appuiTitre.etaitOuvert) menuTitre(t);
  try { t.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
});
document.addEventListener("pointermove", e => {
  if (!appuiTitre || !menu) return;
  if (Math.hypot(e.clientX - appuiTitre.x, e.clientY - appuiTitre.y) > 6) appuiTitre.bouge = true;
  const boutons = [...menu.el.querySelectorAll("button")];
  const n = boutons.findIndex(b => { const r = b.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
  if (n !== appuiTitre.survol) { appuiTitre.survol = n; boutons.forEach((b, i) => b.classList.toggle("survol", i === n)); if (n >= 0) vibrer(); }
});
document.addEventListener("pointerup", () => {
  if (!appuiTitre) return;
  const a = appuiTitre; appuiTitre = null;
  bloquerClic = true; setTimeout(() => { bloquerClic = false; }, 60);
  if (a.bouge) { if (a.survol >= 0) { const m = menu; fermerMenu(); m.choisir(a.survol); } else fermerMenu(); }
  else if (a.etaitOuvert) fermerMenu();
});

// ---------- 9. Clics, saisie, clavier ----------

// Message en bas de l'écran, avec un bouton optionnel (« Annuler »…) : 10 s avec bouton, 4 s sans.
// Un message simple ne remplace pas un message qui a un bouton (sinon « Annuler » disparaît), sauf erreur (prioritaire).
let minuteurToast = null, actionToast = null;
function afficherToast(texte, action = null, libelle = "Annuler", prioritaire = false) {
  if (actionToast && !action && !prioritaire && !$("toast").hidden) return;
  $("toast-texte").textContent = texte;
  $("toast-annuler").textContent = libelle;
  $("toast-annuler").hidden = !action;
  actionToast = action;
  $("toast").hidden = false;
  animer($("toast"), [{ opacity: 0, transform: "translate(-50%, 10px)" }, { opacity: 1, transform: "translate(-50%, 0)" }], { duration: 220, easing: DOUX });
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(() => { $("toast").hidden = true; actionToast = null; }, action ? 10000 : 4000);
}
$("toast-annuler").addEventListener("click", () => { const a = actionToast; $("toast").hidden = true; actionToast = null; if (a) a(); });

// La fiche ouverte (et ses modifications)
const ficheOuverte = () => adresse.fiche ? medias.get(adresse.fiche) : null;
function majFiche(m, modif) {
  modif(m);
  ecrireMedia(m);
  rendreFiche();
  rendreContenu();
}
async function changerStatut(m, s) {
  if (s === m.statut) return;
  // En cours / Vu : d'abord « Ajouter une date ? » (Annuler = rien ne change)
  const choix = await choixDateStatut(m.titre, m.type, s);
  if (!choix) { rendreContenu(); return; }
  m = medias.get(m.id);
  if (!m) return;
  majFiche(m, x => {
    x.statut = s;
    // (une date choisie juste après fermera elle-même la période en cours : voir ajouterPassage)
    if (choix === "non") periodeSelonStatut(x, s);
    // Série suivie par saison : les saisons suivent le nouveau statut de toute la série
    if (suiviSaisons(x)) {
      const l = x.saisons.liste;
      if (s === "fini") l.forEach(y => { y.statut = "fini"; });
      else if (s === "avoir") l.forEach(y => { y.statut = "avoir"; });
      else if (s === "abandon") l.forEach(y => { if (y.statut !== "fini") y.statut = "arrete"; });
      else if (s === "encours" && !l.some(y => y.statut === "encours")) { const p = l.find(y => y.statut !== "fini"); if (p) p.statut = "encours"; }
      if (s !== "reserve") x.statut = statutSerie(x);
    }
  });
  apresChoixDate(m, s, choix);
}
// « Ajouter une date ? » quand une fiche passe (ou arrive) en En cours / Vu.
// → "recent" | "autre" | "non" (sans date) | null (Annuler). Autres statuts : "non" sans rien demander.
function choixDateStatut(titre, type, statut) {
  if (statut !== "fini" && statut !== "encours") return Promise.resolve("non");
  return choisirPop(`${tetePop("Ajouter une date ?")}
    <p>« ${echapper(titre)} » passe en <b style="color:var(--st-${statut})">${echapper(nomStatut(statut, type))}</b>.</p>
    <div class="pop-choix">
      <button class="btn pri" data-choix="recent">${ic("calendrier", "s")}Récemment…</button>
      <button class="btn doux" data-choix="autre">${ic("crayon", "s")}Autre date…</button>
      <button class="btn contour" data-choix="non">${ic("sablier", "s")}Compléter la date plus tard</button>
      <button class="btn lien rouge-txt" data-pop-fermer>Annuler</button></div>`, { classe: "pop-question", titre: "Ajouter une date ?" });
}
// Après le choix : « Récemment… » ou la grille des dates. Les fermer sans choisir = sans date
// (une période en cours est alors fermée comme avant, au mois actuel).
function apresChoixDate(m, statut, choix) {
  if (choix !== "recent" && choix !== "autre") return;
  const id = m.id;
  const siAnnule = () => { const x = medias.get(id); if (x && x.statut === statut) majFiche(x, y => periodeSelonStatut(y, statut)); };
  const grille = () => { const x = medias.get(id); if (x) ouvrirPopDate(x, { statut, siAnnule }); };
  if (choix === "autre") { grille(); return; }
  ouvrirRecemment({ type: m.type, mode: statut === "encours" ? "debut" : "fin", siAnnule, plusTot: grille,
    ajouter: date => { const x = medias.get(id); if (x) { const d = ajouterPassage(x, date); afficherToast(`« ${x.titre} » : ${texteCourt(d)}`); } } });
}
// Ajoute un passage (ou remplace celui n° « remplace »). S'il y a une période en cours et qu'on ajoute
// une date seule après son début, elle la ferme : « depuis mars » + « nov. » → « mars → nov. ».
function ajouterPassage(m, date, remplace = null) {
  majFiche(m, x => {
    let l = remplace != null ? x.passages.filter((_, i) => i !== remplace) : [...x.passages];
    const ouvert = l.find(estOuvert);
    if (ouvert && !date.includes("/") && valeurBout(date) >= valeurBout(ouvert.slice(0, -1))) { l = l.filter(p => p !== ouvert); date = `${ouvert.slice(0, -1)}/${date}`; }
    else if (ouvert && !estOuvert(date) && remplace == null) l = l.filter(p => p !== ouvert);
    x.passages = trierPassages([...l, date]);
    if (estOuvert(date)) { if (!dUneTraite(x.type)) x.statut = "encours"; return; }   // « Commencé » : passe en cours
    x.revoir = false;
    if (x.statut !== "fini" && x.statut !== "abandon") x.statut = "fini";
  });
  return date;
}

// Un seul « écouteur » pour tous les clics : on regarde ce qui a été touché
document.addEventListener("click", e => {
  if (bloquerClic) { e.preventDefault(); return; }
  // (doigt relâché après l'appui long sur l'onglet Séries : ce clic-là ne doit ni changer d'onglet ni fermer le menu)
  if (ongletAppuiLong && e.target.closest("#onglets [data-sous-type]")) { ongletAppuiLong = false; return; }
  // Menu flottant
  if (menu) {
    const b = e.target.closest("#menu button");
    if (b) { const m = menu; fermerMenu(); m.choisir(+b.dataset.m); return; }
    if (!e.target.closest("#dtitre")) { fermerMenu(); return; }
  }
  const el = e.target.closest("button, [data-fiche], [data-ouvrir], td[data-col], .points i");
  if (!el) {
    if (e.target === $("voile2") && $("voile2").dataset.quoi === "saga") { fermerVoile2(); return; }
    if (e.target === $("voile") || e.target === $("voile2")) retour();   // toucher le fond sombre ferme la fenêtre
    return;
  }
  const d = el.dataset;
  const m = ficheOuverte();

  // Ajouter / Voir aussi : toucher un titre déjà dans ma liste ouvre sa fiche ; refermer ramène où on était
  if (d.ouvrir) {
    if (!medias.has(d.ouvrir) || adresse.fiche === d.ouvrir) return;
    // PC : la recherche reste à côté ; un autre résultat remplace la fiche sans remplir l'historique
    if (adresse.fenetre === "ajout" && estPC() && el.closest("#voile")) {
      if (adresse.fiche) location.replace("#" + adresseFiche(d.ouvrir)); else aller(adresseFiche(d.ouvrir));
      return;
    }
    if (adresse.fenetre === "ajout" && aj && !adresse.fiche) garderRecherche();
    else if (adresse.fiche) vaRetour = { id: adresse.fiche, onglet: ui.vaOnglet };
    aller(adresseFiche(d.ouvrir));
    return;
  }
  if (el.matches(".points i")) { allerPage(+d.page); return; }
  if (d.aller) { aller(d.aller); return; }
  if (d.dateCoche) {
    const x = memDates.liste.find(y => y.id === d.dateCoche);
    if (x) { x.coche = !x.coche; sauverDates(); vibrer(6); majDates(); }
    return;
  }
  if (d.action === "dates-verifier") { verifierDates(); return; }
  if (d.action === "dates-tout") { verifierDates(true); return; }
  if (d.action === "dates-cocher") {
    const l = datesEnAttente(), oui = l.some(x => !x.coche);
    l.forEach(x => { x.coche = oui; });
    sauverDates(); vibrer(6); majDates();
    return;
  }
  if (d.action === "dates-appliquer") { appliquerDates(); return; }
  if (d.action === "dates-introuvables") { montrerIntrouvables(); return; }
  // Sagas : déplier une pile, noter la saga, choisir son affiche, ses réglages
  if (actionSaga(el, d)) return;
  if (d.action === "menu-jeux") { ouvrirMenuJeux(el); return; }
  if (d.action === "pile") { changerReglage("groupes", { ...(reglages.groupes || {}), [ui.type]: !groupe(ui.type) }); rendreOutils(); rendreContenu(); vibrer(); return; }
  if (d.fiche && el.closest("#voile2")) fermerVoile2();   // un titre de la bulle d'une saga
  if (d.fiche && !el.closest("#voile")) {
    if (adresse.fiche === d.fiche) return;
    // Sur PC, passer d'une fiche à l'autre ne remplit pas l'historique
    if (estPC() && adresse.fiche) location.replace("#" + adresseFiche(d.fiche)); else aller(adresseFiche(d.fiche));
    return;
  }
  if (d.fiche) { retour(); setTimeout(() => aller(adresseFiche(d.fiche)), 30); return; }
  if (d.type) { changerType(d.type); return; }
  if (d.page !== undefined && el.matches(".st")) { allerPage(+d.page); return; }
  if (d.vue) {
    reglages.vues[ui.type] = d.vue; changerReglage("vues", reglages.vues);
    document.querySelectorAll(".vues button").forEach(b => b.classList.toggle("on", b === el));
    rendreOutils(); rendreContenu();
    animer(document.querySelector(`.vues button[data-vue="${d.vue}"] .ic`), [{ transform: "scale(.7)" }, { transform: "scale(1.2)", offset: .55 }, { transform: "none" }], { duration: 380 });
    cascade(pageAffichee());
    return;
  }
  if (d.frise) { changerReglage("frise", d.frise); rendreEntete(); rendreContenu(); return; }
  if (d.friseType) {
    if (ui.friseTypes.has(d.friseType)) ui.friseTypes.delete(d.friseType); else ui.friseTypes.add(d.friseType);
    rendreOutils(); rendreContenu(); return;
  }

  switch (d.action) {
    case "ajouter": ouvrirRecherche("ajout"); return;   // (page vide)
    case "fermer":
      if (adresse.fenetre === "ajout" && adresse.fiche && estPC()) { ajFerme = true; ajRetour = null; location.replace("#fiche=" + adresse.fiche); return; }
      retour(); return;
    case "fermer-fiche": retour(); return;
    case "frise": if (!adresse.frise) aller("frise"); return;
    case "fermer-frise": retour(); return;
    case "recherche": ouvrirRecherche(); return;
    case "menu-tri":
      ouvrirMenu(el, TRIS_PAGE[ui.page].map(t => ({ nom: TRIS[t], coche: triDe(ui.page) === t })), i => {
        const t = reglages.trisPage || {};
        changerReglage("trisPage", { ...t, [ui.type]: { ...t[ui.type], [ui.page]: TRIS_PAGE[ui.page][i] } }); rendreOutils(); rendreContenu();
      });
      return;
    case "menu-tags": {
      const duType = [...medias.values()].filter(x => x.type === ui.type);
      const tags = [...new Set(duType.flatMap(x => x.tags))].sort((a, b) => a.localeCompare(b, "fr"));
      const genres = [...new Set(duType.flatMap(x => x.genres))].sort((a, b) => a.localeCompare(b, "fr"));
      const melange = !!reglages.melange?.[ui.type], choix = catsChoisies(ui.type);
      const items = [
        // Affichage : catégories à la suite (avec un titre chacune) ou tout mélangé (grisés et petits mots gardés)
        { titre: "Affichage" },
        { nom: "Catégories à la suite", cle: "x:suite", coche: !melange },
        { nom: "Tout mélangé", cle: "x:melange", coche: melange },
        // Catégories de la page « À voir / À jouer / À lire » (au moins une)
        { titre: `Page « ${MOTS[ui.type].avoir} »` },
        ...CATS_AVOIR(ui.type).map(c => ({ nom: c.titre, cle: "c:" + c.cle, coche: choix.includes(c.cle) })),
        { titre: "Filtres" },
        { nom: "Tout afficher", coche: !ui.filtres.size, cle: "" },
        { nom: "Favoris", cle: "f:", coche: ui.filtres.has("f:") },
        ...(tags.length ? [{ titre: "Mes tags" }] : []), ...tags.map(t => ({ nom: t, cle: "t:" + t, coche: ui.filtres.has("t:" + t) })),
        ...(genres.length ? [{ titre: "Genres" }] : []), ...genres.map(g => ({ nom: g, cle: "g:" + g, coche: ui.filtres.has("g:" + g) })),
        { titre: "Filtres (bêta)" }, ...Object.entries(FILTRES_BETA).filter(([, f]) => !f.jeux || ui.type === "jeu").map(([k, f]) => ({ nom: f.nom, cle: "b:" + k, coche: ui.filtres.has("b:" + k) }))];
      ouvrirMenu(el, items, i => {
        const c = items[i].cle;
        if (c.startsWith("x:")) {
          reglages.melange = { ...(reglages.melange || {}), [ui.type]: c === "x:melange" };
          changerReglage("melange", reglages.melange);
        } else if (c.startsWith("c:")) {
          const set = new Set(catsChoisies(ui.type)), k = c.slice(2);
          if (set.has(k)) { if (set.size > 1) set.delete(k); } else set.add(k);
          reglages.categories = { ...(reglages.categories || {}), [ui.type]: [...set] };
          changerReglage("categories", reglages.categories);
        } else if (!c) ui.filtres.clear();
        else if (ui.filtres.has(c)) ui.filtres.delete(c); else ui.filtres.add(c);
        rendreOutils(); rendreContenu();
        cascade(pageAffichee());
      }, { classe: "menu-long" });
      return;
    }
    // --- Fiche ---
    case "note-plustard": if (m) majFiche(m, x => { x.notePlusTard = !x.notePlusTard; if (x.notePlusTard) x.note = 0; }); return;
    case "menu-fiche": {
      if (!m) return;
      const choix = [
        { id: "modifier", html: `${ic("crayon", "s")}Modifier` },
        ...(TYPES_SAGA.includes(m.type) ? [{ id: "saga", html: `${ic("pile", "s")}Saga…` }] : []),
        { id: "supprimer", html: `${ic("poubelle", "s")}Supprimer`, danger: true }
      ];
      ouvrirMenu(el, choix, i => {
        const c = choix[i].id;
        if (c === "modifier") { if (adresse.fenetre === "ajout" && aj) garderRecherche(); location.replace("#modifier=" + m.id); }
        else if (c === "saga") setTimeout(() => ouvrirRangerSaga(m), 160);
        else {
          effacerMedias([m.id]);
          retour();
          afficherToast("Fiche supprimée", () => { ecrireMedia(m); rafraichir(); });
        }
      });
      return;
    }
    case "menu-statut":
      if (!m) return;
      ouvrirMenu(el, statutsDe(m.type).map(s => ({ html: `<i class="dot" style="background:var(--st-${s})"></i>${nomStatut(s, m.type)}`, coche: s === m.statut })), i => changerStatut(m, statutsDe(m.type)[i]));
      return;
    case "prio":
      if (!m) return;
      basculerPrio(m);
      return;
    case "coeur":
      if (!m) return;
      majFiche(m, x => { x.coeur = !x.coeur; });
      if (m.coeur) eclatsCoeur(document.querySelectorAll(".coeur-btn.on"));
      return;
    case "menu-rejouer":
      if (!m) return;
      ouvrirMenu(el, [
        { html: `${ic("x", "s")}Rien`, coche: !m.revoir && !m.infini },
        { html: `${ic("rejouer", "s")}<span>À rejouer<small>pour une vraie nouvelle partie</small></span>`, coche: m.revoir },
        { html: `${ic("infini", "s")}<span>Infini ∞<small>toujours bon pour une petite partie</small></span>`, coche: m.infini }
      ], i => {
        majFiche(m, x => { x.revoir = i === 1; x.infini = i === 2; });
        animer(document.querySelector(".pastille-rev .ic"), [{ transform: "scale(.6)" }, { transform: "scale(1.25)", offset: .55 }, { transform: "none" }], { duration: 380 });
      });
      return;
    case "revoir":
      if (!m) return;
      majFiche(m, x => { x.revoir = !x.revoir; });
      animer(document.querySelector(".pastille-rev .ic"), [{ transform: "rotate(0)" }, { transform: "rotate(-360deg)" }], { duration: 500, easing: DOUX });
      return;
    case "voir-aussi": {
      // Déplie / replie « Voir aussi » sous la fiche ; les suggestions ne sont cherchées qu'à l'ouverture
      if (!m) return;
      ui.vaOuvert = !ui.vaOuvert;
      el.classList.toggle("ouvert", ui.vaOuvert);
      el.setAttribute("aria-expanded", ui.vaOuvert);
      const zone = $("va");
      zone.hidden = !ui.vaOuvert;
      if (ui.vaOuvert) {
        chargerVoirAussi(m);
        zone.innerHTML = vaHTML(m);
        animer(zone, [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: DOUX });
        setTimeout(() => el.scrollIntoView({ block: "start", behavior: animOK() ? "smooth" : "auto" }), 60);
      }
      return;
    }
    case "saisons":
      if (!m) return;
      if (m.saisons.actif) majFiche(m, x => { x.saisons.actif = false; });
      else if (m.saisons.liste.length) majFiche(m, x => { x.saisons.actif = true; x.statut = statutSerie(x); });
      else chargerSaisons(m);   // 1re fois : saisons et images cherchées sur TVmaze
      return;
    case "saison-plus":
      if (m) majFiche(m, x => { const n = Math.max(0, ...x.saisons.liste.map(s => s.n)) + 1; x.saisons.liste.push({ n, statut: "avoir", note: 0, image: "", passages: [] }); x.statut = statutSerie(x); });
      return;
    case "saisons-tvmaze": if (m) chargerSaisons(m); return;
    case "ajout-passage":
      // Pop-up centré (la fiche ne se déroule plus)
      if (m) ouvrirPopDate(m);
      return;
    // --- Ajouter ---
    case "choisir-image": $("mo-fichier").click(); return;
    // --- Choisir l'affiche ---
    case "choisir-affiche": if (m) aller(adresseFiche(m.id) + "&affiche"); return;
    case "aff-fichier": $("aff-fichier").click(); return;
    case "aff-enlever": if (m && affChoix && affChoix.cible !== "affiche") appliquerImageJeu(m, affChoix.cible, {}); return;
    case "aff-google": if (m) ouvrirGoogleImages(m, affChoix?.id === m.id ? affChoix.cible : "boite"); return;
    case "aff-coller": if (m) collerAffiche(m, true, $("aff-lien")); return;
    case "aff-url-ok": {
      const url = lienValide($("aff-url").value);
      if (!url) { afficherToast("Adresse d'image invalide"); return; }
      if (m) appliquerAffiche(m, { image: url });
      return;
    }
    case "chercher-affiche": chercherAffiche(); return;
    case "enregistrer-modif": enregistrerModif(); return;
    // --- Réglages ---
    case "largeurs":
      changerReglage("largCote", null); changerReglage("largPanneau", null); changerReglage("colonnes", {});
      appliquerTailles(); rendreContenu();
      afficherToast("Largeurs remises comme au départ");
      return;
    case "ajout-support":
      donnees.supports.push("Nouveau"); sauverDonnees(); ouvrirSupports();
      { const champs = document.querySelectorAll("[data-sup]"); champs[champs.length - 1]?.select(); }
      return;
  }

  if (d.note && m) {
    const n = +d.note === m.note ? 0 : +d.note;   // retoucher la même étoile l'enlève
    majFiche(m, x => { x.note = n; x.notePlusTard = false; });
    document.querySelectorAll(".note .et.on").forEach((s, i) => animer(s, [{ transform: "scale(1)" }, { transform: "scale(1.4)", offset: .45 }, { transform: "scale(1)" }], { duration: 360, delay: i * 45 }));
    return;
  }
  if (el.closest(".per")) { clicPeriode(el, d); return; }
  // --- Mode Trier ---
  if (tri) {
    const mt = ficheTri();
    // Un seul type à la fois : toucher « Jeux » garde seulement les jeux
    if (d.triType) { tri.types = new Set([d.triType]); majTri(); vibrer(); return; }
    if (d.triChamp) { if (tri.champs.has(d.triChamp)) { if (tri.champs.size > 1) tri.champs.delete(d.triChamp); } else tri.champs.add(d.triChamp); majTri(); return; }
    // Onglets Compléter / Découvrir, et mode Découvrir
    if (d.triMode) { tri.mode = d.triMode; tri.etape = "choix"; if (d.triMode === "enfance") enf = null; majTri(); return; }
    // Mode Enfance ?
    if (d.enf) { actionEnf(d.enf === "ado"); return; }
    if (d.action === "enf-retour") { retourEnf(); return; }
    if (d.decCat) {
      const cats = catsDec();
      if (cats.has(d.decCat)) { if (cats.size > 1) cats.delete(d.decCat); } else cats.add(d.decCat);
      changerReglage("decCats", [...cats]); majTri(); return;
    }
    if (d.action === "dec-go") { lancerDecouvrir(); return; }
    if (d.action === "dec-encore") { tri.etape = "choix"; majTri(); return; }
    if (d.dec) { actionDec(d.dec); return; }
    if (d.action === "dec-va") { basculerVaDec(); return; }
    if (d.action === "dec-retour") { retourDec(); return; }
    // Mode Vérifier
    if (d.action === "ver-coller") { const t = $("ver-texte")?.value || ""; if (t.trim()) collerListeVer(t); return; }
    if (d.action === "ver-go") { lancerVerifier(); return; }
    if (d.action === "ver-encore") { tri.etape = "choix"; majTri(); return; }
    if (d.ver) { actionVer(d.ver === "oui"); return; }
    if (d.action === "ver-retour") { retourVer(); return; }
    if (d.action === "ver-fiche") { const m = ficheVer(); if (m) { tri.reprendre = true; aller(adresseFiche(m.id)); } return; }
    // Affiche de la carte : enlever / choisir une autre
    if (d.action === "dec-aff-suppr") { changerAffDec(""); return; }
    if (d.action === "dec-aff-modif") { ouvrirAffDec(); return; }
    if (d.action === "dec-aff-fermer") { dec.affOuvert = false; majCarteDec(); return; }
    if (d.decAff !== undefined) { const u = dec.affiches.get(cleFilm(filmDec() || {}))?.[+d.decAff]; if (u) changerAffDec(u); return; }
    if (d.action === "dec-aff-google") { const f = filmDec(); if (f) ouvrirGoogleImages({ type: "film", titre: f.titre, annee: f.annee }); return; }
    if (d.action === "dec-aff-coller") { collerAffDec(); return; }
    if (d.action === "dec-aff-url") { const u = lienValide($("dec-url")?.value); if (u) changerAffDec(u); else afficherToast("Adresse d'image invalide"); return; }
    if (d.decVaOnglet) { dec.vaOnglet = d.decVaOnglet; majVaDec(); return; }
    if (d.statut && d.decVaRes !== undefined) { const r = dec?.va?.[dec.vaOnglet]?.[+d.decVaRes]; if (r) ajouterAvecStatut(r, "film", d.statut, el); return; }
    if (d.action === "tri-go") { Object.assign(tri, { ids: candidatsTri().map(x => x.id), i: 0, faites: 0, etats: {}, per: etatPeriode(), perOuvert: false, pop: "", vuDate: "", etape: "cartes" }); majTri(); return; }
    if (d.action === "tri-encore") { tri.etape = "choix"; majTri(); return; }
    if (d.action === "tri-precedent") { if (tri.i > 0) avancerTri(-1); return; }
    if (d.action === "tri-suivant") { avancerTri(1, mt && !aCompleter(mt, tri.champs).length); return; }
    if (mt) {
      if (d.triNote) {
        const n = +d.triNote === mt.note ? 0 : +d.triNote;
        majFicheTri(mt, x => { x.note = n; x.notePlusTard = false; });
        // les étoiles allumées rebondissent l'une après l'autre
        document.querySelectorAll("#tri-carte .note .et.on").forEach((e, i) => animer(e, [{ transform: "scale(1)" }, { transform: "scale(1.45)", offset: .45 }, { transform: "scale(1)" }], { duration: 360, delay: i * 45 }));
        vibrer("etoile"); return;
      }
      // Date : rouvrir la grille pour modifier la dernière date, en ajouter une autre, ou refermer
      if (d.action === "tri-date-modif") { const k = mt.passages.length - 1, x = mt.passages.indexOf(tri.vuDate) >= 0 ? mt.passages.indexOf(tri.vuDate) : k; Object.assign(tri, { per: etatPeriode(mt.passages[x], x), perOuvert: true }); majTri(); return; }
      if (d.action === "tri-date-plus") { Object.assign(tri, { per: etatPeriode(), perOuvert: true }); majTri(); return; }
      if (d.action === "tri-date-fermer") { Object.assign(tri, { per: etatPeriode(), perOuvert: false }); majTri(); return; }
      if (d.action === "tri-noteq") { majFicheTri(mt, x => { x.notePlusTard = !x.notePlusTard; if (x.notePlusTard) x.note = 0; }); vibrer("pas"); return; }
      // Toucher l'affiche ou le titre : ouvre la fiche (on revient à la même carte en la fermant)
      if (d.action === "tri-fiche") { tri.reprendre = true; aller(adresseFiche(mt.id)); return; }
      if (d.action === "tri-coeur") { majFicheTri(mt, x => { x.coeur = !x.coeur; }); return; }
      // « À revoir / À rejouer / À relire » (pour un jeu, enlève « Infini »)
      if (d.action === "tri-revoir") { majFicheTri(mt, x => { x.revoir = !x.revoir; if (x.revoir) x.infini = false; }); return; }
      if (d.triAff !== undefined) { const u = tri.affiches.get(mt.id)?.[+d.triAff]; if (u) { appliquerAffiche(mt, { image: u }, false); majFicheTri(mt, () => {}); } return; }
      if (d.action === "tri-google") { ouvrirGoogleImages(mt); return; }
      if (d.action === "tri-coller") { collerAffiche(mt, false, $("tri-lien")).then(() => { if (mt.image) majFicheTri(mt, () => {}); }); return; }
      if (d.action === "tri-fichier") { $("tri-fichier").click(); return; }
      if (d.action === "tri-url-ok") { const u = lienValide($("tri-url").value); if (u) { appliquerAffiche(mt, { image: u }, false); majFicheTri(mt, () => {}); } else afficherToast("Adresse d'image invalide"); return; }
      if (d.triSupprTag) { majFicheTri(mt, x => { x.tags = x.tags.filter(t => t !== d.triSupprTag); }); return; }
    }
  }
  // Pastilles de catégories de la page « À voir » : on en garde au moins une
  if (d.affCible && affChoix && m) { affChoix.cible = d.affCible; majGrilleAffiches(m, false); return; }
  if (d.aff !== undefined && affChoix && m) { const a = affChoix.liste[+d.aff]; if (a) appliquerAffiche(m, { image: a.image }); return; }
  if (d.moRes !== undefined && brouillon?.affiches) {
    const r = brouillon.affiches[+d.moRes];
    $("mo-image").value = r.image;
    delete brouillon.miniatureChoisie;
    $("mo-apercu").innerHTML = vignette({ titre: $("mo-titre").value, image: r.image, miniature: "" }, "mo-aff");
    document.querySelectorAll(".mo-choix").forEach(b => b.classList.toggle("on", b === el));
    return;
  }
  if (d.passage !== undefined && m) {
    const k = +d.passage, date = m.passages[k];
    ouvrirMenu(el, [{ html: `${ic("crayon", "s")}Modifier` }, { html: `${ic("poubelle", "s")}Enlever ${echapper(texteDate(date))}`, danger: true }], i => {
      if (i === 0) { ouvrirPopDate(m, { passage: date, remplace: k }); return; }
      majFiche(m, x => { x.passages = x.passages.filter((_, j) => j !== k); });
      afficherToast("Date enlevée", () => majFiche(m, x => { x.passages = trierPassages([...x.passages, date]); }));
    });
    return;
  }
  // Saisons d'une série : note, statut, image / dates / suppression
  if (d.saisonNote && m) { const [n, i] = d.saisonNote.split(":").map(Number); majSaison(m, n, s => { s.note = i === s.note ? 0 : i; }); vibrer("etoile"); return; }
  if (d.saisonStatut && m) {
    const n = +d.saisonStatut, s0 = m.saisons.liste.find(x => x.n === n);
    ouvrirMenu(el, STATUTS_SAISON.map(st => ({ html: `<i class="dot b-${st}"></i>${NOMS_SAISON[st]}`, coche: s0?.statut === st })),
      k => majSaison(m, n, s => { s.statut = STATUTS_SAISON[k]; }));
    return;
  }
  if (d.saisonMenu && m) {
    const n = +d.saisonMenu, s0 = m.saisons.liste.find(x => x.n === n);
    if (!s0) return;
    const choix = [
      { titre: `Saison ${n}` },
      { id: "date", html: `${ic("calendrier", "s")}Ajouter une date` },
      ...(s0.passages.length ? [{ id: "sans-date", html: `${ic("x", "s")}Enlever les dates` }] : []),
      { id: "google", html: `${ic("cherche", "s")}Image : chercher sur Google` },
      { id: "image", html: `${ic("lien", "s")}Image : coller un lien…` },
      ...(s0.image ? [{ id: "image-serie", html: `${ic("photo", "s")}Image de la série` }] : []),
      { id: "suppr", html: `${ic("poubelle", "s")}Supprimer la saison`, danger: true }
    ];
    ouvrirMenu(el, choix, i => {
      const c = choix[i]?.id;
      if (c === "date") ouvrirPopDate(m, { saison: n });
      else if (c === "sans-date") majSaison(m, n, s => { s.passages = []; });
      else if (c === "google") ouvrirGoogleImages(m, "", n);
      else if (c === "image") demander(`Image de la saison ${n}`, "", { aide: "Adresse de l'image (https://…)", coller: true }).then(texte => {
        const u = lienValide(texte || ""), f = medias.get(m.id);
        if (u && f) majSaison(f, n, s => { s.image = u; }); else if (texte) afficherToast("Adresse d'image non valide", null, "", true);
      });
      else if (c === "image-serie") majSaison(m, n, s => { s.image = ""; });
      else if (c === "suppr") {
        const avant = structuredClone(m.saisons);
        majFiche(m, x => { x.saisons.liste = x.saisons.liste.filter(s => s.n !== n); if (!x.saisons.liste.length) x.saisons.actif = false; if (suiviSaisons(x)) x.statut = statutSerie(x); });
        afficherToast(`Saison ${n} supprimée`, () => majFiche(m, x => { x.saisons = avant; if (suiviSaisons(x)) x.statut = statutSerie(x); }));
      }
    }, { classe: "menu-long" });
    return;
  }
  if (d.supprTag && m) { majFiche(m, x => { x.tags = x.tags.filter(t => t !== d.supprTag); }); return; }
  // Chercher / Ajouter
  if (d.ajOnglet) { changerOngletAjout(d.ajOnglet); return; }
  if (d.ajType && aj) {
    if (aj.onglet === "mien") { aj.typeMien = d.ajType; majAjout(); } else { aj.type = d.ajType; lancerRecherche(); }
    return;
  }
  if (d.statut && d.ajManuel !== undefined && aj) {
    const t = aj.texte.trim(); if (t) ajouterAvecStatut({ titre: t }, aj.type, d.statut, el);
    return;
  }
  if (d.statut && d.ajRes !== undefined && aj) {
    const r = aj.resultats[+d.ajRes]; if (r) ajouterAvecStatut(r, aj.type, d.statut, el);
    return;
  }
  if (d.statut && d.vaRes !== undefined) {
    const v = vaCache.get(adresse.fiche), m2 = ficheOuverte();
    const r = v && m2 && v[ui.vaOnglet]?.[+d.vaRes];
    if (r) ajouterAvecStatut(r, m2.type, d.statut, el);
    return;
  }
  if (d.va) { ui.vaOnglet = d.va; majVoirAussi(); return; }
  // Réglages
  if (d.accent && el.closest(".accents")) {
    changerReglage("accent", d.accent); document.documentElement.dataset.accent = d.accent;
    document.querySelectorAll(".pastille-acc").forEach(b => b.setAttribute("aria-pressed", b === el));
    return;
  }
  if (d.supprSup !== undefined) {
    const i = +d.supprSup, nom = donnees.supports[i];
    donnees.supports.splice(i, 1); sauverDonnees(); ouvrirSupports();
    afficherToast(`« ${nom} » supprimé`, () => { donnees.supports.splice(i, 0, nom); sauverDonnees(); if (adresse.fenetre === "supports") ouvrirSupports(); });
    return;
  }
  // Tableau (PC) : clic sur une case = la modifier
  if (el.matches("td[data-col]")) { cliqueCase(el); return; }
});

// Petit effet : éclats autour du cœur
function eclatsCoeur(boutons) {
  if (!animOK()) return;
  boutons.forEach(b => {
    animer(b, [{ transform: "scale(.6)" }, { transform: "scale(1.3)", offset: .55 }, { transform: "none" }], { duration: 420, easing: "ease-out" });
    for (let k = 0; k < 6; k++) {
      const p = document.createElement("i"); p.className = "eclat"; b.appendChild(p);
      const a = k * Math.PI / 3;
      const an = animer(p, [{ transform: "translate(0,0) scale(1)", opacity: 1 }, { transform: `translate(${Math.cos(a) * 20}px,${Math.sin(a) * 20}px) scale(.3)`, opacity: 0 }], { duration: 460, easing: "cubic-bezier(.2,.8,.3,1)" });
      setTimeout(() => p.remove(), 520);
    }
  });
}

// Saisie : recherche, ajout, fiche (tags, avis, support), supports, nouveau titre du tableau
let minuteurAvis = null;
document.addEventListener("input", e => {
  const t = e.target;
  // Sagas : recherches (choix de saga d'une fiche, Réglages › Sagas, ajout de titres)
  if (t.id === "rs-cherche") { const m = medias.get(t.dataset.pour); if (m) $("rs-liste").innerHTML = listeRangerHTML(m, t.value); return; }
  if (t.id === "sagas-cherche") { $("sagas-liste").innerHTML = listeSagasHTML(ui.sagasType, t.value); return; }
  if (t.id === "as-cherche") { const s = sagaPar(ajoutSaga?.id); if (s) $("as-liste").innerHTML = listeAjoutHTML(s, t.value); return; }
  // Cases De / À d'une période : on garde la saisie (pour ne rien perdre si le formulaire est redessiné)
  if (t.dataset.perTexte !== undefined) { saisiePeriode(t); return; }
  // Mode Trier : l'avis est gardé tout de suite (sans redessiner la carte), enregistré après une petite pause
  if (t.dataset.triAvis !== undefined) {
    const mt = ficheTri(); if (!mt) return;
    const id = mt.id, texte = t.value;
    mt.avis = texte;
    clearTimeout(minuteurAvis);
    // (on relit la fiche à ce moment-là : une note donnée entre-temps n'est pas écrasée)
    minuteurAvis = setTimeout(() => { const x = medias.get(id); if (x) { x.avis = texte; ecrireMedia(x); rendreContenu(); avisEnregistre(); } }, 700);
    return;
  }
  if (t.id === "recherche-pc") { ui.recherche = t.value; rendreContenu(); return; }
  // Curseurs Texte / Jaquettes (PC) : l'écran change pendant qu'on fait glisser
  if (t.dataset.curseur) {
    changerReglage(t.dataset.curseur, +t.value);
    t.nextElementSibling.textContent = Math.round(+t.value * 100) + " %";
    appliquerTailles();
    return;
  }
  if (t.id === "aj-texte" && aj) { aj.texte = t.value; if (aj.onglet === "mien") majAjout(); else lancerRecherche(); return; }
  if (t.dataset.champ === "avis") {
    const m = ficheOuverte(); if (!m) return;
    clearTimeout(minuteurAvis);
    minuteurAvis = setTimeout(() => { m.avis = t.value; ecrireMedia(m); }, 600);
    return;
  }
  if (t.id === "mo-image") {
    const url = lienValide(t.value);
    delete brouillon.miniatureChoisie;
    $("mo-apercu").innerHTML = vignette({ titre: $("mo-titre").value || brouillon.titre, image: url, miniature: "" }, "mo-aff");
  }
});
document.addEventListener("change", async e => {
  const t = e.target, m = ficheOuverte();
  // Tableau : une liste déroulante enregistre dès qu'on change le choix
  if (caseEnCours && t.tagName === "SELECT" && t.parentElement === caseEnCours.td) { validerCase(); return; }
  if (t.dataset.champ === "support" && m) {
    if (t.value !== "__autre") { majFiche(m, x => { x.support = t.value; }); return; }
    demander("Nouveau support", "", { aide: "ex. Crunchyroll, Game Pass…" }).then(v => {
      const f = medias.get(m.id);
      if (!v || !f) { rendreFiche(); return; }   // annulé : on garde le support actuel (audit B4)
      if (!donnees.supports.includes(v)) { donnees.supports.push(v); sauverDonnees(); }
      majFiche(f, x => { x.support = v; });
    });
    return;
  }
  if (t.dataset.champ === "tag" && m) { ajouterTag(m, t.value); return; }
  if (t.dataset.champ === "avis" && m) { clearTimeout(minuteurAvis); m.avis = t.value; ecrireMedia(m); return; }
  if (t.dataset.sup !== undefined) {
    const v = t.value.trim();
    if (v) { donnees.supports[+t.dataset.sup] = v; sauverDonnees(); }
    return;
  }
  if (t.id === "saga-fichier") {
    const s = sagaPar(t.dataset.saga), f = t.files[0];
    if (!s || !f) return;
    try { poserCouv(s, { miniature: await reduireFichier(f) }); }
    catch (err) { afficherToast("Image illisible"); }
    return;
  }
  if (t.id === "tri-fichier") {
    const f = t.files[0]; t.value = "";
    const mt = ficheTri();
    if (!f || !mt) return;
    try { appliquerAffiche(mt, { miniature: await reduireFichier(f) }, false); majFicheTri(mt, () => {}); }
    catch (err) { afficherToast("Image illisible"); }
    return;
  }
  if (t.dataset.triTag !== undefined) { const mt = ficheTri(); const v = t.value.trim(); if (mt && v && !mt.tags.includes(v)) majFicheTri(mt, x => { x.tags = [...x.tags, v]; }); return; }
  if (t.id === "aff-fichier") {
    const f = t.files[0]; t.value = "";
    if (!f || !m) return;
    try { appliquerAffiche(m, { miniature: await reduireFichier(f) }); }
    catch (err) { afficherToast("Image illisible"); }
    return;
  }
  if (t.id === "mo-fichier") {
    const f = t.files[0]; t.value = "";
    if (!f) return;
    try {
      brouillon.miniatureChoisie = await reduireFichier(f);
      $("mo-image").value = "";
      $("mo-apercu").innerHTML = vignette({ titre: brouillon.titre, miniature: brouillon.miniatureChoisie, image: "" }, "mo-aff");
    } catch (err) { afficherToast("Image illisible"); }
    return;
  }
  if (t.id === "fichier-import") { importerExcel(t); return; }
});
function ajouterTag(m, valeur) {
  const v = String(valeur || "").trim().slice(0, 40);
  if (!v || m.tags.includes(v)) return;
  majFiche(m, x => { x.tags = [...x.tags, v]; });
  document.querySelector('[data-champ="tag"]')?.focus();
}

// Tableau (PC) : modifier directement dans les cases
let caseEnCours = null;
function cliqueCase(td) {
  const id = td.closest("tr").dataset.id, m = medias.get(id), col = td.dataset.col;
  if (!m) return;
  if (col === "vg" || col === "vu") { aller(adresseFiche(id)); return; }
  if (col === "prio") { if (prioPossible(m)) basculerPrio(m); return; }
  if (col === "coeur") { m.coeur = !m.coeur; ecrireMedia(m); td.classList.toggle("on", m.coeur); if (m.coeur) eclatsCoeur([td]); rendreFiche({ doux: true }); return; }
  if (caseEnCours?.td === td) return;
  validerCase();
  tableauEnEdition = true;
  let champ;
  if (col === "statut") champ = `<select>${statutsDe(m.type).map(s => `<option value="${s}" ${s === m.statut ? "selected" : ""}>${nomStatut(s, m.type)}</option>`).join("")}</select>`;
  else if (col === "note") champ = `<select>${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}" ${n === m.note ? "selected" : ""}>${n ? "★".repeat(n) : "—"}</option>`).join("")}</select>`;
  else if (col === "support") champ = `<select><option value="">—</option>${[...new Set([...donnees.supports, m.support].filter(Boolean))].map(s => `<option ${s === m.support ? "selected" : ""}>${echapper(s)}</option>`).join("")}</select>`;
  else champ = `<input value="${echapper(col === "titre" ? m.titre : col === "annee" ? (m.annee || "") : m.tags.join(", "))}" ${col === "annee" ? 'type="number"' : ""} autocomplete="off">`;
  caseEnCours = { td, id, col, html: td.innerHTML };
  td.classList.add("edit");
  td.innerHTML = champ;
  const c = td.firstChild; c.focus(); c.select?.();
}
function validerCase(annuler = false) {
  if (!caseEnCours) return;
  const { td, id, col, html } = caseEnCours;
  caseEnCours = null;
  const m = medias.get(id), c = td.firstChild;
  if (m && !annuler && c) {
    const v = c.value;
    if (col === "titre" && v.trim()) m.titre = v.trim();
    if (col === "annee") { const a = m.annee; m.annee = +v > 0 ? Math.round(+v) : null; accorderAnnee(m, a); }
    // Statut : même chemin que la fiche (séries suivies par saison comprises, sinon le statut était recalculé — audit B13)
    if (col === "statut") { if (STATUTS.includes(v) && v !== m.statut) changerStatut(m, v); }
    else {
      if (col === "note" && +v >= 0 && +v <= 5) m.note = +v;
      if (col === "support") m.support = v;
      if (col === "tags") m.tags = [...new Set(v.split(",").map(x => x.trim()).filter(Boolean))];
      ecrireMedia(m);
    }
  }
  tableauEnEdition = false;
  td.classList.remove("edit");
  if (annuler) td.innerHTML = html;
  setTimeout(() => { if (!caseEnCours) { rendreTableau(); rendreFiche({ doux: true }); } }, 0);
}
document.addEventListener("focusout", e => {
  if (caseEnCours && e.target.parentElement === caseEnCours.td) setTimeout(() => { if (caseEnCours && !caseEnCours.td.contains(document.activeElement)) validerCase(); }, 0);
});

// Clavier : Ctrl+K ouvre Chercher / Ajouter, Échap ferme, flèches pour passer d'une fiche à l'autre (PC)
document.addEventListener("keydown", e => {
  const t = e.target;
  // Un pop-up de date est ouvert : Échap le ferme, le reste du clavier ne touche pas à ce qu'il y a dessous
  if (pops.length && !t.closest?.(".pop-voile")) { if (e.key === "Escape") { e.preventDefault(); fermerPop(pops[pops.length - 1]); } return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    // Fenêtre déjà ouverte : on revient dans sa case ; une autre fenêtre (Modifier, Réglages…) : on n'y touche pas
    if ($("aj-texte")) { $("aj-texte").focus(); $("aj-texte").select(); }
    else if (pret() && !demandeOuverte && $("voile2").hidden && ($("voile").hidden || $("voile").dataset.quoi === "fiche")) ouvrirRecherche();
    return;
  }
  if (t.dataset?.perTexte !== undefined && e.key === "Enter") { e.preventDefault(); validerPeriode(t.dataset.ou); return; }
  if (caseEnCours) {
    if (e.key === "Enter") { e.preventDefault(); validerCase(); }
    else if (e.key === "Escape") { e.preventDefault(); validerCase(true); }
    else if (e.key === "Tab") {
      e.preventDefault();
      const { td } = caseEnCours, tr = td.closest("tr");
      const cases = [...tr.querySelectorAll("td[data-col]")].filter(c => ["titre", "annee", "statut", "note", "support", "tags"].includes(c.dataset.col));
      const suivante = cases[(cases.indexOf(td) + (e.shiftKey ? -1 : 1) + cases.length) % cases.length];
      validerCase();
      setTimeout(() => { const n = document.querySelector(`tr[data-id="${tr.dataset.id}"] td[data-col="${suivante.dataset.col}"]`); if (n) cliqueCase(n); }, 10);
    }
    return;
  }
  if (t.id === "tab-nouveau" && e.key === "Enter") {
    const titre = t.value.trim(); if (!titre) return;
    const statut = ["avoir", "encours", "fini"][ui.page];
    choixDateStatut(titre, ui.type, statut).then(choix => {
      if (!choix) { $("tab-nouveau")?.focus(); return; }
      const f = creerFiche({ titre }, ui.type, statut);
      rendreTableau(); $("tab-nouveau")?.focus();
      apresChoixDate(f, statut, choix);
    });
    return;
  }
  if (t.dataset?.triTag !== undefined && e.key === "Enter") { e.preventDefault(); t.blur(); return; }   // (la case enregistre en perdant le focus)
  if (t.dataset?.champ === "tag" && e.key === "Enter") { e.preventDefault(); const m = ficheOuverte(); if (m) ajouterTag(m, t.value); return; }
  if (e.key === "Escape") {
    if (menu) { fermerMenu(); return; }
    if (adresse.fenetre || adresse.fiche) { retour(); return; }
  }
  if (/INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
  // PC : flèches haut / bas = fiche précédente / suivante (plus de note au clavier : trop facile à toucher par erreur)
  if (estPC() && adresse.fiche && adresse.fenetre !== "ajout" && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    const liste = contenuPage(ui.page).tous;
    const i = liste.findIndex(x => x.id === adresse.fiche);
    const n = liste[i + (e.key === "ArrowDown" ? 1 : -1)];
    if (n) { e.preventDefault(); location.replace("#" + adresseFiche(n.id)); setTimeout(() => document.querySelector(`[data-fiche="${n.id}"]`)?.scrollIntoView({ block: "nearest" }), 30); }
    return;
  }
});

$("btn-connexion").addEventListener("click", seConnecter);
$("fab").addEventListener("click", () => {
  animer($("fab"), [{ transform: "scale(.88)" }, { transform: "scale(1.06)", offset: .6 }, { transform: "none" }], { duration: 360, easing: "ease-out" });
  ouvrirRecherche();
});
addEventListener("resize", () => { poserPlaquetteOnglets(); poserPastilleVues(); poserTraitStatut(); });

// ---------- 10. Excel ----------
// Feuille « Médias » (une ligne par fiche, avec une miniature de l'affiche) et feuille « Supports ».
const COLONNES = [
  // Colonnes « image » : la vraie image dans la case (petite copie) ; le lien est dans « Image… » plus loin
  { header: "Affiche", key: "affiche", width: 7, img: "affiche", sauf: ["jeu"] },
  { header: "Boîte", key: "boite", width: 7, img: "boite", seul: ["jeu"] }, { header: "Cartouche", key: "cart", width: 7, img: "cart", seul: ["jeu"] },
  { header: "Titre", key: "titre", width: 36 }, { header: "Année", key: "annee", width: 8 }, { header: "Sortie", key: "sortie", width: 28, sauf: ["livre"] },
  { header: "Créateur", key: "createur", width: 24 }, { header: "Statut", key: "statut", width: 12 },
  { header: "À revoir", key: "revoir", width: 9 }, { header: "Infini", key: "infini", width: 7, seul: ["jeu"] }, { header: "Note", key: "note", width: 7 }, { header: "Note plus tard", key: "notePlusTard", width: 13 },
  { header: "Coup de cœur", key: "coeur", width: 12 }, { header: "Priorité", key: "prio", width: 9 }, { header: "Vu", key: "vu", width: 26 },
  { header: "Support", key: "support", width: 14, seul: ["jeu"] },
  { header: "Genres", key: "genres", width: 24 }, { header: "Tags", key: "tags", width: 20 },
  { header: "Saga", key: "saga", width: 22, seul: ["livre", "film", "jeu", "court"] }, { header: "Tome", key: "tome", width: 6, seul: ["livre", "film", "jeu", "court"] },
  { header: "Saisons", key: "saisons", width: 16, seul: ["serie"] }, { header: "Avis", key: "avis", width: 40 },
  { header: "Image", key: "image", width: 30, sauf: ["jeu"] }, { header: "Image boîte", key: "imgBoite", width: 30, seul: ["jeu"] }, { header: "Image cartouche", key: "imgCart", width: 30, seul: ["jeu"] }, { header: "Image fiche", key: "imgFiche", width: 30, seul: ["jeu"] },
  { header: "Affiche choisie", key: "afficheChoisie", width: 14, sauf: ["jeu"] }, { header: "À vérifier", key: "aVerifier", width: 10 },
  { header: "Ajouté le", key: "ajoute", width: 12 }
];
// Une feuille par type (v0.15) : Jeux, Films, Séries, Livres, Courts — chacune avec seulement ses colonnes utiles.
// Jeux (v0.16) : pas d'affiche, mais la boîte et la cartouche (jeu PC : affiche et icône).
const nomFeuille = t => t.court || t.nom;
const colsDe = type => COLONNES.filter(c => (!c.seul || c.seul.includes(type)) && !(c.sauf || []).includes(type));
const colonnesDe = type => colsDe(type).map(({ seul, sauf, img, ...c }) => c);
// Petite copie gardée dans la fiche pour chaque colonne image
const copieDe = (m, img) => img === "affiche" ? m.miniature : m.imgs?.[img]?.miniature || "";
// Image d'une case Excel → adresse « data: » (trop grosse : ignorée, la fiche Firebase ne doit pas dépasser 1 Mo)
function versDataURL(x) {
  const ext = String(x.extension || "jpeg").replace("jpg", "jpeg");
  let b64 = x.base64 ? String(x.base64).replace(/^data:[^,]*,/, "") : "";
  if (!b64 && x.buffer) {
    const u8 = x.buffer instanceof Uint8Array ? x.buffer : new Uint8Array(x.buffer);
    let s = ""; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
    b64 = btoa(s);
  }
  return b64 && b64.length < 300000 ? `data:image/${ext};base64,${b64}` : "";
}
// Comme lireFeuille, mais garde aussi les images posées dans les cases : l._img("Boîte") → adresse « data: »
function lireFeuilleImages(classeur, ws, type) {
  if (!ws) return [];
  const entetes = [], images = new Map();
  ws.getRow(1).eachCell((c, i) => { entetes[i] = String(c.text).trim(); });
  for (const im of ws.getImages?.() || []) {
    const tl = im.range?.tl; if (!tl) continue;
    const cle = `${Math.floor(tl.nativeRow ?? tl.row) + 1}:${Math.floor(tl.nativeCol ?? tl.col) + 1}`;
    if (!images.has(cle)) { const d = versDataURL(classeur.getImage(+im.imageId) || {}); if (d) images.set(cle, d); }
  }
  const lignes = [];
  ws.eachRow((rang, n) => {
    if (n === 1) return;
    const o = { Type: type };
    entetes.forEach((h, i) => { if (h) o[h] = String(rang.getCell(i).text ?? "").trim(); });
    Object.defineProperty(o, "_img", { value: h => images.get(`${n}:${entetes.indexOf(h)}`) || "" });
    lignes.push(o);
  });
  return lignes;
}
const COLONNES_SAGAS = [
  { header: "Saga", key: "nom", width: 30 }, { header: "Type", key: "type", width: 8 }, { header: "Note", key: "note", width: 7 }, { header: "Ordre", key: "ordre", width: 14 }, { header: "Image", key: "image", width: 40 }
];
const COLONNES_SAISONS = [
  { header: "Série", key: "serie", width: 30 }, { header: "Année", key: "annee", width: 8 }, { header: "Saison", key: "n", width: 8 },
  { header: "Statut", key: "statut", width: 10 }, { header: "Note", key: "note", width: 7 }, { header: "Vu", key: "vu", width: 26 }, { header: "Image", key: "image", width: 40 }
];
const COLONNES_REJETES = [
  { header: "Type", key: "type", width: 8 }, { header: "Titre", key: "titre", width: 40 }, { header: "Année", key: "annee", width: 8 },
  { header: "Catégorie", key: "cat", width: 32 }, { header: "Rejeté le", key: "date", width: 12 }
];
const ouiNon = v => v ? "Oui" : "";
const dateCourte = ms => ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : "";
async function exporterExcel() {
  try {
    const ExcelJS = await chargerExcelJS();
    const classeur = new ExcelJS.Workbook();
    classeur.creator = "Médiathèque";
    const liste = [...medias.values()].sort((a, b) => STATUTS.indexOf(a.statut) - STATUTS.indexOf(b.statut) || a.titre.localeCompare(b.titre, "fr"));
    for (const t of TYPES) {
      const duType = liste.filter(m => m.type === t.id);
      const ws = ajouterFeuille(classeur, nomFeuille(t), colonnesDe(t.id), duType.map(m => ({
        affiche: "", titre: m.titre, annee: m.annee || "", createur: m.createur,
        sortie: m.sortie ? texteBout(lireBout(m.sortie), false) + (m.sortieMain ? " (à la main)" : m.sortieFr ? "" : ` (${horsFrance(m.type)})`) : "",
        statut: nomStatut(m.statut, m.type), revoir: ouiNon(m.revoir), infini: ouiNon(m.infini), note: m.note || "", notePlusTard: ouiNon(m.notePlusTard), coeur: ouiNon(m.coeur), prio: ouiNon(m.prio),
        vu: m.passages.map(p => texteDate(p)).join(" ; "), support: m.support,
        genres: m.genres.join(", "), tags: m.tags.join(", "),
        saga: sagaPar(m.saga)?.nom || "", tome: sagaPar(m.saga) ? numeroDans(sagaPar(m.saga), m) : "",
        saisons: suiviSaisons(m) ? resumeSaisons(m) : "", avis: m.avis,
        image: m.image, imgBoite: m.imgs.boite.image, imgCart: m.imgs.cart.image, imgFiche: m.imgs.fiche.image, afficheChoisie: ouiNon(m.afficheChoisie), aVerifier: ouiNon(m.aVerifier), ajoute: dateCourte(m.cree)
      })));
      // Vraies images dans les colonnes image (affiche ; jeux : boîte et cartouche)
      colsDe(t.id).forEach((c, col) => {
        if (!c.img) return;
        duType.forEach((m, i) => {
          const d = copieDe(m, c.img), ext = /^data:image\/(png|gif)/.exec(d)?.[1] || "jpeg";
          if (!d) return;
          const id = classeur.addImage({ base64: d, extension: ext });
          ws.getRow(i + 2).height = 40;
          ws.addImage(id, { tl: { col: col + 0.15, row: i + 1.08 }, ext: { width: 34, height: 51 } });
        });
      });
      ws.getColumn("avis").alignment = { wrapText: true, vertical: "middle" };
    }
    ajouterFeuille(classeur, "Supports", [{ header: "Support", key: "s", width: 22 }], donnees.supports.map(s => ({ s })));
    // « Pas intéressé » (mode Découvrir) : invisibles dans l'appli, mais gardés ici
    ajouterFeuille(classeur, "Pas intéressés", COLONNES_REJETES, donnees.rejetes.map(r => ({
      type: typeDe(r.type).un, titre: r.titre, annee: r.annee || "", cat: CATEGORIES.find(c => c.id === r.cat)?.nom || r.cat, date: r.date
    })));
    // Sagas (leur note et leur affiche à elles) et saisons des séries suivies saison par saison
    ajouterFeuille(classeur, "Sagas", COLONNES_SAGAS, donnees.sagas.map(s => ({ nom: s.nom, type: typeDe(s.type).un, note: s.note || "", ordre: s.ordre === "manuel" ? "Manuel" : "Chronologique", image: s.image })));
    ajouterFeuille(classeur, "Saisons", COLONNES_SAISONS, liste.filter(suiviSaisons).flatMap(m => m.saisons.liste.map(s => ({
      serie: m.titre, annee: m.annee || "", n: s.n, statut: NOMS_SAISON[s.statut], note: s.note || "", vu: s.passages.map(p => texteDate(p)).join(" ; "), image: s.image
    }))));
    await telechargerClasseur(classeur, NOM_APPLI);
    return true;
  } catch (err) { afficherToast("Export impossible : " + err.message); return false; }
}
async function importerExcel(champ) {
  const fichier = champ.files[0];
  champ.value = "";
  if (!fichier) return;
  // Hors ligne, les envois attendus ne finiraient jamais : on refuse plutôt que de laisser l'import à moitié
  if (!MODE_DEMO && !navigator.onLine) { afficherToast("Import possible seulement en ligne", null, "", true); return; }
  if (!await confirmer("Remplacer toutes tes fiches ?", "Le contenu du fichier remplace tout ce qu'il y a dans l'appli.", { ok: "Remplacer", danger: true })) return;
  try {
    const classeur = await lireClasseur(fichier);
    // Une feuille par type (le type vient du nom de la feuille) ; l'ancien format « Médias » n'est plus lu
    const lignes = TYPES.flatMap(t => lireFeuilleImages(classeur, classeur.getWorksheet(nomFeuille(t)), t.un).filter(l => l["Titre"]));
    if (!lignes.length) throw new Error("feuilles Jeux / Films / Séries / Livres / Courts introuvables ou vides");
    const supports = lireFeuille(classeur.getWorksheet("Supports")).map(l => l["Support"]).filter(Boolean);
    // Onglet « Pas intéressés » (s'il existe dans le fichier : sinon on garde ceux de l'appli)
    const feuilleRejetes = classeur.getWorksheet("Pas intéressés");
    const rejetes = feuilleRejetes ? normaliserDonnees({ rejetes: lireFeuille(feuilleRejetes).filter(l => l["Titre"]).map(l => ({
      type: (TYPES.find(x => simplifier(x.un) === simplifier(l["Type"])) || typeDe("film")).id, titre: l["Titre"], annee: l["Année"],
      cat: CATEGORIES.find(c => c.nom === l["Catégorie"])?.id || l["Catégorie"], date: l["Rejeté le"]
    })) }).rejetes : null;
    // Les fiches qui ont le même type et le même titre gardent leur identifiant et leur miniature
    const cle = (type, titre) => type + "|" + simplifier(titre);
    // (deux fiches au même titre restent deux fiches : chacune reprend une ancienne à son tour)
    const anciennes = new Map();
    [...medias.values()].forEach(m => { const k = cle(m.type, m.titre); anciennes.set(k, [...(anciennes.get(k) || []), m]); });
    const reprendre = k => (anciennes.get(k) || []).shift();
    const typeDuTexte = t => (TYPES.find(x => simplifier(x.un) === simplifier(t) || simplifier(x.nom) === simplifier(t)) || typeDe("film")).id;
    const statutDuTexte = (t, type) => STATUTS.find(s => simplifier(nomStatut(s, type)) === simplifier(t))
      || STATUTS.find(s => TYPES.some(x => simplifier(nomStatut(s, x.id)) === simplifier(t)))
      || MOTS_STATUTS.find(([re]) => re.test(simplifier(t)))?.[1] || "avoir";   // anciens Excel : « Abandonné »
    const maintenant = Date.now();
    // Sagas : onglet « Sagas » (note, affiche) + colonne « Saga » des fiches. Une saga déjà là garde son identifiant.
    const sagasImport = [];
    // (ancien fichier sans colonne « Saga » : les fiches gardent leur saga actuelle)
    const colSaga = lignes.some(l => Object.keys(l).includes("Saga"));
    const sagaDe = (type, nom) => {
      nom = String(nom || "").trim();
      if (!nom) return "";
      let s = sagasImport.find(x => x.type === type && titreNu(x.nom) === titreNu(nom));
      if (!s) {
        const ancienne = donnees.sagas.find(x => x.type === type && titreNu(x.nom) === titreNu(nom));
        s = ancienne ? { ...ancienne, manuel: [] } : { id: nouvelId(), type, nom, image: "", miniature: "", couv: "", note: 0, wd: "", ordre: "chrono", manuel: [] };
        sagasImport.push(s);
      }
      return s.id;
    };
    const feuilleSagas = classeur.getWorksheet("Sagas");
    if (feuilleSagas) lireFeuille(feuilleSagas).filter(l => l["Saga"]).forEach(l => {
      // (sagaDe d'abord : appelée dans find, elle ne tournait jamais sur une liste encore vide)
      const id = sagaDe(typeDuTexte(l["Type"]), l["Saga"]), s = sagasImport.find(x => x.id === id);
      s.note = Math.max(0, Math.min(5, Math.round(+l["Note"] || 0))); s.image = lienValide(l["Image"]);
      if (s.image) s.miniature = "";
      s.ordre = simplifier(String(l["Ordre"] || "")).startsWith("manuel") ? "manuel" : "chrono"; s.feuille = true;
    });
    // Saisons : onglet « Saisons » (une ligne par saison)
    const saisonsImport = new Map();
    const feuilleSaisons = classeur.getWorksheet("Saisons");
    if (feuilleSaisons) lireFeuille(feuilleSaisons).filter(l => l["Série"] && +l["Saison"] > 0).forEach(l => {
      const k = titreNu(l["Série"]) + "|" + (+l["Année"] || "");
      if (!saisonsImport.has(k)) saisonsImport.set(k, []);
      saisonsImport.get(k).push({ n: +l["Saison"], statut: Object.keys(NOMS_SAISON).find(st => simplifier(NOMS_SAISON[st]) === simplifier(l["Statut"])) || "avoir",
        note: l["Note"], image: l["Image"], passages: String(l["Vu"] || "").split(";").map(dateDuTexte).filter(Boolean) });
    });
    // Jeux : colonnes « Image boîte » / « Image cartouche » (cartouche, disque ou icône PC). Même adresse qu'avant :
    // on garde la copie déjà faite ; ancien fichier sans ces colonnes : on garde les images de l'appli.
    const colImgs = lignes.some(l => Object.keys(l).includes("Image boîte"));
    const colFiche = lignes.some(l => Object.keys(l).includes("Image fiche"));   // (v0.19) ancien fichier sans : image gardée
    const imgDe = (url, avant, copie, col = colImgs) => {
      if (!col) return avant;
      url = lienValide(url);
      if (copie) return { image: url, miniature: copie, essais: 0 };   // image posée dans la case Excel
      return url && avant?.image === url ? avant : { image: url, miniature: "", essais: 0 };
    };
    // « Sortie » : « 16 décembre 2026 », suivi de « (à la main) » ou « (hors France) » ; ancien fichier sans la colonne : date gardée.
    // Date changée dans le fichier par rapport à l'appli = tapée à la main
    const colSortie = lignes.some(l => Object.keys(l).includes("Sortie"));
    const sortieDe = (t, a) => {
      if (!colSortie) return a ? { sortie: a.sortie, sortieFr: a.sortieFr, sortieMain: a.sortieMain } : {};
      const [, date, note = ""] = /^([^(]*)(?:\((.*)\))?/.exec(String(t || "")), sortie = dateDuTexte(date);
      const main = /main/.test(note) || !!(a?.sortie && sortie && sortie !== a.sortie && !note);
      return { sortie, sortieFr: main || !note, sortieMain: main };
    };
    const nouvelles = lignes.map((l, i) => {
      const type = typeDuTexte(l["Type"]), a = reprendre(cle(type, l["Titre"]));
      const saisons = /^(\d+)\/(\d+)$/.exec(l["Saisons"] || "");
      const listeSaisons = type === "serie" ? saisonsImport.get(titreNu(l["Titre"]) + "|" + (+l["Année"] || "")) : null;
      const ajoute = Date.parse(l["Ajouté le"]);
      return normaliser(a ? a.id : nouvelId(), {
        type, titre: l["Titre"], annee: l["Année"], createur: l["Créateur"], statut: statutDuTexte(l["Statut"], type),
        revoir: simplifier(l["À revoir"]) === "oui", infini: simplifier(l["Infini"]) === "oui", note: l["Note"], notePlusTard: simplifier(l["Note plus tard"]) === "oui", coeur: simplifier(l["Coup de cœur"]) === "oui", prio: simplifier(l["Priorité"]) === "oui",
        passages: String(l["Vu"] || "").split(";").map(dateDuTexte).filter(Boolean), debut: dateDuTexte(l["Commencé"] || ""),
        support: l["Support"], genres: String(l["Genres"] || "").split(","), tags: String(l["Tags"] || "").split(","),
        avis: l["Avis"], image: type === "jeu" ? l["Image boîte"] : l["Image"],
        miniature: l._img("Affiche") || a?.miniature, mq: l._img("Affiche") ? 2 : a?.mq,
        imgs: { boite: imgDe(l["Image boîte"], a?.imgs?.boite, l._img("Boîte")), cart: imgDe(l["Image cartouche"], a?.imgs?.cart, l._img("Cartouche")), fiche: imgDe(l["Image fiche"], a?.imgs?.fiche, "", colFiche) }, afficheChoisie: simplifier(l["Affiche choisie"]) === "oui", aVerifier: simplifier(l["À vérifier"]) === "oui",
        saisons: listeSaisons ? { actif: true, liste: listeSaisons }
          : saisons ? { actif: true, total: +saisons[2], vues: Array.from({ length: +saisons[1] }, (_, k) => k + 1) } : a?.saisons,
        saga: colSaga ? sagaDe(type, l["Saga"]) : (a?.saga || ""), tome: colSaga ? l["Tome"] : a?.tome, wd: a?.wd, sagaCherchee: !!l["Saga"] || a?.sagaCherchee, sagaManuel: a?.sagaManuel,
        cree: a?.cree || (isNaN(ajoute) ? maintenant - i : ajoute), ...sortieDe(l["Sortie"], a)
      });
    });
    const avant = [...medias.values()], avantSupports = [...donnees.supports], avantRejetes = [...donnees.rejetes], avantSagas = [...donnees.sagas];
    const garder = new Set(nouvelles.map(m => m.id));
    // Écrire d'abord, supprimer ensuite : si l'envoi échoue en route, les anciennes fiches sont toujours là
    afficherToast("Import en cours…", null, "", true);
    try { await ecrireMediasAttendu(nouvelles); }
    catch (err) {
      console.error(err);
      rafraichir();
      afficherToast("Import interrompu, rien n'a été supprimé : réessaie", null, "", true);
      return;
    }
    effacerMedias(avant.filter(m => !garder.has(m.id)).map(m => m.id));
    if (supports.length) donnees.supports = supports;
    if (rejetes) donnees.rejetes = rejetes;
    // Sagas du fichier (celles qui ont encore au moins une fiche)
    // Ordre manuel : repris de la colonne « Tome » (numéro dans la saga) ; les sagas de l'onglet « Sagas » restent, même vides
    sagasImport.forEach(s => { if (s.ordre === "manuel") s.manuel = nouvelles.filter(m => m.saga === s.id).sort((a, b) => (a.tome ?? 1e9) - (b.tome ?? 1e9) || chrono(a, b)).map(m => m.id); });
    donnees.sagas = colSaga ? sagasImport.filter(s => s.feuille || nouvelles.some(m => m.saga === s.id)).map(({ feuille, ...s }) => s) : donnees.sagas;
    if (feuilleSagas || sagasImport.length) donnees.sagasRassemblees = true;
    sauverDonnees();
    retour();
    if (colImgs) setTimeout(ameliorerMiniatures, 3000);   // copies des nouvelles images de jeux
    afficherToast(`Import terminé : ${nouvelles.length} fiches`, async () => {
      const remises = new Set(avant.map(m => m.id));
      try { await ecrireMediasAttendu(avant); }
      catch (err) { console.error(err); rafraichir(); afficherToast("Annulation interrompue : réessaie l'import de ta sauvegarde", null, "", true); return; }
      effacerMedias([...medias.keys()].filter(id => !remises.has(id)));
      donnees.supports = avantSupports; donnees.rejetes = avantRejetes; donnees.sagas = avantSagas; sauverDonnees();
      rafraichir();
    });
    // Les fiches importées sans miniature : on recopie leur affiche en arrière-plan
    copierMiniaturesManquantes(nouvelles.filter(m => m.image && !m.miniature));
  } catch (err) { afficherToast("Import impossible : " + err.message); }
}
async function copierMiniaturesManquantes(liste) {
  for (const m of liste) {
    const mini = await copierImage(m.image);
    const actuelle = medias.get(m.id);
    if (mini && actuelle) { actuelle.miniature = mini; actuelle.mq = 2; ecrireMedia(actuelle); }
  }
  rafraichir();
}

// Lien reçu via le menu « Partager » d'Android (…/?title=…&text=…&url=…) : on ouvre « Ajouter »
function lirePartage() {
  const p = new URLSearchParams(location.search);
  if (!p.has("url") && !p.has("text") && !p.has("title")) return;
  const texte = p.get("text") || "";
  const lien = lienValide(p.get("url")) || (texte.match(/https?:\/\/\S+/) || [""])[0];
  const titre = (p.get("title") || texte.replace(lien, "")).replace(/\s+/g, " ").trim().slice(0, 120);
  history.replaceState(null, "", location.pathname + (MODE_DEMO ? "?demo" : ""));
  const attendre = setInterval(() => {
    if (!pret()) return;
    clearInterval(attendre);
    aNavigue = true;
    history.pushState(null, "", "#ajout");
    adresse = lireAdresse();
    fenetreAffichee = "ajout";
    rendreTout();
    ouvrirAjout(titre);
  }, 200);
}

// ---------- 11. Démarrage ----------
// Service worker : ouvrir l'appli sans réseau, l'installer, et la mettre à jour toute seule
let rechargerApres = false;
// Rechargement après mise à jour : jamais pendant une saisie (case du tableau, Notes, petite fenêtre…) — audit B16
const peutRecharger = () => !adresse.fenetre && !adresse.fiche && !caseEnCours && !demandeOuverte
  && !document.querySelector(".ni-ecran") && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "");
// (reprise quand la saisie se termine)
document.addEventListener("focusout", () => setTimeout(() => { if (rechargerApres && peutRecharger()) location.reload(); }, 400));
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(reg => {
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
  }).catch(() => {});
  const avaitUneVersion = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!avaitUneVersion || rechargerApres) return;
    rechargerApres = true;
    if (peutRecharger()) location.reload();
  });
}
majMiseEnPage();
lirePartage();
if (MODE_DEMO) demarrerDemo(); else demarrerFirebase();
