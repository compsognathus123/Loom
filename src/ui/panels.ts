import type { App, GeoField } from '../app';
import { evalNumeric } from '../expr';
import {
  OP_LABEL,
  baseAngle,
  baseSide,
  canFill,
  isEqui,
  itemBBox,
  itemsByName,
  kindLabel,
  lineAngle,
  lineLength,
  opAllowed,
  COLORS,
} from '../doc';
import { FONTS, TEXT_LIMITS, fontInfo, isStrokeFont, normaliseHatchAngle, textStyleOf } from '../fonts';
import { WEAVE_STYLES, normaliseWeaveStyle, weaveStyleInfo } from '../pattern';
import { webSerialAvailable } from '../machine/transport';
import type { Doc, Entry, Item, TextAlign, TextStyle, WeaveStyle } from '../types';
import {
  btnRow,
  button,
  card,
  fmtNum,
  fmtTime,
  h,
  kv,
  note,
  numField,
  rangeField,
  secLabel,
  segmented,
  switchRow,
  toggleInput,
} from './dom';
import { iconSvg, type IconName } from './icons';

export function renderPanel(app: App): HTMLElement[] {
  switch (app.section) {
    case 'draw':
      return drawPanel(app);
    case 'layout':
      return layoutPanel(app);
    default:
      return laserPanel(app);
  }
}

// ================================================================ DRAW

function panelHead(title: string, sub: string): HTMLElement {
  const w = h('div', 'p-head');
  w.append(h('h1', 'p-title', title), h('p', 'p-sub', sub));
  return w;
}

function geoVal(item: Item, f: GeoField): number {
  const b = itemBBox(item);
  switch (f) {
    case 'x':
      return item.kind === 'polygon' ? b.minX : b.cx;
    case 'y':
      return item.kind === 'polygon' ? b.minY : b.cy;
    case 'w':
      return b.w;
    case 'h':
      return b.h;
    case 'rot':
      return item.rotation;
    case 'r':
      return item.radius ?? 1;
    case 'len':
      return lineLength(item);
    case 'ang':
      return lineAngle(item);
    case 'triang':
      return baseAngle(item);
    case 'triside':
      return baseSide(item);
    case 'tsize':
      return item.fontSize ?? 20;
    case 'track':
      return item.tracking ?? 0;
    case 'lead':
      return item.leading ?? 1.25;
    case 'hatch':
      return item.hatch ?? 0.4;
  }
}

function geoField(
  app: App,
  field: GeoField,
  label: string,
  unit: string,
  decimals = 1,
  step = 0.1,
): HTMLElement {
  const cur = app.selectedItem();
  const ctl = numField({
    label,
    value: cur ? geoVal(cur, field) : 0,
    unit,
    decimals,
    step,
    onInput: (v) => app.editGeo(field, v),
    onCommit: () => app.commitEdit(),
  });
  app.onLive(() => {
    const it = app.selectedItem();
    if (!it) return;
    if (document.activeElement !== ctl.input) ctl.set(geoVal(it, field));
  });
  ctl.el.dataset.geo = field;
  return ctl.el;
}

function colorRow(app: App, items: Item[]): HTMLElement {
  const wrap = h('div', 'color-row');
  const sw = h('div', 'swatches');
  const first = items[0];
  for (const c of COLORS) {
    const on = items.length > 0 && items.every((i) => i.color.toLowerCase() === c.toLowerCase());
    const b = h('button', `swatch${on ? ' on' : ''}`);
    b.type = 'button';
    b.style.background = c;
    b.title = c;
    b.setAttribute('aria-label', `Colour ${c}`);
    b.addEventListener('click', () => {
      app.setItemColor(c);
      app.commitEdit();
      app.updatePanel();
    });
    sw.append(b);
  }
  const custom = h('input', 'color');
  custom.type = 'color';
  custom.value = first && /^#[0-9a-fA-F]{6}$/.test(first.color) ? first.color : COLORS[0];
  custom.title = 'Custom colour';
  custom.setAttribute('aria-label', 'Custom colour');
  custom.addEventListener('input', () => app.setItemColor(custom.value));
  custom.addEventListener('change', () => app.commitEdit());
  wrap.append(sw, custom);
  return wrap;
}

function helpRow(icon: IconName, title: string, text: string): HTMLElement {
  const row = h('div', 'help-row');
  const ic = h('span', 'help-ic');
  ic.innerHTML = iconSvg(icon, 19);
  const tx = h('div', 'help-tx');
  tx.append(h('b', undefined, title), h('span', undefined, text));
  row.append(ic, tx);
  return row;
}

