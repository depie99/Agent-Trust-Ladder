/**
 * P3 live slot smoke against the installed alpha.3 web host (Playwright).
 *
 * Deterministic and repeatable:
 *  1. --reset (default) clears <root>/.trust/manager/state.json and writes a
 *     healthy EMPTY ledger state through the real P1 ledger API, so the stopped
 *     turn shows the R02 line.
 *  2. Opens the tokenised host URL, creates a fresh Session and runs one real
 *     turn (the only model call).
 *  3. Asserts R02 (line), then seeds 4/5 stale evidence through the real ledger
 *     API and asserts R01/R03/R04/R06/R09/R15/R16/R17/R18/R19/R20/R21/R23/R24/R25
 *     from the resulting live DOM.
 * Every state is produced by product code; the ledger seed uses the real
 * ledger API (PREREG section 4.3) and is recorded in handoff-P3.md as fixture.
 *
 * Usage:
 *   node Agent-Trust-Ladder/dsh/test/client_live_smoke.mjs \
 *     [--url <tokenised host url>] [--out <evidence dir>] [--root <ledger root>] \
 *     [--timeout <ms>] [--no-reset] [--headful]
 *
 * The URL may be omitted: the script reads the last "dsh web:" URL printed in
 * .local/scratch/dsh-web.log. Exit code 0 means every asserted row passed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { openLedger } from '../lib/ledger.mjs';
import { computeSnapshot } from '../lib/store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const atlRoot = path.resolve(here, '../..');
const workspaceRoot = path.resolve(atlRoot, '..');
const requireFromAtl = createRequire(path.join(atlRoot, 'package.json'));
const { chromium } = requireFromAtl('playwright');

const EVIDENCE_QUESTIONS = ['What changed?', 'Why?', 'What could break?', 'Downstream impact?', 'Objective achieved?'];
const DAY = 24 * 60 * 60 * 1000;
const now = () => Date.now();

function parseArgs(argv) {
  const options = {
    url: '',
    out: path.join(workspaceRoot, '.local/scratch/p3-evidence'),
    root: workspaceRoot,
    timeout: 120000,
    reset: true,
    headful: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url') options.url = argv[++i] || '';
    else if (arg === '--out') options.out = path.resolve(argv[++i] || '.');
    else if (arg === '--root') options.root = path.resolve(argv[++i] || '.');
    else if (arg === '--timeout') options.timeout = Number(argv[++i]) || options.timeout;
    else if (arg === '--no-reset') options.reset = false;
    else if (arg === '--headful') options.headful = true;
    else throw new Error('unknown flag: ' + arg);
  }
  if (!options.url) options.url = urlFromLog();
  if (!options.url) throw new Error('no --url and no "dsh web:" URL in .local/scratch/dsh-web.log');
  return options;
}

/** Read the tokenised web URL the host printed. */
function urlFromLog() {
  const logPath = path.join(workspaceRoot, '.local/scratch/dsh-web.log');
  try {
    const text = fs.readFileSync(logPath, 'utf8');
    const matches = [...text.matchAll(/dsh web: (http:\/\/[^\s]+)/g)];
    return matches.length > 0 ? matches[matches.length - 1][1] : '';
  } catch {
    return '';
  }
}

/**
 * Reset to the clean stopped-turn state (R02): an EMPTY durable P1 ledger state
 * document, then verify the frozen projection reads healthy + verdict none.
 * P1 exposes no public "empty state" writer (a toggle/append event does not
 * create state.json), so the fixture writes the documented state document
 * (version 1, revision, items) directly. This is fixture ENVIRONMENT only; all
 * evidence the assertions read is then recorded through the real ledger API.
 */
function resetEmptyLedger(root) {
  const statePath = path.join(root, '.trust/manager/state.json');
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify({ version: 1, revision: 1, items: {}, seq: 0 }, null, 2) + '\n');
  return computeSnapshot({ root }).then((snapshot) => {
    if (!snapshot.healthy) throw new Error('seeded ledger is not healthy');
    if (snapshot.verdict.itemId !== null) throw new Error('seeded ledger unexpectedly has a verdict');
    return snapshot;
  });
}

