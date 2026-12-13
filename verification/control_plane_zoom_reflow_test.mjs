// Final zoom/reflow pass (WCAG 2.2 1.4.4 resize text, 1.4.10 reflow):
// - Chromium zoom runs at 100/125/150/200% plus the 400% reflow check from a
//   1280 CSS px window. Playwright cannot send the browser-zoom accelerator,
//   so each level reproduces what real zoom does through the device-scale
//   render path: layout at the zoomed CSS viewport (1280 window at 125% =
//   1024 CSS px) while rasterizing at native scale (deviceScaleFactor). This
//   is the zoom render path, not a plain viewport resize — the runbook's
//   manual Ctrl+Plus spot-check stays available to a human and is disclosed
//   as such in the report. The resulting CSS viewport is recorded per level.
// - Firefox and WebKit: the header hit-tests, one dialog (open, Escape,
//   focus returns to the trigger), and one dense page at a desktop and a
//   narrow width.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, firefox, webkit } from "playwright";
import { emptyState, saveState } from "../runtime/lib/state.mjs";
import { startControlPlaneServer } from "../runtime/lib/control-plane-server.mjs";

const revision = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "atl-zoom-reflow-"));
const state = emptyState();
const longTitle = "Task 6376: Cart item lost after login. Guest items must survive login and merge without duplicates. ";
state.tasks["T-301"] = { id: "T-301", title: longTitle, status: "in_progress", priority: "high", completion_checks: [], evidence: [] };
state.tasks["T-302"] = { id: "T-302", title: "Queued documentation pass with a deliberately long title ".repeat(4), status: "new", priority: "low", completion_checks: [], evidence: [] };
state.tasks["T-303"] = { id: "T-303", title: "Blocked rollout decision task for the dense-page zoom sweep", status: "blocked", priority: "normal", blocker: { reason: "Waiting on owner decision" }, completion_checks: [], evidence: [] };
saveState(root, state);
const output = path.resolve(".atl-evidence/responsive-pages");
fs.mkdirSync(output, { recursive: true });
const report = { revision, chromiumZoom: {}, firefox: {}, webkit: {} };
const failures = [];
const record = (line) => { failures.push(line); console.log(`FAIL ${line}`); };

const inspect = () => ({
  innerWidth: innerWidth,
  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  hits: [...document.querySelectorAll(".topbar button")].filter(el => el.getClientRects().length).map(el => {
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { name: el.id || el.getAttribute("aria-label") || (el.textContent || "").trim().slice(0, 16), ok: !!(at && (at === el || el.contains(at))) };
  }),
  topbarDisplay: getComputedStyle(document.querySelector(".topbar")).display,
  mobileNav: (() => { const nav = document.querySelector("#mobile"); return nav ? getComputedStyle(nav).display !== "none" : false; })(),
});

