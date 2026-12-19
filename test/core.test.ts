import { describe, expect, it } from 'vitest';
import {
  angleOf,
  circleRing,
  clamp,
  clipSegmentToRing,
  dist,
  distPointSegment,
  distToRing,
  frac,
  makePerimeter,
  normDeg,
  offsetRing,
  pointInRing,
  polar,
  ringCentroid,
  roundTo,
  signedArea,
  type Ring,
} from '../src/geometry';
import {
  COLORS,
  cloneDoc,
  defaultPattern,
  demoDoc,
  docsEqual,
  itemBBox,
  lineAngle,
  lineLength,
  moveItem,
  newDoc,
  opAllowed,
  patternSegments,
  resizePolygon,
  rotateItem,
  sanitizeDoc,
  scaleItem,
} from '../src/doc';
import { generatePattern } from '../src/pattern';
import { findSnap } from '../src/snap';
import {
  buildFrame,
  buildJob,
  buildTrace,
  estimateJob,
  jobBounds,
  jobChunks,
  jobOps,
  passesFor,
  pctToS,
  shiftProgram,
} from '../src/gcode';
import { UndoHistory } from '../src/history';
import { Viewport } from '../src/view';
import type { Doc, Item } from '../src/types';

const square = (size = 100, ox = 0, oy = 0): Ring => [
  { x: ox, y: oy },
  { x: ox + size, y: oy },
  { x: ox + size, y: oy + size },
  { x: ox, y: oy + size },
];

const circleItem = (id = 'c1', cx = 100, cy = 100, r = 50): Item => ({
  id,
  kind: 'circle',
  name: 'Circle 1',
  color: COLORS[0],
  points: [{ x: cx, y: cy }],
  radius: r,
  rotation: 0,
  pattern: null,
});

const polyItem = (id = 'p1', pts?: Ring): Item => ({
  id,
  kind: 'polygon',
  name: 'Polygon 1',
  color: COLORS[1],
  points: pts ?? [
    { x: 0, y: 0 },
    { x: 60, y: 0 },
    { x: 30, y: 50 },
  ],
  rotation: 0,
  pattern: null,
});

const lineItem = (id = 'l1'): Item => ({
  id,
  kind: 'line',
  name: 'Line 1',
  color: COLORS[2],
  points: [
    { x: 10, y: 10 },
    { x: 40, y: 50 },
  ],
  rotation: 0,
  pattern: null,
});

function docWith(...items: Item[]): Doc {
  const doc = newDoc();
  doc.items = items;
  return doc;
}

// ------------------------------------------------------------------ geometry