function textControls(app: App, item: Item): HTMLElement {
  const wrap = h('div', 'textctl');

  // content (multi-line)
  const field = h('div', 'field');
  field.append(h('span', 'flabel', 'Content'));
  const ta = h('textarea', 'num text');
  ta.dataset.textContent = '';
  ta.rows = 2;
  ta.maxLength = TEXT_LIMITS.maxChars;
  ta.placeholder = 'Type your text…';
  ta.value = item.text ?? '';
  ta.setAttribute('aria-label', 'Text content');
  ta.spellcheck = false;
  ta.addEventListener('input', () => app.setTextContent(ta.value));
  ta.addEventListener('change', () => app.commitEdit());
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      ta.blur();
    }
  });
  app.onLive(() => {
    const it = app.selectedItem();
    if (it && it.kind === 'text' && document.activeElement !== ta && ta.value !== (it.text ?? '')) {
      ta.value = it.text ?? '';
    }
  });
  field.append(ta);
  wrap.append(field);

  // line alignment (matters for multi-line text)
  wrap.append(h('span', 'flabel', 'Align'));
  wrap.append(
    segmented<TextAlign>(
      [
        { value: 'left', label: 'Left' },
        { value: 'center', label: 'Center' },
        { value: 'right', label: 'Right' },
      ],
      item.textAlign === 'center' || item.textAlign === 'right' ? item.textAlign : 'left',
      (v) => {
        app.setTextAlign(v);
        app.commitEdit();
      },
      'textalign',
    ),
  );

  // font art chooser
  wrap.append(h('span', 'flabel', 'Font'));
  const grid = h('div', 'fontgrid');
  const cur = fontInfo(item.font).id;
  for (const f of FONTS) {
    const b = h('button', `fontchip${f.id === cur ? ' on' : ''}`, f.label);
    b.type = 'button';
    b.title = f.hint;
    b.dataset.font = f.id;
    b.addEventListener('click', () => app.setTextFont(f.id));
    grid.append(b);
  }
  wrap.append(grid);
  wrap.append(note(`${fontInfo(item.font).label} — ${fontInfo(item.font).hint}`, 'note fine'));

  // outline vs solid hatch fill
  const style = textStyleOf(item);
  if (isStrokeFont(item.font)) {
    wrap.append(note('Single-stroke engraving font: it burns as clean lines — no fill.', 'note fine'));
  } else {
    wrap.append(h('span', 'flabel', 'Style'));
    wrap.append(
      segmented<TextStyle>(
        [
          { value: 'outline', label: 'Outline' },
          { value: 'fill', label: 'Filled' },
        ],
        style,
        (v) => app.setTextStyle(v),
        'textstyle',
      ),
    );
    if (style === 'fill') {
      const angle = normaliseHatchAngle(item.hatchAngle);
      wrap.append(h('span', 'flabel', 'Fill direction'));
      wrap.append(
        segmented<string>(
          [
            { value: '0', label: 'Horizontal' },
            { value: '90', label: 'Vertical' },
            { value: '45', label: 'Diagonal' },
          ],
          String(angle),
          (v) => {
            app.setHatchAngle(Number(v));
            app.commitEdit();
          },
          'filldir',
        ),
      );
      const fillGeo = h('div', 'geo');
      fillGeo.append(geoField(app, 'hatch', 'Fill spacing', 'mm', 2, 0.05));
      wrap.append(fillGeo);
      wrap.append(
        note('Solid hatch lines fill the letters; holes stay open. Choose their direction and the spacing between lines.', 'note fine'),
      );
    } else {
      wrap.append(note('Outline traces the letter contours. Switch to Filled for solid hatch letters.', 'note fine'));
    }
  }

  const spacing = h('div', 'geo');
  spacing.append(
    geoField(app, 'track', 'Letter spacing', 'mm', 2, 0.1),
    geoField(app, 'lead', 'Line spacing', '×', 2, 0.05),
  );
  wrap.append(spacing);
  return wrap;
}

