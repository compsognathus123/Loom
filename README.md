# Loom — string-art studio

A small vector studio for string-art laser engraving. Draw precise polygons,
circles and lines on a true-scale sheet, fill closed shapes with woven string
patterns, compose an ordered burn list with per-pass laser settings, and plot
it on a GRBL diode laser.

Everything runs in the browser (Chrome / Edge, desktop or Android). No server,
no accounts. v1 of the project (the photo-based Laser Studio) stays untouched
one folder up.

```
Draw  →  Layout  →  Laser
```

## Run

```bash
npm install
npm run dev        # http://localhost:5173 (or -- --port 5174)
npm run build      # static site in dist/
npm test           # geometry / pattern / snapping / g-code / history / expr tests
npm run e2e        # optional: drives real Chrome headless, saves screenshots
```

The end-to-end script uses the locally installed Chrome
(`C:/Program Files/Google/Chrome/Application/chrome.exe` by default; override
with `CHROME_PATH`, `LOOM_URL`, `LOOM_SHOTS`). It expects a dev server on
port 5174 (`npm run dev -- --port 5174`).

## Hosting (GitHub Pages)

The folder is a ready-to-push git repository with a GitHub Actions workflow
(`.github/workflows/deploy.yml`): every push to `main` builds the app and
publishes `dist/` to GitHub Pages at `https://<username>.github.io/loom/`
(HTTPS included — needed for Web Serial). Step-by-step instructions for
creating the repo, pushing and switching Pages on are in [DEPLOY.md](DEPLOY.md).

## The sheet is the machine bed

The canvas is your work area in **millimetres**, origin at the bottom-left,
+Y up — the same frame GRBL uses. What you see is where the laser fires. The
work-area size is editable at the bottom of the **Laser** section; it is
shared by every sheet in the project.

## Sheets — several runs in one project

A project holds **one or more sheets**. All sheets share the same **work
area** (machine bed size) and the same **laser connection**, but each sheet
has its own **drawing** and its own **laser layout list** — handy when one
project needs several runs with different content.

The **sheet bar** under the top bar shows a tab per sheet with its name and
shape count:

- **Click** a tab to switch sheets. The view stays where it is (same bed),
  and the selection / ticked layout rows reset.
- **+** adds a new empty sheet ("Sheet 2", "Sheet 3" …) and switches to it.
- **×** on the active tab deletes that sheet and switches to a neighbour — a
  project always keeps at least one sheet.
- **Double-click** the active tab (or use the project menu's **Rename
  sheet…**) to give it a name.
- The project menu also has **Duplicate sheet** (copies the active sheet's
  drawing + layout into a new sheet right after it and switches there) and
  **New project** (back to one empty sheet on the same work area). On an empty
  sheet the Draw panel also offers **Load an example** (fills this sheet) and
  **New sheet**.

Shared on purpose: the **work area size** (change it in Laser and every sheet
follows), the laser connection, the **clipboard** (copy on one sheet, paste
on another) and the undo history — **Undo / Redo** also covers adding,
deleting, renaming and duplicating sheets, but Ctrl+Z never switches tabs by
itself. Drawing, layout rows, shape names/counters and selection are per
sheet. Everything (all sheets plus the active one) autosaves to
`localStorage` and is part of **Save project** / **Open project…**; older
single-sheet project files open as one sheet. A plot, frame or trace job
always uses the active sheet's layout.

## Draw

Tools float top-left (shortcuts **V** select · **P** polygon · **C** circle ·
**L** line · **T** text), and the shapes button opens a small flyout with
**Square**, **Rectangle** and **Triangle** tools. Drag empty space to pan,
wheel / pinch to zoom; the magnet button toggles catching (snapping).

