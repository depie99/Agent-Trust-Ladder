import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { startControlPlaneServer } from '../runtime/lib/control-plane-server.mjs';

// Shell-level responsive gate (2026-11-16 sweep): the overview task chain
// pinned the page at ~617px through a plain-1fr stacking trap plus a
// non-shrinkable queue pill, and the topbar squeezed its action buttons into
// vertical blobs below 720px. Every page must stay inside its viewport — in
// both directions, RTL included — at every sweep width.
//
// Issue #161 / PR #162 regression: the three-zone topbar grid sizes the search
// field and the action cluster against the viewport, but the sidebar eats up
// to 229px of it, so the same viewport width behaves differently depending on
// the sidebar state. A viewport media query cannot see that — only the main
// panel's own inline width can. The header sweep below opens Overview in
// en-US and fa-IR (overlap was previously observed around 725px in English and
// 740px in Persian) and walks 700–800 CSS px one pixel at a time with the
// sidebar expanded and collapsed (mobile navigation below its breakpoint). For
// every width it compares the bounding rectangles of the search field and each
// visible header action; at the center of any intersection it logs which
// control elementFromPoint() would receive the click, and requires the center
// of every control to hit that control or one of its descendants. The first
// failure per locale is captured with a screenshot and its revision, width,
// locale, sidebar state, and affected controls under .atl-evidence/responsive-shell/.
const revision = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atl-shell-responsive-'));
const scss = fs.readFileSync(new URL('../runtime/scss/_app.scss', import.meta.url), 'utf8');
assert.ok(scss.includes('.twocol{grid-template-columns:minmax(0,1fr)}'), 'twocol stacking must allow shrink below content (minmax(0,1fr))');
assert.ok(scss.includes('Narrow-viewport shell hardening'), 'topbar narrow-viewport hardening must be present');

const output = path.resolve('.atl-evidence/responsive-shell');
fs.mkdirSync(output, { recursive: true });
let browser, server;
const sizes = [[1920, 1080], [1366, 768], [1024, 768], [768, 900], [640, 900], [486, 860], [390, 844], [320, 700]];
const pages = ['overview', 'tasks', 'runs', 'queues', 'mytasks', 'usage'];
const SWEEP_WIDTHS = Array.from({ length: 101 }, (_, i) => 700 + i); // 700..800 inclusive, one pixel at a time
const SWEEP_HEIGHT = 620;
const CRUMB_ROW_LIMIT = 30; // a taller crumb row means the label wrapped onto a second line