function drawPanel(app: App): HTMLElement[] {
  const out: HTMLElement[] = [];
  const item = app.selectedItem();

  out.push(
    panelHead(
      'Drawing',
      item ? `${item.name} · ${kindLabel(item.kind)}` : 'Create shapes, then weave strings inside them.',
    ),
  );

  if (!item) {
    out.push(
      card(
        helpRow(
          'polygon',
          'Polygon',
          'Tap to place points. The pill shows the length and the angle to the previous segment — tap it to type exact values. Tap the first point to close.',
        ),
        helpRow(
          'circle',
          'Circle',
          'Tap the centre, then a point on the rim. Drag the rim handle or type the radius later.',
        ),
        helpRow('line', 'Line', 'Two points — the line finishes on the second tap.'),
        helpRow(
          'shapes',
          'Square · Rectangle · Triangle',
          'Pick one from the shapes button in the palette. Tap two corners — the triangle’s third point is placed for you.',
        ),
        helpRow(
          'text',
          'Text',
          'Tap the sheet to place text, then type in the inspector. Pick a font art; fill letters with solid hatch lines or trace their outlines.',
        ),
      ),
    );
    out.push(
      note(
        'Angles are always the smaller angle between two neighbouring segments — usually the interior corner. ' +
          'Use <b>Flip</b> in the pill editor to measure to the other side. The magnet catches corners, centres, ' +
          'midpoints and edges; without it, points round to whole millimetres.',
        'note fine',
      ),
    );
    out.push(
      secLabel('Sheet', h('span', 'faint', `${app.doc.items.length} shape${app.doc.items.length === 1 ? '' : 's'}`)),
    );
    const row = btnRow(
      button('Load an example', {
        cls: 'soft',
        icon: 'star',
        onClick: () => app.loadExample(),
      }),
      button('New sheet', {
        cls: 'ghost',
        onClick: () => app.newSheet(),
      }),
    );
    out.push(row);
    if (app.clipboard?.length) {
      const clip = app.clipboard;
      out.push(
        btnRow(
          button(clip.length === 1 ? `Paste ${kindLabel(clip[0].kind).toLowerCase()}` : `Paste ${clip.length} shapes`, {
            cls: 'ghost',
            icon: 'copy',
            onClick: () => app.paste(),
          }),
        ),
      );
    }
    return out;
  }

  const items = app.selectedItems();
  if (items.length > 1) return multiDrawPanel(app, items);

  if (app.isOutsideSheet(item)) {
    out.push(note('Part of this shape sits outside the work area.', 'warnline'));
  }

  // name
  const nameWrap = h('div', 'field');
  const nameInp = h('input', 'num text');
  nameInp.type = 'text';
  nameInp.value = item.name;
  nameInp.maxLength = 40;
  nameInp.setAttribute('aria-label', 'Name');
  nameInp.addEventListener('input', () => app.setItemName(nameInp.value));
  nameInp.addEventListener('change', () => app.commitEdit());
  app.onLive(() => {
    const it = app.selectedItem();
    if (it && document.activeElement !== nameInp && nameInp.value !== it.name) nameInp.value = it.name;
  });
  nameWrap.append(h('span', 'flabel', 'Name'), nameInp);
  out.push(nameWrap);

  // text content, font art & fill style
  if (item.kind === 'text') {
    out.push(secLabel('Text'));
    out.push(textControls(app, item));
  }

  // geometry
  const geo = h('div', item.kind === 'polygon' ? 'geo geo-poly' : 'geo');
  if (item.kind === 'polygon') {
    geo.append(geoField(app, 'x', 'X', 'mm'), geoField(app, 'y', 'Y', 'mm'));
    const wh = h('div', 'geo-wh');
    const lock = h('button', `lock-btn${app.aspectLocked ? ' on' : ''}`);
    lock.type = 'button';
    lock.dataset.lock = '';
    lock.title = app.aspectLocked ? 'Aspect ratio locked — click to unlock W / H' : 'Lock aspect ratio between W and H';
    lock.setAttribute('aria-label', app.aspectLocked ? 'Unlock aspect ratio' : 'Lock aspect ratio');
    lock.setAttribute('aria-pressed', app.aspectLocked ? 'true' : 'false');
    lock.innerHTML = iconSvg(app.aspectLocked ? 'lock' : 'unlock', 15);
    lock.addEventListener('click', () => app.toggleAspectLock());
    wh.append(geoField(app, 'w', 'W', 'mm'), lock, geoField(app, 'h', 'H', 'mm'));
    geo.append(wh, geoField(app, 'rot', 'Rotation', '°', 1, 1));
    if (isEqui(item)) {
      geo.append(
        geoField(app, 'triang', 'Base angle', '°', 1, 1),
        geoField(app, 'triside', 'Side', 'mm'),
      );
    }
  } else if (item.kind === 'circle') {
    geo.append(
      geoField(app, 'x', 'X', 'mm'),
      geoField(app, 'y', 'Y', 'mm'),
      geoField(app, 'r', 'Radius', 'mm'),
    );
  } else if (item.kind === 'text') {
    geo.append(
      geoField(app, 'x', 'X', 'mm'),
      geoField(app, 'y', 'Y', 'mm'),
      geoField(app, 'tsize', 'Size', 'mm'),
      geoField(app, 'rot', 'Rotation', '°', 1, 1),
    );
  } else {
    geo.append(
      geoField(app, 'x', 'X', 'mm'),
      geoField(app, 'y', 'Y', 'mm'),
      geoField(app, 'len', 'Length', 'mm'),
      geoField(app, 'ang', 'Angle', '°', 1, 1),
    );
  }
  out.push(secLabel('Geometry'));
  out.push(geo);
  out.push(
    note(
      item.kind === 'polygon'
        ? 'X / Y is the bottom-left corner of the bounding box. The lock between W and H keeps the shape’s aspect ratio.'
        : item.kind === 'circle'
          ? 'X / Y is the centre.'
          : item.kind === 'text'
            ? 'X / Y is the centre of the text block; Size is the em height in mm.'
            : 'X / Y is the midpoint; angle is the heading (0° = right).',
      'note fine',
    ),
  );
  if (item.kind === 'polygon') {
    const addNode = button('Add node', {
      cls: 'ghost small add-node',
      icon: 'plus',
      title: 'Add a node at the middle of the longest edge — or double-click / double-tap any edge on the sheet',
      onClick: () => app.addNodeLongestEdge(),
    });
    addNode.dataset.addnode = '';
    out.push(btnRow(addNode));
    out.push(
      note(
        'Double-click an edge on the sheet (double-tap on touch) to add a node right there; double-click a node to remove it (3 nodes minimum). <b>Add node</b> puts one on the middle of the longest edge.',
        'note fine',
      ),
    );
  }
  if (isEqui(item)) {
    out.push(
      note(
        'Triangle: <b>Base angle</b> turns the base relative to the canvas (+X); <b>Side</b> scales all three sides around its centre. ' +
          'The pill on the base edge edits both at once.',
        'note fine',
      ),
    );
  }

  // pattern
  if (canFill(item)) {
    const p = item.pattern;
    out.push(secLabel('String pattern', toggleInput(!!p, (on) => app.togglePattern(on), 'String pattern')));
    if (p) {
      const style = normaliseWeaveStyle(p.style);
      const info = weaveStyleInfo(style);
      out.push(h('span', 'flabel', 'Weave style'));
      out.push(
        segmented<WeaveStyle>(
          WEAVE_STYLES.map((s) => ({ value: s.id, label: s.label })),
          style,
          (v) => app.setPatternStyle(v),
          'weavestyle',
        ),
      );
      out.push(note(info.hint, 'note fine'));
      let tCtl: ReturnType<typeof rangeField> | null = null;
      const nCtl = rangeField({
        label: 'Number of strings',
        min: 3,
        max: 400,
        step: 1,
        value: p.n,
        onInput: (v) => {
          const r = app.setPatternField('n', v);
          const cur = app.selectedItem();
          if (tCtl && cur?.pattern) {
            const tp = cur.pattern;
            tCtl.setMax(Math.max(tp.n, Math.ceil(tp.t), 2), tp.float ? 0.1 : 1);
            tCtl.set(tp.t);
          }
          return r;
        },
        onCommit: () => app.commitEdit(),
      });
      tCtl = rangeField({
        label: info.tLabel,
        min: 0,
        max: Math.max(p.n, Math.ceil(p.t), 2),
        step: p.float ? 0.1 : 1,
        value: p.t,
        decimals: p.float ? 1 : 0,
        onInput: (v) => app.setPatternField('t', v),
        onCommit: () => app.commitEdit(),
      });
      out.push(nCtl.el, tCtl.el);
      out.push(
        switchRow('Fractional T', p.float, (on) => app.setPatternFloat(on)),
      );
      out.push(
        rangeField({
          label: 'Rotate',
          min: 0,
          max: 360,
          step: 1,
          value: Math.round((p.phase * 360) % 360),
          unit: '°',
          onInput: (v) => app.setPatternField('rotate', v),
          onCommit: () => app.commitEdit(),
        }).el,
      );
      out.push(
        rangeField({
          label: 'Bleed',
          min: -5,
          max: 5,
          step: 0.1,
          value: p.margin,
          unit: 'mm',
          onInput: (v) => app.setPatternField('margin', v),
          onCommit: () => app.commitEdit(),
        }).el,
      );
      out.push(
        note(
          'Bleed grows the frame past the edge (+) or pulls it inside (−). Rotate shifts or turns the weave; fractional T lets values sit between whole steps.',
          'note fine',
        ),
      );
    } else {
      out.push(
        note('The shape stays an outline. Flip the switch to fill it with strings.', 'note fine'),
      );
    }
  }

  out.push(secLabel('Colour'));
  out.push(colorRow(app, [item]));

  // actions
  out.push(
    btnRow(
      button('To back', {
        cls: 'ghost',
        icon: 'toBack',
        title: 'Send to back (bottom of the drawing)',
        onClick: () => app.sendToBack(),
      }),
      button('To front', {
        cls: 'ghost',
        icon: 'toFront',
        title: 'Bring to front (top of the drawing)',
        onClick: () => app.bringToFront(),
      }),
    ),
    btnRow(
      button('Duplicate', { cls: 'ghost', icon: 'copy', onClick: () => app.duplicateSelected() }),
      button('Delete', { cls: 'ghost danger-text', icon: 'trash', onClick: () => app.deleteSelected() }),
    ),
  );

  return out;
}

