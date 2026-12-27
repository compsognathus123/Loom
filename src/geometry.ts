import type { Vec2 } from './types';

export type Ring = Vec2[];
export type Seg = [Vec2, Vec2];

export const V = (x = 0, y = 0): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const dist2 = (a: Vec2, b: Vec2): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;
export const frac = (x: number): number => x - Math.floor(x);

export const rad = (deg: number): number => (deg * Math.PI) / 180;
export const deg = (r: number): number => (r * 180) / Math.PI;

/** Normalise to (-180, 180]. */
export function normDeg(d: number): number {
  let r = (((d + 180) % 360) + 360) % 360 - 180;
  if (r === -180) r = 180;
  return r;
}

/** Heading of a -> b in degrees, (-180, 180]. */
export function angleOf(a: Vec2, b: Vec2): number {
  return deg(Math.atan2(b.y - a.y, b.x - a.x));
}

export function polar(origin: Vec2, angleDeg: number, length: number): Vec2 {
  const a = rad(angleDeg);
  return { x: origin.x + Math.cos(a) * length, y: origin.y + Math.sin(a) * length };
}

export function rotateAround(p: Vec2, pivot: Vec2, deltaDeg: number): Vec2 {
  const a = rad(deltaDeg);
  const c = Math.cos(a);
  const s = Math.sin(a);
  const dx = p.x - pivot.x;
  const dy = p.y - pivot.y;
  return { x: pivot.x + dx * c - dy * s, y: pivot.y + dx * s + dy * c };
}

export function roundTo(v: number, decimals: number): number {
  const k = 10 ** decimals;
  return Math.round(v * k) / k;
}

export interface SegmentInfo {
  len: number;
  /**
   * First segment: signed heading from +X. Otherwise the smaller angle at `a`
   * between the ray a→z and the ray a→b — 0..180°, never more, which is the
   * interior angle for convex corners and flips side for reflex ones.
   */
  ang: number;
  first: boolean;
}

/** Pill data for segment a→b, where z is the vertex before a (null for the very first segment). */
export function segmentInfo(z: Vec2 | null, a: Vec2, b: Vec2): SegmentInfo {
  const len = dist(a, b);
  const heading = angleOf(a, b);
  if (!z) return { len, ang: normDeg(heading), first: true };
  const turn = normDeg(heading - angleOf(z, a));
  return { len, ang: 180 - Math.abs(turn), first: false };
}

export type ShapeTool = 'square' | 'rect' | 'triangle';

/**
 * Premade polygons from two tapped corners:
 *  - rect: axis-aligned rectangle through both corners
 *  - square: the square spanning from the first corner toward the second (side = larger delta)
 *  - triangle: equilateral triangle on base a→b with the apex to the left of a→b
 * Returns null while the shape would be degenerate, and always counter-clockwise order.
 */
export function shapePreview(kind: ShapeTool, a: Vec2, b: Vec2): Vec2[] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (kind === 'rect') {
    if (Math.abs(dx) < 0.5 || Math.abs(dy) < 0.5) return null;
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    return [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ];
  }
  if (kind === 'square') {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    if (side < 0.5) return null;
    const sx = dx >= 0 ? 1 : -1;
    const sy = dy >= 0 ? 1 : -1;
    const x0 = Math.min(a.x, a.x + sx * side);
    const y0 = Math.min(a.y, a.y + sy * side);
    return [
      { x: x0, y: y0 },
      { x: x0 + side, y: y0 },
      { x: x0 + side, y: y0 + side },
      { x: x0, y: y0 + side },
    ];
  }
  const base = Math.hypot(dx, dy);
  if (base < 0.5) return null;
  const h = (base * Math.sqrt(3)) / 2;
  const apex = {
    x: (a.x + b.x) / 2 - (dy / base) * h,
    y: (a.y + b.y) / 2 + (dx / base) * h,
  };
  return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }, apex];
}

export function signedArea(ring: Ring): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    s += ring[j].x * ring[i].y - ring[i].x * ring[j].y;
  }
  return s / 2;
}

