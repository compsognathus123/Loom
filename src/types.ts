export interface Vec2 {
  x: number;
  y: number;
}

export type Kind = 'polygon' | 'circle' | 'line' | 'text';

export type WeaveStyle = 'classic' | 'rose';

export interface Pattern {
  /** number of strings / perimeter points */
  n: number;
  /** multiplication factor (integer or fractional) — meaning depends on `style` */
  t: number;
  float: boolean;
  /** 0..1 shift along the perimeter */
  phase: number;
  /** outward bleed in mm */
  margin: number;
  /** weave formula; older files without it (or with legacy styles) are read as 'classic' */
  style?: WeaveStyle;
}

export type TextStyle = 'outline' | 'fill';
export type TextAlign = 'left' | 'center' | 'right';

export interface Item {
  id: string;
  kind: Kind;
  name: string;
  color: string;
  /** polygon: vertices · line: [a, b] · circle: [centre] · text: [anchor (left baseline of line 1)] */
  points: Vec2[];
  /** circle only */
  radius?: number;
  /** degrees, last rotation applied (polygon / line); circles stay 0 */
  rotation: number;
  pattern: Pattern | null;
  /** polygons made by the Triangle tool: offers base-angle & side controls */
  equi?: boolean;
  /** text only: content (may contain newlines) */
  text?: string;
  /** text only: font art id (see fonts.ts) */
  font?: string;
  /** text only: em size in mm */
  fontSize?: number;
  /** text only: extra spacing between glyphs in mm */
  tracking?: number;
  /** text only: line spacing as a multiple of the font size */
  leading?: number;
  /** text only: outline (trace contours / strokes) or solid hatch fill */
  textStyle?: TextStyle;
  /** text only: distance between hatch lines in mm (fill style) */
  hatch?: number;
  /** text only: line alignment relative to the anchor (default left) */
  textAlign?: TextAlign;
  /** text only: hatch line direction in degrees in the text frame: 0 horizontal, 90 vertical, 45 diagonal */
  hatchAngle?: number;
}

export type Op = 'pattern' | 'outline' | 'line' | 'fill';

export interface Entry {
  id: string;
  itemId: string;
  op: Op;
  /** percent 0..100 */
  power: number;
  /** mm/min */
  speed: number;
  passes: number;
}

/** A break in the layout list: plotting stops here (laser off) until Continue is pressed. */
export interface PauseItem {
  id: string;
  op: 'pause';
}

export type LayoutItem = Entry | PauseItem;

export interface Doc {
  sheet: { w: number; h: number };
  items: Item[];
  layout: LayoutItem[];
  counters: Record<Kind, number>;
}

/** One sheet in a project: its own drawing + laser layout, plus a name. The work area is shared. */
export interface Sheet {
  id: string;
  name: string;
  doc: Doc;
}

/** The whole project: one or more sheets (same work area, same laser connection). */
export interface Project {
  sheets: Sheet[];
  /** next default sheet number for "Sheet N" */
  seq: number;
}

export type Section = 'draw' | 'layout' | 'laser';

export type Tool = 'select' | 'polygon' | 'circle' | 'line' | 'square' | 'rect' | 'triangle' | 'text';
