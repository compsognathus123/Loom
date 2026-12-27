import { describe, expect, it } from 'vitest';
import { evalNumeric } from '../src/expr';
import { bboxOf, circleRing, dist, makePerimeter, nearestOnRing, polygonGhosts, segmentInfo, shapePreview, signedArea, type Ring } from '../src/geometry';
import {
  COLORS,
  baseAngle,
  baseSide,
  cloneProject,
  isEqui,
  itemBBox,
  itemRing,
  itemTouchesRect,
  itemsByName,
  itemsTouchingRect,
  newDoc,
  newProject,
  newSheet,
  opAllowed,
  patternSegments,
  projectFromDoc,
  projectsEqual,
  sanitizeDoc,
  sanitizePattern,
  sanitizeProject,
} from '../src/doc';
import {
  FONTS,
  isStrokeFont,
  textHatchSegments,
  type TextPoly,
  textLayout,
  textSegments,
} from '../src/fonts';
import {
  WEAVE_STYLES,
  defaultTForStyle,
  generatePattern,
  normaliseWeaveStyle,
  weaveStyleInfo,
} from '../src/pattern';
import { buildJob, jobBounds, jobOps } from '../src/gcode';
import { drawingSvg, jobSvg } from '../src/svg';
import { findSnap, movePois, snapMove, snapMoveMany } from '../src/snap';
import type { Doc, Item, Pattern, Vec2 } from '../src/types';

// ------------------------------------------------------------------ expressions

describe('numeric field expressions', () => {
  it('evaluates plain numbers and sums', () => {
    expect(evalNumeric('123+10')).toBe(133);
    expect(evalNumeric(' 42 ')).toBe(42);
    expect(evalNumeric('-5')).toBe(-5);
    expect(evalNumeric('+2.5')).toBe(2.5);
    expect(evalNumeric('10-25')).toBe(-15);
    expect(evalNumeric('1.5 + 2.25')).toBe(3.75);
  });

  it('handles products, division, unary signs and parentheses', () => {
    expect(evalNumeric('2*3+4')).toBe(10);
    expect(evalNumeric('2+3*4')).toBe(14);
    expect(evalNumeric('(2+3)*4')).toBe(20);
    expect(evalNumeric('120/4')).toBe(30);
    expect(evalNumeric('20/4/2')).toBe(2.5);
    expect(evalNumeric('-2*-3')).toBe(6);
    expect(evalNumeric('-(4+1)')).toBe(-5);
    expect(evalNumeric('2*(3+(4-1))')).toBe(12);
  });

  it('accepts a decimal comma', () => {
    expect(evalNumeric('12,5')).toBe(12.5);
    expect(evalNumeric('1,5*2')).toBe(3);
  });

  it('returns null for incomplete or invalid input', () => {
    for (const bad of ['', '   ', '123+', 'abc', '1/0', '2**3', '(1+2', '1)', '1..2', '1.2.3', '5 5', '--', '.', '1e3']) {
      expect(evalNumeric(bad), bad).toBeNull();
    }
  });
});

// ------------------------------------------------------------------ segment angle (smaller angle)

describe('segment pill: always the smaller angle', () => {
  it('shows the interior angle for a convex corner', () => {
    const info = segmentInfo({ x: 60, y: 60 }, { x: 180, y: 60 }, { x: 150, y: 160 });
    expect(info.len).toBeCloseTo(104.403, 2);
    expect(info.ang).toBeCloseTo(73.301, 2);
    expect(info.first).toBe(false);
  });

  it('flips to the smaller side for reflex corners', () => {
    // sharp turn back: rays from (10,0) to (0,0) and to (0,1) are only ~5.7° apart
    const info = segmentInfo({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 1 });
    expect(info.ang).toBeCloseTo(5.71, 1);
    // whichever side the polygon turns to, the displayed angle stays within 0..180
    const right = segmentInfo({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: -10 });
    expect(right.ang).toBeCloseTo(90, 6);
  });

  it('is 180° when straight, 0° on a full U-turn and symmetric', () => {
    expect(segmentInfo({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }).ang).toBeCloseTo(180, 6);
    expect(segmentInfo({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }).ang).toBeCloseTo(0, 6);
    expect(segmentInfo({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }).ang).toBeCloseTo(90, 6);
    expect(segmentInfo({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: -10 }).ang).toBeCloseTo(90, 6);
    // 30° wedge on either side of the previous segment reads the same
    const c1 = { x: 10 - 10 * Math.cos(Math.PI / 6), y: 5 };
    const c2 = { x: 10 - 10 * Math.cos(Math.PI / 6), y: -5 };
    expect(segmentInfo({ x: 0, y: 0 }, { x: 10, y: 0 }, c1).ang).toBeCloseTo(30, 6);
    expect(segmentInfo({ x: 0, y: 0 }, { x: 10, y: 0 }, c2).ang).toBeCloseTo(30, 6);
  });

  it('the very first segment shows its signed heading instead', () => {
    const info = segmentInfo(null, { x: 0, y: 0 }, { x: 10, y: -10 });
    expect(info.first).toBe(true);
    expect(info.ang).toBeCloseTo(-45, 6);
  });
});

// ------------------------------------------------------------------ premade shapes

describe('Square · Rectangle · Triangle previews', () => {
  it('rectangle spans both corners, counter-clockwise', () => {
    const pts = shapePreview('rect', { x: 120, y: 80 }, { x: 40, y: 20 })!;
    expect(pts).toEqual([
      { x: 40, y: 20 },
      { x: 120, y: 20 },
      { x: 120, y: 80 },
      { x: 40, y: 80 },
    ]);
    expect(signedArea(pts)).toBeGreaterThan(0);
    expect(shapePreview('rect', { x: 0, y: 0 }, { x: 0.2, y: 50 })).toBeNull();
  });

  it('square uses the larger delta toward the second corner', () => {
    const up = shapePreview('square', { x: 100, y: 100 }, { x: 130, y: 170 })!;
    expect(Math.min(...up.map((p) => p.x))).toBe(100);
    expect(Math.max(...up.map((p) => p.x))).toBe(170);
    expect(Math.min(...up.map((p) => p.y))).toBe(100);
    expect(Math.max(...up.map((p) => p.y))).toBe(170);
    const downLeft = shapePreview('square', { x: 100, y: 100 }, { x: 90, y: 30 })!;
    expect(Math.min(...downLeft.map((p) => p.x))).toBe(30);
    expect(Math.max(...downLeft.map((p) => p.x))).toBe(100);
    expect(Math.min(...downLeft.map((p) => p.y))).toBe(30);
    expect(Math.max(...downLeft.map((p) => p.y))).toBe(100);
    expect(shapePreview('square', { x: 0, y: 0 }, { x: 0.3, y: 0.2 })).toBeNull();
  });

  it('triangle is equilateral on the base, apex to the left of a→b', () => {
    const pts = shapePreview('triangle', { x: 200, y: 250 }, { x: 280, y: 250 })!;
    expect(pts).toHaveLength(3);
    expect(dist(pts[0], pts[1])).toBeCloseTo(80, 6);
    expect(dist(pts[1], pts[2])).toBeCloseTo(80, 6);
    expect(dist(pts[2], pts[0])).toBeCloseTo(80, 6);
    expect(pts[2].x).toBeCloseTo(240, 6);
    expect(pts[2].y).toBeCloseTo(250 + (80 * Math.sqrt(3)) / 2, 6);
    expect(signedArea(pts)).toBeGreaterThan(1000);
    // drawing the base right-to-left puts the apex below
    const flip = shapePreview('triangle', { x: 80, y: 250 }, { x: 0, y: 250 })!;
    expect(flip[2].y).toBeLessThan(250);
    expect(dist(flip[0], flip[2])).toBeCloseTo(80, 6);
    expect(shapePreview('triangle', { x: 0, y: 0 }, { x: 0.2, y: 0 })).toBeNull();
  });
});

// ------------------------------------------------------------------ pattern bleed

describe('pattern bleed (positive and negative)', () => {
  const square = (size = 100): Ring => [
    { x: 0, y: 0 },
    { x: size, y: 0 },
    { x: size, y: size },
    { x: 0, y: size },
  ];
  const p = (margin: number): Pattern => ({ n: 60, t: 17, float: false, phase: 0, margin });

  it('negative bleed insets the frame inside the outline', () => {
    const inset = generatePattern(square(), p(-10));
    expect(inset.segments.length).toBeGreaterThan(40);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [a, b] of inset.segments) {
      for (const q of [a, b]) {
        minX = Math.min(minX, q.x);
        maxX = Math.max(maxX, q.x);
        minY = Math.min(minY, q.y);
        maxY = Math.max(maxY, q.y);
      }
    }
    expect(minX).toBeGreaterThanOrEqual(10 - 0.05);
    expect(minY).toBeGreaterThanOrEqual(10 - 0.05);
    expect(maxX).toBeLessThanOrEqual(90 + 0.05);
    expect(maxY).toBeLessThanOrEqual(90 + 0.05);
    // and it is a real inset weave, not the full-size one
    const plain = generatePattern(square(), p(0));
    const spanOf = (segs: typeof plain.segments): number => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of segs) for (const q of s) lo = Math.min(lo, q.x), hi = Math.max(hi, q.x);
      return hi - lo;
    };
    expect(spanOf(inset.segments)).toBeLessThan(spanOf(plain.segments) - 15);
  });

  it('positive bleed still grows the frame', () => {
    const out = generatePattern(square(), p(5));
    const maxX = Math.max(...out.segments.flat().map((q) => q.x));
    expect(maxX).toBeGreaterThan(100);
    expect(maxX).toBeLessThanOrEqual(105.05);
  });

  it('an inset that collapses the frame gives an empty weave', () => {
    const gone = generatePattern(square(), p(-80));
    expect(gone.segments).toHaveLength(0);
    expect(gone.length).toBe(0);
    // a smaller inset still works
    const ok = generatePattern(square(), p(-40));
    expect(ok.segments.length).toBeGreaterThan(10);
  });

  it('works on a circle too', () => {
    const ring: Ring = [];
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      ring.push({ x: 50 + Math.cos(a) * 50, y: 50 + Math.sin(a) * 50 });
    }
    const res = generatePattern(ring, p(-10));
    expect(res.segments.length).toBeGreaterThan(30);
    for (const [a] of res.segments) {
      expect(dist(a, { x: 50, y: 50 })).toBeLessThanOrEqual(40.1);
    }
  });

  it('keeps negative bleed and T > N through sanitising', () => {
    const d = sanitizeDoc({
      items: [
        {
          id: 'c',
          kind: 'circle',
          points: [{ x: 10, y: 10 }],
          radius: 20,
          pattern: { n: 12, t: 40, float: false, phase: 0, margin: -2.5 },
        },
      ],
    })!;
    expect(d.items[0].pattern).toMatchObject({ n: 12, t: 40, margin: -2.5 });
  });
});

