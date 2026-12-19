import { type Seg, clamp, dist } from './geometry';
import { findItem, itemBBox, itemPatternSig, itemRing, patternSegments } from './doc';
import { textHatchSegments, textLayout, textSegments } from './fonts';
import type { Doc, Item, Vec2 } from './types';

export interface JobTotals {
  seconds: number;
  /** engraved / cut path length in mm */
  path: number;
  /** rapid travel length in mm */
  travel: number;
  moves: number;
}

export interface Job extends JobTotals {
  lines: string[];
  /** estimated seconds per layout entry id */
  entrySeconds: Map<string, number>;
  /**
   * Line indices where a Pause row in the layout asks the streamer to stop:
   * after streaming lines[0..p) the laser is off and the app waits for
   * Continue before sending the rest. Always 3 < p < lines.length - 1.
   */
  pauses: number[];
}

/** assumed rapid rate for time estimates (mm/min) */
const RAPID = 4000;
export const TRACE_POWER = 2;
export const TRACE_SPEED = 2500;

export function fnum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  let s = n.toFixed(3);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

export function pctToS(pct: number, maxS: number): number {
  return Math.round((clamp(pct, 0, 100) / 100) * maxS);
}

export function passesFor(entry: { op: string; passes: number }): number {
  return entry.op === 'pattern' ? 1 : clamp(Math.round(entry.passes) || 1, 1, 50);
}

/** Greedy nearest-neighbour ordering reduces air time without changing the art. */
function orderSegments(segs: Seg[]): Seg[] {
  if (segs.length > 4000) return segs;
  const rest = segs.slice();
  const out: Seg[] = [];
  let cur: Vec2 = { x: 0, y: 0 };
  while (rest.length) {
    let best = 0;
    let bestD = Infinity;
    let flip = false;
    for (let i = 0; i < rest.length; i++) {
      const [a, b] = rest[i];
      const da = dist(cur, a);
      if (da < bestD) {
        bestD = da;
        best = i;
        flip = false;
      }
      const db = dist(cur, b);
      if (db < bestD) {
        bestD = db;
        best = i;
        flip = true;
      }
    }
    const [a, b] = rest.splice(best, 1)[0];
    const seg: Seg = flip ? [b, a] : [a, b];
    out.push(seg);
    cur = seg[1];
  }
  return out;
}

/** Ordered strings, cached per (cached) segment array so estimates stay cheap. */
const orderedCache = new WeakMap<Seg[], { sig: string; segs: Seg[] }>();

function orderedStrings(
  item: Parameters<typeof patternSegments>[0],
): Seg[] {
  const segs = patternSegments(item);
  if (!segs.length) return segs;
  const sig = itemPatternSig(item);
  const hit = orderedCache.get(segs);
  if (hit && hit.sig === sig) return hit.segs;
  const o = orderSegments(segs);
  orderedCache.set(segs, { sig, segs: o });
  return o;
}

/**
 * Turn the layout list (top to bottom) into one GRBL program.
 * Patterns ignore `passes`; outlines and lines honour it.
 */
