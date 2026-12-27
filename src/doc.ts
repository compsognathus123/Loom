import {
  type BBox,
  type Ring,
  type Seg,
  angleOf,
  bboxOf,
  circleRing,
  clamp,
  dist,
  normDeg,
  pointInRing,
  rotateAround,
  roundTo,
} from './geometry';
import { generatePattern, normaliseWeaveStyle } from './pattern';
import {
  SANS,
  TEXT_DEFAULTS,
  TEXT_LIMITS,
  isFontId,
  isStrokeFont,
  normaliseHatchAngle,
  textHitTest,
  textLayout,
} from './fonts';
import type { Doc, Entry, Item, Kind, Op, Pattern, Project, Sheet, Vec2 } from './types';

export const COLORS = ['#cf5a1e', '#2f5d8c', '#3f7a5c', '#8a4f7d', '#c08a1e', '#3a3630'];

export const OP_LABEL: Record<Op, string> = { pattern: 'Pattern', outline: 'Outline', line: 'Line', fill: 'Fill' };

export function paletteColor(index: number): string {
  return COLORS[((index % COLORS.length) + COLORS.length) % COLORS.length];
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `id-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

export function newDoc(): Doc {
  return {
    sheet: { w: 410, h: 400 },
    items: [],
    layout: [],
    counters: { polygon: 0, circle: 0, line: 0, text: 0 },
  };
}

export function cloneDoc(doc: Doc): Doc {
  return structuredClone(doc);
}

export function docsEqual(a: Doc, b: Doc): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A fresh sheet with its own empty drawing + layout on the given work area. */
export function newSheet(name: string, size = { w: 410, h: 400 }): Sheet {
  const doc = newDoc();
  doc.sheet = { w: size.w, h: size.h };
  return { id: newId(), name, doc };
}

export function newProject(): Project {
  return { sheets: [newSheet('Sheet 1')], seq: 2 };
}

/** Wrap a single Doc (older project files / storage) as a one-sheet project. */
export function projectFromDoc(doc: Doc, name = 'Sheet 1'): Project {
  return { sheets: [{ id: newId(), name, doc }], seq: 2 };
}

export function cloneProject(p: Project): Project {
  return structuredClone(p);
}

export function projectsEqual(a: Project, b: Project): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function findItem(doc: Doc, id: string): Item | undefined {
  return doc.items.find((i) => i.id === id);
}

export function findEntry(doc: Doc, id: string): Entry | undefined {
  return doc.layout.find((e): e is Entry => e.id === id && e.op !== 'pause');
}

export function defaultPattern(): Pattern {
  return { n: 90, t: 37, float: false, phase: 0, margin: 0, style: 'classic' };
}

export function canFill(item: Item): boolean {
  return item.kind === 'polygon' || item.kind === 'circle';
}

export function opAllowed(item: Item, op: Op): boolean {
  if (item.kind === 'line') return op === 'line';
  if (item.kind === 'text') {
    if (op === 'outline') return true;
    if (op === 'fill') return !isStrokeFont(item.font);
    return false;
  }
  if (op === 'fill') return false;
  if (op === 'pattern') return !!item.pattern;
  return op === 'outline';
}

/** World-space outline ring (mm). Circles are sampled on demand. Text has no single ring. */
export function itemRing(item: Item): Ring {
  if (item.kind === 'circle') {
    const c = item.points[0] ?? { x: 0, y: 0 };
    return circleRing(c.x, c.y, Math.max(0.5, item.radius ?? 1));
  }
  if (item.kind === 'text') return [];
  return item.points;
}

export function itemBBox(item: Item): BBox {
  if (item.kind === 'text') return textLayout(item).wb;
  if (item.kind === 'circle') {
    const c = item.points[0] ?? { x: 0, y: 0 };
    const r = Math.max(0.5, item.radius ?? 1);
    return bboxOf([
      { x: c.x - r, y: c.y - r },
      { x: c.x + r, y: c.y + r },
    ]);
  }
  return bboxOf(item.points);
}

export function itemCenter(item: Item): Vec2 {
  const b = itemBBox(item);
  return { x: b.cx, y: b.cy };
}

export function lineLength(item: Item): number {
  if (item.kind !== 'line' || item.points.length < 2) return 0;
  return dist(item.points[0], item.points[1]);
}

/** Absolute heading of a line in degrees, (-180, 180]. */
export function lineAngle(item: Item): number {
  if (item.kind !== 'line' || item.points.length < 2) return 0;
  return angleOf(item.points[0], item.points[1]);
}

/** Polygon made by the Triangle tool (equilateral base = points[0] → points[1]). */
export function isEqui(item: Item): boolean {
  return item.kind === 'polygon' && !!item.equi && item.points.length === 3;
}

/** Heading of the base edge (points[0] → points[1]) relative to the canvas +X axis, (-180, 180]. */
export function baseAngle(item: Item): number {
  if (item.points.length < 2) return 0;
  return angleOf(item.points[0], item.points[1]);
}

/** Side length of the triangle's base edge in mm. */
export function baseSide(item: Item): number {
  if (item.points.length < 2) return 0;
  return dist(item.points[0], item.points[1]);
}

export function moveItem(item: Item, dx: number, dy: number): void {
  item.points = item.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

export function rotateItem(item: Item, pivot: Vec2, deltaDeg: number): void {
  item.points = item.points.map((p) => rotateAround(p, pivot, deltaDeg));
  if (item.kind !== 'circle') item.rotation = normDeg(item.rotation + deltaDeg);
}

/** Uniform scale about a world anchor. */
export function scaleItem(item: Item, anchor: Vec2, s: number): void {
  item.points = item.points.map((p) => ({
    x: anchor.x + (p.x - anchor.x) * s,
    y: anchor.y + (p.y - anchor.y) * s,
  }));
  if (item.kind === 'circle') item.radius = Math.max(0.5, (item.radius ?? 1) * s);
  if (item.kind === 'text') {
    item.fontSize = clamp((item.fontSize ?? TEXT_DEFAULTS.size) * s, TEXT_LIMITS.minSize, TEXT_LIMITS.maxSize);
    item.tracking = clamp((item.tracking ?? 0) * s, TEXT_LIMITS.minTracking, TEXT_LIMITS.maxTracking);
  }
}

/** Resize a polygon to the given bounding box, anchored at its bottom-left. */
export function resizePolygon(item: Item, w: number, h: number): void {
  if (item.kind !== 'polygon') return;
  const b = itemBBox(item);
  const sx = b.w > 1e-6 ? w / b.w : 1;
  const sy = b.h > 1e-6 ? h / b.h : 1;
  item.points = item.points.map((p) => ({
    x: b.minX + (p.x - b.minX) * sx,
    y: b.minY + (p.y - b.minY) * sy,
  }));
}

/** Even-odd hit test for the body of an item. */
export function hitItemBody(item: Item, p: Vec2, tol: number): boolean {
  if (item.kind === 'circle') {
    const c = item.points[0] ?? { x: 0, y: 0 };
    return dist(p, c) <= Math.max(0.5, item.radius ?? 1) + tol;
  }
  if (item.kind === 'text') return textHitTest(item, p, tol);
  if (item.kind === 'polygon') {
    if (pointInRing(p, item.points)) return true;
    return distToRingLocal(p, item.points) <= tol;
  }
  if (item.points.length < 2) return false;
  return distPointSegLocal(p, item.points[0], item.points[1]) <= tol;
}

function distPointSegLocal(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 1e-12 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

function distToRingLocal(p: Vec2, ring: Ring): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const d = distPointSegLocal(p, ring[i], ring[(i + 1) % ring.length]);
    if (d < best) best = d;
  }
  return best;
}

/** Does the line segment a→b touch or cross the axis-aligned rectangle? (Liang–Barsky) */
function segmentTouchesRect(a: Vec2, b: Vec2, r: BBox): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - r.minX, r.maxX - a.x, a.y - r.minY, r.maxY - a.y];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-12) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

/**
 * Does the item's geometry touch or overlap an axis-aligned rectangle?
 * Circles are tested exactly (not merely by their bounding box), polygons and
 * lines against their edges and vertices, text against its text frame.
 */
export function itemTouchesRect(item: Item, r: BBox): boolean {
  const b = itemBBox(item);
  if (b.maxX < r.minX || b.minX > r.maxX || b.maxY < r.minY || b.minY > r.maxY) return false;
  if (item.kind === 'circle') {
    const c = item.points[0] ?? { x: 0, y: 0 };
    const rr = Math.max(0.5, item.radius ?? 1);
    // distance from the centre to the closest point of the rectangle
    const dx = Math.max(r.minX - c.x, 0, c.x - r.maxX);
    const dy = Math.max(r.minY - c.y, 0, c.y - r.maxY);
    return dx * dx + dy * dy <= rr * rr + 1e-9;
  }
  if (item.kind === 'text') return true; // the text frame overlaps (bbox test above)
  const pts = item.points;
  if (item.kind === 'line') {
    return pts.length >= 2 ? segmentTouchesRect(pts[0], pts[1], r) : false;
  }
  if (pts.length < 2) return false;
  // any vertex inside the rectangle
  if (pts.some((p) => p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY)) return true;
  // the rectangle lies entirely inside the polygon (no vertex inside, no edge crossing)
  if (pts.length >= 3 && pointInRing({ x: r.cx, y: r.cy }, pts)) return true;
  // any edge touching or crossing the rectangle
  for (let i = 0; i < pts.length; i++) {
    if (segmentTouchesRect(pts[i], pts[(i + 1) % pts.length], r)) return true;
  }
  return false;
}

/** Every item in document (z) order whose geometry touches the rectangle. */
export function itemsTouchingRect(doc: Doc, r: BBox): Item[] {
  return doc.items.filter((it) => itemTouchesRect(it, r));
}

/**
 * Items sorted by name in natural order ("Circle 2" before "Circle 10",
 * case-insensitive); equal names keep their drawing order. Used by the
 * "Add from drawing" list and by Add All so rows are added in the same order.
 */
export function itemsByName(items: Item[]): Item[] {
  return items
    .map((item, i) => ({ item, i }))
    .sort((a, b) => {
      const c = a.item.name.localeCompare(b.item.name, 'en', { numeric: true, sensitivity: 'base' });
      return c !== 0 ? c : a.i - b.i;
    })
    .map((x) => x.item);
}

// ---------------------------------------------------------------- patterns

const cache = new Map<string, { sig: string; segs: Seg[] }>();

const r4 = (v: number): number => roundTo(v, 4);

/** Signature of everything a pattern depends on (geometry + parameters). */
export function itemPatternSig(item: Item): string {
  const p = item.pattern;
  if (!p) return '';
  const geo =
    item.kind === 'circle'
      ? `c:${r4(item.points[0]?.x ?? 0)},${r4(item.points[0]?.y ?? 0)},${r4(item.radius ?? 1)}`
      : item.points.map((q) => `${r4(q.x)},${r4(q.y)}`).join(';');
  return `${item.kind}|${geo}|${p.n}|${p.t}|${p.float ? 1 : 0}|${r4(p.phase)}|${r4(p.margin)}|${normaliseWeaveStyle(p.style)}`;
}

/** Cached world-space string segments for an item (same array while unchanged). */
export function patternSegments(item: Item): Seg[] {
  if (!item.pattern || item.kind === 'line') return [];
  const sig = itemPatternSig(item);
  const hit = cache.get(item.id);
  if (hit && hit.sig === sig) return hit.segs;
  const segs = generatePattern(itemRing(item), item.pattern).segments;
  cache.set(item.id, { sig, segs });
  return segs;
}

// ---------------------------------------------------------------- demo

export function demoDoc(): Doc {
  const doc = newDoc();
  doc.items = [
    {
      id: 'demo-circle',
      kind: 'circle',
      name: 'Circle 1',
      color: COLORS[0],
      points: [{ x: 266, y: 236 }],
      radius: 112,
      rotation: 0,
      pattern: { n: 121, t: 2, float: false, phase: 0, margin: 0, style: 'classic' },
    },
    {
      id: 'demo-poly',
      kind: 'polygon',
      name: 'Polygon 1',
      color: COLORS[1],
      points: [
        { x: 42, y: 52 },
        { x: 140, y: 44 },
        { x: 122, y: 150 },
        { x: 52, y: 170 },
      ],
      rotation: 0,
      pattern: { n: 84, t: 31, float: false, phase: 0, margin: 0, style: 'classic' },
    },
  ];
  doc.counters = { polygon: 1, circle: 1, line: 0, text: 0 };
  doc.layout = [
    { id: 'demo-e1', itemId: 'demo-circle', op: 'pattern', power: 32, speed: 3200, passes: 1 },
    { id: 'demo-e2', itemId: 'demo-poly', op: 'pattern', power: 36, speed: 3000, passes: 1 },
    { id: 'demo-e3', itemId: 'demo-circle', op: 'outline', power: 14, speed: 5000, passes: 1 },
    { id: 'demo-e4', itemId: 'demo-poly', op: 'outline', power: 14, speed: 5000, passes: 1 },
  ];
  return doc;
}

// ---------------------------------------------------------------- validation

function finite(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function validVec(v: unknown): v is Vec2 {
  return (
    !!v &&
    typeof v === 'object' &&
    Number.isFinite((v as Vec2).x) &&
    Number.isFinite((v as Vec2).y)
  );
}

function readPattern(raw: unknown): Pattern | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const n = clamp(Math.round(finite(p.n, 90)), 3, 10000);
  const float = !!p.float;
  const tRaw = finite(p.t, 37);
  const t = clamp(float ? tRaw : Math.round(tRaw), 0, 999);
  return {
    n,
    t,
    float,
    phase: clamp(finite(p.phase, 0), 0, 1),
    margin: clamp(finite(p.margin, 0), -20, 20),
    style: normaliseWeaveStyle(p.style),
  };
}

/** Validate untrusted JSON (localStorage) into a clean Doc, or null. */
export function sanitizeDoc(raw: unknown): Doc | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.items)) return null;
  const rawLayout = Array.isArray(r.layout) ? r.layout : [];
  const doc = newDoc();
  if (r.sheet && typeof r.sheet === 'object') {
    const s = r.sheet as Record<string, unknown>;
    doc.sheet = {
      w: clamp(finite(s.w, 410), 50, 3000),
      h: clamp(finite(s.h, 400), 50, 3000),
    };
  }
  if (r.counters && typeof r.counters === 'object') {
    const c = r.counters as Record<string, unknown>;
    doc.counters = {
      polygon: Math.max(0, Math.round(finite(c.polygon, 0))),
      circle: Math.max(0, Math.round(finite(c.circle, 0))),
      line: Math.max(0, Math.round(finite(c.line, 0))),
      text: Math.max(0, Math.round(finite(c.text, 0))),
    };
  }

  const ids = new Set<string>();
  for (const rawItem of r.items) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const it = rawItem as Record<string, unknown>;
    const kind = it.kind;
    if (kind !== 'polygon' && kind !== 'circle' && kind !== 'line' && kind !== 'text') continue;
    if (!Array.isArray(it.points) || !it.points.every(validVec)) continue;
    const points = (it.points as Vec2[]).map((p) => ({ x: p.x, y: p.y }));
    if (kind === 'circle' && points.length < 1) continue;
    if (kind === 'text' && points.length < 1) continue;
    if (kind === 'line' && points.length !== 2) continue;
    if (kind === 'polygon' && points.length < 3) continue;
    if (kind === 'polygon') points.length = Math.min(points.length, 400);
    if (kind === 'text') points.length = 1;
    const id = typeof it.id === 'string' && it.id && !ids.has(it.id) ? it.id : newId();
    ids.add(id);
    const defaultName = kind === 'text' ? `Text ${doc.counters.text + 1}` : kind;
    const item: Item = {
      id,
      kind,
      name: typeof it.name === 'string' && it.name ? it.name.slice(0, 60) : defaultName,
      color: typeof it.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(it.color) ? it.color : COLORS[0],
      points,
      rotation: normDeg(finite(it.rotation, 0)),
      pattern: kind === 'line' || kind === 'text' ? null : readPattern(it.pattern),
    };
    if (kind === 'circle') item.radius = clamp(finite(it.radius, 20), 0.5, 2000);
    if (kind === 'polygon' && it.equi === true && points.length === 3) item.equi = true;
    if (kind === 'text') {
      item.text =
        typeof it.text === 'string' ? it.text.replace(/\r\n?/g, '\n').slice(0, TEXT_LIMITS.maxChars) : 'Text';
      item.font = isFontId(it.font) ? it.font : SANS;
      item.fontSize = clamp(roundTo(finite(it.fontSize, TEXT_DEFAULTS.size), 1), TEXT_LIMITS.minSize, TEXT_LIMITS.maxSize);
      item.tracking = clamp(roundTo(finite(it.tracking, TEXT_DEFAULTS.tracking), 2), TEXT_LIMITS.minTracking, TEXT_LIMITS.maxTracking);
      item.leading = clamp(roundTo(finite(it.leading, TEXT_DEFAULTS.leading), 2), TEXT_LIMITS.minLeading, TEXT_LIMITS.maxLeading);
      item.textStyle = isStrokeFont(item.font) ? 'outline' : it.textStyle === 'fill' ? 'fill' : 'outline';
      item.hatch = clamp(roundTo(finite(it.hatch, TEXT_DEFAULTS.hatch), 2), TEXT_LIMITS.minHatch, TEXT_LIMITS.maxHatch);
      item.textAlign = it.textAlign === 'center' || it.textAlign === 'right' ? it.textAlign : 'left';
      item.hatchAngle = normaliseHatchAngle(it.hatchAngle);
    }
    doc.items.push(item);
  }

  const entryIds = new Set<string>();
  for (const rawEntry of rawLayout) {
    if (!rawEntry || typeof rawEntry !== 'object') continue;
    const en = rawEntry as Record<string, unknown>;
    const op = en.op;
    if (op === 'pause') {
      const id = typeof en.id === 'string' && en.id && !entryIds.has(en.id) ? en.id : newId();
      entryIds.add(id);
      doc.layout.push({ id, op: 'pause' });
      continue;
    }
    const item = doc.items.find((i) => i.id === en.itemId);
    if (!item) continue;
    if (op !== 'pattern' && op !== 'outline' && op !== 'line' && op !== 'fill') continue;
    if (!opAllowed(item, op)) continue;
    const id = typeof en.id === 'string' && en.id && !entryIds.has(en.id) ? en.id : newId();
    entryIds.add(id);
    doc.layout.push({
      id,
      itemId: item.id,
      op,
      power: clamp(finite(en.power, 30), 0, 100),
      speed: clamp(finite(en.speed, 3000), 10, 30000),
      passes: clamp(Math.round(finite(en.passes, 1)), 1, 50),
    });
  }
  return doc;
}

/**
 * Validate one untrusted Pattern (e.g. the remembered last-edited pattern), or
 * null when it is not a usable pattern object.
 */
export function sanitizePattern(raw: unknown): Pattern | null {
  return readPattern(raw);
}

/** Validate untrusted JSON (local storage / project file) into a clean Project,
 * or null. Every sheet is sanitised like a Doc; the work area is shared, so
 * every sheet is forced to the first sheet's size.
 */
export function sanitizeProject(raw: unknown): Project | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.sheets)) return null;
  const sheets: Sheet[] = [];
  const ids = new Set<string>();
  let seq = Math.max(2, Math.round(finite(r.seq, 2)));
  for (const rawSheet of r.sheets) {
    if (!rawSheet || typeof rawSheet !== 'object') continue;
    const rs = rawSheet as Record<string, unknown>;
    const doc = sanitizeDoc(rs.doc);
    if (!doc) continue;
    let id = typeof rs.id === 'string' && rs.id && !ids.has(rs.id) ? rs.id : newId();
    while (ids.has(id)) id = newId();
    ids.add(id);
    const name =
      typeof rs.name === 'string' && rs.name.trim()
        ? rs.name.replace(/\s+/g, ' ').trim().slice(0, 40)
        : `Sheet ${sheets.length + 1}`;
    sheets.push({ id, name, doc });
  }
  if (!sheets.length) return null;
  // shared work area: every sheet uses the first sheet's size
  const size = { ...sheets[0].doc.sheet };
  for (const sh of sheets) sh.doc.sheet = { ...size };
  // keep default sheet numbers clear of existing "Sheet N" names
  for (const sh of sheets) {
    const m = /^Sheet (\d+)$/.exec(sh.name);
    if (m) seq = Math.max(seq, Number(m[1]) + 1);
  }
  return { sheets, seq: Math.min(100000, seq) };
}

export function kindLabel(kind: Kind): string {
  return kind === 'polygon' ? 'Polygon' : kind === 'circle' ? 'Circle' : kind === 'text' ? 'Text' : 'Line';
}