// ------------------------------------------------------------------ jobOps

describe('jobOps (what the Laser section draws)', () => {
  const shape = (id: string, kind: Item['kind'], pattern: boolean): Item => ({
    id,
    kind,
    name: id,
    color: COLORS[0],
    points: kind === 'circle' ? [{ x: 60, y: 60 }] : kind === 'line' ? [{ x: 0, y: 0 }, { x: 20, y: 20 }] : [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 20, y: 40 }],
    radius: kind === 'circle' ? 30 : undefined,
    rotation: 0,
    pattern: pattern ? { n: 24, t: 7, float: false, phase: 0, margin: 0 } : null,
  });

  it('lists only entries that will be plotted, in layout order', () => {
    const doc: Doc = newDoc();
    const c = shape('c', 'circle', true);
    const p = shape('p', 'polygon', false);
    const l = shape('l', 'line', false);
    const ghost = shape('g', 'circle', false); // never added to the layout
    doc.items = [c, p, l, ghost];
    doc.layout = [
      { id: 'e1', itemId: 'p', op: 'outline', power: 30, speed: 3000, passes: 1 },
      { id: 'e2', itemId: 'g', op: 'outline', power: 30, speed: 3000, passes: 1 }, // replaced below to drop ghost
      { id: 'e3', itemId: 'l', op: 'line', power: 30, speed: 3000, passes: 1 },
      { id: 'e4', itemId: 'c', op: 'pattern', power: 30, speed: 3000, passes: 1 },
    ];
    doc.layout = doc.layout.filter((e) => e.id !== 'e2');
    const ops = jobOps(doc);
    expect(ops.map((o) => `${o.op}:${o.item.id}`)).toEqual(['outline:p', 'line:l', 'pattern:c']);
    const first = ops[2];
    expect(first.op).toBe('pattern');
    if (first.op === 'pattern') expect(first.segs.length).toBe(patternSegments(c).length);
    // the ghost item without a layout row is not drawn
    expect(ops.some((o) => o.item.id === 'ghost' || o.item.id === 'g')).toBe(false);
  });

  it('a filled shape added as Outline is drawn without its pattern', () => {
    const doc: Doc = newDoc();
    const c = shape('c', 'circle', true);
    doc.items = [c];
    doc.layout = [{ id: 'e1', itemId: 'c', op: 'outline', power: 30, speed: 3000, passes: 1 }];
    const ops = jobOps(doc);
    expect(ops).toHaveLength(1);
    expect(ops[0].op).toBe('outline');
    expect('segs' in ops[0]).toBe(false);
    doc.layout = [{ id: 'e2', itemId: 'c', op: 'pattern', power: 30, speed: 3000, passes: 1 }];
    const pat = jobOps(doc);
    expect(pat).toHaveLength(1);
    expect(pat[0].op).toBe('pattern');
  });

  it('ignores invalid combinations and missing items', () => {
    const doc: Doc = newDoc();
    const p = shape('p', 'polygon', false);
    doc.items = [p];
    doc.layout = [
      { id: 'a', itemId: 'p', op: 'pattern', power: 30, speed: 3000, passes: 1 }, // no pattern on the item
      { id: 'b', itemId: 'p', op: 'line', power: 30, speed: 3000, passes: 1 },
      { id: 'c', itemId: 'missing', op: 'outline', power: 30, speed: 3000, passes: 1 },
    ];
    expect(jobOps(doc)).toHaveLength(0);
    expect(opAllowed(p, 'outline')).toBe(true);
  });
});

// ------------------------------------------------------------------ move snapping

describe('catching while moving a whole shape', () => {
  const rect = (id: string, x0: number, y0: number, w: number, h: number): Item => ({
    id,
    kind: 'polygon',
    name: id,
    color: COLORS[1],
    points: [
      { x: x0, y: y0 },
      { x: x0 + w, y: y0 },
      { x: x0 + w, y: y0 + h },
      { x: x0, y: y0 + h },
    ],
    rotation: 0,
    pattern: null,
  });

  const docOf = (...items: Item[]): Doc => {
    const d = newDoc();
    d.items = items;
    return d;
  };

  it('snaps any corner of the moving shape onto another shape corner', () => {
    const a = rect('a', 0, 0, 100, 100);
    const b = rect('b', 200, 0, 100, 100);
    const doc = docOf(a, b);
    // bottom-right corner of A would land at (199.7, 0.2), 0.36 mm off B's bottom-left corner
    const res = snapMove(doc, a, { x: 99.7, y: 0.2 }, 4, -1, true);
    expect(res.snap).toMatchObject({ kind: 'corner', itemId: 'b' });
    expect(res.delta.x).toBeCloseTo(100, 6);
    expect(res.delta.y).toBeCloseTo(0, 6);
  });

  it('snaps a corner onto another shape edge', () => {
    const a = rect('a', 0, 0, 100, 100);
    const b = rect('b', 200, -50, 100, 100);
    const doc = docOf(a, b);
    // A's bottom-right corner would sit at (199.6, 10.2), just left of B's left edge
    const res = snapMove(doc, a, { x: 99.6, y: 10.2 }, 4, -1, true);
    expect(res.snap).toMatchObject({ kind: 'edge', itemId: 'b' });
    expect(res.delta.x).toBeCloseTo(100, 6);
    expect(res.delta.y).toBeCloseTo(10.2, 6);
  });

  it('aligns the centre of the moving shape with another shape centre', () => {
    const a = rect('a', 0, 0, 100, 100);
    const b = rect('b', 200, 150, 100, 80);
    const doc = docOf(a, b);
    // centres: A (50,50) + raw = (250.3, 190.2); B centre (250, 190)
    const res = snapMove(doc, a, { x: 200.3, y: 140.2 }, 3, -1, true);
    expect(res.snap).toMatchObject({ kind: 'center', itemId: 'b' });
    expect(res.delta.x).toBeCloseTo(200, 6);
    expect(res.delta.y).toBeCloseTo(140, 6);
  });

  it('never snaps the moving shape to itself', () => {
    const a = rect('a', 0, 0, 100, 100);
    const doc = docOf(a);
    // raw move puts A's corner on its own old corner position; must be ignored
    const res = snapMove(doc, a, { x: 100.4, y: 0.3 }, 3, -1, true);
    expect(res.snap).toBeNull();
    // falls back to whole millimetres
    expect(res.delta).toEqual({ x: 100, y: 0 });
  });

  it('rounds the grabbed point to the mm grid when nothing catches', () => {
    const a = rect('a', 0, 0, 100, 100);
    const doc = docOf(a);
    const res = snapMove(doc, a, { x: 10.4, y: -3.6 }, 3, 0, true);
    expect(res.snap).toBeNull();
    expect(res.delta).toEqual({ x: 10, y: -4 });
    // without snapping the raw delta is kept
    const raw = snapMove(doc, a, { x: 10.4, y: -3.6 }, 3, 0, false);
    expect(raw.delta).toEqual({ x: 10.4, y: -3.6 });
  });

  it('includes centres, quadrants and midpoints for circles and lines', () => {
    const c: Item = {
      id: 'c',
      kind: 'circle',
      name: 'c',
      color: COLORS[0],
      points: [{ x: 100, y: 100 }],
      radius: 30,
      rotation: 0,
      pattern: null,
    };
    expect(movePois(c)).toHaveLength(5);
    expect(movePois(c)[1].p).toEqual({ x: 130, y: 100 });
    const l: Item = {
      id: 'l',
      kind: 'line',
      name: 'l',
      color: COLORS[2],
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 40 },
      ],
      rotation: 0,
      pattern: null,
    };
    expect(movePois(l).map((m) => m.p)).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 40 },
      { x: 10, y: 20 },
    ]);
    // a line's midpoint catches a circle's centre
    const d = docOf(l, c);
    // midpoint (10,20) + raw (90.3, 79.8) = (100.3, 99.8) → near circle centre (100,100)
    const res = snapMove(d, l, { x: 90.3, y: 79.8 }, 3, -1, true);
    expect(res.snap).toMatchObject({ kind: 'center', itemId: 'c' });
    expect(res.delta.x).toBeCloseTo(90, 6);
    expect(res.delta.y).toBeCloseTo(80, 6);
  });

  it('polygon centres are catchable targets too', () => {
    const p = rect('p', 0, 0, 100, 100); // centre (50, 50)
    const doc = docOf(p);
    const s = findSnap(doc, { x: 50.4, y: 49.6 }, 3);
    expect(s).toMatchObject({ kind: 'center', itemId: 'p', p: { x: 50, y: 50 } });
  });

  it('polygon edge midpoints are moving POIs and catch other POIs', () => {
    const a = rect('a', 0, 0, 100, 100); // midpoints: (50,0) (100,50) (50,100) (0,50)
    const pts = movePois(a).map((m) => m.p);
    expect(pts).toHaveLength(9); // 4 corners + centre + 4 edge midpoints
    expect(pts).toContainEqual({ x: 50, y: 0 });
    expect(pts).toContainEqual({ x: 100, y: 50 });
    const l: Item = {
      id: 'l',
      kind: 'line',
      name: 'l',
      color: COLORS[2],
      points: [
        { x: 250, y: 60 },
        { x: 250, y: 140 },
      ],
      rotation: 0,
      pattern: null,
    };
    const doc = docOf(a, l);
    // bottom edge midpoint (50,0) + raw (199.7, 99.8) = (249.7, 99.8) → near the line's midpoint (250,100)
    const res = snapMove(doc, a, { x: 199.7, y: 99.8 }, 3, 5, true);
    expect(res.snap).toMatchObject({ kind: 'midpoint', itemId: 'l', p: { x: 250, y: 100 } });
    expect(res.delta.x).toBeCloseTo(200, 6);
    expect(res.delta.y).toBeCloseTo(100, 6);
  });

  it('snapMoveMany moves a whole selection: any member POI catches, members are excluded', () => {
    const a = rect('a', 0, 0, 100, 100);
    const b = rect('b', 50, 0, 100, 100); // overlaps A and moves with it
    const c = rect('c', 300, 0, 100, 100);
    const doc = docOf(a, b, c);
    // raw +150.3/+0.2 puts B's bottom-right corner (150,0) ~0.36 mm from C's bottom-left (300,0)
    const res = snapMoveMany(doc, [a, b], { x: 150.3, y: 0.2 }, 4, 'b', 1, true);
    expect(res.snap).toMatchObject({ kind: 'corner', itemId: 'c', p: { x: 300, y: 0 } });
    expect(res.delta.x).toBeCloseTo(150, 6);
    expect(res.delta.y).toBeCloseTo(0, 6);
    // all members are excluded from the targets (no snapping to A/B overlapping or old positions)
    const lone = snapMoveMany(doc, [a, b], { x: 40.2, y: 0.3 }, 4, 'a', 0, false);
    expect(lone.snap).toBeNull();
    expect(lone.delta).toEqual({ x: 40.2, y: 0.3 });
    // grid fallback rounds using the grabbed point of its own item
    const grid = snapMoveMany(doc, [a, b], { x: 40.4, y: 0.6 }, 4, 'b', 0, true);
    expect(grid.snap).toBeNull();
    expect(grid.delta.x).toBeCloseTo(40, 6);
    expect(grid.delta.y).toBeCloseTo(1, 6);
  });

  it('moves itemRing-free (pattern does not affect move snapping)', () => {
    const a = rect('a', 0, 0, 100, 100);
    a.pattern = { n: 30, t: 7, float: false, phase: 0, margin: 0 };
    const b = rect('b', 200, 0, 100, 100);
    const doc = docOf(a, b);
    const res = snapMove(doc, a, { x: 99.7, y: 0.2 }, 4, 3, true);
    // grabbed index 3 is A's top-left corner (0,100) → moved (99.7, 100.2) does not catch,
    // but A's bottom-right corner catches B's corner instead
    expect(res.snap).toMatchObject({ kind: 'corner', itemId: 'b' });
    expect(res.delta.x).toBeCloseTo(100, 6);
    expect(res.delta.y).toBeCloseTo(0, 6);
    expect(itemRing(a).length).toBe(4);
  });
});

