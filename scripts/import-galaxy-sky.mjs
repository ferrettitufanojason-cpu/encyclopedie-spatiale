// Ciel des galaxies pour la carte 3D : position (ascension droite, déclinaison) et magnitude B de toutes les galaxies
// que SIMBAD (CDS) connaît plus brillantes que B = 15. Elles servent de fond, dans leur vraie direction, quand la carte
// montre l'univers hors de la Voie lactée. Seules les directions sont utilisées (pas les distances).
// -> data/galaxy-sky.json  (pas de clé « objects » : ces galaxies ne deviennent pas des fiches)
import { writeJson } from './lib/common.mjs';
import { tap } from './lib/simbad.mjs';

const LIMIT_B = 15;
const today = new Date().toISOString().slice(0, 10);
// « G.. » : type galaxie et tous ses sous-types dans la hiérarchie SIMBAD (spirales, Seyfert, amas de galaxies exclus…)
const rows = await tap(`select b.ra, b.dec, f.flux from basic b join flux f on f.oidref = b.oid and f.filter = 'B'
  where b.otype = 'G..' and f.flux < ${LIMIT_B} and b.ra is not null and b.dec is not null`);
const num = v => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
const galaxies = rows.map(r => [num(r.ra), num(r.dec), num(r.flux)]).filter(g => g.every(v => v != null))
  .map(([ra, dec, b]) => [Number(ra.toFixed(3)), Number(dec.toFixed(3)), Number(b.toFixed(1))]);
if (galaxies.length < 5000) { console.error(`Trop peu de galaxies reçues (${galaxies.length}) : fichier inchangé.`); process.exit(1); }
await writeJson('galaxy-sky.json', {
  source: { id: 'simbad', name: 'SIMBAD (CDS)', url: 'https://simbad.cds.unistra.fr/', license: 'Données CDS (usage libre avec citation)', fetched: today, query: `galaxies (otype G..) de magnitude B < ${LIMIT_B}` },
  fields: ['ra_deg', 'dec_deg', 'B_mag'], galaxies,
});
console.log(`✔ ${galaxies.length} galaxies (B < ${LIMIT_B})`);
