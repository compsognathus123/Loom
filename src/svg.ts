import type { Seg } from './geometry';
import { OP_LABEL, findItem, itemRing, patternSegments } from './doc';
import { textHatchSegments, textLayout, textStyleOf } from './fonts';
import type { Doc, Item, Vec2 } from './types';

export type SvgMode = 'job' | 'drawing';

function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  let s = n.toFixed(3);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

function segsD(segs: Seg[]): string {
  let d = '';
  for (const [a, b] of segs) d += `M${fmt(a.x)} ${fmt(a.y)}L${fmt(b.x)} ${fmt(b.y)}`;
  return d;
}

function ptsD(pts: Vec2[], closed: boolean): string {
  if (!pts.length) return '';
  let d = `M${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  for (let i = 1; i < pts.length; i++) d += `L${fmt(pts[i].x)} ${fmt(pts[i].y)}`;
  if (closed) d += 'Z';
  return d;
}

/** Text as traced contours (closed where the typeface has outlines) or engraving strokes. */
function textOutlineD(item: Item): string {
  return textLayout(item)
    .world.map((pl) => ptsD(pl.pts, pl.closed))
    .join('');
}

/** Text as filled glyph outlines (holes are carved by the nonzero winding rule). */
function textFillD(item: Item): string {
  return textLayout(item)
    .world.filter((pl) => pl.closed && pl.pts.length >= 2)
    .map((pl) => ptsD(pl.pts, true))
    .join('');
}

const STROKE_W = '0.12';

/** SVG coordinates are y-down: keep machine coordinates (y-up) and flip the group vertically. */
function svgOpen(doc: Doc, title: string): string[] {
  const w = fmt(doc.sheet.w);
  const h = fmt(doc.sheet.h);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">`,
    `  <title>${esc(title)}</title>`,
    '  <desc>Loom export · 1 unit = 1 mm · machine origin bottom-left, +Y up (flipped for SVG via transform)</desc>',
    `  <g transform="translate(0 ${h}) scale(1 -1)" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="${STROKE_W}">`,
  ];
}

/**
 * The layout job as SVG — exactly the geometry the laser will draw, one group
 * per layout row in order, with power / speed / passes kept as data
 * attributes (and a readable <title>).
 */
export function jobSvg(doc: Doc): string {
  const out = svgOpen(doc, 'Loom layout job');
  for (const entry of doc.layout) {
    if (entry.op === 'pause') {
      out.push('    <g data-op="pause" data-pause="1">', '      <title>Pause — wait for Continue</title>', '    </g>');
      continue;
    }
    const item = findItem(doc, entry.itemId);
    if (!item) continue;
    let d = '';
    let passes = entry.passes;
    if (item.kind === 'text') {
      if (entry.op === 'outline') d = textOutlineD(item);
      else if (entry.op === 'fill') d = segsD(textHatchSegments(item, item.hatch));
    } else if (entry.op === 'pattern' && item.pattern) {
      d = segsD(patternSegments(item));
      passes = 1;
    } else if (entry.op === 'outline' && item.kind !== 'line') {
      d = ptsD(itemRing(item), true);
    } else if (entry.op === 'line' && item.kind === 'line' && item.points.length >= 2) {
      d = ptsD(item.points.slice(0, 2), false);
    }
    if (!d) continue;
    out.push(
      `    <g data-op="${entry.op}" data-item="${esc(item.name)}" data-power="${entry.power}" data-speed="${entry.speed}" data-passes="${passes}">`,
    );
    out.push(
      `      <title>${esc(item.name)} · ${esc(OP_LABEL[entry.op])} — ${entry.power}% · ${entry.speed} mm/min · ${passes}×</title>`,
    );
    out.push(`      <path d="${d}" stroke="${item.color}"/>`);
    out.push('    </g>');
  }
  out.push('  </g>', '</svg>', '');
  return out.join('\n');
}

/**
 * The whole drawing as SVG, as shown in the Draw section: shapes with their
 * string patterns, lines, and text (solid glyph outlines when Filled, traced
 * contours / strokes when Outline).
 */
export function drawingSvg(doc: Doc): string {
  const out = svgOpen(doc, 'Loom drawing');
  for (const item of doc.items) {
    if (item.kind === 'text') {
      const fill = textStyleOf(item) === 'fill';
      out.push(
        `    <g data-kind="text" data-name="${esc(item.name)}" data-font="${esc(item.font ?? 'sans')}" data-style="${fill ? 'fill' : 'outline'}">`,
      );
      if (fill) {
        const d = textFillD(item);
        if (d) out.push(`      <path d="${d}" fill="${item.color}" fill-rule="nonzero" stroke="none"/>`);
      } else {
        const d = textOutlineD(item);
        if (d) out.push(`      <path d="${d}" stroke="${item.color}"/>`);
      }
      out.push('    </g>');
      continue;
    }
    out.push(`    <g data-kind="${item.kind}" data-name="${esc(item.name)}">`);
    if (item.pattern && item.kind !== 'line') {
      const d = segsD(patternSegments(item));
      if (d) out.push(`      <path data-part="pattern" d="${d}" stroke="${item.color}" opacity="0.88"/>`);
    }
    if (item.kind === 'line') {
      if (item.points.length >= 2) {
        out.push(`      <path data-part="line" d="${ptsD(item.points.slice(0, 2), false)}" stroke="${item.color}"/>`);
      }
    } else {
      const d = ptsD(itemRing(item), true);
      if (d) out.push(`      <path data-part="outline" d="${d}" stroke="${item.color}"/>`);
    }
    out.push('    </g>');
  }
  out.push('  </g>', '</svg>', '');
  return out.join('\n');
}