// ------------------------------------------------------------------ triangle tool: base angle & side

describe('triangle-tool polygons (base angle & side)', () => {
  it('derives the base heading (relative to the canvas) and side length', () => {
    const pts = shapePreview('triangle', { x: 200, y: 250 }, { x: 280, y: 250 })!;
    const t: Item = {
      id: 't',
      kind: 'polygon',
      name: 'Polygon 1',
      color: COLORS[0],
      points: pts,
      rotation: 0,
      pattern: null,
      equi: true,
    };
    expect(isEqui(t)).toBe(true);
    expect(baseAngle(t)).toBeCloseTo(0, 6);
    expect(baseSide(t)).toBeCloseTo(80, 6);
    // turned base: pointing straight up
    t.points = shapePreview('triangle', { x: 0, y: 0 }, { x: 0, y: 60 })!;
    expect(baseAngle(t)).toBeCloseTo(90, 6);
    expect(baseSide(t)).toBeCloseTo(60, 6);
    // pointing down-left
    t.points = shapePreview('triangle', { x: 50, y: 50 }, { x: 50 - 30 * Math.cos(Math.PI / 6), y: 50 - 30 * Math.sin(Math.PI / 6) })!;
    expect(baseAngle(t)).toBeCloseTo(-150, 4);
    expect(baseSide(t)).toBeCloseTo(30, 6);
    // only 3-point polygons marked as tool-made count
    expect(isEqui({ ...t, equi: false })).toBe(false);
    expect(isEqui({ ...t, points: t.points.slice(0, 2).concat([{ x: 0, y: 60 }, { x: 5, y: 5 }]) })).toBe(false);
  });

  it('sanitize keeps the equi flag only on 3-point polygons', () => {
    const tri = shapePreview('triangle', { x: 0, y: 0 }, { x: 40, y: 0 })!;
    const d = sanitizeDoc({
      items: [
        { id: 't', kind: 'polygon', points: tri, equi: true },
        { id: 'c', kind: 'circle', points: [{ x: 0, y: 0 }], equi: true },
      ],
    });
    expect(d?.items[0].equi).toBe(true);
    expect(d?.items[1].equi).toBeUndefined();
  });
});

// ------------------------------------------------------------------ text tool & fonts