/** Group geometry field for a multi-selection (X/Y move, W/H scale the whole selection). */
function groupGeoField(
  app: App,
  field: 'x' | 'y' | 'w' | 'h',
  label: string,
  unit: string,
): HTMLElement {
  const read = (): number | null => {
    const b = app.selectionBBox();
    if (!b) return null;
    return field === 'x' ? b.minX : field === 'y' ? b.minY : field === 'w' ? b.w : b.h;
  };
  const ctl = numField({
    label,
    value: read() ?? 0,
    unit,
    decimals: 1,
    step: 0.1,
    onInput: (v) => app.editSelectionGeo(field, v),
    onCommit: () => app.commitEdit(),
  });
  app.onLive(() => {
    const v = read();
    if (v === null) return;
    if (document.activeElement !== ctl.input) ctl.set(v);
  });
  ctl.el.dataset.mgeo = field;
  return ctl.el;
}

/** Inspector when several shapes are selected: shared name, geometry, colour and actions. */
function multiDrawPanel(app: App, items: Item[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  out.push(panelHead('Drawing', `${items.length} shapes selected`));

  // shared base name → every selected shape becomes "<name> 1" … "<name> N" in drawing order
  const nameWrap = h('div', 'field');
  const nameInp = h('input', 'num text');
  nameInp.type = 'text';
  nameInp.value = app.selectionNameBase() ?? '';
  nameInp.placeholder = 'Name all…';
  nameInp.maxLength = 40;
  nameInp.dataset.mname = '';
  nameInp.setAttribute('aria-label', 'Name all selected shapes');
  nameInp.addEventListener('input', () => app.setSelectionName(nameInp.value));
  nameInp.addEventListener('change', () => app.commitEdit());
  app.onLive(() => {
    if (document.activeElement === nameInp) return;
    const base = app.selectionNameBase() ?? '';
    if (nameInp.value !== base) nameInp.value = base;
  });
  nameWrap.append(h('span', 'flabel', 'Name'), nameInp);
  out.push(nameWrap);
  out.push(
    note(
      `Every selected shape gets this name with <b>1</b> … <b>${items.length}</b> appended, in drawing order — e.g. “Star 1”, “Star 2”.`,
      'note fine',
    ),
  );
  out.push(
    note(
      `Selected: <b>${items
        .slice(0, 5)
        .map((i) => escapeHtml(i.name))
        .join(', ')}</b>${items.length > 5 ? ` … +${items.length - 5}` : ''}. ` +
        'Ctrl/⌘/Shift-click or long-press on touch adds or removes shapes. Ctrl-drag (⌘-drag) on the sheet draws a selection box that adds every shape it touches. Drag any member to move the group; use the box corners to resize and the knob to rotate.',
      'note fine',
    ),
  );

  const geo = h('div', 'geo');
  geo.append(
    groupGeoField(app, 'x', 'X', 'mm'),
    groupGeoField(app, 'y', 'Y', 'mm'),
    groupGeoField(app, 'w', 'W', 'mm'),
    groupGeoField(app, 'h', 'H', 'mm'),
  );
  out.push(secLabel('Geometry'));
  out.push(geo);
  out.push(
    note(
      'X / Y is the bottom-left of the selection and moves every selected shape. W / H scale the whole selection evenly around that corner.',
      'note fine',
    ),
  );

  out.push(secLabel('Colour'));
  out.push(colorRow(app, items));
  out.push(note('Pattern, text and per-shape details are edited one shape at a time.', 'note fine'));

  out.push(
    btnRow(
      button('To back', {
        cls: 'ghost',
        icon: 'toBack',
        title: 'Send selection to back (bottom of the drawing)',
        onClick: () => app.sendToBack(),
      }),
      button('To front', {
        cls: 'ghost',
        icon: 'toFront',
        title: 'Bring selection to front (top of the drawing)',
        onClick: () => app.bringToFront(),
      }),
    ),
    btnRow(
      button('Duplicate', { cls: 'ghost', icon: 'copy', onClick: () => app.duplicateSelected() }),
      button('Delete', { cls: 'ghost danger-text', icon: 'trash', onClick: () => app.deleteSelected() }),
    ),
  );
  return out;
}

// ================================================================ LAYOUT

function entryFieldVal(entry: Entry, field: 'power' | 'speed' | 'passes'): number {
  return field === 'power' ? entry.power : field === 'speed' ? entry.speed : entry.passes;
}

/** Item names are user text and go into one hint via innerHTML — keep them plain. */
function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

function miniField(
  label: string,
  unit: string,
  opts: {
    value?: number;
    placeholder?: string;
    decimals?: number;
    onInput?: (v: number) => void;
    onChange?: (inp: HTMLInputElement) => void;
  } = {},
): { el: HTMLElement; input: HTMLInputElement } {
  const wrap = h('label', 'mini');
  wrap.append(h('span', undefined, label));
  const box = h('div', 'minibox');
  const inp = h('input');
  inp.type = 'text';
  inp.inputMode = 'decimal';
  inp.autocomplete = 'off';
  inp.spellcheck = false;
  if (opts.placeholder !== undefined) inp.placeholder = opts.placeholder;
  if (opts.value !== undefined) inp.value = String(opts.value);
  inp.setAttribute('aria-label', `${label} — number or sum`);
  inp.title = 'Try 30+15, 100/2';
  box.append(inp);
  if (unit) box.append(h('em', undefined, unit));
  wrap.append(box);
  if (opts.onInput) {
    inp.addEventListener('input', () => {
      const v = evalNumeric(inp.value);
      if (v !== null) opts.onInput!(v);
    });
  }
  if (opts.onChange) {
    inp.addEventListener('change', () => opts.onChange!(inp));
  }
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      inp.blur();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const base = evalNumeric(inp.value);
      const v = (base ?? 0) + (e.key === 'ArrowUp' ? 1 : -1);
      inp.value = String(v);
      if (opts.onInput && opts.onChange) {
        opts.onInput(v);
        opts.onChange(inp);
      } else {
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  });
  return { el: wrap, input: inp };
}