- **Polygon** — tap points one by one. The pill on the last segment shows its
  length and its angle relative to the previous segment — always the *smaller*
  angle (0–180°), which is the interior corner on convex shapes; the very first
  segment shows its signed heading from +X instead (`+` = left /
  counter-clockwise). Tap the pill to type exact values; **⇄ Flip** measures the
  same angle on the other side of the previous segment. Tap the first point (a
  ring marks it and a dotted preview line runs back to it) or **Close shape** /
  Enter to finish; Backspace removes the last point.
  - **Ghost corners** (*on demand*) — tick **Propose next point** in the pill
    editor (tap the pill on the last line while drawing; off by default,
    remembered in `loom.proposeNext.v1`). Once a segment exists, faint ghost
    points then propose the next corner, connected to the last point by a
    dotted guide: one **straight on** (same length and heading as the last
    segment) and one **repeating the last corner** (same segment length and
    the same turn — with only the first segment its heading against the
    sheet’s +X axis is the previous angle). They coincide on a horizontal
    first segment, and a proposal landing on an existing point is left out.
    Point near a ghost and it snaps (a label shows *Same line* / *Same corner ·
    length · angle*); click or tap there to place the corner exactly.
- **Square · Rectangle · Triangle** — tap two corners. Square takes its side
  from the larger delta toward the second corner; Rectangle spans both corners;
  Triangle is equilateral on the base with the apex placed to the left of the
  base direction. A live size preview follows the pointer; each result is an
  ordinary polygon you can reshape or fill. A triangle keeps an **angle / size
  tool**: a pill on its base edge shows `∠ heading · side` and opens a small
  editor for the **Side** (mm) and **Base angle** (relative to the canvas +X
  axis); both values are also in the inspector (Base angle / Side) and turn or
  scale the triangle evenly around its own centre.
- **Circle** — tap the centre, then a point on the rim. Radius stays editable
  (drag the rim handle or type it in the inspector).
- **Line** — tap two points; it finishes on the second tap. Edit it afterwards
  precisely with the Length / Angle fields.
- **Text** — tap the sheet to place a text item; the content field in the
  inspector is focused so you can type straight away (multi-line with Enter,
  Ctrl+Enter leaves the field; one undo reverts the whole edit). Text stays
  editable: content, **Align** (Left / Center / Right relative to the anchor —
  matters for multi-line text), one of six font arts, size, letter spacing,
  line spacing and **Style: Outline / Filled**.
  - Font arts: **Engrave** (Hershey single-stroke engraving font — crisp
    line-burned strokes, no fill), **Sans** (Poppins SemiBold), **Serif**
    (DM Serif Display), **Script** (Great Vibes), **Display** (Bungee) and
    **Mono** (Space Mono Bold). All are bundled offline as vector outlines
    (see `FONT-LICENSES.md`); letters, digits, punctuation and common accents
    are included.
  - **Outline** traces the glyph contours (double-line hollow letters; strokes
    for Engrave). **Filled** renders solid letters on the sheet and burns them
    with **solid hatch lines** in the laser/layout job — **Fill direction**
    picks **Horizontal**, **Vertical** or **Diagonal** (45°) lines, and **Fill
    spacing** sets the distance between lines (mm). Hatch lines stay aligned
    to the text frame (they turn with the text) and respect letter holes
    (`o`, `a`, `B` …) in every direction.
  - Drag the body to move, the corner squares scale size/letter spacing evenly,
    the knob rotates. X / Y is the centre of the text block; Size is the em
    height in mm. The textbox's corners, centre and the **centre of each box
    edge** are snap points: they catch other shapes while the text moves, and
    other shapes can land on them.
- **Editing** — select a shape: drag its body to move, drag vertices to
  reshape, drag the corner squares to scale uniformly, the knob to rotate
  (15° steps while snapping is on). Tap a polygon vertex to show the pill of
  its incoming segment again. The inspector has numeric fields for position,
  size, rotation / radius / length / angle, plus name, string pattern and
  colour (colour sits below the pattern, just above Duplicate / Delete).
  - **Add / remove polygon nodes** — **double-click** an edge on the sheet
    (mouse) or **double-tap** it (touch) to insert a node right there on the
    nearest edge (within ~12 px, ~22 px for touch); the new node becomes the
    selected vertex and shows its segment pill. Clicking inside the polygon
    away from its edges does not add one. **Double-click / double-tap a node**
    to remove it — a polygon never drops below 3 nodes (a triangle answers
    with a short notice instead). The polygon inspector's **Add node** button
    inserts a node at the midpoint of the polygon's longest edge. Either way
    it is one undo step, the outline keeps its shape when adding, and a
    Triangle-tool triangle that gains nodes becomes an ordinary polygon.
  - **Aspect lock** — the padlock button between **W** and **H** (polygon
    inspector) keeps the aspect ratio: typing one scales the other in
    proportion. The lock state is remembered between sessions. X / Y and W / H
    share the same two inspector columns, so the fields and labels line up
    whether the lock is on or off.
  - **Z-order** — **To back** / **To front** in the inspector move the
    selection to the bottom / top of the drawing (items later in the list draw
    on top and are hit first). With several shapes selected their relative
    order is kept. A toast confirms it (e.g. *“Circle 1 brought to front”* —
    or says it is already there).
