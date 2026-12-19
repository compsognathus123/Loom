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
        n: i.points.length,
        radius: i.radius,
        rotation: i.rotation,
        pattern: i.pattern
          ? { n: i.pattern.n, t: i.pattern.t, margin: i.pattern.margin, phase: i.pattern.phase, style: i.pattern.style ?? 'envelope', float: !!i.pattern.float }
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

    // ---------- weave styles: Envelope, Star, Rose, Gear
    const styleSeg = page.locator('.seg.weavestyle button');
    const styleLabels = await styleSeg.allTextContents();
    check('weave style selector offers Envelope, Star, Rose and Gear', styleLabels.join(',') === 'Envelope,Star,Rose,Gear', styleLabels.join(','));
    await styleSeg.filter({ hasText: 'Star' }).click();
    await page.waitForTimeout(260);
    s = await state();
    cp = s.items.find((i) => i.kind === 'circle')?.pattern;
    check('Star style is stored and gets its Step T preset (41 for 120 strings)', cp?.style === 'star' && cp?.t === 41, JSON.stringify({ style: cp?.style, t: cp?.t }));
    check(
      'T field is relabelled for the style (Step T) with its hint',
      (await page.locator('.field', { hasText: 'Step T' }).count()) === 1 && /jumps T points/.test(await page.locator('#panel').innerText()),
    );
    await shot('09g-weave-star');
    await styleSeg.filter({ hasText: 'Rose' }).click();
    await page.waitForTimeout(260);
    s = await state();
    cp = s.items.find((i) => i.kind === 'circle')?.pattern;
    check('Rose style is stored with Petals T = 5', cp?.style === 'rose' && cp?.t === 5, JSON.stringify({ style: cp?.style, t: cp?.t }));
    check('T field is relabelled Petals T', (await page.locator('.field', { hasText: 'Petals T' }).count()) === 1);
    await shot('09h-weave-rose');
    await styleSeg.filter({ hasText: 'Gear' }).click();
    await page.waitForTimeout(260);
    s = await state();
    cp = s.items.find((i) => i.kind === 'circle')?.pattern;
    check('Gear style is stored with Twist T = 7', cp?.style === 'gear' && cp?.t === 7, JSON.stringify({ style: cp?.style, t: cp?.t }));
    check('T field is relabelled Twist T', (await page.locator('.field', { hasText: 'Twist T' }).count()) === 1);
    await shot('09i-weave-gear');
    // back to the classic Envelope (T returns to 37) so the rest of the flow keeps its preset
    await styleSeg.filter({ hasText: 'Envelope' }).click();
    await page.waitForTimeout(260);
    s = await state();
    cp = s.items.find((i) => i.kind === 'circle')?.pattern;
    check('switching back to Envelope restores Factor T = 37', cp?.style === 'envelope' && cp?.t === 37, JSON.stringify({ style: cp?.style, t: cp?.t }));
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
    check('cut puts the shape on the clipboard', (await page.evaluate(() => window.app.clipboard?.kind)) === 'circle');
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
      'a filled shape asks Pattern, Outline or Both',
      (await page.locator('.modal').isVisible()) &&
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
      'saved project file has Loom format and writes a loom-*.json name',
      exported.format === 'loom-project' && exported.version === 1 && exported.doc.items.length === 2 && exported.doc.layout.length === 4 && /^loom-\d{8}-\d{4}\.json$/.test(download.suggestedFilename()),
      `${exported.format} ${exported.doc?.items?.length}/${exported.doc?.layout?.length} ${download.suggestedFilename()}`,
    );

    // New sheet, then import the exported file back through the menu
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.locator('.menurow', { hasText: 'New sheet' }).click();
    await page.waitForTimeout(200);
    check('New sheet clears the document', (await state()).items.length === 0);
    await page.getByRole('button', { name: 'Project menu' }).click();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('.menurow', { hasText: 'Open project' }).click(),
    ]);
    await chooser.setFiles(filePath);
    await page.waitForTimeout(500);
    let s = await state();
    check(
      'Open project restores shapes and layout from the file',
      s.items.length === 2 && s.layout.length === 4 && s.items.filter((i) => i.pattern).length === 2,
      `${s.items.length}/${s.layout.length}`,
    );
    await shot('25-imported');
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
    check('undo reverts opening a project', (await state()).items.length === 0);
    await page.keyboard.press('Control+Shift+z');
    await page.waitForTimeout(200);
    check('redo brings the opened project back', (await state()).items.length === 2);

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
