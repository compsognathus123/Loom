import { add, dist, distPointSegment, len, ringCentroid, sub } from './geometry';
import { itemBBox } from './doc';
import type { Doc, Item, Vec2 } from './types';

export type SnapKind =
  | 'corner'
  | 'center'
  | 'midpoint'
  | 'quadrant'
  | 'edge'
  | 'origin'
  | 'sheet'
  | 'ghost'
  | 'grid';

export interface SnapResult {
  p: Vec2;
  kind: SnapKind;
  /** short label for the indicator; empty for grid */
  label: string;
  itemId?: string;
  /** vertex index for polygon / line corner snaps */
  index?: number;
}

export interface SnapOptions {
  /** skip this item completely */
  excludeItemId?: string;
  /** skip several items completely (multi-item move) */
  excludeItemIds?: ReadonlySet<string>;
  /** skip edge candidates of this item only (while dragging one of its vertices) */
  excludeEdgesOf?: string;
  /** skip a single corner candidate (the vertex currently being dragged) */
  skipCorner?: { itemId: string; index: number };
  /** fall back to whole-millimetre grid rounding (default true) */
  grid?: boolean;
  gridStep?: number;
}

const WEIGHT: Record<string, number> = {
  origin: 1.35,
  corner: 1.3,
  center: 1.3,
  sheet: 1.2,
  quadrant: 1.1,
  midpoint: 1.05,
};
/** "On edge" only reaches this fraction of the catch radius. */
const EDGE_APERTURE = 0.65;

/**
 * Catching. Priority is: points of interest (within radiusMm, nearest by
 * weighted distance) -> nearest point on an edge (smaller aperture) -> silent
 * whole-millimetre grid rounding.
 */