describe('text tool: fonts, outline, hatch fill and g-code', () => {
  const textItem = (over: Partial<Item> = {}): Item => ({
    id: 't1',
    kind: 'text',
    name: 'Text 1',
    color: COLORS[0],
    points: [{ x: 100, y: 100 }],
    rotation: 0,
    pattern: null,
    text: 'Hi',
    font: 'sans',
    fontSize: 20,
    tracking: 0,
    leading: 1.25,
    textStyle: 'outline',
    hatch: 0.4,
    ...over,
  });

  it('ships six font arts including a single-stroke engraving font', () => {
    expect(FONTS.map((f) => f.id)).toEqual(['engrave', 'sans', 'serif', 'script', 'display', 'mono']);
    expect(isStrokeFont('engrave')).toBe(true);
    expect(isStrokeFont('sans')).toBe(false);
    // every font has letters, digits and punctuation
    for (const f of FONTS) {
      const it = textItem({ font: f.id, text: 'Ag7?' });
      expect(textSegments(it).length, f.id).toBeGreaterThan(4);
    }
  });

  it('lays out glyphs from the anchor with size, tracking, leading and rotation', () => {
    const a = textLayout(textItem({ text: 'HH', fontSize: 20, tracking: 0 }));
    const b = textLayout(textItem({ id: 't2', text: 'H H', fontSize: 20, tracking: 0 }));
    expect(a.wb.minX).toBeGreaterThan(100); // ink starts after the glyph's side bearing
    expect(a.wb.minX).toBeLessThan(103);
    expect(a.wb.minY).toBeCloseTo(100, 1); // glyphs sit on the baseline at y = 100
    expect(a.wb.maxY).toBeGreaterThan(100 + 10); // cap height (below the em size)
    expect(a.wb.maxY).toBeLessThan(100 + 20);
    expect(b.wb.w).toBeGreaterThan(a.wb.w); // a space adds advance
    // multi-line text stacks downward by fontSize * leading
    const one = textLayout(textItem({ id: 'l1', text: 'H', fontSize: 20 }));
    const two = textLayout(textItem({ id: 'l2', text: 'H\nH', fontSize: 20, leading: 1.5 }));
    expect(two.wb.h).toBeGreaterThan(one.wb.h + 10);
    expect(two.wb.minY).toBeLessThan(one.wb.minY - 20);
    // rotation turns the block around its anchor
    const rot = textLayout(textItem({ id: 'r1', text: 'HH', rotation: 90 }));
    expect(rot.wb.h).toBeGreaterThan(rot.wb.w);
  });

  it('text segments close typeface contours and leave engraving strokes open', () => {
    const sans = textLayout(textItem({ text: 'O', font: 'sans' }));
    expect(sans.stroke).toBe(false);
    expect(sans.world.filter((p) => p.closed).length).toBe(2); // outer + hole
    const eng = textLayout(textItem({ id: 'e1', text: 'O', font: 'engrave' }));
    expect(eng.stroke).toBe(true);
    expect(eng.world.every((p) => !p.closed)).toBe(true);
    expect(textHatchSegments(textItem({ id: 'e2', text: 'O', font: 'engrave' }))).toEqual([]);
  });

  it('solid hatch fills the letters, respects holes and follows the spacing', () => {
    const o = textItem({ id: 'o1', text: 'O', fontSize: 60, hatch: 1 });
    const fine = textHatchSegments(o, 1);
    const coarse = textHatchSegments(o, 2);
    expect(fine.length).toBeGreaterThan(coarse.length);
    expect(coarse.length).toBeGreaterThan(4);
    // horizontal lines inside the local frame
    for (const [a, b] of fine) expect(a.y).toBeCloseTo(b.y, 6);
    const lay = textLayout(o);
    const cx = lay.wb.cx;
    const cy = (lay.wb.minY + lay.wb.maxY) / 2;
    // no hatch line crosses the centre of the O (its hole stays open)
    for (const [a, b] of fine) {
      if (Math.abs(a.y - cy) > 2) continue;
      expect(a.x < cx && b.x > cx).toBe(false);
    }
    // the left and right walls of the O do receive hatch lines around mid height
    const nearMid = fine.filter(([a]) => Math.abs(a.y - cy) < 3);
    expect(nearMid.some(([, b]) => b.x < cx)).toBe(true);
    expect(nearMid.some(([a]) => a.x > cx)).toBe(true);
    // rotating the text rotates the hatch with it
    const turned = textHatchSegments(textItem({ id: 'o2', text: 'O', fontSize: 60, hatch: 1, rotation: 90 }), 1);
    expect(Math.abs(turned[0][0].y - turned[0][1].y)).toBeGreaterThan(0.001);
    expect(turned[0][0].x).toBeCloseTo(turned[0][1].x, 5);
  });

  it('aligns multi-line text left, centre or right on the anchor x', () => {
    const lineBoxes = (align: 'left' | 'center' | 'right') => {
      const it = textItem({ id: `al-${align}`, text: 'I\nHHHH', font: 'sans', fontSize: 20, textAlign: align });
      const lay = textLayout(it);
      // line 1 baselines at y = 0, line 2 at y = -25; split polylines by their average y
      const top = lay.local.filter((pl) => pl.pts.reduce((s, p) => s + p.y, 0) / pl.pts.length > -12);
      const bot = lay.local.filter((pl) => pl.pts.reduce((s, p) => s + p.y, 0) / pl.pts.length <= -12);
      const box = (ps: TextPoly[]) => {
        const xs = ps.flatMap((p) => p.pts.map((q) => q.x));
        return { minX: Math.min(...xs), maxX: Math.max(...xs) };
      };
      return { top: box(top), bot: box(bot) };
    };
    const left = lineBoxes('left');
    expect(left.top.minX).toBeGreaterThan(0); // ink starts after the side bearing
    expect(Math.abs(left.top.minX - left.bot.minX)).toBeLessThan(1); // both lines start at the same x
    expect(left.bot.maxX).toBeGreaterThan(left.top.maxX + 20);

    const center = lineBoxes('center');
    expect(Math.abs(center.top.minX + center.top.maxX)).toBeLessThan(2); // each line centred on x = 0
    expect(Math.abs(center.bot.minX + center.bot.maxX)).toBeLessThan(2);
    expect(center.bot.minX).toBeLessThan(-15);
    expect(center.top.minX).toBeLessThan(0); // narrow "I" is centred on the anchor, so its ink starts left of it
    expect(center.top.maxX).toBeGreaterThan(0);
    expect(center.top.minX).toBeLessThan(left.top.minX);

    const right = lineBoxes('right');
    expect(right.bot.maxX).toBeLessThan(2); // lines end at the anchor's x
    expect(Math.abs(right.top.maxX - right.bot.maxX)).toBeLessThan(1.5); // both lines share the right edge
    expect(right.top.maxX).toBeLessThan(left.top.maxX - 5); // the short line moved to the right edge
    expect(right.bot.minX).toBeLessThan(-30);

    // alignment is part of the layout cache signature (same item id, new alignment)
    const it = textItem({ id: 'align-cache', text: 'I\nHHHH', fontSize: 20, textAlign: 'left' });
    const l1 = textLayout(it);
    it.textAlign = 'right';
    const l2 = textLayout(it);
    expect(l2).not.toBe(l1);
    expect(l2.wb.minX).toBeLessThan(l1.wb.minX - 20);
    // defaults & sanitising
    const cleaned = sanitizeDoc({
      items: [
        { id: 'a', kind: 'text', points: [{ x: 0, y: 0 }], textAlign: 'bogus' },
        { id: 'b', kind: 'text', points: [{ x: 0, y: 0 }], textAlign: 'center', hatchAngle: 30 },
        { id: 'c', kind: 'text', points: [{ x: 0, y: 0 }], textAlign: 'right', hatchAngle: 90 },
      ],
    })!;
    expect(cleaned.items.map((i) => i.textAlign)).toEqual(['left', 'center', 'right']);
    expect(cleaned.items.map((i) => i.hatchAngle)).toEqual([0, 0, 90]);
  });

  it('fill direction: horizontal, vertical and diagonal hatch lines', () => {
    const base = { text: 'O', font: 'sans', fontSize: 60, hatch: 2 };
    const horiz = textHatchSegments(textItem({ id: 'ha', ...base, hatchAngle: 0 }), 2);
    const vert = textHatchSegments(textItem({ id: 'hb', ...base, hatchAngle: 90 }), 2);
    const diag = textHatchSegments(textItem({ id: 'hc', ...base, hatchAngle: 45 }), 2);
    expect(horiz.length).toBeGreaterThan(4);
    expect(vert.length).toBeGreaterThan(4);
    expect(diag.length).toBeGreaterThan(4);
    for (const [a, b] of horiz) expect(Math.abs(a.y - b.y)).toBeLessThan(1e-6);
    for (const [a, b] of vert) expect(Math.abs(a.x - b.x)).toBeLessThan(1e-6);
    for (const [a, b] of diag) {
      expect(Math.abs(b.y - a.y - (b.x - a.x))).toBeLessThan(0.25); // 45° rising
      expect(b.x - a.x).toBeGreaterThan(0.05); // positive u direction
    }
    // no angle set means horizontal
    const def = textHatchSegments(textItem({ id: 'hd', ...base }), 2);
    expect(def).toEqual(horiz);
    // vertical lines are spaced along x, horizontal along y: vertical has many distinct columns
    const cols = new Set(vert.map(([a]) => Math.round(a.x * 10) / 10));
    expect(cols.size).toBeGreaterThan(4);
    // holes stay open in every direction: no hatch segment covers the centre of the O
    for (const segs of [horiz, vert, diag]) {
      const lay = textLayout(textItem({ id: 'centre-check', ...base }));
      const c = { x: lay.wb.cx, y: (lay.wb.minY + lay.wb.maxY) / 2 };
      for (const [a, b] of segs) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / l2)) : 0;
        const d = Math.hypot(c.x - (a.x + dx * t), c.y - (a.y + dy * t));
        expect(d).toBeGreaterThan(1.5); // the centre is inside the O's hole
      }
    }
  });

  it('textbox edge midpoints are snap targets and moving POIs', () => {
    const t = textItem({ id: 'tb', text: 'HH', fontSize: 40 });
    const bb = itemBBox(t);
    const doc = newDoc();
    doc.items = [t];
    // top-edge centre
    let s = findSnap(doc, { x: bb.cx + 0.4, y: bb.maxY - 0.3 }, 3);
    expect(s).toMatchObject({ kind: 'midpoint', itemId: 'tb' });
    expect(s!.p.x).toBeCloseTo(bb.cx, 5);
    expect(s!.p.y).toBeCloseTo(bb.maxY, 5);
    // right-edge centre
    s = findSnap(doc, { x: bb.maxX - 0.5, y: bb.cy + 0.4 }, 3);
    expect(s).toMatchObject({ kind: 'midpoint', itemId: 'tb' });
    expect(s!.p.x).toBeCloseTo(bb.maxX, 5);
    expect(s!.p.y).toBeCloseTo(bb.cy, 5);
    // all four edge centres are moving POIs of the text box
    const pts = movePois(t).map((m) => m.p);
    expect(pts).toContainEqual({ x: bb.cx, y: bb.minY });
    expect(pts).toContainEqual({ x: bb.maxX, y: bb.cy });
    expect(pts).toContainEqual({ x: bb.cx, y: bb.maxY });
    expect(pts).toContainEqual({ x: bb.minX, y: bb.cy });
    // moving the text so its right-edge centre lands on a circle's centre snaps (and the box can catch corners)
    const c: Item = {
      id: 'c',
      kind: 'circle',
      name: 'c',
      color: COLORS[0],
      points: [{ x: 300, y: 300 }],
      radius: 20,
      rotation: 0,
      pattern: null,
    };
    const d2 = newDoc();
    d2.items = [t, c];
    const raw = { x: 300 - bb.maxX + 0.4, y: 300 - bb.cy - 0.3 };
    const res = snapMove(d2, t, raw, 3, 6, true); // index 6 = right-edge midpoint
    expect(res.snap).toMatchObject({ kind: 'center', itemId: 'c' });
    expect(res.delta.x).toBeCloseTo(300 - bb.maxX, 4);
    expect(res.delta.y).toBeCloseTo(300 - bb.cy, 4);
    // and the text's top-edge centre is a target for a moving shape
    const corner: Item = {
      id: 'pillar',
      kind: 'polygon',
      name: 'pillar',
      color: COLORS[1],
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ],
      rotation: 0,
      pattern: null,
    };
    const d3 = newDoc();
    d3.items = [t, corner];
    // the pillar's bottom-left corner (0,0) moves to the text's top-edge centre (bb.cx, bb.maxY)
    const mv = snapMove(d3, corner, { x: bb.cx - 0.3, y: bb.maxY + 0.2 }, 3, 0, true);
    expect(mv.snap).toMatchObject({ kind: 'midpoint', itemId: 'tb' });
    expect(mv.delta.x).toBeCloseTo(bb.cx, 4);
    expect(mv.delta.y).toBeCloseTo(bb.maxY, 4);
  });

  it('midpoint POIs win over a nearer "On edge" catch', () => {
    const t = textItem({ id: 'tm', text: 'HH', fontSize: 40 });
    const bb = itemBBox(t);
    // a polygon edge runs 0.3 mm above the text box's top-edge midpoint
    const bar: Item = {
      id: 'bar',
      kind: 'polygon',
      name: 'bar',
      color: COLORS[1],
      points: [
        { x: bb.cx - 5, y: bb.maxY + 0.3 },
        { x: bb.cx + 25, y: bb.maxY + 0.3 },
        { x: bb.cx + 25, y: bb.maxY + 20 },
        { x: bb.cx - 5, y: bb.maxY + 20 },
      ],
      rotation: 0,
      pattern: null,
    };
    const doc = newDoc();
    doc.items = [t, bar];
    // pointer is 0.2 mm from the bar's bottom edge but 1.9 mm from the text's top-edge midpoint:
    // the midpoint POI still wins (points of interest beat edges from further away)
    const s = findSnap(doc, { x: bb.cx + 1.5, y: bb.maxY + 0.5 }, 4);
    expect(s).toMatchObject({ kind: 'midpoint', itemId: 'tm' });
    expect(s!.p.x).toBeCloseTo(bb.cx, 5);
    expect(s!.p.y).toBeCloseTo(bb.maxY, 5);
  });

  it('while moving: a midpoint POI catch beats a nearer "On edge" catch on another POI', () => {
    const rect = (id: string, x0: number, y0: number, w: number, h: number): Item => ({
      id,
      kind: 'polygon',
      name: id,
      color: COLORS[1],
      points: [
        { x: x0, y: y0 },
        { x: x0 + w, y: y0 },
        { x: x0 + w, y: y0 + h },
        { x: x0, y: y0 + h },
      ],
      rotation: 0,
      pattern: null,
    });
    const a = rect('a', 200, 0, 40, 40);
    const b = rect('b', 0, 0, 100, 100);
    const doc = newDoc();
    doc.items = [a, b];
    // raw move: A's top-left corner lands exactly on B's right edge (edge catch at distance 0),
    // while A's left-edge midpoint (200,20) lands at (100,0.6) — 0.6 mm from B's bottom-right corner
    const res = snapMove(doc, a, { x: -100, y: -19.4 }, 3, -1, true);
    expect(res.snap).toMatchObject({ kind: 'corner', itemId: 'b', p: { x: 100, y: 0 } });
    expect(res.delta.x).toBeCloseTo(-100, 6);
    expect(res.delta.y).toBeCloseTo(-20, 6);
  });

  it('opAllowed: text supports outline and fill, fill only for filled typefaces', () => {
    const sans = textItem();
    expect(opAllowed(sans, 'outline')).toBe(true);
    expect(opAllowed(sans, 'fill')).toBe(true);
    expect(opAllowed(sans, 'pattern')).toBe(false);
    expect(opAllowed(sans, 'line')).toBe(false);
    const eng = textItem({ font: 'engrave' });
    expect(opAllowed(eng, 'outline')).toBe(true);
    expect(opAllowed(eng, 'fill')).toBe(false);
    // fill is not offered for ordinary shapes
    const p: Item = { ...sans, id: 'p1', kind: 'polygon', points: shapePreview('rect', { x: 0, y: 0 }, { x: 10, y: 10 })! };
    delete p.text;
    expect(opAllowed(p, 'fill')).toBe(false);
  });

  it('sanitize cleans text fields and drops invalid fill rows', () => {
    const d = sanitizeDoc({
      counters: { text: 4 },
      items: [
        {
          id: 'a',
          kind: 'text',
          points: [{ x: 10, y: 20 }, { x: 99, y: 99 }],
          text: 'Hello\nWorld',
          font: 'serif',
          fontSize: 99999,
          tracking: -999,
          leading: 0,
          textStyle: 'fill',
          hatch: 99,
          pattern: { n: 50 },
        },
        { id: 'b', kind: 'text', points: [{ x: 0, y: 0 }], text: 'Engrave', font: 'engrave', textStyle: 'fill' },
        { id: 'c', kind: 'text', points: [{ x: 0, y: 0 }], font: 'nope', fontSize: -5 },
        { id: 'd', kind: 'text', points: [] },
      ],
      layout: [
        { id: 'e1', itemId: 'a', op: 'fill', power: 40, speed: 2000, passes: 2 },
        { id: 'e2', itemId: 'a', op: 'outline', power: 20, speed: 3000, passes: 1 },
        { id: 'e3', itemId: 'b', op: 'fill', power: 40, speed: 2000, passes: 1 }, // engrave has no fill
        { id: 'e4', itemId: 'b', op: 'outline', power: 20, speed: 3000, passes: 1 },
        { id: 'e5', itemId: 'a', op: 'pattern', power: 20, speed: 3000, passes: 1 },
      ],
    })!;
    expect(d.items).toHaveLength(3); // empty-point text is dropped
    const a = d.items[0];
    expect(a.points).toEqual([{ x: 10, y: 20 }]);
    expect(a.text).toBe('Hello\nWorld');
    expect(a.font).toBe('serif');
    expect(a.fontSize).toBe(1000);
    expect(a.tracking).toBe(-20);
    expect(a.leading).toBe(0.6);
    expect(a.textStyle).toBe('fill');
    expect(a.hatch).toBe(5);
    expect(a.pattern).toBeNull();
    const b = d.items[1];
    expect(b.textStyle).toBe('outline'); // engraving font never fills
    expect(b.font).toBe('engrave');
    const c = d.items[2];
    expect(c.font).toBe('sans'); // unknown font falls back
    expect(c.fontSize).toBe(2); // clamped to minimum
    expect(c.text).toBe('Text');
    expect(d.layout.map((e) => (e.op === 'pause' ? 'pause' : `${e.itemId}:${e.op}`))).toEqual(['a:fill', 'a:outline', 'b:outline']);
  });

  it('g-code: text outline traces contours, fill burns hatch lines; bounds & jobOps agree', () => {
    const t = textItem({ id: 'tt', text: 'Hi', fontSize: 30, textStyle: 'fill', hatch: 1 });
    const doc = newDoc();
    doc.items = [t];
    doc.layout = [
      { id: 'e1', itemId: 'tt', op: 'fill', power: 40, speed: 2000, passes: 1 },
      { id: 'e2', itemId: 'tt', op: 'outline', power: 20, speed: 3000, passes: 2 },
    ];
    const ops = jobOps(doc);
    expect(ops.map((o) => o.op)).toEqual(['fill', 'outline']);
    expect(ops[0].op === 'fill' && ops[0].segs.length).toBeGreaterThan(5);
    const job = buildJob(doc, 1000);
    expect(job.moves).toBeGreaterThan(10);
    expect(job.lines.filter((l) => l.startsWith('G1 ')).length).toBeGreaterThan(10);
    // two outline passes repeat the contour travel
    const outlineJob = buildJob({ ...doc, layout: [doc.layout[1]] }, 1000);
    const fillJob = buildJob({ ...doc, layout: [doc.layout[0]] }, 1000);
    expect(outlineJob.path).toBeGreaterThan(0);
    expect(fillJob.path).toBeGreaterThan(0);
    // both fill and outline stay inside the text bounding box
    const bb = itemBBox(t);
    const b = jobBounds(doc)!;
    expect(b.minX).toBeCloseTo(bb.minX, 3);
    expect(b.maxY).toBeCloseTo(bb.maxY, 3);
    // engrave font can only be outlined
    const engDoc = newDoc();
    engDoc.items = [textItem({ id: 'eg', text: 'Hi', font: 'engrave' })];
    engDoc.layout = [{ id: 'e', itemId: 'eg', op: 'outline', power: 20, speed: 2000, passes: 1 }];
    expect(jobOps(engDoc).map((o) => o.op)).toEqual(['outline']);
    expect(buildJob(engDoc, 1000).moves).toBeGreaterThan(4);
  });
});