- **Multi-selection** — Ctrl/⌘-click or Shift-click shapes to add or remove
  them; on touch, press-and-hold a shape to toggle it; **Ctrl+A** selects every
  shape. **Ctrl-drag** (⌘-drag on macOS) on the Draw sheet draws a dashed
  **selection box** with a live count of the shapes it touches: on release
  every touched shape is added to the selection (shapes already selected stay
  selected). Touching is geometric — a vertex, edge or the box crossing the
  shape, the exact circle (not its bounding-box corner), a line segment, or
  the text frame. A plain tap on a member collapses the selection to it,
  tapping empty sheet or Escape clears it. (Shift-drag on empty sheet still
  pans the sheet; Shift-click still toggles one shape.)
  - The selection gets a group box with corner resize handles (uniform scale
    around the opposite corner) and a rotate knob (turns every selected shape
    around the group centre; snaps to 15° when the magnet is on). Dragging any
    member moves the whole selection; all moving points of interest can catch
    the rest of the drawing, and members never snap to each other.
  - The multi inspector edits shared properties at once: **Name**, **X / Y**
    (move the group), **W / H** (scale every selected shape evenly around the
    bottom-left corner — W and H stay proportional), **Colour**, z-order and
    Duplicate / Delete. Arrow keys nudge every selected shape (Shift: 10 mm).
    **Name** gives every selected shape the same base name with `1 … x`
    appended in drawing order (type `Star` → `Star 1`, `Star 2`, …; one undo
    reverts the rename).
  - Copy, cut, paste and duplicate work on the whole selection (duplicates /
    pasted copies land in exactly the same position as the original, become
    the new selection, and a toast confirms it; one undo reverts the batch).
    Pattern, text/font settings and other per-shape details are still edited
    one shape at a time.
- **Number fields take little sums and arrow steps** — anywhere a number is
  accepted you can type an expression: `123+10`, `30+15`, `2000*2`, `120/4`,
  `(50-10)*2`, `-1.5`, and a decimal comma (`12,5`). Enter applies and shows
  the result; anything incomplete or invalid simply snaps back. **↑ / ↓** in a
  number field (and in the pill editor) step the value by ±1.
- **Catching** — points of interest win over edges: polygon corners, centres
  and edge midpoints, circle centres and quadrants, line endpoints and
  midpoints, text box corners, centre and edge centres, the sheet origin and
  corners. "On edge" catches anywhere on a polygon edge, line or circumference
  with a smaller aperture. With no point of interest in reach, the cursor
  rounds to whole millimetres.
  - While **moving a whole shape**, every point of interest of the moving
    shape is tested — corners, centres, circle quadrants and the midpoints of
    every polygon edge and line (text: corners, centre and edge centres) — so
    any of them can land on another shape's corner, centre, midpoint or edge.
    **Midpoint / corner / centre catches always beat an "On edge" catch**,
    even if the edge is closer; the grabbed point gets priority among the
    points of interest and may settle on the mm grid when nothing catches.
