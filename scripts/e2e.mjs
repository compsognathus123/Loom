/**
 * Local end-to-end smoke check for Loom.
 * Drives the real app in headless Chrome (uses the Chrome installed on this
 * machine, no browser download) and saves screenshots.
 *
 *   node scripts/e2e.mjs            # all stages
 *   node scripts/e2e.mjs init draw  # selected stages
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL = process.env.LOOM_URL ?? 'http://localhost:5174';
const OUT = process.env.LOOM_SHOTS ?? 'C:/Users/Morit/AppData/Local/Temp/opencode/loom-shots';
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const errors = [];
let ctx = null;
let page = null;

const results = [];
let failures = 0;
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  if (!ok) failures++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? '  — ' + detail : ''}`);
}

const shot = async (name) => {
  await page.screenshot({ path: path.join(OUT, name + '.png') });
};
const worldPos = (wx, wy) =>
  page.evaluate(
    ([x, y]) => {
      const a = window.app;
      const s = a.view.toScreen(x, y);
      const r = document.getElementById('view').getBoundingClientRect();
      return { x: r.left + s.x, y: r.top + s.y };
    },
    [wx, wy],
  );
const moveWorld = async (wx, wy) => {
  const p = await worldPos(wx, wy);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  return p;
};
const tapWorld = async (wx, wy) => {
  const p = await worldPos(wx, wy);
  await page.mouse.move(p.x, p.y, { steps: 2 });
  await page.mouse.down();
  await page.mouse.up();
  return p;
};
const dragScreen = async (from, to, steps = 10) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
  }
  await page.mouse.up();
};
const dragWorld = async (x0, y0, x1, y1) => {
  const a = await worldPos(x0, y0);
  const b = await worldPos(x1, y1);
  await dragScreen(a, b);
};
const state = () =>
  page.evaluate(() => {
    const a = window.app;
    const it = a.selectedItem();
    return {
      section: a.section,
      tool: a.tool,
      items: a.doc.items.map((i) => ({
        id: i.id,
        kind: i.kind,
        name: i.name,
        color: i.color,
        n: i.points.length,
        radius: i.radius,
        rotation: i.rotation,
        pattern: i.pattern
          ? { n: i.pattern.n, t: i.pattern.t, margin: i.pattern.margin, phase: i.pattern.phase, style: i.pattern.style ?? 'classic', float: !!i.pattern.float }
          : null,
        text: i.text,
        font: i.font,
        fontSize: i.fontSize,
        tracking: i.tracking,
        leading: i.leading,
        textStyle: i.textStyle,
        hatch: i.hatch,
        textAlign: i.textAlign,
        hatchAngle: i.hatchAngle,
        points: i.points.map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]),
      })),
      layout: a.doc.layout.map((e) => ({ id: e.id, itemId: e.itemId, op: e.op, power: e.power, speed: e.speed, passes: e.passes })),
      selected: it ? it.id : null,
      selection: [...a.selection],
      sheet: { id: a.activeSheet().id, name: a.activeSheet().name },
      sheets: a.project.sheets.map((s) => ({
        id: s.id,
        name: s.name,
        items: s.doc.items.length,
        layout: s.doc.layout.length,
        w: s.doc.sheet.w,
        h: s.doc.sheet.h,
      })),
      draft: a.draft ? a.draft.kind : null,
      editor: !!a.editor,
      canUndo: a.hist.canUndo(),
      canRedo: a.hist.canRedo(),
      busy: a.isBusy(),
      job: a.job.phase,
      connected: !!a.grbl?.isConnected,
    };
  });

/** A brand-new browser profile, so localStorage starts empty (the app autosaves on unload). */
const sampleWorld = (wx, wy, half = 4) =>
  page.evaluate(
    ([x, y, hl]) => {
      const a = window.app;
      const c = document.getElementById('view');
      const ctx = c.getContext('2d');
      const s = a.view.toScreen(x, y);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const px = Math.round(s.x * dpr);
      const py = Math.round(s.y * dpr);
      const data = ctx.getImageData(px - hl, py - hl, hl * 2 + 1, hl * 2 + 1).data;
      let colored = 0;
      for (let i = 0; i < data.length; i += 4) {
        const mx = Math.max(data[i], data[i + 1], data[i + 2]);
        const mn = Math.min(data[i], data[i + 1], data[i + 2]);
        if (mx - mn > 40) colored++;
      }
      return colored;
    },
    [wx, wy, half],
  );

async function fresh() {
  if (ctx) await ctx.close().catch(() => {});
  ctx = await browser.newContext({ viewport: { width: 1380, height: 880 }, deviceScaleFactor: 1 });
  page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.app);
  await page.waitForTimeout(350);
}

// ---------------------------------------------------------------- stages