// ------------------------------------------------------------------ SVG export

describe('SVG export', () => {
  const item = (over: Partial<Item>): Item => ({
    id: 'i',
    kind: 'polygon',
    name: 'Shape',
    color: COLORS[1],
    points: [
      { x: 10, y: 10 },
      { x: 110, y: 10 },
      { x: 110, y: 60 },
      { x: 10, y: 60 },
    ],
    rotation: 0,
    pattern: null,
    ...over,
  });

  const makeDoc = (): Doc => {
    const d = newDoc();
    const text = item({
      id: 't1',
      kind: 'text',
      name: 'Title & <Co>',
      color: COLORS[0],
      points: [{ x: 40, y: 240 }],
      text: 'Hi',
      font: 'sans',
      fontSize: 30,
      tracking: 0,
      leading: 1.25,
      textStyle: 'fill',
      hatch: 1,
      hatchAngle: 45,
    });
    const poly = item({
      id: 'p1',
      name: 'Star',
      color: COLORS[1],
      pattern: { n: 24, t: 7, float: false, phase: 0, margin: 0 },
    });
    const circle = item({ id: 'c1', kind: 'circle', name: 'Disc', color: COLORS[2], points: [{ x: 220, y: 220 }], radius: 25 });
    const line = item({ id: 'l1', kind: 'line', name: 'Ray', color: COLORS[3], points: [{ x: 10, y: 300 }, { x: 90, y: 340 }] });
    d.items = [text, poly, circle, line];
    d.layout = [
      { id: 'e1', itemId: 't1', op: 'fill', power: 40, speed: 2000, passes: 2 },
      { id: 'e2', itemId: 't1', op: 'outline', power: 20, speed: 3000, passes: 1 },
      { id: 'e3', itemId: 'p1', op: 'pattern', power: 30, speed: 3000, passes: 4 }, // patterns always burn once
      { id: 'e4', itemId: 'p1', op: 'outline', power: 15, speed: 4500, passes: 3 },
      { id: 'e5', itemId: 'c1', op: 'pattern', power: 30, speed: 3000, passes: 1 }, // no pattern on the circle → skipped
      { id: 'e6', itemId: 'c1', op: 'outline', power: 15, speed: 4500, passes: 1 },
      { id: 'e7', itemId: 'l1', op: 'outline', power: 15, speed: 4500, passes: 1 }, // outline of a line → skipped
      { id: 'e8', itemId: 'l1', op: 'line', power: 25, speed: 2500, passes: 2 },
    ];
    return d;
  };

  it('jobSvg writes the layout rows in order with mm units and y-up handling', () => {
    const doc = makeDoc();
    doc.layout.splice(1, 0, { id: 'pz', op: 'pause' }); // a Pause row leaves an empty marker group
    const svg = jobSvg(doc);
    expect(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(svg).toContain('width="410mm" height="400mm" viewBox="0 0 410 400"');
    expect(svg).toContain('<g transform="translate(0 400) scale(1 -1)" fill="none"');
    expect(svg).toContain('<g data-op="pause" data-pause="1">');
    // six valid rows: fill, outline (text), pattern, outline (polygon), outline (circle), line
    expect(svg.match(/<path /g)).toHaveLength(6);
    const ops = [...svg.matchAll(/<g data-op="([^"]+)" data-item="([^"]*)" data-power="(\d+)" data-speed="(\d+)" data-passes="(\d+)">/g)].map((m) => ({
      op: m[1],
      item: m[2],
      power: Number(m[3]),
      speed: Number(m[4]),
      passes: Number(m[5]),
    }));
    expect(ops).toEqual([
      { op: 'fill', item: 'Title &amp; &lt;Co&gt;', power: 40, speed: 2000, passes: 2 },
      { op: 'outline', item: 'Title &amp; &lt;Co&gt;', power: 20, speed: 3000, passes: 1 },
      { op: 'pattern', item: 'Star', power: 30, speed: 3000, passes: 1 },
      { op: 'outline', item: 'Star', power: 15, speed: 4500, passes: 3 },
      { op: 'outline', item: 'Disc', power: 15, speed: 4500, passes: 1 },
      { op: 'line', item: 'Ray', power: 25, speed: 2500, passes: 2 },
    ]);
    // human-readable title keeps the power/speed info
    expect(svg).toContain('<title>Title &amp; &lt;Co&gt; · Fill — 40% · 2000 mm/min · 2×</title>');
    expect(svg).toContain('<title>Star · Pattern — 30% · 3000 mm/min · 1×</title>');
    // geometry is written in machine coordinates (y-up) — the flip lives in the transform
    expect(svg).toContain('<path d="M10 300L90 340" stroke="' + COLORS[3] + '"/>');
    expect(svg).toContain(`stroke="${COLORS[0]}"`); // text rows keep the item colour
    expect(svg.endsWith('</svg>\n')).toBe(true);
    // no XML-breaking raw characters from item names
    expect(svg).not.toContain('Title & <Co>');
  });

  it('jobSvg is still well-formed with an empty layout', () => {
    const svg = jobSvg(newDoc());
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).not.toContain('<path ');
    expect(svg.endsWith('</svg>\n')).toBe(true);
  });

  it('drawingSvg exports shapes with patterns, lines and text in its fill / outline style', () => {
    const d = makeDoc();
    // second text in Outline style
    d.items.push(
      item({
        id: 't2',
        kind: 'text',
        name: 'Sub',
        color: COLORS[4],
        points: [{ x: 40, y: 160 }],
        text: 'Sub',
        font: 'sans',
        fontSize: 20,
        tracking: 0,
        leading: 1.25,
        textStyle: 'outline',
        hatch: 0.4,
        hatchAngle: 0,
      }),
    );
    const svg = drawingSvg(d);
    expect(svg).toContain('<g transform="translate(0 400) scale(1 -1)"');
    // filled text → solid glyph path
    expect(svg).toMatch(/data-kind="text" data-name="Title &amp; &lt;Co&gt;" data-font="sans" data-style="fill"/);
    expect(svg).toMatch(/<path d="M[^"]+Z[^"]*" fill="#cf5a1e" fill-rule="nonzero" stroke="none"\/>/);
    // outlined text → stroked contours
    expect(svg).toMatch(/data-kind="text" data-name="Sub" data-font="sans" data-style="outline"/);
    expect(svg).toContain('stroke="' + COLORS[4] + '"');
    // shapes: pattern + outline parts, circle outline, line
    expect(svg).toContain('data-kind="polygon" data-name="Star"');
    expect(svg.match(/data-part="pattern"/g)).toHaveLength(1);
    expect(svg.match(/data-part="outline"/g)).toHaveLength(2); // polygon + circle
    expect(svg).toContain('data-part="line" d="M10 300L90 340"');
    // item order is preserved
    expect(svg.indexOf('data-name="Title &amp; &lt;Co&gt;"')).toBeLessThan(svg.indexOf('data-name="Star"'));
    expect(svg.indexOf('data-name="Star"')).toBeLessThan(svg.indexOf('data-name="Disc"'));
    expect(svg.indexOf('data-name="Disc"')).toBeLessThan(svg.indexOf('data-name="Ray"'));
    // empty document → no paths
    expect(drawingSvg(newDoc())).not.toContain('<path ');
  });
});

