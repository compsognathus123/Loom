import {
  type BBox,
  type Seg,
  type ShapeTool,
  angleOf,
  bboxOf,
  clamp,
  deg,
  dist,
  nearestOnRing,
  normDeg,
  polar,
  polygonGhosts,
  rad,
  ringCentroid,
  rotateAround,
  roundTo,
  segmentInfo,
  shapePreview,
  signedArea,
  sub,
  type GhostPoint,
} from './geometry';
import {
  OP_LABEL,
  baseAngle,
  baseSide,
  canFill,
  cloneProject,
  defaultPattern,
  demoDoc,
  findItem,
  hitItemBody,
  isEqui,
  itemBBox,
  itemCenter,
  itemsByName,
  itemsTouchingRect,
  kindLabel,
  lineAngle,
  lineLength,
  moveItem,
  newDoc,
  newId,
  newProject as blankProject,
  opAllowed,
  paletteColor,
  patternSegments,
  projectFromDoc,
  projectsEqual,
  resizePolygon,
  rotateItem,
  sanitizeDoc,
  sanitizePattern,
  sanitizeProject,
  scaleItem,
} from './doc';
import { drawingSvg, jobSvg } from './svg';
import { defaultTForStyle, normaliseWeaveStyle } from './pattern';
import { playDoneChime, playPauseChime, unlockAudio } from './sound';
import { UndoHistory } from './history';
import { evalNumeric } from './expr';
import {
  TEXT_DEFAULTS,
  TEXT_LIMITS,
  type TextLayout,
  isFontId,
  isStrokeFont,
  textLayout,
  textStyleOf,
} from './fonts';
import { findSnap, movePois, snapMoveMany, type SnapResult } from './snap';
import { Viewport } from './view';
import {
  TRACE_POWER,
  buildFrame,
  buildJob,
  buildTrace,
  estimateJob,
  jobBounds,
  jobChunks,
  jobOps,
  shiftProgram,
  type Job,
} from './gcode';
import { CancelledError, GrblController, type MachineStatus } from './machine/grbl';
import { SimulatorTransport } from './machine/simulator';
import { WebSerialTransport, webSerialAvailable, type Transport } from './machine/transport';
import type { Doc, Entry, Item, Op, Pattern, PauseItem, Project, Section, Sheet, TextAlign, TextStyle, Tool, Vec2, WeaveStyle } from './types';
import { addDialogBody, renderPanel } from './ui/panels';
import { helpDialogBody } from './ui/help';
import {
  button,
  fmtNum,
  fmtTime,
  h,
  kv,
  note,
  openDialog,
  toast,
} from './ui/dom';
  import { iconSvg, type IconName } from './ui/icons';

export type GeoField =
  | 'x'
  | 'y'
  | 'w'
  | 'h'
  | 'rot'
  | 'r'
  | 'len'
  | 'ang'
  | 'triang'
  | 'triside'
  | 'tsize'
  | 'track'
  | 'lead'
  | 'hatch';
export type PatternField = 'n' | 't' | 'rotate' | 'margin';

const STORAGE_KEY = 'loom.doc.v1';
const PROJECT_KEY = 'loom.project.v2';
const SETTINGS_KEY = 'loom.laserSettings.v1';
const PATTERN_KEY = 'loom.pattern.v1';
const PROPOSE_KEY = 'loom.proposeNext.v1';
const ASPECT_KEY = 'loom.aspectLock.v1';
const PAPER = '#fffdf9';
const DESK = '#efe8db';
const ACCENT = '#cf5a1e';

const SNAP_PX = 15;
const HIT_PX = 8;
const DRAG_PX = 4;
const ROTATE_OFFSET_PX = 36;

type Corner = 'sw' | 'se' | 'ne' | 'nw';

type Draft =
  | { kind: 'polygon'; points: Vec2[] }
  | { kind: 'line'; points: Vec2[] }
  | { kind: 'circle'; center: Vec2; radius: number | null }
  | { kind: 'shape'; shape: ShapeTool; start: Vec2 };

type PillTarget =
  | { type: 'draft' }
  | { type: 'vertex'; itemId: string; index: number }
  | { type: 'equi'; itemId: string };

interface EditorState {
  target: PillTarget;
  pointIndex: number;
  /** the vertex the new segment starts from (B) */
  prevPoint: Vec2;
  /** the vertex before B (Z); null for the very first segment, which edits a signed heading from +X */
  zPoint: Vec2 | null;
  /** which side of the previous segment the angle is measured on (+1 left / -1 right) */
  side: 1 | -1;
  basePoints: Vec2[];
  len: number;
  /** first segment: signed heading; otherwise the smaller angle at B, 0..180 */
  ang: number;
  first: boolean;
  anchor: Vec2;
}

interface Handle {
  kind: 'vertex' | 'radius' | 'scale' | 'rotate';
  p: Vec2;
  index: number;
  corner?: Corner;
}

interface GestureBase {
  pid: number;
  downScreen: Vec2;
  downWorld: Vec2;
}

type MoveBase = { id: string; item: Item };

type Gesture =
  | (GestureBase & { type: 'pan'; sx: number; sy: number; tx: number; ty: number })
  | { type: 'pinch'; d0: number; scale0: number; wx: number; wy: number }
  | (GestureBase & { type: 'move'; leadId: string; bases: MoveBase[]; grabIndex: number })
  | (GestureBase & { type: 'vertex'; itemId: string; index: number; base: Item })
  | (GestureBase & { type: 'radius'; itemId: string; base: Item })
  | (GestureBase & {
      type: 'scale';
      itemId: string;
      base: Item;
      anchor: Vec2;
      corner: Vec2;
      cornerKey: Corner;
    })
  | (GestureBase & {
      type: 'rotate';
      itemId: string;
      base: Item;
      pivot: Vec2;
      startAngle: number;
      baseRot: number;
    })
  | (GestureBase & {
      type: 'scaleGroup';
      bases: MoveBase[];
      anchor: Vec2;
      corner: Vec2;
      cornerKey: Corner;
    })
  | (GestureBase & {
      type: 'rotateGroup';
      bases: MoveBase[];
      pivot: Vec2;
      startAngle: number;
    })
  /** Ctrl/⌘-drag on the Draw sheet: a selection box (touched shapes are added on release). */
  | (GestureBase & { type: 'marquee' });

interface GhostSpec {
  text: string;
  world: Vec2;
  dy: number;
}

interface JobState {
  phase: 'idle' | 'running' | 'paused' | 'waiting' | 'done' | 'error';
  title: string;
  done: number;
  total: number;
  started: number;
}

export interface JobInfo {
  entries: number;
  seconds: number;
  w: number;
  h: number;
  empty: boolean;
  outside: boolean;
  entrySeconds: Map<string, number>;
}

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const midOf = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function unionBBox(items: Item[]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const it of items) {
    const b = itemBBox(it);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    w: maxX - minX,
    h: maxY - minY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}
const signedDeg = (a: number): string => `${a >= 0 ? '+' : ''}${fmtNum(a, 1)}°`;
/** Pill text: first segment shows a signed heading from +X; later ones the smaller angle (no sign). */
const segText = (l: number, a: number, first = false): string =>
  `${fmtNum(l, 1)} mm · ${first ? signedDeg(a) : `${fmtNum(a, 1)}°`}`;

function ledClass(state: string): string {
  if (state === 'offline' || !state) return '';
  if (state === 'alarm' || state === 'door') return 'alarm';
  if (state === 'run' || state === 'jog' || state === 'hold') return 'busy';
  return 'ok';
}

export class App {
  readonly view = new Viewport();
  readonly hist: UndoHistory<Project>;
  grbl: GrblController | null = null;

  section: Section = 'draw';
  tool: Tool = 'select';
  snapEnabled = true;
  /** All selected shapes (Draw section). Ctrl/Shift-click or long-press toggles membership. */
  readonly selection = new Set<string>();
  private _selectedId: string | null = null;
  /** Primary (last-clicked) selected shape id; assigning it resets the selection to just that shape. */
  get selectedId(): string | null {
    return this._selectedId;
  }
  set selectedId(v: string | null) {
    this._selectedId = v;
    this.selection.clear();
    if (v) this.selection.add(v);
  }
  /** Remember the W ↔ H aspect-ratio lock. */
  aspectLocked = false;
  /** Shapes on the copy/cut clipboard (one entry = single shape). */
  clipboard: Item[] | null = null;
  readonly layoutSelection = new Set<string>();
  /** Last layout row ticked without Shift — the anchor for Shift-click range selection. */
  private layoutAnchorId: string | null = null;
  /** Active sheet of the project. Kept outside undo history so Ctrl+Z never switches tabs. */
  activeSheetId: string | null = null;
  private sheetBarEl!: HTMLElement;
  goMode = false;
  /** "Set cursor position" armed: the next sheet tap only moves the software cursor. */
  cursorMode = false;
  /**
   * Software zero: sheet position = controller position + originOffset.
   * "Zero here" sets originOffset so the real head's current position is sheet 0, 0
   * without changing the controller's own work zero.
   */
  private originOffset: Vec2 = { x: 0, y: 0 };
  jogStep = 1;

  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private stage!: HTMLElement;
  private panel!: HTMLElement;
  private zoomLabel!: HTMLElement;
  private paletteEl!: HTMLElement;
  private btnUndo!: HTMLButtonElement;
  private btnRedo!: HTMLButtonElement;
  private mpill!: HTMLElement;
  private mled!: HTMLElement;
  private mtext!: HTMLElement;

  private pill!: HTMLButtonElement;
  private ghosts: HTMLElement[] = [];
  private popover!: HTMLElement;
  private popI1!: HTMLInputElement;
  private popL1!: HTMLElement;
  private popProposeRow!: HTMLElement;
  private popPropose!: HTMLInputElement;
  /** "Propose next point" (tick-box in the pill editor): show ghost corners while drawing a polygon. */
  ghostPropose = false;
  private popL2!: HTMLElement;
  private popI2!: HTMLInputElement;
  private draftbar!: HTMLElement;
  private draftText!: HTMLElement;
  private draftUndoBtn!: HTMLButtonElement;
  private draftFinishBtn!: HTMLButtonElement;

  private jobcard!: HTMLElement;
  private jobTitle!: HTMLElement;
  private jobPct!: HTMLElement;
  private jobBar!: HTMLElement;
  private jobMeta!: HTMLElement;
  private jobPauseBtn!: HTMLButtonElement;
  private jobStopBtn!: HTMLButtonElement;

  private panelSection: Section | null = null;
  private liveHooks: Array<() => void> = [];

  private draft: Draft | null = null;
  private vertexSel: { itemId: string; index: number } | null = null;
  private editor: EditorState | null = null;
  private pillTarget: PillTarget | null = null;
  private toolflyOpen = false;

  private pointers = new Map<number, { x: number; y: number }>();
  private gesture: Gesture | null = null;
  private dragMoved = false;
  private longPressTimer = 0;
  /** Last tap on a shape or a polygon vertex (Draw · Select): a second quick tap adds / removes a node. */
  private lastTap:
    | { t: number; screen: Vec2; kind: 'shape' }
    | { t: number; screen: Vec2; kind: 'vertex'; itemId: string; index: number }
    | null = null;
  private hoverScreen: Vec2 | null = null;
  private hoverWorld: Vec2 | null = null;
  private snapShown: SnapResult | null = null;
  private viewDirty = false;

  private lastSettings = { power: 30, speed: 3000, passes: 1 };
  /** Last string pattern the user edited — new shapes start with it (remembered across sessions). */
  private lastPattern: Pattern = defaultPattern();
  private job: JobState = { phase: 'idle', title: '', done: 0, total: 0, started: 0 };
  private pieceWaiter: { resolve: () => void; reject: (e: Error) => void } | null = null;
  private jobRaf = 0;
  private hideTimer = 0;
  private saveTimer = 0;
  private wakeLock: { release(): Promise<void> } | null = null;
  private connecting = false;
  private pathCache = new Map<string, { segs: Seg[]; path: Path2D }>();
  private segPathCache = new WeakMap<Seg[], Path2D>();
  private textPathCache = new WeakMap<TextLayout, { fill: Path2D; stroke: Path2D }>();

  constructor() {
    const stored = this.loadStoredProject();
    this.hist = new UndoHistory<Project>(stored.project, cloneProject, projectsEqual);
    this.activeSheetId =
      stored.active && stored.project.sheets.some((s) => s.id === stored.active)
        ? stored.active
        : stored.project.sheets[0].id;
    this.lastSettings = this.loadLaserSettings();
    this.lastPattern = this.loadLastPattern();
    try {
      this.aspectLocked = localStorage.getItem(ASPECT_KEY) === '1';
      this.ghostPropose = localStorage.getItem(PROPOSE_KEY) === '1';
    } catch {
      /* storage may be blocked */
    }
  }

