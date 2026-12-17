// Pre-extracts glyph outlines into src/fontData.ts so the app ships no font
// parser and no raw TTF files. Run with:  node scripts/build-fonts.mjs
// (downloads the OFL typefaces into scripts/.fontcache on first run).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import opentype from 'opentype.js';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'scripts', '.fontcache');
fs.mkdirSync(CACHE, { recursive: true });

const EXTRA = 'äöüÄÖÜßéèêëáàâãåçíìîïñóòôõøúùûüýÿæœ–—’‘“”…€°';

const OUTLINE_FONTS = [
  {
    id: 'sans',
    label: 'Sans',
    hint: 'Poppins SemiBold',
    file: 'Poppins-SemiBold.ttf',
    url: 'https://raw.githubusercontent.com/google/fonts/main/ofl/poppins/Poppins-SemiBold.ttf',
  },
  {
    id: 'serif',
    label: 'Serif',
    hint: 'DM Serif Display',
    file: 'DMSerifDisplay-Regular.ttf',
    url: 'https://raw.githubusercontent.com/google/fonts/main/ofl/dmserifdisplay/DMSerifDisplay-Regular.ttf',
  },
  {
    id: 'script',
    label: 'Script',
    hint: 'Great Vibes',
    file: 'GreatVibes-Regular.ttf',
    url: 'https://raw.githubusercontent.com/google/fonts/main/ofl/greatvibes/GreatVibes-Regular.ttf',
  },
  {
    id: 'display',
    label: 'Display',
    hint: 'Bungee',
    file: 'Bungee-Regular.ttf',
    url: 'https://raw.githubusercontent.com/google/fonts/main/ofl/bungee/Bungee-Regular.ttf',
  },
  {
    id: 'mono',
    label: 'Mono',
    hint: 'Space Mono Bold',
    file: 'SpaceMono-Bold.ttf',
    url: 'https://raw.githubusercontent.com/google/fonts/main/ofl/spacemono/SpaceMono-Bold.ttf',
  },
];

async function ensure(file, url) {
  const dest = path.join(CACHE, file);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) return dest;
  console.log(`fetching ${file} …`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

const r = (n) => Math.round(n);

function extractOutline(file) {
  const buf = fs.readFileSync(file);
  const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const k = 1000 / font.unitsPerEm;
  const asc = r(font.ascender * k);
  const desc = r(font.descender * k);
  const glyphs = {};
  for (const ch of ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~' + EXTRA) {
    if (glyphs[ch]) continue;
    const idx = font.charToGlyphIndex(ch);
    if (!idx) continue; // not in this typeface
    const g = font.glyphs.get(idx);
    const parts = [];
    for (const c of g.path.commands) {
      if (c.type === 'M' || c.type === 'L') parts.push(`${c.type}${r(c.x * k)},${r(c.y * k)}`);
      else if (c.type === 'Q') parts.push(`Q${r(c.x1 * k)},${r(c.y1 * k)},${r(c.x * k)},${r(c.y * k)}`);
      else if (c.type === 'C')
        parts.push(
          `C${r(c.x1 * k)},${r(c.y1 * k)},${r(c.x2 * k)},${r(c.y2 * k)},${r(c.x * k)},${r(c.y * k)}`,
        );
      else if (c.type === 'Z') parts.push('Z');
    }
    let adv = (g.advanceWidth ?? 0) * k;
    if (ch === ' ') adv = Math.max(200, r(adv) || 250);
    glyphs[ch] = [r(adv), parts.join('')];
  }
  return { upm: 1000, asc, desc, glyphs };
}

/** Hershey "Sans 1-stroke" (futural): open strokes, normalised to a 1000-unit em. */
function extractEngrave() {
  const hershey = require('hersheytext');
  const f = hershey.getFontData('futural');
  const U = 40; // hershey units → 1000-unit em
  const BASE = 22;
  const glyphs = {};
  const ascii = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~';
  for (const ch of ascii) {
    if (ch === ' ') {
      glyphs[ch] = [450, ''];
      continue;
    }
    const g = f.getChar(ch);
    if (!g || !g.d) continue;
    const strokes = [];
    let cur = null;
    let cmd = '';
    const tokens = g.d.match(/[ML]|-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?/g) ?? [];
    for (const t of tokens) {
      if (t === 'M' || t === 'L') {
        cmd = t;
        continue;
      }
      const [xs, ys] = t.split(',');
      const p = `${r(Number(xs) * U)},${r((BASE - Number(ys)) * U)}`;
      if (cmd === 'M' || !cur) {
        cur = [`M${p}`];
        strokes.push(cur);
        cmd = 'L';
      } else {
        cur.push(p);
      }
    }
    const d = strokes.map((s) => (s.length > 1 ? `${s[0]}L${s.slice(1).join('L')}` : '')).join('');
    glyphs[ch] = [r(g.width * 1.68 * U), d];
  }
  return { upm: 1000, asc: 840, desc: -280, glyphs };
}

const out = {};
out.engrave = {
  label: 'Engrave',
  hint: 'Hershey single-stroke',
  stroke: true,
  ...extractEngrave(),
};
for (const f of OUTLINE_FONTS) {
  const file = await ensure(f.file, f.url);
  out[f.id] = { label: f.label, hint: f.hint, ...extractOutline(file) };
}

let text = '// Generated by scripts/build-fonts.mjs — do not edit by hand.\n';
text += '// Glyphs are normalised to a 1000-unit em, y-up, baseline at 0.\n';
text += '// Outline fonts: M/L/Q/C/Z contours. Engrave: M/L open strokes.\n';
text += '// Typefaces are under the SIL Open Font License (see FONT-LICENSES.md).\n';
text += '// Engraving font data from Hershey Text JS (public domain Hershey glyphs).\n\n';
text += 'export interface RawFont {\n  label: string;\n  hint: string;\n  stroke?: boolean;\n  upm: number;\n  asc: number;\n  desc: number;\n  glyphs: Record<string, [number, string]>;\n}\n\n';
text += `export const RAW_FONTS: Record<string, RawFont> = ${JSON.stringify(out)};\n`;

const dest = path.join(ROOT, 'src', 'fontData.ts');
fs.writeFileSync(dest, text);
const glyphCounts = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, Object.keys(v.glyphs).length]));
console.log(`wrote ${path.relative(ROOT, dest)} — ${(text.length / 1024).toFixed(1)} kB`, glyphCounts);