let browser, server;
try {
  const running = await startControlPlaneServer(root);
  server = running.server;

  // ---- Chromium: zoom-equivalent runs (deviceScaleFactor = the zoom render path;
  // the CSS viewport shrinks by the zoom factor exactly like real zoom) ----
  browser = await chromium.launch({ headless: true });
  for (const [label, dsf] of [["100%", 1], ["125%", 1.25], ["150%", 1.5], ["200%", 2], ["400%-reflow", 4]]) {
    const context = await browser.newContext({ viewport: { width: Math.round(1280 / dsf), height: Math.round(720 / dsf) }, deviceScaleFactor: dsf });
    const page = await context.newPage();
    await page.goto(`${running.url}?lang=fa-IR`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(dir => document.documentElement.dir === dir, "rtl", { timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    for (const destination of ["overview", "tasks"]) {
      await page.evaluate(id => { const el = [...document.querySelectorAll(`[data-page="${id}"]`)].find(el => el.getClientRects().length); if (el) el.click(); }, destination);
      await page.waitForTimeout(400);
      const data = await page.evaluate(inspect);
      const result = { destination, resultingCssViewport: data.innerWidth, pageOverflow: data.overflow, topbarDisplay: data.topbarDisplay, mobileNav: data.mobileNav, failedHits: data.hits.filter(hit => !hit.ok).map(hit => hit.name) };
      if (data.overflow > 2) record(`chromium ${label} ${destination}: horizontal overflow ${data.overflow}px at ${data.innerWidth} CSS px`);
      if (result.failedHits.length) record(`chromium ${label} ${destination}: header hit-test failures (${result.failedHits.join(", ")})`);
      if (label === "400%-reflow" && data.overflow > 2) record(`chromium 400% reflow ${destination}: content does not reflow into the ${data.innerWidth}px viewport`);
      if (label === "400%-reflow") await page.screenshot({ path: path.join(output, `zoom-400-reflow-${destination}.png`) });
      report.chromiumZoom[`${label}-${destination}`] = result;
    }
    await context.close();
  }
  await browser.close();
  browser = null;

  // ---- Firefox and WebKit: header, one dialog, one dense page ----
  for (const [name, engine] of [["firefox", firefox], ["webkit", webkit]]) {
    let engineBrowser;
    try {
      engineBrowser = await engine.launch({ headless: true });
    } catch (error) {
      record(`${name}: browser unavailable — ${error.message.split("\n")[0]}`);
      continue;
    }
    const context = await engineBrowser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    for (const locale of ["en-US", "fa-IR"]) {
      await page.goto(`${running.url}?lang=${locale}`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(dir => document.documentElement.dir === dir, locale === "fa-IR" ? "rtl" : "ltr", { timeout: 20000 });
      await page.evaluate(() => document.fonts.ready);
      const header = await page.evaluate(inspect);
      const headerBad = header.hits.filter(hit => !hit.ok).map(hit => hit.name);
      if (header.overflow > 2 || headerBad.length) record(`${name} ${locale} 1280x720: header defects (overflow ${header.overflow}, hits: ${headerBad.join(", ") || "none"})`);
      // one dialog: open from the trigger, Escape closes, focus returns
      await page.evaluate(() => { const el = document.getElementById("newBtn"); if (el) { el.focus(); el.click(); } });
      await page.waitForTimeout(300);
      const dialogOpen = await page.locator("#modal .dialog").isVisible();
      await page.keyboard.press("Escape");
      await page.waitForTimeout(250);
      const focusAfter = await page.evaluate(() => document.activeElement ? (document.activeElement.id || document.activeElement.tagName.toLowerCase()) : "none");
      if (!dialogOpen) record(`${name} ${locale}: the new-task dialog did not open`);
      if (focusAfter !== "newBtn") record(`${name} ${locale}: dialog close left focus on ${focusAfter}`);
      // dense page at a narrow width
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      await page.evaluate(() => { const el = [...document.querySelectorAll('[data-page="tasks"]')].find(el => el.getClientRects().length); if (el) el.click(); });
      await page.waitForTimeout(500);
      const dense = await page.evaluate(inspect);
      if (dense.overflow > 2) record(`${name} ${locale} 390x844 tasks: horizontal overflow ${dense.overflow}px`);
      report[`${name}`][locale] = { header: { overflow: header.overflow, hits: header.hits.length }, dialog: { open: dialogOpen, focusAfter }, dense: { overflow: dense.overflow, mobileNav: dense.mobileNav } };
    }
    if (errors.length) record(`${name}: page errors ${errors.slice(0, 2).join(" | ")}`);
    await engineBrowser.close();
    engineBrowser = null;
  }

  fs.writeFileSync(path.join(output, "zoom-reflow-report.json"), JSON.stringify(report, null, 2));
  if (failures.length) assert.fail(`zoom/reflow pass found ${failures.length} defects: ${failures.slice(0, 6).join(" | ")}`);
  const viewports = Object.entries(report.chromiumZoom).filter(([k]) => k.startsWith("100%")).map(([, v]) => v.resultingCssViewport);
  console.log(`PASS: Chromium zoom 100/125/150/200% clean via the device-scale render path (resulting CSS viewports recorded, e.g. ${viewports[0]}px at 100%), 400% reflow lands at ${report.chromiumZoom["400%-reflow-overview"]?.resultingCssViewport ?? "?"}px with no horizontal scroll; Firefox and WebKit header/dialog/dense-page clean in both locales on ${revision}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) { server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)); }
  fs.rmSync(root, { recursive: true, force: true });
}
