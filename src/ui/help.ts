import type { Section } from '../types';
import { h, segmented } from './dom';

interface HelpBlock {
  title: string;
  items: string[];
}

interface HelpPage {
  intro: string;
  blocks: HelpBlock[];
}

const HELP: Record<Section, HelpPage> = {
  draw: {
    intro: 'Draw your shapes here. Weave strings into a shape if you like, then switch to Layout to plan the laser run.',
    blocks: [
      {
        title: 'Make a shape',
        items: [
          '<b>Polygon</b> — tap point by point; tap the first point again (or press Enter) to close it. The pill on the last line shows its length and angle — tap it to type exact values.',
          'While drawing, tick <b>Propose next point</b> in the pill editor (tap the pill on the last line) to get faint <b>ghost points</b> for the next corner: straight on (same length and heading as the last line) or repeating the last corner (same length and angle; with only the first line its heading against the sheet is used). Click or tap near a ghost to snap to it.',
          '<b>Circle</b> — tap the centre, then a point on the rim.',
          '<b>Line</b> — tap both ends.',
          '<b>Square, Rectangle, Triangle</b> — pick one from the shapes button in the toolbar, then tap two corners.',
          '<b>Text</b> — tap the sheet where the text should start, then type in the panel. Pick a font and choose Outline or Filled letters.',
          'The <b>magnet</b> catches corners, centres, midpoints and edges of other shapes — and whole millimetres when nothing is near. Turn it off to place points freely.',
        ],
      },
      {
        title: 'Select and edit',
        items: [
          'Click or tap a shape to select it. Drag it to move; drag the corner squares to resize and the round knob to rotate. Hold the magnet and it turns in 15° steps.',
          'Drag a polygon’s points to reshape it. <b>Double-click an edge</b> to add a point there, <b>double-click a point</b> to remove it (at least 3 stay). <b>Add node</b> puts one on the longest edge. On touch, double-tap works the same way.',
          '<b>W</b> and <b>H</b> are the size; the lock between them keeps the aspect ratio. <b>X / Y</b> is the bottom-left corner for polygons, the centre for circles and text, the midpoint for lines.',
          '<b>To back</b> / <b>To front</b> decide what covers what — shapes higher in the list draw on top.',
          'Number fields take little sums: <b>120+30</b>, <b>2000*2</b>, <b>(50-10)*2</b>. <b>↑</b> / <b>↓</b> step by 1, Enter applies.',
        ],
      },
      {
        title: 'Several shapes at once',
        items: [
          '<b>Ctrl/⌘-click</b> or <b>Shift-click</b> shapes to add or remove them. On touch, press and hold a shape. <b>Ctrl+A</b> selects everything on the sheet.',
          'Hold <b>Ctrl</b> (⌘ on a Mac) and drag on the sheet to draw a selection box — every shape it touches is added to the selection.',
          'Drag any selected shape to move the group; the corners resize it, the knob rotates it. The panel edits the whole group: <b>Name</b> (Star 1, Star 2 …), position, size, colour and order.',
          '<b>Ctrl+C</b> / <b>Ctrl+X</b> / <b>Ctrl+V</b> and <b>Ctrl+D</b> work on the whole selection. Copies land in exactly the same position, selected and ready to drag. The clipboard also carries shapes from one sheet to another.',
        ],
      },
      {
        title: 'String pattern',
        items: [
          'Switch on <b>String pattern</b> to weave strings inside a polygon or circle. A new pattern starts from the last one you edited.',
          '<b>Classic</b> joins points along the outline — T = 2 or 3 gives the classic envelopes; other values make rosettes. <b>Rose</b> draws petals around the centre; T is the number of petals.',
          '<b>Number of strings</b> sets how many strings are woven — more means denser. <b>Rotate</b> turns the pattern; <b>Bleed</b> grows (+) or shrinks (−) the frame.',
          '<b>Fractional T</b> lets T sit between whole numbers. Strings never leave a concave shape — they are clipped to its outline.',
        ],
      },
      {
        title: 'Sheets',
        items: [
          'The bar under the top bar holds your sheets — each with its own drawing and its own layout, all on the same work area.',
          'Click a tab to switch. <b>+</b> adds an empty sheet; <b>×</b> on the active tab deletes it; double-click a tab (or use ☰ → <b>Rename sheet…</b>) to rename it.',
          '☰ holds the whole project: <b>Save project</b>, <b>Open project…</b>, <b>Export SVG…</b>, <b>Duplicate sheet</b>, <b>New project</b>.',
          'Undo / Redo (Ctrl+Z / Ctrl+Shift+Z) also covers sheets, and your work saves automatically in this browser.',
        ],
      },
    ],
  },

  layout: {
    intro: 'The Layout tab is your job ticket. It lists the laser passes from top to bottom — the laser runs exactly these rows, in this order.',
    blocks: [
      {
        title: 'Add rows',
        items: [
          '<b>Add from drawing</b> lists the shapes on this sheet by name. For each shape pick <b>Pattern</b> (the woven strings), <b>Outline</b> (the border or letter outlines), <b>Fill</b> (solid hatch inside letters) or <b>Both</b> (the fill or pattern first, then the outline).',
          '<b>Add All</b> adds every shape at once — choose <b>Fills (patterns)</b>, <b>Outlines</b> or <b>Both</b> (each shape’s fill/pattern first, then its outline, then the next shape).',
          '<b>Add selected</b> adds the shape highlighted on the sheet. Click a row’s name to highlight its shape.',
          'A shape can appear more than once — for example its pattern first and its outline last. New rows start with the last Power, Speed and Passes you entered.',
        ],
      },
      {
        title: 'Each row',
        items: [
          '<b>Power</b> in %, <b>Speed</b> in mm/min and <b>Passes</b>. Patterns always run one pass.',
          'The time beside each row and the total at the bottom update as you type. A warning appears if something reaches outside the work area.',
        ],
      },
      {
        title: 'Order and pauses',
        items: [
          'Drag the grip on the left to reorder rows. <b>×</b> removes a row.',
          '<b>Add pause</b> inserts a waiting stop: when the laser gets there, it switches off and waits until you press <b>Continue</b>.',
        ],
      },
      {
        title: 'Change several rows at once',
        items: [
          'Tick rows to open the batch bar. <b>Shift-click</b> a checkbox to tick every row from the last clicked one to it.',
          'Fill only the fields you want to change and press <b>Apply</b>. <b>Delete</b> removes all ticked rows.',
          'Each sheet has its own layout list — switching sheets switches the job.',
        ],
      },
    ],
  },

  laser: {
    intro:
      'Connect your laser, check the job and run it. Class 4 laser — wear goggles, close the lid, and never leave a running job alone.',
    blocks: [
      {
        title: 'Connect',
        items: [
          '<b>Connect USB</b> works in Chrome or Edge on a computer (Web Serial). Choose your GRBL port — for example the CH340 USB chip on an Atomstack.',
          'No machine at hand? <b>Simulator</b> runs the whole flow on screen. <b>Read EEPROM</b> shows the controller’s settings.',
          'An <b>error:7</b> notice when connecting is harmless — the controller keeps running on its default settings.',
        ],
      },
      {
        title: 'Position and origin',
        items: [
          'The pad jogs the laser head by <b>0.1</b>, <b>1</b> or <b>10 mm</b>. The teal crosshair is the sheet cursor — where the head sits on the sheet.',
          '<b>Zero here</b> makes the head’s current spot sheet 0, 0 for your job. It only shifts the software — the controller keeps its own zero.',
          '<b>Set cursor position</b>: tap the sheet where the laser head really is now. <b>Go to point</b>: tap the sheet and the head travels there.',
        ],
      },
      {
        title: 'Test first',
        items: [
          '<b>Frame box</b> travels around the job with the laser off — check that it sits on your material.',
          '<b>Trace 2 %</b> follows the outlines at very low power. Do a test on scrap before you burn the real piece.',
          'Check the estimated time and size before you start.',
        ],
      },
      {
        title: 'Plot',
        items: [
          '<b>Plot</b> runs the layout from top to bottom. <b>Pause</b> and <b>Resume</b> hold and continue; <b>Stop</b> ends the run.',
          'At a pause row the laser switches off and waits for <b>Continue</b>. A chime sounds when the job pauses or finishes.',
        ],
      },
      {
        title: 'Work area',
        items: [
          '<b>Width</b> and <b>Height</b> match your machine’s bed. Every sheet in the project shares this size.',
          'The Laser tab shows only what will be plotted — nothing else from the drawing.',
        ],
      },
    ],
  },
};