- **String pattern** — any polygon or circle can be filled: a switch next to
  the "String pattern" caption turns the weave on and off. **Weave style**
  picks the formula:
  - **Classic** (formerly "Envelope") — string i joins perimeter point i to
    point `T·i` (the classic cardioid/nephroid family; integer T gives
    envelopes, fractional T drifts). T is called **Factor T**.
  - **Rose** — strings trace a rose curve `r = cos(T·θ)` around the centre of
    the shape; T is the petal count (**Petals T**, try 4–7).
  Switching style resets T to a preset that shows it off (37 for Classic, 5 for
  Rose). Older projects saved with the removed Star or Gear styles open as
  Classic (the old `envelope` style maps there too).
  Number of strings N (3–400 on the slider; typing can go well beyond it, up
  to 10000), T (integer or fractional — “Fractional T” allows values
  between whole steps), rotate (shifts or turns the weave), bleed (`+` grows
  the frame past the edge, `−` pulls it inside; ±5 mm). Strings that would
  leave a concave shape are clipped to it. N and T are independent: T can
  exceed N (it simply wraps). A shape’s pattern starts from the **last pattern
  you edited** — N, T, fractional T, rotate, bleed and style are remembered
  (also across sessions, in `loom.pattern.v1`), so switching *String pattern*
  on for the next shape continues with the same weave settings.
- **Copy / paste / cut / duplicate** — Ctrl+C, Ctrl+X (cut = copy + delete the
  shape(s) and their layout rows), Ctrl+V, Ctrl+D. Copies sit in exactly the
  same position as the original (drag the new copy away) and a toast names it.
  Works on the whole selection. Arrow keys nudge the selection 1 mm (Shift:
  10 mm).
- **Undo / redo** — toolbar buttons or Ctrl+Z / Ctrl+Shift+Z. Continuous edits
  (drags, slider scrubs) count as one step. The project autosaves to
  `localStorage` after every change.
- **Load an example** (Draw panel, empty sheet) fills the active sheet with a
  ready-made cardioid circle and a patterned polygon, plus a 4-row layout —
  Undo brings your own sheet back.

## Project menu (top bar)

The ☰ button holds **Save project** (downloads `loom-YYYYMMDD-HHMM.json`
with every sheet — name, drawing, patterns and layout — and which sheet was
active), **Export SVG…** (the active sheet), **Open project…** (opens a saved
file; anything invalid is rejected untouched; a valid open is one undoable
step; older single-sheet files open as one sheet), **Duplicate sheet**,
**Rename sheet…**, **New project** (one empty sheet on the same work area) and
**How to use** (opens the guide on the tab you are on).

## How to use

The **How to use** guide is in the ☰ project menu and as a **How to use**
button at the bottom of the Draw, Layout and Laser panels (it gravitates to
the bottom when a panel is short and scrolls away with the content when the
panel is long). It opens on the tab
you came from and has a Draw / Layout / Laser switcher inside. Each tab gives
a short, structured tour of its main buttons and good-to-knows — making a
shape and editing nodes, multi-selection and the selection box, string
patterns, sheets, adding rows and batch edits, connecting, zeroing, test runs
and plotting. The panels themselves keep only the notes you need right where
you are; the longer explanations live in the guide.

**Export SVG…** offers two flavours (or `loom-job-…svg` / `loom-drawing-…svg`
file names):

- **Layout job** — exactly the geometry the laser will draw, in layout order
  as `<g data-op="…" data-item="…" data-power="…" data-speed="…"
  data-passes="…">` groups with a readable `<title>`; the button is disabled
  while the layout is empty.
- **Whole drawing** — every shape on the sheet as seen in Draw: shapes with
  their pattern and outline paths, lines, and text either as traced contours
  (Outline, strokes for Engrave) or as solid filled glyph outlines (Filled).

Both files are in millimetres (`width="…mm" height="…mm" viewBox="0 0 W H"`),
use the machine coordinates with a single `translate(0 H) scale(1 -1)` group
so +Y stays up, stroke with each item's colour and use `fill="none"` for
stroke geometry; text fill uses `fill-rule="nonzero"` so holes stay open.

## Laser layout

The layout list is the only place laser settings live: the drawing is pure
geometry, the layout is the job ticket, top to bottom.

- **Add from drawing** — the drawing's shapes are listed **sorted by name**
  (natural order: `Circle 2` before `Circle 10`, case ignored; equal names keep
  drawing order). A filled shape offers **Pattern** and **Outline**
  (an unfilled shape only Outline, a line only Line), plus **Both** for a
  patterned shape: it adds the pattern row first and its outline right after
  as one undoable step. Text offers **Fill** (solid hatch), **Outline** (trace
  the contours / strokes) and **Both** (fill first, then outline); Engrave is
  single-stroke, so it only offers Outline. Add the same shape twice to
  engrave its fill and then its boundary; new rows start from the last
  settings you typed. **Add All** (in the dialog footer, left of **Done**)
  opens a chooser like Add selected, in the same name order as the list and
  as one undoable step:
  - **Fills (patterns)** — Pattern for every woven shape (one pass), Fill for
    fillable text; unfilled shapes and lines are skipped.
  - **Outlines** — one Outline per shape, lines stay Line.
  - **Both** — shape by shape: its fill/pattern first (if it has one), then
    its outline, then the next shape.