// ------------------------------------------------------------------ layout Pause rows

describe('layout Pause rows', () => {
  it('sanitize keeps Pause rows in order between entries', () => {
    const d = sanitizeDoc({
      items: [{ id: 'c', kind: 'circle', points: [{ x: 50, y: 50 }], radius: 20 }],
      layout: [
        { id: 'e1', itemId: 'c', op: 'outline', power: 20, speed: 2000, passes: 1 },
        { id: 'p1', op: 'pause' },
        { id: 'e2', itemId: 'c', op: 'outline', power: 30, speed: 2000, passes: 1 },
        { id: 'bad', op: 'pause-ish' },
      ],
    })!;
    expect(d.layout.map((e) => e.op)).toEqual(['outline', 'pause', 'outline']);
    const pause = d.layout[1];
    expect(pause.op === 'pause' && Object.keys(pause).sort().join(',') === 'id,op').toBe(true);
  });
});

// ------------------------------------------------------------------ selection box (Shift-drag)

describe('selection box hit test (itemTouchesRect)', () => {
  const box = (x0: number, y0: number, x1: number, y1: number) => bboxOf([{ x: x0, y: y0 }, { x: x1, y: y1 }]);
  const rect = (id: string, x0: number, y0: number, w: number, h: number): Item => ({
    id,
    kind: 'polygon',
    name: id,
    color: COLORS[1],
    points: [
      { x: x0, y: y0 },
      { x: x0 + w, y: y0 },
      { x: x0 + w, y: y0 + h },
      { x: x0, y: y0 + h },
    ],
    rotation: 0,
    pattern: null,
  });
  const circle = (id: string, cx: number, cy: number, r: number): Item => ({
    id,
    kind: 'circle',
    name: id,
    color: COLORS[0],
    points: [{ x: cx, y: cy }],
    radius: r,
    rotation: 0,
    pattern: null,
  });
  const line = (id: string, ax: number, ay: number, bx: number, by: number): Item => ({
    id,
    kind: 'line',
    name: id,
    color: COLORS[2],
    points: [
      { x: ax, y: ay },
      { x: bx, y: by },
    ],
    rotation: 0,
    pattern: null,
  });

  it('polygon: touching edges, corners and vertices counts; gaps do not', () => {
    const p = rect('p', 0, 0, 100, 100);
    expect(itemTouchesRect(p, box(25, 25, 75, 75))).toBe(true); // box entirely inside the polygon
    expect(itemTouchesRect(p, box(-20, 40, 10, 60))).toBe(true); // crossing the left edge
    expect(itemTouchesRect(p, box(100, 100, 150, 150))).toBe(true); // touching one corner exactly
    expect(itemTouchesRect(p, box(40, -10, 60, 0))).toBe(true); // touching the bottom edge
    expect(itemTouchesRect(p, box(100.5, 0, 150, 50))).toBe(false); // 0.5 mm gap beyond the right edge
    expect(itemTouchesRect(p, box(-20, -20, -0.1, -0.1))).toBe(false); // outside the corner
    expect(itemTouchesRect(p, box(150, 150, -150, -150))).toBe(true); // giant box (reversed corners) surrounds it
    expect(itemTouchesRect(p, box(50, -10, 50, 150))).toBe(true); // zero-width box slicing through
  });

  it('circle: exact circle test, not its bounding box', () => {
    const c = circle('c', 200, 50, 40); // bbox 160..240 × 10..90
    // box inside the bounding box but outside the circle (near the bbox top-right corner)
    expect(itemTouchesRect(c, box(236, 86, 238, 88))).toBe(false);
    expect(itemTouchesRect(c, box(160, 10, 168, 18))).toBe(false);
    // touching the rim (closest point of the box is 38 mm from the centre)
    expect(itemTouchesRect(c, box(238, 50, 250, 60))).toBe(true);
    // just 0.2 mm short of the rim: closest point (240.2, 50) → 40.2 from the centre
    expect(itemTouchesRect(c, box(240.2, 50, 260, 60))).toBe(false);
    // box entirely inside the circle
    expect(itemTouchesRect(c, box(195, 45, 205, 55))).toBe(true);
  });

  it('line and text: segment test for lines, frame test for text', () => {
    const l = line('l', 0, 0, 100, 100);
    // overlaps the line's bounding box but not the line itself
    expect(itemTouchesRect(l, box(95, 0, 105, 10))).toBe(false);
    expect(itemTouchesRect(l, box(0, 95, 10, 105))).toBe(false);
    expect(itemTouchesRect(l, box(95, 95, 105, 105))).toBe(true); // touches the end point
    expect(itemTouchesRect(l, box(40, 55, 60, 70))).toBe(true); // crosses the diagonal
    expect(itemTouchesRect(l, box(200, 0, 300, 100))).toBe(false);
    // text: its text frame is the hit area
    const t: Item = {
      id: 't',
      kind: 'text',
      name: 't',
      color: COLORS[0],
      points: [{ x: 300, y: 200 }],
      text: 'Hi',
      font: 'sans',
      fontSize: 20,
      rotation: 0,
      pattern: null,
    };
    const tb = itemBBox(t);
    expect(itemTouchesRect(t, box(tb.minX - 10, tb.minY - 10, tb.minX - 1, tb.maxY + 10))).toBe(false);
    expect(itemTouchesRect(t, box(tb.minX - 10, tb.minY - 10, tb.minX + 1, tb.minY + 1))).toBe(true);
    expect(itemTouchesRect(t, box(tb.cx - 1, tb.cy - 1, tb.cx + 1, tb.cy + 1))).toBe(true);
  });

  it('itemsTouchingRect returns every touched shape in document (z) order', () => {
    const a = rect('a', 0, 0, 50, 50);
    const b = circle('b', 70, 25, 15);
    const c = line('c', 200, 0, 250, 50);
    const d = rect('d', 100, 0, 30, 30);
    const doc = newDoc();
    doc.items = [a, b, c, d];
    // box over A's right edge and B's left rim
    expect(itemsTouchingRect(doc, box(45, 10, 58, 40)).map((i) => i.id)).toEqual(['a', 'b']);
    // box between B and D touches neither
    expect(itemsTouchingRect(doc, box(88, 0, 97, 30)).map((i) => i.id)).toEqual([]);
    // box over everything picks them all in doc order
    expect(itemsTouchingRect(doc, box(-10, -10, 300, 100)).map((i) => i.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});

// ------------------------------------------------------------------ polygon node insertion

describe('polygon node insertion helpers (nearestOnRing)', () => {
  it('finds the edge, the projected point and the distance for any point', () => {
    const pts: Vec2[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    const r1 = nearestOnRing(pts, { x: 40, y: 3 })!;
    expect(r1.index).toBe(0);
    expect(r1.point.x).toBeCloseTo(40, 9);
    expect(r1.point.y).toBeCloseTo(0, 9);
    expect(r1.dist).toBeCloseTo(3, 9);
    const r2 = nearestOnRing(pts, { x: 104, y: 70 })!;
    expect(r2.index).toBe(1);
    expect(r2.point.x).toBeCloseTo(100, 9);
    expect(r2.point.y).toBeCloseTo(70, 9);
    expect(r2.dist).toBeCloseTo(4, 9);
    // the last edge wraps from pts[3] back to pts[0]
    const r3 = nearestOnRing(pts, { x: -2, y: 30 })!;
    expect(r3.index).toBe(3);
    expect(r3.point.x).toBeCloseTo(0, 9);
    expect(r3.point.y).toBeCloseTo(30, 9);
    expect(r3.dist).toBeCloseTo(2, 9);
    // beyond a corner the closest point clamps to the corner
    const r4 = nearestOnRing(pts, { x: 110, y: 110 })!;
    expect(r4.point.x).toBeCloseTo(100, 9);
    expect(r4.point.y).toBeCloseTo(100, 9);
    expect(r4.dist).toBeCloseTo(Math.hypot(10, 10), 9);
    // inserting that projected point on the reported edge keeps the outline's shape
    const inserted = pts.slice();
    inserted.splice(r1.index + 1, 0, r1.point);
    expect(inserted).toHaveLength(5);
    expect(inserted[1]).toEqual({ x: 40, y: 0 });
    expect(signedArea(inserted)).toBeCloseTo(signedArea(pts), 9);
    expect(nearestOnRing([{ x: 0, y: 0 }], { x: 1, y: 1 })).toBeNull();
  });
});

// ------------------------------------------------------------------ Add from drawing order

describe('Add from drawing name order (itemsByName)', () => {
  const named = (name: string): Item => ({
    id: name,
    kind: 'polygon',
    name,
    color: COLORS[0],
    points: [],
    rotation: 0,
    pattern: null,
  });

  it('sorts by name naturally (numbers count, case ignored) and keeps drawing order on ties', () => {
    const src = [named('Polygon 1'), named('Circle 10'), named('Line 1'), named('circle 2'), named('Circle 1'), named('Circle 2')];
    expect(itemsByName(src).map((i) => i.name)).toEqual([
      'Circle 1',
      'circle 2', // tie with "Circle 2" (case-insensitive) → earlier drawing order first
      'Circle 2',
      'Circle 10',
      'Line 1',
      'Polygon 1',
    ]);
    // the input array is not reordered
    expect(src.map((i) => i.name)).toEqual(['Polygon 1', 'Circle 10', 'Line 1', 'circle 2', 'Circle 1', 'Circle 2']);
    expect(itemsByName([])).toEqual([]);
    // the example doc reads Circle 1, Polygon 1, Line 1 when sorted by name
    const ex = sanitizeDoc({ items: [{ id: 'p', kind: 'polygon', name: 'Polygon 1', points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 20, y: 40 }] }, { id: 'l', kind: 'line', name: 'Line 1', points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }, { id: 'c', kind: 'circle', name: 'Circle 1', points: [{ x: 5, y: 5 }], radius: 5 }] })!;
    expect(itemsByName(ex.items).map((i) => i.id)).toEqual(['c', 'l', 'p']);
  });
});

// ------------------------------------------------------------------ polygon ghost corners while drawing

describe('polygon ghost corners (polygonGhosts)', () => {
  const at = (x: number, y: number) => ({ x, y });

  it('needs at least two points (a previous segment)', () => {
    expect(polygonGhosts([])).toEqual([]);
    expect(polygonGhosts([at(5, 5)])).toEqual([]);
    expect(polygonGhosts([at(5, 5), at(5, 5)])).toEqual([]); // zero-length segment
  });

  it('first segment horizontal: only the straight continuation is proposed (corner would coincide)', () => {
    const g = polygonGhosts([at(10, 10), at(20, 10)]);
    expect(g).toHaveLength(1);
    expect(g[0].kind).toBe('straight');
    expect(g[0].p).toEqual(at(30, 10));
    expect(g[0].len).toBeCloseTo(10, 9);
    expect(g[0].ang).toBe(180);
    expect(g[0].heading).toBeCloseTo(0, 9);
  });

  it('first segment at 45°: straight on plus the corner using the heading against the sheet (+X) as the previous angle', () => {
    const g = polygonGhosts([at(0, 0), at(10, 10)]);
    const L = Math.hypot(10, 10);
    expect(g.map((x) => x.kind)).toEqual(['straight', 'corner']);
    // straight: same length (L) and heading (45°) again
    expect(g[0].p.x).toBeCloseTo(20, 9);
    expect(g[0].p.y).toBeCloseTo(20, 9);
    expect(g[0].len).toBeCloseTo(L, 9);
    expect(g[0].ang).toBe(180);
    expect(g[0].heading).toBeCloseTo(45, 9);
    // corner: turn by the 45° heading again → new heading 90°, same length
    expect(g[1].p.x).toBeCloseTo(10, 9);
    expect(g[1].p.y).toBeCloseTo(10 + L, 9);
    expect(g[1].len).toBeCloseTo(L, 9);
    expect(g[1].ang).toBeCloseTo(45, 9);
    expect(g[1].heading).toBeCloseTo(90, 9);
  });

  it('after a corner the ghost repeats the same corner angle and segment length (square → hexagon style)', () => {
    // right angle at B: A(0,0) → B(10,0) → C(10,10)
    const g = polygonGhosts([at(0, 0), at(10, 0), at(10, 10)]);
    expect(g.map((x) => x.kind)).toEqual(['straight', 'corner']);
    expect(g[0].p).toEqual(at(10, 20)); // straight up
    expect(g[0].ang).toBe(180);
    // corner: heading 90° + turn 90° = 180°, length 10 → the square's fourth corner
    expect(g[1].p.x).toBeCloseTo(0, 9);
    expect(g[1].p.y).toBeCloseTo(10, 9);
    expect(g[1].len).toBeCloseTo(10, 9);
    expect(g[1].ang).toBeCloseTo(90, 9);
    expect(g[1].heading).toBeCloseTo(180, 9);
    // turning right keeps turning right
    const cw = polygonGhosts([at(0, 0), at(10, 0), at(10, -10)]);
    expect(cw[0].p).toEqual(at(10, -20));
    expect(cw[1].p.x).toBeCloseTo(0, 9);
    expect(cw[1].p.y).toBeCloseTo(-10, 9);
    expect(cw[1].ang).toBeCloseTo(90, 9);
    expect(Math.abs(Math.abs(cw[1].heading) - 180)).toBeLessThan(1e-9);
  });

  it('a proposal that would land on an existing point is skipped (closing the square at its start)', () => {
    // three sides of a square: the corner proposal is exactly the starting point A
    const g = polygonGhosts([at(0, 0), at(10, 0), at(10, 10), at(0, 10)]);
    expect(g).toHaveLength(1);
    expect(g[0].kind).toBe('straight');
    expect(g[0].p.x).toBeCloseTo(-10, 9);
    expect(g[0].p.y).toBeCloseTo(10, 9);
  });
});

// ------------------------------------------------------------------ project sheets

describe('project with multiple sheets', () => {
  const docOf = (name: string, layout = false): Record<string, unknown> => ({
    items: [{ id: 'c', kind: 'circle', name, points: [{ x: 50, y: 50 }], radius: 20 }],
    layout: layout ? [{ id: 'e1', itemId: 'c', op: 'outline', power: 20, speed: 2000, passes: 1 }] : [],
  });

  it('newProject / newSheet / projectFromDoc build a clean one-sheet project', () => {
    const p = newProject();
    expect(p.sheets).toHaveLength(1);
    expect(p.sheets[0].name).toBe('Sheet 1');
    expect(p.seq).toBe(2);
    expect(p.sheets[0].doc.items).toEqual([]);
    expect(p.sheets[0].doc.layout).toEqual([]);
    expect(p.sheets[0].doc.sheet).toEqual({ w: 410, h: 400 });
    const s2 = newSheet('Board B', { w: 300, h: 220 });
    expect(s2.name).toBe('Board B');
    expect(s2.doc.sheet).toEqual({ w: 300, h: 220 });
    expect(s2.doc.items).toEqual([]);
    const d = newDoc();
    d.items.push({ id: 'x', kind: 'line', name: 'Line 1', color: COLORS[0], points: [{ x: 0, y: 0 }, { x: 10, y: 10 }], rotation: 0, pattern: null });
    const fromDoc = projectFromDoc(d, 'Legacy');
    expect(fromDoc.sheets).toHaveLength(1);
    expect(fromDoc.sheets[0].name).toBe('Legacy');
    expect(fromDoc.sheets[0].doc).toBe(d);
    expect(fromDoc.seq).toBe(2);
  });

  it('sanitizeProject keeps each sheet separate, shares the work area and fixes names/ids', () => {
    const clean = sanitizeProject({
      seq: 2,
      sheets: [
        { id: 'a', name: 'Front', doc: { sheet: { w: 300, h: 250 }, items: docOf('Circle 1').items, layout: docOf('Circle 1', true).layout } },
        { id: 'b', name: '  Back  ', doc: { sheet: { w: 900, h: 900 }, items: docOf('Circle 2').items } },
        { id: 'a', name: '', doc: { items: [] } }, // duplicate id → fresh id; blank name → "Sheet 3"
        { id: 'c', name: 'Sheet 7', doc: { items: [] } },
        { id: 'bad', name: 'Broken', doc: { nope: true } }, // invalid doc → skipped
      ],
    })!;
    expect(clean).not.toBeNull();
    expect(clean.sheets.map((s) => s.name)).toEqual(['Front', 'Back', 'Sheet 3', 'Sheet 7']);
    expect(new Set(clean.sheets.map((s) => s.id)).size).toBe(4);
    expect(clean.sheets[2].id).not.toBe('a');
    // sheets keep their own items + layout
    expect(clean.sheets[0].doc.items.map((i) => i.name)).toEqual(['Circle 1']);
    expect(clean.sheets[0].doc.layout).toHaveLength(1);
    expect(clean.sheets[1].doc.items.map((i) => i.name)).toEqual(['Circle 2']);
    expect(clean.sheets[1].doc.layout).toEqual([]);
    // shared work area: everyone gets the first sheet's size
    expect(clean.sheets.map((s) => s.doc.sheet)).toEqual([
      { w: 300, h: 250 },
      { w: 300, h: 250 },
      { w: 300, h: 250 },
      { w: 300, h: 250 },
    ]);
    // next default name is past "Sheet 7"
    expect(clean.seq).toBe(8);
    // legacy Doc as input → not a project
    expect(sanitizeProject(docOf('Circle 1'))).toBeNull();
    expect(sanitizeProject(null)).toBeNull();
    expect(sanitizeProject({ sheets: [] })).toBeNull();
    expect(sanitizeProject({ sheets: [{ id: 'x', name: 'X', doc: { bad: 1 } }] })).toBeNull();
  });

  it('cloneProject / projectsEqual compare the whole project deeply', () => {
    const p = sanitizeProject({
      sheets: [
        { id: 'a', name: 'Sheet 1', doc: docOf('Circle 1', true) },
        { id: 'b', name: 'Sheet 2', doc: docOf('Circle 2') },
      ],
    })!;
    const c = cloneProject(p);
    expect(projectsEqual(p, c)).toBe(true);
    c.sheets[1].doc.items.push({ id: 'extra', kind: 'circle', name: 'Circle 3', color: COLORS[0], points: [{ x: 1, y: 1 }], radius: 5, rotation: 0, pattern: null });
    expect(projectsEqual(p, c)).toBe(false);
    expect(p.sheets[1].doc.items).toHaveLength(1); // the original is untouched
  });
});

// ------------------------------------------------------------------ weave styles

describe('weave styles', () => {
  const ring: Ring = circleRing(0, 0, 50);
  const pat = (over: Partial<Pattern> = {}): Pattern => ({
    n: 24,
    t: 4,
    float: false,
    phase: 0,
    margin: 0,
    style: 'classic',
    ...over,
  });
  const perim = makePerimeter(ring);
  const expectClose = (a: Vec2, b: Vec2, tol = 0.25) => {
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(tol);
  };

  it('classic: string i joins perimeter point i to point T·i', () => {
    const res = generatePattern(ring, pat({ style: 'classic', n: 12, t: 3 }));
    // i = 0 and i = 6 degenerate (end = start) → 10 strings
    expect(res.strings).toBe(10);
    expect(res.segments).toHaveLength(10);
    // first emitted chord is i = 1: perimeter 1/12 → perimeter 3/12
    expectClose(res.segments[0][0], perim.at(1 / 12));
    expectClose(res.segments[0][1], perim.at(3 / 12));
    // phase shifts the first emitted chord start
    const turned = generatePattern(ring, pat({ style: 'classic', n: 12, t: 3, phase: 0.25 }));
    expectClose(turned.segments[0][0], perim.at(1 / 12 + 0.25));
    // T = 2 gives the classic cardioid-like envelope (11 strings for N = 12)
    expect(generatePattern(ring, pat({ style: 'classic', n: 12, t: 2 })).strings).toBe(11);
  });

  it('rose: strings trace r = cos(T·θ) around the frame centre', () => {
    const res = generatePattern(ring, pat({ style: 'rose', n: 48, t: 4 }));
    expect(res.strings).toBe(48);
    expect(res.segments).toHaveLength(48);
    // R = 0.48 × min(width, height) = 48 inside this 100 mm circle; first sample θ = 0 → (48, 0)
    const first = res.segments[0][0];
    expect(first.x).toBeCloseTo(48, 1);
    expect(first.y).toBeCloseTo(0, 2);
    // every sample stays inside the frame
    for (const [a, b] of res.segments) {
      expect(Math.hypot(a.x, a.y)).toBeLessThanOrEqual(48.3);
      expect(Math.hypot(b.x, b.y)).toBeLessThanOrEqual(48.3);
    }
    // T = 0 → constant radius: a plain circle polyline of length ≈ 2πR
    const round = generatePattern(ring, pat({ style: 'rose', n: 120, t: 0 }));
    expect(round.length).toBeGreaterThan(2 * Math.PI * 48 * 0.99);
    expect(round.length).toBeLessThan(2 * Math.PI * 48 * 1.01);
    // phase turns the flower: with phase 0.25 (φ = 90°) sample 12 sits on a petal tip at (0, 48)
    const turned = generatePattern(ring, pat({ style: 'rose', n: 48, t: 5, phase: 0.25 }));
    expectClose(turned.segments[12][0], { x: 0, y: 48 }, 0.3);
    // different petal counts give different weaves
    const five = generatePattern(ring, pat({ style: 'rose', n: 48, t: 5 }));
    expect(Math.abs(five.length - res.length)).toBeGreaterThan(1);
  });

  it('legacy styles map to Classic; the style survives sanitise and invalidates the cache', () => {
    const clean = sanitizeDoc({
      items: [
        { id: 'a', kind: 'circle', points: [{ x: 50, y: 50 }], radius: 20, pattern: { n: 30, t: 7 } },
        { id: 'b', kind: 'circle', points: [{ x: 50, y: 50 }], radius: 20, pattern: { n: 30, t: 7, style: 'gear' } },
        { id: 'c', kind: 'circle', points: [{ x: 50, y: 50 }], radius: 20, pattern: { n: 30, t: 7, style: 'star' } },
        { id: 'd', kind: 'circle', points: [{ x: 50, y: 50 }], radius: 20, pattern: { n: 30, t: 7, style: 'envelope' } },
        { id: 'e', kind: 'circle', points: [{ x: 50, y: 50 }], radius: 20, pattern: { n: 30, t: 7, style: 'rose' } },
        { id: 'f', kind: 'circle', points: [{ x: 50, y: 50 }], radius: 20, pattern: { n: 30, t: 7, style: 'bogus' } },
      ],
    })!;
    expect(clean.items.map((i) => i.pattern?.style)).toEqual([
      'classic',
      'classic',
      'classic',
      'classic',
      'rose',
      'classic',
    ]);
    // patternSegments cache: same item id, switching style recomputes the geometry
    const it = clean.items[1];
    const g1 = patternSegments(it);
    const lenClassic = g1.length;
    it.pattern!.style = 'rose';
    const g2 = patternSegments(it);
    expect(g2).not.toBe(g1);
    expect(g2.length).not.toBe(lenClassic);
    // selector options: only Classic & Rose remain, with their labels and presets
    expect(WEAVE_STYLES.map((s) => s.id)).toEqual(['classic', 'rose']);
    expect(WEAVE_STYLES.map((s) => s.label)).toEqual(['Classic', 'Rose']);
    expect(weaveStyleInfo('classic').tLabel).toBe('Factor T');
    expect(weaveStyleInfo('rose').tLabel).toBe('Petals T');
    expect(normaliseWeaveStyle('nope')).toBe('classic');
    expect(normaliseWeaveStyle('star')).toBe('classic');
    expect(normaliseWeaveStyle('gear')).toBe('classic');
    expect(defaultTForStyle('classic', 90)).toBe(37);
    expect(defaultTForStyle('rose', 90)).toBe(5);
  });

  it('sanitizePattern validates a stored pattern (e.g. the remembered last-edited pattern)', () => {
    const p = sanitizePattern({ n: 77, t: 7.5, float: true, phase: 0.25, margin: 2, style: 'rose' })!;
    expect(p).toEqual({ n: 77, t: 7.5, float: true, phase: 0.25, margin: 2, style: 'rose' });
    // legacy styles map to Classic, defaults fill the gaps, garbage is rejected
    expect(sanitizePattern({ n: 20, t: 3, style: 'gear' })).toEqual({
      n: 20,
      t: 3,
      float: false,
      phase: 0,
      margin: 0,
      style: 'classic',
    });
    expect(sanitizePattern(null)).toBeNull();
    expect(sanitizePattern('x')).toBeNull();
  });

  it('concave shapes clip every weave style to the frame', () => {
    // L-shaped polygon
    const l: Ring = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 40 },
      { x: 40, y: 40 },
      { x: 40, y: 100 },
      { x: 0, y: 100 },
    ];
    for (const style of ['classic', 'rose'] as const) {
      const res = generatePattern(l, pat({ style, n: 40, t: 7 }));
      expect(res.segments.length, style).toBeGreaterThan(5);
      // every segment midpoint lies inside the L (in the notch x > 40, y > 40)
      for (const [a, b] of res.segments) {
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        expect(style, `${style} (${mx.toFixed(1)},${my.toFixed(1)})`).toBeTruthy();
        expect(mx > 41 && my > 41).toBe(false);
      }
    }
  });
});
