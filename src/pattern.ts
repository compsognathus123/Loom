import {
  type Ring,
  type Seg,
  clipSegmentToRing,
  dist,
  frac,
  makePerimeter,
  offsetRing,
  signedArea,
} from './geometry';
import type { Pattern } from './types';

export interface PatternResult {
  segments: Seg[];
  /** total string length in mm (after clipping) */
  length: number;
  /** number of non-degenerate strings before clipping */
  strings: number;
}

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
 * String-art weave inside a closed frame:
 *   start(i) = i / N          (arc length along the perimeter)
 *   end(i)   = (T * i / N) % 1
 * Integer T gives the classic modular star; fractional T gives denser,
 * drifting weaves. `margin` grows the frame outward by that many millimetres.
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
  const perim = makePerimeter(frame);
  const phase = p.phase ?? 0;

  const segments: Seg[] = [];
  let total = 0;
  let strings = 0;

  for (let i = 0; i < n; i++) {
    const a = perim.at(i / n + phase);
    const b = perim.at(frac((p.t * i) / n + phase));
    if (dist(a, b) < 0.05) continue;
    strings++;
    for (const s of clipSegmentToRing(a, b, clipRing)) {
      const d = dist(s[0], s[1]);
      if (d < 0.05) continue;
      segments.push(s);
      total += d;
    }
  }
  return { segments, length: total, strings };
}