- **Add selected** — select a shape on the Layout sheet (the same selection the
  Draw section uses) or click a row's name, then press **Add selected**: a
  line or an unfilled shape is added straight away; a shape with a string
  pattern offers **Pattern**, **Outline** or **Both** (pattern then outline,
  together); text offers **Fill**, **Outline** or **Both**.
- Each row: Power %, Speed mm/min, Passes (not for patterns — patterns always
  run once). The estimated duration per row and total update live.
- **Reorder** by dragging the grip (works with mouse and touch, auto-scrolls
  the panel). **Remove** with the ×.
- **Pause rows** — once the layout has two or more job rows, an **Add pause**
  button appears. It appends a small dashed **Pause** row (drag handle, pause
  icon, ×) to the list; drag it anywhere between pieces. During Plotting the
  stream stops at that row: the piece ends with `M5`, GRBL goes idle, the job
  card shows *“Plotting · paused between pieces — Laser off, press Continue”*
  with a **Continue** button, and nothing moves or fires until you press it
  (or **Stop**). The next piece starts with its own `M4 S…` line, so its
  Power / Speed apply. Pause rows at the very top or bottom, or consecutive
  ones, do nothing; Pause rows are not counted as entries, cannot be ticked for
  batch edits, stay put when shapes are deleted, and survive Save/Open and
  Export SVG (as an empty `data-op="pause"` group).
- **Multi-select** — tick several rows and the batch bar appears: fill any of
  Power / Speed / Passes and **Apply** sets it on every ticked row at once
  (blank fields are left alone; passes skip pattern rows), or press
  **Delete N** to remove all ticked rows in one undoable step. **Shift-click a
  row's checkbox** to tick every job row from the last clicked row (the
  anchor) to this one inclusive — upwards or downwards, and rows already
  ticked stay ticked. Pause rows are skipped. The **×** in the
  batch header clears the ticks (*Select all* / *None* above the list do the
  same for every row and reset the Shift anchor). Leaving the Layout section
  clears the ticks (the selected shape itself stays selected for Draw).
- Rows stay linked to their shape: edit the shape and the job follows; delete
  the shape and its rows go too (undo restores everything).
- **Remembered settings** — the last Power / Speed / Passes you typed into a
  row or applied with the batch bar are stored in browser storage
  (`loom.laserSettings.v1`). After a reload, newly added rows start from those
  values again.

## Laser control

The Laser sheet shows **only what will be plotted**: pattern rows draw just
their strings, outline rows just the border (or the text contours), fill rows
just the hatch lines inside text, line rows the line — nothing else from the
drawing appears.

- **Connect USB** opens the Web Serial port picker (GRBL, 115200 8N1) —
  **Chrome or Edge** only; Firefox and Safari have no Web Serial (the app says
  so and offers the Simulator). **Simulator** runs a built-in GRBL-ish
  controller so the whole flow works without hardware. `$32=1` (laser mode) is
  enabled automatically on connect. The app first talks to an already-running
  controller **without rebooting it**; only when it stays silent does it fall
  back to Ctrl-X and finally a DTR/RTS pulse.
- **EEPROM settings** — on connect the app reads `$$` (and `$I` for the
  firmware version when the board printed no banner) and shows the settings in
  a collapsible **EEPROM settings · N values** list. **Read EEPROM** re-reads
  `$$` on demand without rebooting the controller. A controller boot notice
  `error:7` (EEPROM read failed, using defaults) is shown as a harmless info
  note and never aborts a command or the job.