  /** Last edited string pattern (remembered for new shapes). */
  private loadLastPattern(): Pattern {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(PATTERN_KEY) ?? 'null');
      const p = sanitizePattern(raw);
      if (p) return p;
    } catch {
      /* storage unavailable or corrupt */
    }
    return defaultPattern();
  }

  /** Remember the edited string pattern so new shapes start with it. */
  private rememberPattern(p: Pattern): void {
    this.lastPattern = { ...p };
    try {
      localStorage.setItem(PATTERN_KEY, JSON.stringify(this.lastPattern));
    } catch {
      /* storage may be blocked */
    }
  }

  /** Last Power / Speed / Passes the user typed (remembered across sessions for new rows). */
  private loadLaserSettings(): { power: number; speed: number; passes: number } {
    const def = { power: 30, speed: 3000, passes: 1 };
    try {
      const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as Record<string, unknown> | null;
      if (!raw || typeof raw !== 'object') return def;
      const num = (v: unknown, fallback: number): number =>
        typeof v === 'number' && Number.isFinite(v) ? v : fallback;
      return {
        power: clamp(Math.round(num(raw.power, def.power)), 0, 100),
        speed: clamp(Math.round(num(raw.speed, def.speed)), 10, 30000),
        passes: clamp(Math.round(num(raw.passes, def.passes)), 1, 50),
      };
    } catch {
      return def;
    }
  }

  private saveLaserSettings(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.lastSettings));
    } catch {
      /* storage may be blocked */
    }
  }

  /** The whole project in history (all sheets). */
  get project(): Project {
    return this.hist.present;
  }

  private sheetOf(p: Project): Sheet {
    return p.sheets.find((s) => s.id === this.activeSheetId) ?? p.sheets[0];
  }

  /** The sheet currently shown / edited. */
  activeSheet(): Sheet {
    return this.sheetOf(this.hist.present);
  }

  /** The active sheet's document (history present). Always access through this getter. */
  get doc(): Doc {
    return this.activeSheet().doc;
  }

  // ================================================================ init

  init(): void {
    this.canvas = byId<HTMLCanvasElement>('view');
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.stage = byId('stage');
    this.panel = byId('panel');
    this.sheetBarEl = byId('sheetbar');
    this.zoomLabel = byId('zoom-label');
    this.paletteEl = byId('palette');
    this.btnUndo = byId<HTMLButtonElement>('btn-undo');
    this.btnRedo = byId<HTMLButtonElement>('btn-redo');
    this.mpill = byId('mpill');
    this.mled = byId('mled');
    this.mtext = byId('mtext');

    this.pill = byId<HTMLButtonElement>('pill');
    const ghostPool = byId('ghosts');
    for (let i = 0; i < 5; i++) {
      const g = h('span', 'chip');
      g.hidden = true;
      ghostPool.append(g);
      this.ghosts.push(g);
    }
    this.popover = byId('popover');
    this.popI1 = byId<HTMLInputElement>('pop-i1');
    this.popL1 = byId('pop-l1');
    this.popL2 = byId('pop-l2');
    this.popI2 = byId<HTMLInputElement>('pop-i2');
    this.popProposeRow = byId('pop-propose-row');
    this.popPropose = byId<HTMLInputElement>('pop-propose');
    this.draftbar = byId('draftbar');
    this.draftText = byId('draft-text');
    this.draftUndoBtn = byId<HTMLButtonElement>('draft-undo');
    this.draftFinishBtn = byId<HTMLButtonElement>('draft-finish');

    this.jobcard = byId('jobcard');
    this.jobTitle = byId('job-title');
    this.jobPct = byId('job-pct');
    this.jobBar = byId('job-bar');
    this.jobMeta = byId('job-meta');
    this.jobPauseBtn = byId<HTMLButtonElement>('job-pause');
    this.jobStopBtn = byId<HTMLButtonElement>('job-stop');

    // chrome
    this.btnUndo.innerHTML = iconSvg('undo', 19);
    this.btnRedo.innerHTML = iconSvg('redo', 19);
    this.btnUndo.addEventListener('click', () => this.undo());
    this.btnRedo.addEventListener('click', () => this.redo());
    const btnMenu = document.getElementById('btn-menu');
    if (btnMenu) {
      btnMenu.innerHTML = iconSvg('menu', 19);
      btnMenu.addEventListener('click', () => this.openProjectMenu());
    }
    const importInput = document.getElementById('import-input') as HTMLInputElement | null;
    importInput?.addEventListener('change', () => {
      const f = importInput.files?.[0];
      importInput.value = '';
      if (f) void this.importProjectFile(f);
    });
    document.querySelectorAll<HTMLButtonElement>('#tabs button').forEach((b) => {
      b.addEventListener('click', () => this.setSection(b.dataset.section as Section));
    });
    this.mpill.addEventListener('click', () => this.setSection('laser'));

    type ToolIcon = 'select' | 'polygon' | 'circle' | 'line' | 'square' | 'rect' | 'triangle' | 'text';
    const TOOL_ICON: Record<Tool, ToolIcon> = {
      select: 'select',
      polygon: 'polygon',
      circle: 'circle',
      line: 'line',
      square: 'square',
      rect: 'rect',
      triangle: 'triangle',
      text: 'text',
    };
    this.paletteEl.querySelectorAll<HTMLButtonElement>('button[data-tool]').forEach((b) => {
      const tool = b.dataset.tool as Tool;
      const inFly = b.closest('#toolfly') !== null;
      b.innerHTML =
        iconSvg(TOOL_ICON[tool], 21) +
        (inFly ? `<span>${tool === 'rect' ? 'Rectangle' : tool === 'square' ? 'Square' : 'Triangle'}</span>` : '');
      b.addEventListener('click', () => this.setTool(tool));
    });
    const shapesBtn = document.getElementById('btn-shapes');
    if (shapesBtn) {
      shapesBtn.innerHTML = iconSvg('shapes', 21);
      shapesBtn.addEventListener('click', () => this.toggleToolFly());
    }
    // clicking anywhere outside the palette closes the shapes menu
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (this.toolflyOpen && !this.paletteEl.contains(e.target as Node)) this.closeToolFly();
      },
      true,
    );
    const snapBtn = byId<HTMLButtonElement>('btn-snap');
    snapBtn.innerHTML = iconSvg('magnet', 20);
    snapBtn.addEventListener('click', () => this.toggleSnap());

    byId('zoom-in').addEventListener('click', () => this.zoomBy(1.25));
    byId('zoom-out').addEventListener('click', () => this.zoomBy(0.8));
    byId('zoom-fit').addEventListener('click', () => this.fitView());

    // overlay widgets
    this.pill.addEventListener('click', () => {
      if (this.pillTarget) this.openEditor(this.pillTarget);
    });
    this.popI1.addEventListener('input', () => this.onEditorInput());
    this.popI2.addEventListener('input', () => this.onEditorInput());
    this.popI1.addEventListener('change', () => this.normalizeEditorFields());
    this.popI2.addEventListener('change', () => this.normalizeEditorFields());
    this.popover.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.applyEditor();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.cancelEditor();
      }
    });
    for (const [inp, which] of [
      [this.popI1, 1],
      [this.popI2, 2],
    ] as const) {
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          this.nudgeEditor(which, e.key === 'ArrowUp' ? 1 : -1);
        }
      });
    }
    byId('pop-apply').addEventListener('click', () => this.applyEditor());
    byId('pop-cancel').addEventListener('click', () => this.cancelEditor());
    byId('pop-flip').addEventListener('click', () => this.toggleEditorSide());
    // tick-box in the pill editor: ghost corners are opt-in, the choice is remembered
    this.popPropose.addEventListener('change', () => {
      this.ghostPropose = this.popPropose.checked;
      try {
        localStorage.setItem(PROPOSE_KEY, this.ghostPropose ? '1' : '0');
      } catch {
        /* storage may be blocked */
      }
      this.draw();
    });

    this.draftUndoBtn.addEventListener('click', () => this.draftUndoPoint());
    this.draftFinishBtn.addEventListener('click', () => this.draftFinish());
    byId('draft-cancel').addEventListener('click', () => this.cancelDraft());

    // job card
    this.jobPauseBtn.addEventListener('click', () => this.togglePause());
    this.jobStopBtn.addEventListener('click', () => this.stopJob());

    // canvas
    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.canvas.addEventListener('pointercancel', (e) => this.onPointerCancel(e));
    this.canvas.addEventListener('pointerleave', () => {
      if (!this.pointers.size) {
        this.hoverWorld = null;
        this.hoverScreen = null;
        this.draw();
      }
    });
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const p = this.localPoint(e);
        this.view.zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0014));
        this.viewDirty = true;
        this.clampView();
        this.draw();
      },
      { passive: false },
    );
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('beforeunload', (e) => {
      this.saveNow();
      if (this.isBusy()) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    new ResizeObserver(() => this.onResize()).observe(this.stage);

    this.fitView();
    this.viewDirty = false;
    this.updatePanel(true);
    this.draw();
  }

  // ================================================================ helpers

  selectedItem(): Item | null {
    return this.selectedId ? (findItem(this.doc, this.selectedId) ?? null) : null;
  }

  /** All selected shapes in document (z) order. */
  selectedItems(): Item[] {
    if (!this.selection.size) return [];
    return this.doc.items.filter((it) => this.selection.has(it.id));
  }

  /** Union bounding box of the whole selection, or null. */
  selectionBBox(): BBox | null {
    const items = this.selectedItems();
    return items.length ? unionBBox(items) : null;
  }

  itemAtWorld(p: Vec2): Item | null {
    const tol = HIT_PX / this.view.scale;
    for (let i = this.doc.items.length - 1; i >= 0; i--) {
      const it = this.doc.items[i];
      if (hitItemBody(it, p, tol)) return it;
    }
    return null;
  }

  snapRadius(): number {
    return SNAP_PX / this.view.scale;
  }

  isBusy(): boolean {
    return this.job.phase === 'running' || this.job.phase === 'paused' || this.job.phase === 'waiting';
  }

  panning(): boolean {
    return !!this.gesture && this.gesture.type === 'pan' && this.dragMoved;
  }

  /** Number of real job rows in the layout (Pause rows are not counted). */
  layoutEntryCount(): number {
    return this.doc.layout.filter((e) => e.op !== 'pause').length;
  }

  jobInfo(): JobInfo {
    const entries = this.layoutEntryCount();
    const job = entries ? estimateJob(this.doc, 1000) : null;
    const b = jobBounds(this.doc);
    const s = this.doc.sheet;
    const outside =
      !!b && (b.minX < -0.01 || b.minY < -0.01 || b.maxX > s.w + 0.01 || b.maxY > s.h + 0.01);
    return {
      entries,
      seconds: job?.seconds ?? 0,
      w: b ? b.maxX - b.minX : 0,
      h: b ? b.maxY - b.minY : 0,
      empty: entries === 0,
      outside,
      entrySeconds: job?.entrySeconds ?? new Map(),
    };
  }

  isOutsideSheet(item: Item): boolean {
    const b = itemBBox(item);
    const s = this.doc.sheet;
    return b.minX < -0.01 || b.minY < -0.01 || b.maxX > s.w + 0.01 || b.maxY > s.h + 0.01;
  }

  private localPoint(e: PointerEvent | WheelEvent): Vec2 {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private clampView(): void {
    const s = this.doc.sheet;
    this.view.clamp(s.w, s.h, this.stage.clientWidth, this.stage.clientHeight);
  }

  private fitView(): void {
    const s = this.doc.sheet;
    const cw = this.stage.clientWidth;
    const ch = this.stage.clientHeight;
    const compact = cw < 640;
    // compact (phones): leave room for the floating tool palette above the sheet
    this.view.fit(s.w, s.h, cw, ch, compact ? 30 : 54, compact ? 62 : 34, compact ? 16 : 24, compact ? 48 : 62);
    this.viewDirty = false;
    this.draw();
  }

  private zoomBy(factor: number): void {
    this.view.zoomAt(this.stage.clientWidth / 2, this.stage.clientHeight / 2, factor);
    this.viewDirty = true;
    this.clampView();
    this.draw();
  }

  private onResize(): void {
    if (!this.viewDirty) this.fitView();
    else {
      this.clampView();
      this.draw();
    }
  }

  // ================================================================ history & persistence

  private loadStoredProject(): { project: Project; active: string | null } {
    try {
      const raw = localStorage.getItem(PROJECT_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        const project = sanitizeProject(parsed);
        if (project) {
          const act = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>).active : null;
          return { project, active: typeof act === 'string' ? act : null };
        }
      }
    } catch {
      /* storage unavailable or corrupt */
    }
    // older single-sheet autosave: open it as a one-sheet project
    try {
      const old = localStorage.getItem(STORAGE_KEY);
      if (old) {
        const d = sanitizeDoc(JSON.parse(old));
        if (d) return { project: projectFromDoc(d), active: null };
      }
    } catch {
      /* storage unavailable or corrupt */
    }
    return { project: blankProject(), active: null };
  }

  private save(): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.saveNow(), 250);
  }

  private saveNow(): void {
    window.clearTimeout(this.saveTimer);
    try {
      localStorage.setItem(
        PROJECT_KEY,
        JSON.stringify({ ...this.hist.present, active: this.activeSheet()?.id ?? null }),
      );
    } catch {
      /* storage may be full or blocked */
    }
  }

  beginEdit(): void {
    this.hist.begin();
  }

  commitEdit(): void {
    if (this.hist.end()) this.save();
    this.updateHistButtons();
    this.refreshLive();
  }

  undo(): void {
    if (this.dragGestureActive()) return;
    if (this.editor) this.applyEditor();
    if (!this.hist.undo()) return;
    this.afterHistory();
  }

  redo(): void {
    if (this.dragGestureActive()) return;
    if (this.editor) this.applyEditor();
    if (!this.hist.redo()) return;
    this.afterHistory();
  }

  private dragGestureActive(): boolean {
    return (
      !!this.gesture &&
      this.gesture.type !== 'pan' &&
      this.gesture.type !== 'pinch'
    );
  }

  private afterHistory(): void {
    this.ensureActiveSheet();
    this.sanitizeSelection();
    this.save();
    this.updateHistButtons();
    this.updatePanel(true);
    this.draw();
  }

  private afterCommit(resetScroll = false): void {
    this.ensureActiveSheet();
    this.sanitizeSelection();
    this.save();
    this.updateHistButtons();
    this.updatePanel(resetScroll);
    this.draw();
  }

  private sanitizeSelection(): void {
    const doc = this.doc;
    for (const id of [...this.selection]) {
      if (!findItem(doc, id)) this.selection.delete(id);
    }
    if (this._selectedId && !findItem(doc, this._selectedId)) this._selectedId = null;
    if (this._selectedId && !this.selection.has(this._selectedId)) this.selection.add(this._selectedId);
    if (!this._selectedId && this.selection.size) {
      const ids = [...this.selection];
      this._selectedId = ids[ids.length - 1] ?? null;
    }
    if (this.vertexSel) {
      const it = findItem(doc, this.vertexSel.itemId);
      if (!it || it.kind !== 'polygon' || it.id !== this.selectedId || this.vertexSel.index >= it.points.length) {
        this.vertexSel = null;
      }
    }
    for (const id of [...this.layoutSelection]) {
      if (!doc.layout.some((e) => e.id === id)) this.layoutSelection.delete(id);
    }
    if (this.layoutAnchorId && !doc.layout.some((e) => e.op !== 'pause' && e.id === this.layoutAnchorId)) {
      this.layoutAnchorId = null;
    }
  }

  // ================================================================ chrome / panel

  onLive(fn: () => void): void {
    this.liveHooks.push(fn);
  }

  refreshLive(): void {
    for (const fn of this.liveHooks) fn();
  }

  updatePanel(resetScroll = false): void {
    const prevSection = this.panelSection;
    const st = this.panel.scrollTop;
    this.liveHooks = [];
    this.renderSheetBar();
    this.panel.replaceChildren(...renderPanel(this));
    this.panelSection = this.section;
    this.panel.scrollTop = resetScroll || prevSection !== this.section ? 0 : st;
    this.updateChrome();
    this.refreshLive();
  }

  private updateHistButtons(): void {
    if (this.btnUndo) this.btnUndo.disabled = !this.hist.canUndo();
    if (this.btnRedo) this.btnRedo.disabled = !this.hist.canRedo();
  }

  private updateChrome(): void {
    document.querySelectorAll<HTMLButtonElement>('#tabs button').forEach((b) => {
      b.classList.toggle('on', b.dataset.section === this.section);
    });
    this.paletteEl.hidden = this.section !== 'draw';
    this.paletteEl.querySelectorAll<HTMLButtonElement>('button[data-tool]').forEach((b) => {
      b.classList.toggle('on', b.dataset.tool === this.tool);
    });
    const shapesBtn = document.getElementById('btn-shapes');
    if (shapesBtn) {
      shapesBtn.classList.toggle('on', this.tool === 'square' || this.tool === 'rect' || this.tool === 'triangle');
    }
    const snapBtn = document.getElementById('btn-snap');
    if (snapBtn) snapBtn.classList.toggle('on', this.snapEnabled);
    this.updateHistButtons();
  }

  /** Open / close the little Square · Rectangle · Triangle menu next to the palette. */
  toggleToolFly(): void {
    this.toolflyOpen = !this.toolflyOpen;
    const fly = document.getElementById('toolfly');
    if (fly) fly.hidden = !this.toolflyOpen;
  }

  closeToolFly(): void {
    if (!this.toolflyOpen) return;
    this.toolflyOpen = false;
    const fly = document.getElementById('toolfly');
    if (fly) fly.hidden = true;
  }

  setSection(s: Section): void {
    if (this.section === s) return;
    this.blurPanelField();
    if (this.editor) this.applyEditor();
    if (this.draft) {
      this.draft = null;
      this.snapShown = null;
    }
    this.section = s;
    this.vertexSel = null;
    this.lastTap = null;
    this.goMode = false;
    this.cursorMode = false;
    this.closeToolFly();
    // Layout / Laser work with one primary shape: collapse a multi-selection to it
    this.setSelection(this._selectedId ? [this._selectedId] : [], this._selectedId);
    // ticked layout rows belong to Layout only; the selected shape itself persists
    this.clearLayoutSelection();
    this.updatePanel(true);
    this.draw();
  }

  setTool(t: Tool): void {
    this.closeToolFly();
    if (this.tool === t) return;
    if (this.editor) this.applyEditor();
    this.draft = null;
    this.tool = t;
    this.vertexSel = null;
    this.lastTap = null;
    this.snapShown = null;
    this.updateChrome();
    this.draw();
  }

  toggleSnap(): void {
    this.snapEnabled = !this.snapEnabled;
    this.updateChrome();
    this.draw();
  }

  /** Blur any focused inspector field so its pending edit commits to the shape it belongs to. */
  private blurPanelField(): void {
    const a = document.activeElement as HTMLElement | null;
    if (
      a &&
      this.panel.contains(a) &&
      (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT')
    ) {
      a.blur();
    }
  }

  /** Set the whole selection (ids not in the document are ignored). */
  setSelection(ids: string[], primary: string | null = null): void {
    this.selection.clear();
    for (const id of ids) if (findItem(this.doc, id)) this.selection.add(id);
    this._selectedId =
      primary && this.selection.has(primary)
        ? primary
        : this.selection.size
          ? [...this.selection][this.selection.size - 1]
          : null;
  }

  private restoreSelection(ids: string[], primary: string | null): void {
    this.setSelection(ids, primary);
  }

  selectItem(id: string | null): void {
    if (this.selectedId === id && this.selection.size <= 1) {
      if (this.vertexSel) {
        this.vertexSel = null;
        this.draw();
      }
      return;
    }
    this.blurPanelField();
    if (this.editor) this.applyEditor();
    this.selectedId = id; // setter resets the selection to just this shape (or nothing)
    this.vertexSel = null;
    this.updatePanel(true);
    this.draw();
  }

  /** Ctrl/Shift-click (or long-press on touch): add or remove one shape from the selection. */
  toggleSelectItem(id: string): void {
    if (!findItem(this.doc, id)) return;
    if (this.editor) this.applyEditor();
    this.blurPanelField();
    this.vertexSel = null;
    if (this.selection.has(id)) {
      this.selection.delete(id);
      if (this._selectedId === id) {
        const ids = [...this.selection];
        this._selectedId = ids.length ? ids[ids.length - 1] : null;
      }
    } else {
      this.selection.add(id);
      this._selectedId = id;
    }
    this.updatePanel(true);
    this.draw();
  }

  selectAllItems(): void {
    if (this.section !== 'draw' || this.tool !== 'select' || !this.doc.items.length) return;
    if (this.editor) this.applyEditor();
    this.blurPanelField();
    this.vertexSel = null;
    const ids = this.doc.items.map((i) => i.id);
    this.setSelection(ids, ids[ids.length - 1] ?? null);
    this.updatePanel(true);
    this.draw();
  }

  /** Ctrl/⌘-drag selection box release: add every shape the box touches to the selection. */
  private selectInMarquee(rect: BBox): void {
    const hits = itemsTouchingRect(this.doc, rect);
    this.blurPanelField();
    this.vertexSel = null;
    if (hits.length) {
      const ids = [...this.selection];
      let primary = this._selectedId;
      for (const it of hits) {
        if (this.selection.has(it.id)) continue;
        ids.push(it.id);
        primary = it.id;
      }
      this.setSelection(ids, primary);
    }
    this.updatePanel(true);
    this.draw();
  }

  /** World rect of the in-progress Ctrl-drag selection box; null unless dragging one. */
  private marqueeRect(): BBox | null {
    const g = this.gesture;
    if (!g || g.type !== 'marquee' || !this.dragMoved || !this.hoverScreen) return null;
    return bboxOf([g.downWorld, this.view.toWorld(this.hoverScreen.x, this.hoverScreen.y)]);
  }

  toggleAspectLock(): void {
    this.aspectLocked = !this.aspectLocked;
    try {
      localStorage.setItem(ASPECT_KEY, this.aspectLocked ? '1' : '0');
    } catch {
      /* storage may be blocked */
    }
    this.updatePanel(false);
  }

  // ================================================================ sheets

  /** Commit a change to the active sheet's document as one undo step. */
  private commitSheet(fn: (dr: Doc) => void): void {
    this.hist.commit((p) => fn(this.sheetOf(p).doc));
  }

  private ensureActiveSheet(): void {
    const p = this.hist.present;
    if (!p.sheets.some((s) => s.id === this.activeSheetId)) this.activeSheetId = p.sheets[0].id;
  }

  /** Reset per-sheet UI state and redraw everything after the active sheet changed. */
  private afterSheetChange(): void {
    this.ensureActiveSheet();
    this.draft = null;
    this.snapShown = null;
    this.vertexSel = null;
    this.lastTap = null;
    this.goMode = false;
    this.cursorMode = false;
    this.setSelection([]);
    this.clearLayoutSelection();
    this.updateHistButtons();
    this.updatePanel(true);
    this.updateChrome();
    this.draw();
  }

  /** Switch to another sheet (blocked while a plot is running). */
  selectSheet(id: string): void {
    if (id === this.activeSheetId) return;
    if (!this.hist.present.sheets.some((s) => s.id === id)) return;
    if (this.isBusy()) {
      toast('A plot is running — stop it before switching sheets', 'info');
      return;
    }
    if (this.editor) this.applyEditor();
    this.hist.end();
    this.activeSheetId = id;
    this.afterSheetChange();
    this.save();
  }

  /** Add a new empty sheet (same work area) and switch to it. */
  addSheet(): void {
    if (this.isBusy()) {
      toast('A plot is running — stop it before adding a sheet', 'info');
      return;
    }
    if (this.editor) this.applyEditor();
    this.draft = null;
    this.hist.end();
    const size = { ...this.doc.sheet };
    const p0 = this.hist.present;
    let n = p0.seq;
    while (p0.sheets.some((s) => s.name === `Sheet ${n}`)) n++;
    const name = `Sheet ${n}`;
    const made: { sheet: Sheet | null } = { sheet: null };
    this.hist.commit((p) => {
      const doc = newDoc();
      doc.sheet = { w: size.w, h: size.h };
      const sh: Sheet = { id: newId(), name, doc };
      made.sheet = sh;
      p.seq = Math.max(p.seq, n) + 1;
      p.sheets.push(sh);
    });
    const created = made.sheet;
    if (!created) return;
    this.activeSheetId = created.id;
    this.afterSheetChange();
    this.save();
    toast(`Added ${name} — this sheet is empty`, 'ok');
  }

  /** Copy a sheet (drawing + layout) and switch to the copy. */
  duplicateSheet(id: string): void {
    if (this.isBusy()) {
      toast('A plot is running — stop it before duplicating a sheet', 'info');
      return;
    }
    const src = this.hist.present.sheets.find((s) => s.id === id);
    if (!src) return;
    if (this.editor) this.applyEditor();
    this.draft = null;
    this.hist.end();
    const names = new Set(this.hist.present.sheets.map((s) => s.name));
    let copyName = `${src.name} copy`.slice(0, 40);
    for (let k = 2; names.has(copyName); k++) copyName = `${src.name} copy ${k}`.slice(0, 40);
    const made: { sheet: Sheet | null } = { sheet: null };
    this.hist.commit((p) => {
      const at = p.sheets.findIndex((s) => s.id === id);
      const orig = p.sheets[at];
      if (!orig) return;
      const copy: Sheet = { id: newId(), name: copyName, doc: structuredClone(orig.doc) };
      made.sheet = copy;
      p.sheets.splice(at + 1, 0, copy);
    });
    const copy = made.sheet;
    if (!copy) return;
    this.activeSheetId = copy.id;
    this.afterSheetChange();
    this.save();
    toast(`Duplicated as ${copy.name} — Undo removes it`, 'ok');
  }

  /** Remove a sheet (a project keeps at least one). Undo brings it back. */
  removeSheet(id: string): void {
    if (this.isBusy()) {
      toast('A plot is running — stop it before removing a sheet', 'info');
      return;
    }
    const p = this.hist.present;
    if (p.sheets.length <= 1) {
      toast('A project keeps at least one sheet', 'info');
      return;
    }
    const idx = p.sheets.findIndex((s) => s.id === id);
    if (idx < 0) return;
    if (this.editor) this.applyEditor();
    this.draft = null;
    this.hist.end();
    const name = p.sheets[idx].name;
    this.hist.commit((d) => {
      d.sheets = d.sheets.filter((s) => s.id !== id);
    });
    if (id === this.activeSheetId) {
      const rest = this.hist.present.sheets;
      this.activeSheetId = rest[Math.min(idx, rest.length - 1)].id;
    }
    this.afterSheetChange();
    this.save();
    toast(`Removed ${name} — Undo brings it back`, 'ok');
  }

  /** Rename a sheet (one undo step). Blank names are ignored. */
  renameSheet(id: string, raw: string): boolean {
    const name = raw.replace(/\s+/g, ' ').trim().slice(0, 40);
    const cur = this.hist.present.sheets.find((s) => s.id === id);
    if (!cur || !name) return false;
    if (cur.name !== name) {
      this.hist.commit((p) => {
        const s = p.sheets.find((x) => x.id === id);
        if (s) s.name = name;
      });
      this.save();
      this.updateHistButtons();
      this.updatePanel(false);
    }
    return true;
  }

  /** Small dialog to rename a sheet (project menu + double-click on a sheet tab). */
  openRenameSheetDialog(id: string): void {
    const sh = this.hist.present.sheets.find((s) => s.id === id);
    if (!sh) return;
    const body = h('div', 'renamedlg');
    const inp = h('input', 'num text');
    inp.type = 'text';
    inp.value = sh.name;
    inp.maxLength = 40;
    inp.dataset.sheetname = '';
    inp.setAttribute('aria-label', 'Sheet name');
    const actions = this.dialogActions(
      button('Cancel', { cls: 'ghost' }),
      button('Save', { cls: 'primary', onClick: () => this.renameSheet(id, inp.value) }),
    );
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        actions.querySelector<HTMLButtonElement>('button.primary')?.click();
      }
    });
    body.append(inp, actions);
    openDialog({ title: 'Rename sheet', body });
    inp.focus();
    inp.select();
  }

  /** Start over: one empty sheet on the current work area (Undo brings the project back). */
  newProject(): void {
    if (this.isBusy()) {
      toast('A plot is running — stop it first', 'info');
      return;
    }
    if (this.editor) this.cancelEditor();
    this.draft = null;
    this.tool = 'select';
    const size = { ...this.doc.sheet };
    const p = blankProject();
    p.sheets[0].doc.sheet = size;
    this.hist.replace(p);
    this.activeSheetId = p.sheets[0].id;
    this.saveNow();
    this.fitView();
    this.updateHistButtons();
    this.updatePanel(true);
    this.updateChrome();
    this.draw();
    toast('New project — one empty sheet', 'ok');
  }

  /** Sheet tabs under the top bar: click to switch, double-click to rename, × deletes, + adds. */
  private renderSheetBar(): void {
    const bar = this.sheetBarEl;
    if (!bar) return;
    const p = this.hist.present;
    const active = this.activeSheet();
    const frag = document.createDocumentFragment();
    for (const sh of p.sheets) {
      const on = sh.id === active.id;
      const tab = h('div', `sheettab${on ? ' on' : ''}`);
      tab.dataset.sheetId = sh.id;
      const btn = h('button', 'sheetbtn');
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.dataset.sheet = sh.id;
      btn.title = on ? 'Double-click to rename' : `Switch to ${sh.name}`;
      btn.append(h('span', 'sheetname', sh.name));
      const n = sh.doc.items.length;
      if (n > 0) btn.append(h('em', 'sheetcount', String(n)));
      btn.addEventListener('click', () => this.selectSheet(sh.id));
      btn.addEventListener('dblclick', () => this.openRenameSheetDialog(sh.id));
      tab.append(btn);
      if (on && p.sheets.length > 1) {
        const x = h('button', 'sheetx');
        x.type = 'button';
        x.title = `Delete ${sh.name}`;
        x.setAttribute('aria-label', `Delete ${sh.name}`);
        x.innerHTML = iconSvg('x', 13);
        x.addEventListener('click', () => this.removeSheet(sh.id));
        tab.append(x);
      }
      frag.append(tab);
    }
    const add = h('button', 'sheetadd');
    add.type = 'button';
    add.title = 'Add sheet';
    add.setAttribute('aria-label', 'Add sheet');
    add.dataset.addsheet = '';
    add.innerHTML = iconSvg('plus', 16);
    add.addEventListener('click', () => this.addSheet());
    frag.append(add);
    bar.replaceChildren(frag);
    const onTab = bar.querySelector<HTMLElement>('.sheettab.on');
    if (onTab) onTab.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }

  // ================================================================ document commands (draw)

  loadExample(): void {
    if (this.isBusy()) {
      toast('A plot is running — stop it first', 'info');
      return;
    }
    if (this.editor) this.cancelEditor();
    this.draft = null;
    this.tool = 'select';
    this.setSelection([]);
    this.vertexSel = null;
    this.clearLayoutSelection();
    const size = { ...this.doc.sheet };
    const ex = demoDoc();
    ex.sheet = size;
    this.commitSheet((dr) => {
      // replace this sheet's drawing + layout with the example (other sheets stay)
      dr.sheet = ex.sheet;
      dr.items = ex.items;
      dr.layout = ex.layout;
      dr.counters = ex.counters;
    });
    this.saveNow();
    this.fitView();
    this.updateHistButtons();
    this.updatePanel(true);
    this.draw();
    toast('Example loaded — Undo brings your sheet back', 'ok');
  }

  // ---- project files (export / import)

  openProjectMenu(): void {
    const body = h('div', 'menulist');
    const row = (icon: IconName, title: string, sub: string, fn: () => void): HTMLElement => {
      const b = h('button', 'menurow');
      b.type = 'button';
      b.dataset.close = '';
      b.innerHTML = `${iconSvg(icon, 20)}<span><b></b><em></em></span>`;
      b.querySelector('b')!.textContent = title;
      b.querySelector('em')!.textContent = sub;
      b.addEventListener('click', fn);
      return b;
    };
    const p = this.hist.present;
    const active = this.activeSheet();
    const n = p.sheets.length;
    body.append(
      row('download', 'Save project', `All ${n} sheet${n === 1 ? '' : 's'} as one .json file`, () => this.exportProject()),
      row('frame', 'Export SVG…', 'Vector paths in mm for this sheet', () => this.openSvgMenu()),
      row('upload', 'Open project…', 'Open a saved project (.json file)', () => this.pickImport()),
      row('copy', 'Duplicate sheet', `Copy “${active.name}” as a new sheet`, () => this.duplicateSheet(active.id)),
      row('text', 'Rename sheet…', 'Give the active sheet a new name', () => this.openRenameSheetDialog(active.id)),
      row('grid', 'New project', 'Start over with one empty sheet', () => this.newProject()),
      row('info', 'How to use', 'Short guide to Draw, Layout and Laser', () => this.openHelp(this.section)),
    );
    openDialog({ title: 'Project', body });
  }

  /** "How to use" guide for a tab (also reachable from the bottom of each panel). */
  openHelp(section: Section = this.section): void {
    openDialog({ title: 'How to use', body: helpDialogBody(section), wide: true });
  }

  /** `YYYYMMDD-HHMM` local timestamp for exported file names. */
  private stamp(): string {
    const d = new Date();
    const p2 = (n: number): string => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
  }

  private downloadFile(filename: string, data: string, mime: string): void {
    const blob = new Blob([data], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  exportProject(): void {
    const p = this.hist.present;
    const payload = {
      format: 'loom-project',
      version: 2,
      savedAt: new Date().toISOString(),
      active: this.activeSheet().id,
      seq: p.seq,
      sheets: p.sheets.map((s) => ({ id: s.id, name: s.name, doc: s.doc })),
      // v1 readers (earlier Loom builds) open the active sheet from `doc`
      doc: this.doc,
    };
    this.downloadFile(`loom-${this.stamp()}.json`, JSON.stringify(payload, null, 2), 'application/json');
    const n = p.sheets.length;
    toast(n === 1 ? 'Project saved — 1 sheet' : `Project saved — ${n} sheets`, 'ok');
  }

  /** "Export SVG…" chooser: the layout job (what the laser draws) or the whole drawing. */
  openSvgMenu(): void {
    const hasLayout = this.layoutEntryCount() > 0;
    const jobRow = this.addMenuRow(
      'download',
      'Layout job',
      hasLayout ? 'Exactly what the laser will draw, in mm' : 'Layout is empty — add rows first',
      () => this.exportSvg('job'),
    );
    if (!hasLayout) jobRow.disabled = true;
    const body = h('div', 'menulist');
    body.append(
      jobRow,
      this.addMenuRow('shapes', 'Whole drawing', 'Every shape on the sheet as seen in Draw', () => this.exportSvg('drawing')),
    );
    openDialog({ title: 'Export SVG', body });
  }

  exportSvg(mode: 'job' | 'drawing'): void {
    if (mode === 'job' && this.layoutEntryCount() === 0) {
      toast('Nothing in the layout to export yet', 'info');
      return;
    }
    if (mode === 'drawing' && !this.doc.items.length) {
      toast('Nothing drawn yet to export', 'info');
      return;
    }
    const svg = mode === 'job' ? jobSvg(this.doc) : drawingSvg(this.doc);
    this.downloadFile(`loom-${mode}-${this.stamp()}.svg`, svg, 'image/svg+xml');
    toast(mode === 'job' ? 'Layout job exported as SVG' : 'Drawing exported as SVG', 'ok');
  }

  pickImport(): void {
    const input = document.getElementById('import-input') as HTMLInputElement | null;
    if (!input) return;
    input.value = '';
    input.click();
  }

  async importProjectFile(file: File): Promise<void> {
    if (file.size > 8_000_000) {
      toast('That file is too large to be a Loom project', 'err');
      return;
    }
    if (this.isBusy()) {
      toast('A plot is running — stop it before opening a project', 'info');
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      toast('That file is not valid JSON', 'err');
      return;
    }
    const maybe = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    let proj: Project | null = null;
    let activeId: string | null = null;
    if (maybe && Array.isArray(maybe.sheets)) {
      // version 2 project file (all sheets)
      proj = sanitizeProject(maybe);
      if (typeof maybe.active === 'string') activeId = maybe.active;
    } else {
      // version 1 file ({ format, version, doc }) or a bare Doc
      const docRaw = maybe && 'doc' in maybe ? maybe.doc : raw;
      const doc = sanitizeDoc(docRaw);
      if (doc) proj = projectFromDoc(doc);
    }
    if (!proj) {
      toast('That file does not contain a Loom project', 'err');
      return;
    }
    this.editor = null;
    this.draft = null;
    this.vertexSel = null;
    this.setSelection([]);
    this.clearLayoutSelection();
    this.goMode = false;
    this.cursorMode = false;
    this.tool = 'select';
    this.hist.replace(proj);
    this.activeSheetId = activeId && proj.sheets.some((s) => s.id === activeId) ? activeId : proj.sheets[0].id;
    this.saveNow();
    this.fitView();
    this.afterSheetChange();
    const shapes = proj.sheets.reduce((n, s) => n + s.doc.items.length, 0);
    const rows = proj.sheets.reduce((n, s) => n + s.doc.layout.length, 0);
    const ns = proj.sheets.length;
    toast(
      `Project opened — ${ns} sheet${ns === 1 ? '' : 's'}, ${shapes} shape${shapes === 1 ? '' : 's'}, ${rows} layout row${rows === 1 ? '' : 's'}`,
      'ok',
    );
  }

  copySelected(): void {
    const items = this.selectedItems();
    if (!items.length) return;
    this.clipboard = items.map((i) => structuredClone(i));
    toast(items.length === 1 ? `Copied ${items[0].name}` : `Copied ${items.length} shapes`, 'info');
  }

  cutSelected(): void {
    const items = this.selectedItems();
    if (!items.length) return;
    this.clipboard = items.map((i) => structuredClone(i));
    if (this.editor) this.cancelEditor();
    this.deleteSelected();
    toast(
      items.length === 1
        ? `Cut ${items[0].name} — paste it anywhere with Ctrl+V`
        : `Cut ${items.length} shapes — paste them anywhere with Ctrl+V`,
      'info',
    );
  }

  paste(): void {
    const src = this.clipboard;
    if (!src || !src.length) return;
    if (this.editor) this.applyEditor();
    const out: { ids: string[]; names: string[] } = { ids: [], names: [] };
    this.commitSheet((dr) => {
      for (const s of src) {
        const n = ++dr.counters[s.kind];
        const it = structuredClone(s);
        it.id = newId();
        it.name = `${kindLabel(s.kind)} ${n}`;
        // pasted copies sit exactly on top of the original (same position)
        dr.items.push(it);
        out.ids.push(it.id);
        out.names.push(it.name);
      }
    });
    if (out.ids.length) {
      this.tool = 'select';
      this.vertexSel = null;
      this.setSelection(out.ids, out.ids[out.ids.length - 1] ?? null);
      this.section = 'draw';
      this.afterCommit(true);
      toast(out.names.length === 1 ? `Pasted ${out.names[0]} — same position` : `Pasted ${out.names.length} shapes — same position`, 'ok');
    }
  }

  duplicateSelected(): void {
    const items = this.selectedItems();
    if (!items.length) return;
    if (this.editor) this.applyEditor();
    const out: { ids: string[]; names: string[] } = { ids: [], names: [] };
    this.commitSheet((dr) => {
      const next: Item[] = [];
      for (const it of dr.items) {
        next.push(it);
        if (!this.selection.has(it.id)) continue;
        const n = ++dr.counters[it.kind];
        const copy = structuredClone(it);
        copy.id = newId();
        copy.name = `${kindLabel(it.kind)} ${n}`;
        // duplicates sit exactly on top of the original (same position)
        next.push(copy);
        out.ids.push(copy.id);
        out.names.push(copy.name);
      }
      dr.items = next;
    });
    if (out.ids.length) {
      this.tool = 'select';
      this.vertexSel = null;
      this.setSelection(out.ids, out.ids[out.ids.length - 1] ?? null);
      this.afterCommit(true);
      toast(
        out.names.length === 1
          ? `Duplicated ${out.names[0]} — same position`
          : `Duplicated ${out.names.length} shapes — same position`,
        'ok',
      );
    }
  }

  deleteSelected(): void {
    const items = this.selectedItems();
    if (!items.length) return;
    if (this.editor) this.cancelEditor();
    const ids = new Set(items.map((i) => i.id));
    this.commitSheet((dr) => {
      dr.items = dr.items.filter((i) => !ids.has(i.id));
      const removed = new Set(
        dr.layout.filter((e): e is Entry => e.op !== 'pause' && ids.has(e.itemId)).map((e) => e.id),
      );
      dr.layout = dr.layout.filter((e) => e.op === 'pause' || !ids.has(e.itemId));
      for (const id of removed) this.layoutSelection.delete(id);
    });
    this.setSelection([]);
    this.vertexSel = null;
    this.tool = 'select';
    this.afterCommit(true);
  }

  setItemName(v: string): void {
    const item = this.selectedItem();
    if (!item) return;
    this.hist.begin();
    item.name = v.slice(0, 40);
    this.refreshLive();
  }

  /**
   * Multi-selection Name: rename every selected shape "<base> 1", "<base> 2", …
   * in document (drawing) order. An empty base is ignored so clearing the field
   * while retyping never numbers nameless shapes.
   */
  setSelectionName(v: string): void {
    const items = this.selectedItems();
    const base = v.trim();
    if (!items.length || !base) return;
    // trim the base uniformly so 1..9 and 10..x keep the same base and stay within 40 chars
    const room = Math.max(1, 40 - (String(items.length).length + 1));
    const clean = base.slice(0, room);
    this.hist.begin();
    items.forEach((it, i) => {
      it.name = `${clean} ${i + 1}`;
    });
    this.refreshLive();
  }

  /** Common base name when the selection is already "<base> 1" … "<base> N" in drawing order; else null. */
  selectionNameBase(): string | null {
    const items = this.selectedItems();
    if (!items.length) return null;
    let base: string | null = null;
    for (let i = 0; i < items.length; i++) {
      const m = /^(.*) (\d+)$/.exec(items[i].name);
      if (!m || Number(m[2]) !== i + 1) return null;
      if (base === null) base = m[1];
      else if (base !== m[1]) return null;
    }
    return base;
  }

  // ---- polygon nodes

  /**
   * Double-click / double-tap: insert a node on the selected polygon's edge
   * nearest to `world`, provided that edge is within `tolMm`. The new node
   * becomes the selected vertex (so its segment pill shows).
   */
  addNodeNear(world: Vec2, tolMm: number): boolean {
    const item = this.selectedItem();
    if (!item || item.kind !== 'polygon' || item.points.length < 3) return false;
    const near = nearestOnRing(item.points, world);
    if (!near || near.dist > tolMm) return false;
    return this.insertPolygonNode(item.id, near.index, near.point);
  }

  /** "Add node" button: insert a node at the midpoint of the polygon's longest edge. */
  addNodeLongestEdge(): void {
    const item = this.selectedItem();
    if (!item || item.kind !== 'polygon' || item.points.length < 3) return;
    const pts = item.points;
    let best = 0;
    let bestLen = -1;
    for (let i = 0; i < pts.length; i++) {
      const len = dist(pts[i], pts[(i + 1) % pts.length]);
      if (len > bestLen + 1e-9) {
        bestLen = len;
        best = i;
      }
    }
    const a = pts[best];
    const b = pts[(best + 1) % pts.length];
    this.insertPolygonNode(item.id, best, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }

  /** Remove the polygon node at `index` (never drops below 3 nodes); one undo step. */
  private removePolygonNode(itemId: string, index: number): boolean {
    const item = findItem(this.doc, itemId);
    if (!item || item.kind !== 'polygon' || item.points.length <= 3) return false;
    if (index < 0 || index >= item.points.length) return false;
    this.vertexSel = null;
    this.lastTap = null;
    this.commitSheet((dr) => {
      const it = findItem(dr, itemId);
      if (!it || it.kind !== 'polygon' || it.points.length <= 3) return;
      it.points.splice(index, 1);
    });
    this.afterCommit(false);
    return true;
  }

  /** Insert a node after the edge pts[edgeIndex] → pts[edgeIndex + 1] as one undo step. */
  private insertPolygonNode(itemId: string, edgeIndex: number, p: Vec2): boolean {
    let newIndex = -1;
    this.commitSheet((dr) => {
      const it = findItem(dr, itemId);
      if (!it || it.kind !== 'polygon' || it.points.length < 3) return;
      const n = it.points.length;
      const i = ((edgeIndex % n) + n) % n;
      it.points.splice(i + 1, 0, { x: p.x, y: p.y });
      // a triangle that gains a node is no longer the equilateral Triangle tool shape
      if (it.points.length > 3) delete it.equi;
      newIndex = i + 1;
    });
    if (newIndex < 0) return false;
    this.lastTap = null;
    this.vertexSel = { itemId, index: newIndex };
    this.afterCommit(false);
    return true;
  }

  /** Set the colour on every selected shape. */
  setItemColor(hex: string): void {
    const items = this.selectedItems();
    if (!items.length || !/^#[0-9a-fA-F]{6}$/.test(hex)) return;
    this.hist.begin();
    for (const it of items) it.color = hex;
    this.draw();
    this.refreshLive();
  }

  // ---- z-order

  /** Send all selected shapes to the back, keeping their relative order. */
  sendToBack(): void {
    this.reorderSelection(false);
  }

  /** Bring all selected shapes to the front, keeping their relative order. */
  bringToFront(): void {
    this.reorderSelection(true);
  }

  private reorderSelection(toFront: boolean): void {
    if (!this.selection.size) return;
    const cur = this.doc.items.map((i) => i.id);
    const picked = cur.filter((id) => this.selection.has(id));
    const rest = cur.filter((id) => !this.selection.has(id));
    if (!picked.length) return;
    const items = this.selectedItems();
    const who = items.length === 1 ? items[0].name : `${items.length} shapes`;
    const dir = toFront ? 'front' : 'back';
    const next = toFront ? [...rest, ...picked] : [...picked, ...rest];
    if (next.every((id, i) => id === cur[i])) {
      toast(`${who} ${items.length === 1 ? 'is' : 'are'} already at the ${dir}`, 'info');
      return;
    }
    this.commitSheet((dr) => {
      const pos = new Map(next.map((id, i) => [id, i]));
      dr.items = dr.items.slice().sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
    });
    this.save();
    this.updateHistButtons();
    this.updatePanel(false);
    this.draw();
    toast(`${who} ${toFront ? 'brought to front' : 'sent to back'}`, 'ok');
  }

  /** Group geometry (multi-selection): move the whole selection or scale it evenly. */
  editSelectionGeo(field: 'x' | 'y' | 'w' | 'h', raw: number): number {
    const items = this.selectedItems();
    const b = this.selectionBBox();
    if (!items.length || !b || !Number.isFinite(raw)) return raw;
    this.hist.begin();
    let out = raw;
    if (field === 'x') {
      const dx = raw - b.minX;
      for (const it of items) moveItem(it, dx, 0);
      out = raw;
    } else if (field === 'y') {
      const dy = raw - b.minY;
      for (const it of items) moveItem(it, 0, dy);
      out = raw;
    } else if (field === 'w') {
      if (b.w > 1e-6) {
        const k = clamp(Math.max(0.1, raw) / b.w, 0.01, 100);
        const anchor = { x: b.minX, y: b.minY };
        for (const it of items) scaleItem(it, anchor, k);
      }
      out = this.selectionBBox()?.w ?? raw;
    } else {
      if (b.h > 1e-6) {
        const k = clamp(Math.max(0.1, raw) / b.h, 0.01, 100);
        const anchor = { x: b.minX, y: b.minY };
        for (const it of items) scaleItem(it, anchor, k);
      }
      out = this.selectionBBox()?.h ?? raw;
    }
    this.draw();
    this.refreshLive();
    return out;
  }

  // ---- geometry inspector

  editGeo(field: GeoField, raw: number): number {
    const item = this.selectedItem();
    if (!item || !Number.isFinite(raw)) return raw;
    this.hist.begin();
    let out = raw;
    if (field === 'x') {
      const b = itemBBox(item);
      moveItem(item, raw - (item.kind === 'polygon' ? b.minX : b.cx), 0);
    } else if (field === 'y') {
      const b = itemBBox(item);
      moveItem(item, 0, raw - (item.kind === 'polygon' ? b.minY : b.cy));
    } else if (field === 'w' && item.kind === 'polygon') {
      const b = itemBBox(item);
      const w = Math.max(0.1, raw);
      const h = this.aspectLocked && b.w > 1e-6 ? (b.h * w) / b.w : b.h;
      resizePolygon(item, w, h);
      out = itemBBox(item).w;
    } else if (field === 'h' && item.kind === 'polygon') {
      const b = itemBBox(item);
      const h = Math.max(0.1, raw);
      const w = this.aspectLocked && b.h > 1e-6 ? (b.w * h) / b.h : b.w;
      resizePolygon(item, w, h);
      out = itemBBox(item).h;
    } else if (field === 'rot' && item.kind !== 'circle') {
      const c = itemCenter(item);
      rotateItem(item, c, normDeg(raw - item.rotation));
      out = item.rotation;
    } else if (field === 'r' && item.kind === 'circle') {
      item.radius = clamp(raw, 0.5, 2000);
      out = item.radius;
    } else if (field === 'len' && item.kind === 'line') {
      const cur = lineLength(item);
      if (cur > 1e-6) scaleItem(item, itemCenter(item), clamp(Math.max(0.1, raw) / cur, 0.01, 100));
      out = lineLength(item);
    } else if (field === 'ang' && item.kind === 'line') {
      rotateItem(item, itemCenter(item), normDeg(raw - lineAngle(item)));
      out = lineAngle(item);
    } else if (field === 'triang' && isEqui(item)) {
      // base heading relative to the canvas: spin the triangle around its own centre
      rotateItem(item, ringCentroid(item.points), normDeg(raw - baseAngle(item)));
      out = baseAngle(item);
    } else if (field === 'triside' && isEqui(item)) {
      const side = baseSide(item);
      if (side > 1e-6) scaleItem(item, ringCentroid(item.points), clamp(Math.max(0.5, raw), 1, 3000) / side);
      out = baseSide(item);
    } else if (field === 'tsize' && item.kind === 'text') {
      item.fontSize = clamp(roundTo(raw, 1), TEXT_LIMITS.minSize, TEXT_LIMITS.maxSize);
      out = item.fontSize;
    } else if (field === 'track' && item.kind === 'text') {
      item.tracking = clamp(roundTo(raw, 2), TEXT_LIMITS.minTracking, TEXT_LIMITS.maxTracking);
      out = item.tracking;
    } else if (field === 'lead' && item.kind === 'text') {
      item.leading = clamp(roundTo(raw, 2), TEXT_LIMITS.minLeading, TEXT_LIMITS.maxLeading);
      out = item.leading;
    } else if (field === 'hatch' && item.kind === 'text') {
      item.hatch = clamp(roundTo(raw, 2), TEXT_LIMITS.minHatch, TEXT_LIMITS.maxHatch);
      out = item.hatch;
    }
    this.draw();
    this.refreshLive();
    return out;
  }

  // ---- text inspector

  setTextContent(v: string): void {
    const item = this.selectedItem();
    if (!item || item.kind !== 'text') return;
    const next = v.replace(/\r\n?/g, '\n').slice(0, TEXT_LIMITS.maxChars);
    if (item.text === next) return;
    this.hist.begin();
    item.text = next;
    this.draw();
    this.refreshLive();
  }

  setTextFont(id: string): void {
    const item = this.selectedItem();
    if (!item || item.kind !== 'text' || !isFontId(id) || item.font === id) return;
    if (this.editor) this.applyEditor();
    this.commitSheet((dr) => {
      const it = dr.items.find((i) => i.id === item.id);
      if (!it) return;
      it.font = id;
      if (isStrokeFont(id)) it.textStyle = 'outline';
    });
    this.afterCommit(false);
  }

  setTextStyle(style: TextStyle): void {
    const item = this.selectedItem();
    if (!item || item.kind !== 'text' || isStrokeFont(item.font)) return;
    if (textStyleOf(item) === style) return;
    this.commitSheet((dr) => {
      const it = dr.items.find((i) => i.id === item.id);
      if (!it || isStrokeFont(it.font)) return;
      it.textStyle = style === 'fill' ? 'fill' : 'outline';
    });
    this.afterCommit(false);
  }

  /** Line alignment (left / centre / right) relative to the text anchor. */
  setTextAlign(align: TextAlign): void {
    const item = this.selectedItem();
    if (!item || item.kind !== 'text' || (item.textAlign ?? 'left') === align) return;
    this.hist.begin();
    item.textAlign = align;
    this.draw();
    this.refreshLive();
  }

  /** Hatch line direction in the text frame: 0 horizontal, 90 vertical, 45 diagonal. */
  setHatchAngle(deg: number): void {
    const item = this.selectedItem();
    if (!item || item.kind !== 'text') return;
    const v = deg === 45 || deg === 90 ? deg : 0;
    if ((item.hatchAngle ?? 0) === v) return;
    this.hist.begin();
    item.hatchAngle = v;
    this.draw();
    this.refreshLive();
  }

  // ---- pattern inspector

  togglePattern(on: boolean): void {
    const item = this.selectedItem();
    if (!item || !canFill(item) || on === !!item.pattern) return;
    if (this.editor) this.applyEditor();
    this.commitSheet((dr) => {
      const it = dr.items.find((i) => i.id === item.id);
      if (!it) return;
      if (on) it.pattern = { ...this.lastPattern };
      else {
        it.pattern = null;
        const removed = dr.layout
          .filter((e): e is Entry => e.op === 'pattern' && e.itemId === it.id)
          .map((e) => e.id);
        dr.layout = dr.layout.filter((e) => e.op === 'pause' || !(e.op === 'pattern' && e.itemId === it.id));
        for (const id of removed) this.layoutSelection.delete(id);
      }
    });
    this.afterCommit(true);
  }

  private patternTouched(): void {
    this.draw();
    this.refreshLive();
  }

  setPatternField(field: PatternField, raw: number): number {
    const item = this.selectedItem();
    const p = item?.pattern;
    if (!item || !p || !Number.isFinite(raw)) return raw;
    this.hist.begin();
    if (field === 'n') {
      // the slider stops at 400, typing may go well beyond it (up to 10000 strings)
      const n = clamp(Math.round(raw), 3, 10000);
      p.n = n;
      this.rememberPattern(p);
      this.patternTouched();
      return n;
    }
    if (field === 't') {
      let t = clamp(raw, 0, 999);
      if (!p.float) t = Math.round(t);
      p.t = t;
      this.rememberPattern(p);
      this.patternTouched();
      return t;
    }
    if (field === 'rotate') {
      const d = clamp(raw, 0, 360);
      p.phase = d / 360;
      this.rememberPattern(p);
      this.patternTouched();
      return Math.round(d);
    }
    // positive bloats the frame outward, negative insets it
    const m = clamp(roundTo(raw, 1), -5, 5);
    p.margin = m;
    this.rememberPattern(p);
    this.patternTouched();
    return m;
  }

  setPatternFloat(on: boolean): void {
    const item = this.selectedItem();
    const p = item?.pattern;
    if (!item || !p || p.float === on) return;
    this.commitSheet((dr) => {
      const it = dr.items.find((i) => i.id === item.id);
      const pp = it?.pattern;
      if (!pp) return;
      pp.float = on;
      if (!on) pp.t = clamp(Math.round(pp.t), 0, 999);
      this.rememberPattern(pp);
    });
    this.afterCommit(true);
  }

  /** Switch the weave formula; T gets a preset that shows the chosen style off. */
  setPatternStyle(style: WeaveStyle): void {
    const item = this.selectedItem();
    const p = item?.pattern;
    if (!item || !p) return;
    const next = normaliseWeaveStyle(style);
    if (normaliseWeaveStyle(p.style) === next) return;
    if (this.editor) this.applyEditor();
    this.commitSheet((dr) => {
      const it = dr.items.find((i) => i.id === item.id);
      const pp = it?.pattern;
      if (!pp) return;
      pp.style = next;
      const t = defaultTForStyle(next, pp.n);
      pp.t = pp.float ? t : Math.round(t);
      this.rememberPattern(pp);
    });
    this.afterCommit(false);
  }

  // ================================================================ draft tools

  /** Ghost corners proposed for the polygon being drawn (only when "Propose next point" is ticked). */
  draftGhosts(): GhostPoint[] {
    if (!this.ghostPropose || this.section !== 'draw' || this.tool !== 'polygon') return [];
    const d = this.draft;
    if (!d || d.kind !== 'polygon' || d.points.length < 2) return [];
    return polygonGhosts(d.points);
  }

  private createSnap(raw: Vec2): { p: Vec2; snap: SnapResult | null } {
    if (!this.snapEnabled) return { p: raw, snap: null };
    const radius = this.snapRadius();
    // a ghost proposal of the polygon draft wins when the pointer is close to it
    let ghost: { g: GhostPoint; d: number } | null = null;
    for (const g of this.draftGhosts()) {
      const d = dist(raw, g.p);
      if (d <= radius && (!ghost || d < ghost.d)) ghost = { g, d };
    }
    if (ghost) {
      const g = ghost.g;
      const p = { x: g.p.x, y: g.p.y };
      const label =
        g.kind === 'straight'
          ? `Same line · ${fmtNum(g.len, 1)} mm`
          : `Same corner · ${fmtNum(g.len, 1)} mm · ${fmtNum(g.ang, 1)}°`;
      return { p, snap: { p, kind: 'ghost', label } };
    }
    const s = findSnap(this.doc, raw, radius, {});
    return { p: s ? s.p : raw, snap: s };
  }

  private closeCandidate(screen: Vec2): boolean {
    const d = this.draft;
    if (!d || d.kind !== 'polygon' || d.points.length < 3) return false;
    const s = this.view.toScreen(d.points[0].x, d.points[0].y);
    return Math.hypot(s.x - screen.x, s.y - screen.y) <= SNAP_PX + 2;
  }

  private creationTap(world: Vec2, screen: Vec2): void {
    const sn = this.createSnap(world).p;
    if (this.tool === 'polygon') {
      const d = this.draft;
      if (!d) {
        this.vertexSel = null;
        this.draft = { kind: 'polygon', points: [sn] };
      } else if (d.kind === 'polygon') {
        if (this.closeCandidate(screen)) {
          this.finishPolygon();
          return;
        }
        const last = d.points[d.points.length - 1];
        if (dist(last, sn) >= 0.2) d.points.push(sn);
      }
    } else if (this.tool === 'circle') {
      const d = this.draft;
      if (!d) {
        this.vertexSel = null;
        this.draft = { kind: 'circle', center: sn, radius: null };
      } else if (d.kind === 'circle') {
        const r = dist(d.center, sn);
        if (r >= 1) {
          this.finishCircle(r);
          return;
        }
      }
    } else if (this.tool === 'line') {
      const d = this.draft;
      if (!d) {
        this.vertexSel = null;
        this.draft = { kind: 'line', points: [sn] };
      } else if (d.kind === 'line' && d.points.length === 1) {
        if (dist(d.points[0], sn) >= 0.2) {
          d.points.push(sn);
          this.finishLine();
          return;
        }
      }
    } else if (this.tool === 'square' || this.tool === 'rect' || this.tool === 'triangle') {
      const d = this.draft;
      if (!d) {
        this.vertexSel = null;
        this.draft = { kind: 'shape', shape: this.tool, start: sn };
      } else if (d.kind === 'shape') {
        const pts = shapePreview(d.shape, d.start, sn);
        if (pts) {
          this.finishPolygonPoints(pts, d.shape === 'triangle');
          return;
        }
      }
    } else if (this.tool === 'text') {
      this.createTextItem(sn);
      return;
    }
    this.draw();
  }

  /** Text tool: tap places a text item at the tapped anchor and focuses the text field. */
  private createTextItem(at: Vec2): void {
    const out: { item: Item | null } = { item: null };
    this.commitSheet((dr) => {
      const n = ++dr.counters.text;
      const item: Item = {
        id: newId(),
        kind: 'text',
        name: `Text ${n}`,
        color: paletteColor(dr.items.length),
        points: [{ x: at.x, y: at.y }],
        rotation: 0,
        pattern: null,
        text: 'Text',
        font: TEXT_DEFAULTS.font,
        fontSize: TEXT_DEFAULTS.size,
        tracking: TEXT_DEFAULTS.tracking,
        leading: TEXT_DEFAULTS.leading,
        textStyle: TEXT_DEFAULTS.style,
        hatch: TEXT_DEFAULTS.hatch,
        textAlign: TEXT_DEFAULTS.align,
        hatchAngle: TEXT_DEFAULTS.hatchAngle,
      };
      dr.items.push(item);
      out.item = item;
    });
    if (out.item) {
      this.finalizeNewItem(out.item);
      const inp = this.panel.querySelector<HTMLTextAreaElement>('textarea[data-text-content]');
      if (inp) {
        inp.focus();
        inp.select();
      }
    }
  }

  private draftFinish(): void {
    const d = this.draft;
    if (!d) return;
    if (d.kind === 'polygon') this.finishPolygon();
    else if (d.kind === 'line') this.finishLine();
  }

  private draftUndoPoint(): void {
    const d = this.draft;
    if (!d) return;
    if (d.kind === 'polygon') {
      d.points.pop();
      if (!d.points.length) this.draft = null;
    } else if (d.kind === 'line') {
      d.points.pop();
      if (!d.points.length) this.draft = null;
    } else {
      this.draft = null;
    }
    this.draw();
  }

  cancelDraft(): void {
    if (!this.draft) return;
    this.draft = null;
    this.snapShown = null;
    this.draw();
  }

  private finalizeNewItem(item: Item): void {
    this.draft = null;
    this.editor = null;
    this.snapShown = null;
    this.tool = 'select';
    this.selectedId = item.id;
    this.vertexSel = null;
    this.afterCommit(true);
  }

  private finishPolygon(): void {
    const d = this.draft;
    if (!d || d.kind !== 'polygon' || d.points.length < 3) {
      toast('A polygon needs at least three points', 'err');
      return;
    }
    if (Math.abs(signedArea(d.points)) < 0.5) {
      toast('That outline is too small', 'err');
      return;
    }
    this.finishPolygonPoints(d.points);
  }

  /** Finish any polygon (hand-drawn or a premade Square / Rectangle / Triangle). */
  private finishPolygonPoints(points: Vec2[], equi = false): void {
    const out: { item: Item | null } = { item: null };
    this.commitSheet((dr) => {
      const n = ++dr.counters.polygon;
      const item: Item = {
        id: newId(),
        kind: 'polygon',
        name: `Polygon ${n}`,
        color: paletteColor(dr.items.length),
        points: points.map((p) => ({ x: p.x, y: p.y })),
        rotation: 0,
        pattern: null,
        ...(equi ? { equi: true } : {}),
      };
      dr.items.push(item);
      out.item = item;
    });
    if (out.item) this.finalizeNewItem(out.item);
  }

  private finishLine(): void {
    const d = this.draft;
    if (!d || d.kind !== 'line' || d.points.length < 2) return;
    if (dist(d.points[0], d.points[1]) < 0.2) {
      toast('That line is too short', 'err');
      return;
    }
    const out: { item: Item | null } = { item: null };
    this.commitSheet((dr) => {
      const n = ++dr.counters.line;
      const item: Item = {
        id: newId(),
        kind: 'line',
        name: `Line ${n}`,
        color: paletteColor(dr.items.length),
        points: d.points.map((p) => ({ ...p })),
        rotation: 0,
        pattern: null,
      };
      dr.items.push(item);
      out.item = item;
    });
    if (out.item) this.finalizeNewItem(out.item);
  }

  private finishCircle(radius: number): void {
    const d = this.draft;
    if (!d || d.kind !== 'circle') return;
    const out: { item: Item | null } = { item: null };
    this.commitSheet((dr) => {
      const n = ++dr.counters.circle;
      const item: Item = {
        id: newId(),
        kind: 'circle',
        name: `Circle ${n}`,
        color: paletteColor(dr.items.length),
        points: [{ x: d.center.x, y: d.center.y }],
        radius: Math.max(1, radius),
        rotation: 0,
        pattern: null,
      };
      dr.items.push(item);
      out.item = item;
    });
    if (out.item) this.finalizeNewItem(out.item);
  }

  // ================================================================ segment editing popover

  private segInfo(target: PillTarget): {
    pointIndex: number;
    prevPoint: Vec2;
    zPoint: Vec2 | null;
    side: 1 | -1;
    len: number;
    ang: number;
    basePoints: Vec2[];
    anchor: Vec2;
    first: boolean;
  } | null {
    let z: Vec2 | null;
    let b: Vec2;
    let c: Vec2;
    let idx: number;
    let pts: Vec2[];
    if (target.type === 'draft') {
      const d = this.draft;
      if (!d || (d.kind !== 'polygon' && d.kind !== 'line') || d.points.length < 2) return null;
      idx = d.points.length - 1;
      pts = d.points;
      b = pts[idx - 1];
      c = pts[idx];
      z = idx >= 2 ? pts[idx - 2] : null;
    } else {
      if (target.type !== 'vertex') return null;
      const item = findItem(this.doc, target.itemId);
      if (!item || item.kind !== 'polygon') return null;
      const n = item.points.length;
      const i = target.index;
      if (i < 0 || i >= n || n < 3) return null;
      idx = i;
      pts = item.points;
      b = pts[(i - 1 + n) % n];
      c = pts[i];
      z = pts[(i - 2 + n) % n];
    }
    const info = segmentInfo(z ? { ...z } : null, b, c);
    let side: 1 | -1 = 1;
    if (z) side = normDeg(angleOf(b, c) - angleOf(z, b)) < 0 ? -1 : 1;
    return {
      pointIndex: idx,
      prevPoint: { ...b },
      zPoint: z ? { ...z } : null,
      side,
      len: info.len,
      ang: info.ang,
      basePoints: pts.map((p) => ({ ...p })),
      anchor: midOf(b, c),
      first: info.first,
    };
  }

  private openEditor(target: PillTarget): void {
    if (this.editor) this.applyEditor();
    const flip = document.getElementById('pop-flip');
    if (target.type === 'equi') {
      const item = findItem(this.doc, target.itemId);
      if (!item || !isEqui(item)) return;
      this.hist.begin();
      this.editor = {
        target,
        pointIndex: -1,
        prevPoint: { ...item.points[0] },
        zPoint: null,
        side: 1,
        basePoints: item.points.map((p) => ({ ...p })),
        len: baseSide(item),
        ang: baseAngle(item),
        first: false,
        anchor: midOf(item.points[0], item.points[1]),
      };
      this.popL1.textContent = 'Side';
      this.popL2.textContent = 'Base angle';
      if (flip) flip.hidden = true;
      this.popProposeRow.hidden = true;
      this.popI1.value = fmtNum(baseSide(item), 1);
      this.popI2.value = fmtNum(baseAngle(item), 1);
      this.draw();
      this.popI1.focus();
      this.popI1.select();
      return;
    }
    const info = this.segInfo(target);
    if (!info) return;
    if (target.type === 'vertex') this.hist.begin();
    else if (this.draft) this.hist.end(); // drafts are not part of history
    this.editor = {
      target,
      pointIndex: info.pointIndex,
      prevPoint: info.prevPoint,
      zPoint: info.zPoint,
      side: info.side,
      basePoints: info.basePoints,
      len: info.len,
      ang: info.ang,
      first: info.first,
      anchor: info.anchor,
    };
    this.popL1.textContent = 'Length';
    this.popL2.textContent = info.first ? 'Angle from +X' : 'Angle';
    if (flip) flip.hidden = info.first;
    // the "Propose next point" tick-box only makes sense while drawing a polygon
    this.popProposeRow.hidden = !(target.type === 'draft' && this.draft?.kind === 'polygon');
    this.popPropose.checked = this.ghostPropose;
    this.popI1.value = fmtNum(info.len, 1);
    this.popI2.value = fmtNum(info.ang, 1);
    this.draw();
    this.popI1.focus();
    this.popI1.select();
  }

  private onEditorInput(): void {
    const ed = this.editor;
    if (!ed) return;
    const tri = ed.target.type === 'equi';
    const l = evalNumeric(this.popI1.value);
    if (l !== null) ed.len = Math.max(tri ? 0.5 : 0.1, l);
    const a = evalNumeric(this.popI2.value);
    if (a !== null) ed.ang = tri || ed.first ? normDeg(a) : clamp(a, 0, 180);
    this.applyEditorValues();
  }

  /** ArrowUp / ArrowDown inside the pill editor: length or angle by 1. */
  private nudgeEditor(which: 1 | 2, dir: number): void {
    const ed = this.editor;
    if (!ed) return;
    const tri = ed.target.type === 'equi';
    if (which === 1) ed.len = Math.max(tri ? 0.5 : 0.1, ed.len + dir);
    else ed.ang = tri || ed.first ? normDeg(ed.ang + dir) : clamp(ed.ang + dir, 0, 180);
    this.popI1.value = fmtNum(ed.len, 1);
    this.popI2.value = fmtNum(ed.ang, 1);
    this.applyEditorValues();
  }

  /** Flip which side of the previous segment the angle is measured on. */
  toggleEditorSide(): void {
    const ed = this.editor;
    if (!ed || ed.first || ed.target.type === 'equi') return;
    ed.side = ed.side === 1 ? -1 : 1;
    this.applyEditorValues();
  }

  private normalizeEditorFields(): void {
    const ed = this.editor;
    if (!ed) return;
    this.popI1.value = fmtNum(ed.len, 1);
    this.popI2.value = fmtNum(ed.ang, 1);
  }

  private applyEditorValues(): void {
    const ed = this.editor;
    if (!ed) return;
    if (ed.target.type === 'equi') {
      // triangle tool: side + base heading relative to the canvas, spun around its own centre
      const item = findItem(this.doc, ed.target.itemId);
      if (!item || !isEqui(item)) return;
      const base = ed.basePoints;
      const piv = ringCentroid(base);
      const baseAng = angleOf(base[0], base[1]);
      const baseLen = dist(base[0], base[1]);
      const turn = normDeg(ed.ang - baseAng);
      const k = baseLen > 1e-6 ? ed.len / baseLen : 1;
      item.points = base.map((p) => {
        const r = rotateAround(p, piv, turn);
        return { x: piv.x + (r.x - piv.x) * k, y: piv.y + (r.y - piv.y) * k };
      });
      this.draw();
      this.refreshLive();
      return;
    }
    let p: Vec2;
    if (ed.first || !ed.zPoint) {
      p = polar(ed.prevPoint, ed.ang, ed.len);
    } else {
      // smaller angle on the chosen side: direction = beta ± angle, beta = B→Z
      const beta = angleOf(ed.prevPoint, ed.zPoint);
      p = polar(ed.prevPoint, beta - ed.side * ed.ang, ed.len);
    }
    if (ed.target.type === 'draft') {
      const d = this.draft;
      if (d && (d.kind === 'polygon' || d.kind === 'line') && d.points[ed.pointIndex]) {
        d.points[ed.pointIndex] = p;
      }
    } else {
      const item = findItem(this.doc, ed.target.itemId);
      if (item && item.points[ed.pointIndex]) item.points[ed.pointIndex] = p;
    }
    this.draw();
    this.refreshLive();
  }

  private applyEditor(): void {
    if (!this.editor) return;
    this.hist.end();
    this.editor = null;
    this.normalizeEditorFields();
    this.refreshLive();
    this.updateHistButtons();
    this.save();
    this.draw();
  }

  private cancelEditor(): void {
    const ed = this.editor;
    if (!ed) return;
    if (ed.target.type === 'draft') {
      const d = this.draft;
      if (d && (d.kind === 'polygon' || d.kind === 'line')) d.points = ed.basePoints;
    } else {
      const item = findItem(this.doc, ed.target.itemId);
      if (item) item.points = ed.basePoints;
    }
    this.hist.end();
    this.editor = null;
    this.refreshLive();
    this.updateHistButtons();
    this.draw();
  }

  // ================================================================ handles & gestures

  private getHandles(item: Item): Handle[] {
    const hs: Handle[] = [];
    const b = itemBBox(item);
    if (item.kind === 'polygon' || item.kind === 'line') {
      item.points.forEach((p, i) => hs.push({ kind: 'vertex', p, index: i }));
    } else if (item.kind === 'circle') {
      const c = item.points[0] ?? { x: 0, y: 0 };
      hs.push({ kind: 'radius', p: { x: c.x + Math.max(0.5, item.radius ?? 1), y: c.y }, index: 0 });
    }
    const corners: Array<{ key: Corner; p: Vec2 }> = [
      { key: 'sw', p: { x: b.minX, y: b.minY } },
      { key: 'se', p: { x: b.maxX, y: b.minY } },
      { key: 'ne', p: { x: b.maxX, y: b.maxY } },
      { key: 'nw', p: { x: b.minX, y: b.maxY } },
    ];
    const tolW = 6 / this.view.scale;
    for (const c of corners) {
      if (item.kind !== 'circle' && item.points.some((p) => dist(p, c.p) <= tolW)) continue;
      hs.push({ kind: 'scale', p: c.p, index: 0, corner: c.key });
    }
    if (item.kind !== 'circle') {
      hs.push({ kind: 'rotate', p: { x: b.cx, y: b.maxY + ROTATE_OFFSET_PX / this.view.scale }, index: 0 });
    }
    return hs;
  }

  private getGroupHandles(items: Item[]): Handle[] {
    const b = unionBBox(items);
    return [
      { kind: 'scale', p: { x: b.minX, y: b.minY }, index: 0, corner: 'sw' },
      { kind: 'scale', p: { x: b.maxX, y: b.minY }, index: 0, corner: 'se' },
      { kind: 'scale', p: { x: b.maxX, y: b.maxY }, index: 0, corner: 'ne' },
      { kind: 'scale', p: { x: b.minX, y: b.maxY }, index: 0, corner: 'nw' },
      { kind: 'rotate', p: { x: b.cx, y: b.maxY + ROTATE_OFFSET_PX / this.view.scale }, index: 0 },
    ];
  }

  private handleAt(screen: Vec2): Handle | null {
    const items = this.selectedItems();
    if (!items.length) return null;
    const hs = items.length > 1 ? this.getGroupHandles(items) : this.getHandles(items[0]);
    let best: Handle | null = null;
    let bestScore = Infinity;
    for (const hd of hs) {
      const s = this.view.toScreen(hd.p.x, hd.p.y);
      const d = Math.hypot(screen.x - s.x, screen.y - s.y);
      const reach = hd.kind === 'rotate' ? 15 : hd.kind === 'vertex' || hd.kind === 'radius' ? 13 : 12;
      if (d > reach) continue;
      const score = d - (hd.kind === 'vertex' || hd.kind === 'radius' ? 4 : hd.kind === 'rotate' ? 2 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = hd;
      }
    }
    return best;
  }

  private beginMoveGesture(leadId: string, gb: GestureBase): void {
    const items = this.selectedItems();
    if (!items.length) return;
    const lead = items.find((i) => i.id === leadId) ?? items[0];
    if (!lead) return;
    this.hist.begin();
    const bases: MoveBase[] = items.map((it) => ({ id: it.id, item: structuredClone(it) }));
    // grabbed point: the grabbed item's point of interest nearest to the pointer
    const pois = movePois(lead);
    let grabIndex = -1;
    let bestD = this.snapRadius();
    for (let i = 0; i < pois.length; i++) {
      const d = dist(gb.downWorld, pois[i].p);
      if (d <= bestD) {
        bestD = d;
        grabIndex = i;
      }
    }
    this.gesture = {
      type: 'move',
      pid: gb.pid,
      downScreen: gb.downScreen,
      downWorld: gb.downWorld,
      leadId: lead.id,
      bases,
      grabIndex,
    };
    this.draw();
  }

  private beginHandleGesture(hd: Handle, gb: GestureBase): void {
    const items = this.selectedItems();
    if (!items.length) return;
    if (items.length > 1) {
      const gbBox = unionBBox(items);
      const bases: MoveBase[] = items.map((it) => ({ id: it.id, item: structuredClone(it) }));
      if (hd.kind === 'scale') {
        const key = hd.corner ?? 'se';
        const anchor: Vec2 =
          key === 'sw'
            ? { x: gbBox.maxX, y: gbBox.maxY }
            : key === 'se'
              ? { x: gbBox.minX, y: gbBox.maxY }
              : key === 'ne'
                ? { x: gbBox.minX, y: gbBox.minY }
                : { x: gbBox.maxX, y: gbBox.minY };
        const corner: Vec2 = {
          x: key === 'sw' || key === 'nw' ? gbBox.minX : gbBox.maxX,
          y: key === 'sw' || key === 'se' ? gbBox.minY : gbBox.maxY,
        };
        this.hist.begin();
        this.gesture = {
          type: 'scaleGroup',
          pid: gb.pid,
          downScreen: gb.downScreen,
          downWorld: gb.downWorld,
          bases,
          anchor,
          corner,
          cornerKey: key,
        };
      } else {
        const pivot = { x: gbBox.cx, y: gbBox.cy };
        const startAngle = deg(Math.atan2(gb.downWorld.y - pivot.y, gb.downWorld.x - pivot.x));
        this.hist.begin();
        this.gesture = {
          type: 'rotateGroup',
          pid: gb.pid,
          downScreen: gb.downScreen,
          downWorld: gb.downWorld,
          bases,
          pivot,
          startAngle,
        };
      }
      this.draw();
      return;
    }
    const item = items[0];
    const b = itemBBox(item);
    if (hd.kind === 'vertex') {
      this.vertexSel = null;
      this.hist.begin();
      this.gesture = { type: 'vertex', pid: gb.pid, downScreen: gb.downScreen, downWorld: gb.downWorld, itemId: item.id, index: hd.index, base: structuredClone(item) };
    } else if (hd.kind === 'radius') {
      this.hist.begin();
      this.gesture = { type: 'radius', pid: gb.pid, downScreen: gb.downScreen, downWorld: gb.downWorld, itemId: item.id, base: structuredClone(item) };
    } else if (hd.kind === 'scale') {
      const key = hd.corner ?? 'se';
      const anchor: Vec2 =
        key === 'sw' ? { x: b.maxX, y: b.maxY } : key === 'se' ? { x: b.minX, y: b.maxY } : key === 'ne' ? { x: b.minX, y: b.minY } : { x: b.maxX, y: b.minY };
      const corner: Vec2 = {
        x: key === 'sw' || key === 'nw' ? b.minX : b.maxX,
        y: key === 'sw' || key === 'se' ? b.minY : b.maxY,
      };
      this.hist.begin();
      this.gesture = { type: 'scale', pid: gb.pid, downScreen: gb.downScreen, downWorld: gb.downWorld, itemId: item.id, base: structuredClone(item), anchor, corner, cornerKey: key };
    } else {
      const pivot = { x: b.cx, y: b.cy };
      const startAngle = deg(Math.atan2(gb.downWorld.y - pivot.y, gb.downWorld.x - pivot.x));
      this.hist.begin();
      this.gesture = { type: 'rotate', pid: gb.pid, downScreen: gb.downScreen, downWorld: gb.downWorld, itemId: item.id, base: structuredClone(item), pivot, startAngle, baseRot: item.rotation };
    }
    this.draw();
  }

  private endDragGesture(): void {
    this.hist.end();
    this.gesture = null;
    this.snapShown = null;
    this.refreshLive();
    this.updateHistButtons();
    this.save();
    this.draw();
  }

  private clearLongPress(): void {
    if (this.longPressTimer) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = 0;
    }
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.blurPanelField();
    this.clearLongPress();
    const s = this.localPoint(e);
    this.hoverScreen = s;
    this.hoverWorld = this.view.toWorld(s.x, s.y);
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer */
    }
    if (this.editor) {
      this.applyEditor();
      return;
    }
    this.pointers.set(e.pointerId, s);
    if (this.pointers.size > 2) return;

    if (this.pointers.size === 1) {
      this.dragMoved = false;
      const gb: GestureBase = { pid: e.pointerId, downScreen: s, downWorld: this.hoverWorld };
      if (this.section === 'draw' && this.tool === 'select' && !this.draft) {
        // Ctrl/⌘-drag draws a selection box; a Ctrl/⌘-tap on a shape toggles just that shape
        if (e.ctrlKey || e.metaKey) {
          this.snapShown = null;
          this.lastTap = null;
          this.gesture = { type: 'marquee', ...gb };
          return;
        }
        const hd = this.selectedItems().length ? this.handleAt(s) : null;
        if (hd) {
          // a vertex tap keeps the previous tap so a double-tap on it can remove the node
          if (hd.kind !== 'vertex') this.lastTap = null;
          this.beginHandleGesture(hd, gb);
          return;
        }
        const item = this.itemAtWorld(this.hoverWorld);
        if (item) {
          // Shift-click toggles membership and does not start a move
          if (e.shiftKey) {
            this.toggleSelectItem(item.id);
            this.gesture = null;
            return;
          }
          const prev = { ids: [...this.selection], primary: this._selectedId };
          if (!this.selection.has(item.id)) this.selectItem(item.id);
          this.beginMoveGesture(item.id, gb);
          // Touch: press-and-hold toggles this shape in/out of the selection (no drag)
          if (e.pointerType === 'touch') {
            this.longPressTimer = window.setTimeout(() => {
              this.longPressTimer = 0;
              if (this.dragMoved || !this.gesture || this.gesture.type !== 'move') return;
              const mg = this.gesture;
              // discard any sub-threshold finger jitter so the hold never moves the shapes
              for (const b of mg.bases) {
                const it = findItem(this.doc, b.id);
                if (it) it.points = b.item.points.map((q) => ({ ...q }));
              }
              this.hist.end(); // nothing moved during the hold
              this.gesture = null;
              this.snapShown = null;
              this.lastTap = null;
              this.restoreSelection(prev.ids, prev.primary);
              this.toggleSelectItem(item.id);
            }, 480);
          }
          return;
        }
      }
      this.gesture = { type: 'pan', ...gb, sx: s.x, sy: s.y, tx: this.view.tx, ty: this.view.ty };
      return;
    }

    // second pointer -> pinch
    if (this.gesture) {
      if (this.gesture.type === 'marquee') {
        this.gesture = null;
        this.draw();
      } else if (this.gesture.type === 'pan' || this.gesture.type === 'pinch') this.gesture = null;
      else this.endDragGesture();
    }
    const [a, b] = [...this.pointers.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const w = this.view.toWorld(mid.x, mid.y);
    this.gesture = {
      type: 'pinch',
      d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      scale0: this.view.scale,
      wx: w.x,
      wy: w.y,
    };
  }

  private onPointerMove(e: PointerEvent): void {
    const s = this.localPoint(e);
    this.hoverScreen = s;
    this.hoverWorld = this.view.toWorld(s.x, s.y);
    const prev = this.pointers.get(e.pointerId);
    if (!prev) {
      if (!this.gesture) {
        this.updateCursor();
        if (this.section === 'draw' && !this.editor && (this.draft || this.tool !== 'select')) this.draw();
      }
      return;
    }
    this.pointers.set(e.pointerId, s);
    const g = this.gesture;
    if (!g) return;

    if (g.type === 'pinch') {
      if (this.pointers.size < 2) return;
      const [a, b] = [...this.pointers.values()];
      const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.view.scale = clamp(g.scale0 * (d / g.d0), 0.12, 24);
      this.view.tx = mid.x - g.wx * this.view.scale;
      this.view.ty = mid.y + g.wy * this.view.scale;
      this.viewDirty = true;
      this.clampView();
      this.draw();
      return;
    }
    if (g.pid !== e.pointerId) return;
    if (Math.hypot(s.x - g.downScreen.x, s.y - g.downScreen.y) > DRAG_PX) {
      this.dragMoved = true;
      this.clearLongPress();
      this.lastTap = null;
    }

    if (g.type === 'pan') {
      if (!this.dragMoved) return;
      this.view.tx = g.tx + (s.x - g.sx);
      this.view.ty = g.ty + (s.y - g.sy);
      this.viewDirty = true;
      this.clampView();
      this.draw();
      return;
    }

    if (g.type === 'marquee') {
      // just redraw the selection box + live touched-shape count; selection changes on release
      if (this.dragMoved) this.draw();
      return;
    }

    const w = this.hoverWorld;
    if (g.type === 'move') {
      const raw = sub(w, g.downWorld);
      // every point of interest of every moving shape can catch corners, centres
      // and edges of the rest of the drawing (the grabbed point also catches the mm grid)
      const snapRes = this.snapEnabled
        ? snapMoveMany(this.doc, g.bases.map((b) => b.item), raw, this.snapRadius(), g.leadId, g.grabIndex, true)
        : { delta: raw, snap: null };
      this.snapShown = snapRes.snap;
      for (const b of g.bases) {
        const item = findItem(this.doc, b.id);
        if (!item) continue;
        const m = structuredClone(b.item);
        moveItem(m, snapRes.delta.x, snapRes.delta.y);
        item.points = m.points;
      }
    } else if (g.type === 'vertex') {
      const item = findItem(this.doc, g.itemId);
      if (!item || !item.points[g.index]) return;
      let p = w;
      let snap: SnapResult | null = null;
      if (this.snapEnabled) {
        snap = findSnap(this.doc, w, this.snapRadius(), {
          excludeEdgesOf: g.itemId,
          skipCorner: { itemId: g.itemId, index: g.index },
        });
        if (snap) p = snap.p;
      }
      item.points[g.index] = p;
      this.snapShown = snap && snap.kind !== 'grid' ? snap : null;
    } else if (g.type === 'radius') {
      const item = findItem(this.doc, g.itemId);
      if (!item || item.kind !== 'circle' || !item.points[0]) return;
      let p = w;
      let snap: SnapResult | null = null;
      if (this.snapEnabled) {
        snap = findSnap(this.doc, w, this.snapRadius(), { excludeItemId: g.itemId });
        if (snap) p = snap.p;
      }
      item.radius = Math.max(0.5, dist(item.points[0], p));
      this.snapShown = snap && snap.kind !== 'grid' ? snap : null;
    } else if (g.type === 'scale') {
      const item = findItem(this.doc, g.itemId);
      if (!item) return;
      const baseV = sub(g.corner, g.anchor);
      const curV = sub(w, g.anchor);
      const denom = Math.max(1e-6, baseV.x * baseV.x + baseV.y * baseV.y);
      const k = clamp((curV.x * baseV.x + curV.y * baseV.y) / denom, 0.02, 100);
      const m = structuredClone(g.base);
      scaleItem(m, g.anchor, k);
      item.points = m.points;
      if (m.radius !== undefined) item.radius = m.radius;
      if (m.fontSize !== undefined) item.fontSize = m.fontSize;
      if (m.tracking !== undefined) item.tracking = m.tracking;
      this.snapShown = null;
    } else if (g.type === 'rotate') {
      const item = findItem(this.doc, g.itemId);
      if (!item) return;
      const a = deg(Math.atan2(w.y - g.pivot.y, w.x - g.pivot.x));
      let delta = a - g.startAngle;
      if (this.snapEnabled) {
        const target = Math.round((g.baseRot + delta) / 15) * 15;
        delta = target - g.baseRot;
      }
      const m = structuredClone(g.base);
      rotateItem(m, g.pivot, delta);
      item.points = m.points;
      item.rotation = m.rotation;
      this.snapShown = null;
    } else if (g.type === 'scaleGroup') {
      const baseV = sub(g.corner, g.anchor);
      const curV = sub(w, g.anchor);
      const denom = Math.max(1e-6, baseV.x * baseV.x + baseV.y * baseV.y);
      const k = clamp((curV.x * baseV.x + curV.y * baseV.y) / denom, 0.02, 100);
      for (const b of g.bases) {
        const item = findItem(this.doc, b.id);
        if (!item) continue;
        const m = structuredClone(b.item);
        scaleItem(m, g.anchor, k);
        item.points = m.points;
        if (m.radius !== undefined) item.radius = m.radius;
        if (m.fontSize !== undefined) item.fontSize = m.fontSize;
        if (m.tracking !== undefined) item.tracking = m.tracking;
      }
      this.snapShown = null;
    } else if (g.type === 'rotateGroup') {
      const a = deg(Math.atan2(w.y - g.pivot.y, w.x - g.pivot.x));
      let delta = a - g.startAngle;
      if (this.snapEnabled) delta = Math.round(delta / 15) * 15;
      for (const b of g.bases) {
        const item = findItem(this.doc, b.id);
        if (!item) continue;
        const m = structuredClone(b.item);
        rotateItem(m, g.pivot, delta);
        item.points = m.points;
        item.rotation = m.rotation;
      }
      this.snapShown = null;
    }
    this.draw();
    this.refreshLive();
  }

  private onPointerUp(e: PointerEvent): void {
    this.clearLongPress();
    const had = this.pointers.has(e.pointerId);
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g) return;
    if (g.type === 'pinch') {
      if (this.pointers.size === 0) this.gesture = null;
      return;
    }
    if (g.pid !== e.pointerId) return;
    if (g.type === 'pan') {
      const wasTap = !this.dragMoved && this.pointers.size === 0;
      this.gesture = null;
      if (wasTap && had) this.onTap(g.downWorld, g.downScreen);
      else if (!wasTap) this.draw();
      return;
    }
    const wasTap = !this.dragMoved && this.pointers.size === 0 && had;
    const drag = g;
    if (drag.type === 'marquee') {
      const rel = this.localPoint(e);
      const endWorld = this.view.toWorld(rel.x, rel.y);
      this.hoverScreen = rel;
      this.hoverWorld = endWorld;
      const rect = wasTap ? null : bboxOf([drag.downWorld, endWorld]);
      this.gesture = null;
      this.snapShown = null;
      if (wasTap) {
        this.lastTap = null;
        // Ctrl/⌘-tap: toggle the shape under the pointer, or clear on empty sheet as before
        const item = this.itemAtWorld(drag.downWorld);
        if (item) this.toggleSelectItem(item.id);
        else this.onTap(drag.downWorld, drag.downScreen);
      } else if (rect) {
        this.selectInMarquee(rect);
      } else {
        this.draw();
      }
      return;
    }
    this.endDragGesture();
    if (wasTap && drag.type === 'vertex') {
      this.registerVertexTap(drag.itemId, drag.index, drag.downScreen, e.pointerType);
    } else if (wasTap && drag.type === 'move') {
      // a plain tap on a member of a multi-selection collapses to that shape
      if (this.selection.size > 1) this.selectItem(drag.leadId);
      this.registerShapeTap(drag.downWorld, drag.downScreen, e.pointerType);
    }
  }

  /**
   * A tap on a shape (no drag). Two quick taps at (nearly) the same spot add a
   * node to the selected polygon at the nearest edge — mouse double-click and
   * touch double-tap both arrive here.
   */
  private registerShapeTap(world: Vec2, screen: Vec2, pointerType: string): void {
    if (this.section !== 'draw' || this.tool !== 'select' || this.editor || this.draft) {
      this.lastTap = null;
      return;
    }
    const now = performance.now();
    const prev = this.lastTap;
    const touch = pointerType === 'touch';
    const windowMs = touch ? 450 : 500;
    const reachPx = touch ? 26 : 20;
    if (prev && prev.kind === 'shape' && now - prev.t <= windowMs && Math.hypot(screen.x - prev.screen.x, screen.y - prev.screen.y) <= reachPx) {
      this.lastTap = null;
      // generous reach: touch fingers cover the edge
      this.addNodeNear(world, (touch ? 22 : 12) / this.view.scale);
      return;
    }
    this.lastTap = { t: now, screen: { x: screen.x, y: screen.y }, kind: 'shape' };
  }

  /**
   * A tap on a polygon vertex handle. One tap shows the vertex + pill; two
   * quick taps on the same vertex remove it — unless only 3 nodes are left.
   */
  private registerVertexTap(itemId: string, index: number, screen: Vec2, pointerType: string): void {
    const item = findItem(this.doc, itemId);
    if (!item || item.kind !== 'polygon' || item.points.length < 3) {
      this.lastTap = null;
      return;
    }
    const now = performance.now();
    const prev = this.lastTap;
    const touch = pointerType === 'touch';
    const windowMs = touch ? 450 : 500;
    const reachPx = touch ? 26 : 20;
    if (
      prev &&
      prev.kind === 'vertex' &&
      prev.itemId === itemId &&
      prev.index === index &&
      now - prev.t <= windowMs &&
      Math.hypot(screen.x - prev.screen.x, screen.y - prev.screen.y) <= reachPx
    ) {
      this.lastTap = null;
      if (item.points.length > 3) {
        this.removePolygonNode(itemId, index);
      } else {
        toast('A polygon needs at least 3 nodes', 'info');
        this.vertexSel = { itemId, index };
        this.draw();
      }
      return;
    }
    this.lastTap = { t: now, screen: { x: screen.x, y: screen.y }, kind: 'vertex', itemId, index };
    this.vertexSel = { itemId, index };
    this.draw();
  }

  private onPointerCancel(e: PointerEvent): void {
    this.clearLongPress();
    this.lastTap = null;
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g) return;
    if (g.type === 'pinch' || g.type === 'pan') {
      if (this.pointers.size === 0) this.gesture = null;
      return;
    }
    if (g.type === 'marquee') {
      if (this.pointers.size === 0) {
        this.gesture = null;
        this.snapShown = null;
        this.draw();
      }
      return;
    }
    this.endDragGesture();
  }

  private onTap(world: Vec2, screen: Vec2): void {
    this.lastTap = null;
    if (this.section === 'draw') {
      if (this.tool === 'select') {
        if (this.selectedId || this.vertexSel || this.selection.size) {
          this.selectedId = null;
          this.vertexSel = null;
          this.updatePanel(true);
          this.draw();
        }
      } else {
        this.creationTap(world, screen);
      }
      return;
    }
    if (this.section === 'layout') {
      // the canvas selection is the same selectedId the panel's "Add selected" uses
      const item = this.itemAtWorld(world);
      const id = item ? item.id : null;
      if (id !== this.selectedId) this.pickLayoutItem(id);
      return;
    }
    // laser section: the sheet only shows the job; a tap sets the software cursor or moves the head
    if (this.section === 'laser') {
      const sh = this.doc.sheet;
      const sheet = { x: clamp(world.x, 0, sh.w), y: clamp(world.y, 0, sh.h) };
      if (this.cursorMode) {
        void this.placeCursorAt(sheet);
        return;
      }
      if (this.goMode) {
        if (!this.grbl?.isConnected) {
          toast('Connect the laser first', 'err');
          return;
        }
        const o = this.originInController();
        void this.grbl
          .goTo(sheet.x + o.x, sheet.y + o.y)
          .catch((err: Error) => toast(err.message, 'err'));
      }
    }
  }

  private updateCursor(): void {
    let c = 'default';
    if (this.section === 'draw') {
      if (this.tool !== 'select') c = 'crosshair';
      else if (this.hoverScreen) {
        if (this.selectedId && this.handleAt(this.hoverScreen)) c = 'pointer';
        else if (this.hoverWorld && this.itemAtWorld(this.hoverWorld)) c = 'move';
      }
    } else if (this.section === 'laser' && this.goMode) c = 'crosshair';
    else if (this.section === 'layout' && this.hoverWorld && this.itemAtWorld(this.hoverWorld)) c = 'pointer';
    this.canvas.style.cursor = c;
  }

  // ================================================================ keyboard

  private onKeyDown(e: KeyboardEvent): void {
    const t = e.target as HTMLElement | null;
    const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    const backdrop = document.getElementById('modal-backdrop');
    if ((backdrop && !backdrop.hidden) || typing) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod) {
      const k = e.key.toLowerCase();
      if (k === 'z') {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
      } else if (k === 'y') {
        e.preventDefault();
        this.redo();
      } else if (k === 'c') {
        this.copySelected();
      } else if (k === 'x') {
        e.preventDefault();
        this.cutSelected();
      } else if (k === 'v') {
        e.preventDefault();
        this.paste();
      } else if (k === 'd') {
        e.preventDefault();
        this.duplicateSelected();
      } else if (k === 'a') {
        e.preventDefault();
        this.selectAllItems();
      }
      return;
    }
    if (e.key === 'Escape') {
      this.handleEscape();
      return;
    }
    if (e.key === 'Enter') {
      if (this.section === 'draw' && this.draft) this.draftFinish();
      return;
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      if (this.section === 'draw' && this.draft) {
        e.preventDefault();
        this.draftUndoPoint();
      } else if (this.section === 'draw' && this.tool === 'select' && this.selectedId) {
        e.preventDefault();
        this.deleteSelected();
      }
      return;
    }
    if (this.section !== 'draw') return;
    const k = e.key.toLowerCase();
    if (k === 'v') this.setTool('select');
    else if (k === 'p') this.setTool('polygon');
    else if (k === 'c') this.setTool('circle');
    else if (k === 'l') this.setTool('line');
    else if (k === 't') this.setTool('text');
    else if (k.startsWith('arrow')) {
      const items = this.selectedItems();
      if (!items.length || this.tool !== 'select') return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0;
      const dy = k === 'arrowdown' ? -step : k === 'arrowup' ? step : 0;
      this.commitSheet((dr) => {
        for (const it of dr.items) if (this.selection.has(it.id)) moveItem(it, dx, dy);
      });
      this.save();
      this.updateHistButtons();
      this.refreshLive();
      this.draw();
    }
  }

  private handleEscape(): void {
    if (this.toolflyOpen) {
      this.closeToolFly();
    } else if (this.editor) {
      this.cancelEditor();
    } else if (this.draft) {
      this.cancelDraft();
    } else if (this.vertexSel) {
      this.vertexSel = null;
      this.draw();
    } else if (this.cursorMode) {
      this.cursorMode = false;
      this.updatePanel(false);
      this.draw();
    } else if (this.goMode) {
      this.goMode = false;
      this.updatePanel(false);
      this.draw();
    } else if (this.selectedId) {
      if (this.section === 'layout') this.pickLayoutItem(null);
      else this.selectItem(null);
    }
  }

  // ================================================================ layout actions

  openAddDialog(): void {
    openDialog({ title: 'Add to layout', body: addDialogBody(this) });
  }

  /** "Add selected" button: one click when there is nothing to choose, a small chooser otherwise. */
  addSelectedToLayout(): void {
    const item = this.selectedItem();
    if (!item) {
      toast('Select a shape on the sheet first', 'info');
      return;
    }
    if (item.kind === 'line') {
      this.addEntry(item.id, 'line');
      return;
    }
    if (item.kind === 'text') {
      if (isStrokeFont(item.font)) {
        this.addEntry(item.id, 'outline');
        return;
      }
      this.openAddTextDialog(item);
      return;
    }
    if (!item.pattern) {
      this.addEntry(item.id, 'outline');
      return;
    }
    this.openAddSelectedDialog(item);
  }

  /** One row of an Add / export chooser (title + explanation + icon). */
  private addMenuRow(
    icon: 'star' | 'frame' | 'shapes' | 'grid' | 'download',
    title: string,
    sub: string,
    run: () => void,
  ): HTMLButtonElement {
    const b = h('button', 'menurow');
    b.type = 'button';
    b.dataset.close = '';
    b.innerHTML = `${iconSvg(icon, 20)}<span><b></b><em></em></span>`;
    b.querySelector('b')!.textContent = title;
    b.querySelector('em')!.textContent = sub;
    b.addEventListener('click', run);
    return b;
  }

  private openAddSelectedDialog(item: Item): void {
    const body = h('div', 'menulist');
    body.append(
      this.addMenuRow('star', 'Pattern', 'The woven strings', () => this.addEntries(item.id, ['pattern'])),
      this.addMenuRow('frame', 'Outline', 'The border only', () => this.addEntries(item.id, ['outline'])),
      this.addMenuRow('shapes', 'Both', 'Pattern first, then the outline', () =>
        this.addEntries(item.id, ['pattern', 'outline']),
      ),
    );
    openDialog({ title: `Add ${item.name}`, body });
  }

  private openAddTextDialog(item: Item): void {
    const body = h('div', 'menulist');
    body.append(
      this.addMenuRow('grid', 'Fill', 'Hatch lines inside the letters', () => this.addEntries(item.id, ['fill'])),
      this.addMenuRow('frame', 'Outline', 'The letter outlines only', () => this.addEntries(item.id, ['outline'])),
      this.addMenuRow('shapes', 'Both', 'Fill first, then the outline', () =>
        this.addEntries(item.id, ['fill', 'outline']),
      ),
    );
    openDialog({ title: `Add ${item.name}`, body });
  }

  /** Select a shape from the Layout canvas or the row names: updates panel, highlight and "Add selected". */
  pickLayoutItem(id: string | null): void {
    if (this.selectedId === id) return;
    if (this.editor) this.applyEditor();
    this.selectedId = id;
    this.vertexSel = null;
    this.updatePanel(false);
    this.draw();
  }

  addEntry(itemId: string, op: Op): void {
    this.addEntries(itemId, [op]);
  }

  /** Append one or more rows for a shape in a single undo step ("Both" = pattern + outline). */
  addEntries(itemId: string, ops: Op[]): void {
    const item = findItem(this.doc, itemId);
    if (!item) return;
    const allowed = ops.filter((op) => opAllowed(item, op));
    if (!allowed.length) return;
    const entries: Entry[] = allowed.map((op) => ({
      id: newId(),
      itemId,
      op,
      power: this.lastSettings.power,
      speed: this.lastSettings.speed,
      passes: op === 'pattern' ? 1 : this.lastSettings.passes,
    }));
    this.commitSheet((dr) => {
      dr.layout.push(...entries);
    });
    this.selectedId = itemId;
    this.vertexSel = null;
    this.save();
    this.updateHistButtons();
    this.updatePanel(false);
    this.draw();
    toast(`${item.name} · ${allowed.map((op) => OP_LABEL[op]).join(' + ')} added`, 'ok');
  }

  /** "Add All" in the Add from drawing dialog: opens a chooser for Fills, Outlines or Both. */
  openAddAllDialog(): void {
    if (!this.doc.items.length) return;
    const body = h('div', 'menulist');
    body.append(
      this.addMenuRow('grid', 'Fills (patterns)', 'Pattern for woven shapes, fill for text', () =>
        this.addAllFromDrawing('fills'),
      ),
      this.addMenuRow('frame', 'Outlines', 'One outline per shape — lines stay lines', () =>
        this.addAllFromDrawing('outlines'),
      ),
      this.addMenuRow(
        'shapes',
        'Both',
        'Each shape in turn: its fill/pattern first, then its outline',
        () => this.addAllFromDrawing('both'),
      ),
    );
    openDialog({ title: 'Add all shapes', body });
  }

  /** The fill-flavoured op for a shape (Pattern for woven shapes, Fill for fillable text), or null. */
  private fillOpOf(item: Item): Op | null {
    if (item.kind === 'line') return null;
    if (item.kind === 'text') return opAllowed(item, 'fill') ? 'fill' : null;
    return item.pattern && opAllowed(item, 'pattern') ? 'pattern' : null;
  }

  /**
   * Add every drawing shape in name order as one undoable step:
   *   fills    – just each shape's Pattern / Fill (shapes without one are skipped)
   *   outlines – just each shape's Outline (a line as Line)
   *   both     – per shape: fill/pattern first, then its outline, then the next shape
   */
  addAllFromDrawing(choice: 'fills' | 'outlines' | 'both'): void {
    const entries: Entry[] = [];
    const mk = (item: Item, op: Op): Entry => ({
      id: newId(),
      itemId: item.id,
      op,
      power: this.lastSettings.power,
      speed: this.lastSettings.speed,
      passes: op === 'pattern' ? 1 : this.lastSettings.passes,
    });
    for (const item of itemsByName(this.doc.items)) {
      const fillOp = this.fillOpOf(item);
      const outlineOp: Op = item.kind === 'line' ? 'line' : 'outline';
      if (choice === 'fills') {
        if (fillOp) entries.push(mk(item, fillOp));
      } else if (choice === 'outlines') {
        entries.push(mk(item, outlineOp));
      } else {
        if (fillOp) entries.push(mk(item, fillOp));
        entries.push(mk(item, outlineOp));
      }
    }
    if (!entries.length) {
      toast(choice === 'fills' ? 'Nothing to fill — no patterned shapes or fillable text' : 'Nothing to add', 'info');
      return;
    }
    this.commitSheet((dr) => {
      dr.layout.push(...entries);
    });
    this.save();
    this.updateHistButtons();
    this.updatePanel(false);
    this.draw();
    toast(`Added ${entries.length} row${entries.length === 1 ? '' : 's'} from the drawing`, 'ok');
  }

  /** Insert a Pause row at the end of the layout list — drag it between pieces. Needs 2+ job rows. */
  addPauseToLayout(): void {
    if (this.layoutEntryCount() < 2) return;
    const pause: PauseItem = { id: newId(), op: 'pause' };
    this.commitSheet((dr) => {
      dr.layout.push(pause);
    });
    this.save();
    this.updateHistButtons();
    this.updatePanel(false);
    this.draw();
    toast('Pause added — drag it between the pieces where the laser should wait', 'ok');
  }

  /** Delete every ticked layout row in one undo step. */
  removeSelectedEntries(): void {
    const ids = new Set(this.layoutSelection);
    if (!ids.size) return;
    let n = 0;
    this.commitSheet((dr) => {
      dr.layout = dr.layout.filter((e) => {
        if (e.op === 'pause' || !ids.has(e.id)) return true;
        n++;
        return false;
      });
    });
    this.clearLayoutSelection();
    this.save();
    this.updateHistButtons();
    this.updatePanel(false);
    this.draw();
    toast(`Removed ${n} entr${n === 1 ? 'y' : 'ies'} from the layout`, 'ok');
  }

  removeEntry(id: string): void {
    this.layoutSelection.delete(id);
    this.commitSheet((dr) => {
      dr.layout = dr.layout.filter((e) => e.id !== id);
    });
    this.save();
    this.updateHistButtons();
    this.updatePanel(false);
    this.draw();
  }

  /**
   * Checkbox click on a layout job row. Plain click toggles just that row and
   * makes it the anchor; Shift-click ticks every job row from the anchor to
   * this row (inclusive) without unticking anything.
   */
  toggleEntrySelected(id: string, range = false): void {
    const rows = this.doc.layout.filter((e): e is Entry => e.op !== 'pause');
    const idx = rows.findIndex((e) => e.id === id);
    if (idx < 0) return;
    if (range) {
      const anchor = this.layoutAnchorId ? rows.findIndex((e) => e.id === this.layoutAnchorId) : -1;
      if (anchor >= 0) {
        const [a, b] = anchor <= idx ? [anchor, idx] : [idx, anchor];
        for (let i = a; i <= b; i++) this.layoutSelection.add(rows[i].id);
        return;
      }
    }
    this.layoutAnchorId = id;
    if (this.layoutSelection.has(id)) this.layoutSelection.delete(id);
    else this.layoutSelection.add(id);
  }

  selectAllEntries(): void {
    this.layoutAnchorId = null;
    for (const e of this.doc.layout) if (e.op !== 'pause') this.layoutSelection.add(e.id);
  }

  clearEntrySelection(): void {
    this.clearLayoutSelection();
  }

  private clearLayoutSelection(): void {
    this.layoutSelection.clear();
    this.layoutAnchorId = null;
  }

  editEntry(entryId: string, field: 'power' | 'speed' | 'passes', raw: number): number {
    const e = this.doc.layout.find((x): x is Entry => x.id === entryId && x.op !== 'pause');
    if (!e || !Number.isFinite(raw)) return raw;
    this.hist.begin();
    let out = raw;
    if (field === 'power') {
      out = clamp(Math.round(raw), 0, 100);
      e.power = out;
      this.lastSettings.power = out;
    } else if (field === 'speed') {
      out = clamp(Math.round(raw), 10, 30000);
      e.speed = out;
      this.lastSettings.speed = out;
    } else if (e.op === 'pattern') {
      out = 1;
    } else {
      out = clamp(Math.round(raw), 1, 50);
      e.passes = out;
      this.lastSettings.passes = out;
    }
    this.saveLaserSettings();
    this.refreshLive();
    return out;
  }

  applyBatch(power: number | null, speed: number | null, passes: number | null): void {
    const ids = new Set(this.layoutSelection);
    if (!ids.size) return;
    let n = 0;
    this.commitSheet((dr) => {
      for (const e of dr.layout) {
        if (e.op === 'pause' || !ids.has(e.id)) continue;
        n++;
        if (power !== null) e.power = clamp(Math.round(power), 0, 100);
        if (speed !== null) e.speed = clamp(Math.round(speed), 10, 30000);
        if (passes !== null && e.op !== 'pattern') e.passes = clamp(Math.round(passes), 1, 50);
      }
    });
    if (power !== null) this.lastSettings.power = clamp(Math.round(power), 0, 100);
    if (speed !== null) this.lastSettings.speed = clamp(Math.round(speed), 10, 30000);
    if (passes !== null) this.lastSettings.passes = clamp(Math.round(passes), 1, 50);
    this.saveLaserSettings();
    this.save();
    this.updateHistButtons();
    this.refreshLive();
    toast(`Updated ${n} entr${n === 1 ? 'y' : 'ies'}`, 'ok');
  }

  setLayoutOrder(ids: string[]): void {
    const cur = this.doc.layout.map((e) => e.id);
    if (cur.length !== ids.length || cur.some((id, i) => id !== ids[i])) {
      this.commitSheet((dr) => {
        const pos = new Map(ids.map((id, i) => [id, i]));
        dr.layout = dr.layout.slice().sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
      });
      this.save();
      this.updateHistButtons();
      this.refreshLive();
      this.draw();
    }
  }

  setSheetField(field: 'w' | 'h', raw: number): number {
    if (!Number.isFinite(raw)) return this.doc.sheet[field];
    this.hist.begin();
    const v = clamp(roundTo(raw, 1), 50, 3000);
    // the work area is shared: every sheet in the project uses the same size
    for (const sh of this.hist.present.sheets) sh.doc.sheet[field] = v;
    this.clampView();
    this.draw();
    this.refreshLive();
    return v;
  }

  // ================================================================ laser

  async connect(): Promise<void> {
    if (this.grbl || this.connecting) return;
    if (!webSerialAvailable()) {
      const body = h('div');
      body.append(
        note(
          'This browser cannot talk to USB serial devices directly. Chrome or Edge on desktop works; on Android, Web Serial needs a recent Chrome over HTTPS. You can try the whole workflow with the built-in simulator.',
        ),
      );
      const row = h('div', 'dialog-actions');
      const sim = button('Use simulator', { cls: 'primary', onClick: () => void this.connectSimulator() });
      const cancel = button('Cancel', { cls: 'ghost' });
      sim.dataset.close = '';
      cancel.dataset.close = '';
      row.append(cancel, sim);
      body.append(row);
      openDialog({ title: 'Web Serial is not available', body });
      return;
    }
    let transport: Transport;
    this.connecting = true;
    try {
      transport = await WebSerialTransport.request();
    } catch (err) {
      const er = err as Error;
      if (er.name !== 'NotFoundError' && !/No port selected/i.test(er.message)) toast(er.message, 'err');
      return;
    } finally {
      this.connecting = false;
    }
    await this.attachMachine(transport);
  }

  async connectSimulator(): Promise<void> {
    if (this.grbl || this.connecting) return;
    await this.attachMachine(new SimulatorTransport());
  }

  private async attachMachine(transport: Transport): Promise<void> {
    this.connecting = true;
    this.originOffset = { x: 0, y: 0 };
    this.goMode = false;
    this.cursorMode = false;
    const g = new GrblController(transport);
    g.onStatus = (st) => this.onMachineStatus(st);
    g.onError = (msg) => toast(msg, 'err');
    let eepromNoted = false;
    g.onLine = (line) => {
      if (line.startsWith('laser mode')) toast('Laser mode enabled on the controller ($32=1)');
      else if (line.startsWith('error:7') && !eepromNoted) {
        eepromNoted = true;
        toast('Controller note — error:7 = EEPROM read failed; it keeps running on its default settings', 'info');
      }
    };
    this.grbl = g;
    this.updatePanel(false);
    try {
      await g.connect();
      toast(`Connected — ${g.status.version ? `GRBL ${g.status.version}` : transport.label}`, 'ok');
    } catch (err) {
      this.grbl = null;
      toast((err as Error).message, 'err');
    }
    this.connecting = false;
    this.onMachineStatus(g.status);
    this.updatePanel(false);
    this.draw();
  }

  async disconnect(): Promise<void> {
    const g = this.grbl;
    this.grbl = null;
    this.goMode = false;
    this.cursorMode = false;
    this.originOffset = { x: 0, y: 0 };
    const w = this.pieceWaiter;
    this.pieceWaiter = null;
    w?.reject(new CancelledError('Disconnected'));
    await g?.disconnect();
    this.onMachineStatus(g?.status ?? { state: 'offline', wpos: null, mpos: null, feed: 0, spindle: 0, version: '', settings: new Map() });
    this.updatePanel(false);
    this.draw();
  }

  private onMachineStatus(s: MachineStatus): void {
    const connected = s.state !== 'offline';
    this.mpill.classList.toggle('on', connected && s.state !== 'alarm');
    this.mpill.classList.toggle('busy', s.state === 'run' || s.state === 'jog' || s.state === 'hold');
    this.mpill.classList.toggle('alarm', s.state === 'alarm');
    this.mled.className = `led ${ledClass(s.state)}`;
    const version = this.grbl?.status.version ?? s.version;
    this.mtext.textContent = connected ? (version ? `GRBL ${version}` : 'Online') : 'Offline';

    const q = (sel: string): HTMLElement | null => document.querySelector<HTMLElement>(sel);
    const stEl = q('[data-m-state]');
    if (stEl) {
      stEl.textContent = connected ? s.state.toUpperCase() : 'Offline';
      stEl.className = '';
    }
    const led = q('[data-m-led]');
    if (led) led.className = `led ${ledClass(s.state)}`;
    const ver = q('[data-m-ver]');
    if (ver) ver.textContent = connected && version ? `GRBL ${version}` : '';
    const pos = s.wpos ?? s.mpos;
    const xEl = q('[data-m-x]');
    if (xEl) xEl.textContent = connected && pos ? fmtNum(pos.x, 1) : '—';
    const yEl = q('[data-m-y]');
    if (yEl) yEl.textContent = connected && pos ? fmtNum(pos.y, 1) : '—';
    const cursorEl = q('[data-cursor-pos]');
    if (cursorEl) {
      cursorEl.textContent =
        connected && pos
          ? `Sheet cursor: ${fmtNum(pos.x + this.originOffset.x, 1)}, ${fmtNum(pos.y + this.originOffset.y, 1)} mm`
          : 'Sheet cursor: —';
    }
    this.draw();
  }

  jog(axis: 'X' | 'Y', dir: number): void {
    if (!this.grbl?.isConnected) {
      toast('Connect the laser first', 'err');
      return;
    }
    void this.grbl.jog(axis, dir * this.jogStep).catch((e: Error) => toast(e.message, 'err'));
  }

  setJogStep(v: number): void {
    this.jogStep = v;
  }

  /** Controller work position right now (WPos, falling back to MPos). */
  private controllerPos(): Vec2 | null {
    const p = this.grbl?.status.wpos ?? this.grbl?.status.mpos;
    return p ? { x: p.x, y: p.y } : null;
  }

  /** Where the real laser head currently sits on the sheet (controller position + software zero). */
  sheetCursor(): Vec2 | null {
    const p = this.controllerPos();
    return p ? { x: p.x + this.originOffset.x, y: p.y + this.originOffset.y } : null;
  }

  /** Sheet (0, 0) in controller work coordinates. */
  private originInController(): Vec2 {
    return { x: -this.originOffset.x, y: -this.originOffset.y };
  }

  /** Software zero only: the real head's current position becomes sheet 0, 0 (no controller command). */
  async zeroHere(): Promise<void> {
    if (!this.grbl?.isConnected) {
      toast('Connect the laser first', 'err');
      return;
    }
    const p = await this.grbl.queryPosition(600);
    if (!this.grbl?.isConnected) return;
    this.originOffset = { x: -p.x, y: -p.y };
    this.cursorMode = false;
    this.updatePanel(false);
    this.draw();
    toast('Zero here — the real head position is now sheet 0, 0 (software only)', 'ok');
  }

  toggleCursorMode(): void {
    if (!this.cursorMode && !this.grbl?.isConnected) {
      toast('Connect the laser first', 'err');
      return;
    }
    this.cursorMode = !this.cursorMode;
    if (this.cursorMode) this.goMode = false;
    this.updatePanel(false);
    this.draw();
  }

  /** "Set cursor position" tap: move only the software cursor to `sheet` (where the real head is now). */
  private async placeCursorAt(sheet: Vec2): Promise<void> {
    if (!this.grbl?.isConnected) {
      toast('Connect the laser first', 'err');
      return;
    }
    const p = await this.grbl.queryPosition(600);
    if (!this.grbl?.isConnected) return;
    this.originOffset = { x: sheet.x - p.x, y: sheet.y - p.y };
    this.cursorMode = false;
    this.updatePanel(false);
    this.draw();
    toast(`New cursor position at ${fmtNum(sheet.x, 1)}, ${fmtNum(sheet.y, 1)} mm`, 'ok');
  }

  goToOrigin(): void {
    if (!this.grbl?.isConnected) return;
    const t = this.originInController();
    void this.grbl.goTo(t.x, t.y).catch((e: Error) => toast(e.message, 'err'));
  }

  toggleGoMode(): void {
    if (!this.goMode && !this.grbl?.isConnected) {
      toast('Connect the laser first', 'err');
      return;
    }
    this.goMode = !this.goMode;
    if (this.goMode) this.cursorMode = false;
    this.updatePanel(false);
    this.draw();
  }

  /** Read `$$` settings from the controller again on demand and show them in the panel. */
  async readEeprom(): Promise<void> {
    if (!this.grbl?.isConnected) {
      toast('Connect the laser first', 'err');
      return;
    }
    try {
      const map = await this.grbl.readSettingsNow();
      this.updatePanel(false);
      toast(`Read ${map.size} settings from controller EEPROM`, 'ok');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  async unlock(): Promise<void> {
    try {
      await this.grbl?.unlock();
      toast('Alarm cleared', 'ok');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  }

  private dialogActions(...buttons: HTMLButtonElement[]): HTMLElement {
    const row = h('div', 'dialog-actions');
    for (const b of buttons) {
      b.dataset.close = '';
      row.append(b);
    }
    return row;
  }

  plot(): void {
    if (this.isBusy()) return;
    if (!this.grbl?.isConnected) {
      toast('Connect the laser first', 'err');
      return;
    }
    const info = this.jobInfo();
    if (info.empty) {
      toast('The layout is empty', 'err');
      return;
    }
    const body = h('div');
    body.append(
      kv('Entries', String(info.entries)),
      kv('Estimated time', fmtTime(info.seconds)),
      kv('Size', `${fmtNum(info.w, 1)} × ${fmtNum(info.h, 1)} mm`),
    );
    if (info.outside) body.append(note('Heads up: part of the job lies outside the work area.', 'warnline'));
    body.append(
      note('The layout runs top to bottom. Wear goggles and keep the lid closed.', 'note fine'),
      this.dialogActions(
        button('Cancel', { cls: 'ghost' }),
        button('Plot', { cls: 'primary', icon: 'play', onClick: () => void this.startPlot() }),
      ),
    );
    openDialog({ title: 'Start plotting?', body });
  }

  private async startPlot(): Promise<void> {
    if (!this.grbl?.isConnected || this.isBusy()) return;
    const job = buildJob(this.doc, this.grbl.maxS);
    await this.runJob(job, 'Plotting');
  }

  frameJob(): void {
    if (!this.grbl?.isConnected) {
      toast('Connect the laser first', 'err');
      return;
    }
    if (this.isBusy()) return;
    const job = buildFrame(this.doc);
    if (!job) {
      toast('The layout is empty', 'err');
      return;
    }
    void this.runJob(job, 'Framing');
  }

  traceJob(): void {
    if (!this.grbl?.isConnected) {
      toast('Connect the laser first', 'err');
      return;
    }
    if (this.isBusy()) return;
    if (!buildTrace(this.doc)) {
      toast('The layout is empty', 'err');
      return;
    }
    const body = h('div');
    body.append(
      note('The head follows every outline at 2 % power. Wear goggles.'),
      this.dialogActions(
        button('Cancel', { cls: 'ghost' }),
        button('Trace', { cls: 'primary', onClick: () => void this.startTrace() }),
      ),
    );
    openDialog({ title: `Trace outlines at ${TRACE_POWER} %?`, body });
  }

  private async startTrace(): Promise<void> {
    if (!this.grbl?.isConnected || this.isBusy()) return;
    const job = buildTrace(this.doc, this.grbl.maxS);
    if (!job) return;
    await this.runJob(job, 'Tracing');
  }

  private waitForContinue(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.pieceWaiter = { resolve, reject };
    });
  }

  /** Wait until GRBL reports idle so the last moves have actually finished before pausing. */
  private async waitForMachineIdle(timeoutMs = 15000): Promise<void> {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      if (!this.grbl?.isConnected) return;
      if (this.grbl.status.state === 'idle') return;
      await new Promise<void>((r) => window.setTimeout(r, 80));
    }
  }

  private async runJob(job: Job, title: string): Promise<void> {
    if (!this.grbl?.isConnected || this.isBusy()) return;
    this.goMode = false;
    this.cursorMode = false;
    unlockAudio(); // this runs inside the click that started the job, so chimes are allowed later
    // Pause rows in the layout split the program into chunks; without them it is one chunk
    // Every chunk is translated from sheet coordinates into controller work coordinates.
    const chunks = jobChunks(job).map((c) =>
      shiftProgram(c, -this.originOffset.x, -this.originOffset.y),
    );
    const total = chunks.reduce((n, c) => n + c.length, 0);
    this.job = { phase: 'running', title, done: 0, total, started: Date.now() };
    this.updatePanel(false);
    this.updateJobCard();
    void this.requestWakeLock();
    let sent = 0;
    try {
      for (let ci = 0; ci < chunks.length; ci++) {
        if (ci > 0) {
          // a Pause row sits here: the laser is off and the head rests until the user presses Continue
          this.job.phase = 'waiting';
          this.updateJobCard();
          toast('Paused — press Continue when you are ready', 'info');
          playPauseChime();
          await this.waitForContinue();
        }
        this.job.phase = 'running';
        this.updateJobCard();
        await this.grbl.stream(chunks[ci], (done) => {
          this.job.done = sent + done;
          this.scheduleJobCard();
        });
        sent += chunks[ci].length;
        this.job.done = sent;
        if (ci < chunks.length - 1) await this.waitForMachineIdle();
      }
      this.job.phase = 'done';
      playDoneChime();
      toast(`${title} finished`, 'ok');
    } catch (e) {
      if (e instanceof CancelledError) this.job.phase = 'idle';
      else {
        this.job.phase = 'error';
        toast((e as Error).message, 'err');
      }
    } finally {
      this.pieceWaiter = null;
      this.releaseWakeLock();
      this.updateJobCard();
      this.draw();
      this.updatePanel(false);
    }
  }

  private scheduleJobCard(): void {
    if (this.jobRaf) return;
    this.jobRaf = requestAnimationFrame(() => {
      this.jobRaf = 0;
      this.updateJobCard();
    });
  }

  private updateJobCard(): void {
    const j = this.job;
    window.clearTimeout(this.hideTimer);
    document.body.classList.toggle('has-job', j.phase !== 'idle');
    if (j.phase === 'idle') {
      this.jobcard.hidden = true;
      return;
    }
    this.jobcard.hidden = false;
    const pct = j.total ? (j.done / j.total) * 100 : 0;
    this.jobTitle.textContent =
      j.phase === 'paused'
        ? `${j.title} · paused`
        : j.phase === 'waiting'
          ? `${j.title} · paused between pieces`
          : j.phase === 'done'
            ? `${j.title} · finished`
            : j.phase === 'error'
              ? `${j.title} · stopped`
              : `${j.title}…`;
    this.jobPct.textContent = `${pct.toFixed(0)} %`;
    this.jobBar.style.width = `${pct}%`;
    const elapsed = j.started ? (Date.now() - j.started) / 1000 : 0;
    const remaining = j.done > 6 && j.done < j.total ? (elapsed / j.done) * (j.total - j.done) : 0;
    this.jobMeta.textContent =
      j.phase === 'error'
        ? 'Check the machine, then dismiss.'
        : j.phase === 'waiting'
          ? `Laser off — press Continue to keep plotting. ${fmtTime(elapsed)} elapsed.`
          : `${j.done} / ${j.total} steps · ${fmtTime(elapsed)}${remaining > 1 ? ` · ~${fmtTime(remaining)} left` : ''}`;
    this.jobPauseBtn.textContent =
      j.phase === 'waiting' ? 'Continue' : j.phase === 'paused' ? 'Resume' : 'Pause';
    this.jobPauseBtn.classList.toggle('primary', j.phase === 'waiting');
    this.jobPauseBtn.hidden = j.phase === 'done' || j.phase === 'error';
    this.jobStopBtn.textContent = j.phase === 'done' || j.phase === 'error' ? 'Dismiss' : 'Stop';
    if (j.phase === 'done' || j.phase === 'error') {
      this.hideTimer = window.setTimeout(
        () => {
          if (this.job.phase === j.phase) {
            this.job = { ...this.job, phase: 'idle' };
            this.jobcard.hidden = true;
          }
        },
        j.phase === 'done' ? 3500 : 12000,
      );
    }
  }

  togglePause(): void {
    const j = this.job;
    if (j.phase === 'running') {
      this.grbl?.pause();
      j.phase = 'paused';
    } else if (j.phase === 'paused') {
      this.grbl?.resume();
      j.phase = 'running';
    } else if (j.phase === 'waiting') {
      unlockAudio();
      const w = this.pieceWaiter;
      this.pieceWaiter = null;
      j.phase = 'running';
      this.updateJobCard();
      w?.resolve();
      return;
    }
    this.updateJobCard();
  }

  stopJob(): void {
    const j = this.job;
    if (j.phase === 'done' || j.phase === 'error') {
      this.job = { ...j, phase: 'idle' };
      this.updateJobCard();
      return;
    }
    this.grbl?.softReset();
    const w = this.pieceWaiter;
    this.pieceWaiter = null;
    w?.reject(new CancelledError('Stopped'));
    this.job = { ...j, phase: 'idle' };
    this.updateJobCard();
    toast('Stopped');
  }

  private async requestWakeLock(): Promise<void> {
    try {
      const nav = navigator as unknown as {
        wakeLock?: { request(type: string): Promise<{ release(): Promise<void> }> };
      };
      this.wakeLock = (await nav.wakeLock?.request('screen')) ?? null;
    } catch {
      this.wakeLock = null;
    }
  }

  private releaseWakeLock(): void {
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
  }

  // ================================================================ rendering

  private draw(): void {
    const c = this.canvas;
    const ctx = this.ctx;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, c.clientWidth);
    const ch = Math.max(1, c.clientHeight);
    const dw = Math.round(cw * dpr);
    const dh = Math.round(ch * dpr);
    if (c.width !== dw || c.height !== dh) {
      c.width = dw;
      c.height = dh;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const v = this.view;
    const doc = this.doc;
    const sw = doc.sheet.w;
    const sh = doc.sheet.h;
    const sx0 = v.tx;
    const sx1 = v.tx + sw * v.scale;
    const sy0 = v.ty - sh * v.scale;
    const sy1 = v.ty;

    // desk
    ctx.fillStyle = DESK;
    ctx.fillRect(0, 0, cw, ch);
    const glow = ctx.createRadialGradient(cw * 0.5, ch * 0.3, 10, cw * 0.5, ch * 0.55, Math.max(cw, ch) * 0.8);
    glow.addColorStop(0, 'rgba(255,252,245,0.65)');
    glow.addColorStop(1, 'rgba(255,252,245,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, cw, ch);

    // sheet
    ctx.save();
    ctx.shadowColor = 'rgba(90, 68, 38, 0.24)';
    ctx.shadowBlur = 34;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = PAPER;
    ctx.fillRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
    ctx.restore();
    ctx.strokeStyle = 'rgba(110, 90, 60, 0.15)';
    ctx.lineWidth = 1;
    ctx.strokeRect(sx0 + 0.5, sy0 + 0.5, sx1 - sx0 - 1, sy1 - sy0 - 1);

    if (sx1 > -80 && sy1 > -40 && sx0 < cw + 40 && sy0 < ch + 40) {
      this.drawGrid(ctx, sx0, sy0, sx1, sy1, cw, ch);
      this.drawRulers(ctx, sx0, sy0, sx1, sy1, cw, ch);
      this.drawOriginAxes(ctx);
    }

    // world space
    ctx.save();
    ctx.translate(v.tx, v.ty);
    ctx.scale(v.scale, -v.scale);

    if (this.section === 'laser') {
      // the Laser sheet shows exactly what the machine will draw
      this.drawJob(ctx);
    } else {
      for (const item of doc.items) this.drawItem(ctx, item);
    }
    this.updateHoverSnap();

    if (this.section === 'layout' && this.selectedId) {
      const it = findItem(doc, this.selectedId);
      if (it) this.drawHighlight(ctx, it);
    }
    if (this.draft) this.drawDraft(ctx);
    if (this.section === 'draw' && this.tool === 'select' && !this.draft) {
      const sel = this.selectedItems();
      if (sel.length === 1) this.drawSelection(ctx, sel[0]);
      else if (sel.length > 1) this.drawMultiSelection(ctx, sel);
    }
    const marquee = this.marqueeRect();
    if (marquee) this.drawMarqueeBox(ctx, marquee);
    if (this.snapShown && this.snapShown.kind !== 'grid') this.drawSnap(ctx, this.snapShown.p);
    this.drawHead(ctx);
    ctx.restore();

    if (this.snapShown && this.snapShown.kind !== 'grid' && this.snapShown.label) {
      this.drawSnapLabel(ctx, this.snapShown);
    }
    if (marquee) this.drawMarqueeTag(ctx, marquee);
    this.zoomLabel.textContent = `${Math.round(v.scale * 100)}%`;
    this.updateOverlay();
  }

  private drawGrid(
    ctx: CanvasRenderingContext2D,
    sx0: number,
    sy0: number,
    sx1: number,
    sy1: number,
    cw: number,
    ch: number,
  ): void {
    const v = this.view;
    const sw = this.doc.sheet.w;
    const sh = this.doc.sheet.h;
    let step = 100;
    for (const s of [1, 2, 5, 10, 20, 50, 100]) {
      if (s * v.scale >= 18) {
        step = s;
        break;
      }
    }
    const wl = Math.max(0, (0 - v.tx) / v.scale);
    const wr = Math.min(sw, (cw - v.tx) / v.scale);
    const wb = Math.max(0, (v.ty - ch) / v.scale);
    const wt = Math.min(sh, v.ty / v.scale);
    const i0 = Math.ceil(wl / step);
    const i1 = Math.floor(wr / step);
    const j0 = Math.ceil(wb / step);
    const j1 = Math.floor(wt / step);
    if (i1 < i0 || j1 < j0) return;
    if (i1 - i0 > 300 || j1 - j0 > 300) return;

    ctx.save();
    ctx.beginPath();
    ctx.rect(sx0, sy0, sx1 - sx0, sy1 - sy0);
    ctx.clip();
    ctx.fillStyle = 'rgba(92, 74, 48, 0.17)';
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) {
      const sx = v.tx + i * step * v.scale;
      for (let j = j0; j <= j1; j++) {
        if (i % 5 === 0 && j % 5 === 0) continue;
        const sy = v.ty - j * step * v.scale;
        ctx.moveTo(sx + 1.05, sy);
        ctx.arc(sx, sy, 1.05, 0, Math.PI * 2);
      }
    }
    ctx.fill();
    ctx.fillStyle = 'rgba(92, 74, 48, 0.34)';
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) {
      if (i % 5 !== 0) continue;
      const sx = v.tx + i * step * v.scale;
      for (let j = j0; j <= j1; j++) {
        if (j % 5 !== 0) continue;
        const sy = v.ty - j * step * v.scale;
        ctx.moveTo(sx + 1.55, sy);
        ctx.arc(sx, sy, 1.55, 0, Math.PI * 2);
      }
    }
    ctx.fill();
    ctx.restore();
  }

  private drawRulers(
    ctx: CanvasRenderingContext2D,
    sx0: number,
    sy0: number,
    sx1: number,
    sy1: number,
    cw: number,
    ch: number,
  ): void {
    const v = this.view;
    const sw = this.doc.sheet.w;
    const sh = this.doc.sheet.h;
    let tickStep = 100;
    for (const s of [1, 2, 5, 10, 20, 50, 100]) {
      if (s * v.scale >= 8) {
        tickStep = s;
        break;
      }
    }
    let labelStep = 500;
    for (const s of [10, 20, 50, 100, 200, 500]) {
      if (s * v.scale >= 44) {
        labelStep = s;
        break;
      }
    }
    ctx.save();
    ctx.strokeStyle = 'rgba(90, 72, 46, 0.4)';
    ctx.lineWidth = 1;
    ctx.font = '600 10px system-ui, -apple-system, sans-serif';

    // top ruler
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const wl = Math.max(0, (0 - v.tx) / v.scale);
    const wr = Math.min(sw, (cw - v.tx) / v.scale);
    ctx.beginPath();
    const labelsTop: Array<[number, number]> = [];
    for (let k = Math.ceil(wl / tickStep); k * tickStep <= wr + 1e-9; k++) {
      const wx = k * tickStep;
      const sx = v.tx + wx * v.scale;
      const major = Math.abs(wx / labelStep - Math.round(wx / labelStep)) < 1e-9;
      const tl = major ? 6 : 3;
      ctx.moveTo(Math.round(sx) + 0.5, sy0 - 3);
      ctx.lineTo(Math.round(sx) + 0.5, sy0 - 3 - tl);
      if (major) labelsTop.push([sx, wx]);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(80, 64, 42, 0.64)';
    for (const [sx, wx] of labelsTop) {
      if (sx > -20 && sx < cw + 20) ctx.fillText(String(Math.round(wx)), sx, sy0 - 13);
    }

    // left ruler
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const wb = Math.max(0, (v.ty - ch) / v.scale);
    const wt = Math.min(sh, v.ty / v.scale);
    ctx.beginPath();
    const labelsLeft: Array<[number, number]> = [];
    for (let k = Math.ceil(wb / tickStep); k * tickStep <= wt + 1e-9; k++) {
      const wy = k * tickStep;
      const sy = v.ty - wy * v.scale;
      const major = Math.abs(wy / labelStep - Math.round(wy / labelStep)) < 1e-9;
      const tl = major ? 6 : 3;
      ctx.moveTo(sx0 - 3, Math.round(sy) + 0.5);
      ctx.lineTo(sx0 - 3 - tl, Math.round(sy) + 0.5);
      if (major) labelsLeft.push([sy, wy]);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(80, 64, 42, 0.64)';
    for (const [sy, wy] of labelsLeft) {
      if (sy > 12 && sy < ch - 12) ctx.fillText(String(Math.round(wy)), sx0 - 13, sy);
    }
    ctx.restore();
    void sx1;
    void sy1;
  }

  private drawOriginAxes(ctx: CanvasRenderingContext2D): void {
    const p = this.view.toScreen(0, 0);
    ctx.save();
    ctx.strokeStyle = 'rgba(207, 95, 30, 0.78)';
    ctx.fillStyle = 'rgba(207, 95, 30, 0.9)';
    ctx.lineWidth = 1.4;
    const L = 18;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + L, p.y);
    ctx.moveTo(p.x + L, p.y);
    ctx.lineTo(p.x + L - 5, p.y - 3);
    ctx.moveTo(p.x + L, p.y);
    ctx.lineTo(p.x + L - 5, p.y + 3);
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x, p.y - L);
    ctx.moveTo(p.x, p.y - L);
    ctx.lineTo(p.x - 3, p.y - L + 5);
    ctx.moveTo(p.x, p.y - L);
    ctx.lineTo(p.x + 3, p.y - L + 5);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 9.5px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('X', p.x + L + 4, p.y + 0.5);
    ctx.textAlign = 'center';
    ctx.fillText('Y', p.x, p.y - L - 9);
    ctx.restore();
  }

  private patternPath(item: Item): Path2D | null {
    const segs = patternSegments(item);
    if (!segs.length) return null;
    let ent = this.pathCache.get(item.id);
    if (!ent || ent.segs !== segs) {
      const p = new Path2D();
      for (const [a, b] of segs) {
        p.moveTo(a.x, a.y);
        p.lineTo(b.x, b.y);
      }
      ent = { segs, path: p };
      this.pathCache.set(item.id, ent);
    }
    return ent.path;
  }

  private strokePattern(ctx: CanvasRenderingContext2D, item: Item): void {
    const path = this.patternPath(item);
    if (!path) return;
    ctx.strokeStyle = item.color;
    ctx.globalAlpha = 0.88;
    ctx.lineWidth = 1.05 / this.view.scale;
    ctx.stroke(path);
    ctx.globalAlpha = 1;
  }

  /** Outline of a polygon/circle, or a line. */
  private strokeOutline(ctx: CanvasRenderingContext2D, item: Item, widthPx: number): void {
    ctx.strokeStyle = item.color;
    ctx.lineWidth = widthPx / this.view.scale;
    ctx.globalAlpha = 0.96;
    ctx.beginPath();
    if (item.kind === 'circle') {
      const c = item.points[0] ?? { x: 0, y: 0 };
      ctx.arc(c.x, c.y, Math.max(0.5, item.radius ?? 1), 0, Math.PI * 2);
    } else if (item.kind === 'polygon') {
      const pts = item.points;
      if (pts.length) {
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.closePath();
      }
    } else if (item.points.length >= 2) {
      ctx.moveTo(item.points[0].x, item.points[0].y);
      ctx.lineTo(item.points[1].x, item.points[1].y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private drawItem(ctx: CanvasRenderingContext2D, item: Item): void {
    if (item.kind === 'text') {
      this.drawText(ctx, item);
      return;
    }
    if (item.pattern && item.kind !== 'line') this.strokePattern(ctx, item);
    this.strokeOutline(ctx, item, item.pattern ? 1.5 : 1.9);
  }

  /** Laser section: only the geometry the job will actually send, in layout order. */
  private drawJob(ctx: CanvasRenderingContext2D): void {
    for (const op of jobOps(this.doc)) {
      if (op.op === 'pattern') this.strokePattern(ctx, op.item);
      else if (op.op === 'fill') this.strokeSegs(ctx, op.segs, op.item.color, 1.05);
      else if (op.op === 'outline') {
        if (op.item.kind === 'text') this.drawText(ctx, op.item, 'outline');
        else this.strokeOutline(ctx, op.item, op.item.pattern ? 1.5 : 1.9);
      } else this.strokeOutline(ctx, op.item, 1.9);
    }
  }

  private segsPath(segs: Seg[]): Path2D {
    let p = this.segPathCache.get(segs);
    if (!p) {
      p = new Path2D();
      for (const [a, b] of segs) {
        p.moveTo(a.x, a.y);
        p.lineTo(b.x, b.y);
      }
      this.segPathCache.set(segs, p);
    }
    return p;
  }

  private strokeSegs(ctx: CanvasRenderingContext2D, segs: Seg[], color: string, widthPx: number): void {
    if (!segs.length) return;
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.88;
    ctx.lineWidth = widthPx / this.view.scale;
    ctx.stroke(this.segsPath(segs));
    ctx.globalAlpha = 1;
  }

  private textPaths(lay: TextLayout): { fill: Path2D; stroke: Path2D } {
    let ent = this.textPathCache.get(lay);
    if (!ent) {
      const fill = new Path2D();
      const stroke = new Path2D();
      for (const pl of lay.world) {
        if (pl.pts.length < 2) continue;
        stroke.moveTo(pl.pts[0].x, pl.pts[0].y);
        for (let i = 1; i < pl.pts.length; i++) stroke.lineTo(pl.pts[i].x, pl.pts[i].y);
        if (pl.closed) {
          stroke.closePath();
          fill.moveTo(pl.pts[0].x, pl.pts[0].y);
          for (let i = 1; i < pl.pts.length; i++) fill.lineTo(pl.pts[i].x, pl.pts[i].y);
          fill.closePath();
        }
      }
      ent = { fill, stroke };
      this.textPathCache.set(lay, ent);
    }
    return ent;
  }

  /** Sheet rendering of a text item: solid letters (Fill) or traced contours / strokes (Outline). */
  private drawText(ctx: CanvasRenderingContext2D, item: Item, forced?: 'outline' | 'fill'): void {
    const lay = textLayout(item);
    if (!lay.world.length) return;
    const mode = forced ?? textStyleOf(item);
    const paths = this.textPaths(lay);
    if (mode === 'fill' && !lay.stroke) {
      ctx.fillStyle = item.color;
      ctx.globalAlpha = 0.86;
      ctx.fill(paths.fill);
      ctx.globalAlpha = 1;
    } else {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = 1.7 / this.view.scale;
      ctx.globalAlpha = 0.96;
      ctx.stroke(paths.stroke);
      ctx.globalAlpha = 1;
    }
  }

  private drawHighlight(ctx: CanvasRenderingContext2D, item: Item): void {
    const px = (n: number): number => n / this.view.scale;
    const b = itemBBox(item);
    const pad = px(7);
    ctx.save();
    ctx.strokeStyle = 'rgba(207, 95, 30, 0.85)';
    ctx.lineWidth = px(1.5);
    ctx.setLineDash([px(7), px(5)]);
    ctx.strokeRect(b.minX - pad, b.minY - pad, b.w + pad * 2, b.h + pad * 2);
    ctx.restore();
  }

  private drawDraft(ctx: CanvasRenderingContext2D): void {
    const d = this.draft;
    if (!d) return;
    const v = this.view;
    const px = (n: number): number => n / v.scale;
    const hoverOk = !!this.hoverWorld && !this.panning() && !this.editor && !this.pointers.size;
    const hoverScreen = this.hoverScreen;
    ctx.save();
    if (d.kind === 'polygon' || d.kind === 'line') {
      const pts = d.points;
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = px(2.1);
      ctx.beginPath();
      if (pts.length) ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();

      const showBand =
        hoverOk && (d.kind === 'polygon' || pts.length < 2) && (!hoverOk ? false : true);
      if (showBand && this.hoverWorld) {
        const close = d.kind === 'polygon' && !!hoverScreen && this.closeCandidate(hoverScreen);
        const target = close ? pts[0] : this.createSnap(this.hoverWorld).p;
        const last = pts[pts.length - 1];
        const lenW = dist(last, target);
        if (lenW >= 0.3) {
          // dotted preview line (it also runs back to the start point while closing)
          ctx.save();
          ctx.strokeStyle = 'rgba(207, 90, 30, 0.72)';
          ctx.lineWidth = px(1.6);
          ctx.setLineDash([px(6), px(5)]);
          ctx.beginPath();
          ctx.moveTo(last.x, last.y);
          ctx.lineTo(target.x, target.y);
          ctx.stroke();
          ctx.restore();
          // smaller-angle arc at the last vertex, between the previous segment and the preview
          if (!close && pts.length >= 2) {
            const startDir = angleOf(last, pts[pts.length - 2]);
            const a1 = angleOf(last, target);
            const sweep = normDeg(a1 - startDir);
            if (Math.abs(sweep) > 2 && lenW > 1.5) {
              ctx.save();
              ctx.strokeStyle = 'rgba(207, 90, 30, 0.85)';
              ctx.lineWidth = px(1.3);
              ctx.beginPath();
              ctx.arc(last.x, last.y, px(16), rad(startDir), rad(startDir + sweep), sweep < 0);
              ctx.stroke();
              ctx.restore();
            }
          }
        }
      }
      for (const p of pts) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, px(3.8), 0, Math.PI * 2);
        ctx.fillStyle = PAPER;
        ctx.fill();
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = px(1.6);
        ctx.stroke();
      }
      if (d.kind === 'polygon' && pts.length >= 3 && hoverOk && hoverScreen && this.closeCandidate(hoverScreen)) {
        const p = pts[0];
        ctx.beginPath();
        ctx.arc(p.x, p.y, px(11), 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(207, 90, 30, 0.16)';
        ctx.fill();
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = px(1.8);
        ctx.stroke();
      }
      // ghost proposals for the next polygon corner (repeat last segment / last corner)
      if (d.kind === 'polygon' && pts.length >= 2) {
        const lastPt = pts[pts.length - 1];
        const aimed = this.snapShown && this.snapShown.kind === 'ghost' ? this.snapShown.p : null;
        for (const g of this.draftGhosts()) {
          const active = !!aimed && dist(aimed, g.p) < 1e-6;
          ctx.save();
          ctx.strokeStyle = active ? 'rgba(207, 90, 30, 0.5)' : 'rgba(207, 90, 30, 0.24)';
          ctx.lineWidth = px(1.2);
          ctx.setLineDash([px(2), px(4)]);
          ctx.beginPath();
          ctx.moveTo(lastPt.x, lastPt.y);
          ctx.lineTo(g.p.x, g.p.y);
          ctx.stroke();
          ctx.setLineDash(active ? [] : [px(3), px(3)]);
          ctx.beginPath();
          ctx.arc(g.p.x, g.p.y, px(active ? 6 : 5), 0, Math.PI * 2);
          ctx.fillStyle = active ? 'rgba(207, 90, 30, 0.2)' : 'rgba(255, 253, 249, 0.88)';
          ctx.fill();
          ctx.strokeStyle = active ? ACCENT : 'rgba(207, 90, 30, 0.62)';
          ctx.lineWidth = px(active ? 1.8 : 1.4);
          ctx.stroke();
          ctx.restore();
        }
      }
    } else if (d.kind === 'circle') {
      const c = d.center;
      ctx.beginPath();
      ctx.arc(c.x, c.y, px(3.8), 0, Math.PI * 2);
      ctx.fillStyle = PAPER;
      ctx.fill();
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = px(1.6);
      ctx.stroke();
      if (hoverOk && this.hoverWorld) {
        const q = this.createSnap(this.hoverWorld).p;
        const r = dist(c, q);
        if (r >= 0.5) {
          ctx.save();
          ctx.strokeStyle = 'rgba(207, 90, 30, 0.72)';
          ctx.lineWidth = px(1.6);
          ctx.setLineDash([px(6), px(5)]);
          ctx.beginPath();
          ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(207, 90, 30, 0.45)';
          ctx.lineWidth = px(1.2);
          ctx.beginPath();
          ctx.moveTo(c.x, c.y);
          ctx.lineTo(q.x, q.y);
          ctx.stroke();
          ctx.restore();
          ctx.beginPath();
          ctx.arc(q.x, q.y, px(3.6), 0, Math.PI * 2);
          ctx.fillStyle = PAPER;
          ctx.fill();
          ctx.strokeStyle = ACCENT;
          ctx.lineWidth = px(1.6);
          ctx.stroke();
        }
      }
    } else {
      // premade Square / Rectangle / Triangle: start dot + dashed preview while hovering
      const pts =
        hoverOk && this.hoverWorld
          ? shapePreview(d.shape, d.start, this.createSnap(this.hoverWorld).p)
          : null;
      ctx.beginPath();
      ctx.arc(d.start.x, d.start.y, px(3.8), 0, Math.PI * 2);
      ctx.fillStyle = PAPER;
      ctx.fill();
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = px(1.6);
      ctx.stroke();
      if (pts) {
        ctx.save();
        ctx.strokeStyle = 'rgba(207, 90, 30, 0.72)';
        ctx.lineWidth = px(1.6);
        ctx.setLineDash([px(6), px(5)]);
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
        for (const p of pts) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, px(3.4), 0, Math.PI * 2);
          ctx.fillStyle = PAPER;
          ctx.fill();
          ctx.strokeStyle = ACCENT;
          ctx.lineWidth = px(1.5);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  private drawSelection(ctx: CanvasRenderingContext2D, item: Item): void {
    const px = (n: number): number => n / this.view.scale;
    const b = itemBBox(item);
    ctx.save();
    ctx.strokeStyle = 'rgba(207, 90, 30, 0.55)';
    ctx.lineWidth = px(1.1);
    ctx.strokeRect(b.minX, b.minY, b.w, b.h);

    const hs = this.getHandles(item);
    // connector to rotate knob
    const knob = hs.find((x) => x.kind === 'rotate');
    if (knob) {
      ctx.strokeStyle = 'rgba(207, 90, 30, 0.5)';
      ctx.lineWidth = px(1.1);
      ctx.beginPath();
      ctx.moveTo(b.cx, b.maxY + px(3));
      ctx.lineTo(knob.p.x, knob.p.y - px(9));
      ctx.stroke();
    }
    for (const hd of hs) {
      if (hd.kind === 'vertex') {
        const sel = !!this.vertexSel && this.vertexSel.itemId === item.id && this.vertexSel.index === hd.index;
        ctx.beginPath();
        ctx.arc(hd.p.x, hd.p.y, px(5), 0, Math.PI * 2);
        ctx.fillStyle = sel ? ACCENT : PAPER;
        ctx.fill();
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = px(1.7);
        ctx.stroke();
      } else if (hd.kind === 'radius') {
        ctx.beginPath();
        ctx.arc(hd.p.x, hd.p.y, px(5.2), 0, Math.PI * 2);
        ctx.fillStyle = PAPER;
        ctx.fill();
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = px(1.7);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(hd.p.x, hd.p.y, px(1.7), 0, Math.PI * 2);
        ctx.fillStyle = ACCENT;
        ctx.fill();
      } else if (hd.kind === 'scale') {
        const s = px(9);
        ctx.beginPath();
        ctx.roundRect(hd.p.x - s / 2, hd.p.y - s / 2, s, s, px(2.6));
        ctx.fillStyle = PAPER;
        ctx.fill();
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = px(1.5);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(hd.p.x, hd.p.y, px(8), 0, Math.PI * 2);
        ctx.fillStyle = PAPER;
        ctx.fill();
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = px(1.6);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(hd.p.x, hd.p.y, px(3.6), rad(-50), rad(200), false);
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = px(1.5);
        ctx.stroke();
        const tipA = rad(200);
        const tip = { x: hd.p.x + Math.cos(tipA) * px(3.6), y: hd.p.y + Math.sin(tipA) * px(3.6) };
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(tip.x - px(3.4), tip.y + px(0.6));
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(tip.x + px(0.4), tip.y + px(3.4));
        ctx.stroke();
      }
    }
    // circle centre marker
    if (item.kind === 'circle') {
      const c = item.points[0];
      if (c) {
        ctx.strokeStyle = 'rgba(207, 90, 30, 0.7)';
        ctx.lineWidth = px(1.2);
        ctx.beginPath();
        ctx.moveTo(c.x - px(4), c.y);
        ctx.lineTo(c.x + px(4), c.y);
        ctx.moveTo(c.x, c.y - px(4));
        ctx.lineTo(c.x, c.y + px(4));
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Multi-selection chrome: faint dashed boxes on members + one group box with scale corners & rotate knob. */
  private drawMultiSelection(ctx: CanvasRenderingContext2D, items: Item[]): void {
    const px = (n: number): number => n / this.view.scale;
    const gb = unionBBox(items);
    ctx.save();
    // member boxes
    ctx.strokeStyle = 'rgba(207, 90, 30, 0.32)';
    ctx.lineWidth = px(1);
    ctx.setLineDash([px(4), px(4)]);
    for (const it of items) {
      const b = itemBBox(it);
      ctx.strokeRect(b.minX, b.minY, b.w, b.h);
    }
    ctx.setLineDash([]);
    // group box
    ctx.strokeStyle = 'rgba(207, 90, 30, 0.65)';
    ctx.lineWidth = px(1.3);
    ctx.strokeRect(gb.minX, gb.minY, gb.w, gb.h);
    const hs = this.getGroupHandles(items);
    const knob = hs.find((x) => x.kind === 'rotate');
    if (knob) {
      ctx.strokeStyle = 'rgba(207, 90, 30, 0.5)';
      ctx.lineWidth = px(1.1);
      ctx.beginPath();
      ctx.moveTo(gb.cx, gb.maxY + px(3));
      ctx.lineTo(knob.p.x, knob.p.y - px(9));
      ctx.stroke();
    }
    for (const hd of hs) {
      if (hd.kind === 'scale') {
        const s = px(9);
        ctx.beginPath();
        ctx.roundRect(hd.p.x - s / 2, hd.p.y - s / 2, s, s, px(2.6));
        ctx.fillStyle = PAPER;
        ctx.fill();
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = px(1.5);
        ctx.stroke();
      } else if (hd.kind === 'rotate') {
        ctx.beginPath();
        ctx.arc(hd.p.x, hd.p.y, px(8), 0, Math.PI * 2);
        ctx.fillStyle = PAPER;
        ctx.fill();
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = px(1.6);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(hd.p.x, hd.p.y, px(3.6), rad(-50), rad(200), false);
        ctx.strokeStyle = ACCENT;
        ctx.lineWidth = px(1.5);
        ctx.stroke();
        const tipA = rad(200);
        const tip = { x: hd.p.x + Math.cos(tipA) * px(3.6), y: hd.p.y + Math.sin(tipA) * px(3.6) };
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(tip.x - px(3.4), tip.y + px(0.6));
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(tip.x + px(0.4), tip.y + px(3.4));
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Ctrl-drag selection box, drawn in world space so it hugs the sheet while zooming. */
  private drawMarqueeBox(ctx: CanvasRenderingContext2D, r: BBox): void {
    const px = (n: number): number => n / this.view.scale;
    ctx.save();
    ctx.fillStyle = 'rgba(207, 90, 30, 0.08)';
    ctx.fillRect(r.minX, r.minY, r.w, r.h);
    ctx.strokeStyle = 'rgba(207, 90, 30, 0.9)';
    ctx.lineWidth = px(1.4);
    ctx.setLineDash([px(5), px(4)]);
    ctx.strokeRect(r.minX, r.minY, r.w, r.h);
    ctx.restore();
  }

  /** Small screen-space count chip at the top-left of the selection box. */
  private drawMarqueeTag(ctx: CanvasRenderingContext2D, r: BBox): void {
    const n = itemsTouchingRect(this.doc, r).length;
    const text = n === 0 ? 'No shapes touched' : `${n} shape${n === 1 ? '' : 's'} touched`;
    const s = this.view.toScreen(r.minX, r.maxY);
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    ctx.save();
    ctx.font = '600 11px system-ui, -apple-system, sans-serif';
    const bw = ctx.measureText(text).width + 14;
    const bh = 19;
    const x = clamp(s.x, 6, Math.max(6, cw - bw - 6));
    let y = s.y - bh - 6;
    if (y < 6) y = Math.min(ch - bh - 6, s.y + 6);
    ctx.fillStyle = 'rgba(255, 253, 249, 0.96)';
    ctx.strokeStyle = 'rgba(207, 90, 30, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, y, bw, bh, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#9c3f0f';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 7, y + bh / 2 + 0.5);
    ctx.restore();
  }

  private drawSnap(ctx: CanvasRenderingContext2D, p: Vec2): void {
    const px = (n: number): number => n / this.view.scale;
    const s = px(5.5);
    ctx.save();
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = px(1.7);
    ctx.strokeRect(p.x - s, p.y - s, s * 2, s * 2);
    ctx.restore();
  }

  private drawSnapLabel(ctx: CanvasRenderingContext2D, snap: SnapResult): void {
    const s = this.view.toScreen(snap.p.x, snap.p.y);
    const text = snap.label;
    ctx.save();
    ctx.font = '600 11px system-ui, -apple-system, sans-serif';
    const tw = ctx.measureText(text).width;
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    let x = s.x + 13;
    let y = s.y + 13;
    const bw = tw + 14;
    if (x + bw > cw - 6) x = s.x - 13 - bw;
    if (y + 20 > ch - 6) y = s.y - 13 - 20;
    ctx.fillStyle = 'rgba(255, 253, 249, 0.96)';
    ctx.strokeStyle = 'rgba(207, 90, 30, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, y, bw, 19, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#9c3f0f';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 7, y + 10);
    ctx.restore();
  }

  private drawHead(ctx: CanvasRenderingContext2D): void {
    if (!this.grbl?.isConnected) return;
    const base = this.grbl.status.wpos ?? this.grbl.status.mpos;
    if (!base) return;
    // the software cursor follows the real head offset by the sheet origin set with Zero here / Set cursor position
    const pos = { x: base.x + this.originOffset.x, y: base.y + this.originOffset.y };
    const px = (n: number): number => n / this.view.scale;
    const r = px(7);
    ctx.save();
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
    ctx.moveTo(pos.x - r * 2, pos.y);
    ctx.lineTo(pos.x - r * 0.4, pos.y);
    ctx.moveTo(pos.x + r * 0.4, pos.y);
    ctx.lineTo(pos.x + r * 2, pos.y);
    ctx.moveTo(pos.x, pos.y - r * 2);
    ctx.lineTo(pos.x, pos.y - r * 0.4);
    ctx.moveTo(pos.x, pos.y + r * 0.4);
    ctx.lineTo(pos.x, pos.y + r * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = px(3.6);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(31,122,140,0.98)';
    ctx.lineWidth = px(1.6);
    ctx.stroke();
    ctx.restore();
  }

  private updateHoverSnap(): void {
    const activeDrag = !!this.gesture && this.gesture.type !== 'pan' && this.gesture.type !== 'pinch';
    if (activeDrag) return;
    const creating = this.section === 'draw' && (this.draft !== null || this.tool !== 'select');
    if (
      creating &&
      this.hoverWorld &&
      !this.panning() &&
      !this.pointers.size &&
      !(this.hoverScreen && this.closeCandidate(this.hoverScreen))
    ) {
      this.snapShown = this.createSnap(this.hoverWorld).snap;
    } else {
      this.snapShown = null;
    }
  }

  // ================================================================ overlay (pills, ghosts, popover, draft bar)

  private placeOverlay(el: HTMLElement, x: number, y: number): void {
    const cw = this.stage.clientWidth;
    const ch = this.stage.clientHeight;
    const ew = el.offsetWidth;
    const eh = el.offsetHeight;
    const px = Math.min(cw - ew / 2 - 8, Math.max(ew / 2 + 8, x));
    const py = Math.min(ch - eh / 2 - 8, Math.max(eh / 2 + 8, y));
    el.style.left = `${Math.round(px)}px`;
    el.style.top = `${Math.round(py)}px`;
  }

  private updateOverlay(): void {
    const v = this.view;
    const d = this.draft;
    let pillTarget: PillTarget | null = null;
    let pillWorld: Vec2 | null = null;
    let pillText = '';
    const ghosts: GhostSpec[] = [];

    if (d && !this.editor) {
      if (d.kind === 'polygon' || d.kind === 'line') {
        const pts = d.points;
        if (pts.length >= 2) {
          const k = pts.length - 1;
          const info = segmentInfo(pts.length >= 3 ? pts[k - 2] : null, pts[k - 1], pts[k]);
          pillTarget = { type: 'draft' };
          pillWorld = midOf(pts[k - 1], pts[k]);
          pillText = segText(info.len, info.ang, info.first);
        }
        const hovering = !!this.hoverWorld && !this.panning() && !this.editor && !this.pointers.size;
        if (hovering && this.hoverWorld) {
          const close =
            d.kind === 'polygon' && !!this.hoverScreen && this.closeCandidate(this.hoverScreen) && pts.length >= 3;
          if (close) {
            ghosts.push({ text: 'Close shape', world: midOf(pts[pts.length - 1], pts[0]), dy: -20 });
          } else if (d.kind === 'polygon' || pts.length < 2) {
            const q = this.createSnap(this.hoverWorld).p;
            const last = pts[pts.length - 1];
            const info = segmentInfo(pts.length >= 2 ? pts[pts.length - 2] : null, last, q);
            if (info.len >= 0.3) {
              ghosts.push({ text: segText(info.len, info.ang, info.first), world: midOf(last, q), dy: -20 });
            }
          }
        }
      } else if (d.kind === 'circle') {
        if (this.hoverWorld && !this.panning() && !this.pointers.size) {
          const q = this.createSnap(this.hoverWorld).p;
          const r = dist(d.center, q);
          if (r >= 0.5) ghosts.push({ text: `R ${fmtNum(r, 1)} mm`, world: midOf(d.center, q), dy: -20 });
        }
      } else if (this.hoverWorld && !this.panning() && !this.pointers.size) {
        // premade shapes: live size while hovering the second corner
        const q = this.createSnap(this.hoverWorld).p;
        const pts = shapePreview(d.shape, d.start, q);
        if (pts) {
          let cx = 0;
          let cy = 0;
          for (const p of pts) {
            cx += p.x;
            cy += p.y;
          }
          cx /= pts.length;
          cy /= pts.length;
          const dx = Math.abs(q.x - d.start.x);
          const dy = Math.abs(q.y - d.start.y);
          const text =
            d.shape === 'rect'
              ? `${fmtNum(dx, 1)} × ${fmtNum(dy, 1)} mm`
              : d.shape === 'square'
                ? `${fmtNum(Math.max(dx, dy), 1)} × ${fmtNum(Math.max(dx, dy), 1)} mm`
                : `sides ${fmtNum(dist(d.start, q), 1)} mm`;
          ghosts.push({ text, world: { x: cx, y: cy }, dy: -22 });
        }
      }
    }

    if (!d && !this.editor && this.vertexSel) {
      const item = findItem(this.doc, this.vertexSel.itemId);
      if (item && item.kind === 'polygon' && item.id === this.selectedId) {
        const info = this.segInfo({ type: 'vertex', itemId: item.id, index: this.vertexSel.index });
        if (info) {
          pillTarget = { type: 'vertex', itemId: item.id, index: this.vertexSel.index };
          pillWorld = info.anchor;
          pillText = segText(info.len, info.ang, info.first);
        }
      }
    }

    // triangle-tool polygons: an angle/size pill on the base edge (tap to adjust the base heading & side)
    const reshaping =
      !!this.gesture && (this.gesture.type === 'vertex' || this.gesture.type === 'scale' || this.gesture.type === 'rotate');
    if (!d && !this.editor && !this.vertexSel && !reshaping && this.section === 'draw' && this.selectedId) {
      const item = findItem(this.doc, this.selectedId);
      if (item && isEqui(item)) {
        pillTarget = { type: 'equi', itemId: item.id };
        pillWorld = midOf(item.points[0], item.points[1]);
        pillText = `∠ ${fmtNum(baseAngle(item), 1)}° · ${fmtNum(baseSide(item), 1)} mm`;
      }
    }

    const g = this.gesture;
    if (g && !this.editor) {
      if (g.type === 'vertex') {
        const item = findItem(this.doc, g.itemId);
        if (item && item.kind === 'polygon') {
          const pts = item.points;
          const n = pts.length;
          const i = g.index;
          if (n >= 3 && pts[i] && pts[(i - 1 + n) % n] && pts[(i + 1) % n]) {
            const prev = pts[(i - 1 + n) % n];
            const cur = pts[i];
            const next = pts[(i + 1) % n];
            const prev2 = pts[(i - 2 + n) % n];
            const inc = segmentInfo(prev2, prev, cur);
            ghosts.push({ text: segText(inc.len, inc.ang), world: midOf(prev, cur), dy: -22 });
            const outc = segmentInfo(prev, cur, next);
            ghosts.push({ text: segText(outc.len, outc.ang), world: midOf(cur, next), dy: -22 });
          }
        } else if (item && item.kind === 'line' && item.points.length === 2) {
          const [a, b] = item.points;
          const info = segmentInfo(null, a, b);
          ghosts.push({ text: segText(info.len, info.ang, true), world: midOf(a, b), dy: -22 });
        }
      } else if (g.type === 'rotate') {
        const item = findItem(this.doc, g.itemId);
        if (item) {
          const b = itemBBox(item);
          const ang = item.kind === 'line' ? lineAngle(item) : item.rotation;
          ghosts.push({ text: `${fmtNum(ang, 1)}°`, world: { x: b.cx, y: b.maxY + ROTATE_OFFSET_PX / v.scale }, dy: -18 });
        }
      } else if (g.type === 'scale') {
        const item = findItem(this.doc, g.itemId);
        if (item) {
          const b = itemBBox(item);
          ghosts.push({ text: `${fmtNum(b.w, 1)} × ${fmtNum(b.h, 1)} mm`, world: { x: b.cx, y: b.maxY }, dy: -20 });
        }
      } else if (g.type === 'radius') {
        const item = findItem(this.doc, g.itemId);
        if (item && item.kind === 'circle' && item.points[0]) {
          const c = item.points[0];
          const r = item.radius ?? 1;
          ghosts.push({ text: `R ${fmtNum(r, 1)} mm`, world: { x: c.x + r, y: c.y }, dy: -22 });
        }
      } else if (g.type === 'rotateGroup') {
        const b = this.selectionBBox();
        if (b) {
          const fb = g.bases[0]?.item;
          const fn = g.bases[0] ? findItem(this.doc, g.bases[0].id) : null;
          const delta = fb && fn && fb.kind !== 'circle' ? normDeg(fn.rotation - fb.rotation) : null;
          ghosts.push({
            text: delta !== null ? `Δ ${fmtNum(delta, 1)}° · ${g.bases.length} shapes` : `${g.bases.length} shapes`,
            world: { x: b.cx, y: b.maxY + ROTATE_OFFSET_PX / v.scale },
            dy: -18,
          });
        }
      } else if (g.type === 'scaleGroup') {
        const b = this.selectionBBox();
        if (b) {
          ghosts.push({
            text: `${fmtNum(b.w, 1)} × ${fmtNum(b.h, 1)} mm · ${g.bases.length} shapes`,
            world: { x: b.cx, y: b.maxY },
            dy: -20,
          });
        }
      }
    }

    // pill
    if (pillTarget && pillWorld && !this.editor) {
      this.pill.hidden = false;
      this.pill.textContent = pillText;
      const s = v.toScreen(pillWorld.x, pillWorld.y);
      this.placeOverlay(this.pill, s.x, s.y - 20);
      this.pillTarget = pillTarget;
    } else {
      this.pill.hidden = true;
      this.pillTarget = null;
    }

    // ghosts
    for (let i = 0; i < this.ghosts.length; i++) {
      const el = this.ghosts[i];
      const spec = ghosts[i];
      if (!spec) {
        el.hidden = true;
        continue;
      }
      el.hidden = false;
      el.textContent = spec.text;
      const s = v.toScreen(spec.world.x, spec.world.y);
      this.placeOverlay(el, s.x, s.y + spec.dy);
    }

    // popover
    const ed = this.editor;
    if (ed) {
      this.popover.hidden = false;
      const sa = v.toScreen(ed.anchor.x, ed.anchor.y);
      const ax = sa.x;
      const ay = sa.y - 20;
      const cw = this.stage.clientWidth;
      const ch = this.stage.clientHeight;
      const pw = this.popover.offsetWidth || 248;
      const ph = this.popover.offsetHeight || 92;
      const left = clamp(ax - pw / 2, 8, Math.max(8, cw - pw - 8));
      let top = ay - ph - 16;
      if (top < 8) top = Math.min(ch - ph - 8, ay + 30);
      this.popover.style.left = `${Math.round(left)}px`;
      this.popover.style.top = `${Math.round(top)}px`;
    } else {
      this.popover.hidden = true;
    }

    // draft bar
    if (d) {
      this.draftbar.hidden = false;
      if (d.kind === 'polygon') {
        const n = d.points.length;
        this.draftText.textContent =
          n >= 3 ? 'Tap the first point or Close shape' : `Polygon · ${n} point${n === 1 ? '' : 's'}`;
        this.draftUndoBtn.hidden = false;
        this.draftUndoBtn.disabled = n === 0;
        this.draftFinishBtn.hidden = false;
        this.draftFinishBtn.textContent = 'Close shape';
        this.draftFinishBtn.disabled = n < 3;
      } else if (d.kind === 'line') {
        // a line finishes on its second tap; the draft only ever holds the first point
        this.draftText.textContent = 'Line · tap the end point';
        this.draftUndoBtn.hidden = true;
        this.draftFinishBtn.hidden = true;
      } else if (d.kind === 'circle') {
        this.draftText.textContent = 'Circle · tap to set the radius';
        this.draftUndoBtn.hidden = true;
        this.draftFinishBtn.hidden = true;
      } else {
        const name = d.shape === 'triangle' ? 'Triangle' : d.shape === 'square' ? 'Square' : 'Rectangle';
        const what =
          d.shape === 'triangle'
            ? 'tap the other base corner'
            : d.shape === 'square'
              ? 'tap to set its size'
              : 'tap the opposite corner';
        this.draftText.textContent = `${name} · ${what}`;
        this.draftUndoBtn.hidden = true;
        this.draftFinishBtn.hidden = true;
      }
    } else {
      this.draftbar.hidden = true;
    }
  }
}
