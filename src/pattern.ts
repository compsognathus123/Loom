import {
  type Ring,
  type Seg,
  bboxOf,
  clipSegmentToRing,
  dist,
  frac,
  makePerimeter,
  offsetRing,
  ringCentroid,
  signedArea,
} from './geometry';
import type { Pattern, Vec2, WeaveStyle } from './types';

export interface PatternResult {
  segments: Seg[];
  /** total string length in mm (after clipping) */
  length: number;
  /** number of non-degenerate strings before clipping */
  strings: number;
}

export interface WeaveStyleInfo {
  id: WeaveStyle;
  label: string;
  /** name of the T field for this style */
  tLabel: string;
  hint: string;
}

export const WEAVE_STYLES: WeaveStyleInfo[] = [
  {
    id: 'envelope',
    label: 'Envelope',
    tLabel: 'Factor T',
    hint: 'String i joins perimeter point i to point T·i — integer T gives classic envelopes (2 cardioid, 3 nephroid…); fractional T drifts.',
  },
  {
    id: 'star',
    label: 'Star',
    tLabel: 'Step T',
    hint: 'Each string jumps T points along the outline — crisp star polygons and rosettes (try T between 2 and N−1).',
  },
  {
    id: 'rose',
    label: 'Rose',
    tLabel: 'Petals T',
    hint: 'Strings trace a rose curve r = cos(T·θ) around the centre of the shape — T is the petal count (try 4, 5, 6, 7).',
  },
  {
    id: 'gear',
    label: 'Gear',
    tLabel: 'Twist T',
    hint: 'One unbroken thread zigzags from the outer outline to a smaller inner copy and back, turning T times — gears and spools (try 2–9).',
  },
];

export function normaliseWeaveStyle(v: unknown): WeaveStyle {
  return v === 'star' || v === 'rose' || v === 'gear' ? v : 'envelope';
}

export function weaveStyleInfo(v: unknown): WeaveStyleInfo {
  const id = normaliseWeaveStyle(v);
  return WEAVE_STYLES.find((s) => s.id === id) ?? WEAVE_STYLES[0];
}

/** A T value that shows a style off when the user switches to it. */
export function defaultTForStyle(style: WeaveStyle, n: number): number {
  const count = Math.max(3, Math.floor(n));
  if (style === 'star') return Math.max(2, Math.min(count - 1, Math.round(count / 3) + 1));
  if (style === 'rose') return 5;
  if (style === 'gear') return 7;
  return 37;
}

/** Ratio of the inner rail to the outer frame for the gear weave. */
export const GEAR_INNER = 0.55;

/** An inset is valid only while every edge keeps its direction and the area does not flip. */
function frameCollapsed(ring: Ring, frame: Ring): boolean {
  if (frame.length !== ring.length) return false;
  if (signedArea(frame) * signedArea(ring) <= 0) return true;
  if (Math.abs(signedArea(frame)) < 1e-3) return true;
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const ox = ring[j].x - ring[i].x;
    const oy = ring[j].y - ring[i].y;
    const fx = frame[j].x - frame[i].x;
    const fy = frame[j].y - frame[i].y;
    if (ox * fx + oy * fy < 0) return true;
  }
  return false;
}

/**
 * String-art weaves inside a closed frame (arc length along the perimeter is 0..1):
 *   envelope: start = i/N,           end = (T·i/N) % 1        classic modular envelopes
 *   star:     start = i/N,           end = (i + T)/N           step-star polygons
 *   gear:     one unbroken thread: outer(i/N) → inner(T·i/N) → outer((i+1)/N) → …  spools/gears
 *   rose:     a rose curve r = cos(T·θ) sampled N times and joined in order
 * `phase` shifts/rotates the weave, `margin` grows (or insets) the frame in mm.
 * Every string is clipped to the frame.
 */
export function generatePattern(ring: Ring, p: Pattern): PatternResult {
  const n = Math.max(2, Math.floor(p.n));
  // margin > 0 grows the frame outward (bleed); margin < 0 insets it
  const frame = p.margin !== 0 ? offsetRing(ring, p.margin) : ring;
  // an inset that collapses or inverts the frame leaves nothing to weave
  if (p.margin < 0 && frameCollapsed(ring, frame)) {
    return { segments: [], length: 0, strings: 0 };
  }
  // A hair of outward bleed keeps edge-hugging strings inside the even-odd test.
  const clipRing = offsetRing(frame, 0.01);
  const phase = p.phase ?? 0;
  const style = normaliseWeaveStyle(p.style);

  const segments: Seg[] = [];
  let total = 0;
  let strings = 0;

  const addChord = (a: Vec2, b: Vec2): void => {
    if (dist(a, b) < 0.05) return;
    strings++;
    for (const s of clipSegmentToRing(a, b, clipRing)) {
      const d = dist(s[0], s[1]);
      if (d < 0.05) continue;
      segments.push(s);
      total += d;
    }
  };

  if (style === 'rose') {
    // Rose curve r = cos(T·(θ − φ)) around the frame centre; φ rotates the flower.
    const bb = bboxOf(frame);
    const c = ringCentroid(frame);
    const R = 0.48 * Math.min(bb.w, bb.h);
    const phi = 2 * Math.PI * phase;
    const at = (i: number): Vec2 => {
      const th = (2 * Math.PI * i) / n;
      const r = R * Math.cos(p.t * (th - phi));
      return { x: c.x + r * Math.cos(th), y: c.y + r * Math.sin(th) };
    };
    for (let i = 0; i < n; i++) addChord(at(i), at(i + 1));
  } else if (style === 'gear') {
    const c = ringCentroid(frame);
    const innerRing = frame.map((q) => ({
      x: c.x + (q.x - c.x) * GEAR_INNER,
      y: c.y + (q.y - c.y) * GEAR_INNER,
    }));
    const outer = makePerimeter(frame);
    const inner = makePerimeter(innerRing);
    // One continuous thread: outer point i → inner point T·i → outer point i+1 → inner point T·(i+1) → …
    // Every chord shares its end with the start of the next one, so the gear is one unbroken zigzag loop.
    for (let i = 0; i < n; i++) {
      const o = outer.at(i / n + phase);
      const m = inner.at(frac((p.t * i) / n + phase));
      addChord(o, m); // outer → inner
      addChord(m, outer.at((i + 1) / n + phase)); // inner → next outer point
    }
  } else {
    const perim = makePerimeter(frame);
    for (let i = 0; i < n; i++) {
      const a = perim.at(i / n + phase);
      const b =
        style === 'star'
          ? perim.at(frac((i + p.t) / n + phase))
          : perim.at(frac((p.t * i) / n + phase));
      addChord(a, b);
    }
  }
  return { segments, length: total, strings };
}