/** Pointer-based drag reorder for one layout row (works with mouse and touch). */
function attachReorder(row: HTMLElement, grip: HTMLButtonElement, list: HTMLElement, app: App): void {
  // Listeners live on window: moving the row in the DOM would otherwise make
  // Chromium drop the pointer capture on the grip.
  grip.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    row.classList.add('dragging');
    const panel = document.getElementById('panel');
    const onMove = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      if (panel) {
        const r = panel.getBoundingClientRect();
        const edge = 48;
        if (ev.clientY < r.top + edge) panel.scrollTop -= 12;
        else if (ev.clientY > r.bottom - edge) panel.scrollTop += 12;
      }
      const rows = Array.from(list.querySelectorAll<HTMLElement>('.entry'));
      let target: HTMLElement | null = null;
      for (const r of rows) {
        if (r === row) continue;
        const b = r.getBoundingClientRect();
        if (ev.clientY < b.top + b.height / 2) {
          target = r;
          break;
        }
      }
      if (target) {
        if (row.nextElementSibling !== target) list.insertBefore(row, target);
      } else {
        const last = rows[rows.length - 1];
        if (last && last !== row) list.append(row);
      }
    };
    const onUp = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      row.classList.remove('dragging');
      const ids = Array.from(list.querySelectorAll<HTMLElement>('.entry'))
        .map((el) => el.dataset.id ?? '')
        .filter(Boolean);
      app.setLayoutOrder(ids);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
}

