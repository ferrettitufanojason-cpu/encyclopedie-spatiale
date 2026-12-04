// Carte 3D (/carte-3d/) : calculs purs, partagés par la construction des données, le navigateur et les tests.
// Aucune donnée inventée : un objet n'est placé que si sa position (ascension droite, déclinaison) et sa distance sont connues.

const D2R = Math.PI / 180;
export const PC_LY = 3.26156;

// Matrice de passage des coordonnées équatoriales ICRS (J2000) aux coordonnées galactiques (IAU 1958, valeurs Hipparcos) :
// x vers le centre galactique (l = 0°, b = 0°), y vers l = 90° (sens de rotation de la Galaxie), z vers le pôle nord galactique.
const R = [
  [-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
  [0.4941094278755837, -0.4448296299600112, 0.7469822444972189],
  [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669],
];
/** Vecteur unitaire galactique [x, y, z] pour une direction (ascension droite, déclinaison) en degrés. */
export function eqToGal(raDeg, decDeg) {
  const a = raDeg * D2R, d = decDeg * D2R, e = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  return R.map(row => row[0] * e[0] + row[1] * e[1] + row[2] * e[2]);
}
/** Longitude et latitude galactiques (degrés) d'une direction équatoriale. */
export function galLB(raDeg, decDeg) {
  const [x, y, z] = eqToGal(raDeg, decDeg);
  return { l: ((Math.atan2(y, x) / D2R) + 360) % 360, b: Math.asin(Math.max(-1, Math.min(1, z))) / D2R };
}
/**
 * Position dans la scène 3D (années-lumière), Soleil à l'origine.
 * Repère de la scène (three.js, « y vers le haut ») : x = vers le centre galactique, y = pôle nord galactique, z = −(direction l = 90°).
 * C'est une simple rotation du repère galactique : les distances et les angles sont conservés.
 */
export function toScene(raDeg, decDeg, distLy) {
  const [x, y, z] = eqToGal(raDeg, decDeg);
  return [x * distLy, z * distLy, -y * distLy];
}
/** Échelle compressée pour la vue « galaxies » : la direction est conservée, la distance r devient 1000 × log10(1 + r / 1000). */
export const logRadius = r => 1000 * Math.log10(1 + r / 1000);
export function compress([x, y, z]) {
  const r = Math.hypot(x, y, z); if (!r) return [0, 0, 0];
  const k = logRadius(r) / r; return [x * k, y * k, z * k];
}

/**
 * Couleur approximative d'une étoile d'après sa température effective (rayonnement de corps noir, approximation
 * de T. Helland ajustée sur les tables de M. Charity). Renvoie [r, g, b] entre 0 et 1. Les étoiles chaudes sont bleutées,
 * les froides orangées ; ce n'est qu'une indication visuelle.
 */
export function teffToRGB(teff) {
  const t = Math.max(1000, Math.min(40000, teff)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [r, g, b].map(v => Math.max(0, Math.min(255, v)) / 255);
}

// Codes de type dans carte3d.json (compacts) et sous-catégories correspondantes
export const KIND = { s: 'star', w: 'white-dwarf', n: 'neutron-star', b: 'black-hole', d: 'brown-dwarf', g: 'galaxy', c: 'cluster', e: 'nebula', r: 'region' };
export function kindOf(o) {
  if (o.cat === 'star') return o.sub === 'black-hole' ? 'b' : o.sub === 'white-dwarf' ? 'w' : ['neutron-star', 'pulsar', 'magnetar'].includes(o.sub) ? 'n' : o.sub === 'brown-dwarf' ? 'd' : 's';
  if (o.cat === 'region') return /galaxy/.test(o.sub) ? 'g' : /cluster/.test(o.sub) ? 'c' : o.sub === 'nebula' ? 'e' : 'r';
  return null;
}

// ---------- petits corps du Système solaire : position du jour par les lois de Kepler ----------
// orbit = [a (UA), e, i (°), Ω (°), ω (°), M (°) à l'époque, époque (JD), passage au périhélie (JD)] (JPL Small-Body Database,
// écliptique J2000). Mouvement képlérien pur autour du Soleil : les perturbations des planètes sont négligées (écart faible
// sur quelques années, sauf passage très près d'une planète). Retourne {x, y, z} en UA (écliptique J2000) ou null.
const RAD = Math.PI / 180, K_GAUSS = 0.01720209895; // constante de Gauss (rad/jour, UA, masse solaire)
export const jdOf = ms => ms / 86400000 + 2440587.5;
function rotate([, , i, O, w], xp, yp) {
  const co = Math.cos(w * RAD), so = Math.sin(w * RAD), cO = Math.cos(O * RAD), sO = Math.sin(O * RAD), ci = Math.cos(i * RAD), si = Math.sin(i * RAD);
  return {
    x: (co * cO - so * sO * ci) * xp + (-so * cO - co * sO * ci) * yp,
    y: (co * sO + so * cO * ci) * xp + (-so * sO + co * cO * ci) * yp,
    z: (so * si) * xp + (co * si) * yp,
  };
}
export function keplerPos(orbit, jd) {
  const [a0, e, , , , ma, epoch, tp] = orbit;
  if (a0 == null || e == null || Math.abs(e - 1) < 1e-6) return null; // orbite parabolique : non gérée
  const a = Math.abs(a0), n = K_GAUSS / a ** 1.5;
  if (e < 1) {
    let M = tp != null ? n * (jd - tp) : ma * RAD + n * (jd - epoch);
    M = ((M + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    let E = e < 0.8 ? M : Math.PI * Math.sign(M || 1);
    for (let k = 0; k < 50; k++) { const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E)); E -= d; if (Math.abs(d) < 1e-12) break; }
    return rotate(orbit, a * (Math.cos(E) - e), a * Math.sqrt(1 - e * e) * Math.sin(E));
  }
  if (tp == null) return null; // trajectoire hyperbolique (objet interstellaire) : il faut la date du périhélie
  const M = n * (jd - tp);
  let H = Math.asinh(M / e);
  for (let k = 0; k < 80; k++) { const d = (e * Math.sinh(H) - H - M) / (e * Math.cosh(H) - 1); H -= d; if (Math.abs(d) < 1e-12) break; }
  return rotate(orbit, a * (e - Math.cosh(H)), a * Math.sqrt(e * e - 1) * Math.sinh(H));
}
// points de l'orbite (pour la dessiner) ; trajectoire hyperbolique : la partie proche du Soleil (|H| ≤ 3)
export function keplerOrbit(orbit, n = 256) {
  const [a0, e] = orbit, a = Math.abs(a0);
  if (e < 1) return Array.from({ length: n + 1 }, (_, k) => { const E = k / n * 2 * Math.PI; return rotate(orbit, a * (Math.cos(E) - e), a * Math.sqrt(1 - e * e) * Math.sin(E)); });
  return Array.from({ length: n + 1 }, (_, k) => { const H = -3 + 6 * k / n; return rotate(orbit, a * (e - Math.cosh(H)), a * Math.sqrt(e * e - 1) * Math.sinh(H)); });
}
// sonde : positions JPL Horizons une fois par jour à partir de jd0 ; interpolation linéaire, null hors de la période couverte
export function probeAt({ jd0, xyz }, jd) {
  const t = jd - jd0, i = Math.floor(t);
  if (t < 0 || i >= xyz.length - 1) return null;
  const f = t - i, [a, b] = [xyz[i], xyz[i + 1]];
  return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, z: a[2] + (b[2] - a[2]) * f };
}