- **Origin (software zero)** — the teal crosshair is the **sheet cursor**.
  **Zero here** sets the real head's *current* position as sheet (0, 0)
  without sending anything to the controller: the crosshair jumps to 0, 0 and
  every later plot / frame / trace is silently shifted so sheet coordinates
  match the real bed position (the controller's own work zero is untouched).
  **Set cursor position** lets you tell the app where the real laser is right
  now: arm it, tap the sheet point under the head — only the crosshair moves
  there (the head stays put, the panel shows *Sheet cursor x, y mm*). With
  **Go to point** armed, tapping the sheet sends the head to that sheet point
  (through the software zero); **Go to origin** drives the head to sheet
  0, 0. Reconnecting resets the software zero to the controller's 0, 0.
- **Frame box** traces the job's bounding box with the laser off. **Trace 2 %**
  follows every outline in the layout at 2 % power (confirm first).
- **Plot** shows a summary (entries, estimated time, size, outside-work-area
  warning) and streams the job: progress, Pause / Resume, Stop (soft reset),
  estimated remaining time, screen wake lock.
- **Pause rows in the layout** make plotting wait between pieces: the job card
  switches to *“paused between pieces”* with a **Continue** button and the
  laser off (see Laser layout above). Without Pause rows the whole job streams
  continuously.
- **Notification sounds** — a small Web Audio chime plays when a Pause row
  kicks in (two descending notes) and when a job finishes (three rising notes).
  No audio files; the Plot / Frame / Trace / Continue click unlocks the browser
  audio.
- Outlines and lines honour their pass count (the loop is repeated); travel
  between strings is ordered nearest-neighbour to save air time. The G-code is
  `G21 G90 M5`, `M4 S<power>` per entry, `G0` moves and `G1` feeds, ending in
  `M5`.

## Android

Web Serial requires HTTPS. Host the built `dist/` on any static HTTPS host (or
use `adb reverse` + localhost). Chrome for Android only exposes Web Serial on
devices/ROMs that provide the new Android serial stack; if the app reports
that Web Serial is unavailable, the simulator still covers the whole workflow.

## Safety

Class 4, 450 nm laser. Wear goggles, close the lid, and never leave a running
job alone. The app's pause/stop are conveniences, not a safety interlock.

## Not there yet

- No ellipse/arc G-code (circles and curves are sampled to short chords; fine
  for engraving).
- Text cannot be string-pattern filled (use solid hatch or outline); importing
  your own `.ttf`/`.otf` font is not built in yet.
- Pattern, text/font settings and the name are edited one shape at a time
  (multi-selection shares geometry, colour, z-order and move / resize / rotate /
  copy / paste / cut / duplicate / delete).
- No G-code file export, SVG import, cut tabs, or cloud/import of anything but
  Loom's own JSON project files and the SVG export.
- Checked with the built-in simulator and a first real plot on an Atomstack
  A5 Pro+ (Chrome, CH340); always start with **Frame box**, then **Trace 2 %**,
  then a low-power plot on scrap.

## Layout of the code

```
src/
  geometry.ts   points, rings, clipping, offsetting, arc-length perimeter
  pattern.ts    the weave: Classic (i/N → T·i/N) and Rose (r = cos(T·θ)), + phase
  doc.ts        shapes, layout entries, transforms, demo, project/sheets, sanitise, pattern cache
  snap.ts       catching: points of interest → edges → mm grid; moving-shape snap
  expr.ts       arithmetic for number fields (123+10, 2*(3+4), 12,5 …)
  fonts.ts      font arts: glyph outline layout, contour segments, solid hatch
  fontData.ts   generated glyph data (scripts/build-fonts.mjs → npm run fonts)
  gcode.ts      job / frame / trace builders, jobOps (what the Laser sheet draws)
  svg.ts        SVG export: the layout job or the whole drawing (mm, y-up flip)
  history.ts    undo with gesture coalescing
  view.ts       mm ↔ screen viewport (y-up)
  machine/      GRBL controller, Web Serial transport, simulator
  app.ts        state, gestures, rendering, overlays, project files, laser job
  ui/           DOM helpers, icons, inspector / layout / laser panels, help guide
  style.css     paper theme
scripts/
  build-fonts.mjs  extracts glyphs from OFL fonts + Hershey data into fontData.ts
  e2e.mjs          Playwright-core end-to-end checks + screenshots
```
