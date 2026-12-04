// Sondes spatiales pour la carte 3D (niveau Système solaire) : positions héliocentriques calculées par JPL Horizons
// (éphémérides officielles de la NASA), un point par jour pendant 60 jours à partir d'aujourd'hui. La carte interpole entre
// deux jours ; au-delà de la période couverte, elle n'affiche plus la sonde (pas de position devinée).
// -> data/probes.json  (pas de clé « objects » : ces positions complètent les fiches de missions existantes)
import { writeJson } from './lib/common.mjs';

const API = 'https://ssd.jpl.nasa.gov/api/horizons.api';
const DAYS = 60;
// [code Horizons, nom, nom français, fiche de mission de l'encyclopédie (si elle existe)]
const PROBES = [
  ['-31', 'Voyager 1', 'Voyager 1', 'mission-voyager-1'],
  ['-32', 'Voyager 2', 'Voyager 2', 'mission-voyager-2'],
  ['-98', 'New Horizons', 'New Horizons', 'mission-new-horizons-pluto-kuiper-belt-flyby'],
  ['-23', 'Pioneer 10', 'Pioneer 10', 'mission-pioneer-10'],
  ['-24', 'Pioneer 11', 'Pioneer 11', 'mission-pioneer-11'],
  ['-96', 'Parker Solar Probe', 'Sonde solaire Parker', 'mission-parker-solar-probe'],
  ['-61', 'Juno', 'Juno', 'mission-juno'],
  ['-49', 'Lucy', 'Lucy', 'mission-lucy'],
  ['-255', 'Psyche', 'Psyche', 'mission-psyche'],
  ['-159', 'Europa Clipper', 'Europa Clipper', 'mission-europa-clipper'],
  ['-28', 'JUICE', 'JUICE', 'mission-juice'],
  ['-121', 'BepiColombo', 'BepiColombo', null],
  ['-144', 'Solar Orbiter', 'Solar Orbiter', null],
  ['-64', 'OSIRIS-APEX', 'OSIRIS-APEX', 'mission-osiris-rex'],
  ['-91', 'Hera', 'Hera', null],
];
const day = d => d.toISOString().slice(0, 10);
const start = new Date(), stop = new Date(Date.now() + DAYS * 86400000);
const q = v => `'${v}'`;

async function vectors(code) {
  const params = { format: 'json', COMMAND: q(code), OBJ_DATA: q('NO'), MAKE_EPHEM: q('YES'), EPHEM_TYPE: q('VECTORS'), CENTER: q('500@10'), REF_PLANE: q('ECLIPTIC'),
    START_TIME: q(day(start)), STOP_TIME: q(day(stop)), STEP_SIZE: q('1d'), VEC_TABLE: q('1'), CSV_FORMAT: q('YES'), OUT_UNITS: q('AU-D') };
  for (let t = 0; t < 3; t++) {
    try {
      const r = await fetch(`${API}?${new URLSearchParams(params)}`, { headers: { 'User-Agent': 'encyclopedie-spatiale-import/0.1' }, signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const res = (await r.json()).result ?? '';
      const target = res.match(/Target body name: ([^{\n]*)/)?.[1]?.trim() ?? '';
      const body = res.split('$$SOE')[1]?.split('$$EOE')[0] ?? '';
      // une ligne par jour : JD, date, X, Y, Z (UA, écliptique J2000, centre du Soleil)
      const rows = body.trim().split('\n').map(l => l.split(',').map(s => s.trim())).filter(c => c.length >= 5)
        .map(c => [Number(c[0]), Number(Number(c[2]).toFixed(5)), Number(Number(c[3]).toFixed(5)), Number(Number(c[4]).toFixed(5))]).filter(r => r.every(Number.isFinite));
      return { target, rows };
    } catch (e) { if (t === 2) throw e; await new Promise(r => setTimeout(r, 2000 * (t + 1))); }
  }
}

const probes = [];
for (const [code, name, nameFr, mission] of PROBES) {
  try {
    const { target, rows } = await vectors(code);
    // garde-fou : le nom renvoyé par Horizons doit être celui de la sonde demandée
    const key = name.split(' ')[0].toLowerCase();
    if (!target.toLowerCase().includes(key === 'osiris-apex' ? 'osiris' : key) || rows.length < 2) { console.warn(`  ✗ ${name} : réponse inattendue (${target || 'aucune'})`); continue; }
    probes.push({ code, name, name_fr: nameFr, mission, horizons_name: target, jd0: rows[0][0], xyz: rows.map(r => r.slice(1)) });
    console.log(`  ✔ ${name} (${rows.length} jours)`);
  } catch (e) { console.warn(`  ✗ ${name} : ${e.message}`); }
}
if (probes.length < 5) { console.error(`Trop peu de sondes reçues (${probes.length}) : fichier inchangé.`); process.exit(1); }
await writeJson('probes.json', {
  source: { id: 'horizons', name: 'JPL Horizons (NASA)', url: 'https://ssd.jpl.nasa.gov/horizons/', license: 'Données publiques NASA/JPL', fetched: day(start),
    query: `vecteurs héliocentriques, écliptique J2000, un par jour du ${day(start)} au ${day(stop)}` },
  fields: ['x_au', 'y_au', 'z_au'], probes,
});
console.log(`✔ ${probes.length} sondes`);