/**
 * Body of the "How to use" dialog: Draw / Layout / Laser tabs with a short,
 * structured guide for each. Opens on the tab you came from.
 */
export function helpDialogBody(initial: Section): HTMLElement {
  const body = h('div', 'help');
  const lead = h('p', 'help-lead', 'Loom has three steps: draw your shapes, plan the laser rows, then connect and plot.');
  const tabs = segmented<Section>(
    [
      { value: 'draw', label: 'Draw' },
      { value: 'layout', label: 'Layout' },
      { value: 'laser', label: 'Laser' },
    ],
    initial,
    (s) => render(s),
    'helptabs',
  );
  const content = h('div', 'help-body');
  const render = (s: Section): void => {
    const page = HELP[s];
    const parts: HTMLElement[] = [h('p', 'help-intro', page.intro)];
    for (const blk of page.blocks) {
      const sec = h('section', 'help-block');
      sec.append(h('h3', undefined, blk.title));
      const ul = h('ul');
      for (const item of blk.items) {
        const li = h('li');
        li.innerHTML = item;
        ul.append(li);
      }
      sec.append(ul);
      parts.push(sec);
    }
    content.replaceChildren(...parts);
    content.scrollTop = 0;
    (content.closest('.modal') as HTMLElement | null)?.scrollTo?.(0, 0);
  };
  render(initial);
  body.append(lead, tabs, content);
  return body;
}
