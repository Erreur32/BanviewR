// Points on the world map (web/world.json): equirectangular, 2 units per degree, from 84° N to 58° S
// (see scripts/world-map.mjs)
const SCALE = 2;
const TOP = 84;
const BOTTOM = -58;

export const project = (lat: number, lon: number): [number, number] => [
  (lon + 180) * SCALE,
  (TOP - Math.min(TOP, Math.max(BOTTOM, lat))) * SCALE,
];

type Point = [number, number];

// "M1,2L3,4L5,6Z" to its points
const ringPoints = (ring: string): Point[] =>
  ring
    .replace(/Z$/, '')
    .split('L')
    .map((pair) => pair.split(',').map(Number) as Point)
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));

// Area and centre of gravity of a closed ring (shoelace)
function ringCentre(points: Point[]) {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i] as Point;
    const [x2, y2] = points[(i + 1) % points.length] as Point;
    const cross = x1 * y2 - x2 * y1;
    area += cross;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  area /= 2;
  if (area === 0) return { area: 0, centre: points[0] ?? ([0, 0] as Point) };
  return { area: Math.abs(area), centre: [cx / (6 * area), cy / (6 * area)] as Point };
}

// The centre of a country's largest piece of land: France's, not between Paris and Guyana
export function outlineCentre(d: string): Point | null {
  let best: { area: number; centre: Point } | null = null;
  for (const ring of d.split('M').filter(Boolean)) {
    const found = ringCentre(ringPoints(ring));
    if (!best || found.area > best.area) best = found;
  }
  return best?.centre ?? null;
}

let centres: Map<string, Point> | null = null;
// Computed once from the outlines the map already has
export function countryCentres(countries: { code: string | null; d: string }[]) {
  if (!centres) {
    centres = new Map();
    for (const { code, d } of countries) {
      const centre = code ? outlineCentre(d) : null;
      if (code && centre) centres.set(code, centre);
    }
  }
  return centres;
}

// Dot size: area grows with bans, the busiest about 10 units across
export const dotRadius = (bans: number, max: number) => 1.5 + 4 * Math.sqrt(bans / Math.max(1, max));