export function findSnap(doc: Doc, p: Vec2, radiusMm: number, opts: SnapOptions = {}): SnapResult | null {
  const radius = Math.max(0, radiusMm);
  const poi: { best: SnapResult | null; score: number } = { best: null, score: Infinity };
  const edge: { best: SnapResult | null; d: number } = { best: null, d: Infinity };

  const consider = (q: Vec2, kind: SnapKind, label: string, itemId?: string, index?: number): void => {
    const d = dist(p, q);
    if (d > radius) return;
    const score = d / (WEIGHT[kind] ?? 1);
    if (score < poi.score) {
      poi.score = score;
      poi.best = { p: q, kind, label, itemId, index };
    }
  };

  const considerEdge = (q: Vec2, d: number, itemId: string): void => {
    if (d > radius * EDGE_APERTURE || d >= edge.d) return;
    edge.d = d;
    edge.best = { p: q, kind: 'edge', label: 'On edge', itemId };
  };

  const considerSegment = (a: Vec2, b: Vec2, itemId: string): void => {
    if (opts.excludeEdgesOf === itemId) return;
    const r = distPointSegment(p, a, b);
    considerEdge(r.point, r.d, itemId);
  };

  const considerMid = (a: Vec2, b: Vec2, itemId: string): void => {
    consider({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 'midpoint', 'Midpoint', itemId);
  };

  for (const item of doc.items) {
    if (item.id === opts.excludeItemId || opts.excludeItemIds?.has(item.id)) continue;
    const bb = itemBBox(item);
    // cheap reject: nothing on this item can be closer than its distance to the bbox
    const dx = Math.max(bb.minX - p.x, 0, p.x - bb.maxX);
    const dy = Math.max(bb.minY - p.y, 0, p.y - bb.maxY);
    if (Math.hypot(dx, dy) > radius) continue;

    if (item.kind === 'line') {
      if (item.points.length < 2) continue;
      const [a, b] = item.points;
      const skip = (i: number): boolean =>
        !!opts.skipCorner && opts.skipCorner.itemId === item.id && opts.skipCorner.index === i;
      if (!skip(0)) consider(a, 'corner', 'Corner', item.id, 0);
      if (!skip(1)) consider(b, 'corner', 'Corner', item.id, 1);
      considerMid(a, b, item.id);
      considerSegment(a, b, item.id);
    } else if (item.kind === 'polygon') {
      const pts = item.points;
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const skip =
          !!opts.skipCorner && opts.skipCorner.itemId === item.id && opts.skipCorner.index === i;
        if (!skip) consider(pts[i], 'corner', 'Corner', item.id, i);
        const b = pts[(i + 1) % n];
        considerMid(pts[i], b, item.id);
        considerSegment(pts[i], b, item.id);
      }
      if (n >= 3) consider(ringCentroid(pts), 'center', 'Center', item.id);
    } else if (item.kind === 'circle') {
      const c = item.points[0] ?? { x: 0, y: 0 };
      const r = Math.max(0.5, item.radius ?? 1);
      consider(c, 'center', 'Center', item.id);
      for (let k = 0; k < 4; k++) {
        const a = (k * Math.PI) / 2;
        consider(
          { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r },
          'quadrant',
          'Quadrant',
          item.id,
        );
      }
      if (opts.excludeEdgesOf !== item.id) {
        const v = sub(p, c);
        const d = len(v);
        if (d > 1e-9) {
          considerEdge({ x: c.x + (v.x / d) * r, y: c.y + (v.y / d) * r }, Math.abs(d - r), item.id);
        }
      }
    } else if (item.kind === 'text') {
      // text: the bounding box corners, its centre and the centre of each box edge can catch points
      consider({ x: bb.cx, y: bb.cy }, 'center', 'Center', item.id);
      consider({ x: bb.minX, y: bb.minY }, 'corner', 'Corner', item.id, 0);
      consider({ x: bb.maxX, y: bb.minY }, 'corner', 'Corner', item.id, 1);
      consider({ x: bb.maxX, y: bb.maxY }, 'corner', 'Corner', item.id, 2);
      consider({ x: bb.minX, y: bb.maxY }, 'corner', 'Corner', item.id, 3);
      consider({ x: bb.cx, y: bb.minY }, 'midpoint', 'Midpoint', item.id);
      consider({ x: bb.maxX, y: bb.cy }, 'midpoint', 'Midpoint', item.id);
      consider({ x: bb.cx, y: bb.maxY }, 'midpoint', 'Midpoint', item.id);
      consider({ x: bb.minX, y: bb.cy }, 'midpoint', 'Midpoint', item.id);
    }
  }

  // fixed reference points
  consider({ x: 0, y: 0 }, 'origin', 'Origin', 'origin');
  consider({ x: doc.sheet.w, y: 0 }, 'sheet', 'Sheet corner', 'sheet');
  consider({ x: 0, y: doc.sheet.h }, 'sheet', 'Sheet corner', 'sheet');
  consider({ x: doc.sheet.w, y: doc.sheet.h }, 'sheet', 'Sheet corner', 'sheet');

  if (poi.best) return poi.best;
  if (edge.best) return edge.best;
  if (opts.grid !== false) {
    const step = opts.gridStep ?? 1;
    return {
      p: { x: Math.round(p.x / step) * step, y: Math.round(p.y / step) * step },
      kind: 'grid',
      label: '',
    };
  }
  return null;
}

export interface MovePoi {
  p: Vec2;
  /** pull strength: corners and centres 1, quadrants / midpoints a little less */
  weight: number;
}

/** Points of an item that can catch something while the whole shape moves. */
export function movePois(item: Item): MovePoi[] {
  const out: MovePoi[] = [];
  if (item.kind === 'circle') {
    const c = item.points[0] ?? { x: 0, y: 0 };
    const r = Math.max(0.5, item.radius ?? 1);
    out.push({ p: c, weight: 1 });
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      out.push({ p: { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }, weight: 0.9 });
    }
  } else if (item.kind === 'line') {
    if (item.points.length >= 2) {
      const [a, b] = item.points;
      out.push(
        { p: a, weight: 1 },
        { p: b, weight: 1 },
        { p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, weight: 0.85 },
      );
    }
  } else if (item.kind === 'text') {
    const bb = itemBBox(item);
    out.push(
      // corners and centre
      { p: { x: bb.minX, y: bb.minY }, weight: 1 },
      { p: { x: bb.maxX, y: bb.minY }, weight: 1 },
      { p: { x: bb.maxX, y: bb.maxY }, weight: 1 },
      { p: { x: bb.minX, y: bb.maxY }, weight: 1 },
      { p: { x: bb.cx, y: bb.cy }, weight: 1 },
      // centre of each textbox edge
      { p: { x: bb.cx, y: bb.minY }, weight: 0.85 },
      { p: { x: bb.maxX, y: bb.cy }, weight: 0.85 },
      { p: { x: bb.cx, y: bb.maxY }, weight: 0.85 },
      { p: { x: bb.minX, y: bb.cy }, weight: 0.85 },
    );
  } else {
    const pts = item.points;
    for (const p of pts) out.push({ p, weight: 1 });
    if (pts.length >= 3) out.push({ p: ringCentroid(pts), weight: 1 });
    // every edge midpoint of a moving polygon can catch (or be caught by) other points of interest
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      out.push({ p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, weight: 0.85 });
    }
  }
  return out;
}