function layoutPanel(app: App): HTMLElement[] {
  const out: HTMLElement[] = [];
  const doc: Doc = app.doc;

  out.push(panelHead('Laser layout', 'One row per laser pass, top to bottom. Drag the grip to reorder.'));

  out.push(
    button('Add from drawing', {
      cls: 'primary full',
      icon: 'plus',
      onClick: () => app.openAddDialog(),
    }),
  );

  const sel = app.selectedItem();
  if (sel) {
    out.push(
      button('Add selected', {
        cls: 'soft full',
        icon: 'plus',
        onClick: () => app.addSelectedToLayout(),
      }),
    );
    out.push(note(`Selected on the sheet: <b>${escapeHtml(sel.name)}</b>${sel.pattern ? ' · with a string pattern' : ''}`, 'note fine'));
  }

  if (!doc.layout.length) {
    out.push(
      card(
        note(
          'Nothing queued yet. Add a shape or a pattern, then give each row its own power and speed. ' +
            'The same shape can appear several times — for example a pattern first and its outline last.',
          'note center',
        ),
      ),
    );
    return out;
  }

  // a Pause row only makes sense between pieces: offer the button once there are two or more
  const entryCount = doc.layout.filter((e) => e.op !== 'pause').length;
  if (entryCount > 1) {
    out.push(
      button('Add pause', {
        cls: 'ghost full small add-pause',
        icon: 'pause',
        onClick: () => app.addPauseToLayout(),
      }),
      note('A pause row stops plotting there — laser off — until you press Continue. Drag it anywhere between pieces.', 'note fine'),
    );
  }

  const selCount = app.layoutSelection.size;
  if (selCount > 0) {
    const batch = h('div', 'batch');
    const head = h('div', 'batch-head');
    head.append(h('b', undefined, `${selCount} selected`));
    head.append(
      button('', {
        cls: 'ghost small',
        icon: 'x',
        title: 'Deselect all',
        onClick: () => {
          app.clearEntrySelection();
          app.updatePanel();
        },
      }),
    );
    const fields = h('div', 'batch-fields');
    const pIn = miniField('Power', '%', { placeholder: '—' });
    const sIn = miniField('Speed', 'mm/min', { placeholder: '—' });
    const paIn = miniField('Passes', '×', { placeholder: '—' });
    fields.append(pIn.el, sIn.el, paIn.el);
    const apply = button(`Apply to ${selCount}`, { cls: 'primary small', disabled: true });
    const del = button(`Delete ${selCount}`, {
      cls: 'ghost danger-text small',
      icon: 'trash',
      onClick: () => app.removeSelectedEntries(),
    });
    const anyFilled = (): boolean =>
      [pIn.input, sIn.input, paIn.input].some((i) => i.value.trim() !== '');
    for (const i of [pIn.input, sIn.input, paIn.input]) {
      i.addEventListener('input', () => {
        apply.disabled = !anyFilled();
      });
      i.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (!apply.disabled) apply.click();
        }
      });
    }
    apply.addEventListener('click', () => {
      const read = (i: HTMLInputElement): number | null => {
        const t = i.value.trim();
        return t === '' ? null : evalNumeric(t);
      };
      const power = read(pIn.input);
      const speed = read(sIn.input);
      const passes = read(paIn.input);
      if (power === null && speed === null && passes === null) return;
      app.applyBatch(power, speed, passes);
      app.updatePanel();
    });
    const actions = h('div', 'batch-actions');
    actions.append(apply, del);
    batch.append(head, fields, actions, note('Only filled fields are applied. Passes skip patterns.', 'note fine'));
    out.push(batch);
  }

  const head = h('div', 'list-head');
  head.append(h('span', undefined, `Order · ${doc.layout.length}`));
  const links = h('span', 'links');
  const all = h('button', 'link', 'Select all');
  all.type = 'button';
  all.addEventListener('click', () => {
    app.selectAllEntries();
    app.updatePanel();
  });
  const none = h('button', 'link', 'None');
  none.type = 'button';
  none.addEventListener('click', () => {
    app.clearEntrySelection();
    app.updatePanel();
  });
  links.append(all, document.createTextNode(' · '), none);
  head.append(links);
  out.push(head);

  const list = h('div', 'entries');
  for (const entry of doc.layout) {
    if (entry.op === 'pause') {
      // compact draggable break row
      const row = h('div', 'entry pause-entry');
      row.dataset.id = entry.id;
      const top = h('div', 'entry-top');
      const grip = h('button', 'grip');
      grip.type = 'button';
      grip.title = 'Drag to reorder';
      grip.setAttribute('aria-label', 'Drag to reorder');
      grip.innerHTML = iconSvg('grip', 18);
      const ic = h('span', 'pause-ic');
      ic.innerHTML = iconSvg('pause', 16);
      const nm = h('span', 'pause-name');
      nm.append(h('b', undefined, 'Pause'), h('em', undefined, 'waits for Continue'));
      const rm = button('', {
        cls: 'iconbtn ghost small',
        icon: 'x',
        title: 'Remove pause',
        onClick: () => app.removeEntry(entry.id),
      });
      top.append(grip, ic, nm, rm);
      row.append(top);
      list.append(row);
      attachReorder(row, grip, list, app);
      continue;
    }
    const item = app.doc.items.find((i) => i.id === entry.itemId);
    if (!item) continue;
    const row = h('div', `entry${app.layoutSelection.has(entry.id) ? ' checked' : ''}`);
    row.dataset.id = entry.id;

    const top = h('div', 'entry-top');
    const grip = h('button', 'grip');
    grip.type = 'button';
    grip.title = 'Drag to reorder';
    grip.setAttribute('aria-label', 'Drag to reorder');
    grip.innerHTML = iconSvg('grip', 18);

    const check = h('label', 'check');
    const cb = h('input');
    cb.type = 'checkbox';
    cb.checked = app.layoutSelection.has(entry.id);
    cb.setAttribute('aria-label', `Select ${item.name} ${OP_LABEL[entry.op]}`);
    check.title = 'Click to tick · Shift-click ticks every job row from the last ticked one';
    // Shift-click ticks the whole range from the last clicked row. `change` carries no
    // modifier keys, so remember Shift from the pointerdown and act on the click.
    let shiftHeld = false;
    check.addEventListener('pointerdown', (e) => {
      shiftHeld = e.shiftKey;
    });
    check.addEventListener('mousedown', (e) => {
      if (e.shiftKey) shiftHeld = true;
    });
    cb.addEventListener('click', (e) => {
      const range = e.shiftKey || shiftHeld;
      shiftHeld = false;
      // Shift-click only ever adds ticks, so stop the checkbox from toggling itself off
      if (range) e.preventDefault();
      app.toggleEntrySelected(entry.id, range);
      app.updatePanel();
    });
    check.append(cb, h('span'));

    const dot = h('span', 'dot');
    dot.style.background = item.color;
    const nm = h('button', 'ename');
    nm.type = 'button';
    nm.title = 'Highlight on the sheet';
    nm.append(h('b', undefined, item.name), h('em', undefined, OP_LABEL[entry.op]));
    nm.addEventListener('click', () => app.pickLayoutItem(item.id));

    const etime = h('span', 'etime');
    etime.dataset.etime = entry.id;
    etime.textContent = '0:00';

    const rm = button('', {
      cls: 'iconbtn ghost small',
      icon: 'x',
      title: 'Remove from layout',
      onClick: () => app.removeEntry(entry.id),
    });

    top.append(grip, check, dot, nm, etime, rm);

    const fields = h('div', 'entry-fields');
    const mk = (field: 'power' | 'speed' | 'passes', label: string, unit: string): HTMLElement => {
      const f = miniField(label, unit, {
        value: Math.round(entryFieldVal(entry, field)),
        onInput: (v) => {
          app.editEntry(entry.id, field, v);
        },
        onChange: (inp) => {
          const v = evalNumeric(inp.value);
          if (v !== null) {
            const actual = app.editEntry(entry.id, field, v);
            inp.value = String(actual);
          } else {
            inp.value = String(Math.round(entryFieldVal(entry, field)));
          }
          app.commitEdit();
        },
      });
      return f.el;
    };
    fields.append(mk('power', 'Power', '%'), mk('speed', 'Speed', 'mm/min'));
    if (entry.op !== 'pattern') fields.append(mk('passes', 'Passes', '×'));

    row.append(top, fields);
    list.append(row);
    attachReorder(row, grip, list, app);
  }
  out.push(list);

  const foot = h('div', 'list-foot');
  foot.append(
    kv('Total time', '0:00', 'lay-total'),
    kv('In layout', '0', 'lay-count'),
  );
  const warn = h('div', 'warnline');
  warn.id = 'lay-warn';
  warn.hidden = true;
  warn.textContent = 'Something in the layout reaches outside the work area.';
  foot.append(warn);
  out.push(foot);

  app.onLive(() => {
    const info = app.jobInfo();
    const total = document.getElementById('lay-total');
    if (total) total.textContent = fmtTime(info.seconds);
    const cnt = document.getElementById('lay-count');
    if (cnt) cnt.textContent = `${info.entries} entr${info.entries === 1 ? 'y' : 'ies'}`;
    const wEl = document.getElementById('lay-warn');
    if (wEl) wEl.hidden = !info.outside;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('[data-etime]'))) {
      const id = el.dataset.etime ?? '';
      el.textContent = fmtTime(info.entrySeconds.get(id) ?? 0);
    }
  });

  return out;
}