export function ringCentroid(ring: Ring): Vec2 {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j].x * ring[i].y - ring[i].x * ring[j].y;
    a += f;
    cx += (ring[j].x + ring[i].x) * f;
    cy += (ring[j].y + ring[i].y) * f;
  }
  a *= 0.5;
  if (Math.abs(a) < 1e-9) {
    let sx = 0;
    let sy = 0;
    for (const p of ring) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / Math.max(1, ring.length), y: sy / Math.max(1, ring.length) };
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

export function ringLength(ring: Ring): number {
  let total = 0;
  for (let i = 0; i < ring.length; i++) total += dist(ring[i], ring[(i + 1) % ring.length]);
  return total;
}

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

export function bboxOf(points: Vec2[]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!points.length) {
    minX = minY = 0;
    maxX = maxY = 0;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    w: maxX - minX,
    h: maxY - minY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

export function pointInRing(p: Vec2, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y) {
      const x = a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x);
      if (p.x < x) inside = !inside;
    }
  }
  return inside;
}

export interface SegDist {
  d: number;
  t: number;
  point: Vec2;
}

export function distPointSegment(p: Vec2, a: Vec2, b: Vec2): SegDist {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 1e-12 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
  t = clamp(t, 0, 1);
  const point = { x: a.x + dx * t, y: a.y + dy * t };
  return { d: dist(p, point), t, point };
}

export function distToRing(p: Vec2, ring: Ring): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const d = distPointSegment(p, ring[i], ring[(i + 1) % ring.length]).d;
    if (d < best) best = d;
  }
  return best;
}

export interface RingHit {
  /** edge index i runs pts[i] → pts[(i + 1) % n] */
  index: number;
  /** 0..1 along that edge */
  t: number;
  point: Vec2;
  dist: number;
}

/** Closest point on a closed ring to p, with the edge it lies on. */
export function nearestOnRing(pts: Vec2[], p: Vec2): RingHit | null {
  if (pts.length < 2) return null;
  let best: RingHit | null = null;
  for (let i = 0; i < pts.length; i++) {
    const d = distPointSegment(p, pts[i], pts[(i + 1) % pts.length]);
    if (!best || d.d < best.dist) best = { index: i, t: d.t, point: d.point, dist: d.d };
  }
  return best;
}

export type GhostKind = 'straight' | 'corner';

export interface GhostPoint {
  p: Vec2;
  kind: GhostKind;
  /** length of the proposed segment in mm (the previous segment's length) */
  len: number;
  /** smaller angle in degrees the pill will show once placed (180 = straight on) */
  ang: number;
  /** heading of the proposed segment in degrees */
  heading: number;
}

/**
 * Ghost points proposed while drawing a polygon. Once two points exist the
 * last segment suggests two possible next corners that can be snapped to:
 *   straight — repeat the last segment: same length, same heading (straight on)
 *   corner   — repeat the last corner: same segment length and the same turn.
 *              With only the first segment the turn is its signed heading
 *              against the sheet's +X axis (what the first pill shows).
 * Proposals that would land on an existing point, and a corner proposal
 * that coincides with the straight one, are left out.
 */
export function polygonGhosts(pts: Vec2[]): GhostPoint[] {
  const n = pts.length;
  if (n < 2) return [];
  const last = pts[n - 1];
  const prev = pts[n - 2];
  const vx = last.x - prev.x;
  const vy = last.y - prev.y;
  const L = Math.hypot(vx, vy);
  if (L < 1e-6) return [];
  const hOut = (Math.atan2(vy, vx) * 180) / Math.PI;
  const hIn = n >= 3 ? (Math.atan2(prev.y - pts[n - 3].y, prev.x - pts[n - 3].x) * 180) / Math.PI : 0;
  const turn = normDeg(hOut - hIn);
  const nearExisting = (p: Vec2): boolean => pts.some((q) => dist(p, q) < 0.25);
  const out: GhostPoint[] = [];
  const straight: Vec2 = { x: last.x + vx, y: last.y + vy };
  if (!nearExisting(straight)) {
    out.push({ p: straight, kind: 'straight', len: L, ang: 180, heading: normDeg(hOut) });
  }
  if (Math.abs(turn) >= 2) {
    const h = ((hOut + turn) * Math.PI) / 180;
    const corner: Vec2 = { x: last.x + L * Math.cos(h), y: last.y + L * Math.sin(h) };
    if (!nearExisting(corner) && dist(corner, straight) > 0.05) {
      out.push({ p: corner, kind: 'corner', len: L, ang: Math.abs(turn), heading: normDeg(hOut + turn) });
    }
  }
  return out;
}