export function buildJob(doc: Doc, maxS = 1000): Job {
  const lines: string[] = ['G21', 'G90', 'M5'];
  const entrySeconds = new Map<string, number>();
  const pauseAt: number[] = [];
  let path = 0;
  let travel = 0;
  let moves = 0;
  let seconds = 0;
  let cur: Vec2 = { x: 0, y: 0 };

  for (const entry of doc.layout) {
    // a Pause row marks the spot in the program where plotting should wait for Continue
    if (entry.op === 'pause') {
      pauseAt.push(lines.length);
      continue;
    }
    const item = findItem(doc, entry.itemId);
    if (!item) continue;
    const feed = clamp(entry.speed, 10, 30000);
    const s = pctToS(entry.power, maxS);
    const passes = passesFor(entry);
    let ePath = 0;
    let eTravel = 0;
    let needF = true;
    const g1 = (p: Vec2): string => {
      const f = needF ? ` F${fnum(feed)}` : '';
      needF = false;
      return `G1 X${fnum(p.x)} Y${fnum(p.y)}${f}`;
    };

    if (item.kind === 'text') {
      // text: outline = glyph contours / strokes, fill = solid hatch lines
      const segs = entry.op === 'fill' ? textHatchSegments(item, item.hatch) : entry.op === 'outline' ? textSegments(item) : [];
      if (!segs.length) continue;
      lines.push(`M4 S${s}`);
      for (let pass = 0; pass < passes; pass++) {
        for (const [a, b] of segs) {
          eTravel += dist(cur, a);
          lines.push(`G0 X${fnum(a.x)} Y${fnum(a.y)}`);
          lines.push(g1(b));
          ePath += dist(a, b);
          cur = b;
          moves++;
        }
      }
    } else if (entry.op === 'pattern') {
      if (!item.pattern || item.kind === 'line') continue;
      const segs = orderedStrings(item);
      if (!segs.length) continue;
      lines.push(`M4 S${s}`);
      for (const [a, b] of segs) {
        eTravel += dist(cur, a);
        lines.push(`G0 X${fnum(a.x)} Y${fnum(a.y)}`);
        lines.push(g1(b));
        ePath += dist(a, b);
        cur = b;
        moves++;
      }
    } else if (entry.op === 'outline') {
      if (item.kind === 'line') continue;
      const ring = itemRing(item);
      if (ring.length < 2) continue;
      lines.push(`M4 S${s}`);
      for (let pass = 0; pass < passes; pass++) {
        eTravel += dist(cur, ring[0]);
        lines.push(`G0 X${fnum(ring[0].x)} Y${fnum(ring[0].y)}`);
        for (let i = 1; i < ring.length; i++) {
          lines.push(g1(ring[i]));
          ePath += dist(ring[i - 1], ring[i]);
        }
        lines.push(g1(ring[0]));
        ePath += dist(ring[ring.length - 1], ring[0]);
        cur = ring[0];
        moves++;
      }
    } else {
      if (item.kind !== 'line' || item.points.length < 2) continue;
      const [a, b] = item.points;
      lines.push(`M4 S${s}`);
      for (let pass = 0; pass < passes; pass++) {
        eTravel += dist(cur, a);
        lines.push(`G0 X${fnum(a.x)} Y${fnum(a.y)}`);
        lines.push(g1(b));
        ePath += dist(a, b);
        cur = b;
        moves++;
      }
    }

    const eSec = (ePath / feed) * 60 + (eTravel / RAPID) * 60;
    path += ePath;
    travel += eTravel;
    seconds += eSec;
    entrySeconds.set(entry.id, eSec);
  }

  lines.push('M5');
  // keep only pauses that sit between two emitted parts: not before the first piece (p = 3)
  // and not after the last piece (p = final M5 index); duplicates collapse.
  const pauses = [...new Set(pauseAt.filter((p) => p > 3 && p < lines.length - 1))].sort((a, b) => a - b);
  return { lines, seconds, path, travel, moves, entrySeconds, pauses };
}

/** Fast estimate of the layout (no strings built). */
export function estimateJob(doc: Doc, maxS = 1000): Job {
  return buildJob(doc, maxS);
}

/**
 * Translate the absolute X/Y words of a program's G0/G1 lines by (dx, dy).
 * Used to stream sheet coordinates when the software zero differs from the
 * controller's work zero (see "Zero here" / "Set cursor position").
 * Realtime, modal (G21/G90/M4/M5) and $ lines are untouched.
 */
export function shiftProgram(lines: string[], dx: number, dy: number): string[] {
  if (dx === 0 && dy === 0) return lines.slice();
  return lines.map((line) => {
    if (!line.startsWith('G0 ') && !line.startsWith('G1 ')) return line;
    return line
      .replace(/X(-?\d+(?:\.\d+)?)/, (_, v: string) => `X${fnum(Number(v) + dx)}`)
      .replace(/Y(-?\d+(?:\.\d+)?)/, (_, v: string) => `Y${fnum(Number(v) + dy)}`);
  });
}

/**
 * Split a job into streaming chunks at its Pause rows. Without pauses the
 * whole program is one chunk. Otherwise every pause ends a chunk with an `M5`
 * (laser off while waiting); the next chunk starts with the next piece's own
 * `M4 S…` line, and the last chunk keeps the program's final `M5`.
 */
export function jobChunks(job: Job): string[][] {
  if (!job.pauses.length) return [job.lines.slice()];
  const chunks: string[][] = [];
  let start = 0;
  for (const p of job.pauses) {
    chunks.push([...job.lines.slice(start, p), 'M5']);
    start = p;
  }
  chunks.push(job.lines.slice(start));
  return chunks;
}

/** Union bounding box of every item referenced by the layout, or null. */
export function jobBounds(doc: Doc): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  for (const entry of doc.layout) {
    if (entry.op === 'pause') continue;
    const item = findItem(doc, entry.itemId);
    if (!item) continue;
    any = true;
    const b = itemBounds(item, entry.op === 'pattern');
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return any ? { minX, minY, maxX, maxY } : null;
}

