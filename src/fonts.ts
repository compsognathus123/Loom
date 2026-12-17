import { type Seg, clamp, dist, distPointSegment, rotateAround } from './geometry';
import { RAW_FONTS } from './fontData';
import type { Item, TextAlign, TextStyle, Vec2 } from './types';

/** The available "font arts". */
export type FontId = 'engrave' | 'sans' | 'serif' | 'script' | 'display' | 'mono';

export interface FontInfo {
  id: FontId;
  label: string;
  hint: string;
  /** single-stroke engraving font: open strokes only (no closed fills) */
  stroke: boolean;
}

export const ENGRAVE: FontId = 'engrave';
export const SANS: FontId = 'sans';

export const FONTS: FontInfo[] = Object.entries(RAW_FONTS).map(([id, f]) => ({
  id: id as FontId,
  label: f.label,
  hint: f.hint,
  stroke: !!f.stroke,
}));

export function isFontId(v: unknown): v is FontId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(RAW_FONTS, v);
}

export function fontInfo(id: string | undefined): FontInfo {
  const found = FONTS.find((f) => f.id === id);
  return found ?? FONTS.find((f) => f.id === SANS) ?? FONTS[0];
}

export function isStrokeFont(id: string | undefined): boolean {
  return fontInfo(id).stroke;
}

/** Hatch line directions (degrees in the text frame): horizontal, diagonal, vertical. */
export const HATCH_ANGLES = [0, 45, 90] as const;
export function normaliseHatchAngle(v: unknown): number {
  return v === 45 || v === 90 ? v : 0;
}

export const TEXT_LIMITS = {
  minSize: 2,
  maxSize: 1000,
  minTracking: -20,
  maxTracking: 100,
  minLeading: 0.6,
  maxLeading: 4,
  minHatch: 0.05,
  maxHatch: 5,
  maxChars: 120,
};

export interface TextDefaults {
  font: FontId;
  size: number;
  tracking: number;
  leading: number;
  hatch: number;
  style: TextStyle;
  align: TextAlign;
  hatchAngle: number;
}

export const TEXT_DEFAULTS: TextDefaults = {
  font: SANS,
  size: 20,
  tracking: 0.6,
  leading: 1.25,
  hatch: 0.4,
  style: 'outline',
  align: 'left',
  hatchAngle: 0,
};

export function textStyleOf(item: Item): TextStyle {
  if (isStrokeFont(item.font)) return 'outline';
  return item.textStyle === 'fill' ? 'fill' : 'outline';
}

export function fontMetrics(id: string | undefined): { asc: number; desc: number; upm: number } {
  const f = RAW_FONTS[fontInfo(id).id];
  return { asc: f.asc, desc: f.desc, upm: f.upm };
}

// ---------------------------------------------------------------- glyph parsing

interface Poly {
  pts: Vec2[];
  closed: boolean;
}

interface ParsedGlyph {
  adv: number;
  polys: Poly[];
}

const glyphCache = new Map<string, ParsedGlyph | null>();

function quadSteps(p0: Vec2, c: Vec2, p1: Vec2): number {
  const len = dist(p0, c) + dist(c, p1);
  return Math.round(clamp(Math.ceil(len / 7), 3, 40));
}

function cubicSteps(p0: Vec2, c1: Vec2, c2: Vec2, p1: Vec2): number {
  const len = dist(p0, c1) + dist(c1, c2) + dist(c2, p1);
  return Math.round(clamp(Math.ceil(len / 7), 3, 48));
}

