// Socle commun des jeux : langue, données, progression (UNIQUEMENT dans ce navigateur, rien n'est envoyé), barre d'outils, correction.
import { BADGES, badgesFor, nextBadge, SCHOOL_LEVELS, LEVEL_NAMES } from '../../../lib/games.mjs';

/* ---------- langue (même mécanisme que le reste du site : localStorage « lang » + évènement « langchange ») ---------- */
export const lang = () => (document.documentElement.lang === 'en' ? 'en' : 'fr');
export const onLang = cb => document.addEventListener('langchange', () => cb(lang()));
export const tx = (fr, en) => (lang() === 'en' ? en : fr);

/* ---------- petit constructeur d'éléments ---------- */
export const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
  return n;
};

/* ---------- données des jeux (fichier compact construit avec le site) ---------- */
let dataP = null;
export const gameData = () => (dataP ??= fetch('/data/jeux.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }));

/* ---------- progression locale ---------- */
const KEY = 'jeux-v1';
const fresh = () => ({ v: 1, points: 0, unlocked: {}, games: {}, level: 'college' });
export function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (s && s.v === 1) {
      // ancien réglage « Simple / Détaillé » → niveau (détaillé = université, sinon collège)
      if (!SCHOOL_LEVELS.includes(s.level)) s.level = s.mode === 'detail' ? 'universite' : 'college';
      delete s.mode;
      return { ...fresh(), ...s };
    }
  } catch { /* stockage indisponible */ }
  return fresh();
}
let state = load();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* navigation privée, stockage plein… : on continue sans sauvegarde */ } };
const changed = () => { save(); document.dispatchEvent(new CustomEvent('jeux:update')); };
export const progress = () => state;
/* ---------- niveau scolaire choisi (primaire, collège, lycée, université) ---------- */
export const level = () => (SCHOOL_LEVELS.includes(state.level) ? state.level : 'college');
// style des textes : chiffres précis et vocabulaire technique seulement au niveau université
export const mode = () => (level() === 'universite' ? 'detail' : 'simple');
export function setLevel(l) {
  if (!SCHOOL_LEVELS.includes(l) || l === state.level) return;
  state.level = l; save();
  document.dispatchEvent(new CustomEvent('jeux:level', { detail: l }));
  document.dispatchEvent(new CustomEvent('jeux:update'));
}
/** Appelé quand le joueur change de niveau : le jeu repart avec une nouvelle question adaptée. */
export const onLevel = cb => document.addEventListener('jeux:level', () => cb(level()));
/** Ajoute des points et débloque des objets ; renvoie les badges nouvellement obtenus. */
export function reward(game, pts, unlock = []) {
  const before = badgesFor(state.points).length;
  state.points += Math.max(0, Math.round(pts));
  const g = (state.games[game] ??= { played: 0, won: 0, best: 0 });
  g.played++; if (pts > 0) g.won++; g.best = Math.max(g.best, pts);
  const today = new Date().toISOString().slice(0, 10);
  for (const u of unlock) if (u?.id && !state.unlocked[u.id]) state.unlocked[u.id] = { n: u.n, k: u.k, d: today };
  changed();
  return badgesFor(state.points).slice(before);
}
export function played(game) { (state.games[game] ??= { played: 0, won: 0, best: 0 }).played++; changed(); }
export const daily = () => state.daily ?? null;
export function setDaily(v) { state.daily = v; changed(); }
export function resetAll() { state = fresh(); try { localStorage.removeItem(KEY); } catch {} changed(); }

/* ---------- barre d'outils : niveau, points, badge ---------- */
export function mountBar(host) {
  const draw = () => {
    const p = state.points, nb = nextBadge(p), got = badgesFor(p).at(-1), lv = level();
    const seg = id => el('button', { type: 'button', class: 'btn', 'aria-pressed': String(lv === id), onclick: () => setLevel(id), text: LEVEL_NAMES[id][lang() === 'en' ? 1 : 0] });
    host.replaceChildren(
      el('div', { class: 'gm-mode', role: 'group', 'aria-label': tx('Mon niveau', 'My level') },
        el('span', { class: 'gm-lbl', text: tx('Mon niveau :', 'My level:') }), ...SCHOOL_LEVELS.map(seg)),
      el('p', { class: 'gm-score' }, el('b', { text: `${p.toLocaleString(lang())} ${tx('points', 'points')}` }),
        got ? ` · ${got.icon} ${got[lang()]}` : '',
        nb ? el('small', { text: ` · ${tx('prochain badge : ', 'next badge: ')}${nb[lang()]} (${nb.pts})` }) : ''),
      el('a', { class: 'btn', href: '/jeux/collection/', text: tx('Ma collection', 'My collection') }));
  };
  draw(); document.addEventListener('jeux:update', draw); onLang(draw);
}

/* ---------- correction après chaque réponse : explication courte + lien vers la fiche ---------- */
export function verdict(host, { ok, title, text, objects = [], badges = [] }) {
  host.replaceChildren(el('div', { class: `gm-verdict ${ok ? 'ok' : 'ko'}`, role: 'status', tabindex: '-1' },
    el('p', { class: 'gm-v-title' }, el('span', { 'aria-hidden': 'true', text: ok ? '✔ ' : '✖ ' }), title),
    text ? el('p', { text }) : '',
    objects.length ? el('p', {}, tx('Voir la fiche : ', 'See the page: '), ...objects.flatMap((o, k) => [k ? ' · ' : '', el('a', { href: `/objet/${encodeURIComponent(o.id)}`, text: o.n })])) : '',
    ...badges.map(b => el('p', { class: 'gm-badge-new', text: `${b.icon} ${tx(`Nouveau badge : ${b.fr} !`, `New badge: ${b.en}!`)}` })),
    el('p', { class: 'credit', text: tx('Explication rédigée pour ce jeu à partir des données de la fiche et relue par un professionnel.', 'Explanation written for this game from the page’s data and reviewed by a professional.') })));
  host.querySelector('.gm-verdict').focus({ preventScroll: false });
}
export { BADGES };