try {
  const running = await startControlPlaneServer(root);
  server = running.server;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'fa-IR', colorScheme: 'dark' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // The client scopes its storage keys with the server-injected project key
  // (data-atl-project-key), which varies per state root, so the locale rides
  // in on the ?lang= parameter instead — it wins over the saved preference
  // for that load and persists (#155).
  await page.goto(`${running.url}?lang=fa-IR`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  let checked = 0;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    for (const id of pages) {
      const btn = page.locator(`[data-page="${id}"]:visible`).first();
      if (!(await btn.count())) continue;
      await btn.click({ timeout: 6000, force: true });
      await page.waitForTimeout(400);
      const layout = await page.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth - Math.max(document.documentElement.clientWidth, window.innerWidth),
        rtl: document.documentElement.dir === 'rtl',
        newBtn: (() => { const b = document.querySelector('#newBtn'); if (!b) return null; const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })(),
      }));
      assert.ok(layout.overflowX <= 2, `${width}px ${id} has no horizontal overflow (delta ${layout.overflowX})`);
      if (layout.newBtn && width <= 486) assert.ok(layout.newBtn.h < 60, `${width}px keeps the New task button single-line (h=${layout.newBtn.h})`);
      checked++;
    }
  }
  assert.ok(checked >= 40, `sweep must cover the page/width matrix (${checked} checked)`);
  assert.deepEqual(errors, [], 'no client page errors during the sweep');
  if (sizes.some(([width]) => width <= 390)) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(output, 'shell-390.png'), fullPage: false });
  }
  await context.close();

  // ---- Header hit-test sweep (issue #161 regression): 700-800px, one pixel
  // at a time, both locales, sidebar expanded/collapsed/mobile-nav. ----
  const report = { revision, height: SWEEP_HEIGHT, sweep: `${SWEEP_WIDTHS[0]}-${SWEEP_WIDTHS[SWEEP_WIDTHS.length - 1]}`, locales: {} };
  for (const locale of ['en-US', 'fa-IR']) {
    const expectedDir = locale === 'fa-IR' ? 'rtl' : 'ltr';
    const localeContext = await browser.newContext({ viewport: { width: 1280, height: SWEEP_HEIGHT } });
    const sweepPage = await localeContext.newPage();
    const sweepErrors = [];
    sweepPage.on('pageerror', (error) => sweepErrors.push(error.message));
    await sweepPage.goto(`${running.url}?lang=${locale}`, { waitUntil: 'domcontentloaded' });
    // i18n applies shortly after domcontentloaded; wait for the direction to
    // flip before trusting any geometry, then let the fonts finish.
    await sweepPage.waitForFunction(dir => document.documentElement.dir === dir, expectedDir, { timeout: 15000 });
    await sweepPage.evaluate(() => document.fonts.ready);
    const settle = () => sweepPage.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await settle();

    const failures = [];
    let captured = false;
    const measureHeader = () => sweepPage.evaluate(limits => {
        const visible = (el) => {
          if (!el) return false;
          const style = getComputedStyle(el);
          return style.display !== 'none' && style.visibility !== 'hidden';
        };
        const rectOf = (el) => {
          const r = el.getBoundingClientRect();
          return { x: +r.x.toFixed(1), y: +r.y.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) };
        };
        const nameOf = (el) => el.id || el.getAttribute('aria-label') || (el.textContent || '').trim().slice(0, 24);
        const topbar = document.querySelector('.topbar');
        const search = document.querySelector('#searchBtn');
        const actionsRow = document.querySelector('.topbar .row:last-child');
        const crumbRow = document.querySelector('.topbar .row:first-child');
        const controls = [search, ...(actionsRow ? [...actionsRow.querySelectorAll('button')] : [])].filter(visible).map((el) => {
          const rect = rectOf(el);
          const cx = rect.x + rect.width / 2;
          const cy = rect.y + rect.height / 2;
          const at = document.elementFromPoint(cx, cy);
          return {
            name: nameOf(el), rect,
            center: [+cx.toFixed(1), +cy.toFixed(1)],
            receives: at ? `${at.tagName.toLowerCase()}${at.id ? '#' + at.id : ''}` : null,
            hitsSelf: !!(at && (at === el || el.contains(at))),
          };
        });
        const intersects = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
        const intersections = [];
        for (let i = 0; i < controls.length; i++) {
          for (let j = i + 1; j < controls.length; j++) {
            if (intersects(controls[i].rect, controls[j].rect)) intersections.push([controls[i].name, controls[j].name]);
          }
        }
        const crumb = crumbRow && visible(crumbRow) ? rectOf(crumbRow) : null;
        const mobileNav = (() => {
          const nav = document.querySelector('#mobile');
          if (!nav || getComputedStyle(nav).display === 'none') return null;
          return { buttons: nav.querySelectorAll('button').length };
        })();
        return {
          controls, intersections, crumb,
          crumbWrapped: !!crumb && crumb.height > limits.crumbRow,
          pageOverflow: document.documentElement.scrollWidth,
          topbarHeight: topbar ? rectOf(topbar).height : null,
          mobileNav,
        };
      }, { crumbRow: CRUMB_ROW_LIMIT });
    const check = async (width, state) => {
      await sweepPage.setViewportSize({ width, height: SWEEP_HEIGHT });
      await settle();
      const measure = await measureHeader();

      const problems = [];
      for (const control of measure.controls) {
        if (!control.hitsSelf) problems.push(`click at the center of ${control.name} would land on ${control.receives} instead`);
      }
      for (const [a, b] of measure.intersections) problems.push(`${a} and ${b} intersect (centers resolve per control above)`);
      if (measure.crumbWrapped) problems.push(`breadcrumb row wrapped to ${measure.crumb.height}px tall`);
      if (measure.pageOverflow > width + 2) problems.push(`document overflows horizontally: ${measure.pageOverflow} > ${width + 2}`);
      if (state === 'mobile' && (!measure.mobileNav || measure.mobileNav.buttons < 1)) problems.push(`mobile navigation missing or empty (${JSON.stringify(measure.mobileNav)})`);
      if (problems.length) {
        const failure = { width, state, locale, problems, controls: measure.controls, intersections: measure.intersections, pageOverflow: measure.pageOverflow, topbarHeight: measure.topbarHeight };
        failures.push(failure);
        if (!captured) {
          captured = true;
          const stem = path.join(output, `shell-fail-${locale}-${state}-${width}`);
          await sweepPage.screenshot({ path: `${stem}.png`, fullPage: false });
          failure.screenshot = `${stem}.png`;
        }
      }
    };

    const sidebarWidths = SWEEP_WIDTHS.filter(width => width > 720);
    const mobileWidths = SWEEP_WIDTHS.filter(width => width <= 720);
    for (const state of ['expanded', 'collapsed']) {
      await sweepPage.evaluate(want => {
        const collapsed = document.documentElement.classList.contains('side-collapsed');
        if (want === 'collapsed' ? !collapsed : collapsed) document.getElementById('sideToggle').click();
      }, state);
      await sweepPage.waitForTimeout(280); // the sidebar animates its width over 160ms
      for (const width of sidebarWidths) await check(width, state);
    }
    for (const width of mobileWidths) await check(width, 'mobile');

    // ---- Container threshold: one pixel below, exactly at, one above. The
    // threshold is read back from the shipped stylesheet so this probe follows
    // the CSS instead of hard-coding it, and the panel width is steered
    // directly (viewport = panel + sidebar + chrome) with the sidebar expanded
    // — the tight case, where a viewport media query desynchronizes. ----
    const threshold = await sweepPage.evaluate(() => {
      for (const sheet of document.styleSheets) {
        let rules; try { rules = sheet.cssRules; } catch { continue; }
        for (const rule of rules) {
          if (rule.containerName && String(rule.containerName).includes('cp-shell')) {
            const match = /min-width:\s*(\d+(?:\.\d+)?)px/.exec(rule.conditionText || '');
            if (match) return Number(match[1]);
          }
        }
      }
      return null;
    });
    assert.ok(threshold, 'cp-shell container query present in the shipped stylesheet');
    // container-type implies layout containment, which re-anchors position:fixed
    // descendants; only the header region may carry it — .main grows past 100vh
    // on long pages and must keep the pending-updates pill at the viewport edge.
    const containment = await sweepPage.evaluate(() => ({
      main: getComputedStyle(document.querySelector('.main')).containerType,
      anchor: getComputedStyle(document.querySelector('.topbar-anchor')).containerType,
    }));
    assert.equal(containment.main, 'normal', `.main must stay a non-container (got ${containment.main}) so fixed overlays keep viewport anchoring`);
    assert.equal(containment.anchor, 'inline-size', `.topbar-anchor must be the cp-shell container (got ${containment.anchor})`);
    const setContainerWidth = async (target) => {
      const frame = await sweepPage.evaluate(() => {
        const main = document.querySelector('.main').getBoundingClientRect();
        const sidebar = document.querySelector('.sidebar');
        const sidebarWidth = sidebar && getComputedStyle(sidebar).display !== 'none' ? sidebar.getBoundingClientRect().width : 0;
        return { viewport: innerWidth, main: main.width, sidebarWidth };
      });
      const chrome = frame.viewport - frame.main;
      let width = Math.round(target + frame.sidebarWidth + chrome);
      await sweepPage.setViewportSize({ width, height: SWEEP_HEIGHT });
      await settle();
      let actual = await sweepPage.evaluate(() => Math.round(document.querySelector('.main').getBoundingClientRect().width));
      if (actual !== target) {
        width += target - actual;
        await sweepPage.setViewportSize({ width, height: SWEEP_HEIGHT });
        await settle();
        actual = await sweepPage.evaluate(() => Math.round(document.querySelector('.main').getBoundingClientRect().width));
      }
      return actual;
    };
    await sweepPage.evaluate(want => {
      const collapsed = document.documentElement.classList.contains('side-collapsed');
      if (want === 'collapsed' ? !collapsed : collapsed) document.getElementById('sideToggle').click();
    }, 'expanded');
    await sweepPage.waitForTimeout(280);
    const thresholdResults = [];
    for (const [label, delta] of [['below', -1], ['at', 0], ['above', 1]]) {
      const target = threshold + delta;
      const actual = await setContainerWidth(target);
      const viewport = (await sweepPage.viewportSize()).width;
      const probe = await sweepPage.evaluate(() => {
        const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
        const topbar = document.querySelector('.topbar');
        const search = document.querySelector('#searchBtn');
        const actionsRow = document.querySelector('.topbar .row:last-child');
        const searchRect = search ? rectOf(search) : null;
        const actionsRect = actionsRow ? rectOf(actionsRow) : null;
        const sameRow = !!searchRect && !!actionsRect && searchRect.y < actionsRect.y + actionsRect.height && actionsRect.y < searchRect.y + searchRect.height;
        const hit = (el) => {
          if (!el) return true;
          const r = el.getBoundingClientRect();
          const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return !!at && (at === el || el.contains(at));
        };
        return {
          display: topbar ? getComputedStyle(topbar).display : null,
          sameRow,
          searchHits: hit(search),
          actionsHit: actionsRow ? [...actionsRow.querySelectorAll('button')].map(hit).every(Boolean) : true,
          overflow: document.documentElement.scrollWidth,
          viewport: innerWidth,
        };
      });
      const problems = [];
      if (label === 'below' && (probe.display !== 'flex' || probe.sameRow)) problems.push(`expected the wrapped header below the threshold (display ${probe.display}, sameRow ${probe.sameRow})`);
      if (label !== 'below' && (probe.display !== 'grid' || !probe.sameRow)) problems.push(`expected the single-row grid at or above the threshold (display ${probe.display}, sameRow ${probe.sameRow})`);
      if (!probe.searchHits || !probe.actionsHit) problems.push('a header control fails its center hit-test');
      if (probe.overflow > probe.viewport + 2) problems.push(`document overflows horizontally: ${probe.overflow} > ${probe.viewport + 2}`);
      thresholdResults.push({ label, target, actual, ...probe, problems });
    }
    const brokenThresholds = thresholdResults.filter(r => r.problems.length);
    assert.deepEqual(brokenThresholds, [], `${locale}: container threshold probe failures at ${threshold}: ${JSON.stringify(brokenThresholds)}`);

    // ---- Search and language operate by pointer AND keyboard at a compact
    // and a wide size, and the nine Overview lifecycle chips stay single-line
    // and inside the panel. The locale toggle reloads the page (#160), so the
    // second leg flips back and the direction is re-verified each time. ----
    const interactions = [];
    for (const [label, width, height] of [['compact', 390, 800], ['wide', 1280, SWEEP_HEIGHT]]) {
      await sweepPage.setViewportSize({ width, height });
      await settle();
      await sweepPage.evaluate(() => {
        const nav = [...document.querySelectorAll('[data-page="overview"]')].find(el => el.getClientRects().length);
        if (nav) nav.click();
      });
      await sweepPage.waitForTimeout(350);
      const chips = await sweepPage.evaluate(() => [...document.querySelectorAll('.step')].map(el => {
        const r = el.getBoundingClientRect();
        return { text: (el.textContent || '').trim(), height: +r.height.toFixed(1), inside: r.left >= -1 && r.right <= innerWidth + 1 };
      }));
      const chipProblems = [];
      if (chips.length !== 9) chipProblems.push(`expected nine Overview lifecycle chips, got ${chips.length}`);
      for (const chip of chips) {
        // a single-line chip is ~37px tall (9px padding, 17px line, borders);
        // the #161 defect wrapped labels mid-phrase, pushing a chip past ~54px
        if (chip.height > 44) chipProblems.push(`chip "${chip.text}" wrapped (${chip.height}px tall)`);
        if (!chip.inside) chipProblems.push(`chip "${chip.text}" leaves the panel`);
      }
      await sweepPage.evaluate(() => document.getElementById('searchBtn').click());
      await sweepPage.waitForTimeout(120);
      const palettePointer = await sweepPage.locator('#paletteQ').isVisible();
      await sweepPage.keyboard.press('Escape');
      await sweepPage.keyboard.press('Control+k');
      await sweepPage.waitForTimeout(120);
      const paletteKeyboard = await sweepPage.locator('#paletteQ').isVisible();
      await sweepPage.keyboard.press('Escape');
      const otherDir = expectedDir === 'rtl' ? 'ltr' : 'rtl';
      await sweepPage.evaluate(() => document.getElementById('localeBtn').click());
      await sweepPage.waitForFunction(dir => document.documentElement.dir === dir, otherDir, { timeout: 15000 });
      await sweepPage.evaluate(() => document.getElementById('localeBtn').focus());
      await sweepPage.keyboard.press('Enter');
      await sweepPage.waitForFunction(dir => document.documentElement.dir === dir, expectedDir, { timeout: 15000 });
      interactions.push({ label, width, chipProblems, palettePointer, paletteKeyboard });
      assert.deepEqual(chipProblems, [], `${locale} ${label}: ${chipProblems.join('; ')}`);
      assert.ok(palettePointer, `${locale} ${label}: the command palette opens by pointer`);
      assert.ok(paletteKeyboard, `${locale} ${label}: the command palette opens by Ctrl K`);
    }
    assert.deepEqual(sweepErrors, [], `${locale}: no page errors during the header sweep`);
    await localeContext.close();
    report.locales[locale] = {
      expectedDir,
      failingWidths: [...new Set(failures.map(f => f.width))],
      byState: failures.reduce((acc, f) => { (acc[f.state] ||= []).push(f.width); return acc; }, {}),
      firstFailure: failures[0] || null,
      threshold: { value: threshold, results: thresholdResults },
      interactions,
    };
  }
  fs.writeFileSync(path.join(output, 'shell-responsive-report.json'), JSON.stringify(report, null, 2));
  const broken = Object.entries(report.locales).filter(([, r]) => r.failingWidths.length);
  if (broken.length) {
    const summary = broken.map(([locale, r]) => `${locale}: failures at ${r.failingWidths.join(', ')}px (first: ${r.firstFailure.state}@${r.firstFailure.width} — ${r.firstFailure.problems.join('; ')})`).join(' | ');
    assert.fail(`shell header defects on ${revision}: ${summary}`);
  }
  const thresholds = Object.values(report.locales).map(r => `${r.threshold.value}px`).join(', ');
  console.log(`PASS: Shell responsive — ${checked} page/width combos, no overflow, RTL included, buttons whole; header hit-testing clean at 700-800px in en-US and fa-IR (expanded, collapsed, mobile nav), no crumb wrap; container thresholds (${thresholds}) hold one pixel below/at/above; palette and locale operate by pointer and keyboard at compact and wide; nine Overview chips stay single-line, on ${revision}`);
} finally {
  try { await browser?.close(); } catch { /* already closed */ }
  try { await server?.close(); } catch { /* fixture server exit */ }
  fs.rmSync(root, { recursive: true, force: true });
}