/** Body of the "Add from drawing" dialog. */
export function addDialogBody(app: App): HTMLElement {
  const body = h('div', 'addlist');
  const doc = app.doc;
  if (!doc.items.length) {
    body.append(note('Nothing drawn yet — create a shape in the Drawing section first.', 'note'));
    return body;
  }
  // sorted by name (natural order) — Add All adds the rows in this same order
  for (const item of itemsByName(doc.items)) {
    const row = h('div', 'addrow');
    const dot = h('span', 'dot');
    dot.style.background = item.color;
    const nm = h('div', 'addname');
    nm.append(h('b', undefined, item.name), h('em', undefined, kindLabel(item.kind)));
    row.append(dot, nm);
    const chips = h('div', 'chips');
    const chip = (label: string, fn: () => void, primary = false): HTMLButtonElement => {
      const b = button(label, { cls: `chip-btn${primary ? ' primary' : ''}`, onClick: fn });
      return b;
    };
    if (item.kind === 'line') {
      chips.append(chip('Line', () => app.addEntries(item.id, ['line'])));
    } else if (item.kind === 'text') {
      const canFillText = opAllowed(item, 'fill');
      if (canFillText) chips.append(chip('Fill', () => app.addEntries(item.id, ['fill']), true));
      chips.append(chip('Outline', () => app.addEntries(item.id, ['outline']), !canFillText));
      if (canFillText) chips.append(chip('Both', () => app.addEntries(item.id, ['fill', 'outline'])));
    } else {
      if (item.pattern) {
        chips.append(chip('Pattern', () => app.addEntries(item.id, ['pattern']), true));
        chips.append(chip('Outline', () => app.addEntries(item.id, ['outline'])));
        chips.append(chip('Both', () => app.addEntries(item.id, ['pattern', 'outline'])));
      } else {
        chips.append(chip('Outline', () => app.addEntries(item.id, ['outline']), true));
      }
    }
    row.append(chips);
    body.append(row);
  }
  body.append(
    note(
      'Pattern adds the strings, Outline the border (or the letter contours), Fill the solid hatch inside letters; Both adds the fill/pattern first and its outline right after — one undo removes them together.',
      'note fine',
    ),
  );
  const foot = h('div', 'dialog-actions');
  const addAll = button('Add All', {
    cls: 'ghost add-all',
    icon: 'plus',
    title: 'Choose Fills (patterns), Outlines or Both — in the dialog’s name order',
    onClick: () => app.openAddAllDialog(),
  });
  addAll.dataset.close = '';
  const done = button('Done', { cls: 'primary' });
  done.dataset.close = '';
  foot.append(addAll, done);
  body.append(foot);
  return body;
}

// ================================================================ LASER

function ledClass(state: string): string {
  if (state === 'offline') return '';
  if (state === 'alarm' || state === 'door') return 'alarm';
  if (state === 'run' || state === 'jog' || state === 'hold') return 'busy';
  return 'ok';
}