export interface MoveSnapResult {
  delta: Vec2;
  /** the caught point of interest for the indicator (null for grid / none) */
  snap: SnapResult | null;
}

/**
 * Catching for a whole-shape move: every point of interest of the moving item
 * (vertices, centres, quadrants, midpoints) is tested against the stationary
 * drawing, so a corner can land on another shape's corner, centre or edge.
 * The grabbed point gets priority and may also settle on the mm grid.
 */
export function snapMove(
  doc: Doc,
  item: Item,
  rawDelta: Vec2,
  radiusMm: number,
  grabIndex: number,
  grid: boolean,
): MoveSnapResult {
  return snapMoveMany(doc, [item], rawDelta, radiusMm, item.id, grabIndex, grid);
}

/**
 * Catching for moving a whole selection: every point of interest of every
 * moving item (corners, centres, quadrants, edge midpoints) is tested against
 * the stationary drawing. `grabItemId` + `grabIndex` identify the grabbed
 * point (it gets priority and may settle on the mm grid). Points of interest
 * always beat "On edge" catches.
 */
export function snapMoveMany(
  doc: Doc,
  items: Item[],
  rawDelta: Vec2,
  radiusMm: number,
  grabItemId: string | null,
  grabIndex: number,
  grid: boolean,
): MoveSnapResult {
  const exclude = new Set(items.map((it) => it.id));
  type Best = { delta: Vec2; snap: SnapResult; score: number };
  let bestPoi: Best | null = null;
  let bestEdge: Best | null = null;
  let anchor: Vec2 | null = null;
  for (const item of items) {
    const pois = movePois(item);
    for (let i = 0; i < pois.length; i++) {
      const poi = pois[i];
      const isGrab = item.id === grabItemId && i === grabIndex;
      if (isGrab) anchor = poi.p;
      const moved = { x: poi.p.x + rawDelta.x, y: poi.p.y + rawDelta.y };
      // points of interest and edges first; the mm grid is only a fallback
      const snap = findSnap(doc, moved, radiusMm, { excludeItemIds: exclude, grid: false });
      if (!snap) continue;
      const corr = sub(snap.p, moved);
      const d = len(corr);
      if (d > radiusMm) continue;
      const score = d / (poi.weight * (isGrab ? 1.6 : 1));
      const cand: Best = { delta: add(rawDelta, corr), snap, score };
      if (snap.kind === 'edge') {
        if (!bestEdge || score < bestEdge.score) bestEdge = cand;
      } else if (!bestPoi || score < bestPoi.score) {
        bestPoi = cand;
      }
    }
  }
  // Points of interest (corners, centres, midpoints — text box edge centres included) always
  // beat an "On edge" catch while moving, just as they do for a single snapping point.
  const best = bestPoi ?? bestEdge;
  if (best) return { delta: best.delta, snap: best.snap };

  // nothing caught: settle on whole millimetres (the grabbed point, or the move itself)
  if (!grid) return { delta: rawDelta, snap: null };
  if (anchor) {
    const mx = anchor.x + rawDelta.x;
    const my = anchor.y + rawDelta.y;
    return { delta: { x: rawDelta.x + (Math.round(mx) - mx), y: rawDelta.y + (Math.round(my) - my) }, snap: null };
  }
  return { delta: { x: Math.round(rawDelta.x), y: Math.round(rawDelta.y) }, snap: null };
}
