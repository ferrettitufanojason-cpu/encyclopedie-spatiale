// Données de la carte 3D (public/data/carte3d.json), tirées des MÊMES objets que les fiches.
// Un objet n'est placé que si sa position (ascension droite, déclinaison) et sa distance sont connues ; sinon il est seulement compté.
// Un trou noir sans distance connue mais avec une position (ex. Sagittarius A*) est montré comme une DIRECTION, pas comme un point.
import { toScene, eqToGal, kindOf, PC_LY } from '../../lib/map3d.mjs';

const num = p => (p && typeof p.v === 'number' && Number.isFinite(p.v) ? p.v : null);
const round = v => Number(v.toFixed(Math.abs(v) < 100 ? 3 : 1));

export function buildMapData(objects, hostPlanets, built) {
  const points = [], directions = [];
  let unplaced = 0;
  for (const o of objects) {
    const k = kindOf(o); if (!k) continue;
    const hasPos = typeof o.ra === 'number' && typeof o.dec === 'number';
    const pc = num(o.props?.dist), ly = pc && pc > 0 ? pc * PC_LY : null;
    const nf = o.nameFr && o.nameFr !== o.name ? o.nameFr : 0;
    if (!hasPos || !ly) {
      if (hasPos && k === 'b') { const [x, y, z] = eqToGal(o.ra, o.dec); directions.push([o.id, o.name, nf, round(x), round(z), round(-y)]); }
      else unplaced++;
      continue;
    }
    const [x, y, z] = toScene(o.ra, o.dec, ly);
    const teff = num(o.props?.teff) ?? num(o.props?.st_teff);
    const vmag = num(o.props?.vmag);
    // taille réelle d'une galaxie, d'un amas ou d'une nébuleuse : grand axe apparent (SIMBAD, minutes d'arc) × distance
    const ang = ['g', 'c', 'e', 'r'].includes(k) ? num(o.props?.ang_major) : null, angMin = num(o.props?.ang_minor);
    const size = ang ? Math.round(ly * (ang / 60) * Math.PI / 180) : 0, ratio = ang && angMin ? Number((angMin / ang).toFixed(2)) : 0;
    points.push([o.id, o.name, nf, k, round(x), round(y), round(z), teff ? Math.round(teff) : 0, vmag ?? 99, (hostPlanets.get(o.id) ?? []).length, size, ratio]);
  }
  return {
    built, frame: 'galactique (x : centre de la Voie lactée, y : pôle nord galactique), années-lumière',
    fields: ['id', 'name', 'name_fr', 'kind', 'x_ly', 'y_ly', 'z_ly', 'teff_K', 'vmag', 'n_exoplanets', 'size_ly', 'axis_ratio'],
    points, directions, unplaced,
    sky: { src: '/carte-3d/ciel-gaia-edr3.jpg', credit: 'ESA/Gaia/DPAC', license: 'CC BY-SA 3.0 IGO', source: 'https://commons.wikimedia.org/wiki/File:Interactive_map_of_the_sky_from_Gaia%E2%80%99s_Early_Data_Release_3_ESA25364661.png' },
  };
}

/**
 * Fond « ciel des galaxies » (carte 3D, hors de la Voie lactée) : direction de chaque galaxie (vecteur unitaire dans le repère
 * de la scène) et magnitude B, compactés en entiers 16 bits encodés en base64 (4 nombres par galaxie : x, y, z × 32767, B × 100).
 */
export function buildGalaxySky(file) {
  const g = file.galaxies, a = new Int16Array(g.length * 4);
  g.forEach(([ra, dec, b], i) => {
    const [x, y, z] = eqToGal(ra, dec); // repère galactique → scène : (x, z, −y)
    a.set([Math.round(x * 32767), Math.round(z * 32767), Math.round(-y * 32767), Math.round(b * 100)], i * 4);
  });
  return { n: g.length, encoding: 'int16 base64 : x, y, z (×32767, repère de la scène), magnitude B (×100)', data: Buffer.from(a.buffer).toString('base64'), source: file.source };
}