/**
 * Offset a closed ring. Positive d grows it. The vertex order and the start
 * vertex are preserved, so arc-length walks (and patterns) never flip.
 */
export function offsetRing(ring: Ring, d: number): Ring {
  if (Math.abs(d) < 1e-12 || ring.length < 3) return ring.slice();
  const flipped = signedArea(ring) < 0;
  const r = flipped ? ring.slice().reverse() : ring;
  const n = r.length;
  const out: Ring = [];
  const normal = (a: Vec2, b: Vec2): Vec2 => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy) || 1;
    return { x: dy / l, y: -dx / l };
  };
  for (let i = 0; i < n; i++) {
    const prev = r[(i - 1 + n) % n];
    const cur = r[i];
    const next = r[(i + 1) % n];
    const n1 = normal(prev, cur);
    const n2 = normal(cur, next);
    let bx = n1.x + n2.x;
    let by = n1.y + n2.y;
    const bl = Math.hypot(bx, by);
    if (bl < 1e-9) {
      out.push({ x: cur.x + n1.x * d, y: cur.y + n1.y * d });
      continue;
    }
    bx /= bl;
    by /= bl;
    const cosHalf = bx * n2.x + by * n2.y;
    const miter = Math.min(4, 1 / Math.max(0.25, cosHalf));
    out.push({ x: cur.x + bx * d * miter, y: cur.y + by * d * miter });
  }
  return flipped ? out.reverse() : out;
}

/** Parts of segment a-b that lie inside the ring. */
export function clipSegmentToRing(a: Vec2, b: Vec2, ring: Ring): Seg[] {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  if (Math.abs(rx) < 1e-12 && Math.abs(ry) < 1e-12) return [];
  const ts: number[] = [0, 1];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const c = ring[i];
    const d = ring[(i + 1) % n];
    const sx = d.x - c.x;
    const sy = d.y - c.y;
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-14) continue;
    const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
    const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
    if (t > 1e-10 && t < 1 - 1e-10 && u >= 0 && u <= 1) ts.push(t);
  }
  ts.sort((x, y) => x - y);
  const out: Seg[] = [];
  for (let i = 0; i < ts.length - 1; i++) {
    const t0 = ts[i];
    const t1 = ts[i + 1];
    if (t1 - t0 < 1e-10) continue;
    const mt = (t0 + t1) / 2;
    const mid = { x: a.x + rx * mt, y: a.y + ry * mt };
    if (pointInRing(mid, ring)) {
      out.push([
        { x: a.x + rx * t0, y: a.y + ry * t0 },
        { x: a.x + rx * t1, y: a.y + ry * t1 },
      ]);
    }
  }
  return out;
}

export interface Perimeter {
  ring: Ring;
  total: number;
  at(u: number): Vec2;
}

/** Arc-length parametrised perimeter; at(0) is ring[0], walking ring order. */
export function makePerimeter(ring: Ring): Perimeter {
  const n = ring.length;
  const cum = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + dist(ring[i], ring[(i + 1) % n]);
  const total = cum[n];
  const at = (u: number): Vec2 => {
    if (n === 0) return { x: 0, y: 0 };
    if (n === 1 || total <= 0) return { ...ring[0] };
    const t = frac(u) * total;
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    const i = Math.min(lo, n - 1);
    const segLen = cum[i + 1] - cum[i];
    const f = segLen > 1e-12 ? (t - cum[i]) / segLen : 0;
    return lerp(ring[i], ring[(i + 1) % n], clamp(f, 0, 1));
  };
  return { ring, total, at };
}

/** Regular polygon approximation of a circle, starting east and going CCW. */
export function circleRing(cx: number, cy: number, r: number): Ring {
  const n = clamp(Math.round(r * 2.4), 48, 320);
  const ring: Ring = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    ring.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return ring;
}