function itemBounds(item: import('./types').Item, withPattern: boolean): { minX: number; minY: number; maxX: number; maxY: number; w: number; h: number } {
  if (item.kind === 'text') {
    const b = itemBBox(item);
    return { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY, w: b.w, h: b.h };
  }
  const ring = item.kind === 'line' ? item.points : itemRing(item);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of ring) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (withPattern && item.pattern && item.kind !== 'line' && item.pattern.margin > 0) {
    const m = item.pattern.margin;
    minX -= m;
    minY -= m;
    maxX += m;
    maxY += m;
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

/** Trace the job's bounding box with the laser off. */
export function buildFrame(doc: Doc): Job | null {
  const b = jobBounds(doc);
  if (!b) return null;
  const corners: Vec2[] = [
    { x: b.minX, y: b.minY },
    { x: b.maxX, y: b.minY },
    { x: b.maxX, y: b.maxY },
    { x: b.minX, y: b.maxY },
    { x: b.minX, y: b.minY },
  ];
  const lines: string[] = ['G21', 'G90', 'M5'];
  let cur: Vec2 = { x: 0, y: 0 };
  let travel = 0;
  for (const c of corners) {
    lines.push(`G0 X${fnum(c.x)} Y${fnum(c.y)}`);
    travel += dist(cur, c);
    cur = c;
  }
  return {
    lines,
    seconds: (travel / RAPID) * 60,
    path: 0,
    travel,
    moves: corners.length,
    entrySeconds: new Map(),
    pauses: [],
  };
}

/** Low-power trace along the outlines of everything in the layout. */
export function buildTrace(doc: Doc, maxS = 1000): Job | null {  const seen = new Set<string>();
  const geoms: Array<{ pts: Vec2[]; closed: boolean }> = [];
  for (const entry of doc.layout) {
    if (entry.op === 'pause') continue;
    if (seen.has(entry.itemId)) continue;
    const item = findItem(doc, entry.itemId);
    if (!item) continue;
    seen.add(entry.itemId);
    if (item.kind === 'line') geoms.push({ pts: item.points, closed: false });
    else if (item.kind === 'text') {
      for (const pl of textLayout(item).world) {
        if (pl.pts.length >= 2) geoms.push({ pts: pl.pts, closed: pl.closed });
      }
    } else geoms.push({ pts: itemRing(item), closed: true });
  }
  if (!geoms.length) return null;

  const lines: string[] = ['G21', 'G90', 'M5', `M4 S${pctToS(TRACE_POWER, maxS)}`];
  let cur: Vec2 = { x: 0, y: 0 };
  let path = 0;
  let travel = 0;
  for (const g of geoms) {
    if (g.pts.length < 2) continue;
    travel += dist(cur, g.pts[0]);
    lines.push(`G0 X${fnum(g.pts[0].x)} Y${fnum(g.pts[0].y)}`);
    let needF = true;
    const g1 = (p: Vec2): void => {
      const f = needF ? ` F${TRACE_SPEED}` : '';
      needF = false;
      lines.push(`G1 X${fnum(p.x)} Y${fnum(p.y)}${f}`);
    };
    for (let i = 1; i < g.pts.length; i++) {
      g1(g.pts[i]);
      path += dist(g.pts[i - 1], g.pts[i]);
    }
    if (g.closed) {
      g1(g.pts[0]);
      path += dist(g.pts[g.pts.length - 1], g.pts[0]);
    }
    cur = g.closed ? g.pts[0] : g.pts[g.pts.length - 1];
  }
  lines.push('M5');
  return {
    lines,
    seconds: (path / TRACE_SPEED) * 60 + (travel / RAPID) * 60,
    path,
    travel,
    moves: geoms.length,
    entrySeconds: new Map(),
    pauses: [],
  };
}

export type JobOp =
  | { op: 'pattern'; item: Item; segs: Seg[] }
  | { op: 'outline'; item: Item }
  | { op: 'line'; item: Item }
  | { op: 'fill'; item: Item; segs: Seg[] };

/**
 * Exactly what the laser will draw, in layout order: pattern strings only for
 * Pattern rows, outlines only for Outline rows, lines only for Line rows, hatch
 * or contour lines for text Fill / Outline rows. The Laser section renders
 * this so the sheet shows nothing else.
 */
export function jobOps(doc: Doc): JobOp[] {
  const ops: JobOp[] = [];
  for (const entry of doc.layout) {
    if (entry.op === 'pause') continue;
    const item = findItem(doc, entry.itemId);
    if (!item) continue;
    if (item.kind === 'text') {
      if (entry.op === 'outline') {
        if (textSegments(item).length) ops.push({ op: 'outline', item });
      } else if (entry.op === 'fill') {
        const segs = textHatchSegments(item, item.hatch);
        if (segs.length) ops.push({ op: 'fill', item, segs });
      }
    } else if (entry.op === 'pattern') {
      if (!item.pattern || item.kind === 'line') continue;
      const segs = patternSegments(item);
      if (segs.length) ops.push({ op: 'pattern', item, segs });
    } else if (entry.op === 'outline') {
      if (item.kind !== 'line') ops.push({ op: 'outline', item });
    } else if (entry.op === 'line') {
      if (item.kind === 'line') ops.push({ op: 'line', item });
    }
  }
  return ops;
}