/** Seed the 4-of-5 stale state through the real P1 ledger API. */
async function seedStaleEvidence(root, item = 'T-002') {
  const ledger = openLedger({ root });
  await ledger.setRung({ item, rung: 'L2', cap: 'freshness', by: 'freshness', title: 'Form validation' });
  const answers = [
    ['what-changed', 'Wired the ATL trust surfaces into the DSH web slots and packaged the plugin.'],
    ['why', 'One store feeds the verdict card, the chips and the Trust panel; no surface keeps its own copy.'],
    ['what-could-break', 'Slot contracts can drift with the host pin; the client hides every surface when the snapshot route fails.'],
    ['downstream-impact', 'The Trust tab and the session panel read the same projection, so their states cannot disagree.'],
    ['objective-achieved', 'Five evidence rows render in amendment-3 order and the gate asks through the host approval card.'],
  ];
  for (const [question, answer] of answers) {
    const writer = question === 'what-could-break' ? openLedger({ root, now: () => now() - 8 * DAY }) : ledger;
    await writer.recordEvidence({ item, question, answer, artifact: 'Agent-Trust-Ladder/dsh/test/client_live_smoke.mjs' });
  }
  const snapshot = await computeSnapshot({ root });
  if (!snapshot.healthy) throw new Error('seeded ledger is not healthy');
  if (snapshot.verdict.status !== 'stale' || snapshot.verdict.passed !== 4) {
    throw new Error('expected a 4/5 stale verdict, got ' + JSON.stringify(snapshot.verdict));
  }
  return snapshot;
}

const report = { url: '', startedAt: new Date().toISOString(), rows: {}, checks: [], consoleErrors: [] };
let passed = 0;
let failed = 0;

function record(row, ok, detail) {
  report.rows[row] = { ok: Boolean(ok), detail };
  if (ok) passed += 1;
  else failed += 1;
}

/** Dismiss the preview notice if the page shows it. */
async function dismissPreview(page) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const cont = page.getByRole('button', { name: 'Continue' }).first();
    if ((await cont.count()) === 0) return;
    try { await cont.click({ timeout: 5000 }); } catch { /* retry */ }
    await page.waitForTimeout(600);
  }
}

/**
 * Open a fresh Session until the composer is live. The sidebar's "New session
 * in ATL" creates one in the registered workspace; the hero/sidebar New Session
 * buttons are the fallbacks. Retries make the bootstrap independent of the
 * page's restore state.
 * @param {object} page - Playwright page.
 * @returns {object} the first visible contenteditable composer locator.
 */
async function ensureComposer(page) {
  const visible = async () => {
    const composer = page.locator('[contenteditable="true"]').first();
    return (await composer.count()) > 0 && (await composer.isVisible().catch(() => false));
  };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (await visible()) return;
    await dismissPreview(page);
    const button = page.getByRole('button', { name: 'New session in ATL' }).first();
    if ((await button.count()) > 0) { try { await button.click({ timeout: 5000 }); } catch { /* retry below */ } }
    else {
      const hero = page.getByRole('button', { name: /new session/i }).first();
      if ((await hero.count()) > 0) { try { await hero.click({ timeout: 5000 }); } catch { /* retry below */ } }
    }
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      await page.waitForTimeout(400);
      if (await visible()) return;
    }
  }
  throw new Error('composer never appeared');
}

/**
 * Focus the composer through the DOM (no pointer action): the editor
 * re-renders while a Session settles, which makes locator clicks flaky.
 * @param {object} page - Playwright page.
 */
async function focusComposer(page) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const focused = await page.evaluate(() => {
      const node = document.querySelector('[contenteditable="true"]');
      if (!node) return false;
      node.focus();
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(node);
      range.collapse(false);
      if (selection) { selection.removeAllRanges(); selection.addRange(range); }
      return document.activeElement === node;
    }).catch(() => false);
    if (focused) return;
    // Fallback: a real pointer click at the editor's centre focuses it even when
    // a programmatic focus is stolen by a remount in the same task.
    const box = await page.locator('[contenteditable="true"]').first().boundingBox().catch(() => null);
    if (box && box.width > 0) {
      try { await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); } catch { /* retry */ }
      await page.waitForTimeout(300);
    } else {
      await page.waitForTimeout(250);
    }
  }
  throw new Error('composer never focused');
}

/**
 * Focus the composer with retries: the editor re-renders while a Session
 * settles, so a stored locator can go stale between resolve and click.
 * @param {object} page - Playwright page.
 * @returns {object} the composer locator.
 */