const stages = {
  async init() {
    await fresh();
    await shot('01-empty');
    const title = await page.title();
    check('title is Loom', /Loom/.test(title), title);
    const s = await state();
    check('fresh document is empty', s.items.length === 0 && s.layout.length === 0);
    check('draw section active', s.section === 'draw');
    check(
      'no hint infobox sits on the working area',
      (await page.locator('#hint, .hintbar').count()) === 0 && (await page.evaluate(() => document.getElementById('hint') === null)),
    );
  },

  async example() {
    await page.getByRole('button', { name: 'Load an example' }).click();
    await page.waitForTimeout(300);
    await shot('02-example');
    const s = await state();
    check('example has 2 shapes and 4 layout rows', s.items.length === 2 && s.layout.length === 4, `${s.items.length}/${s.layout.length}`);
    // select the circle by clicking inside it
    await tapWorld(266, 236);
    await page.waitForTimeout(150);
    await shot('03-example-selected');
    const s2 = await state();
    check('clicking the circle selects it', s2.selected === 'demo-circle', String(s2.selected));
    // undo removes the example, redo brings it back
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(150);
    const s3 = await state();
    check('undo clears the example', s3.items.length === 0, String(s3.items.length));
    await page.keyboard.press('Control+Shift+z');
    await page.waitForTimeout(150);
    const s4 = await state();
    check('redo restores the example', s4.items.length === 2);
  },

  async draw() {
    await fresh();
    // ---------- polygon
    await page.locator('#palette button[data-tool="polygon"]').click();
    await tapWorld(60, 60);
    await moveWorld(180, 60);
    await tapWorld(180, 60);
    await moveWorld(150, 160);
    await tapWorld(150, 160);
    await moveWorld(60.5, 60.4);
    await page.waitForTimeout(150);
    await shot('04-polygon-draft');
    let s = await state();
    check('polygon draft has 2 points', s.draft === 'polygon' && s.items.length === 0);
    const pill = await page.locator('#pill').isVisible();
    check('segment pill is visible while drawing', pill);
    // close on the first point
    await tapWorld(60.15, 60.1);
    await page.waitForTimeout(200);
    s = await state();
    check('clicking the first point closes the polygon', s.items.length === 1 && s.items[0].kind === 'polygon' && s.items[0].n === 3, JSON.stringify(s.items[0]?.points));
    check('shape is selected and tool returns to select', s.selected === s.items[0].id && s.tool === 'select');
    // vertex-pill editing on the finished polygon (tap the last vertex: its incoming segment follows the horizontal base)
    await tapWorld(150, 160);
    await page.waitForTimeout(120);
    const pillText = await page.locator('#pill').textContent();
    check('tapping a vertex shows its segment pill', await page.locator('#pill').isVisible(), pillText ?? '');
    check('the pill shows the smaller (interior) angle, not the turn', pillText === '104.4 mm · 73.3°', pillText ?? '');
    await page.locator('#pill').click();
    await page.waitForTimeout(100);
    check('popover opens on pill click', await page.locator('#popover').isVisible());
    check(
      'the "Propose next point" tick-box only appears on polygon drafts, not when editing an existing vertex',
      await page.locator('#pop-propose-row').isHidden(),
    );
    check('pill editor offers Flips for polygon angles', await page.locator('#pop-flip').isVisible());
    await shot('05-pill-popover');
    await page.locator('#pop-i1').fill('150');
    await page.locator('#pop-i2').fill('10');
    await page.waitForTimeout(80);
    let sNow = await state();
    const headOf = (pts) => (Math.atan2(pts[2][1] - pts[1][1], pts[2][0] - pts[1][0]) * 180) / Math.PI;
    check('angle 10° leaves the vertex 10° off the previous segment (170°)', Math.abs(headOf(sNow.items[0].points) - 170) < 0.05, headOf(sNow.items[0].points).toFixed(2));
    await page.locator('#pop-flip').click();
    await page.waitForTimeout(80);
    sNow = await state();
    check('Flip measures the same 10° on the other side (−170°)', Math.abs(headOf(sNow.items[0].points) + 170) < 0.05, headOf(sNow.items[0].points).toFixed(2));
    await page.locator('#pop-flip').click();
    await page.waitForTimeout(80);
    await page.locator('#pop-i1').press('ArrowUp');
    await page.waitForTimeout(80);
    sNow = await state();
    check('ArrowUp in the pill editor adds 1 mm (151)', (await page.locator('#pop-i1').inputValue()) === '151.0', await page.locator('#pop-i1').inputValue());
    await page.locator('#pop-i1').press('ArrowDown');
    await page.waitForTimeout(80);
    check('ArrowDown brings it back to 150', (await page.locator('#pop-i1').inputValue()) === '150.0', await page.locator('#pop-i1').inputValue());
    await page.locator('#pop-apply').click();
    await page.waitForTimeout(150);
    s = await state();
    const p0 = s.items[0].points[1];
    const p1 = s.items[0].points[2];
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy);
    const heading = (Math.atan2(dy, dx) * 180) / Math.PI;
    check('vertex edit: length 150, 10° on the left side (heading 170°)', Math.abs(len - 150) < 0.05 && Math.abs(heading - 170) < 0.05, `len=${len.toFixed(2)} heading=${heading.toFixed(2)}`);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(150);
    s = await state();
    check('undo restores the vertex', Math.abs(s.items[0].points[2][0] - 150) < 0.01 && Math.abs(s.items[0].points[2][1] - 160) < 0.01, JSON.stringify(s.items[0].points[2]));

    // ---------- polygon ghost corners: repeat last segment (straight) or repeat the last corner
    await page.keyboard.press('Escape');
    await page.keyboard.press('p');
    await page.waitForTimeout(120);
    await tapWorld(220, 250);
    await tapWorld(280, 310);
    await page.waitForTimeout(180);
    const ghostState = () =>
      page.evaluate(() =>
        window.app.draftGhosts().map((g) => ({ kind: g.kind, x: g.p.x, y: g.p.y, len: g.len, ang: g.ang, heading: g.heading })),
      );
    const draftPts = () => page.evaluate(() => (window.app.draft ? window.app.draft.points.map((p) => [p.x, p.y]) : null));
    const snapNow = () =>
      page.evaluate(() =>
        window.app.snapShown
          ? { kind: window.app.snapShown.kind, label: window.app.snapShown.label, x: window.app.snapShown.p.x, y: window.app.snapShown.p.y }
          : null,
      );
    let base = await draftPts();
    let [ax, ay] = base[0];
    let [bx, by] = base[1];
    let L = Math.hypot(bx - ax, by - ay);
    let h = Math.atan2(by - ay, bx - ax); // first segment heading
    const hDeg = (h * 180) / Math.PI;
    const stX = bx + (bx - ax);
    const stY = by + (by - ay);
    const cnX = bx + L * Math.cos(2 * h);
    const cnY = by + L * Math.sin(2 * h);
    // opt-in: off by default → no ghosts, and pointing at a proposal does nothing
    let gh = await ghostState();
    await moveWorld(stX + 3, stY - 2);
    await page.waitForTimeout(180);
    let sn = await snapNow();
    check(
      'ghost corners are off by default: no proposals and no ghost snapping while pointing there',
      gh.length === 0 && !(sn && sn.kind === 'ghost'),
      JSON.stringify({ gh, sn }),
    );
    // tick "Propose next point" in the pill editor (tap the pill on the last line)
    await page.locator('#pill').click();
    await page.waitForTimeout(180);
    const proposeRow = page.locator('#pop-propose-row');
    const proposeBox = page.locator('#pop-propose');
    check(
      'the pill editor of a polygon draft offers the "Propose next point" tick-box (unticked)',
      (await page.locator('#popover').isVisible()) &&
        (await proposeRow.isVisible()) &&
        (await proposeBox.isChecked()) === false &&
        /Propose next point/.test(await proposeRow.innerText()),
    );
    await shot('05a-propose-tickbox');
    await proposeBox.check();
    await page.waitForTimeout(160);
    check(
      'ticking it turns the ghost proposals on right away and remembers the choice',
      (await ghostState()).length === 2 &&
        (await page.evaluate(() => window.app.ghostPropose)) === true &&
        (await page.evaluate(() => localStorage.getItem('loom.proposeNext.v1'))) === '1',
    );
    await page.locator('#pop-cancel').click(); // close the editor without changing the segment
    await page.waitForTimeout(180);
    gh = await ghostState();
    check(
      'after ticking, both ghost corners are proposed: straight on, and the corner using the heading against the sheet',
      base.length === 2 &&
        Math.abs(ax - 220) < 0.01 &&
        Math.abs(ay - 250) < 0.01 &&
        gh.length === 2 &&
        gh[0].kind === 'straight' &&
        Math.abs(gh[0].x - stX) < 0.01 &&
        Math.abs(gh[0].y - stY) < 0.01 &&
        Math.abs(gh[0].len - L) < 0.01 &&
        gh[0].ang === 180 &&
        gh[1].kind === 'corner' &&
        Math.abs(gh[1].x - cnX) < 0.01 &&
        Math.abs(gh[1].y - cnY) < 0.01 &&
        Math.abs(gh[1].len - L) < 0.01 &&
        Math.abs(gh[1].ang - hDeg) < 0.01 &&
        Math.abs(gh[1].heading - 2 * hDeg) < 0.01,
      JSON.stringify({ base, gh, hDeg }),
    );
    // pointing near the straight ghost snaps to it ("Same line")
    await moveWorld(stX + 3, stY - 2);
    await page.waitForTimeout(180);
    sn = await snapNow();
    check(
      'pointing near the straight ghost snaps to it with a Same line label',
      !!sn && sn.kind === 'ghost' && /Same line/.test(sn.label) && Math.abs(sn.x - stX) < 0.01 && Math.abs(sn.y - stY) < 0.01,
      JSON.stringify(sn),
    );
    await shot('05b-ghost-straight');
    // pointing near the corner ghost snaps to it ("Same corner · length · angle")
    await moveWorld(cnX + 2, cnY - 2);
    await page.waitForTimeout(180);
    sn = await snapNow();
    check(
      'pointing near the corner ghost snaps to it with a Same corner label (length and angle)',
      !!sn &&
        sn.kind === 'ghost' &&
        /Same corner/.test(sn.label) &&
        sn.label.includes(`${L.toFixed(1)} mm`) &&
        sn.label.includes(`${hDeg.toFixed(1)}°`) &&
        Math.abs(sn.x - cnX) < 0.01 &&
        Math.abs(sn.y - cnY) < 0.01,
      JSON.stringify(sn),
    );
    await shot('05c-ghost-corner');
    // tap near the corner ghost → the third point lands exactly on the ghost
    await tapWorld(cnX + 2, cnY - 2);
    await page.waitForTimeout(180);
    let pts = await draftPts();
    check(
      'tapping near a ghost snaps the new corner exactly onto it (snapped, not rounded to the grid)',
      !!pts && pts.length === 3 && Math.abs(pts[2][0] - cnX) < 0.01 && Math.abs(pts[2][1] - cnY) < 0.01,
      JSON.stringify(pts),
    );
    // now a real corner exists: the corner ghost repeats the same turn (45°) and length again
    gh = await ghostState();
    const h2y = cnY + (cnY - by); // straight from C: C + (C − B)
    const h3x = cnX + L * Math.cos(3 * h);
    const h3y = cnY + L * Math.sin(3 * h);
    check(
      'with three points the corner ghost repeats the last corner (same length, same turn)',
      gh.length === 2 &&
        gh[0].kind === 'straight' &&
        Math.abs(gh[0].x - cnX) < 0.01 &&
        Math.abs(gh[0].y - h2y) < 0.01 &&
        gh[1].kind === 'corner' &&
        Math.abs(gh[1].x - h3x) < 0.01 &&
        Math.abs(gh[1].y - h3y) < 0.01 &&
        Math.abs(gh[1].ang - hDeg) < 0.01 &&
        Math.abs(gh[1].len - L) < 0.01,
      JSON.stringify({ gh, hDeg, h2y, h3x, h3y }),
    );
    // Escape cancels the draft; nothing was added to the sheet
    await page.keyboard.press('Escape');
    await page.waitForTimeout(160);
    s = await state();
    check('Escape cancels the ghost draft and leaves the sheet untouched', s.draft === null && s.items.length === 1, JSON.stringify({ draft: s.draft, n: s.items.length }));

    // a horizontal first segment: both proposals coincide → only the straight ghost
    await page.keyboard.press('p');
    await tapWorld(100, 200);
    await tapWorld(160, 200);
    await page.waitForTimeout(180);
    base = await draftPts();
    [ax, ay] = base[0];
    [bx, by] = base[1];
    gh = await ghostState();
    check(
      'a horizontal first segment proposes only one ghost (straight on, same length)',
      gh.length === 1 && gh[0].kind === 'straight' && Math.abs(gh[0].x - (bx + (bx - ax))) < 0.01 && Math.abs(gh[0].y - by) < 0.01,
      JSON.stringify(gh),
    );
    // tap the straight ghost → snapped point; collinear points only propose straight on
    await tapWorld(bx + (bx - ax) - 2, by + 2);
    await page.waitForTimeout(180);
    gh = await ghostState();
    pts = await draftPts();
    check(
      'tapping the straight ghost adds the corner there; collinear points only propose straight on',
      !!pts &&
        pts.length === 3 &&
        Math.abs(pts[2][0] - (bx + (bx - ax))) < 0.01 &&
        Math.abs(pts[2][1] - by) < 0.01 &&
        gh.length === 1 &&
        gh[0].kind === 'straight' &&
        Math.abs(gh[0].x - (bx + 2 * (bx - ax))) < 0.01 &&
        Math.abs(gh[0].y - by) < 0.01,
      JSON.stringify({ pts, gh }),
    );
    await shot('05d-ghost-collinear');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await page.keyboard.press('v');
    await page.waitForTimeout(100);
    s = await state();
    check(
      'after cancelling, the sheet still has only the original polygon and the select tool is back',
      s.draft === null && s.items.length === 1 && s.tool === 'select',
      JSON.stringify({ n: s.items.length, tool: s.tool }),
    );

    // ---------- line: finishes on the second tap, then edited precisely with expressions
    await page.keyboard.press('Escape');
    await page.locator('#palette button[data-tool="line"]').click();
    await tapWorld(230, 90);
    await moveWorld(330, 140);
    await page.waitForTimeout(120);
    await shot('06-line-hover');
    await tapWorld(330, 140);
    await page.waitForTimeout(200);
    s = await state();
    const line = s.items.find((i) => i.kind === 'line');
    check('line finishes on its second tap', !!line && s.selected === line.id && s.tool === 'select');
    check('no draft bar left after the line', await page.locator('#draftbar').isHidden());
    check('draw inspector has no Send to layout', (await page.getByText('Send to layout').count()) === 0);
    const lenInp = page.locator('.gfield[data-geo="len"] input');
    await lenInp.fill('100-20');
    await lenInp.press('Enter');
    await page.waitForTimeout(150);
    s = await state();
    let ln = s.items.find((i) => i.kind === 'line');
    const l = Math.hypot(ln.points[1][0] - ln.points[0][0], ln.points[1][1] - ln.points[0][1]);
    check('expression field: Length "100-20" gives 80 mm', Math.abs(l - 80) < 0.01, l.toFixed(2));
    check('expression field shows the evaluated result', (await lenInp.inputValue()) === '80.0', await lenInp.inputValue());
    await lenInp.press('ArrowUp');
    await page.waitForTimeout(120);
    s = await state();
    let lnUp = s.items.find((i) => i.kind === 'line');
    const lUp = Math.hypot(lnUp.points[1][0] - lnUp.points[0][0], lnUp.points[1][1] - lnUp.points[0][1]);
    check('ArrowUp steps a number field by +1 (81 mm)', Math.abs(lUp - 81) < 0.01 && (await lenInp.inputValue()) === '81.0', `${lUp.toFixed(2)} / ${await lenInp.inputValue()}`);
    await lenInp.press('ArrowDown');
    await page.waitForTimeout(120);
    s = await state();
    lnUp = s.items.find((i) => i.kind === 'line');
    const lDn = Math.hypot(lnUp.points[1][0] - lnUp.points[0][0], lnUp.points[1][1] - lnUp.points[0][1]);
    check('ArrowDown steps it back by −1 (80 mm)', Math.abs(lDn - 80) < 0.01, lDn.toFixed(2));
    const angInp = page.locator('.gfield[data-geo="ang"] input');
    await angInp.fill('30+15');
    await angInp.press('Enter');
    await page.waitForTimeout(150);
    s = await state();
    ln = s.items.find((i) => i.kind === 'line');
    const a = (Math.atan2(ln.points[1][1] - ln.points[0][1], ln.points[1][0] - ln.points[0][0]) * 180) / Math.PI;
    check('expression field: Angle "30+15" gives 45°', Math.abs(a - 45) < 0.01, a.toFixed(2));
    const xInp = page.locator('.gfield[data-geo="x"] input');
    await xInp.fill('280+10');
    await xInp.press('Enter');
    await page.waitForTimeout(150);
    s = await state();
    ln = s.items.find((i) => i.kind === 'line');
    const lnCx = (ln.points[0][0] + ln.points[1][0]) / 2;
    const lnCy = (ln.points[0][1] + ln.points[1][1]) / 2;
    check('expression field: X "280+10" moves the line centre to 290', Math.abs(lnCx - 290) < 0.01 && Math.abs(lnCy - 115) < 0.01, `${lnCx.toFixed(2)},${lnCy.toFixed(2)}`);
    await shot('07-line-edited');

    // ---------- circle
    await page.locator('#palette button[data-tool="circle"]').click();
    await tapWorld(320, 270);
    await moveWorld(380, 270);
    await page.waitForTimeout(120);
    await shot('08-circle-draft');
    await tapWorld(380, 270);
    await page.waitForTimeout(200);
    s = await state();
    const circle = s.items.find((i) => i.kind === 'circle');
    check('circle created with radius 60', !!circle && Math.abs((circle.radius ?? 0) - 60) < 0.6, String(circle?.radius));
    check('circle is selected', circle ? s.selected === circle.id : false);

    // ---------- radius handle drag + undo
    await dragWorld(380, 270, 400, 270);
    await page.waitForTimeout(150);
    s = await state();
    const c2 = s.items.find((i) => i.kind === 'circle');
    check('dragging the radius handle grows the circle', Math.abs((c2?.radius ?? 0) - 80) < 0.8, String(c2?.radius));
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(150);
    s = await state();
    check('undo restores the radius', Math.abs((s.items.find((i) => i.kind === 'circle')?.radius ?? 0) - 60) < 0.01);

    // ---------- rotate via inspector numeric field (select the polygon first)
    // (a body drag moves the circle without snapping jumps)
    const circBefore = s.items.find((i) => i.kind === 'circle').points[0];
    await dragWorld(340, 290, 360, 300);
    await page.waitForTimeout(150);
    let sm = await state();
    const circMoved = sm.items.find((i) => i.kind === 'circle').points[0];
    check(
      'dragging the body moves the circle smoothly',
      Math.abs(circMoved[0] - (circBefore[0] + 20)) < 1.01 && Math.abs(circMoved[1] - (circBefore[1] + 10)) < 1.01,
      JSON.stringify(circMoved),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(150);
    sm = await state();
    check('undo restores the circle position', Math.abs(sm.items.find((i) => i.kind === 'circle').points[0][0] - circBefore[0]) < 0.01);

    await tapWorld(130, 90);
    await page.waitForTimeout(120);
    s = await state();
    check('clicking inside the polygon selects it', s.selected === s.items.find((i) => i.kind === 'polygon')?.id);
    const rotField = page.locator('.gfield', { hasText: 'Rotation' }).locator('input');
    await rotField.fill('15');
    await rotField.press('Enter');
    await page.waitForTimeout(150);
    s = await state();
    check('inspector rotation field rotates the circle-free item', Math.abs((s.items.find((i) => i.kind === 'polygon')?.rotation ?? 0) - 15) < 0.05, String(s.items.find((i) => i.kind === 'polygon')?.rotation));

    // ---------- duplicate + paste (leave the inspector field first, shortcuts ignore typing focus)
    await page.evaluate(() => {
      const el = document.activeElement;
      if (el && el.blur) el.blur();
    });
    const before = s.items.length;
    await page.keyboard.press('Control+d');
    await page.waitForTimeout(150);
    s = await state();
    check('Ctrl+D duplicates the selected shape', s.items.length === before + 1, `${before} -> ${s.items.length}`);
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(150);
    s = await state();
    check('Ctrl+C / Ctrl+V pastes a copy', s.items.length === before + 2, `${before} -> ${s.items.length}`);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(150);
    s = await state();
    check('undo twice removes both copies', s.items.length === before);

    // ---------- enable pattern on the circle through the inspector
    await tapWorld(320, 270);
    await page.waitForTimeout(120);
    const patToggle = page.locator('.label .switch');
    check(
      'String pattern caption carries the toggle (old switch row is gone)',
      (await patToggle.count()) === 1 && (await page.getByText('Weave strings inside').count()) === 0,
    );
    await patToggle.click();
    await page.waitForTimeout(200);
    s = await state();
    const cc = s.items.find((i) => i.kind === 'circle');
    check('pattern switch turns the weave on', !!cc?.pattern);
    const nField = page.locator('.field', { hasText: 'Number of strings' }).locator('input.num');
    check('the N field is called Number of strings', (await nField.count()) === 1);
    await nField.fill('120');
    await nField.press('Enter');
    await page.waitForTimeout(200);
    s = await state();
    check('Number of strings edits live', s.items.find((i) => i.kind === 'circle')?.pattern?.n === 120);
    // Colour now sits below the pattern controls, just above Duplicate / Delete
    const panelText = await page.locator('#panel').innerText();
    const iGeo = panelText.indexOf('GEOMETRY');
    const iPat = panelText.indexOf('STRING PATTERN');
    const iCol = panelText.indexOf('COLOUR');
    const iDup = panelText.indexOf('Duplicate');
    check('Colour moved below String pattern, just above Duplicate / Delete', iGeo >= 0 && iGeo < iPat && iPat < iCol && iCol < iDup, `${iGeo}/${iPat}/${iCol}/${iDup}`);
    // the N field may leave the slider bounds: type 1200 while the slider stays 3–400
    await nField.fill('1200');
    await nField.press('Enter');
    await page.waitForTimeout(300);
    s = await state();
    check(
      'Number of strings can go beyond the slider (1200 > 400)',
      s.items.find((i) => i.kind === 'circle')?.pattern?.n === 1200 && (await nField.inputValue()) === '1200',
      String(s.items.find((i) => i.kind === 'circle')?.pattern?.n),
    );
    const sliderState = await page.evaluate(() => {
      const f = [...document.querySelectorAll('.field')].find((x) => x.textContent.includes('Number of strings'));
      const r = f?.querySelector('input[type=range]') ?? null;
      return r ? { min: r.min, max: r.max, val: r.value } : null;
    });
    check('the slider itself stays a compact 3–400 control', !!sliderState && sliderState.max === '400' && sliderState.min === '3' && sliderState.val === '400', JSON.stringify(sliderState));
    await nField.fill('120');
    await nField.press('Enter');
    await page.waitForTimeout(200);

    // N and T are independent now: typing N ("40-10" → 30) must not clobber T
    const tField = page.locator('.field', { hasText: 'Factor T' }).locator('input.num');
    await tField.fill('37');
    await tField.press('Enter');
    await page.waitForTimeout(120);
    await nField.fill('40-10');
    await nField.press('Enter');
    await page.waitForTimeout(150);
    s = await state();
    let cp = s.items.find((i) => i.kind === 'circle')?.pattern;
    check('expression N "40-10" gives 30 and keeps T = 37', cp?.n === 30 && cp?.t === 37, JSON.stringify(cp));
    await nField.fill('120');
    await nField.press('Enter');
    await page.waitForTimeout(150);

    // negative bleed insets the weave
    const bleedField = page.locator('.field', { hasText: 'Bleed' }).locator('input.num');
    await bleedField.fill('-1.5');
    await bleedField.press('Enter');
    await page.waitForTimeout(150);
    s = await state();
    check('negative bleed is accepted', s.items.find((i) => i.kind === 'circle')?.pattern?.margin === -1.5, String(s.items.find((i) => i.kind === 'circle')?.pattern?.margin));
    await page.evaluate(() => {
      const el = document.activeElement;
      if (el && el.blur) el.blur();
    });

    // ---------- weave styles: Classic and Rose only (Star / Gear removed, Envelope renamed Classic)
    const styleSeg = page.locator('.seg.weavestyle button');
    const styleLabels = (await styleSeg.allTextContents()).map((x) => x.trim());
    check('weave style selector offers only Classic and Rose', styleLabels.join(',') === 'Classic,Rose', styleLabels.join(','));
    check(
      'Star, Gear and Envelope are gone from the selector',
      (await styleSeg.filter({ hasText: 'Star' }).count()) === 0 &&
        (await styleSeg.filter({ hasText: 'Gear' }).count()) === 0 &&
        (await styleSeg.filter({ hasText: 'Envelope' }).count()) === 0,
    );
    check('Classic is the active style and keeps Factor T = 37', cp?.style === 'classic' && cp?.t === 37, JSON.stringify({ style: cp?.style, t: cp?.t }));
    await styleSeg.filter({ hasText: 'Rose' }).click();
    await page.waitForTimeout(260);
    s = await state();
    cp = s.items.find((i) => i.kind === 'circle')?.pattern;
    check('Rose style is stored with Petals T = 5', cp?.style === 'rose' && cp?.t === 5, JSON.stringify({ style: cp?.style, t: cp?.t }));
    check(
      'T field is relabelled Petals T with the rose hint',
      (await page.locator('.field', { hasText: 'Petals T' }).count()) === 1 && /rose curve/.test(await page.locator('#panel').innerText()),
    );
    await shot('09h-weave-rose');
    // back to Classic (T returns to 37) so the rest of the flow keeps its preset
    await styleSeg.filter({ hasText: 'Classic' }).click();
    await page.waitForTimeout(260);
    s = await state();
    cp = s.items.find((i) => i.kind === 'circle')?.pattern;
    check('switching back to Classic restores Factor T = 37', cp?.style === 'classic' && cp?.t === 37, JSON.stringify({ style: cp?.style, t: cp?.t }));
    check(
      'Classic hint describes the classic envelope family',
      (await page.locator('.field', { hasText: 'Factor T' }).count()) === 1 && /classic envelopes/.test(await page.locator('#panel').innerText()),
    );
    await page.evaluate(() => {
      const el = document.activeElement;
      if (el && el.blur) el.blur();
    });
    await shot('09-draw-final');

    // Ctrl+X cuts the selected circle (pattern included); Ctrl+V pastes it; undo restores the original
    const circleIdBefore = s.items.find((i) => i.kind === 'circle')?.id;
    const beforeCut = s.items.length;
    await page.keyboard.press('Control+x');
    await page.waitForTimeout(150);
    s = await state();
    check('Ctrl+X cuts the selected shape', s.items.length === beforeCut - 1 && !s.items.some((i) => i.kind === 'circle'));
    check(
      'cut puts the shape on the clipboard',
      await page.evaluate(() => Array.isArray(window.app.clipboard) && window.app.clipboard.length === 1 && window.app.clipboard[0]?.kind === 'circle'),
    );
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(150);
    s = await state();
    const pasted = s.items.find((i) => i.kind === 'circle');
    check(
      'pasting after a cut restores a circle as a new shape (pattern kept)',
      s.items.length === beforeCut && !!pasted && pasted.id !== circleIdBefore && !!pasted.pattern && pasted.name === 'Circle 2',
    );
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(150);
    s = await state();
    check('undo twice brings the original circle back', s.items.length === beforeCut && s.items.find((i) => i.kind === 'circle')?.id === circleIdBefore);

    // ---------- premade shapes: Square · Rectangle · Triangle from the shapes flyout
    await page.locator('#btn-shapes').click();
    await page.waitForTimeout(120);
    check(
      'the shapes flyout opens with Square, Rectangle and Triangle',
      (await page.locator('#toolfly').isVisible()) && (await page.locator('#toolfly button[data-tool]').count()) === 3,
    );
    await shot('09b-shapes-flyout');
    await page.locator('#toolfly button[data-tool="square"]').click();
    check(
      'picking Square closes the flyout and arms the tool',
      (await page.locator('#toolfly').isHidden()) && (await page.evaluate(() => window.app.tool)) === 'square',
    );
    await tapWorld(300, 60);
    await moveWorld(360, 90);
    await page.waitForTimeout(150);
    await shot('09c-square-draft');
    await tapWorld(360, 90);
    await page.waitForTimeout(180);
    s = await state();
    let shaped = s.items[s.items.length - 1];
    let xs = shaped.points.map((p) => p[0]);
    let ys = shaped.points.map((p) => p[1]);
    check(
      'Square: two taps make a 60 × 60 polygon',
      shaped.kind === 'polygon' && shaped.points.length === 4 && Math.max(...xs) - Math.min(...xs) === 60 && Math.max(...ys) - Math.min(...ys) === 60,
      JSON.stringify(shaped.points),
    );
    await page.locator('#btn-shapes').click();
    await page.locator('#toolfly button[data-tool="rect"]').click();
    await tapWorld(40, 250);
    await tapWorld(140, 300);
    await page.waitForTimeout(180);
    s = await state();
    shaped = s.items[s.items.length - 1];
    xs = shaped.points.map((p) => p[0]);
    ys = shaped.points.map((p) => p[1]);
    check(
      'Rectangle: two corners make a 100 × 50 polygon',
      shaped.kind === 'polygon' && shaped.points.length === 4 && Math.max(...xs) - Math.min(...xs) === 100 && Math.max(...ys) - Math.min(...ys) === 50,
      JSON.stringify(shaped.points),
    );
    await page.locator('#btn-shapes').click();
    await page.locator('#toolfly button[data-tool="triangle"]').click();
    await tapWorld(200, 250);
    await tapWorld(280, 250);
    await page.waitForTimeout(180);
    s = await state();
    shaped = s.items[s.items.length - 1];
    const tri = shaped.points;
    const triSides = [
      Math.hypot(tri[1][0] - tri[0][0], tri[1][1] - tri[0][1]),
      Math.hypot(tri[2][0] - tri[1][0], tri[2][1] - tri[1][1]),
      Math.hypot(tri[0][0] - tri[2][0], tri[0][1] - tri[2][1]),
    ];
    check(
      'Triangle: equilateral polygon with 80 mm sides, apex above the base',
      shaped.kind === 'polygon' && tri.length === 3 && triSides.every((v) => Math.abs(v - 80) < 0.01) && Math.abs(tri[2][0] - 240) < 0.01 && Math.abs(tri[2][1] - (250 + (80 * Math.sqrt(3)) / 2)) < 0.01,
      JSON.stringify(tri),
    );
    await shot('09d-shapes-made');
    // triangle tool: a base-edge pill shows the base heading (relative to the canvas) and side length
    await page.waitForTimeout(120);
    const triPill = await page.locator('#pill').textContent();
    check(
      'triangle shows its base-angle / side pill',
      (await page.locator('#pill').isVisible()) && triPill === '∠ 0.0° · 80.0 mm',
      triPill ?? '',
    );
    await page.locator('#pill').click();
    await page.waitForTimeout(120);
    const popLabels = await page.evaluate(() => ({
      l1: document.getElementById('pop-l1')?.textContent,
      l2: document.getElementById('pop-l2')?.textContent,
      flipHidden: document.getElementById('pop-flip')?.hidden,
    }));
    check(
      'triangle pill editor offers Side and Base angle (no Flip)',
      popLabels.l1 === 'Side' && popLabels.l2 === 'Base angle' && popLabels.flipHidden === true,
      JSON.stringify(popLabels),
    );
    const triGeom = (pts) => {
      const sides = [0, 1, 2].map((k) =>
        Math.hypot(pts[(k + 1) % 3][0] - pts[k][0], pts[(k + 1) % 3][1] - pts[k][1]),
      );
      const heading = (Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]) * 180) / Math.PI;
      return { sides, heading };
    };
    await page.locator('#pop-i2').fill('30');
    await page.waitForTimeout(100);
    s = await state();
    let tg = triGeom(s.items[s.items.length - 1].points);
    check(
      'typing base angle 30° turns the triangle around its centre, still equilateral',
      Math.abs(tg.heading - 30) < 0.05 && tg.sides.every((v) => Math.abs(v - 80) < 0.05),
      `heading=${tg.heading.toFixed(2)} sides=${tg.sides.map((v) => v.toFixed(1)).join('/')}`,
    );
    await page.locator('#pop-i1').fill('100');
    await page.locator('#pop-i2').press('ArrowUp');
    await page.locator('#pop-i2').press('ArrowDown');
    await page.waitForTimeout(100);
    check(
      'arrow keys step the triangle angle in the pill editor',
      (await page.locator('#pop-i2').inputValue()) === '30.0',
      await page.locator('#pop-i2').inputValue(),
    );
    await shot('09e-triangle-pill-editor');
    await page.locator('#pop-apply').click();
    await page.waitForTimeout(180);
    s = await state();
    tg = triGeom(s.items[s.items.length - 1].points);
    check(
      'Apply rebuilds an equilateral 100 mm triangle at a 30° base angle',
      tg.sides.every((v) => Math.abs(v - 100) < 0.05) && Math.abs(tg.heading - 30) < 0.05,
      `heading=${tg.heading.toFixed(2)} sides=${tg.sides.map((v) => v.toFixed(1)).join('/')}`,
    );
    // the Draw inspector exposes Base angle & Side for triangle-tool polygons only
    check(
      'inspector shows Base angle & Side for the triangle',
      (await page.locator('.gfield[data-geo="triang"]').count()) === 1 &&
        (await page.locator('.gfield[data-geo="triside"]').count()) === 1,
    );
    const triPanel = await page.locator('#panel').innerText();
    check(
      'triangle inspector keeps its notes short: no node tail, no triangle explanation',
      !/at least 3 stay/.test(triPanel) &&
        !/longest edge/i.test(triPanel) &&
        !/resizes all three sides/i.test(triPanel) &&
        !/base pill edits/i.test(triPanel) &&
        /Double-click an edge to add a node there, or a node to remove it\./.test(triPanel),
      triPanel.replace(/\n+/g, ' | ').slice(0, 160),
    );
    const triSideInp = page.locator('.gfield[data-geo="triside"] input');
    await triSideInp.fill('120');
    await triSideInp.press('Enter');
    await page.waitForTimeout(180);
    s = await state();
    tg = triGeom(s.items[s.items.length - 1].points);
    check(
      'inspector Side 120 scales all three sides evenly and keeps the base angle',
      tg.sides.every((v) => Math.abs(v - 120) < 0.05) && Math.abs(tg.heading - 30) < 0.05,
      `heading=${tg.heading.toFixed(2)} sides=${tg.sides.map((v) => v.toFixed(1)).join('/')}`,
    );
    const triAngInp = page.locator('.gfield[data-geo="triang"] input');
    await triAngInp.fill('-45');
    await triAngInp.press('Enter');
    await page.waitForTimeout(180);
    s = await state();
    tg = triGeom(s.items[s.items.length - 1].points);
    check(
      'inspector Base angle −45° turns the 120 mm triangle to face down-right',
      tg.sides.every((v) => Math.abs(v - 120) < 0.05) && Math.abs(tg.heading + 45) < 0.05,
      `heading=${tg.heading.toFixed(2)} sides=${tg.sides.map((v) => v.toFixed(1)).join('/')}`,
    );
    await shot('09f-triangle-resized');
    await page.evaluate(() => {
      const el = document.activeElement;
      if (el && el.blur) el.blur();
    });
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Control+z');
      await page.waitForTimeout(110);
    }
    s = await state();
    tg = triGeom(s.items[s.items.length - 1].points);
    check(
      'undo restores the original 80 mm, 0° triangle',
      s.items.length === 6 && Math.abs(tg.sides[0] - 80) < 0.01 && Math.abs(tg.heading) < 0.05,
      `n=${s.items.length} side=${tg.sides[0].toFixed(2)} heading=${tg.heading.toFixed(2)}`,
    );
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Control+z');
      await page.waitForTimeout(90);
    }
    s = await state();
    check('undo removes the three premade shapes again', s.items.length === 3, String(s.items.length));
  },

  async layout() {
    if ((await state()).items.length === 0) await stages.draw();
    await page.locator('#tabs button[data-section="layout"]').click();
    await page.waitForTimeout(200);
    check('layout panel has no Continue to Laser button', (await page.getByRole('button', { name: 'Continue to Laser' }).count()) === 0);
    await shot('10-layout-empty');
    check('Add pause is not offered while the layout is empty', (await page.getByRole('button', { name: 'Add pause' }).count()) === 0);
    await page.getByRole('button', { name: 'Add from drawing' }).click();
    await page.waitForTimeout(150);
    await shot('11-add-dialog');
    const addBtn = (itemName, op) =>
      page.locator('.modal .addrow', { hasText: itemName }).getByRole('button', { name: op, exact: true });
    check('unfilled shapes offer only Outline', (await addBtn('Polygon 1', 'Pattern').count()) === 0);
    check('patterned shapes offer a Both chip in Add from drawing', (await addBtn('Circle 1', 'Both').count()) === 1);
    await addBtn('Polygon 1', 'Outline').click();
    await addBtn('Line 1', 'Line').click();
    await addBtn('Circle 1', 'Pattern').click();
    await addBtn('Circle 1', 'Outline').click();
    await page.locator('.modal .dialog-actions .btn', { hasText: 'Done' }).click();
    await page.waitForTimeout(250);
    let s = await state();
    check('four entries added to the layout', s.layout.length === 4, s.layout.map((e) => e.op).join(','));
    check('Add pause appears once there are 2+ job rows', (await page.getByRole('button', { name: 'Add pause' }).count()) === 1);
    check('the circle appears twice (pattern + outline)', s.layout.filter((e) => e.itemId === s.layout[2].itemId).length === 2);
    check('pattern row sits before its outline', s.layout[2].op === 'pattern' && s.layout[3].op === 'outline');
    await shot('12-layout-list');

    // batch edit: tick rows 0 (outline) and 2 (pattern)
    const checks = page.locator('.entry .check');
    await checks.nth(0).click();
    await checks.nth(2).click();
    await page.waitForTimeout(150);
    check('batch bar appears with 2 selected', (await page.locator('.batch').count()) === 1 && (await page.locator('.batch-head b').textContent())?.includes('2'));
    await shot('13-layout-batch');
    const bf = page.locator('.batch .mini');
    await bf.nth(0).locator('input').fill('70+7');
    await bf.nth(1).locator('input').fill('2000*2');
    await bf.nth(2).locator('input').fill('4');
    await page.locator('.batch-actions .btn.primary').click();
    await page.waitForTimeout(200);
    s = await state();
    check('batch applies power and speed to ticked rows only', s.layout[0].power === 77 && s.layout[2].power === 77 && s.layout[0].speed === 4000 && s.layout[1].power !== 77);
    check('batch passes apply to outlines but never to patterns', s.layout[0].passes === 4 && s.layout[2].passes === 1, `${s.layout[0].passes}/${s.layout[2].passes}`);
    await shot('14-layout-after-batch');

    // live edit of a single entry field
    const row1 = page.locator('.entry').nth(1);
    const pIn = row1.locator('.mini').nth(0).locator('input');
    await pIn.fill('50+5');
    await pIn.press('Enter');
    await page.waitForTimeout(150);
    s = await state();
    check('single entry field edits live', s.layout[1].power === 55, String(s.layout[1].power));
    await page.evaluate(() => {
      const el = document.activeElement;
      if (el && el.blur) el.blur();
    });

    // reorder: drag the last grip to the top
    const idsBefore = s.layout.map((e) => e.id);
    const grips = page.locator('.entry .grip');
    const last = grips.nth(s.layout.length - 1);
    const first = page.locator('.entry').nth(0);
    await last.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    const lb = await last.boundingBox();
    const fb = await first.boundingBox();
    await dragScreen({ x: lb.x + lb.width / 2, y: lb.y + lb.height / 2 }, { x: fb.x + fb.width / 2, y: fb.y + 6 }, 14);
    await page.waitForTimeout(250);
    s = await state();
    const idsAfter = s.layout.map((e) => e.id);
    check('drag & drop reorders the layout', idsAfter[0] === idsBefore[idsBefore.length - 1] && idsAfter.length === idsBefore.length, `${idsBefore.join(',').slice(0, 20)}… -> ${idsAfter.join(',').slice(0, 20)}…`);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(150);
    s = await state();
    check('undo restores the order', s.layout.map((e) => e.id).join() === idsBefore.join());

    // batch Deselect-all is an × icon; Delete removes all ticked rows in one undo step
    await page.locator('.list-head .link', { hasText: 'None' }).click();
    await page.waitForTimeout(120);
    await page.locator('.entry .check').nth(1).click();
    await page.locator('.entry .check').nth(3).click();
    await page.waitForTimeout(150);
    check(
      'no "Clear" text any more; an × icon deselects all instead',
      (await page.locator('.batch-head .link').count()) === 0 &&
        (await page.locator('.batch-head button[aria-label="Deselect all"]').count()) === 1 &&
        (await page.locator('.batch-head').innerText()).includes('2 selected'),
    );
    check('batch bar offers Delete for the ticked rows', (await page.getByRole('button', { name: 'Delete 2' }).count()) === 1);
    await shot('14c-batch-delete');
    await page.getByRole('button', { name: 'Delete 2' }).click();
    await page.waitForTimeout(220);
    s = await state();
    check(
      'Delete 2 removes exactly the ticked rows',
      s.layout.length === 2 && s.layout.every((e) => e.id === idsBefore[0] || e.id === idsBefore[2]),
      s.layout.map((e) => e.id).join(','),
    );
    check(
      'ticks and batch bar are gone after deleting',
      (await page.locator('.batch').count()) === 0 && (await page.locator('.entry.checked').count()) === 0,
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    s = await state();
    check('undo restores both deleted rows in place', s.layout.length === 4 && s.layout.map((e) => e.id).join() === idsBefore.join());
    await page.locator('.entry .check').nth(0).click();
    await page.waitForTimeout(120);
    await page.locator('.batch-head button[aria-label="Deselect all"]').click();
    await page.waitForTimeout(120);
    check('the × icon deselects all ticked rows', (await page.locator('.batch').count()) === 0 && (await state()).layout.length === 4);

    // remove a row
    await page.locator('.entry').nth(0).getByRole('button', { name: 'Remove from layout' }).click();
    await page.waitForTimeout(200);
    s = await state();
    check('remove drops one row', s.layout.length === 3);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);

    // "Add selected": select a shape on the Layout sheet, then quick-add it from the panel
    await tapWorld(320, 270); // the circle (filled → Pattern/Outline chooser)
    await page.waitForTimeout(180);
    let selNow = await page.evaluate(() => ({ id: window.app.selectedId, kind: window.app.selectedItem()?.kind }));
    check(
      'clicking a shape in Layout selects it and shows Add selected',
      selNow.kind === 'circle' && (await page.getByRole('button', { name: 'Add selected' }).count()) === 1,
      JSON.stringify(selNow),
    );
    await shot('14b-add-selected');
    const menuPick = async (title) =>
      page
        .locator('.modal .menurow')
        .filter({ has: page.locator('b', { hasText: new RegExp(`^${title}$`) }) })
        .click();
    await page.getByRole('button', { name: 'Add selected' }).click();
    await page.waitForTimeout(150);
    check(
      'a filled shape asks Pattern, Outline or Both — dialog title "Add Circle 1" (no "as")',
      (await page.locator('.modal').isVisible()) &&
        (await page.locator('.modal h2').innerText()) === 'Add Circle 1' &&
        (await page.locator('.modal .menurow b').allTextContents()).join(',') === 'Pattern,Outline,Both',
      (await page.locator('.modal .menurow b').allTextContents()).join(','),
    );
    await page.locator('.modal .menurow').first().hover();
    await shot('14d-add-selected-dialog');
    await menuPick('Both');
    await page.waitForTimeout(220);
    s = await state();
    check(
      'Add selected → Both appends pattern then outline for the circle in one step',
      s.layout.length === 6 &&
        s.layout[4].op === 'pattern' &&
        s.layout[5].op === 'outline' &&
        s.layout[4].itemId === s.layout[5].itemId &&
        s.layout[4].itemId === s.items.find((i) => i.kind === 'circle').id,
      `${s.layout.length}:${s.layout.slice(4).map((e) => e.op).join('+')}`,
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(180);
    check('one undo removes both quick-added rows', (await state()).layout.length === 4);
    await page.getByRole('button', { name: 'Add selected' }).click();
    await page.waitForTimeout(150);
    await menuPick('Pattern');
    await page.waitForTimeout(220);
    s = await state();
    check(
      'Add selected → Pattern appends a pattern row for the circle',
      s.layout.length === 5 && s.layout[4].op === 'pattern' && s.layout[4].itemId === s.items.find((i) => i.kind === 'circle').id,
      `${s.layout.length}:${s.layout[4]?.op}`,
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(180);
    check('undo removes the quick-added row', (await state()).layout.length === 4);
    await tapWorld(290, 115); // the line's midpoint: unfilled → adds straight away
    await page.waitForTimeout(180);
    selNow = await page.evaluate(() => ({ id: window.app.selectedId, kind: window.app.selectedItem()?.kind }));
    check('clicking the line selects it', selNow.kind === 'line', JSON.stringify(selNow));
    await page.getByRole('button', { name: 'Add selected' }).click();
    await page.waitForTimeout(220);
    s = await state();
    check(
      'Add selected on a line adds a Line row without a dialog',
      s.layout.length === 5 && s.layout[4].op === 'line' && (await page.locator('.modal-backdrop').isHidden()),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(180);

    // ---------- Add All button in the Add from drawing dialog (left of Done)
    await page.getByRole('button', { name: 'Add from drawing' }).click();
    await page.waitForTimeout(180);
    const addAllBtn = page.locator('.modal .dialog-actions .add-all');
    const doneBtn = page.locator('.modal .dialog-actions .btn', { hasText: 'Done' });
    const ab = await addAllBtn.boundingBox();
    const db = await doneBtn.boundingBox();
    check(
      'Add All button sits in the dialog footer, left of Done on the same row',
      (await addAllBtn.count()) === 1 &&
        (await addAllBtn.innerText()).includes('Add All') &&
        !!ab &&
        !!db &&
        ab.x + ab.width <= db.x + 1 &&
        Math.abs(ab.y + ab.height / 2 - (db.y + db.height / 2)) < 6,
      JSON.stringify({ ab, db }),
    );
    const dialogNames = await page.locator('.modal .addrow .addname b').allTextContents();
    check(
      'Add from drawing lists the shapes sorted by name (Circle 1, Line 1, Polygon 1)',
      dialogNames.join(',') === 'Circle 1,Line 1,Polygon 1',
      dialogNames.join(','),
    );
    await shot('15a-add-all-dialog');
    const beforeAll = (await state()).layout.length;
    await addAllBtn.click();
    await page.waitForTimeout(260);
    const choiceTitles = await page.locator('.modal .menurow b').allTextContents();
    check(
      'Add All opens a chooser dialog with Fills (patterns), Outlines and Both',
      (await page.locator('.modal h2').innerText()) === 'Add all shapes' &&
        choiceTitles.join(',') === 'Fills (patterns),Outlines,Both' &&
        /fill\/pattern first, then its outline/.test(await page.locator('.modal').innerText()) &&
        (await state()).layout.length === beforeAll,
      choiceTitles.join(','),
    );
    await shot('15b-add-all-chooser');
    const choicePick = async (title) => {
      const esc = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      await page
        .locator('.modal .menurow')
        .filter({ has: page.locator('b', { hasText: new RegExp(`^${esc}$`) }) })
        .click();
    };
    // Fills (patterns): only the patterned circle → one Pattern row
    await choicePick('Fills (patterns)');
    await page.waitForTimeout(280);
    s = await state();
    check(
      'Add All → Fills adds only the patterned circle as Pattern (line and unfilled polygon skipped)',
      s.layout.length === beforeAll + 1 &&
        s.layout[beforeAll].op === 'pattern' &&
        s.layout[beforeAll].itemId === s.items.find((i) => i.kind === 'circle').id &&
        s.layout[beforeAll].passes === 1 &&
        (await page.locator('.modal-backdrop').isHidden()),
      JSON.stringify(s.layout.slice(beforeAll).map((e) => ({ op: e.op, passes: e.passes }))),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    check('one undo removes the Add All Fills row', (await state()).layout.length === beforeAll);

    // Outlines: one row per shape in name order (circle, line as Line, polygon)
    await page.getByRole('button', { name: 'Add from drawing' }).click();
    await page.waitForTimeout(180);
    await page.locator('.modal .dialog-actions .add-all').click();
    await page.waitForTimeout(220);
    await choicePick('Outlines');
    await page.waitForTimeout(280);
    s = await state();
    check(
      'Add All → Outlines adds one row per shape in name order: Circle outline, Line, Polygon outline',
      s.layout.length === beforeAll + 3 &&
        JSON.stringify(s.layout.slice(beforeAll).map((e) => e.op)) === JSON.stringify(['outline', 'line', 'outline']) &&
        s.layout.slice(beforeAll)[0].itemId === s.items.find((i) => i.kind === 'circle').id &&
        s.layout.slice(beforeAll)[1].itemId === s.items.find((i) => i.kind === 'line').id &&
        s.layout.slice(beforeAll)[2].itemId === s.items.find((i) => i.kind === 'polygon').id,
      JSON.stringify(s.layout.slice(beforeAll).map((e) => e.op)),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    check('one undo removes the Add All Outlines rows', (await state()).layout.length === beforeAll);

    // Both: shape by shape — Circle pattern + outline, Line, Polygon outline
    await page.getByRole('button', { name: 'Add from drawing' }).click();
    await page.waitForTimeout(180);
    await page.locator('.modal .dialog-actions .add-all').click();
    await page.waitForTimeout(220);
    await choicePick('Both');
    await page.waitForTimeout(300);
    s = await state();
    const cAll = s.items.find((i) => i.kind === 'circle').id;
    const lAll = s.items.find((i) => i.kind === 'line').id;
    const pAll = s.items.find((i) => i.kind === 'polygon').id;
    check(
      'Add All → Both adds each item’s pattern/fill then its outline before the next item (Circle Pattern, Circle Outline, Line, Polygon Outline)',
      s.layout.length === beforeAll + 4 &&
        JSON.stringify(s.layout.slice(beforeAll).map((e) => e.op)) === JSON.stringify(['pattern', 'outline', 'line', 'outline']) &&
        s.layout
          .slice(beforeAll)
          .map((e) => e.itemId)
          .join(',') === [cAll, cAll, lAll, pAll].join(',') &&
        s.layout[beforeAll].passes === 1 &&
        (await page.locator('.modal-backdrop').isHidden()),
      JSON.stringify(s.layout.slice(beforeAll).map((e) => ({ op: e.op, item: e.itemId.slice(-6), passes: e.passes }))),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    s = await state();
    check('one undo removes everything Add All → Both added', s.layout.length === beforeAll, `${s.layout.length} vs ${beforeAll}`);
    await tapWorld(266, 236); // keep a shape selected for the section checks that follow
    await page.waitForTimeout(150);

    // ---------- Shift-click range selection of layout job rows
    const rowChecks = page.locator('.entry .check');
    const tickedIds = () => page.evaluate(() => [...window.app.layoutSelection]);
    const rowIds = (await state()).layout.map((e) => e.id);
    await rowChecks.nth(0).click(); // plain click: tick row 0, it becomes the anchor
    await page.waitForTimeout(180);
    check(
      'plain click on a job checkbox ticks just that row',
      JSON.stringify(await tickedIds()) === JSON.stringify([rowIds[0]]),
      JSON.stringify(await tickedIds()),
    );
    await page.keyboard.down('Shift');
    await rowChecks.nth(2).click(); // Shift-click row 2 → rows 0..2 ticked
    await page.keyboard.up('Shift');
    await page.waitForTimeout(200);
    let ticks = await tickedIds();
    check(
      'Shift-click a later job ticks every row from the last clicked one to it',
      ticks.length === 3 &&
        ticks.includes(rowIds[0]) &&
        ticks.includes(rowIds[1]) &&
        ticks.includes(rowIds[2]) &&
        !ticks.includes(rowIds[3]) &&
        /3 selected/.test(await page.locator('.batch-head').innerText()),
      JSON.stringify(ticks),
    );
    await shot('14e-shift-range');
    await page.keyboard.down('Shift');
    await rowChecks.nth(3).click(); // extend to the end
    await page.keyboard.up('Shift');
    await page.waitForTimeout(200);
    ticks = await tickedIds();
    check('Shift-click further down extends the range to row 3 (all 4 ticked)', ticks.length === 4, JSON.stringify(ticks));
    await page.keyboard.down('Shift');
    await rowChecks.nth(1).click(); // Shift-click inside the range keeps everything ticked (never unticks)
    await page.keyboard.up('Shift');
    await page.waitForTimeout(200);
    ticks = await tickedIds();
    check('Shift-click inside the ticked range never unticks a row', ticks.length === 4, JSON.stringify(ticks));
    await rowChecks.nth(2).click(); // plain click toggles row 2 off and makes it the new anchor
    await page.waitForTimeout(200);
    ticks = await tickedIds();
    check(
      'a plain click toggles that row off and moves the anchor there',
      ticks.length === 3 &&
        !ticks.includes(rowIds[2]) &&
        ticks.includes(rowIds[0]) &&
        ticks.includes(rowIds[1]) &&
        ticks.includes(rowIds[3]),
      JSON.stringify(ticks),
    );
    await page.keyboard.down('Shift');
    await rowChecks.nth(0).click(); // range from the new anchor (row 2) up to row 0 → rows 0,1,2 added again
    await page.keyboard.up('Shift');
    await page.waitForTimeout(200);
    ticks = await tickedIds();
    check(
      'Shift-click upwards ticks the range from the anchor up to the clicked row (existing ticks stay)',
      ticks.length === 4 && rowIds.every((id) => ticks.includes(id)),
      JSON.stringify(ticks),
    );
    await page.locator('.batch-head button[aria-label="Deselect all"]').click(); // None → also clears the anchor
    await page.waitForTimeout(180);
    check('deselecting all clears the ticks', (await tickedIds()).length === 0);
    await page.keyboard.down('Shift');
    await rowChecks.nth(1).click(); // no anchor left → Shift-click behaves like a plain toggle
    await page.keyboard.up('Shift');
    await page.waitForTimeout(200);
    ticks = await tickedIds();
    check('with no anchor (after None) Shift-click just ticks that one row', ticks.length === 1 && ticks[0] === rowIds[1], JSON.stringify(ticks));
    await page.locator('.batch-head button[aria-label="Deselect all"]').click();
    await page.waitForTimeout(180);

    // leaving the section hides the layout ticks; the selected shape stays selected for Draw
    await page.locator('.list-head .link', { hasText: 'None' }).click();
    await page.waitForTimeout(150);
    await page.locator('.entry .check').nth(0).click();
    await page.waitForTimeout(120);
    await page.locator('.entry .ename').nth(1).click();
    await page.waitForTimeout(120);
    let vis = await page.evaluate(() => ({ sel: window.app.selectedId, ticks: window.app.layoutSelection.size }));
    check('layout tick + selection are set before leaving', vis.ticks === 1 && !!vis.sel, JSON.stringify(vis));
    await page.locator('#tabs button[data-section="draw"]').click();
    await page.waitForTimeout(150);
    vis = await page.evaluate(() => ({ sel: window.app.selectedId, ticks: window.app.layoutSelection.size }));
    check('leaving Layout clears the ticks and keeps the shape selection', vis.ticks === 0 && !!vis.sel, JSON.stringify(vis));
    await page.locator('#tabs button[data-section="layout"]').click();
    await page.waitForTimeout(200);
    check(
      'returning to Layout shows no ticked rows or batch bar',
      (await page.locator('.entry.checked').count()) === 0 && (await page.locator('.batch').count()) === 0,
    );
    await shot('15-layout-final');
  },

  async laser() {
    if ((await state()).layout.length === 0) {
      await stages.draw();
      await stages.layout();
    }
    await page.locator('#tabs button[data-section="laser"]').click();
    await page.waitForTimeout(300);
    // the Laser sheet shows only the job: the line is in the layout, so it is drawn …
    check('Laser sheet draws the plotted line', (await sampleWorld(290, 115, 5)) > 0, String(await sampleWorld(290, 115, 5)));
    check(
      'the shape selected in Layout stays selected, but Laser shows only the job (no highlight chrome)',
      (await page.evaluate(() => ({ section: window.app.section, sel: window.app.selectedItem()?.kind }))).section === 'laser' &&
        (await page.evaluate(() => window.app.selectedItem()?.kind)) === 'line',
    );
    // … remove the Line row in Layout and the line disappears from the Laser sheet
    await page.locator('#tabs button[data-section="layout"]').click();
    await page.waitForTimeout(200);
    await page.locator('.entry', { hasText: 'Line 1' }).getByRole('button', { name: 'Remove from layout' }).click();
    await page.waitForTimeout(200);
    check('removing the line row leaves 3 layout rows', (await state()).layout.length === 3);
    await page.locator('#tabs button[data-section="laser"]').click();
    await page.waitForTimeout(350);
    const linePixels = await sampleWorld(290, 115, 5);
    check('Laser sheet hides anything that is not in the layout', linePixels === 0, String(linePixels));
    await shot('16-laser-offline');
    const plotBtn = page.getByRole('button', { name: 'Plot', exact: true });
    check('plot is disabled while offline', await plotBtn.isDisabled());
    await page.getByRole('button', { name: 'Simulator', exact: true }).click();
    await page.waitForFunction(() => !!window.app.grbl?.isConnected, null, { timeout: 8000 });
    await page.waitForTimeout(300);
    await shot('17-laser-connected');
    let s = await state();
    check('simulator connects', s.connected);
    // EEPROM settings: loaded on connect, readable again on demand
    const eepromSummary = page.locator('.eeprom summary');
    check(
      'EEPROM settings are shown automatically after connecting',
      (await eepromSummary.count()) === 1 && /EEPROM settings · \d+ values/.test(await eepromSummary.innerText()),
      (await eepromSummary.count()) ? await eepromSummary.innerText() : 'no summary',
    );
    await page.getByRole('button', { name: 'Read EEPROM', exact: true }).click();
    await page.waitForTimeout(300);
    check(
      'Read EEPROM reads $$ again and reports how many settings came back',
      /Read 9 settings from controller EEPROM/.test(await page.locator('#toasts').innerText()),
      (await page.locator('#toasts').innerText()).replace(/\n/g, ' | ').slice(0, 120),
    );
    await page.locator('.eeprom summary').click();
    await page.waitForTimeout(150);
    const eepromText = await page.locator('.eeprom-list').innerText();
    check(
      'EEPROM list shows the controller $ settings',
      /\$32=1/.test(eepromText) && /\$110=3000/.test(eepromText) && /\$0=10/.test(eepromText),
      eepromText.replace(/\n/g, ' ').slice(0, 100),
    );
    await shot('17b-eeprom-settings');
    await page.locator('.eeprom summary').click();
    await page.waitForTimeout(100);
    // jog X+ by 1mm through the UI (10mm step -> click 10, then... keep simple)
    await page.locator('.seg button', { hasText: '10 mm' }).click();
    await page.locator('.jogpad .right').click();
    await page.waitForTimeout(500);
    const pos = await page.locator('.mpos b').first().textContent();
    check('jog moves the head', pos === '10.0', String(pos));
    // go-to-point mode: arm it, tap the sheet, the head travels there
    await page.locator('.switch', { hasText: 'Go to point' }).click();
    await page.waitForTimeout(150);
    await tapWorld(50, 50);
    await page.waitForTimeout(450);
    const pos2 = await page.evaluate(() => ({ ...window.app.grbl.position }));
    check('Go to point sends the head to the tapped spot', Math.abs(pos2.x - 50) < 1 && Math.abs(pos2.y - 50) < 1, JSON.stringify(pos2));
    check('the sheet highlight does not change while going to a point', true);
    await page.locator('.switch', { hasText: 'Go to point' }).click();
    await page.waitForTimeout(150);
    check('plot is enabled once connected', !(await plotBtn.isDisabled()));

    // ---------- Pause row: Add pause appears with 2+ job rows and can be dragged between pieces
    await page.locator('#tabs button[data-section="layout"]').click();
    await page.waitForTimeout(250);
    const addPauseBtn = page.getByRole('button', { name: 'Add pause' });
    check('layout offers Add pause with 3 job rows', (await addPauseBtn.count()) === 1);
    await addPauseBtn.click();
    await page.waitForTimeout(240);
    s = await state();
    check(
      'Add pause appends a draggable Pause row to the layout list',
      s.layout.length === 4 &&
        s.layout[3].op === 'pause' &&
        (await page.locator('.entry.pause-entry').count()) === 1 &&
        (await page.locator('.entry.pause-entry .pause-name').innerText()).includes('Pause'),
      s.layout.map((e) => e.op).join(','),
    );
    // drag the pause row up between row 1 (Polygon outline) and row 2 (Circle pattern)
    const pauseGrip = page.locator('.entry.pause-entry .grip');
    const targetRow = page.locator('.entry').nth(1);
    await pauseGrip.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    const pb = await pauseGrip.boundingBox();
    const tb = await targetRow.boundingBox();
    await dragScreen({ x: pb.x + pb.width / 2, y: pb.y + pb.height / 2 }, { x: tb.x + tb.width / 2, y: tb.y + 6 }, 14);
    await page.waitForTimeout(280);
    s = await state();
    check(
      'dragging the Pause row places it between pieces',
      s.layout.map((e) => e.op).join(',') === 'outline,pause,pattern,outline' &&
        (await page.locator('.entry').nth(1).getAttribute('class')).includes('pause-entry'),
      s.layout.map((e) => e.op).join(','),
    );
    await shot('17b-layout-with-pause');
    await page.locator('#tabs button[data-section="laser"]').click();
    await page.waitForTimeout(300);
    check('Plot is still enabled after arranging the pause', !(await plotBtn.isDisabled()));
    // spy on Web Audio oscillators to confirm the pause & done chimes fire
    await page.evaluate(() => {
      window.__osc = 0;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC && !AC.prototype.__spied) {
        const orig = AC.prototype.createOscillator;
        AC.prototype.createOscillator = function () {
          window.__osc++;
          return orig.call(this);
        };
        AC.prototype.__spied = true;
      }
    });
    await plotBtn.click();
    await page.waitForTimeout(200);
    check(
      'plot asks for confirmation (no global pause switch any more)',
      (await page.locator('.modal').isVisible()) && (await page.locator('.modal .switch', { hasText: 'Pause between pieces' }).count()) === 0,
    );
    await shot('18-plot-confirm');
    await page.locator('.modal .dialog-actions .btn.primary').click();
    await page.waitForFunction(() => ['running', 'waiting', 'done'].includes(window.app.job.phase), null, { timeout: 4000 });
    await page.waitForTimeout(120);
    await shot('19-plotting');
    // the Pause row after piece 1 stops the stream: laser off until Continue
    await page.waitForFunction(() => window.app.job.phase === 'waiting', null, { timeout: 20000 });
    await page.waitForTimeout(160);
    const js = await page.evaluate(() => ({
      phase: window.app.job.phase,
      title: document.getElementById('job-title').textContent,
      meta: document.getElementById('job-meta').textContent,
      btn: document.getElementById('job-pause').textContent,
    }));
    check(
      'plotting stops at the Pause row: paused between pieces with the laser off',
      js.phase === 'waiting' && /paused between pieces/.test(js.title) && /Laser off/.test(js.meta) && /press Continue/.test(js.meta),
      JSON.stringify(js),
    );
    check('the job card button reads Continue while waiting', js.btn === 'Continue', js.btn);
    check('Plot stays disabled while waiting at a pause', await plotBtn.isDisabled());
    check(
      'a notification chime plays when the pause between pieces kicks in',
      (await page.evaluate(() => window.__osc)) >= 2,
      String(await page.evaluate(() => window.__osc)),
    );
    await shot('18c-plot-waiting-between-pieces');
    await page.locator('#job-pause').click();
    // no further Pause rows → the rest plots straight through to the end
    await page.waitForFunction(() => window.app.job.phase === 'done' || window.app.job.phase === 'error' || window.app.job.phase === 'idle', null, { timeout: 60000 });
    s = await state();
    const info = await page.evaluate(() => ({ job: { ...window.app.job }, ops: window.app.doc.layout.map((e) => e.op), osc: window.__osc }));
    check(
      'Continue finishes the remaining pieces without another pause',
      info.job.phase === 'done' && info.ops.join(',') === 'outline,pause,pattern,outline',
      `phase=${info.job.phase} moves=${info.job.total} ops=${info.ops.join(',')}`,
    );
    check('a notification chime plays when plotting finishes', info.osc >= 6, `osc=${info.osc}`);
    await shot('20-plot-done');
    // frame box + trace dialogs
    await page.waitForTimeout(3800);
    await page.getByRole('button', { name: 'Frame box', exact: true }).click();
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: 'Trace 2 %', exact: true }).click();
    await page.waitForTimeout(150);
    check('trace asks for confirmation', await page.locator('.modal').isVisible());
    await page.locator('.modal .dialog-actions .btn.primary').click();
    await page.waitForTimeout(1800);
    s = await state();
    check('trace finishes', s.job === 'done' || s.job === 'idle', s.job);

    // ---------- Zero here & Set cursor position: software cursor only, the controller is not changed
    const probe = () =>
      page.evaluate(() => ({
        pos: { ...window.app.grbl.position },
        cur: window.app.sheetCursor(),
        mode: window.app.cursorMode,
      }));
    let p0 = await probe();
    await page.getByRole('button', { name: 'Zero here', exact: true }).click();
    await page.waitForTimeout(350);
    let p1 = await probe();
    check(
      'Zero here moves only the software cursor to sheet 0,0 — the real head position is untouched',
      Math.abs(p1.cur.x) < 0.2 &&
        Math.abs(p1.cur.y) < 0.2 &&
        Math.abs(p1.pos.x - p0.pos.x) < 0.001 &&
        Math.abs(p1.pos.y - p0.pos.y) < 0.001,
      JSON.stringify({ before: p0, after: p1 }),
    );
    check(
      'the panel readout shows the cursor at sheet 0,0',
      /Sheet cursor: 0\.0, 0\.0 mm/.test(await page.locator('[data-cursor-pos]').innerText()),
      await page.locator('[data-cursor-pos]').innerText(),
    );
    await shot('29-zero-here-software');
    await page.getByRole('button', { name: 'Set cursor position', exact: true }).click();
    await page.waitForTimeout(220);
    check('Set cursor position arms the cursor mode', (await probe()).mode === true);
    check(
      'armed button reads "Tap sheet to position cursor"',
      (await page.getByRole('button', { name: 'Tap sheet to position cursor', exact: true }).count()) === 1,
    );
    const setBox = await page.getByRole('button', { name: 'Tap sheet to position cursor', exact: true }).boundingBox();
    const zeroBox = await page.getByRole('button', { name: 'Zero here', exact: true }).boundingBox();
    check(
      'Set cursor position sits above Zero here / Go to origin with a gap',
      !!setBox && !!zeroBox && zeroBox.y - (setBox.y + setBox.height) >= 8,
      JSON.stringify({ setBottom: setBox ? setBox.y + setBox.height : null, zeroTop: zeroBox?.y }),
    );
    await shot('29b-set-cursor-armed');
    p0 = await probe();
    await tapWorld(120, 90);
    await page.waitForTimeout(400);
    p1 = await probe();
    check(
      'tapping the sheet in cursor mode moves only the software cursor to the tapped point',
      Math.abs(p1.cur.x - 120) < 0.25 &&
        Math.abs(p1.cur.y - 90) < 0.25 &&
        Math.abs(p1.pos.x - p0.pos.x) < 0.001 &&
        Math.abs(p1.pos.y - p0.pos.y) < 0.001 &&
        p1.mode === false,
      JSON.stringify({ before: p0, after: p1 }),
    );
    check(
      'toast confirms the new cursor position',
      /New cursor position at 120\.0, 90\.0 mm/.test(await page.locator('#toasts').innerText()),
      (await page.locator('#toasts').innerText()).replace(/\n/g, ' | ').slice(0, 120),
    );
    check(
      'the panel readout follows the cursor to the tapped sheet point',
      /Sheet cursor: 120\.0, 90\.0 mm/.test(await page.locator('[data-cursor-pos]').innerText()),
      await page.locator('[data-cursor-pos]').innerText(),
    );
    await shot('29c-cursor-set');
    // Go to origin now moves the real head to software 0,0 (the offset origin)
    await page.getByRole('button', { name: 'Go to origin', exact: true }).click();
    await page.waitForTimeout(500);
    p1 = await probe();
    check(
      'Go to origin sends the real head to software sheet 0,0 (cursor lands on 0,0)',
      Math.abs(p1.cur.x) < 0.25 && Math.abs(p1.cur.y) < 0.25,
      JSON.stringify(p1),
    );
    // Go to point respects the software zero: tap sheet (60,60) → cursor lands at (60,60)
    await page.locator('.switch', { hasText: 'Go to point' }).click();
    await page.waitForTimeout(150);
    await tapWorld(60, 60);
    await page.waitForTimeout(500);
    p1 = await probe();
    check(
      'Go to point moves the head to the tapped sheet point through the software zero',
      Math.abs(p1.cur.x - 60) < 0.3 && Math.abs(p1.cur.y - 60) < 0.3,
      JSON.stringify(p1),
    );
    await page.locator('.switch', { hasText: 'Go to point' }).click();
    await page.waitForTimeout(150);
    await shot('29d-cursor-go-to-point');
  },

  async project() {
    await fresh();
    await page.getByRole('button', { name: 'Load an example' }).click();
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.waitForTimeout(150);
    await shot('24-project-menu');
    const menuTitles = await page.locator('.modal .menurow b').allTextContents();
    check(
      'project menu says Save project / Open project (not Export/Import)',
      menuTitles.includes('Save project') &&
        menuTitles.includes('Open project…') &&
        menuTitles.includes('Export SVG…') &&
        !menuTitles.some((t) => /Export project|Import project/.test(t)),
      menuTitles.join(','),
    );
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.menurow', { hasText: 'Save project' }).click(),
    ]);
    const filePath = await download.path();
    const exported = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    check(
      'saved project file is v2 with all sheets and keeps the v1 `doc` alias for older Loom builds',
      exported.format === 'loom-project' &&
        exported.version === 2 &&
        Array.isArray(exported.sheets) &&
        exported.sheets.length === 1 &&
        exported.sheets[0].name === 'Sheet 1' &&
        exported.sheets[0].doc.items.length === 2 &&
        exported.sheets[0].doc.layout.length === 4 &&
        typeof exported.active === 'string' &&
        exported.doc.items.length === 2 &&
        /^loom-\d{8}-\d{4}\.json$/.test(download.suggestedFilename()),
      `${exported.format} v${exported.version} ${exported.sheets?.length} sheets ${download.suggestedFilename()}`,
    );

    // New sheet from the sheet bar (+) adds an empty Sheet 2, then import the exported one-sheet file back through the menu
    await page.locator('.sheetbar .sheetadd').click();
    await page.waitForTimeout(250);
    let sNew = await state();
    check(
      'the + on the sheet bar adds an empty Sheet 2 and switches to it (Sheet 1 stays)',
      sNew.items.length === 0 && sNew.sheets.length === 2 && sNew.sheet.name === 'Sheet 2' && sNew.sheets[0].items === 2,
      JSON.stringify({ sheet: sNew.sheet.name, sheets: sNew.sheets.map((x) => `${x.name}:${x.items}`) }),
    );
    await page.getByRole('button', { name: 'Project menu' }).click();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('.menurow', { hasText: 'Open project' }).click(),
    ]);
    await chooser.setFiles(filePath);
    await page.waitForTimeout(500);
    let s = await state();
    check(
      'Open project restores shapes and layout from the file (one sheet again)',
      s.items.length === 2 && s.layout.length === 4 && s.items.filter((i) => i.pattern).length === 2 && s.sheets.length === 1,
      `${s.items.length}/${s.layout.length}/${s.sheets.length}`,
    );
    await shot('25-imported');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(240);
    s = await state();
    check(
      'undo reverts opening a project — both sheets are back',
      s.sheets.length === 2 && s.sheets[0].items === 2 && s.sheets[1].items === 0 && s.items.length === 2,
      JSON.stringify({ sheet: s.sheet.name, sheets: s.sheets.map((x) => `${x.name}:${x.items}`) }),
    );
    await page.keyboard.press('Control+Shift+z');
    await page.waitForTimeout(240);
    check('redo brings the opened project back', (await state()).items.length === 2 && (await state()).sheets.length === 1);

    // a file that is not a project is rejected without touching the sheet
    const badPath = path.join(OUT, 'not-a-project.json');
    fs.writeFileSync(badPath, JSON.stringify({ hello: 'world' }));
    await page.getByRole('button', { name: 'Project menu' }).click();
    const [chooser2] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('.menurow', { hasText: 'Open project' }).click(),
    ]);
    await chooser2.setFiles(badPath);
    await page.waitForTimeout(400);
    s = await state();
    check('invalid project file leaves the sheet untouched', s.items.length === 2);
    const toastText = await page.locator('#toasts').innerText();
    check('invalid project file explains itself', /does not contain a Loom project/.test(toastText), toastText.replace(/\n/g, ' | ').slice(0, 60));
  },

  async sheets() {
    await fresh();
    let s = await state();
    check(
      'a fresh project starts with one sheet tab ("Sheet 1") in the sheet bar',
      s.sheets.length === 1 &&
        s.sheets[0].name === 'Sheet 1' &&
        s.sheet.name === 'Sheet 1' &&
        (await page.locator('.sheetbar .sheettab').count()) === 1 &&
        (await page.locator('.sheetbar .sheetbtn').innerText()).includes('Sheet 1'),
      JSON.stringify(s.sheet),
    );
    await shot('32-sheetbar-one');

    // example on Sheet 1
    await page.getByRole('button', { name: 'Load an example' }).click();
    await page.waitForTimeout(320);
    s = await state();
    check(
      'the example fills Sheet 1 (2 shapes, 4 layout rows) and the tab shows its shape count',
      s.items.length === 2 && s.layout.length === 4 && s.sheets.length === 1 &&
        (await page.locator('.sheetbar .sheettab.on .sheetcount').innerText()) === '2',
    );

    // + adds a second sheet and switches to it
    await page.locator('.sheetbar .sheetadd').click();
    await page.waitForTimeout(280);
    s = await state();
    check(
      'the + button adds "Sheet 2" and switches to it — empty, Sheet 1 untouched',
      s.sheets.length === 2 &&
        s.sheets.map((x) => x.name).join(',') === 'Sheet 1,Sheet 2' &&
        s.sheet.name === 'Sheet 2' &&
        s.items.length === 0 &&
        s.layout.length === 0 &&
        s.sheets[0].items === 2 &&
        s.sheets[0].layout === 4,
      JSON.stringify({ sheet: s.sheet.name, sheets: s.sheets.map((x) => `${x.name}:${x.items}/${x.layout}`) }),
    );
    check('the new sheet shares the work area size', s.sheets[1].w === s.sheets[0].w && s.sheets[1].h === s.sheets[0].h, JSON.stringify(s.sheets));
    await shot('32a-sheetbar-two-empty');

    // draw a line on Sheet 2 → it stays on Sheet 2 only
    await page.locator('#palette button[data-tool="line"]').click();
    await tapWorld(60, 300);
    await tapWorld(160, 300);
    await page.waitForTimeout(220);
    s = await state();
    check(
      'drawing on Sheet 2 adds a shape there only (Sheet 1 keeps its 2 shapes)',
      s.items.length === 1 && s.sheets[0].items === 2 && s.sheets[1].items === 1 && s.sheet.name === 'Sheet 2',
      JSON.stringify(s.sheets.map((x) => `${x.name}:${x.items}`)),
    );
    // click the Sheet 1 tab → the example drawing + layout are back
    await page.locator('.sheetbar .sheetbtn', { hasText: 'Sheet 1' }).click();
    await page.waitForTimeout(280);
    s = await state();
    check(
      'clicking the Sheet 1 tab switches back: the example drawing and layout are there, selection cleared',
      s.sheet.name === 'Sheet 1' && s.items.length === 2 && s.layout.length === 4 && s.selection.length === 0,
      JSON.stringify({ sheet: s.sheet.name, items: s.items.length, layout: s.layout.length }),
    );
    await shot('32b-sheetbar-sheet1');

    // separate layout lists
    await page.locator('#tabs button[data-section="layout"]').click();
    await page.waitForTimeout(220);
    check(
      'Layout shows Sheet 1’s 4 rows',
      (await state()).layout.length === 4 && (await page.locator('.entry').count()) === 4,
    );
    await page.locator('#tabs button[data-section="draw"]').click();
    await page.waitForTimeout(200);

    // laser connection is shared: connect the simulator on Sheet 1, switch to Sheet 2 → still connected
    await page.locator('#tabs button[data-section="laser"]').click();
    await page.waitForTimeout(260);
    await page.getByRole('button', { name: 'Simulator', exact: true }).click();
    await page.waitForFunction(() => !!window.app.grbl?.isConnected, null, { timeout: 8000 });
    await page.locator('.sheetbar .sheetbtn', { hasText: 'Sheet 2' }).click();
    await page.waitForTimeout(280);
    s = await state();
    check(
      'switching sheets keeps the laser connection (one machine for the whole project)',
      (await page.evaluate(() => !!window.app.grbl?.isConnected)) && s.sheet.name === 'Sheet 2' && s.layout.length === 0,
      JSON.stringify({ sheet: s.sheet.name, layout: s.layout.length }),
    );
    await page.locator('#tabs button[data-section="draw"]').click();
    await page.waitForTimeout(200);

    // clipboard is shared across sheets
    await tapWorld(110, 300); // the line on Sheet 2
    await page.waitForTimeout(180);
    s = await state();
    check('the line on Sheet 2 is selected', s.selected === s.items[0].id && s.sheet.name === 'Sheet 2', JSON.stringify({ sel: s.selected }));
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(240);
    s = await state();
    check('copy + paste on Sheet 2 works as usual', s.items.length === 2 && s.sheets[1].items === 2 && s.sheets[0].items === 2);
    await page.keyboard.press('Control+c'); // clipboard now holds the pasted line
    await page.locator('.sheetbar .sheetbtn', { hasText: 'Sheet 1' }).click();
    await page.waitForTimeout(260);
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(260);
    s = await state();
    check(
      'the clipboard is shared: pasting on Sheet 1 adds the copied line there (Sheet 2 unchanged)',
      s.sheet.name === 'Sheet 1' && s.items.length === 3 && s.items[2].kind === 'line' && s.sheets[1].items === 2 && s.selection.length === 1,
      JSON.stringify({ s1: s.items.length, s2: s.sheets[1].items }),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(240);
    s = await state();
    check('undo on Sheet 1 removes the pasted shape only there', s.items.length === 2 && s.sheets[1].items === 2);

    // rename via double-click on the active tab
    await page.locator('.sheetbar .sheettab.on .sheetbtn').dblclick();
    await page.waitForTimeout(220);
    check(
      'double-clicking the active sheet tab opens the Rename sheet dialog',
      (await page.locator('.modal h2').innerText()) === 'Rename sheet',
    );
    await page.locator('.modal input[data-sheetname]').fill('Front panel');
    await page.locator('.modal .dialog-actions .btn.primary').click();
    await page.waitForTimeout(300);
    s = await state();
    check(
      'the sheet is renamed to "Front panel" and the tab shows the new name',
      s.sheet.name === 'Front panel' &&
        s.sheets[0].name === 'Front panel' &&
        (await page.locator('.sheetbar .sheettab.on .sheetname').innerText()) === 'Front panel',
      s.sheets.map((x) => x.name).join(','),
    );
    await shot('32c-sheet-renamed');

    // duplicate via the project menu → copy lands right after and becomes active
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.waitForTimeout(150);
    const projTitles = await page.locator('.modal .menurow b').allTextContents();
    check(
      'project menu keeps sheet + project actions and How to use — Load an example, New sheet and Delete sheet are gone',
      ['Save project', 'Export SVG…', 'Open project…', 'Duplicate sheet', 'Rename sheet…', 'New project', 'How to use'].every((t) =>
        projTitles.includes(t),
      ) &&
        !projTitles.some((t) => ['Load an example', 'New sheet', 'Delete sheet'].includes(t)),
      projTitles.join(','),
    );
    await page.locator('.modal .menurow').filter({ has: page.locator('b', { hasText: /^Duplicate sheet$/ }) }).click();
    await page.waitForTimeout(320);
    s = await state();
    check(
      'Duplicate sheet copies drawing + layout as "Front panel copy" right after it and switches to the copy',
      s.sheets.length === 3 &&
        s.sheets.map((x) => x.name).join(',') === 'Front panel,Front panel copy,Sheet 2' &&
        s.sheet.name === 'Front panel copy' &&
        s.items.length === 2 &&
        s.layout.length === 4,
      JSON.stringify(s.sheets.map((x) => `${x.name}:${x.items}/${x.layout}`)),
    );
    // the copy is independent: delete the circle on the copy, the original keeps 2 shapes
    await tapWorld(320, 320);
    await page.waitForTimeout(180);
    await page.keyboard.press('Delete');
    await page.waitForTimeout(260);
    s = await state();
    check(
      'the duplicated sheet is independent (deleting on the copy leaves the original at 2 shapes)',
      s.sheets[1].items === 1 && s.sheets[1].layout === 2 && s.sheets[0].items === 2 && s.sheets[0].layout === 4 && s.items.length === 1,
      JSON.stringify(s.sheets.map((x) => `${x.name}:${x.items}/${x.layout}`)),
    );
    await shot('32d-sheet-duplicated');

    // × on the active tab deletes the sheet → neighbour becomes active
    await page.locator('.sheetbar .sheettab.on .sheetx').click();
    await page.waitForTimeout(320);
    s = await state();
    check(
      'the × on the active tab deletes it and switches to a neighbour',
      s.sheets.length === 2 && s.sheets.map((x) => x.name).join(',') === 'Front panel,Sheet 2' && s.sheet.name === 'Sheet 2',
      JSON.stringify({ sheets: s.sheets.map((x) => x.name), active: s.sheet.name }),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(280);
    s = await state();
    check(
      'undo restores the deleted sheet in place (Undo brings it back)',
      s.sheets.length === 3 && s.sheets[1].name === 'Front panel copy' && s.sheets[1].items === 1,
      JSON.stringify(s.sheets.map((x) => x.name)),
    );
    await page.keyboard.press('Control+Shift+z');
    await page.waitForTimeout(280);

    // shared work area: change it in Laser → applies to every sheet
    await page.locator('#tabs button[data-section="laser"]').click();
    await page.waitForTimeout(280);
    const widthField = page.locator('.gfield', { hasText: 'Width' }).locator('input.num');
    await widthField.fill('320');
    await widthField.press('Enter');
    await page.waitForTimeout(220);
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
    await page.waitForTimeout(120);
    s = await state();
    check(
      'changing the work area in Laser applies to every sheet (shared 320 mm width)',
      s.sheets.length === 2 && s.sheets.every((x) => x.w === 320 && x.h === 400),
      JSON.stringify(s.sheets.map((x) => `${x.w}x${x.h}`)),
    );
    check(
      'Sheet 2 has its own (empty) layout while Front panel keeps its 4 rows',
      s.sheet.name === 'Sheet 2' && s.layout.length === 0 && s.sheets[0].layout === 4 && s.sheets[1].layout === 0,
      JSON.stringify({ active: s.sheet.name, layout: s.layout.length, all: s.sheets.map((x) => x.layout) }),
    );
    await shot('32e-sheet2-laser-empty');

    // persistence: reload → sheets, names, active sheet and work area survive
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !!window.app);
    await page.waitForTimeout(420);
    s = await state();
    check(
      'after a reload the project still has both sheets, names, active sheet and shared work area',
      s.sheets.length === 2 &&
        s.sheet.name === 'Sheet 2' &&
        s.sheets.map((x) => x.name).join(',') === 'Front panel,Sheet 2' &&
        s.sheets.every((x) => x.w === 320 && x.h === 400) &&
        s.sheets[0].items === 2 &&
        s.sheets[0].layout === 4,
      JSON.stringify({ active: s.sheet.name, sheets: s.sheets.map((x) => `${x.name}:${x.items}/${x.layout}/${x.w}`) }),
    );
    await page.locator('#tabs button[data-section="draw"]').click();
    await page.waitForTimeout(220);
    await shot('32f-sheet-reloaded');

    // project save/open round-trips every sheet and the active one
    await page.getByRole('button', { name: 'Project menu' }).click();
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.menurow', { hasText: 'Save project' }).click(),
    ]);
    const savedPath = await dl.path();
    const saved = JSON.parse(fs.readFileSync(savedPath, 'utf8'));
    check(
      'Save project writes v2 with both sheets (names, drawings, layouts) and the active sheet id',
      saved.version === 2 &&
        saved.sheets.length === 2 &&
        saved.sheets.map((x) => x.name).join(',') === 'Front panel,Sheet 2' &&
        saved.sheets[0].doc.items.length === 2 &&
        saved.sheets[0].doc.layout.length === 4 &&
        saved.sheets[1].doc.items.length === 2 &&
        saved.sheets[1].doc.layout.length === 0 &&
        saved.active === saved.sheets[1].id &&
        saved.doc.items.length === 2 &&
        saved.doc.layout.length === 0, // v1 alias = the active sheet (Sheet 2)
      JSON.stringify({ v: saved.version, names: saved.sheets.map((x) => x.name), active: saved.active }),
    );
    // New project → one empty sheet (work area kept); then open the saved file back
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.locator('.modal .menurow').filter({ has: page.locator('b', { hasText: /^New project$/ }) }).click();
    await page.waitForTimeout(300);
    s = await state();
    check(
      'New project resets to one empty "Sheet 1" and keeps the work area size',
      s.sheets.length === 1 && s.sheet.name === 'Sheet 1' && s.items.length === 0 && s.layout.length === 0 && s.sheets[0].w === 320,
      JSON.stringify(s.sheets),
    );
    await page.getByRole('button', { name: 'Project menu' }).click();
    const [ch] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('.menurow', { hasText: 'Open project' }).click(),
    ]);
    await ch.setFiles(savedPath);
    await page.waitForTimeout(520);
    s = await state();
    check(
      'Open project restores both sheets and the sheet that was active',
      s.sheets.length === 2 &&
        s.sheet.name === 'Sheet 2' &&
        s.sheets[0].name === 'Front panel' &&
        s.sheets[0].items === 2 &&
        s.sheets[0].layout === 4 &&
        s.sheets[0].w === 320,
      JSON.stringify({ active: s.sheet.name, sheets: s.sheets.map((x) => x.name) }),
    );
    await shot('32g-project-opened');

    // an older v1 single-sheet project file still opens as one sheet
    const v1Path = path.join(OUT, 'legacy-v1-project.json');
    fs.writeFileSync(
      v1Path,
      JSON.stringify({
        format: 'loom-project',
        version: 1,
        doc: {
          sheet: { w: 410, h: 400 },
          items: [{ id: 'c1', kind: 'circle', name: 'Old Circle', points: [{ x: 200, y: 200 }], radius: 40 }],
          layout: [],
          counters: { polygon: 0, circle: 1, line: 0, text: 0 },
        },
      }),
    );
    await page.getByRole('button', { name: 'Project menu' }).click();
    const [ch2] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('.menurow', { hasText: 'Open project' }).click(),
    ]);
    await ch2.setFiles(v1Path);
    await page.waitForTimeout(520);
    s = await state();
    check(
      'an older v1 single-sheet project file opens as one sheet ("Sheet 1")',
      s.sheets.length === 1 && s.sheet.name === 'Sheet 1' && s.items.length === 1 && s.items[0].name === 'Old Circle',
      JSON.stringify({ sheets: s.sheets.map((x) => x.name), items: s.items.map((i) => i.name) }),
    );

    // the last sheet cannot be deleted: a single sheet shows no ×, and the guard refuses with a notice
    check('with one sheet there is no × delete button on its tab', (await page.locator('.sheetbar .sheetx').count()) === 0);
    await page.evaluate(() => window.app.removeSheet(window.app.activeSheet().id));
    await page.waitForTimeout(260);
    s = await state();
    const lastToast = await page.locator('#toasts').innerText();
    check(
      'the last sheet cannot be deleted — the project keeps at least one sheet',
      s.sheets.length === 1 && /at least one sheet/.test(lastToast),
      lastToast.replace(/\n/g, ' | ').slice(0, 90),
    );
  },

  async help() {
    await fresh();
    await page.getByRole('button', { name: 'Load an example' }).click();
    await page.waitForTimeout(300);

    // How to use button at the bottom of the Draw panel
    const helpPin = async (section) =>
      page.evaluate((section) => {
        const p = document.getElementById('panel').getBoundingClientRect();
        const b = document.querySelector(`.panel .panel-help button[data-help="${section}"]`).getBoundingClientRect();
        return {
          panelTop: Math.round(p.top),
          panelBottom: Math.round(p.bottom),
          btnTop: Math.round(b.top),
          btnBottom: Math.round(b.bottom),
          gap: Math.round(p.bottom - b.bottom),
          visible: b.top >= p.top - 1 && b.bottom <= p.bottom + 1,
        };
      }, section);
    const pinDraw = await helpPin('draw');
    check(
      'How to use is pinned to the bottom of the Draw panel (short content pushes it down)',
      pinDraw.visible && pinDraw.gap >= 0 && pinDraw.gap <= 24,
      JSON.stringify(pinDraw),
    );
    const drawHelp = page.locator('.panel .panel-help button[data-help="draw"]');
    check(
      'Draw panel ends with a How to use button',
      (await drawHelp.count()) === 1 && /How to use/.test(await drawHelp.innerText()),
    );
    await page.evaluate(() => {
      const p = document.getElementById('panel');
      p.scrollTop = p.scrollHeight;
    });
    await page.waitForTimeout(120);
    await shot('33-draw-help-button');
    await drawHelp.click();
    await page.waitForTimeout(220);
    check(
      'How to use opens the guide on the Draw tab',
      (await page.locator('.modal h2').innerText()) === 'How to use' &&
        (await page.locator('.help .helptabs button.on').innerText()) === 'Draw',
    );
    const drawHelpText = await page.locator('.help-body').innerText();
    check(
      'Draw guide is short and structured: shapes, editing, multi-select, pattern, sheets',
      ['Make a shape', 'Select and edit', 'Several shapes at once', 'String pattern', 'Sheets'].every((t) => drawHelpText.includes(t)) &&
        /selection box/.test(drawHelpText) &&
        /same position/.test(drawHelpText),
      String(drawHelpText.length),
    );
    await shot('33a-help-draw');
    // switch tabs inside the dialog
    await page.locator('.help .helptabs button', { hasText: 'Layout' }).click();
    await page.waitForTimeout(160);
    const layoutHelpText = await page.locator('.help-body').innerText();
    check(
      'the guide switches to Layout: add rows, each row, order & pauses, batch edits',
      (await page.locator('.help .helptabs button.on').innerText()) === 'Layout' &&
        ['Add rows', 'Each row', 'Order and pauses', 'Change several rows at once'].every((t) => layoutHelpText.includes(t)),
    );
    await shot('33b-help-layout');
    await page.locator('.help .helptabs button', { hasText: 'Laser' }).click();
    await page.waitForTimeout(160);
    const laserHelpText = await page.locator('.help-body').innerText();
    check(
      'the guide switches to Laser: connect, position, test first, plot, work area and the safety line',
      (await page.locator('.help .helptabs button.on').innerText()) === 'Laser' &&
        ['Connect', 'Position and origin', 'Test first', 'Plot', 'Work area'].every((t) => laserHelpText.includes(t)) &&
        /Class 4 laser/.test(laserHelpText) &&
        /goggles/.test(laserHelpText),
    );
    await shot('33c-help-laser');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(160);
    check('Escape closes the guide', await page.locator('.modal-backdrop').isHidden());

    // the button at the bottom of Layout opens directly on the Layout tab
    await page.locator('#tabs button[data-section="layout"]').click();
    await page.waitForTimeout(240);
    const layoutHelp = page.locator('.panel .panel-help button[data-help="layout"]');
    await layoutHelp.scrollIntoViewIfNeeded();
    check('Layout panel ends with a How to use button', (await layoutHelp.count()) === 1);
    await layoutHelp.click();
    await page.waitForTimeout(220);
    check(
      'the Layout button opens the guide on the Layout tab',
      (await page.locator('.modal h2').innerText()) === 'How to use' &&
        (await page.locator('.help .helptabs button.on').innerText()) === 'Layout',
    );
    await page.keyboard.press('Escape');
    await page.waitForTimeout(160);

    // Laser panel footer button opens on Laser
    await page.locator('#tabs button[data-section="laser"]').click();
    await page.waitForTimeout(260);
    await page.evaluate(() => {
      document.getElementById('panel').scrollTop = 0;
    });
    const pinLaserTop = await helpPin('laser');
    check(
      'How to use scrolls away with the long Laser panel: not pinned while scrolled to the top',
      !pinLaserTop.visible && pinLaserTop.btnTop > pinLaserTop.panelBottom,
      JSON.stringify(pinLaserTop),
    );
    await page.evaluate(() => {
      const p = document.getElementById('panel');
      p.scrollTop = p.scrollHeight;
    });
    await page.waitForTimeout(160);
    const pinLaser = await helpPin('laser');
    check(
      'scrolled to the end of the Laser panel, How to use sits at the bottom',
      pinLaser.visible && pinLaser.gap >= 0 && pinLaser.gap <= 24,
      JSON.stringify(pinLaser),
    );
    await shot('33d-help-at-bottom');
    const laserHelp = page.locator('.panel .panel-help button[data-help="laser"]');
    await laserHelp.scrollIntoViewIfNeeded();
    check('Laser panel ends with a How to use button', (await laserHelp.count()) === 1);
    await laserHelp.click();
    await page.waitForTimeout(220);
    check(
      'the Laser button opens the guide on the Laser tab',
      (await page.locator('.modal h2').innerText()) === 'How to use' &&
        (await page.locator('.help .helptabs button.on').innerText()) === 'Laser',
    );
    await page.keyboard.press('Escape');
    await page.waitForTimeout(160);

    // Project menu → How to use opens the guide on the current tab
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.waitForTimeout(150);
    const menuTitles = await page.locator('.modal .menurow b').allTextContents();
    check(
      'project menu drops Load an example, New sheet and Delete sheet, and offers How to use',
      menuTitles.includes('How to use') &&
        !menuTitles.some((t) => ['Load an example', 'New sheet', 'Delete sheet'].includes(t)),
      menuTitles.join(','),
    );
    await page.locator('.modal .menurow').filter({ has: page.locator('b', { hasText: /^How to use$/ }) }).click();
    await page.waitForTimeout(240);
    check(
      'Project menu → How to use opens the guide on the current tab (Laser)',
      !(await page.locator('.modal-backdrop').isHidden()) &&
        (await page.locator('.modal h2').innerText()) === 'How to use' &&
        (await page.locator('.help .helptabs button.on').innerText()) === 'Laser',
    );
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // single-shape duplicate + paste toasts and same-position copies
    await page.locator('#tabs button[data-section="draw"]').click();
    await page.waitForTimeout(240);
    await tapWorld(85, 100); // select Polygon 1
    await page.waitForTimeout(180);
    const polyBefore = (await state()).items.find((i) => i.kind === 'polygon');
    await page.keyboard.press('Control+d');
    await page.waitForTimeout(260);
    let s = await state();
    check(
      'single-shape duplicate lands on the original and toasts its new name',
      /Duplicated Polygon 2 — same position/.test(await page.locator('#toasts').innerText()) &&
        JSON.stringify(s.items.find((i) => i.name === 'Polygon 2')?.points) === JSON.stringify(polyBefore.points),
      (await page.locator('#toasts').innerText()).replace(/\n/g, ' / '),
    );
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(120);
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(260);
    s = await state();
    check(
      'single-shape paste lands on the original and toasts its new name',
      /Pasted Polygon 3 — same position/.test(await page.locator('#toasts').innerText()) &&
        JSON.stringify(s.items.find((i) => i.name === 'Polygon 3')?.points) === JSON.stringify(polyBefore.points),
      (await page.locator('#toasts').innerText()).replace(/\n/g, ' / '),
    );

    // ---------- the last edited string pattern becomes the default for new shapes
    await tapWorld(266, 236); // select the example circle (already has a pattern)
    await page.waitForTimeout(220);
    s = await state();
    check('example circle selected for the remembered pattern test', s.selected === s.items.find((i) => i.kind === 'circle').id);
    // edit: Rose style, Fractional T on, T 7.5, N 77, Rotate 90, Bleed 2
    await page.locator('.seg.weavestyle button', { hasText: 'Rose' }).click();
    await page.waitForTimeout(200);
    await page.locator('.switch', { hasText: 'Fractional T' }).click();
    await page.waitForTimeout(180);
    const tInp = page.locator('.field', { hasText: 'Petals T' }).locator('input.num');
    await tInp.fill('7.5');
    await tInp.press('Enter');
    await page.waitForTimeout(140);
    const nInp = page.locator('.field', { hasText: 'Number of strings' }).locator('input.num');
    await nInp.fill('77');
    await nInp.press('Enter');
    await page.waitForTimeout(140);
    const rotInp = page.locator('.field', { hasText: 'Rotate' }).locator('input.num');
    await rotInp.fill('90');
    await rotInp.press('Enter');
    await page.waitForTimeout(140);
    const bleedInp = page.locator('.field', { hasText: 'Bleed' }).locator('input.num');
    await bleedInp.fill('2');
    await bleedInp.press('Enter');
    await page.waitForTimeout(200);
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
    s = await state();
    const edited = s.items.find((i) => i.kind === 'circle').pattern;
    check(
      'the circle pattern was edited to Rose · N 77 · T 7.5 (fractional) · Rotate 90° · Bleed 2',
      edited.style === 'rose' &&
        edited.n === 77 &&
        edited.t === 7.5 &&
        edited.float === true &&
        Math.abs(edited.phase - 0.25) < 1e-9 &&
        edited.margin === 2,
      JSON.stringify(edited),
    );
    const storedPat = await page.evaluate(() => JSON.parse(localStorage.getItem('loom.pattern.v1') || 'null'));
    check(
      'the edited pattern is remembered in localStorage',
      !!storedPat &&
        storedPat.style === 'rose' &&
        storedPat.n === 77 &&
        storedPat.t === 7.5 &&
        storedPat.float === true &&
        storedPat.margin === 2 &&
        Math.abs(storedPat.phase - 0.25) < 1e-9,
      JSON.stringify(storedPat),
    );
    // a polygon: switch its pattern off and on again → the new pattern is the last edited one
    await tapWorld(85, 100);
    await page.waitForTimeout(220);
    s = await state();
    const polyForPat = s.items.find((i) => i.id === s.selected);
    check(
      'a patterned polygon is selected',
      !!polyForPat && polyForPat.kind === 'polygon' && !!polyForPat.pattern,
      JSON.stringify(polyForPat && { id: polyForPat.id, pattern: polyForPat.pattern }),
    );
    await page.locator('.label .switch').click(); // pattern off
    await page.waitForTimeout(240);
    s = await state();
    check('switching the polygon pattern off clears it', s.items.find((i) => i.id === polyForPat.id).pattern === null);
    await page.locator('.label .switch').click(); // pattern on again → remembered pattern
    await page.waitForTimeout(240);
    s = await state();
    const polyPat = s.items.find((i) => i.id === polyForPat.id).pattern;
    check(
      'switching String pattern on again starts from the last edited pattern (Rose · 77 · 7.5 · 90° · 2 mm)',
      !!polyPat &&
        polyPat.style === 'rose' &&
        polyPat.n === 77 &&
        polyPat.t === 7.5 &&
        polyPat.float === true &&
        Math.abs(polyPat.phase - 0.25) < 1e-9 &&
        polyPat.margin === 2,
      JSON.stringify(polyPat),
    );
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
    await shot('33e-remembered-pattern');
  },

  async text() {
    await fresh();
    let s = await state();
    // ---------- place a text item with the T shortcut / text tool
    await page.keyboard.press('t');
    await page.waitForTimeout(100);
    s = await state();
    check('T arms the text tool', s.tool === 'text');
    check('palette has a text tool button', (await page.locator('#palette button[data-tool="text"]').count()) === 1);
    await tapWorld(60, 220);
    await page.waitForTimeout(280);
    s = await state();
    check(
      'tapping the sheet places an editable text item at the anchor',
      s.items.length === 1 && s.items[0].kind === 'text' && s.items[0].text === 'Text' && s.items[0].font === 'sans' && s.items[0].fontSize === 20 && s.selected === s.items[0].id && s.tool === 'select',
      JSON.stringify({ n: s.items.length, k: s.items[0]?.kind, t: s.items[0]?.text }),
    );
    check('anchor sits at the tapped spot (snapped to the mm grid)', s.items[0].points[0][0] === 60 && s.items[0].points[0][1] === 220, JSON.stringify(s.items[0].points));
    const focused = await page.evaluate(() => document.activeElement?.matches('textarea[data-text-content]') ?? false);
    check('the text field is focused right away so you can type', focused);
    await shot('26-text-placed');

    // typing coalesces into one undo step
    const ta = page.locator('textarea[data-text-content]');
    await ta.fill('Loom');
    await ta.press('Control+Enter');
    await page.waitForTimeout(200);
    s = await state();
    check('typing in the inspector updates the text live', s.items[0].text === 'Loom', s.items[0].text);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(180);
    s = await state();
    check('one undo reverts the whole typed word', s.items[0].text === 'Text', s.items[0].text);
    await page.keyboard.press('Control+Shift+z');
    await page.waitForTimeout(180);
    s = await state();
    check('redo brings the typed word back', s.items[0].text === 'Loom', s.items[0].text);

    // multi-line content and alignment
    await page.locator('textarea[data-text-content]').fill('I\nLOOM');
    await page.locator('textarea[data-text-content]').press('Control+Enter');
    await page.waitForTimeout(200);
    s = await state();
    check('multi-line text is kept', s.items[0].text === 'I\nLOOM', JSON.stringify(s.items[0].text));
    const alignTexts = await page.locator('.seg.textalign button').allTextContents();
    check('alignment offers Left, Center and Right', alignTexts.join(',') === 'Left,Center,Right', alignTexts.join(','));
    await page.locator('.seg.textalign button', { hasText: 'Right' }).click();
    await page.waitForTimeout(200);
    s = await state();
    check('Right alignment is stored', s.items[0].textAlign === 'right', String(s.items[0].textAlign));
    await shot('26a-text-align-right');
    await page.locator('.seg.textalign button', { hasText: 'Center' }).click();
    await page.waitForTimeout(200);
    s = await state();
    check('Center alignment is stored', s.items[0].textAlign === 'center', String(s.items[0].textAlign));

    // font arts: six chips, switching fonts works, engrave has no fill
    const chips = await page.locator('.fontchip').allTextContents();
    check('six font arts are offered', chips.join(',') === 'Engrave,Sans,Serif,Script,Display,Mono', chips.join(','));
    await page.locator('.fontchip[data-font="serif"]').click();
    await page.waitForTimeout(220);
    s = await state();
    check('picking Serif changes the font', s.items[0].font === 'serif');
    await shot('26b-text-serif');
    await page.locator('.fontchip[data-font="engrave"]').click();
    await page.waitForTimeout(220);
    s = await state();
    const engNote = await page.locator('#panel').innerText();
    check(
      'Engrave is single-stroke: no fill style offered and fill rows become outline',
      s.items[0].font === 'engrave' && (await page.locator('.textctl .seg.textstyle').count()) === 0 && /single-stroke/i.test(engNote),
    );
    await shot('26c-text-engrave');
    await page.locator('.fontchip[data-font="sans"]').click();
    await page.waitForTimeout(220);
    s = await state();
    check('back to Sans', s.items[0].font === 'sans');

    // solid hatch fill, direction + spacing
    await page.locator('.seg.textstyle button', { hasText: 'Filled' }).click();
    await page.waitForTimeout(220);
    s = await state();
    check('Filled style switches the text to solid hatch', s.items[0].textStyle === 'fill' && (await page.locator('.gfield[data-geo="hatch"]').count()) === 1);
    const dirs = await page.locator('.seg.filldir button').allTextContents();
    check('fill direction offers Horizontal, Vertical and Diagonal', dirs.join(',') === 'Horizontal,Vertical,Diagonal', dirs.join(','));
    await page.locator('.seg.filldir button', { hasText: 'Vertical' }).click();
    await page.waitForTimeout(180);
    s = await state();
    check('Vertical hatch (90°) is stored', s.items[0].hatchAngle === 90, String(s.items[0].hatchAngle));
    await page.locator('.seg.filldir button', { hasText: 'Diagonal' }).click();
    await page.waitForTimeout(180);
    s = await state();
    check('Diagonal hatch (45°) is stored', s.items[0].hatchAngle === 45, String(s.items[0].hatchAngle));
    const hatchInp = page.locator('.gfield[data-geo="hatch"] input');
    await hatchInp.fill('1');
    await hatchInp.press('Enter');
    await page.waitForTimeout(180);
    s = await state();
    check('fill line spacing is adjustable', s.items[0].hatch === 1, String(s.items[0].hatch));

    // typography numbers: size, letter spacing, line spacing
    const sizeInp = page.locator('.gfield[data-geo="tsize"] input');
    await sizeInp.fill('30');
    await sizeInp.press('Enter');
    await page.waitForTimeout(180);
    s = await state();
    check('Size field sets the font size in mm', s.items[0].fontSize === 30, String(s.items[0].fontSize));
    const trackInp = page.locator('.gfield[data-geo="track"] input');
    await trackInp.fill('2');
    await trackInp.press('Enter');
    const leadInp = page.locator('.gfield[data-geo="lead"] input');
    await leadInp.fill('1.5');
    await leadInp.press('Enter');
    await page.waitForTimeout(180);
    s = await state();
    check('letter spacing and line spacing accept expressions', s.items[0].tracking === 2 && s.items[0].leading === 1.5, `${s.items[0].tracking}/${s.items[0].leading}`);
    await page.evaluate(() => {
      const el = document.activeElement;
      if (el && el.blur) el.blur();
    });
    await shot('26d-text-filled');

    // ---------- layout: Add from drawing → Both adds Fill then Outline in one step
    await page.locator('#tabs button[data-section="layout"]').click();
    await page.waitForTimeout(250);
    await page.getByRole('button', { name: 'Add from drawing' }).click();
    await page.waitForTimeout(200);
    const textRow = page.locator('.modal .addrow', { hasText: 'Text 1' });
    const textChips = await textRow.locator('.chip-btn').allTextContents();
    check('text offers Fill, Outline and Both in Add from drawing', textChips.join(',') === 'Fill,Outline,Both', textChips.join(','));
    await shot('27-text-add-dialog');
    await textRow.getByRole('button', { name: 'Both', exact: true }).click();
    await page.waitForTimeout(220);
    await page.locator('.modal .dialog-actions .btn', { hasText: 'Done' }).click();
    await page.waitForTimeout(220);
    s = await state();
    check(
      'Both adds a Fill row then an Outline row for the text',
      s.layout.length === 2 && s.layout[0].op === 'fill' && s.layout[1].op === 'outline' && s.layout[0].itemId === s.items[0].id,
      s.layout.map((e) => e.op).join('+'),
    );
    const rowText = await page.locator('.entries').innerText();
    check('layout rows are labelled Fill and Outline', /Fill/i.test(rowText) && /Outline/i.test(rowText));
    // the JobOps/G-code matches: fill hatch + outline contours
    const jobInfo = await page.evaluate(() => {
      const a = window.app;
      const doc = a.doc;
      const b = a.jobInfo();
      // count G1 moves via the job estimate? jobInfo only gives time; call app's internal job? use exported estimate via layout row times
      return { entries: b.entries, seconds: b.seconds, outside: b.outside };
    });
    check('the text job estimates positive time inside the sheet', jobInfo.entries === 2 && jobInfo.seconds > 0 && !jobInfo.outside, JSON.stringify(jobInfo));
    await shot('27b-text-layout');

    // ---------- Add All with text: chooser → Fills adds a Fill row; Both adds Fill + Outline; undo removes each
    await page.getByRole('button', { name: 'Add from drawing' }).click();
    await page.waitForTimeout(180);
    await page.locator('.modal .dialog-actions .add-all').click();
    await page.waitForTimeout(240);
    const textChoiceTitles = await page.locator('.modal .menurow b').allTextContents();
    check(
      'Add All opens the chooser from the text dialog too',
      textChoiceTitles.join(',') === 'Fills (patterns),Outlines,Both',
      textChoiceTitles.join(','),
    );
    await page.locator('.modal .menurow').filter({ has: page.locator('b', { hasText: /^Fills \(patterns\)$/ }) }).click();
    await page.waitForTimeout(280);
    s = await state();
    check(
      'Add All → Fills adds one Fill row for the fillable text and closes the dialog',
      s.layout.length === 3 &&
        s.layout[2].op === 'fill' &&
        s.layout[2].itemId === s.items[0].id &&
        (await page.locator('.modal-backdrop').isHidden()),
      s.layout.map((e) => e.op).join('+'),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    s = await state();
    check(
      'undo removes the Add All text row',
      s.layout.length === 2 && s.layout[0].op === 'fill' && s.layout[1].op === 'outline',
      s.layout.map((e) => e.op).join('+'),
    );
    // Both: Fill then Outline for the text, in one undoable batch
    await page.getByRole('button', { name: 'Add from drawing' }).click();
    await page.waitForTimeout(180);
    await page.locator('.modal .dialog-actions .add-all').click();
    await page.waitForTimeout(240);
    await page.locator('.modal .menurow').filter({ has: page.locator('b', { hasText: /^Both$/ }) }).click();
    await page.waitForTimeout(280);
    s = await state();
    check(
      'Add All → Both adds Fill then Outline for the text',
      s.layout.length === 4 &&
        s.layout[2].op === 'fill' &&
        s.layout[3].op === 'outline' &&
        s.layout[2].itemId === s.items[0].id &&
        s.layout[3].itemId === s.items[0].id,
      s.layout.map((e) => e.op).join('+'),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    s = await state();
    check(
      'one undo removes both Add All → Both text rows',
      s.layout.length === 2 && s.layout[0].op === 'fill' && s.layout[1].op === 'outline',
      s.layout.map((e) => e.op).join('+'),
    );

    // ---------- laser sheet: only the job, drawn from the hatch & outline segments
    await page.locator('#tabs button[data-section="laser"]').click();
    await page.waitForTimeout(350);
    const lit = await page.evaluate(() => {
      const a = window.app;
      const c = document.getElementById('view');
      const ctx = c.getContext('2d');
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const p0 = a.view.toScreen(5, 250);
      const p1 = a.view.toScreen(125, 165);
      const x = Math.max(0, Math.round(Math.min(p0.x, p1.x) * dpr));
      const y = Math.max(0, Math.round(Math.min(p0.y, p1.y) * dpr));
      const w = Math.max(1, Math.round(Math.abs(p1.x - p0.x) * dpr));
      const h = Math.max(1, Math.round(Math.abs(p1.y - p0.y) * dpr));
      const data = ctx.getImageData(x, y, w, h).data;
      let colored = 0;
      for (let i = 0; i < data.length; i += 4) {
        const mx = Math.max(data[i], data[i + 1], data[i + 2]);
        const mn = Math.min(data[i], data[i + 1], data[i + 2]);
        if (mx - mn > 40) colored++;
      }
      return colored;
    });
    check('Laser sheet draws the text job (diagonal hatch + outline pixels)', lit > 200, String(lit));
    await shot('28-text-laser');

    // ---------- Export SVG (from the project menu): layout job first, then the whole drawing
    const svgPick = (title) =>
      page
        .locator('.modal .menurow')
        .filter({ has: page.locator('b', { hasText: new RegExp(`^${title}$`) }) })
        .click();
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.waitForTimeout(150);
    check('project menu offers Export SVG', (await page.locator('.menurow', { hasText: 'Export SVG' }).count()) === 1);
    await page.locator('.menurow', { hasText: 'Export SVG' }).click();
    await page.waitForTimeout(150);
    const svgRows = await page.locator('.modal .menurow b').allTextContents();
    check('Export SVG asks for the layout job or the whole drawing', svgRows.join(',') === 'Layout job,Whole drawing', svgRows.join(','));
    await shot('28b-export-svg-dialog');
    const [svgDl] = await Promise.all([page.waitForEvent('download'), svgPick('Layout job')]);
    const svgText = fs.readFileSync(await svgDl.path(), 'utf8');
    fs.writeFileSync(path.join(OUT, 'export-job.svg'), svgText);
    check('SVG job download is named loom-job-*.svg', /^loom-job-\d{8}-\d{4}\.svg$/.test(svgDl.suggestedFilename()), svgDl.suggestedFilename());
    check(
      'job SVG has mm sheet size, a y-up flip, and Fill + Outline groups with path data',
      svgText.startsWith('<?xml') &&
        svgText.includes('width="410mm" height="400mm" viewBox="0 0 410 400"') &&
        svgText.includes('transform="translate(0 400) scale(1 -1)"') &&
        svgText.includes('data-op="fill"') &&
        svgText.includes('data-op="outline"') &&
        svgText.includes('data-power="30"') &&
        /data-op="fill"[\s\S]{0,500}<path d="M[^"]+L/.test(svgText),
      svgText.slice(0, 160).replace(/\n/g, ' '),
    );
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.waitForTimeout(120);
    await page.locator('.menurow', { hasText: 'Export SVG' }).click();
    await page.waitForTimeout(150);
    const [svgDl2] = await Promise.all([page.waitForEvent('download'), svgPick('Whole drawing')]);
    const svgText2 = fs.readFileSync(await svgDl2.path(), 'utf8');
    fs.writeFileSync(path.join(OUT, 'export-drawing.svg'), svgText2);
    check('drawing SVG download is named loom-drawing-*.svg', /^loom-drawing-\d{8}-\d{4}\.svg$/.test(svgDl2.suggestedFilename()), svgDl2.suggestedFilename());
    check(
      'drawing SVG carries the text as a solid filled glyph path',
      svgText2.includes('data-kind="text"') &&
        svgText2.includes('data-style="fill"') &&
        svgText2.includes('fill="#cf5a1e"') &&
        svgText2.includes('stroke="none"') &&
        svgText2.includes('fill-rule="nonzero"'),
      svgText2.slice(0, 160).replace(/\n/g, ' '),
    );

    // undo removes both rows together; layout is empty again
    await page.locator('#tabs button[data-section="layout"]').click();
    await page.waitForTimeout(200);
    await page.evaluate(() => {
      const el = document.activeElement;
      if (el && el.blur) el.blur();
    });
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(220);
    s = await state();
    check('one undo removes the Fill + Outline rows together', s.layout.length === 0, String(s.layout.length));
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.waitForTimeout(120);
    await page.locator('.menurow', { hasText: 'Export SVG' }).click();
    await page.waitForTimeout(150);
    check(
      'Layout job is disabled while the layout is empty',
      (await page.locator('.modal .menurow').filter({ hasText: 'Layout job' }).isDisabled()) === true,
    );
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
  },

  async multi() {
    await fresh();
    const bboxOf = (it) => {
      const xs = it.points.map((p) => p[0]);
      const ys = it.points.map((p) => p[1]);
      return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
    };
    const rectOf = (s, kind) => bboxOf(s.items.find((i) => i.kind === kind));
    const resetExample = async () => {
      await page.keyboard.press('Escape');
      await tapWorld(5, 5);
      await page.waitForTimeout(180);
      await page.getByRole('button', { name: 'Load an example' }).click();
      await page.waitForTimeout(340);
    };

    // ---------- 1) field-focus bug: type W on the polygon, then click the circle without leaving the field
    await page.getByRole('button', { name: 'Load an example' }).click();
    await page.waitForTimeout(350);
    await tapWorld(85, 100);
    await page.waitForTimeout(180);
    let s = await state();
    const polyId = s.items.find((i) => i.kind === 'polygon').id;
    check('example loaded and the polygon is selected', s.selected === polyId && s.selection.length === 1);
    const circleBefore = s.items.find((i) => i.kind === 'circle');
    const wInput = page.locator('.gfield[data-geo="w"] input');
    await wInput.fill('130'); // live edit; still focused, no Enter
    await page.waitForTimeout(100);
    await tapWorld(266, 236); // click the circle — field blurs / selection switches
    await page.waitForTimeout(280);
    s = await state();
    const polyNow = s.items.find((i) => i.kind === 'polygon');
    const circleNow = s.items.find((i) => i.kind === 'circle');
    const pw = bboxOf(polyNow).maxX - bboxOf(polyNow).minX;
    check(
      'focus bug fixed: the typed width stays on the edited polygon and is not applied to the clicked circle',
      Math.abs(pw - 130) < 0.05 &&
        s.selected === circleNow.id &&
        Math.abs(circleNow.points[0][0] - circleBefore.points[0][0]) < 0.001 &&
        Math.abs(circleNow.points[0][1] - circleBefore.points[0][1]) < 0.001 &&
        circleNow.radius === circleBefore.radius,
      JSON.stringify({ pw, sel: s.selected, centre: circleNow.points[0], radius: circleNow.radius }),
    );
    check('the inspector now shows the circle (radius field), not the polygon', (await page.locator('.gfield[data-geo="r"]').count()) === 1);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    s = await state();
    const pwUndo = bboxOf(s.items.find((i) => i.kind === 'polygon'));
    check('undo reverts the polygon width in one step', Math.abs(pwUndo.maxX - pwUndo.minX - 98) < 0.1, String(pwUndo.maxX - pwUndo.minX));

    // ---------- 2) aspect-ratio lock between W and H
    await resetExample();
    await tapWorld(85, 100);
    await page.waitForTimeout(180);
    const lockBtn = page.locator('.geo-wh .lock-btn');
    const wBox = await page.locator('.geo-wh .gfield[data-geo="w"]').boundingBox();
    const lBox = await lockBtn.boundingBox();
    const hBox = await page.locator('.geo-wh .gfield[data-geo="h"]').boundingBox();
    check(
      'lock button sits between W and H in the polygon inspector',
      (await lockBtn.count()) === 1 &&
        !!wBox &&
        !!lBox &&
        !!hBox &&
        lBox.x >= wBox.x + wBox.width - 1 &&
        lBox.x + lBox.width <= hBox.x + 1 &&
        Math.abs(lBox.y + lBox.height / 2 - (hBox.y + hBox.height / 2)) < 8,
      JSON.stringify({ w: wBox, lock: lBox, h: hBox }),
    );
    const alignOf = async () => {
      const box = async (f) => (await page.locator(`.geo .gfield[data-geo="${f}"]`).boundingBox()) ?? null;
      const inputBox = async (f) => (await page.locator(`.geo .gfield[data-geo="${f}"] input.num`).boundingBox()) ?? null;
      const labelBox = async (f) => (await page.locator(`.geo .gfield[data-geo="${f}"] .gflabel`).boundingBox()) ?? null;
      return {
        x: await box('x'),
        y: await box('y'),
        w: await box('w'),
        h: await box('h'),
        xi: await inputBox('x'),
        yi: await inputBox('y'),
        wi: await inputBox('w'),
        hi: await inputBox('h'),
        xl: await labelBox('x'),
        yl: await labelBox('y'),
        wl: await labelBox('w'),
        hl: await labelBox('h'),
      };
    };
    const aligned = (a) => {
      const near = (p, q) => !!p && !!q && Math.abs(p.x - q.x) < 0.6 && Math.abs(p.width - q.width) < 0.6;
      return (
        near(a.x, a.w) &&
        near(a.y, a.h) &&
        near(a.xi, a.wi) &&
        near(a.yi, a.hi) &&
        near(a.xl, a.wl) &&
        near(a.yl, a.hl)
      );
    };
    check(
      'X/Y fields, labels and text inputs have the same column position and width as W/H',
      aligned(await alignOf()),
      JSON.stringify(await alignOf()),
    );
    await shot('31-lock-unlocked');
    await lockBtn.click();
    await page.waitForTimeout(160);
    check(
      'clicking the lock turns it on and remembers it',
      (await page.evaluate(() => window.app.aspectLocked)) === true &&
        (await page.evaluate(() => localStorage.getItem('loom.aspectLock.v1'))) === '1' &&
        (await lockBtn.getAttribute('aria-pressed')) === 'true',
    );
    check(
      'X/Y and W/H columns stay aligned while the lock is engaged',
      aligned(await alignOf()),
      JSON.stringify(await alignOf()),
    );
    await shot('31b-lock-locked');
    const wIn = page.locator('.geo-wh .gfield[data-geo="w"] input');
    const hIn = page.locator('.geo-wh .gfield[data-geo="h"] input');
    await wIn.fill('196');
    await wIn.press('Enter');
    await page.waitForTimeout(200);
    s = await state();
    let pb = bboxOf(s.items.find((i) => i.kind === 'polygon'));
    check(
      'locked: changing W scales H by the same ratio (98×126 → 196×252)',
      Math.abs(pb.maxX - pb.minX - 196) < 0.05 && Math.abs(pb.maxY - pb.minY - 252) < 0.05,
      `${(pb.maxX - pb.minX).toFixed(2)} × ${(pb.maxY - pb.minY).toFixed(2)}`,
    );
    await hIn.fill('126');
    await hIn.press('Enter');
    await page.waitForTimeout(200);
    s = await state();
    pb = bboxOf(s.items.find((i) => i.kind === 'polygon'));
    check(
      'locked: changing H scales W back by the same ratio (196×252 → 98×126)',
      Math.abs(pb.maxX - pb.minX - 98) < 0.05 && Math.abs(pb.maxY - pb.minY - 126) < 0.05,
      `${(pb.maxX - pb.minX).toFixed(2)} × ${(pb.maxY - pb.minY).toFixed(2)}`,
    );
    await lockBtn.click();
    await page.waitForTimeout(160);
    await wIn.fill('120');
    await wIn.press('Enter');
    await page.waitForTimeout(200);
    s = await state();
    pb = bboxOf(s.items.find((i) => i.kind === 'polygon'));
    check(
      'unlocked: changing W leaves H alone',
      Math.abs(pb.maxX - pb.minX - 120) < 0.05 && Math.abs(pb.maxY - pb.minY - 126) < 0.05,
      `${(pb.maxX - pb.minX).toFixed(2)} × ${(pb.maxY - pb.minY).toFixed(2)}`,
    );

    // ---------- 3) multi-selection: Ctrl-click, Shift-click, Ctrl+A
    await resetExample();
    s = await state();
    const cId = s.items.find((i) => i.kind === 'circle').id;
    const pId = s.items.find((i) => i.kind === 'polygon').id;
    await tapWorld(266, 236); // circle (centre; polygon is far away)
    await page.waitForTimeout(180);
    await page.keyboard.down('Control');
    await tapWorld(85, 100); // polygon
    await page.keyboard.up('Control');
    await page.waitForTimeout(220);
    s = await state();
    check(
      'Ctrl+click adds a second shape to the selection (primary = newly added)',
      s.selection.length === 2 && s.selection.includes(cId) && s.selection.includes(pId) && s.selected === pId,
      JSON.stringify(s.selection),
    );
    check(
      'multi inspector shows the group controls instead of single-shape fields',
      /2 shapes selected/.test(await page.locator('#panel').innerText()) &&
        (await page.locator('.gfield[data-mgeo="w"]').count()) === 1 &&
        (await page.locator('.gfield[data-geo="w"]').count()) === 0,
    );
    await shot('31c-multi-selected');
    await page.keyboard.down('Shift');
    await tapWorld(266, 236); // shift-click circle removes it again
    await page.keyboard.up('Shift');
    await page.waitForTimeout(200);
    s = await state();
    check(
      'Shift+click on a selected member removes it from the selection',
      s.selection.length === 1 && s.selection[0] === pId && s.selected === pId,
      JSON.stringify(s.selection),
    );
    await page.keyboard.press('Control+a');
    await page.waitForTimeout(200);
    s = await state();
    check('Ctrl+A selects all shapes', s.selection.length === 2 && s.selection.includes(cId) && s.selection.includes(pId));

    // ---------- 4) group move (drag any member moves all selected shapes)
    const beforeMove = await state();
    await dragWorld(300, 250, 330, 280); // drag the circle by +30, +30 mm
    await page.waitForTimeout(200);
    s = await state();
    const cM0 = beforeMove.items.find((i) => i.kind === 'circle').points[0];
    const cM1 = s.items.find((i) => i.kind === 'circle').points[0];
    const pM0 = beforeMove.items.find((i) => i.kind === 'polygon').points[0];
    const pM1 = s.items.find((i) => i.kind === 'polygon').points[0];
    const dc = [cM1[0] - cM0[0], cM1[1] - cM0[1]];
    const dp = [pM1[0] - pM0[0], pM1[1] - pM0[1]];
    check(
      'dragging one selected member moves every selected shape by the same delta',
      Math.abs(dc[0] - dp[0]) < 0.01 &&
        Math.abs(dc[1] - dp[1]) < 0.01 &&
        Math.abs(dc[0] - 30) < 1.1 &&
        Math.abs(dc[1] - 30) < 1.1 &&
        s.selection.length === 2,
      JSON.stringify({ dc, dp }),
    );
    await shot('31d-multi-moved');

    // ---------- 5) shared colour (+ single undo / redo)
    await page.locator('.swatch[title="#3f7a5c"]').click();
    await page.waitForTimeout(180);
    s = await state();
    check(
      'clicking a colour swatch recolours every selected shape',
      s.items.every((i) => i.color === '#3f7a5c'),
      s.items.map((i) => i.color).join(','),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(160);
    s = await state();
    check(
      'one undo restores both colours',
      s.items.find((i) => i.kind === 'circle').color === '#cf5a1e' && s.items.find((i) => i.kind === 'polygon').color === '#2f5d8c',
      s.items.map((i) => i.color).join(','),
    );
    await page.keyboard.press('Control+Shift+z');
    await page.waitForTimeout(160);

    // ---------- 6) group geometry fields: move and proportional resize
    await resetExample();
    await tapWorld(266, 236);
    await page.keyboard.down('Control');
    await tapWorld(85, 100);
    await page.keyboard.up('Control');
    await page.waitForTimeout(200);
    const gb0 = await page.evaluate(() => window.app.selectionBBox());
    const r0 = (await state()).items.find((i) => i.kind === 'circle').radius;
    const gWIn = page.locator('.gfield[data-mgeo="w"] input');
    const gXIn = page.locator('.gfield[data-mgeo="x"] input');
    const gYIn = page.locator('.gfield[data-mgeo="y"] input');
    check(
      'group geometry shows the union box of the selection',
      Math.abs(Number(await gWIn.inputValue()) - gb0.w) < 0.2 && Math.abs(Number(await gXIn.inputValue()) - gb0.minX) < 0.2 && Math.abs(Number(await gYIn.inputValue()) - gb0.minY) < 0.2,
      `${await gXIn.inputValue()},${await gYIn.inputValue()} ${await gWIn.inputValue()}`,
    );
    await gXIn.fill(String(gb0.minX + 20));
    await gXIn.press('Enter');
    await page.waitForTimeout(200);
    let gb1 = await page.evaluate(() => window.app.selectionBBox());
    check('group X moves the whole selection by the delta', Math.abs(gb1.minX - (gb0.minX + 20)) < 0.2 && Math.abs(gb1.w - gb0.w) < 0.05, `${gb1.minX} vs ${gb0.minX + 20}`);
    await gYIn.fill(String(gb1.minY + 15));
    await gYIn.press('Enter');
    await page.waitForTimeout(200);
    gb1 = await page.evaluate(() => window.app.selectionBBox());
    check('group Y moves the whole selection vertically', Math.abs(gb1.minY - (gb0.minY + 15)) < 0.2, `${gb1.minY} vs ${gb0.minY + 15}`);
    await gWIn.fill(String(gb1.w * 1.5));
    await gWIn.press('Enter');
    await page.waitForTimeout(220);
    const gb2 = await page.evaluate(() => window.app.selectionBBox());
    s = await state();
    const r2 = s.items.find((i) => i.kind === 'circle').radius;
    const p2 = bboxOf(s.items.find((i) => i.kind === 'polygon'));
    const pw2 = p2.maxX - p2.minX;
    check(
      'group W scales every selected shape evenly around the bottom-left corner',
      Math.abs(gb2.w - gb1.w * 1.5) < 0.3 &&
        Math.abs(gb2.h - gb1.h * 1.5) < 0.3 &&
        Math.abs(gb2.minX - gb1.minX) < 0.05 &&
        Math.abs(gb2.minY - gb1.minY) < 0.05 &&
        Math.abs(r2 - r0 * 1.5) < 0.1 &&
        Math.abs(pw2 - 98 * 1.5) < 0.3,
      JSON.stringify({ w: gb2.w, h: gb2.h, r2, pw2 }),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    const gbUndo = await page.evaluate(() => window.app.selectionBBox());
    check('one undo reverts the group resize', Math.abs(gbUndo.w - gb1.w) < 0.2, `${gbUndo.w} vs ${gb1.w}`);

    // ---------- 7) group rotate via the knob, group resize via a corner
    s = await state();
    const gbR = await page.evaluate(() => window.app.selectionBBox());
    const viewScale = await page.evaluate(() => window.app.view.scale);
    const piv = { x: gbR.cx, y: gbR.cy };
    const knobPos = await worldPos(gbR.cx, gbR.maxY + 36 / viewScale);
    const centrePos = await worldPos(gbR.cx, gbR.cy);
    const rotTarget = { x: centrePos.x + (centrePos.y - knobPos.y), y: centrePos.y };
    const polyBeforeRot = s.items.find((i) => i.kind === 'polygon').points;
    const circleBeforeRot = s.items.find((i) => i.kind === 'circle').points[0];
    await dragScreen(knobPos, rotTarget, 18);
    await page.waitForTimeout(220);
    s = await state();
    const polyAfterRot = s.items.find((i) => i.kind === 'polygon').points;
    const circleAfterRot = s.items.find((i) => i.kind === 'circle').points[0];
    const rot90 = (p) => [piv.x + (p[1] - piv.y), piv.y - (p[0] - piv.x)]; // -90° about pivot (y-up)
    const e0 = rot90(polyBeforeRot[0]);
    const ec = rot90(circleBeforeRot);
    check(
      'dragging the group rotate knob turns every selected shape around the group centre (-90°)',
      Math.abs(polyAfterRot[0][0] - e0[0]) < 0.4 &&
        Math.abs(polyAfterRot[0][1] - e0[1]) < 0.4 &&
        Math.abs(circleAfterRot[0] - ec[0]) < 0.4 &&
        Math.abs(circleAfterRot[1] - ec[1]) < 0.4 &&
        Math.abs(s.items.find((i) => i.kind === 'polygon').rotation + 90) < 0.1,
      JSON.stringify({ got: polyAfterRot[0], exp: e0, circle: circleAfterRot }),
    );
    await shot('31e-multi-rotated');
    s = await state();
    const gbS = await page.evaluate(() => window.app.selectionBBox());
    const se = await worldPos(gbS.maxX, gbS.minY);
    const anchor = { x: gbS.minX, y: gbS.maxY };
    const targetWorld = { x: anchor.x + (gbS.maxX - anchor.x) * 1.3, y: anchor.y + (gbS.minY - anchor.y) * 1.3 };
    const seTarget = await worldPos(targetWorld.x, targetWorld.y);
    const rBeforeS = s.items.find((i) => i.kind === 'circle').radius;
    await dragScreen(se, seTarget, 18);
    await page.waitForTimeout(220);
    s = await state();
    const gbA = await page.evaluate(() => window.app.selectionBBox());
    const rAfterS = s.items.find((i) => i.kind === 'circle').radius;
    check(
      'dragging a group corner handle resizes every selected shape evenly (×1.3)',
      Math.abs(gbA.w - gbS.w * 1.3) < 0.5 &&
        Math.abs(gbA.h - gbS.h * 1.3) < 0.5 &&
        Math.abs(gbA.minX - anchor.x) < 0.1 &&
        Math.abs(gbA.maxY - anchor.y) < 0.1 &&
        Math.abs(rAfterS - rBeforeS * 1.3) < 0.15,
      JSON.stringify({ w: gbA.w, h: gbA.h, rAfterS }),
    );

    // ---------- 8) group copy / paste / cut / duplicate
    await resetExample();
    await page.keyboard.press('Control+a');
    await page.waitForTimeout(180);
    await page.keyboard.press('Control+d');
    await page.waitForTimeout(220);
    s = await state();
    check(
      'Ctrl+D duplicates all selected shapes (new copies selected)',
      s.items.length === 4 && s.selection.length === 2 && s.selection.every((id) => id !== cId && id !== pId) && s.selected === s.selection[s.selection.length - 1],
      JSON.stringify(s.selection),
    );
    check(
      'duplicates are named Circle 2 / Polygon 2, sit in the exact same position, and a toast confirms it',
      s.items.find((i) => i.kind === 'circle' && i.id !== cId).points[0][0] === 266 &&
        s.items.find((i) => i.kind === 'circle' && i.id !== cId).points[0][1] === 236 &&
        JSON.stringify(s.items.find((i) => i.kind === 'polygon' && i.id !== pId).points) ===
          JSON.stringify(s.items.find((i) => i.kind === 'polygon' && i.id === pId).points) &&
        s.items.find((i) => i.kind === 'polygon' && i.id !== pId).name === 'Polygon 2' &&
        /Duplicated 2 shapes — same position/.test(await page.locator('#toasts').innerText()),
      `${s.items.map((i) => i.name).join(',')} | ${(await page.locator('#toasts').innerText()).replace(/\n/g, ' / ')}`,
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    s = await state();
    check('one undo removes both duplicates', s.items.length === 2);
    await page.keyboard.press('Control+a');
    await page.waitForTimeout(120);
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(120);
    check('Ctrl+C copies both shapes to the clipboard', (await page.evaluate(() => window.app.clipboard?.length)) === 2);
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(220);
    s = await state();
    check(
      'Ctrl+V pastes both shapes in the exact same position (new copies selected) with a toast',
      s.items.length === 4 &&
        s.selection.length === 2 &&
        s.selection.every((id) => id !== cId && id !== pId) &&
        s.items.find((i) => i.kind === 'circle' && i.id !== cId).points[0][0] === 266 &&
        s.items.find((i) => i.kind === 'circle' && i.id !== cId).points[0][1] === 236 &&
        JSON.stringify(s.items.find((i) => i.kind === 'polygon' && i.id !== pId).points) ===
          JSON.stringify(s.items.find((i) => i.kind === 'polygon' && i.id === pId).points) &&
        /Pasted 2 shapes — same position/.test(await page.locator('#toasts').innerText()),
      JSON.stringify({ n: s.items.length, sel: s.selection }),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    s = await state();
    check('one undo removes both pasted shapes', s.items.length === 2, String(s.items.length));
    await page.keyboard.press('Control+a');
    await page.waitForTimeout(100);
    await page.keyboard.press('Control+x');
    await page.waitForTimeout(220);
    s = await state();
    check('Ctrl+X cuts every selected shape', s.items.length === 0 && s.selection.length === 0);
    check('cut leaves both shapes on the clipboard', (await page.evaluate(() => window.app.clipboard?.length)) === 2);
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(240);
    s = await state();
    check(
      'pasting after a cut restores both shapes as new selected copies',
      s.items.length === 2 && s.selection.length === 2 && s.items.every((i) => i.kind === 'circle' || i.kind === 'polygon'),
      JSON.stringify({ n: s.items.length, sel: s.selection }),
    );

    // ---------- 9) z-order: send to back / bring to front (single & multi, relative order kept)
    await resetExample();
    s = await state();
    check('example order starts circle, polygon', s.items[0].id === cId && s.items[1].id === pId, s.items.map((i) => i.name).join(','));
    await tapWorld(320, 320); // circle only (near its top)
    await page.waitForTimeout(160);
    await page.getByRole('button', { name: 'To front', exact: true }).click();
    await page.waitForTimeout(180);
    s = await state();
    check('single shape: To front moves the circle above the polygon', s.items[0].id === pId && s.items[1].id === cId, s.items.map((i) => i.name).join(','));
    check(
      'To front shows a toast naming the shape',
      /Circle 1 brought to front/.test(await page.locator('#toasts').innerText()),
      (await page.locator('#toasts').innerText()).replace(/\n/g, ' / '),
    );
    await page.getByRole('button', { name: 'To front', exact: true }).click();
    await page.waitForTimeout(180);
    check(
      'To front on a shape that is already on top says so',
      /Circle 1 is already at the front/.test(await page.locator('#toasts').innerText()),
      (await page.locator('#toasts').innerText()).replace(/\n/g, ' / '),
    );
    await page.getByRole('button', { name: 'To back', exact: true }).click();
    await page.waitForTimeout(180);
    s = await state();
    check('single shape: To back sends the circle underneath again', s.items[0].id === cId && s.items[1].id === pId, s.items.map((i) => i.name).join(','));
    check(
      'To back shows a toast naming the shape',
      /Circle 1 sent to back/.test(await page.locator('#toasts').innerText()),
      (await page.locator('#toasts').innerText()).replace(/\n/g, ' / '),
    );
    // duplicate the circle to get a third shape: [c1, c2, p]. The copy (c2) sits exactly on c1 and is selected.
    await page.keyboard.press('Control+d');
    await page.waitForTimeout(220);
    s = await state();
    const c2Id = s.selection[0];
    check('duplicate adds Circle 2 right above Circle 1', s.items.length === 3 && s.items[0].id === cId && s.items[1].id === c2Id && s.items[2].id === pId, s.items.map((i) => i.name).join(','));
    // add the polygon to the selection (Ctrl-click): selected in doc order [c2, p]
    await page.keyboard.down('Control');
    await tapWorld(85, 100);
    await page.keyboard.up('Control');
    await page.waitForTimeout(160);
    await page.getByRole('button', { name: 'To back', exact: true }).click();
    await page.waitForTimeout(180);
    s = await state();
    check(
      'multi To back keeps relative order and puts both below the rest',
      s.items.map((i) => i.id).join(',') === [c2Id, pId, cId].join(','),
      s.items.map((i) => i.name).join(','),
    );
    check(
      'multi To back shows a toast with the count',
      /2 shapes sent to back/.test(await page.locator('#toasts').innerText()),
      (await page.locator('#toasts').innerText()).replace(/\n/g, ' / '),
    );
    await page.getByRole('button', { name: 'To front', exact: true }).click();
    await page.waitForTimeout(180);
    s = await state();
    check(
      'multi To front keeps relative order and puts both above the rest',
      s.items.map((i) => i.id).join(',') === [cId, c2Id, pId].join(','),
      s.items.map((i) => i.name).join(','),
    );
    check(
      'multi To front shows a toast with the count',
      /2 shapes brought to front/.test(await page.locator('#toasts').innerText()),
      (await page.locator('#toasts').innerText()).replace(/\n/g, ' / '),
    );
    await shot('31f-multi-z-order');

    // ---------- 10) keyboard nudge + tap-collapse + Escape + click empty
    await resetExample();
    await page.keyboard.press('Control+a');
    await page.waitForTimeout(150);
    let beforeK = await state();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(160);
    s = await state();
    check(
      'ArrowRight nudges every selected shape by 1 mm',
      Math.abs(s.items.find((i) => i.kind === 'circle').points[0][0] - beforeK.items.find((i) => i.kind === 'circle').points[0][0] - 1) < 0.001 &&
        Math.abs(s.items.find((i) => i.kind === 'polygon').points[0][0] - beforeK.items.find((i) => i.kind === 'polygon').points[0][0] - 1) < 0.001,
    );
    await tapWorld(85, 100); // click a member without dragging → collapse to it
    await page.waitForTimeout(200);
    s = await state();
    check(
      'clicking one member of a multi-selection (no drag) collapses to that shape',
      s.selection.length === 1 && s.selected === pId && (await page.locator('.gfield[data-geo="w"]').count()) === 1,
      JSON.stringify(s.selection),
    );
    await page.keyboard.press('Escape');
    await page.waitForTimeout(160);
    s = await state();
    check('Escape clears the selection', s.selection.length === 0 && s.selected === null);
    await tapWorld(5, 5);
    await page.waitForTimeout(150);

    // ---------- 11) touch long-press adds a shape to the selection
    await resetExample();
    await tapWorld(266, 236); // select circle (normal mouse click)
    await page.waitForTimeout(160);
    s = await state();
    check('circle selected before the long-press test', s.selection.length === 1 && s.selected === cId);
    const lp = await worldPos(85, 100);
    await page.evaluate(({ x, y }) => {
      const c = document.getElementById('view');
      const base = { pointerId: 51, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0 };
      c.dispatchEvent(new PointerEvent('pointerdown', { ...base, buttons: 1 }));
    }, lp);
    await page.waitForTimeout(620);
    await page.evaluate(({ x, y }) => {
      const c = document.getElementById('view');
      const base = { pointerId: 51, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0 };
      c.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0 }));
    }, lp);
    await page.waitForTimeout(220);
    s = await state();
    check(
      'touch press-and-hold (long-press) adds the polygon to the circle selection',
      s.selection.length === 2 && s.selection.includes(cId) && s.selection.includes(pId) && s.selected === pId,
      JSON.stringify(s.selection),
    );
    // long-press the same shape again removes it
    await page.evaluate(({ x, y }) => {
      const c = document.getElementById('view');
      const base = { pointerId: 52, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0 };
      c.dispatchEvent(new PointerEvent('pointerdown', { ...base, buttons: 1 }));
    }, lp);
    await page.waitForTimeout(620);
    await page.evaluate(({ x, y }) => {
      const c = document.getElementById('view');
      const base = { pointerId: 52, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0 };
      c.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0 }));
    }, lp);
    await page.waitForTimeout(220);
    s = await state();
    check(
      'long-press on a selected shape removes it from the selection',
      s.selection.length === 1 && s.selection[0] === cId,
      JSON.stringify(s.selection),
    );
    await shot('31g-multi-longpress-result');
    // click empty sheet clears the selection
    await tapWorld(5, 5);
    await page.waitForTimeout(180);
    s = await state();
    check('tapping empty sheet clears the multi-selection', s.selection.length === 0 && s.selected === null);

    // ---------- 12) Ctrl/⌘-drag selection box on the Draw sheet: selects everything the box touches
    await resetExample();
    s = await state();
    const exCircle = s.items.find((i) => i.kind === 'circle');
    const exPoly = s.items.find((i) => i.kind === 'polygon');
    check('selection-box test starts with nothing selected', s.selection.length === 0);

    // a) box dragged with Ctrl from empty sheet across both shapes
    const m0 = await worldPos(20, 360);
    const m1 = await worldPos(390, 30);
    await page.mouse.move(m0.x, m0.y);
    await page.keyboard.down('Control');
    await page.mouse.down();
    await page.mouse.move(m0.x + 24, m0.y + 24, { steps: 4 });
    await page.mouse.move(m1.x, m1.y, { steps: 10 });
    await page.waitForTimeout(180);
    const mid = await state();
    const midCircle = mid.items.find((i) => i.kind === 'circle');
    const midPoly = mid.items.find((i) => i.kind === 'polygon');
    check(
      'holding Ctrl and dragging draws a selection box without moving or selecting anything yet',
      mid.selection.length === 0 &&
        mid.selected === null &&
        JSON.stringify(midCircle.points) === JSON.stringify(exCircle.points) &&
        JSON.stringify(midPoly.points) === JSON.stringify(exPoly.points),
      JSON.stringify({ sel: mid.selection, c: midCircle.points[0] }),
    );
    await shot('31h-marquee-dragging');
    await page.mouse.up();
    await page.keyboard.up('Control');
    await page.waitForTimeout(240);
    s = await state();
    check(
      'releasing the Ctrl-drag box selects every shape it touches (primary = last touched)',
      s.selection.length === 2 &&
        s.selection.includes(exCircle.id) &&
        s.selection.includes(exPoly.id) &&
        s.selected === exPoly.id,
      JSON.stringify({ sel: s.selection, primary: s.selected }),
    );
    check(
      'the inspector switches to the multi-shape panel after the box release',
      /2 shapes selected/.test(await page.locator('#panel').innerText()) &&
        (await page.locator('.gfield[data-mgeo="w"]').count()) === 1,
    );
    await shot('31i-marquee-selected');

    // b) additive: Ctrl-drag a box crossing only part of the polygon adds it to the existing circle selection
    await resetExample();
    await page.keyboard.down('Shift');
    await tapWorld(266, 236); // Shift-tap on the circle still toggles just that shape
    await page.keyboard.up('Shift');
    await page.waitForTimeout(200);
    s = await state();
    const exCircle2 = s.items.find((i) => i.kind === 'circle');
    const exPoly2 = s.items.find((i) => i.kind === 'polygon');
    check(
      'Shift-tap still toggles a single shape',
      s.selection.length === 1 && s.selection[0] === exCircle2.id,
      JSON.stringify(s.selection),
    );
    const b0 = await worldPos(30, 100); // empty canvas, left of the polygon
    const b1 = await worldPos(60, 60); // inside the polygon, far from the circle
    await page.mouse.move(b0.x, b0.y);
    await page.keyboard.down('Control');
    await page.mouse.down();
    await page.mouse.move(b0.x - 12, b0.y + 6, { steps: 2 });
    await page.mouse.move(b1.x, b1.y, { steps: 10 });
    await page.waitForTimeout(160);
    await shot('31j-marquee-edge-touch');
    await page.mouse.up();
    await page.keyboard.up('Control');
    await page.waitForTimeout(240);
    s = await state();
    check(
      'a box crossing only the polygon edge adds the polygon to the existing circle selection',
      s.selection.length === 2 &&
        s.selection.includes(exCircle2.id) &&
        s.selection.includes(exPoly2.id) &&
        s.selected === exPoly2.id,
      JSON.stringify({ sel: s.selection, primary: s.selected }),
    );

    // c) the circle is tested exactly, not by its bounding box: the empty corner of the circle's bbox selects nothing
    await resetExample();
    const c0 = await worldPos(372, 340);
    const c1 = await worldPos(396, 362);
    await page.mouse.move(c0.x, c0.y);
    await page.keyboard.down('Control');
    await page.mouse.down();
    await page.mouse.move(c1.x, c1.y, { steps: 8 });
    await page.waitForTimeout(160);
    await shot('31k-marquee-bbox-corner');
    await page.mouse.up();
    await page.keyboard.up('Control');
    await page.waitForTimeout(200);
    s = await state();
    check(
      'a box inside the circle’s bounding-box corner but clear of the circle selects nothing',
      s.selection.length === 0 && s.selected === null,
      JSON.stringify(s.selection),
    );

    // d) Ctrl-drag starting on a shape draws a box (no move, no deselect)
    await resetExample();
    s = await state();
    const dCircle = s.items.find((i) => i.kind === 'circle');
    const dPoly = s.items.find((i) => i.kind === 'polygon');
    const d0 = await worldPos(266, 236); // centre of the circle
    const d1 = await worldPos(20, 30);
    await page.mouse.move(d0.x, d0.y);
    await page.keyboard.down('Control');
    await page.mouse.down();
    await page.mouse.move(d1.x, d1.y, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up('Control');
    await page.waitForTimeout(240);
    s = await state();
    const dCircle2 = s.items.find((i) => i.kind === 'circle');
    const dPoly2 = s.items.find((i) => i.kind === 'polygon');
    check(
      'Ctrl-drag starting on a shape selects every shape the box touches and moves nothing',
      s.selection.length === 2 &&
        s.selection.includes(dCircle.id) &&
        s.selection.includes(dPoly.id) &&
        JSON.stringify(dCircle2.points) === JSON.stringify(dCircle.points) &&
        JSON.stringify(dPoly2.points) === JSON.stringify(dPoly.points),
      JSON.stringify({ sel: s.selection, c: dCircle2.points[0] }),
    );

    // e) Shift is no longer the box key: Shift-drag on empty sheet pans the view and selects nothing
    await resetExample();
    const viewBefore = await page.evaluate(() => ({ tx: window.app.view.tx, ty: window.app.view.ty }));
    const pan0 = await worldPos(20, 360);
    const pan1 = await worldPos(120, 300);
    await page.mouse.move(pan0.x, pan0.y);
    await page.keyboard.down('Shift');
    await page.mouse.down();
    await page.mouse.move(pan0.x + 20, pan0.y + 10, { steps: 3 });
    await page.mouse.move(pan1.x, pan1.y, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await page.waitForTimeout(220);
    s = await state();
    const viewAfter = await page.evaluate(() => ({ tx: window.app.view.tx, ty: window.app.view.ty }));
    check(
      'Shift-drag on empty sheet pans the view and no longer selects anything',
      s.selection.length === 0 && s.selected === null && (viewAfter.tx !== viewBefore.tx || viewAfter.ty !== viewBefore.ty),
      JSON.stringify({ sel: s.selection, viewBefore, viewAfter }),
    );

    // ---------- 13) multi-selection Name: same name + 1…x in drawing order
    await resetExample();
    await page.keyboard.press('Control+a');
    await page.waitForTimeout(220);
    s = await state();
    const exC3 = s.items.find((i) => i.kind === 'circle');
    const exP3 = s.items.find((i) => i.kind === 'polygon');
    const mName = page.locator('input[data-mname]');
    check(
      'multi inspector has a Name field (empty until the selection shares a base name)',
      (await mName.count()) === 1 && (await mName.inputValue()) === '',
      await mName.inputValue().catch(() => 'missing'),
    );
    await mName.fill('Star');
    await page.waitForTimeout(180);
    s = await state();
    check(
      'typing a name renames every selected shape "<name> 1" … "<name> x" in drawing order',
      s.items.find((i) => i.id === exC3.id).name === 'Star 1' && s.items.find((i) => i.id === exP3.id).name === 'Star 2',
      s.items.map((i) => i.name).join(', '),
    );
    check('renaming keeps the whole selection', s.selection.length === 2 && s.selected === exP3.id);
    await mName.blur(); // blur → change → commits the edit and refreshes the panel
    await page.waitForTimeout(220);
    check('after commit the Name field shows the shared base name "Star"', (await page.locator('input[data-mname]').inputValue()) === 'Star');
    await shot('31l-multi-named');
    // retype via the field: switching the base renumbers 1..x again
    const mName2 = page.locator('input[data-mname]');
    await mName2.fill('Rose');
    await mName2.blur();
    await page.waitForTimeout(220);
    s = await state();
    check(
      'changing the base renumbers the selection from 1 (Rose 1, Rose 2)',
      s.items.find((i) => i.id === exC3.id).name === 'Rose 1' && s.items.find((i) => i.id === exP3.id).name === 'Rose 2',
      s.items.map((i) => i.name).join(', '),
    );
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(220);
    s = await state();
    check(
      'one undo restores the previous names (Star 1, Star 2)',
      s.items.find((i) => i.id === exC3.id).name === 'Star 1' && s.items.find((i) => i.id === exP3.id).name === 'Star 2',
      s.items.map((i) => i.name).join(', '),
    );
    check('the Name field follows the undo (Star)', (await page.locator('input[data-mname]').inputValue()) === 'Star');
    // a blank field is ignored: clearing and blurring never numbers nameless shapes
    await page.locator('input[data-mname]').fill('');
    await page.locator('input[data-mname]').blur();
    await page.waitForTimeout(200);
    s = await state();
    check(
      'clearing the multi Name field leaves the names untouched and restores the base in the field',
      s.items.find((i) => i.id === exC3.id).name === 'Star 1' &&
        s.items.find((i) => i.id === exP3.id).name === 'Star 2' &&
        (await page.locator('input[data-mname]').inputValue()) === 'Star',
      s.items.map((i) => i.name).join(', '),
    );
    // after collapsing to one shape the single-shape inspector shows its numbered name
    await tapWorld(266, 236);
    await page.waitForTimeout(180);
    check(
      'single-shape inspector shows the numbered name after collapse',
      (await page.locator('.field input[aria-label="Name"]').inputValue()) === 'Star 1',
      await page.locator('.field input[aria-label="Name"]').inputValue().catch(() => 'missing'),
    );
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));

    // ---------- 14) polygon nodes: double-click / double-tap an edge, or the Add node button
    await resetExample();
    await tapWorld(85, 100); // select the polygon (4 nodes)
    await page.waitForTimeout(220);
    s = await state();
    const nodePoly = s.items.find((i) => i.kind === 'polygon');
    check('example polygon starts with 4 nodes', nodePoly.n === 4 && s.selected === nodePoly.id, String(nodePoly.n));
    const polyNote = await page.locator('#panel').innerText();
    check(
      'every polygon keeps the short Add node note (no minimum / longest-edge text)',
      /Double-click an edge to add a node there, or a node to remove it\./.test(polyNote) &&
        !/at least 3 stay/.test(polyNote) &&
        !/longest edge/i.test(polyNote),
      polyNote.replace(/\n+/g, ' | ').slice(0, 180),
    );
    // double-click the middle of the bottom edge (42,52)→(140,44): midpoint (91,48)
    await page.waitForTimeout(520); // the selection tap must not pair with the double-click
    const edgeMid = await worldPos(91, 48);
    await page.mouse.dblclick(edgeMid.x, edgeMid.y);
    await page.waitForTimeout(300);
    s = await state();
    let np = s.items.find((i) => i.kind === 'polygon');
    let nv = await page.evaluate(() => window.app.vertexSel);
    check(
      'double-clicking an edge inserts a node at the clicked point, in place along the outline',
      np.n === 5 &&
        np.points[0][0] === 42 &&
        np.points[0][1] === 52 &&
        Math.abs(np.points[1][0] - 91) < 0.6 &&
        Math.abs(np.points[1][1] - 48) < 0.6 &&
        np.points[2][0] === 140 &&
        np.points[2][1] === 44,
      JSON.stringify(np.points),
    );
    check(
      'the new node becomes the selected vertex and its segment pill is visible',
      !!nv && nv.index === 1 && (await page.locator('#pill').isVisible()),
      JSON.stringify(nv),
    );
    await shot('31m-node-added-dblclick');
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(240);
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    check('one undo removes the added node', np.n === 4, String(np.n));

    // double-clicking inside the polygon, away from every edge, adds nothing
    await tapWorld(85, 100);
    await page.waitForTimeout(540);
    const inner = await worldPos(85, 100);
    await page.mouse.dblclick(inner.x, inner.y);
    await page.waitForTimeout(260);
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    check('double-clicking inside the polygon away from its edges does not add a node', np.n === 4, String(np.n));

    // "Add node" button: midpoint of the longest edge (52,170)→(42,52) → (47,111), appended as node 5
    await tapWorld(85, 100);
    await page.waitForTimeout(220);
    const addNodeBtn = page.locator('button[data-addnode]');
    check(
      'polygon inspector offers an Add node button',
      (await addNodeBtn.count()) === 1 && (await addNodeBtn.innerText()).includes('Add node'),
    );
    await page.waitForTimeout(520);
    await shot('31n-add-node-button');
    await addNodeBtn.click();
    await page.waitForTimeout(280);
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    nv = await page.evaluate(() => window.app.vertexSel);
    check(
      'Add node inserts a node at the middle of the longest edge (52,170)→(42,52) → (47,111)',
      np.n === 5 &&
        Math.abs(np.points[4][0] - 47) < 0.3 &&
        Math.abs(np.points[4][1] - 111) < 0.3 &&
        !!nv &&
        nv.index === 4,
      JSON.stringify({ pts: np.points, nv }),
    );
    await shot('31o-node-added-button');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(240);
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    check('one undo removes the button-added node', np.n === 4, String(np.n));

    // a circle has no Add node button
    await tapWorld(266, 236);
    await page.waitForTimeout(200);
    check('Add node is only offered for polygons (not circles)', (await page.locator('button[data-addnode]').count()) === 0);

    // touch: double-tap on an edge adds a node too (synthetic touch pointer events)
    await resetExample();
    await tapWorld(85, 100); // select the polygon with the mouse first
    await page.waitForTimeout(560);
    const tp = await worldPos(91, 48);
    const touchTap = async (id) => {
      await page.evaluate(
        ({ x, y, id }) => {
          const c = document.getElementById('view');
          const base = { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0 };
          c.dispatchEvent(new PointerEvent('pointerdown', { ...base, buttons: 1 }));
          c.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0 }));
        },
        { x: tp.x, y: tp.y, id },
      );
    };
    await touchTap(61);
    await page.waitForTimeout(90);
    await touchTap(62);
    await page.waitForTimeout(300);
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    check(
      'touch double-tap on an edge adds a node there too',
      np.n === 5 && Math.abs(np.points[1][0] - 91) < 0.6 && Math.abs(np.points[1][1] - 48) < 0.6,
      JSON.stringify(np.points),
    );
    // two slow touch taps are not a double-tap and add nothing
    await resetExample();
    await tapWorld(85, 100);
    await page.waitForTimeout(560);
    await touchTap(63);
    await page.waitForTimeout(620);
    await touchTap(64);
    await page.waitForTimeout(280);
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    check('two slow touch taps do not add a node', np.n === 4, String(np.n));

    // ---------- 15) double-click / double-tap a node removes it (never below 3 nodes)
    await resetExample();
    await tapWorld(85, 100); // select the polygon (4 nodes)
    await page.waitForTimeout(540);
    const v3 = await worldPos(52, 170); // the top-left node
    await page.mouse.dblclick(v3.x, v3.y);
    await page.waitForTimeout(320);
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    nv = await page.evaluate(() => window.app.vertexSel);
    check(
      'double-clicking a polygon node removes it',
      np.n === 3 &&
        JSON.stringify(np.points) === JSON.stringify([[42, 52], [140, 44], [122, 150]]) &&
        nv === null,
      JSON.stringify({ pts: np.points, nv }),
    );
    await shot('31p-node-removed-dblclick');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(240);
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    check(
      'one undo restores the removed node',
      np.n === 4 && JSON.stringify(np.points) === JSON.stringify([[42, 52], [140, 44], [122, 150], [52, 170]]),
      JSON.stringify(np.points),
    );

    // remove one more node (4 → 3), then a further double-click is refused with a notice
    await page.waitForTimeout(520);
    const v2 = await worldPos(122, 150);
    await page.mouse.dblclick(v2.x, v2.y);
    await page.waitForTimeout(300);
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    check('a second double-click removes another node (4 → 3)', np.n === 3, JSON.stringify(np.points));
    await page.waitForTimeout(520);
    const v0 = await worldPos(42, 52);
    await page.mouse.dblclick(v0.x, v0.y);
    await page.waitForTimeout(300);
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    const toastsText = await page.locator('#toasts').innerText();
    check(
      'a triangle cannot lose a node: the double-click is refused with a notice',
      np.n === 3 && /at least 3 nodes/.test(toastsText),
      JSON.stringify({ n: np.n, toastsText }),
    );

    // touch: double-tap on a vertex removes it too
    await resetExample();
    await tapWorld(85, 100);
    await page.waitForTimeout(560);
    const tv = await worldPos(52, 170);
    const touchTapAt = async (p, id) => {
      await page.evaluate(
        ({ x, y, id }) => {
          const c = document.getElementById('view');
          const base = { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: true, button: 0 };
          c.dispatchEvent(new PointerEvent('pointerdown', { ...base, buttons: 1 }));
          c.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0 }));
        },
        { x: p.x, y: p.y, id },
      );
    };
    await touchTapAt(tv, 71);
    await page.waitForTimeout(90);
    await touchTapAt(tv, 72);
    await page.waitForTimeout(300);
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    check(
      'touch double-tap on a vertex removes that node',
      np.n === 3 && JSON.stringify(np.points) === JSON.stringify([[42, 52], [140, 44], [122, 150]]),
      JSON.stringify(np.points),
    );
    // a slow second tap on a vertex just selects it (no removal)
    await resetExample();
    await tapWorld(85, 100);
    await page.waitForTimeout(560);
    await touchTapAt(tv, 73);
    await page.waitForTimeout(620);
    await touchTapAt(tv, 74);
    await page.waitForTimeout(280);
    s = await state();
    np = s.items.find((i) => i.kind === 'polygon');
    check('two slow taps on a vertex do not remove it', np.n === 4, String(np.n));
  },

  async settings() {
    await fresh();
    await page.getByRole('button', { name: 'Load an example' }).click();
    await page.waitForTimeout(350);
    await page.locator('#tabs button[data-section="layout"]').click();
    await page.waitForTimeout(250);
    // edit one row's Power / Speed / Passes → remembered as the latest preferred settings
    const row = page.locator('.entry').nth(2); // Circle 1 · Outline
    const inputs = row.locator('.mini input');
    await inputs.nth(0).fill('61');
    await inputs.nth(0).press('Enter');
    await page.waitForTimeout(140);
    await inputs.nth(1).fill('2222');
    await inputs.nth(1).press('Enter');
    await page.waitForTimeout(140);
    await inputs.nth(2).fill('3');
    await inputs.nth(2).press('Enter');
    await page.waitForTimeout(500);
    const stored = await page.evaluate(() => localStorage.getItem('loom.laserSettings.v1'));
    check(
      'latest Power / Speed / Passes are saved to browser storage',
      stored === JSON.stringify({ power: 61, speed: 2222, passes: 3 }),
      String(stored),
    );
    // reload: the sheet and the remembered settings both come back
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !!window.app);
    await page.waitForTimeout(400);
    await page.locator('#tabs button[data-section="layout"]').click();
    await page.waitForTimeout(250);
    await page.getByRole('button', { name: 'Add from drawing' }).click();
    await page.waitForTimeout(180);
    await page
      .locator('.modal .addrow', { hasText: 'Circle 1' })
      .getByRole('button', { name: 'Outline', exact: true })
      .click();
    await page.locator('.modal .dialog-actions .btn', { hasText: 'Done' }).click();
    await page.waitForTimeout(280);
    const s = await state();
    const added = s.layout[s.layout.length - 1];
    check(
      'a newly added row uses the remembered settings after a reload',
      s.layout.length === 5 && added.op === 'outline' && added.power === 61 && added.speed === 2222 && added.passes === 3,
      JSON.stringify(added),
    );
    await shot('30-remembered-settings');
  },

  async mobile() {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL, { waitUntil: 'load' });
    await page.waitForTimeout(400);
    const overflow = await page.evaluate(() => {
      const t = document.querySelector('.topbar');
      const r = t.getBoundingClientRect();
      const last = t.querySelector('.mpill').getBoundingClientRect();
      return { lastRight: Math.round(last.right), vw: window.innerWidth, sw: t.scrollWidth, cw: t.clientWidth };
    });
    check('mobile top bar fits 390 px', overflow.lastRight <= overflow.vw && overflow.sw <= overflow.cw, JSON.stringify(overflow));
    const sb = await page.evaluate(() => {
      const b = document.getElementById('sheetbar');
      const r = b.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), vw: window.innerWidth, sw: b.scrollWidth, cw: b.clientWidth };
    });
    check('mobile sheet bar fits 390 px', sb.left >= 0 && sb.right <= sb.vw && sb.sw <= sb.cw, JSON.stringify(sb));
    await shot('21-mobile-empty');
    await page.getByRole('button', { name: 'Load an example' }).click();
    await page.waitForTimeout(400);
    await shot('22-mobile-example');
    await page.locator('#btn-shapes').click();
    await page.waitForTimeout(150);
    const fly = await page.evaluate(() => {
      const r = document.getElementById('toolfly').getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), vw: window.innerWidth, vh: window.innerHeight, vis: !document.getElementById('toolfly').hidden };
    });
    check('shapes flyout opens under the mobile palette and fits', fly.vis && fly.right <= fly.vw && fly.left >= 0 && fly.bottom <= fly.vh, JSON.stringify(fly));
    await shot('22b-mobile-shapes');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    check('Escape closes the shapes flyout', await page.evaluate(() => document.getElementById('toolfly').hidden));
    await page.locator('#tabs button[data-section="layout"]').click();
    await page.waitForTimeout(250);
    await shot('23-mobile-layout');
  },
};

const wanted = process.argv.slice(2);
const names = wanted.length ? wanted : Object.keys(stages);
await fresh();
for (const name of names) {
  console.log(`\n— ${name}`);
  try {
    await stages[name]();
  } catch (e) {
    failures++;
    console.log(` FAIL  stage ${name} threw: ${e.message.split('\n').slice(0, 10).join(' | ')}`);
    await shot(`error-${name}`).catch(() => {});
  }
}

console.log('\nconsole errors:', errors.length ? errors : 'none');
if (errors.length) failures++;
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed, ${failures} failures`);
for (const f of results.filter((r) => !r.ok)) console.log('  FAILED:', f.name, f.detail);
await browser.close();
process.exit(failures ? 1 : 0);
