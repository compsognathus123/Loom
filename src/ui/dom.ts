import { evalNumeric } from '../expr';
import { iconSvg, type IconName } from './icons';

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function fmtNum(v: number, decimals = 1): string {
  if (!Number.isFinite(v)) return '—';
  let s = v.toFixed(decimals);
  if (/^-0(\.0+)?$/.test(s)) s = s.slice(1);
  return s;
}

export function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const s = Math.round(sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  if (hh > 0) return `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  return `${mm}:${String(ss).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- buttons

export interface BtnOpts {
  cls?: string;
  title?: string;
  disabled?: boolean;
  onClick?: () => void;
  icon?: IconName;
  iconSize?: number;
}

export function button(label: string, opts: BtnOpts = {}): HTMLButtonElement {
  const b = h('button', opts.cls ? `btn ${opts.cls}` : 'btn');
  b.type = 'button';
  const ic = opts.icon ? iconSvg(opts.icon, opts.iconSize ?? 17) : '';
  if (label) {
    if (ic) {
      b.innerHTML = `${ic}<span></span>`;
      const span = b.querySelector('span')!;
      span.textContent = label;
    } else {
      b.textContent = label;
    }
  } else {
    b.innerHTML = ic;
    b.classList.add('icon-only');
  }
  if (opts.title) {
    b.title = opts.title;
    if (!label) b.setAttribute('aria-label', opts.title);
  }
  if (opts.disabled) b.disabled = true;
  if (opts.onClick) b.addEventListener('click', opts.onClick);
  return b;
}

export function btnRow(...buttons: HTMLElement[]): HTMLElement {
  const row = h('div', 'btn-row');
  for (const b of buttons) row.append(b);
  return row;
}

// ---------------------------------------------------------------- text blocks

export function secLabel(text: string, extra?: Node): HTMLElement {
  const l = h('div', 'label');
  l.append(h('span', undefined, text));
  if (extra) l.append(extra);
  return l;
}

export function note(html: string, cls = 'note'): HTMLElement {
  const p = h('p', cls);
  p.innerHTML = html;
  return p;
}

export function card(...children: Array<Node | string | null | undefined>): HTMLElement {
  const c = h('div', 'card');
  for (const ch of children) {
    if (ch === null || ch === undefined) continue;
    c.append(typeof ch === 'string' ? document.createTextNode(ch) : ch);
  }
  return c;
}

export function kv(label: string, value: string, id?: string): HTMLElement {
  const row = h('div', 'kv');
  row.append(h('span', undefined, label));
  const b = h('b', undefined, value);
  if (id) b.id = id;
  row.append(b);
  return row;
}

// ---------------------------------------------------------------- inputs

export interface RangeOpts {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  decimals?: number;
  /** return the value actually applied (for clamping feedback) */
  onInput: (v: number) => number | void;
  onCommit?: () => void;
}

export interface RangeCtl {
  el: HTMLElement;
  set(v: number): void;
  setMax(max: number, step?: number): void;
}

export function rangeField(o: RangeOpts): RangeCtl {
  const decimals = o.decimals ?? (o.step >= 1 ? 0 : o.step >= 0.1 ? 1 : 2);
  const wrap = h('div', 'field');
  const head = h('div', 'field-head');
  const numwrap = h('div', 'numwrap');
  const num = h('input', 'num');
  num.type = 'text';
  num.inputMode = 'decimal';
  num.autocomplete = 'off';
  num.spellcheck = false;
  num.value = fmtNum(o.value, decimals);
  num.setAttribute('aria-label', `${o.label} — number or sum`);
  num.title = 'Try 12+3, 100/2, (50-10)*2';
  numwrap.append(num);
  if (o.unit) numwrap.append(h('span', 'unit', o.unit));
  head.append(h('span', 'flabel', o.label), numwrap);

  const slider = h('input');
  slider.type = 'range';
  slider.min = String(o.min);
  slider.max = String(o.max);
  slider.step = String(o.step);
  slider.value = String(o.value);
  slider.setAttribute('aria-label', o.label);

  const clampToRange = (v: number): number => Math.min(Number(slider.max), Math.max(Number(slider.min), v));
  const set = (v: number): void => {
    slider.value = String(clampToRange(v));
    num.value = fmtNum(v, decimals);
  };

  slider.addEventListener('input', () => {
    const v = Number(slider.value);
    const r = o.onInput(v);
    const applied = typeof r === 'number' ? r : v;
    num.value = fmtNum(applied, decimals);
    if (typeof r === 'number' && r !== v) slider.value = String(r);
  });
  slider.addEventListener('change', () => {
    const v = Number(slider.value);
    const r = o.onInput(v);
    set(typeof r === 'number' ? r : v);
    o.onCommit?.();
  });

  num.addEventListener('input', () => {
    const v = evalNumeric(num.value);
    if (v === null) return;
    const r = o.onInput(v);
    const applied = typeof r === 'number' ? r : v;
    slider.value = String(clampToRange(applied));
  });
  num.addEventListener('change', () => {
    const v = evalNumeric(num.value);
    if (v === null) {
      set(Number(slider.value));
      o.onCommit?.();
      return;
    }
    const r = o.onInput(v);
    set(typeof r === 'number' ? r : clampToRange(v));
    o.onCommit?.();
  });
  num.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      num.blur();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const base = evalNumeric(num.value);
      if (base === null) return;
      const v = base + (e.key === 'ArrowUp' ? 1 : -1);
      const r = o.onInput(v);
      set(typeof r === 'number' ? r : clampToRange(v));
      o.onCommit?.();
    }
  });

  wrap.append(head, slider);
  return {
    el: wrap,
    set,
    setMax(max: number, step?: number) {
      slider.max = String(max);
      if (step !== undefined) slider.step = String(step);
      if (Number(slider.value) > max) slider.value = String(max);
    },
  };
}