/** Parse the compact glyph path (M/L/Q/C/Z) into flattened polylines in font units. */
function parsePath(d: string): Poly[] {
  const polys: Poly[] = [];
  if (!d) return polys;
  const tokens = d.match(/[MLQCZ]|-?\d+(?:\.\d+)?/g) ?? [];
  let i = 0;
  let cmd = '';
  let cur: Vec2[] | null = null;
  let pen: Vec2 = { x: 0, y: 0 };

  const flush = (closed: boolean): void => {
    if (cur && cur.length >= 2) polys.push({ pts: cur, closed });
    cur = null;
  };
  const num = (): number => Number(tokens[i++]);

  while (i < tokens.length) {
    const t = tokens[i];
    if (t === 'M' || t === 'L' || t === 'Q' || t === 'C' || t === 'Z') {
      cmd = t;
      i++;
      if (cmd === 'Z') {
        flush(true);
        continue;
      }
    }
    if (cmd === 'Z' || !cmd) {
      i++;
      continue;
    }
    if (cmd === 'M' || cmd === 'L') {
      if (i + 1 >= tokens.length) break;
      const p = { x: num(), y: num() };
      if (cmd === 'M') {
        flush(false);
        cur = [p];
        cmd = 'L'; // extra pairs after M are implicit lineto
      } else {
        if (!cur) cur = [pen];
        cur.push(p);
      }
      pen = p;
    } else if (cmd === 'Q') {
      if (i + 3 >= tokens.length) break;
      const c = { x: num(), y: num() };
      const p = { x: num(), y: num() };
      if (!cur) cur = [pen];
      const n = quadSteps(pen, c, p);
      for (let k = 1; k <= n; k++) {
        const s = k / n;
        const u = 1 - s;
        cur.push({
          x: u * u * pen.x + 2 * u * s * c.x + s * s * p.x,
          y: u * u * pen.y + 2 * u * s * c.y + s * s * p.y,
        });
      }
      pen = p;
    } else if (cmd === 'C') {
      if (i + 5 >= tokens.length) break;
      const c1 = { x: num(), y: num() };
      const c2 = { x: num(), y: num() };
      const p = { x: num(), y: num() };
      if (!cur) cur = [pen];
      const n = cubicSteps(pen, c1, c2, p);
      for (let k = 1; k <= n; k++) {
        const s = k / n;
        const u = 1 - s;
        cur.push({
          x: u * u * u * pen.x + 3 * u * u * s * c1.x + 3 * u * s * s * c2.x + s * s * s * p.x,
          y: u * u * u * pen.y + 3 * u * u * s * c1.y + 3 * u * s * s * c2.y + s * s * s * p.y,
        });
      }
      pen = p;
    }
  }
  flush(false);
  return polys;
}

function rawGlyph(font: FontId, ch: string): [number, string] | null {
  const f = RAW_FONTS[font];
  return f?.glyphs[ch] ?? null;
}

function parseGlyph(font: FontId, ch: string): ParsedGlyph | null {
  const key = `${font}\u0000${ch}`;
  if (glyphCache.has(key)) return glyphCache.get(key) ?? null;
  const raw = rawGlyph(font, ch);
  if (!raw) {
    glyphCache.set(key, null);
    return null;
  }
  const parsed: ParsedGlyph = { adv: raw[0], polys: parsePath(raw[1]) };
  glyphCache.set(key, parsed);
  return parsed;
}

// ---------------------------------------------------------------- layout

export interface TextPoly {
  pts: Vec2[];
  closed: boolean;
}

export interface RectBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
}

export interface TextLayout {
  sig: string;
  font: FontId;
  stroke: boolean;
  /** text frame: baseline of line 1 at y = 0, pen starts at x = 0 */
  local: TextPoly[];
  /** world space: rotation + anchor applied */
  world: TextPoly[];
  lb: RectBox;
  wb: RectBox;
  segs?: Seg[];
  hatch?: { key: string; segs: Seg[] };
}