describe('geometry', () => {
  it('normalises angles to (-180, 180]', () => {
    expect(normDeg(190)).toBeCloseTo(-170);
    expect(normDeg(-190)).toBeCloseTo(170);
    expect(normDeg(180)).toBe(180);
    expect(normDeg(-180)).toBe(180);
    expect(normDeg(720)).toBe(0);
  });

  it('computes headings and polar points', () => {
    expect(angleOf({ x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(0);
    expect(angleOf({ x: 0, y: 0 }, { x: 0, y: 10 })).toBeCloseTo(90);
    const p = polar({ x: 5, y: 5 }, 90, 10);
    expect(p.x).toBeCloseTo(5);
    expect(p.y).toBeCloseTo(15);
  });

  it('offsets rings outward, keeping vertex order and the start vertex', () => {
    for (const ring of [square(100), square(100).reverse()]) {
      const grown = offsetRing(ring, 5);
      expect(Math.abs(signedArea(grown))).toBeCloseTo(110 * 110, 0);
      expect(dist(grown[0], ring[0])).toBeLessThan(8);
      expect(dist(grown[0], ring[0])).toBeGreaterThan(4);
    }
  });

  it('clips a segment to a ring', () => {
    const segs = clipSegmentToRing({ x: -50, y: 50 }, { x: 150, y: 50 }, square(100));
    expect(segs).toHaveLength(1);
    expect(segs[0][0].x).toBeCloseTo(0);
    expect(segs[0][1].x).toBeCloseTo(100);
  });

  it('measures distance to a segment and centroid', () => {
    const r = distPointSegment({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 });
    expect(r.d).toBeCloseTo(5);
    expect(r.point.x).toBeCloseTo(5);
    const c = ringCentroid(square(10, 10, 10));
    expect(c.x).toBeCloseTo(15);
    expect(c.y).toBeCloseTo(15);
  });

  it('builds circle rings on the radius', () => {
    const ring = circleRing(10, 20, 40);
    expect(ring.length).toBeGreaterThan(48);
    for (const p of ring) expect(dist(p, { x: 10, y: 20 })).toBeCloseTo(40, 6);
  });

  it('rounds and clamps', () => {
    expect(roundTo(12.3456, 1)).toBe(12.3);
    expect(clamp(150, 0, 100)).toBe(100);
  });
});

// ------------------------------------------------------------------ pattern

describe('string pattern', () => {
  it('snaps circle points onto the circle and inside the frame', () => {
    const ring = square(100);
    const res = generatePattern(ring, { n: 40, t: 3, float: false, phase: 0, margin: 0 });
    // i=0 and i=20 are fixed points of the mapping, the rest are real strings
    expect(res.strings).toBe(38);
    expect(res.segments).toHaveLength(38);
    for (const [a, b] of res.segments) {
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      // midpoints may sit right on an edge (edge-hugging strings)
      expect(pointInRing(mid, ring) || distToRing(mid, ring) < 0.05).toBe(true);
    }
  });

  it('clips strings on a concave star polygon', () => {
    const pts: Ring = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 === 0 ? 100 : 42;
      pts.push({ x: 100 + Math.cos(a) * r, y: 100 + Math.sin(a) * r });
    }
    const perim = makePerimeter(pts);
    let rawTotal = 0;
    for (let i = 0; i < 160; i++) {
      rawTotal += dist(perim.at(i / 160), perim.at(frac((61 * i) / 160)));
    }
    const res = generatePattern(pts, { n: 160, t: 61, float: false, phase: 0, margin: 0 });
    let kept = 0;
    for (const [a, b] of res.segments) {
      kept += dist(a, b);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      expect(pointInRing(mid, pts) || distToRing(mid, pts) < 0.05).toBe(true);
    }
    // a big part of the chords leaves the star and must be cut away
    expect(kept).toBeLessThan(rawTotal - 200);
  });

  it('grows the frame with the bleed margin and keeps the weave orientation', () => {
    const base = generatePattern(square(100), { n: 40, t: 11, float: false, phase: 0, margin: 0 });
    const bleed = generatePattern(square(100), { n: 40, t: 11, float: false, phase: 0, margin: 2 });
    expect(bleed.segments.length).toBe(base.segments.length);
    // same corner, just pushed outward by the bleed
    expect(dist(base.segments[0][0], bleed.segments[0][0])).toBeLessThan(4);
    expect(dist(base.segments[0][0], bleed.segments[0][0])).toBeGreaterThan(1.5);
    // counter-clockwise outline behaves the same way
    const ccw = square(100).reverse();
    const b2 = generatePattern(ccw, { n: 40, t: 11, float: false, phase: 0, margin: 2 });
    const a2 = generatePattern(ccw, { n: 40, t: 11, float: false, phase: 0, margin: 0 });
    expect(dist(a2.segments[0][0], b2.segments[0][0])).toBeLessThan(4);
  });

  it('rotates the weave with the phase offset', () => {
    const base = generatePattern(square(100), { n: 40, t: 11, float: false, phase: 0, margin: 0 });
    const shifted = generatePattern(square(100), { n: 40, t: 11, float: false, phase: 0.25, margin: 0 });
    expect(shifted.segments.length).toBe(base.segments.length);
    expect(dist(base.segments[0][0], shifted.segments[0][0])).toBeGreaterThan(10);
  });

  it('supports fractional T', () => {
    const res = generatePattern(square(100), { n: 50, t: 12.5, float: true, phase: 0, margin: 0 });
    expect(res.segments.length).toBeGreaterThan(40);
  });

  it('works on a circle frame', () => {
    const res = generatePattern(circleRing(0, 0, 60), { n: 61, t: 2, float: false, phase: 0, margin: 0 });
    expect(res.strings).toBe(60);
    for (const [a, b] of res.segments) {
      expect(dist(a, { x: 0, y: 0 })).toBeLessThan(60.05);
      expect(dist(b, { x: 0, y: 0 })).toBeLessThan(60.05);
    }
  });
});

// ------------------------------------------------------------------ doc

describe('document model', () => {
  it('moves, rotates and scales items', () => {
    const item = polyItem();
    moveItem(item, 10, -5);
    expect(item.points[0]).toEqual({ x: 10, y: -5 });
    rotateItem(item, { x: 10, y: -5 }, 90);
    expect(item.points[1].x).toBeCloseTo(10);
    expect(item.points[1].y).toBeCloseTo(55);
    expect(item.rotation).toBe(90);
    scaleItem(item, { x: 10, y: -5 }, 2);
    scaleItem(item, { x: 10, y: -5 }, 0.5);
    expect(item.rotation).toBe(90);
  });

  it('rotates circles around a pivot and scales their radius', () => {
    const c = circleItem('c', 100, 100, 20);
    rotateItem(c, { x: 100, y: 100 }, 45);
    expect(c.points[0]).toEqual({ x: 100, y: 100 });
    expect(c.radius).toBe(20);
    scaleItem(c, { x: 100, y: 100 }, 1.5);
    expect(c.radius).toBe(30);
  });

  it('resizes a polygon to a bounding box anchored bottom-left', () => {
    const item = polyItem();
    resizePolygon(item, 120, 100);
    const b = itemBBox(item);
    expect(b.minX).toBeCloseTo(0);
    expect(b.minY).toBeCloseTo(0);
    expect(b.w).toBeCloseTo(120);
    expect(b.h).toBeCloseTo(100);
  });

  it('measures lines', () => {
    const l = lineItem();
    expect(lineLength(l)).toBeCloseTo(50);
    expect(lineAngle(l)).toBeCloseTo(53.1301, 3);
  });

  it('caches pattern segments and invalidates on change', () => {
    const item = circleItem();
    item.pattern = defaultPattern();
    const a = patternSegments(item);
    const b = patternSegments(item);
    expect(a).toBe(b);
    expect(a.length).toBeGreaterThan(30);
    item.radius = 66;
    const c = patternSegments(item);
    expect(c).not.toBe(a);
    item.pattern = null;
    expect(patternSegments(item)).toHaveLength(0);
  });

  it('allows pattern only on filled shapes, outline and line as expected', () => {
    const c = circleItem();
    expect(opAllowed(c, 'outline')).toBe(true);
    expect(opAllowed(c, 'pattern')).toBe(false);
    c.pattern = defaultPattern();
    expect(opAllowed(c, 'pattern')).toBe(true);
    expect(opAllowed(lineItem(), 'pattern')).toBe(false);
    expect(opAllowed(lineItem(), 'line')).toBe(true);
    expect(opAllowed(lineItem(), 'outline')).toBe(false);
  });

  it('sanitises untrusted documents', () => {
    expect(sanitizeDoc(null)).toBeNull();
    expect(sanitizeDoc({ items: 'nope' })).toBeNull();
    const clean = sanitizeDoc({
      sheet: { w: 99999, h: -4 },
      counters: { polygon: 2, circle: 'x', line: 1 },
      items: [
        { id: 'a', kind: 'circle', name: 'C', color: 'bad', points: [{ x: 10, y: 10 }], radius: 5, pattern: { n: 9999, t: 400, float: false } },
        { id: 'b', kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
        { id: 'c', kind: 'line', points: [{ x: 0, y: 0 }, { x: 5, y: 5 }], pattern: { n: 9, t: 2 } },
        'garbage',
      ],
      layout: [
        { id: 'e1', itemId: 'a', op: 'pattern', power: 500, speed: -3, passes: 0.2 },
        { id: 'e2', itemId: 'b', op: 'outline' },
        { id: 'e3', itemId: 'missing', op: 'outline' },
        { id: 'e4', itemId: 'a', op: 'line' },
        { id: 'e5', itemId: 'c', op: 'line', power: 20, speed: 2000, passes: 3 },
      ],
    });
    expect(clean).not.toBeNull();
    const d = clean!;
    expect(d.sheet).toEqual({ w: 3000, h: 50 });
    expect(d.items).toHaveLength(2); // polygon with 2 points is dropped
    expect(d.items[0].color).toBe(COLORS[0]);
    expect(d.items[0].pattern?.n).toBe(9999);
    expect(d.items[0].pattern?.t).toBe(400);
    expect(d.items[1].pattern).toBeNull();
    expect(d.layout.map((e) => e.id)).toEqual(['e1', 'e5']);
    expect(d.layout[0]).toMatchObject({ power: 100, speed: 10, passes: 1 });
    expect(d.layout[1]).toMatchObject({ passes: 3 });
  });

  it('builds a valid demo document', () => {
    const d = demoDoc();
    expect(sanitizeDoc(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(d.layout.map((e) => e.op)).toEqual(['pattern', 'pattern', 'outline', 'outline']);
    expect(patternSegments(d.items[0]).length).toBeGreaterThan(100);
    expect(patternSegments(d.items[1]).length).toBeGreaterThan(60);
  });

  it('clones and compares documents', () => {
    const d = demoDoc();
    const c = cloneDoc(d);
    expect(docsEqual(d, c)).toBe(true);
    c.items[0].radius = 1;
    expect(docsEqual(d, c)).toBe(false);
  });
});

// ------------------------------------------------------------------ snap

describe('catching points (snap)', () => {
  const doc = docWith(circleItem('c', 100, 100, 50), polyItem('p'), lineItem('l'));

  it('finds corners within the radius and nothing further away', () => {
    // the sheet origin and the polygon corner share (0,0); the origin wins the tie
    expect(findSnap(doc, { x: 2, y: 1 }, 5)).toMatchObject({ kind: 'origin', p: { x: 0, y: 0 } });
    expect(findSnap(doc, { x: 60.3, y: 0.4 }, 5)).toMatchObject({ kind: 'corner', itemId: 'p', index: 1 });
    expect(findSnap(doc, { x: 200, y: 200 }, 5)?.kind).toBe('grid');
  });

  it('prefers points of interest over edges', () => {
    const c = findSnap(doc, { x: 101, y: 101 }, 6);
    expect(c).toMatchObject({ kind: 'center', itemId: 'c' });
    const q = findSnap(doc, { x: 150, y: 101 }, 6);
    expect(q).toMatchObject({ kind: 'quadrant', itemId: 'c' });
    const mid = findSnap(doc, { x: 20, y: 31 }, 6);
    expect(mid?.kind).toBe('midpoint');
    expect(mid?.itemId).toBe('l');
  });

  it('catches points on segments', () => {
    // (28, 34) lies on the line from (10,10) to (40,50), away from other points of interest
    const e = findSnap(doc, { x: 28.6, y: 34.3 }, 5);
    expect(e?.kind).toBe('edge');
    expect(e?.itemId).toBe('l');
    const t = ((28.6 - 10) * 30 + (34.3 - 10) * 40) / (30 * 30 + 40 * 40);
    expect(e?.p.x).toBeCloseTo(10 + 30 * t, 5);
    expect(e?.p.y).toBeCloseTo(10 + 40 * t, 5);
  });

  it('falls back to whole millimetres', () => {
    const alone = docWith(polyItem('p'));
    const g = findSnap(alone, { x: 45.6, y: 33.2 }, 5);
    expect(g?.kind).toBe('grid');
    expect(g?.p).toEqual({ x: 46, y: 33 });
    const raw = findSnap(alone, { x: 45.6, y: 33.2 }, 5, { grid: false });
    expect(raw).toBeNull();
  });

  it('can exclude the item being dragged', () => {
    const noCircle = findSnap(doc, { x: 150, y: 150 }, 6, { excludeItemId: 'c' });
    expect(noCircle?.kind).not.toBe('edge');
    const noEdges = findSnap(doc, { x: 28.6, y: 34.3 }, 5, { excludeEdgesOf: 'l' });
    expect(noEdges?.kind).not.toBe('edge');
    // the vertex currently being dragged must not snap to itself
    const moved = polyItem('p', [
      { x: 100, y: 60 },
      { x: 160, y: 60 },
      { x: 130, y: 110 },
    ]);
    const skip = findSnap(docWith(moved), { x: 100.2, y: 59.8 }, 5, {
      excludeEdgesOf: 'p',
      skipCorner: { itemId: 'p', index: 0 },
    });
    expect(skip?.kind).toBe('grid');
  });
});

// ------------------------------------------------------------------ gcode

describe('gcode', () => {
  const setup = (): Doc => {
    const d = newDoc();
    d.sheet = { w: 400, h: 400 };
    const c = circleItem('c', 100, 100, 20);
    c.pattern = defaultPattern();
    const p = polyItem('p');
    const l = lineItem('l');
    d.items = [c, p, l];
    d.layout = [
      { id: 'e1', itemId: 'c', op: 'pattern', power: 30, speed: 3000, passes: 7 },
      { id: 'e2', itemId: 'p', op: 'outline', power: 50, speed: 1000, passes: 3 },
      { id: 'e3', itemId: 'l', op: 'line', power: 100, speed: 500, passes: 2 },
      { id: 'e4', itemId: 'c', op: 'outline', power: 10, speed: 2500, passes: 1 },
    ];
    return d;
  };

  it('maps power percentages onto the controller range', () => {
    expect(pctToS(30, 1000)).toBe(300);
    expect(pctToS(100, 1000)).toBe(1000);
    expect(pctToS(150, 1000)).toBe(1000);
    expect(pctToS(50, 500)).toBe(250);
    expect(passesFor({ op: 'pattern', passes: 9 })).toBe(1);
    expect(passesFor({ op: 'outline', passes: 3 })).toBe(3);
  });

  it('emits a job in layout order with passes and power per entry', () => {
    const job = buildJob(setup(), 1000);
    expect(job.lines[0]).toBe('G21');
    expect(job.lines[1]).toBe('G90');
    expect(job.lines[2]).toBe('M5');
    expect(job.lines[job.lines.length - 1]).toBe('M5');
    // powers in layout order, pattern passes forced to 1
    const powers = job.lines.filter((l) => l.startsWith('M4 S'));
    expect(powers).toEqual(['M4 S300', 'M4 S500', 'M4 S1000', 'M4 S100']);
    expect(job.entrySeconds.size).toBe(4);
  });

  it('a Pause row marks a break in the program; edges are ignored', () => {
    const d = setup();
    const lay = d.layout;
    // pause after row 2 (between Polygon outline and Line)
    d.layout = [lay[0], lay[1], { id: 'p1', op: 'pause' }, lay[2], lay[3]];
    const job = buildJob(d, 1000);
    // the G-code itself is unchanged (pauses are not machine commands)
    expect(job.lines).toEqual(buildJob(setup(), 1000).lines);
    expect(job.pauses).toHaveLength(1);
    const p = job.pauses[0];
    expect(p).toBeGreaterThan(3);
    expect(p).toBeLessThan(job.lines.length - 1);
    // the next line at the boundary starts the following piece (Line 1 · Line: M4 S1000)
    expect(job.lines[p]).toBe('M4 S1000');
    // entrySeconds and totals are unaffected by pause rows
    expect(job.seconds).toBeCloseTo(buildJob(setup(), 1000).seconds, 6);
    expect(job.entrySeconds.size).toBe(4);
    // a pause before the first piece or after the last piece has nothing to separate
    const edge = setup();
    edge.layout = [{ id: 'top', op: 'pause' }, ...edge.layout, { id: 'bottom', op: 'pause' }];
    expect(buildJob(edge, 1000).pauses).toEqual([]);
    // consecutive pauses collapse into one; a row that emits nothing does not make a boundary
    const dbl = setup();
    dbl.layout = [
      dbl.layout[0],
      { id: 'a', op: 'pause' },
      { id: 'b', op: 'pause' },
      dbl.layout[1],
      { id: 'skip', itemId: 'p', op: 'pattern', power: 30, speed: 3000, passes: 1 },
      dbl.layout[2],
    ];
    const j2 = buildJob(dbl, 1000);
    expect(j2.pauses).toHaveLength(1);
    expect(j2.lines[j2.pauses[0]]).toBe('M4 S500'); // next emitted piece: Polygon outline
    // frame / trace / empty jobs never pause, and jobOps skips pause rows
    expect(buildFrame(d)!.pauses).toEqual([]);
    expect(buildTrace(d)!.pauses).toEqual([]);
    expect(buildJob(newDoc()).pauses).toEqual([]);
    expect(jobOps(d).map((o) => o.op)).toEqual(['pattern', 'outline', 'line', 'outline']);
  });

  it('jobChunks splits only at Pause rows, with the laser off while waiting', () => {
    const plain = buildJob(setup(), 1000);
    // no pause rows → one chunk with the whole program
    const whole = jobChunks(plain);
    expect(whole).toHaveLength(1);
    expect(whole[0]).toEqual(plain.lines);

    const d = setup();
    const lay = d.layout;
    // pauses after row 1 (pattern) and after row 3 (line) → three chunks
    d.layout = [lay[0], { id: 'p1', op: 'pause' }, lay[1], lay[2], { id: 'p2', op: 'pause' }, lay[3]];
    const job = buildJob(d, 1000);
    expect(job.pauses).toHaveLength(2);
    const chunks = jobChunks(job);
    expect(chunks).toHaveLength(3);
    expect(chunks[0].slice(0, 3)).toEqual(['G21', 'G90', 'M5']);
    expect(chunks[0].filter((l) => l.startsWith('M4 S'))).toEqual(['M4 S300']);
    expect(chunks[0][chunks[0].length - 1]).toBe('M5'); // inserted break: laser off while waiting
    expect(chunks[1][0]).toBe('M4 S500'); // next piece switches its own power on
    expect(chunks[1].filter((l) => l.startsWith('M4 S'))).toEqual(['M4 S500', 'M4 S1000']);
    expect(chunks[1][chunks[1].length - 1]).toBe('M5');
    expect(chunks[2][0]).toBe('M4 S100');
    expect(chunks[2].filter((l) => l === 'M5')).toHaveLength(1); // only the program's own final M5
    expect(chunks[2][chunks[2].length - 1]).toBe('M5');
    // total streamed lines = program + one inserted M5 per pause
    expect(chunks.reduce((n, c) => n + c.length, 0)).toBe(job.lines.length + 2);
    // removing the inserted M5s reproduces the original program exactly
    const rebuilt = chunks.flatMap((c, i) => (i < chunks.length - 1 ? c.slice(0, -1) : c));
    expect(rebuilt).toEqual(job.lines);
  });

  it('shiftProgram translates G0/G1 coordinates for a software work offset', () => {
    const lines = [
      'G21',
      'G90',
      'M5',
      'M4 S300',
      'G0 X10 Y20',
      'G1 X30.5 Y-4.25 F1200',
      'G0 X100 Y200',
      'M5',
    ];
    expect(shiftProgram(lines, 0, 0)).toEqual(lines);
    expect(shiftProgram(lines, 0, 0)).not.toBe(lines);
    expect(shiftProgram(lines, -50, 12.5)).toEqual([
      'G21',
      'G90',
      'M5',
      'M4 S300',
      'G0 X-40 Y32.5',
      'G1 X-19.5 Y8.25 F1200',
      'G0 X50 Y212.5',
      'M5',
    ]);
    // modal / laser lines are untouched and rounding matches the G-code's 3 decimals
    expect(shiftProgram(['G1 X0.1 Y0.2 F3000'], -0.1, 0.2)[0]).toBe('G1 X0 Y0.4 F3000');
    expect(shiftProgram(['M4 S100', 'G21', 'G90'], 5, 5)).toEqual(['M4 S100', 'G21', 'G90']);
  });

  it('repeats outlines and lines by their passes, but not patterns', () => {
    const d = setup();
    const job = buildJob(d, 1000);
    const onePass = (entryId: string, passes: number): number => {
      const dd = setup();
      dd.layout = dd.layout.filter((e) => e.id === entryId).map((e) => ({ ...e, passes }));
      return buildJob(dd, 1000).path;
    };
    expect(onePass('e2', 3)).toBeCloseTo(onePass('e2', 1) * 3, 3);
    expect(onePass('e3', 2)).toBeCloseTo(onePass('e3', 1) * 2, 3);
    // pattern passes are ignored
    expect(onePass('e1', 7)).toBeCloseTo(onePass('e1', 1), 5);
    const full = job.path;
    const parts = ['e1', 'e2', 'e3', 'e4'].map((id) => {
      const dd = setup();
      dd.layout = dd.layout.filter((e) => e.id === id);
      return buildJob(dd, 1000).path;
    });
    expect(full).toBeCloseTo(parts.reduce((a, b) => a + b, 0), 3);
  });

  it('estimates time from feeds and travel', () => {
    const d = setup();
    const job = buildJob(d, 1000);
    expect(job.seconds).toBeGreaterThan(5);
    expect(estimateJob(d).seconds).toBeCloseTo(job.seconds, 6);
    const empty = newDoc();
    expect(buildJob(empty).lines).toEqual(['G21', 'G90', 'M5', 'M5']);
    expect(estimateJob(empty).seconds).toBe(0);
  });

  it('builds a laser-off frame around the job', () => {
    const d = setup();
    const frame = buildFrame(d)!;
    expect(frame).not.toBeNull();
    expect(frame.lines.some((l) => l.includes('M4'))).toBe(false);
    expect(frame.lines.filter((l) => l.startsWith('G0')).length).toBe(5);
    const b = jobBounds(d)!;
    expect(b.minX).toBeCloseTo(0);
    expect(b.minY).toBeCloseTo(0);
    expect(frame.lines[3]).toBe(`G0 X${fmt(b.minX)} Y${fmt(b.minY)}`);
  });

  it('traces outlines at preview power without patterns', () => {
    const d = setup();
    const trace = buildTrace(d, 1000)!;
    expect(trace.lines[3]).toBe('M4 S20');
    expect(trace.lines.filter((l) => l.startsWith('M4')).length).toBe(1);
    // circle + polygon + line only, no pattern strings
    expect(trace.moves).toBe(3);
    expect(trace.path).toBeLessThan(buildJob(d, 1000).path);
    expect(buildTrace(newDoc())).toBeNull();
  });

  it('reports bounds outside the sheet through jobInfo-like checks', () => {
    const d = setup();
    d.layout = [{ id: 'e', itemId: 'l', op: 'line', power: 10, speed: 1000, passes: 1 }];
    d.items = [{ ...lineItem('l'), points: [{ x: 390, y: 10 }, { x: 430, y: 50 }] }];
    const b = jobBounds(d)!;
    expect(b.maxX).toBeGreaterThan(400);
  });
});

function fmt(n: number): string {
  let s = n.toFixed(3);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

// ------------------------------------------------------------------ history

describe('undo history', () => {
  it('commits atomic edits, undoes and redoes', () => {
    const h = new UndoHistory<{ n: number; list: string[] }>({ n: 0, list: [] }, (v) => structuredClone(v), (a, b) => JSON.stringify(a) === JSON.stringify(b));
    expect(h.canUndo()).toBe(false);
    h.commit((d) => {
      d.n = 1;
    });
    h.commit((d) => {
      d.list.push('a');
    });
    expect(h.canUndo()).toBe(true);
    expect(h.undo()).toBe(true);
    expect(h.present).toEqual({ n: 1, list: [] });
    expect(h.canRedo()).toBe(true);
    expect(h.undo()).toBe(true);
    expect(h.present).toEqual({ n: 0, list: [] });
    expect(h.undo()).toBe(false);
    expect(h.redo()).toBe(true);
    expect(h.present).toEqual({ n: 1, list: [] });
    // a new edit drops the redo branch
    h.commit((d) => {
      d.n = 42;
    });
    expect(h.canRedo()).toBe(false);
    expect(h.present.n).toBe(42);
  });

  it('collapses continuous edits into one step and skips no-ops', () => {
    const h = new UndoHistory<{ n: number }>({ n: 0 }, (v) => structuredClone(v), (a, b) => a.n === b.n);
    h.begin();
    h.present.n = 1;
    h.present.n = 2;
    h.present.n = 3;
    expect(h.end()).toBe(true);
    h.begin();
    h.end();
    expect(h.undo()).toBe(true);
    expect(h.present.n).toBe(0);
    expect(h.canUndo()).toBe(false);
  });

  it('replaces the whole document as one undoable step', () => {
    const h = new UndoHistory<{ name: string }>({ name: 'blank' }, (v) => structuredClone(v), (a, b) => a.name === b.name);
    h.replace({ name: 'example' });
    expect(h.present.name).toBe('example');
    expect(h.undo()).toBe(true);
    expect(h.present.name).toBe('blank');
    expect(h.redo()).toBe(true);
    expect(h.present.name).toBe('example');
  });
});

// ------------------------------------------------------------------ view

describe('viewport', () => {
  it('maps world mm to screen pixels and back', () => {
    const v = new Viewport();
    v.fit(410, 400, 900, 700, 50, 30, 20, 20);
    const s = v.toScreen(123, 321);
    const w = v.toWorld(s.x, s.y);
    expect(w.x).toBeCloseTo(123, 6);
    expect(w.y).toBeCloseTo(321, 6);
    // y is up in world space
    expect(v.toScreen(0, 400).y).toBeLessThan(v.toScreen(0, 0).y);
  });

  it('zooms around the cursor', () => {
    const v = new Viewport();
    v.fit(400, 400, 800, 800, 0, 0, 0, 0);
    const before = v.toWorld(300, 200);
    v.zoomAt(300, 200, 2);
    const after = v.toWorld(300, 200);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });
});