export interface NumOpts {
  label: string;
  value: number;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  onInput: (v: number) => number | void;
  onCommit?: () => void;
}

export interface NumCtl {
  el: HTMLElement;
  input: HTMLInputElement;
  set(v: number): void;
}

export function numField(o: NumOpts): NumCtl {
  const decimals = o.decimals ?? 1;
  const wrap = h('div', 'gfield');
  wrap.append(h('label', 'gflabel', o.label));
  const box = h('div', 'ginput');
  const inp = h('input', 'num');
  inp.type = 'text';
  inp.inputMode = 'decimal';
  inp.autocomplete = 'off';
  inp.spellcheck = false;
  inp.value = fmtNum(o.value, decimals);
  inp.setAttribute('aria-label', `${o.label} — number or sum`);
  inp.title = 'Try 123+10, 100/2, (50-10)*2';
  box.append(inp);
  if (o.unit) box.append(h('span', 'unit', o.unit));
  wrap.append(box);

  let cur = o.value;
  inp.addEventListener('input', () => {
    const v = evalNumeric(inp.value);
    if (v === null) return;
    const r = o.onInput(v);
    cur = typeof r === 'number' ? r : v;
  });
  inp.addEventListener('change', () => {
    const v = evalNumeric(inp.value);
    if (v === null) {
      inp.value = fmtNum(cur, decimals);
    } else {
      const r = o.onInput(v);
      cur = typeof r === 'number' ? r : v;
      inp.value = fmtNum(cur, decimals);
    }
    o.onCommit?.();
  });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      inp.blur();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const base = evalNumeric(inp.value);
      if (base === null) return;
      const v = base + (e.key === 'ArrowUp' ? 1 : -1);
      const r = o.onInput(v);
      cur = typeof r === 'number' ? r : v;
      inp.value = fmtNum(cur, decimals);
      o.onCommit?.();
    }
  });
  return {
    el: wrap,
    input: inp,
    set(v: number) {
      cur = v;
      inp.value = fmtNum(v, decimals);
    },
  };
}

/** Bare toggle switch (no caption) so it can sit next to a section label. */
export function toggleInput(
  checked: boolean,
  onChange: (v: boolean) => void,
  ariaLabel?: string,
): HTMLLabelElement {
  const l = h('label', 'switch');
  const input = h('input');
  input.type = 'checkbox';
  input.checked = checked;
  if (ariaLabel) input.setAttribute('aria-label', ariaLabel);
  input.addEventListener('change', () => onChange(input.checked));
  l.append(input);
  return l;
}

export function switchRow(label: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
  const l = toggleInput(checked, onChange);
  l.prepend(h('span', undefined, label));
  return l;
}

export function segmented<T extends string>(
  options: Array<{ value: T; label: string }>,
  value: T,
  onChange: (v: T) => void,
  cls = '',
): HTMLElement {
  const seg = h('div', cls ? `seg ${cls}` : 'seg');
  for (const o of options) {
    const b = h('button', o.value === value ? 'on' : '', o.label);
    b.type = 'button';
    b.addEventListener('click', () => {
      for (const child of Array.from(seg.children)) child.classList.toggle('on', child === b);
      onChange(o.value);
    });
    seg.append(b);
  }
  return seg;
}

// ---------------------------------------------------------------- toast

let toastCount = 0;

export function toast(msg: string, kind: 'info' | 'ok' | 'err' = 'info'): void {
  const root = document.getElementById('toasts');
  if (!root) return;
  if (toastCount >= 3) root.firstElementChild?.remove();
  const el = h('div', `toast ${kind}`, msg);
  root.append(el);
  toastCount++;
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => {
      el.remove();
      toastCount--;
    }, 260);
  }, 3200);
}

// ---------------------------------------------------------------- dialog

const closeDialog = (): void => {
  const backdrop = document.getElementById('modal-backdrop');
  const modal = document.getElementById('modal');
  if (!backdrop || !modal) return;
  backdrop.hidden = true;
  modal.replaceChildren();
  modal.onclick = null;
  backdrop.onpointerdown = null;
  document.removeEventListener('keydown', onDialogKey);
};

function onDialogKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.stopPropagation();
    closeDialog();
  }
}

/**
 * Modal dialog. Anything inside with [data-close] closes the dialog after its
 * own click handler ran. Backdrop click and Escape also close it.
 */
export function openDialog(opts: { title?: string; body: Node; wide?: boolean }): void {
  const backdrop = document.getElementById('modal-backdrop') as HTMLElement;
  const modal = document.getElementById('modal') as HTMLElement;
  modal.replaceChildren();
  modal.className = opts.wide ? 'modal wide' : 'modal';
  if (opts.title) modal.append(h('h2', undefined, opts.title));
  modal.append(opts.body);

  modal.onclick = (e) => {
    const target = e.target as HTMLElement | null;
    // a [data-close] button that opened a follow-up dialog is already detached from the modal,
    // so it must not close the new dialog when this click finishes bubbling
    if (target && modal.contains(target) && target.closest('[data-close]')) closeDialog();
  };
  backdrop.onpointerdown = (e) => {
    if (e.target === backdrop) closeDialog();
  };
  document.addEventListener('keydown', onDialogKey);
  backdrop.hidden = false;
}