function boxOfPoints(pts: Vec2[], fallback: Vec2 = { x: 0, y: 0 }): RectBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) {
    minX = maxX = fallback.x;
    minY = maxY = fallback.y;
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

const layoutCache = new Map<string, TextLayout>();

const r4 = (v: number): number => Math.round(v * 1e4) / 1e4;

/** Lay out a text item's glyph outlines in its own frame and in world space. */
export function textLayout(item: Item): TextLayout {
  const anchor = item.points[0] ?? { x: 0, y: 0 };
  const rot = item.rotation ?? 0;
  const font = isFontId(item.font) ? item.font : SANS;
  const stroke = isStrokeFont(font);
  const text = (item.text ?? '').replace(/\r\n?/g, '\n');
  const size = clamp(item.fontSize ?? TEXT_DEFAULTS.size, TEXT_LIMITS.minSize, TEXT_LIMITS.maxSize);
  const tracking = item.tracking ?? 0;
  const leading = clamp(item.leading ?? TEXT_DEFAULTS.leading, TEXT_LIMITS.minLeading, TEXT_LIMITS.maxLeading);
  const align: TextAlign = item.textAlign === 'center' || item.textAlign === 'right' ? item.textAlign : 'left';
  const sig = `${text}\u0001${font}\u0001${r4(size)}\u0001${r4(tracking)}\u0001${r4(leading)}\u0001${align}\u0001${r4(rot)}\u0001${r4(anchor.x)}\u0001${r4(anchor.y)}`;

  const hit = layoutCache.get(item.id);
  if (hit && hit.sig === sig) return hit;

  const k = size / 1000;
  const local: TextPoly[] = [];
  const lines = text.split('\n');
  const fallbackGlyph = parseGlyph(font, '?');
  const spaceAdv = (rawGlyph(font, ' ') ?? [450])[0];
  for (let li = 0; li < lines.length; li++) {
    const y = -li * size * leading;
    // first pass: resolve glyphs and the line's advance width
    const run: Array<{ g: ParsedGlyph | null; adv: number }> = [];
    let width = 0;
    for (const ch of Array.from(lines[li])) {
      if (ch === '\t') {
        const adv = spaceAdv * k * 4;
        run.push({ g: null, adv });
        width += adv + tracking;
        continue;
      }
      const g = parseGlyph(font, ch) ?? (ch === ' ' ? null : fallbackGlyph);
      const adv = g ? g.adv * k : (ch === ' ' ? spaceAdv : (fallbackGlyph?.adv ?? 500)) * k;
      run.push({ g, adv });
      width += adv + tracking;
    }
    if (run.length) width -= tracking; // no tracking after the last glyph
    // alignment: each line starts at, is centred on, or ends at the anchor's x
    let penX = align === 'center' ? -width / 2 : align === 'right' ? -width : 0;
    for (const { g, adv } of run) {
      if (g && g.polys.length) {
        for (const poly of g.polys) {
          local.push({
            pts: poly.pts.map((p) => ({ x: penX + p.x * k, y: y + p.y * k })),
            closed: poly.closed,
          });
        }
      }
      penX += adv + tracking;
    }
  }

  const allLocal: Vec2[] = [];
  for (const pl of local) for (const p of pl.pts) allLocal.push(p);
  const lb = boxOfPoints(allLocal, { x: 0, y: 0 });
  const world: TextPoly[] = local.map((pl) => ({
    pts: pl.pts.map((p) => {
      const r = rotateAround(p, { x: 0, y: 0 }, rot);
      return { x: r.x + anchor.x, y: r.y + anchor.y };
    }),
    closed: pl.closed,
  }));
  const allWorld: Vec2[] = [];
  for (const pl of world) for (const p of pl.pts) allWorld.push(p);
  const wb = boxOfPoints(allWorld, anchor);

  const layout: TextLayout = { sig, font, stroke, local, world, lb, wb };
  layoutCache.set(item.id, layout);
  return layout;
}

/** Segments of the text outline (contours for typefaces, strokes for the engraving font). */
export function textSegments(item: Item): Seg[] {
  const lay = textLayout(item);
  if (lay.segs) return lay.segs;
  const segs: Seg[] = [];
  for (const pl of lay.world) {
    const pts = pl.pts;
    for (let i = 1; i < pts.length; i++) segs.push([pts[i - 1], pts[i]]);
    if (pl.closed && pts.length >= 3) segs.push([pts[pts.length - 1], pts[0]]);
  }
  lay.segs = segs;
  return segs;
}

/**
 * Solid hatch: parallel lines in the text's own frame (relative to its
 * baseline), clipped to the glyph interiors with the nonzero winding rule so
 * holes (o, a, B …) stay empty. `spacing` is the distance between lines in mm.
 */
export function textHatchSegments(item: Item, spacing?: number): Seg[] {
  const lay = textLayout(item);
  if (lay.stroke) return [];
  const gap = clamp(spacing ?? item.hatch ?? TEXT_DEFAULTS.hatch, TEXT_LIMITS.minHatch, TEXT_LIMITS.maxHatch);
  const deg = normaliseHatchAngle(item.hatchAngle);
  const key = `${r4(gap).toFixed(2)}:${deg}`;
  if (lay.hatch && lay.hatch.key === key) return lay.hatch.segs;

  const closed = lay.local.filter((pl) => pl.closed && pl.pts.length >= 3);
  const segs: Seg[] = [];
  if (closed.length) {
    const anchor = item.points[0] ?? { x: 0, y: 0 };
    const rot = item.rotation ?? 0;
    const phi = (deg * Math.PI) / 180;
    const cs = Math.cos(phi);
    const sn = Math.sin(phi);
    // work in (u, v): u runs along the hatch lines, v is the step between them
    const rotated = closed.map((pl) => ({
      closed: true as const,
      pts: pl.pts.map((p) => ({ x: p.x * cs + p.y * sn, y: -p.x * sn + p.y * cs })),
    }));
    const toWorld = (u: number, v: number): Vec2 => {
      const localP = { x: u * cs - v * sn, y: u * sn + v * cs };
      const p = rotateAround(localP, { x: 0, y: 0 }, rot);
      return { x: p.x + anchor.x, y: p.y + anchor.y };
    };
    const bx = boxOfPoints(
      rotated.flatMap((pl) => pl.pts),
      { x: 0, y: 0 },
    );
    const startV = bx.minY + gap / 2;
    for (let v = startV; v < bx.maxY; v += gap) {
      const xs: { x: number; dir: number }[] = [];
      for (const pl of rotated) {
        const pts = pl.pts;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const a = pts[j];
          const b = pts[i];
          if (a.y <= v && b.y > v) {
            xs.push({ x: a.x + ((v - a.y) / (b.y - a.y)) * (b.x - a.x), dir: 1 });
          } else if (b.y <= v && a.y > v) {
            xs.push({ x: a.x + ((v - a.y) / (b.y - a.y)) * (b.x - a.x), dir: -1 });
          }
        }
      }
      if (xs.length < 2) continue;
      xs.sort((p, q) => p.x - q.x);
      let winding = 0;
      let start: number | null = null;
      let i = 0;
      while (i < xs.length) {
        const gx = xs[i].x;
        let gdir = 0;
        while (i < xs.length && Math.abs(xs[i].x - gx) <= 1e-3) {
          gdir += xs[i].dir;
          i++;
        }
        const before = winding;
        winding += gdir;
        if (before === 0 && winding !== 0) start = gx;
        else if (before !== 0 && winding === 0 && start !== null) {
          if (gx - start > 0.03) segs.push([toWorld(start, v), toWorld(gx, v)]);
          start = null;
        }
      }
    }
  }
  lay.hatch = { key, segs };
  return segs;
}

/** Inside-glyph test (even-odd across contours, which matches outer + hole) plus outline tolerance. */
export function textHitTest(item: Item, p: Vec2, tol: number): boolean {
  const lay = textLayout(item);
  const wb = lay.wb;
  if (p.x < wb.minX - tol || p.x > wb.maxX + tol || p.y < wb.minY - tol || p.y > wb.maxY + tol) return false;
  let inside = false;
  for (const pl of lay.world) {
    if (!pl.closed) continue;
    // ray cast against this contour
    let hit = false;
    const pts = pl.pts;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i];
      const b = pts[j];
      if (a.y > p.y !== b.y > p.y) {
        const x = a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x);
        if (p.x < x) hit = !hit;
      }
    }
    if (hit) inside = !inside;
  }
  if (inside) return true;
  for (const pl of lay.world) {
    const pts = pl.pts;
    for (let i = 1; i < pts.length; i++) {
      if (distPointSegment(p, pts[i - 1], pts[i]).d <= tol) return true;
    }
    if (pl.closed && pts.length >= 3 && distPointSegment(p, pts[pts.length - 1], pts[0]).d <= tol) return true;
  }
  return false;
}