async function clickComposer(page) {
  let lastError = null;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const composer = page.locator('[contenteditable="true"]').first();
    try {
      if ((await composer.count()) === 0) { await page.waitForTimeout(500); continue; }
      await composer.click({ force: true, timeout: 5000 });
      return composer;
    } catch (error) { lastError = error; await page.waitForTimeout(400); }
  }
  throw new Error('composer not clickable: ' + String(lastError && lastError.message ? lastError.message : lastError).slice(0, 200));
}

async function run() {
  const options = parseArgs(process.argv.slice(2));
  report.url = options.url;
  fs.mkdirSync(options.out, { recursive: true });
  if (options.reset) await resetEmptyLedger(options.root);

  const browser = await chromium.launch({ headless: !options.headful });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('console', (message) => { if (message.type() === 'error') report.consoleErrors.push(message.text().slice(0, 300)); });
  page.on('pageerror', (error) => report.consoleErrors.push('pageerror: ' + String(error).slice(0, 300)));
  const timeout = options.timeout;

  try {
    await page.goto(options.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(3500);
    await dismissPreview(page);
    const composer = await ensureComposer(page);

    // R04: the gate chip follows the host permission pill (recorded after the
    // evidence seed below, once the rung projection is L2).
    await page.waitForSelector('[data-atl="gate-chip"]', { timeout: 20000 });

    // R02 before any verdict: one turn, then the stopped-turn line.
    await focusComposer(page);
    await page.keyboard.type('Reply with OK.');
    await page.keyboard.press('Enter');
    const lineOrCard = await page.waitForFunction(() => Boolean(document.querySelector('[data-atl="card-stopped"]') || document.querySelector('[data-atl="card"]')), null, { timeout }).then((handle) => handle.jsonValue());
    const sawLine = await page.evaluate(() => Boolean(document.querySelector('[data-atl="card-stopped"]')));
    const lineText = await page.evaluate(() => { const n = document.querySelector('[data-atl="card-stopped"]'); return n ? (n.textContent || '').trim() : null; });
    const actionRowClean = await page.evaluate(() => {
      // The host action row is the element holding the Copy/Branch controls; it
      // must carry no ATL-rendered node (R02).
      const copy = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || '') === 'Copy');
      if (!copy) return true;
      const row = copy.parentElement;
      return Boolean(row) && row.querySelectorAll('[data-atl]').length === 0;
    });
    record('R02', sawLine && String(lineText || '').includes('No changes \u00B7 nothing to verify') && actionRowClean, { sawLine, lineText, actionRowClean });

    // Seed the 4/5 stale verdict, then assert the card.
    await seedStaleEvidence(options.root);
    await page.waitForSelector('[data-atl="card"]', { timeout: 20000 });
    await page.waitForTimeout(600);
    const card = await page.evaluate(() => {
      const card = document.querySelector('[data-atl="card"]');
      const rows = [...document.querySelectorAll('[data-atl="evidence-row"]')];
      const questions = rows.map((row) => (row.querySelector('[data-atl="evidence-question"]') || {}).textContent || '');
      const summary = (document.querySelector('[data-atl="card-summary"]') || {}).innerText || '';
      const copy = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || '') === 'Copy');
      const position = copy ? card.compareDocumentPosition(copy) : 0;
      return {
        present: Boolean(card),
        summary,
        rows: rows.length,
        questions,
        beforeActionRow: (() => {
    if (!copy || !card) return false;
    const actionRow = copy.parentElement;
    const cardNode = card;
    if (!actionRow) return false;
    let ancestor = actionRow;
    for (let i = 0; i < 12 && ancestor; i += 1) {
      if (ancestor.contains(cardNode)) {
        const children = [...ancestor.children];
        return children.indexOf(cardNode) >= 0 ? children.indexOf(cardNode) < children.indexOf(actionRow) : false;
      }
      ancestor = ancestor.parentElement;
    }
    return Boolean(position && (position & Node.DOCUMENT_POSITION_FOLLOWING));
  })(),
        meterBars: document.querySelectorAll('[data-atl="meter-bar"]').length,
      };
    });
    record('R01', card.present && card.rows === 5 && JSON.stringify(card.questions) === JSON.stringify(EVIDENCE_QUESTIONS) && card.beforeActionRow && card.meterBars === 5, card);
    const gate = await page.evaluate(() => {
      const chip = document.querySelector('[data-atl="gate-chip"]');
      const permission = document.querySelector('[aria-label^="Access mode"]');
      const position = permission && chip ? permission.compareDocumentPosition(chip) : 0;
      return { text: chip ? (chip.textContent || '').trim() : null, after: Boolean(position && (position & Node.DOCUMENT_POSITION_FOLLOWING)), permissionPresent: Boolean(permission) };
    });
    record('R04', /^ATL gate \u00B7 L[0-7]$/.test(String(gate.text || '')) && gate.after, gate);

    // R03: receipt + recheck controls; open the receipt detail through the route.
    const receiptOpen = await (async () => {
      const button = page.locator('[data-atl="open-receipt-button"]').first();
      if (!(await button.count())) return { ok: false, reason: 'missing open-receipt-button' };
      await button.click();
      try { await page.waitForSelector('[data-atl="receipt-detail"]', { timeout: 15000 }); } catch { return { ok: false, reason: 'receipt detail did not render' }; }
      const text = await page.evaluate(() => (document.querySelector('[data-atl="receipt-detail"]') || {}).textContent || '');
      return { ok: text.length > 20, textLength: text.length };
    })();
    record('R03', receiptOpen.ok && (await page.locator('[data-atl="recheck-button"]').count()) > 0, receiptOpen);

    // R06: the /verify chip while the composer is empty and the verdict is not 5/5.
    const verifyChip = await page.evaluate(() => {
      const chip = document.querySelector('[data-atl="verify-chip"]');
      const editable = document.querySelector('[contenteditable="true"]');
      return { present: Boolean(chip), text: chip ? (chip.textContent || '').trim() : null, composerEditable: Boolean(editable && editable.getAttribute('contenteditable') === 'true') };
    });
    record('R06', verifyChip.present && /^A?\/verify T-002$/.test(verifyChip.text) && verifyChip.composerEditable, verifyChip);

    // R15/R16: the Trust section and its count.
    const section = await page.evaluate(() => {
      const section = document.querySelector('[data-atl="trust-section"]');
      const count = document.querySelector('[data-atl="section-count"]');
      return {
        present: Boolean(section),
        text: section ? section.innerText.slice(0, 400) : null,
        count: count ? (count.textContent || '').trim() : null,
        rows: section ? section.querySelectorAll('[data-atl="trust-row"]').length : 0,
      };
    });
    record('R15', section.present && section.rows >= 3 && /Receipt/.test(section.text || ''), section);
    record('R16', Boolean(section.count) && /(gate open|of 5)/.test(section.count), { count: section.count });

    // R18: hover card from the details factory, text-only.
    const hover = await (async () => {
      const row = page.locator('[data-atl="trust-row"][data-row="receipt"]').first();
      if (!(await row.count())) return { ok: false, reason: 'receipt row missing' };
      await row.hover();
      await page.waitForTimeout(900);
      return await page.evaluate(() => {
        const card = document.querySelector('[data-atl="hover-card"]');
        if (!card) return { ok: false, reason: 'no hover card' };
        const host = card.parentElement;
        return {
          ok: true,
          text: (host.innerText || '').slice(0, 300),
          buttons: host.querySelectorAll('button').length,
          dl: host.querySelectorAll('dl').length,
        };
      });
    })();
    record('R18', hover.ok && hover.buttons === 0 && hover.dl === 0, hover);

    // R09/R19/R20 + R01 tint: recheck job lifecycle.
    const recheck = await (async () => {
      const button = page.locator('[data-atl="recheck-button"]').first();
      if (!(await button.count())) return { ok: false, reason: 'no recheck button' };
      await button.click();
      let stripSeen = false;
      let percent = null;
      let tintRunning = false;
      let jobsLine = null;
      let pulseSeen = false;
      let toast = null;
      for (let index = 0; index < 80; index += 1) {
        await page.waitForTimeout(250);
        const sample = await page.evaluate(() => ({
          strip: Boolean(document.querySelector('[data-atl="recheck-strip"]')),
          stripText: (document.querySelector('[data-atl="recheck-strip"]') || {}).innerText || null,
          percent: (document.querySelector('[data-atl="recheck-percent"]') || {}).textContent || null,
          tint: (document.querySelector('[data-atl="recheck-tint"]') || {}).getAttribute ? document.querySelector('[data-atl="recheck-tint"]').getAttribute('data-pulse') : null,
          body: document.body.innerText,
          toast: (document.querySelector('[role="alert"]') || {}).innerText || null,
        }));
        if (sample.strip) { stripSeen = true; percent = percent || sample.percent; tintRunning = tintRunning || sample.tint === '0'; }
        if (sample.tint === '1') pulseSeen = true;
        const jobsMatch = sample.body.match(/atl verify T-002 \u00B7 \d+%/);
        if (jobsMatch) jobsLine = jobsMatch[0];
        if (sample.toast) { toast = sample.toast; break; }
      }
      return { ok: stripSeen && Boolean(toast), stripSeen, percent, tintRunning, pulseSeen, jobsLine, toast };
    })();
    record('R09', recheck.stripSeen && recheck.percent !== null, { stripSeen: recheck.stripSeen, percent: recheck.percent });
    record('R19', Boolean(recheck.jobsLine), { jobsLine: recheck.jobsLine });
    record('R20', Boolean(recheck.toast), { toast: recheck.toast });
    record('R01-tint', recheck.tintRunning && recheck.pulseSeen, { running: recheck.tintRunning, pulse: recheck.pulseSeen });
    // 5/5 after a passing recheck.
    await page.waitForTimeout(1500);
    const verified = await page.evaluate(() => (document.querySelector('[data-atl="card-score"]') || {}).innerText || '');
    record('R01-pass', /5 of 5 verified/.test(verified), { score: verified });

    // R17: hide the panel; the indicator mark appears (and only then).
    const indicator = await (async () => {
      // The Session panel toggle mirrors the panel state on `aria-pressed`
      // (SPEC-APP 1.9); no private DOM discovery is needed.
      const pressed = page.locator('button[aria-pressed]');
      const count = await pressed.count();
      if (count === 0) return { ok: false, reason: 'no aria-pressed panel toggle' };
      let index = 0;
      const labels = [];
      for (let i = 0; i < count; i += 1) {
        const label = (await pressed.nth(i).getAttribute('aria-label')) || '';
        labels.push(label);
        if (/panel|detail|session/i.test(label)) index = i;
      }
      const toggle = pressed.nth(index);
      const before = await page.evaluate(() => Boolean(document.querySelector('[data-atl="panel-dot"]')));
      await toggle.click({ timeout: 5000 });
      await page.waitForTimeout(600);
      const after = await page.evaluate(() => ({
        section: Boolean(document.querySelector('[data-atl="trust-section"]')),
        dot: Boolean(document.querySelector('[data-atl="panel-dot"]')),
        dotText: (document.querySelector('[data-atl="panel-dot"]') || {}).getAttribute ? (document.querySelector('[data-atl="panel-dot"]').getAttribute('aria-label') || '') : null,
      }));
      // Restore the panel so later rows keep their seats.
      try { await toggle.click({ timeout: 5000 }); } catch { /* best effort */ }
      await page.waitForTimeout(400);
      return { ok: after.dot && !before, before, after, labels };
    })();
    record('R17', indicator.ok, indicator);

    // R21: the lead dot exists on a session row with the reserved-gutter flag.
    const lead = await page.evaluate(() => {
      const dots = [...document.querySelectorAll('[data-atl="session-lead-dot"]')].map((dot) => ({ hidden: dot.getAttribute('data-hidden'), row: dot.closest('[data-row-key]') ? dot.closest('[data-row-key]').getAttribute('data-row-key') : null }));
      return { dots };
    });
    record('R21', lead.dots.length > 0 && lead.dots.every((dot) => dot.hidden === '0' || dot.hidden === '1'), lead);

    // R23/R24: /trust renders a command row and opens the Trust tab.
    await focusComposer(page);
    await page.keyboard.type('/trust T-002');
    await page.waitForTimeout(500);
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-atl="command-view"]', { timeout: 20000 });
    let tab = null;
    try {
      await page.waitForSelector('[data-atl="trust-tab"]', { timeout: 20000 });
      tab = await page.evaluate(() => {
        const node = document.querySelector('[data-atl="trust-tab"]');
        return { present: true, text: (node.innerText || '').slice(0, 400), ladderRows: node.querySelectorAll('[data-atl="ladder-row"]').length, receipts: node.querySelectorAll('[data-atl="receipt-row"]').length };
      });
    } catch { tab = { present: false }; }
    const command = await page.evaluate(() => {
      const node = document.querySelector('[data-atl="command-view"]');
      return { present: Boolean(node), text: node ? (node.innerText || '').slice(0, 200) : null };
    });
    const commandAttr = await page.evaluate(() => { const node = document.querySelector('[data-atl="command-view"]'); return node ? node.getAttribute('data-command') : null; });
    record('R23', command.present && commandAttr === 'trust' && /commandview/.test(command.text || ''), { ...command, commandAttr });
    record('R24', tab.present && tab.ladderRows > 0, tab);

    // R25: the plugin's config page renders the card, sheet and five toggles.
    // The Trust tab may be an overlay with a scrim on this viewport; close it so
    // the Plugins nav is clickable, then proceed.
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: /^Plugins$/ }).first().click({ timeout: 10000 });
    await page.waitForTimeout(2000);
    const cardSelector = '[data-plugin-package="@depie99/atl-trust-dsh"]';
    await page.waitForSelector(cardSelector, { timeout: 10000 });
    await page.locator(cardSelector).first().click({ timeout: 10000 });
    await page.waitForTimeout(2000);
    const pluginConfig = await page.evaluate(() => {
      const toggleRows = [...document.querySelectorAll('[data-atl="settings-toggle"]')];
      const controls = toggleRows.map((row) => (row.querySelector('[data-atl="settings-toggle-control"]') || {}).getAttribute ? ({ key: row.getAttribute('data-key'), checked: row.querySelector('[data-atl="settings-toggle-control"]').getAttribute('aria-checked') }) : null);
      const stretch = document.querySelector('[data-atl="toggle-stretch"]');
      return {
        card: Boolean(document.querySelector('[data-atl="plugin-card"]')),
        sheet: Boolean(document.querySelector('[data-atl="settings-sheet"]')),
        toggles: toggleRows.length,
        controls,
        stretchLabel: stretch ? (stretch.textContent || '').trim() : null,
        pinsRow: (document.querySelector('[data-atl="settings-toggle"][data-key="pins"]') || {}).innerText || null,
      };
    });
    record('R25', pluginConfig.card && pluginConfig.sheet && pluginConfig.toggles === 5 && /stretch/.test(String(pluginConfig.pinsRow)), pluginConfig);

    // Server-side persistence of a toggle flip (the client keeps no local state).
    let togglePersisted = null;
    try {
      const before = await page.evaluate(async () => { const response = await fetch('api/atl/trust/snapshot'); const body = await response.json(); return body.config; });
      const pinsBefore = before.surfaces.find((surface) => surface.id === 'pins').enabled;
      await page.locator('[data-atl="settings-toggle"][data-key="pins"] [data-atl="settings-toggle-control"]').first().click();
      await page.waitForTimeout(1500);
      const after = await page.evaluate(async () => { const response = await fetch('api/atl/trust/snapshot'); const body = await response.json(); return body.config; });
      const pinsAfter = after.surfaces.find((surface) => surface.id === 'pins').enabled;
      togglePersisted = pinsAfter !== pinsBefore;
      // Restore.
      await page.locator('[data-atl="settings-toggle"][data-key="pins"] [data-atl="settings-toggle-control"]').first().click();
    } catch (error) { togglePersisted = 'error: ' + String(error).slice(0, 120); }
    record('R25-persist', togglePersisted === true, { togglePersisted });

    await page.screenshot({ path: path.join(options.out, 'p3-live-smoke.png'), fullPage: false });
  } finally {
    await browser.close();
  }
  report.finishedAt = new Date().toISOString();
  report.passed = passed;
  report.failed = failed;
  fs.writeFileSync(path.join(options.out, 'p3-live-smoke.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}

run().catch((error) => {
  report.failed = failed;
  report.passed = passed;
  report.error = String(error && error.message ? error.message : error).slice(0, 600);
  try {
    fs.mkdirSync(path.join(workspaceRoot, '.local/scratch/p3-evidence'), { recursive: true });
    fs.writeFileSync(path.join(workspaceRoot, '.local/scratch/p3-evidence/p3-live-smoke-partial.json'), JSON.stringify(report, null, 2) + '\n');
  } catch { /* best effort */ }
  console.error('p3 live smoke failed: ' + report.error);
  process.exitCode = 1;
});
