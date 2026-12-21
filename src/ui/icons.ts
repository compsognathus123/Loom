const P = (d: string): string => `<path d="${d}"/>`;

/** Stroke icons on a 24×24 grid (currentColor). */
export const ICONS = {
  select: P('M6 3.5l12.5 7.6-5.7 1.2 3.2 6.6-2.7 1.2-3.1-6.6L6 16.2z'),
  polygon: P('M12 3.4l8.2 6-3.1 9.6H6.9L3.8 9.4z'),
  circle:
    '<circle cx="12" cy="12" r="8.3"/><circle cx="12" cy="12" r="1.15" fill="currentColor" stroke="none"/>',
  line:
    '<circle cx="5.6" cy="17.6" r="2.1"/><circle cx="18.4" cy="6.4" r="2.1"/>' +
    P('M7.4 16.2l9.2-8.4'),
  magnet: P('M7 4v7.2a5 5 0 0010 0V4h-3.4v7.2a1.6 1.6 0 01-3.2 0V4z') + P('M7 7.6h3.4M13.6 7.6H17'),
  undo: P('M8.5 6.5L4 11l4.5 4.5') + P('M4 11h10.5a5 5 0 015 5v1.5'),
  redo: P('M15.5 6.5L20 11l-4.5 4.5') + P('M20 11H9.5a5 5 0 00-5 5v1.5'),
  plus: P('M12 5v14M5 12h14'),
  x: P('M6 6l12 12M18 6L6 18'),
  check: P('M5 12.5l4.5 4.5L19 7.5'),
  copy:
    '<rect x="8.5" y="8.5" width="11" height="11" rx="2.4"/>' +
    P('M15.5 8.5V6.8a2.3 2.3 0 00-2.3-2.3H6.8a2.3 2.3 0 00-2.3 2.3v6.4a2.3 2.3 0 002.3 2.3h1.7'),
  trash: P(
    'M4.5 7h15M9.5 7V5.3A1.3 1.3 0 0110.8 4h2.4a1.3 1.3 0 011.3 1.3V7M6.6 7l.7 11.7A1.6 1.6 0 008.9 20h6.2a1.6 1.6 0 001.6-1.4L17.4 7M10 11v5M14 11v5',
  ),
  grip:
    '<g fill="currentColor" stroke="none"><circle cx="9" cy="7" r="1.3"/><circle cx="15" cy="7" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="17" r="1.3"/><circle cx="15" cy="17" r="1.3"/></g>',
  play: '<path d="M8 5.2l11 6.8-11 6.8z" fill="currentColor" stroke="none"/>',
  pause:
    '<g fill="currentColor" stroke="none"><rect x="7" y="5.5" width="3.4" height="13" rx="1"/><rect x="13.6" y="5.5" width="3.4" height="13" rx="1"/></g>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.2" fill="currentColor" stroke="none"/>',
  plug: P('M9 3v5M15 3v5') + P('M7 8h10v3.4a5 5 0 01-10 0z') + P('M12 16.4V21'),
  target:
    '<circle cx="12" cy="12" r="6.6"/>' + P('M12 2.6v3.8M12 17.6v3.8M2.6 12h3.8M17.6 12h3.8'),
  frame: P('M4.5 8.5V5.5a1 1 0 011-1h3M15.5 4.5h3a1 1 0 011 1v3M19.5 15.5v3a1 1 0 01-1 1h-3M8.5 19.5h-3a1 1 0 01-1-1v-3'),
  home: P('M4 11.2L12 4.4l8 6.8') + P('M6.2 9.6V19h11.4V9.6') + P('M10 19v-4.6h4V19'),
  rotate: P('M19.2 12a7.2 7.2 0 11-2.3-5.3') + P('M19.4 4.2v3.9h-3.9'),
  grid: P('M4 9.5h16M4 14.5h16M9.5 4v16M14.5 4v16'),
  star: '<path d="M12 2.6L18.6 19.4 4 11.3h16L5.4 19.4z"/>',
  arrowRight: P('M5 12h14M13 6l6 6-6 6'),
  info: '<circle cx="12" cy="12" r="8.4"/>' + P('M12 11v5M12 7.8v.4'),
  menu: P('M4.5 7h15M4.5 12h15M4.5 17h15'),
  download: P('M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14'),
  upload: P('M12 15V4M7.5 8.5L12 4l4.5 4.5M5 19.5h14'),
  shapes: '<rect x="3.2" y="11" width="9.6" height="9.6" rx="1.7"/>' + P('M16 3.4L21.2 12.6H10.8z'),
  text: P('M5 5.5h14M12 5.5v13.5M8.2 19h7.6'),
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2.2"/>' + P('M8.5 10.5V7.8a3.5 3.5 0 017 0v2.7'),
  unlock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2.2"/>' + P('M8.5 10.5V7.8a3.5 3.5 0 016.7-1.4'),
  toFront: '<rect x="4" y="4" width="9.5" height="9.5" rx="2" opacity="0.4"/>' + '<rect x="10.5" y="10.5" width="9.5" height="9.5" rx="2" fill="currentColor" stroke="none"/>',
  toBack: '<rect x="10.5" y="10.5" width="9.5" height="9.5" rx="2" opacity="0.4"/>' + '<rect x="4" y="4" width="9.5" height="9.5" rx="2" fill="currentColor" stroke="none"/>',
  square: '<rect x="4.5" y="4.5" width="15" height="15" rx="1.8"/>',
  rect: '<rect x="2.8" y="7" width="18.4" height="10" rx="1.8"/>',
  triangle: P('M12 4.4L21 19.2H3z'),
} as const;

export type IconName = keyof typeof ICONS;

export function iconSvg(name: IconName, size = 20): string {
  return (
    `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`
  );
}