function laserPanel(app: App): HTMLElement[] {
  const out: HTMLElement[] = [];
  const g = app.grbl;
  const connected = !!g?.isConnected;
  const info = app.jobInfo();
  const state = connected ? g!.status.state : 'offline';

  out.push(panelHead('Laser control', 'GRBL over USB · 115200 baud'));

  // ---- machine
  const cardEl = h('div', 'card machine-card');
  const stRow = h('div', 'mstate');
  const led = h('span', `led ${ledClass(state)}`);
  led.dataset.mLed = '';
  const stTxt = h('b', undefined, connected ? state.toUpperCase() : 'Offline');
  stTxt.dataset.mState = '';
  const ver = h('span', 'mver', connected && g!.status.version ? `GRBL ${g!.status.version}` : '');
  ver.dataset.mVer = '';
  stRow.append(led, stTxt, ver);

  const posRow = h('div', 'mpos');
  const px = h('b', undefined, '—');
  px.dataset.mX = '';
  const py = h('b', undefined, '—');
  py.dataset.mY = '';
  posRow.append(h('span', undefined, 'X'), px, h('span', undefined, 'Y'), py, h('em', undefined, 'mm'));

  cardEl.append(stRow, posRow);
  if (connected) {
    cardEl.append(btnRow(button('Disconnect', { cls: 'ghost', onClick: () => void app.disconnect() })));
    if (state === 'alarm' || state === 'door') {
      cardEl.append(
        btnRow(button('Unlock alarm', { cls: 'danger', onClick: () => void app.unlock() })),
      );
    }
  } else {
    cardEl.append(
      btnRow(
        button('Connect USB', { cls: 'primary', icon: 'plug', onClick: () => void app.connect() }),
        button('Simulator', { cls: 'ghost', onClick: () => void app.connectSimulator() }),
      ),
    );
  }
  out.push(cardEl);
  if (connected) {
    out.push(
      btnRow(
        button('Read EEPROM', {
          cls: 'ghost',
          icon: 'download',
          title: 'Read $$ settings from the controller',
          onClick: () => void app.readEeprom(),
          disabled: app.isBusy(),
        }),
      ),
    );
    const settings = g!.status.settings;
    if (settings.size) {
      const details = h('details', 'eeprom');
      details.append(h('summary', undefined, `EEPROM settings · ${settings.size} values`));
      const pre = h('pre', 'eeprom-list');
      pre.textContent = [...settings.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([k, v]) => `$${k}=${v}`)
        .join('\n');
      details.append(pre);
      out.push(details);
    } else {
      out.push(note('No settings loaded yet — press <b>Read EEPROM</b> to fetch $$ from the controller.', 'note fine'));
    }
  }
  if (!connected && !webSerialAvailable()) {
    out.push(
      note(
        'This browser can’t talk to USB serial — open Loom in <b>Chrome or Edge</b> to connect the laser. The Simulator still works here.',
        'warnline',
      ),
    );
  }

  // ---- origin & jog
  out.push(secLabel('Position & origin'));
  out.push(
    note(
      'The teal crosshair is the <b>sheet cursor</b>. <b>Zero here</b> makes the real head’s current position sheet 0, 0 — a software zero only, the controller is not changed. <b>Set cursor position</b> lets you tap where the real laser is right now.',
    ),
  );
  const curLine = h('div', 'note fine cursor-pos');
  curLine.dataset.cursorPos = '';
  const cur0 = app.sheetCursor();
  curLine.textContent = cur0 ? `Sheet cursor: ${fmtNum(cur0.x, 1)}, ${fmtNum(cur0.y, 1)} mm` : 'Sheet cursor: —';
  const jog = h('div', 'jogpad');
  const mk = (cls: string, label: string, axis: 'X' | 'Y', dir: number): HTMLButtonElement => {
    const b = button(label, { onClick: () => app.jog(axis, dir) });
    b.className = cls;
    return b;
  };
  jog.append(mk('up', 'Y+', 'Y', 1), mk('left', 'X−', 'X', -1), mk('down', 'Y−', 'Y', -1), mk('right', 'X+', 'X', 1));
  out.push(jog);
  const steps: Array<'0.1' | '1' | '10'> = ['0.1', '1', '10'];
  out.push(
    segmented(
      steps.map((v) => ({ value: v, label: `${v} mm` })),
      String(app.jogStep) as '0.1' | '1' | '10',
      (v) => app.setJogStep(Number(v)),
    ),
  );
  out.push(curLine);
  const originActions = h('div', 'origin-actions');
  originActions.append(
    button(app.cursorMode ? 'Tap sheet to position cursor' : 'Set cursor position', {
      cls: app.cursorMode ? 'primary full' : 'soft full',
      icon: 'select',
      onClick: () => app.toggleCursorMode(),
      disabled: !connected,
    }),
    btnRow(
      button('Zero here', { cls: 'soft', icon: 'target', onClick: () => void app.zeroHere(), disabled: !connected }),
      button('Go to origin', { cls: 'ghost', icon: 'home', onClick: () => app.goToOrigin(), disabled: !connected }),
    ),
  );
  out.push(originActions);
  if (app.cursorMode) {
    out.push(note('Tap the sheet where the real laser head is right now — only the software cursor moves, the machine stays put.', 'note fine'));
  }
  out.push(
    switchRow('Go to point', app.goMode, () => app.toggleGoMode()),
  );
  if (app.goMode) {
    out.push(note('Tap anywhere on the sheet and the head travels there.', 'note fine'));
  }

  // ---- test runs
  out.push(secLabel('Test runs'));
  out.push(
    btnRow(
      button('Frame box', { cls: 'soft', icon: 'frame', onClick: () => app.frameJob(), disabled: !connected || info.empty || app.isBusy() }),
      button('Trace 2 %', { cls: 'soft', icon: 'rotate', onClick: () => app.traceJob(), disabled: !connected || info.empty || app.isBusy() }),
    ),
  );
  out.push(
    note(
      'Frame moves around the job with the laser off. Trace follows the outlines at 2 % power.',
      'note fine',
    ),
  );

  // ---- estimate
  out.push(secLabel('Estimate'));
  const stats = h('div', 'stats3');
  const st = (label: string, id: string): HTMLElement => {
    const d = h('div');
    d.append(h('span', undefined, label), h('b', undefined, '—'));
    d.querySelector('b')!.id = id;
    return d;
  };
  stats.append(st('Entries', 'est-count'), st('Time', 'est-time'), st('Size (mm)', 'est-size'));
  out.push(stats);

  // ---- plot
  out.push(
    button('Plot', {
      cls: 'primary big full',
      icon: 'play',
      onClick: () => app.plot(),
      disabled: !connected || info.empty || app.isBusy(),
    }),
  );
  if (!connected) out.push(note('Connect the laser (or start the simulator) to plot.', 'note fine center'));
  else if (info.empty) out.push(note('Add something to the layout first.', 'note fine center'));
  out.push(
    note(
      'Class 4 laser — wear goggles, close the lid, and never leave a running job alone.',
      'note fine safety',
    ),
  );

  // ---- work area
  out.push(secLabel('Work area'));
  const geo = h('div', 'geo');
  const wf = numField({
    label: 'Width',
    value: app.doc.sheet.w,
    unit: 'mm',
    decimals: 1,
    step: 1,
    onInput: (v) => app.setSheetField('w', v),
    onCommit: () => app.commitEdit(),
  });
  const hf = numField({
    label: 'Height',
    value: app.doc.sheet.h,
    unit: 'mm',
    decimals: 1,
    step: 1,
    onInput: (v) => app.setSheetField('h', v),
    onCommit: () => app.commitEdit(),
  });
  geo.append(wf.el, hf.el);
  out.push(geo);
  out.push(note('Match your machine’s work area. The sheet on the canvas is this size.', 'note fine'));

  app.onLive(() => {
    const i = app.jobInfo();
    const set = (id: string, text: string): void => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    set('est-count', String(i.entries));
    set('est-time', fmtTime(i.seconds));
    set('est-size', i.entries ? `${fmtNum(i.w, 0)} × ${fmtNum(i.h, 0)}` : '—');
    if (document.activeElement !== wf.input) wf.set(app.doc.sheet.w);
    if (document.activeElement !== hf.input) hf.set(app.doc.sheet.h);
  });

  return out;
}
