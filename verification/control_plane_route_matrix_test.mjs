// Control Plane route matrix (responsive audit): every destination must be
// reachable through its actual control and must actually render, in both
// locales, at the audit viewports, with populated fixtures using long labels
// and titles. The navigation definitions in runtime/control-plane-client.js
// are the source of truth for the expected route ids:
//   routes[] (browser sidebar/mobile) — 19 destinations;
//   PLUGIN_NAV (plugin primary) — tasks, attention, studio, assistant, more;
//   the plugin More screen — the grouped secondary destinations.
// A missing destination, a click that leaves the previous page visible, a page
// error, or document-level horizontal overflow fails the check; the report
// records route, surface, locale, viewport, affected control, and observed
// result under .atl-evidence/responsive-pages/.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { emptyState, saveState } from "../runtime/lib/state.mjs";
import { startControlPlaneServer } from "../runtime/lib/control-plane-server.mjs";

const revision = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
const BROWSER_ROUTES = ["overview", "tasks", "shipped", "sources", "mytasks", "inbox", "assistant", "studio", "queues", "runs", "team", "projects", "approvals", "operations", "batches", "brain", "activity", "usage", "settings"];
const PLUGIN_PRIMARY = ["tasks", "attention", "studio", "assistant", "more"];
const PLUGIN_MORE = ["studio", "queues", "shipped", "inbox", "projects", "approvals", "team", "batches", "activity", "brain", "operations", "usage", "settings"];
const BROWSER_SIZES = [[320, 568], [390, 844], [768, 1024], [1280, 720], [2560, 1440]];
const PLUGIN_SIZES = [[320, 568], [390, 760], [768, 900], [1280, 800]];
const THEME_SIZES = [[844, 390], [1280, 500]];
const INBOX_NESTED = ["sources", "mytasks"]; // mapped onto the Inbox nav entry (activeNavPage)

const root = fs.mkdtempSync(path.join(os.tmpdir(), "atl-route-matrix-"));
const state = emptyState();
const longTitle = "Task 6376: Cart item lost after login. Guest items must survive login and merge without duplicates. ";
state.tasks["T-201"] = { id: "T-201", title: longTitle, status: "in_progress", priority: "high", completion_checks: [], evidence: [] };
state.tasks["T-202"] = { id: "T-202", title: "Blocked: waiting on the owner decision about the staged rollout window for the billing service migration ".repeat(2), status: "blocked", priority: "normal", blocker: { reason: "Waiting on owner decision" }, completion_checks: [], evidence: [] };
state.tasks["T-203"] = { id: "T-203", title: "Queued documentation pass with a deliberately long title ".repeat(4), status: "new", priority: "low", completion_checks: [], evidence: [] };
state.tasks["T-204"] = { id: "T-204", title: "Completed acceptance run for the export pipeline rewrite", status: "done", priority: "normal", completion_checks: [], evidence: [] };
saveState(root, state);
const output = path.resolve(".atl-evidence/responsive-pages");
fs.mkdirSync(output, { recursive: true });

let browser, server;
const failures = [];
const record = (entry) => {
  failures.push(entry);
  console.log(`FAIL ${entry.surface}/${entry.locale} ${entry.viewport} ${entry.route || ""}: ${entry.observed}`);
};
try {
  const running = await startControlPlaneServer(root);
  server = running.server;
  browser = await chromium.launch({ headless: true });

  const openSession = async (options = {}) => {
    const context = await browser.newContext({ viewport: { width: options.width || 1280, height: options.height || 800 } });
    await context.addInitScript(theme => { try { localStorage.setItem("atl-cp-theme", theme); } catch { /* private browsing */ } }, options.theme || "dark");
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    if (options.plugin) {
      // plugins/panel-entry.mjs marks the root document on the wire before the
      // client boots; an init script cannot (documentElement does not exist yet).
      const documentUrl = new URL(running.url).pathname === "/" ? running.url : `${running.url}/`;
      await context.route(documentUrl, async route => {
        const response = await route.fetch();
        const body = (await response.text()).replace("<html", `<html data-atl-context="plugin" data-atl-host-locale="${options.locale}"`);
        await route.fulfill({ response, body });
      });
      await page.goto(running.url, { waitUntil: "domcontentloaded" });
    } else {
      await page.goto(`${running.url}?lang=${options.locale}`, { waitUntil: "domcontentloaded" });
    }
    await page.waitForFunction(dir => document.documentElement.dir === dir, options.locale === "fa-IR" ? "rtl" : "ltr", { timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    return { context, page, errors };
  };

  const probe = () => ({
    signature: (() => { const content = document.querySelector("#content"); return content ? content.innerHTML.length + "|" + (content.firstElementChild ? content.firstElementChild.className : "") : "empty"; })(),
    overflow: document.documentElement.scrollWidth,
    // Only uncontained boxes create document-level overflow: a child inside an
    // overflow:auto scroller (the mobile nav) is legal per-component scrolling.
    // Both edges matter — in RTL the document grows past the left edge.
    offenders: [...document.querySelectorAll("body *")].filter(el => {
      if (el === document.body || el === document.documentElement) return false;
      const r = el.getBoundingClientRect();
      if (!(r.width > 0)) return false;
      const style = getComputedStyle(el);
      const rightEdge = r.right + (parseFloat(style.marginRight) || 0);
      const leftEdge = r.left - (parseFloat(style.marginLeft) || 0);
      if (rightEdge <= document.documentElement.clientWidth + 2 && leftEdge >= -2) return false;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const ancestor = getComputedStyle(a);
        if (/(auto|scroll|hidden|clip)/.test(ancestor.overflowX + ancestor.overflowY)) return false;
      }
      return true;
    }).slice(0, 6).map(el => `${el.tagName.toLowerCase()}${typeof el.className === "string" && el.className ? "." + el.className.split(" ").slice(0, 2).join(".") : ""}[${Math.round(el.getBoundingClientRect().left)}..${Math.round(el.getBoundingClientRect().right)}]`),
    activeNav: [...document.querySelectorAll(".nav.on")].map(el => el.dataset.page).filter(Boolean),
  });

  const visit = async ({ page, errors }, route, { surface, locale, width, height, expectNav = true, controlOverride } = {}) => {
    const before = await page.evaluate(probe);
    // resolve the actual control and click it atomically: scan every match,
    // because the first DOM match can be a hidden duplicate (the sidebar
    // provider-manager also carries data-page="settings", and the plugin
    // presentation hides the whole sidebar)
    const clicked = await page.evaluate(({ route, override }) => {
      const visible = el => el && el.getClientRects().length > 0;
      const selector = override || `[data-page="${route}"]`;
      const el = [...document.querySelectorAll(selector)].find(visible);
      if (!el) return null;
      el.click();
      return selector;
    }, { route, override: controlOverride });
    if (!clicked) {
      record({ surface, locale, viewport: `${width}x${height}`, route, control: controlOverride || `[data-page="${route}"]`, observed: "no rendered control opens this destination" });
      return;
    }
    await page.waitForTimeout(420);
    const after = await page.evaluate(probe);
    const observed = [];
    // Clicking the control of the page we are already on re-renders identical
    // content (Overview is the landing page; Tasks in the plugin); that is not
    // a stuck navigation. Only a mismatch on a genuinely different route is.
    const alreadyActive = before.activeNav.includes(INBOX_NESTED.includes(route) ? "inbox" : route) || (route === "tasks" && before.activeNav.includes("task"));
    if (after.signature === before.signature && !alreadyActive) observed.push(`click left the previous page visible (signature unchanged)`);
    if (expectNav && !after.activeNav.includes(INBOX_NESTED.includes(route) ? "inbox" : route)) observed.push(`nav does not mark this route active (active: ${JSON.stringify(after.activeNav)})`);
    if (after.overflow > width + 2) observed.push(`document overflows horizontally: ${after.overflow} > ${width + 2} (offenders: ${after.offenders.join(", ") || "none found"})`);
    if (errors.length) observed.push(`page errors: ${errors.slice(0, 3).join(" | ")}`);
    if (observed.length) {
      const shot = path.join(output, `matrix-${surface}-${locale}-${width}x${height}-${route}.png`.replace(/,/g, "-"));
      if (failures.filter(f => f.shot).length < 12) await page.screenshot({ path: shot });
      record({ surface, locale, viewport: `${width}x${height}`, route, control: clicked, observed: observed.join("; "), ...(fs.existsSync(shot) ? { shot } : {}) });
    }
    return after;
  };

  // ---- Browser matrix ----
  for (const locale of ["en-US", "fa-IR"]) {
    for (const [width, height] of BROWSER_SIZES) {
      const session = await openSession({ locale, width, height });
      for (const route of BROWSER_ROUTES) {
        if (route === "sources") {
          // Sources opens through its Inbox control ("Sources · N enabled");
          // the sidebar intentionally groups it under Inbox (activeNavPage).
          await session.page.evaluate(() => { const el = [...document.querySelectorAll('[data-page="inbox"]')].find(el => el.getClientRects().length); if (el) el.click(); });
          await session.page.waitForTimeout(420);
          await visit(session, route, { surface: "browser", locale, width, height, controlOverride: '[data-action="inbox-sources"]' });
        } else if (route === "mytasks") {
          // My Tasks opens through the command palette ("Go to My Tasks");
          // the go: handler closes the palette and routes.
          await session.page.evaluate(() => { const el = [...document.querySelectorAll('[data-page="inbox"]')].find(el => el.getClientRects().length); if (el) el.click(); });
          await session.page.waitForTimeout(420);
          await session.page.evaluate(() => document.getElementById("searchBtn")?.click());
          await session.page.waitForTimeout(280);
          await visit(session, route, { surface: "browser", locale, width, height, controlOverride: '[data-action="go:mytasks"]' });
        } else {
          await visit(session, route, { surface: "browser", locale, width, height });
        }
        if (INBOX_NESTED.includes(route)) {
          // leave the nested page so the next route resolves normally
          await session.page.evaluate(() => { const el = [...document.querySelectorAll('[data-action="go:inbox"],[data-page="inbox"]')].find(el => el.getClientRects().length); if (el) el.click(); });
          await session.page.waitForTimeout(420);
        }
      }
      if (session.errors.length) record({ surface: "browser", locale, viewport: `${width}x${height}`, route: "sweep", control: "-", observed: `page errors: ${session.errors.slice(0, 3).join(" | ")}` });
      await session.context.close();
    }
  }

  // ---- Plugin matrix ----
  for (const locale of ["en-US", "fa-IR"]) {
    for (const [width, height] of PLUGIN_SIZES) {
      const session = await openSession({ plugin: true, locale, width, height });
      for (const route of PLUGIN_PRIMARY) {
        const afterPrimary = await visit(session, route, { surface: "plugin", locale, width, height, expectNav: true });
        if (route === "more") {
          const moreSignature = afterPrimary?.signature;
          for (const sub of PLUGIN_MORE) {
            if (sub === "studio") continue; // already the pane More links back to; covered by the primary pass
            await visit(session, sub, { surface: "plugin-more", locale, width, height, expectNav: false, controlOverride: `[data-page="${sub}"]` });
            // back to the More screen through the persistent bottom navigation,
            // and verify the return actually happened
            await session.page.evaluate(() => { const el = document.querySelector('#mobile [data-page="more"]'); if (el) el.click(); });
            await session.page.waitForTimeout(380);
            const back = await session.page.evaluate(probe);
            if (moreSignature && back.signature !== moreSignature) {
              record({ surface: "plugin-more", locale, viewport: `${width}x${height}`, route: `${sub} → more`, control: '#mobile [data-page="more"]', observed: "the persistent More navigation did not restore the More screen" });
            }
          }
        }
      }
      if (session.errors.length) record({ surface: "plugin", locale, viewport: `${width}x${height}`, route: "sweep", control: "-", observed: `page errors: ${session.errors.slice(0, 3).join(" | ")}` });
      await session.context.close();
    }
  }

  // ---- Themes: shell and affected components at the short-window sizes ----
  for (const theme of ["dark", "light"]) {
    for (const locale of ["en-US", "fa-IR"]) {
      for (const [width, height] of THEME_SIZES) {
        const session = await openSession({ locale, width, height, theme });
        for (const route of ["overview", "tasks", "queues", "settings"]) await visit(session, route, { surface: `theme-${theme}`, locale, width, height });
        // a dialog: the last action must be reachable, closing returns focus.
        // A real click focuses the trigger first — the synthetic click must
        // do the same, or the dialog's return-focus capture records body.
        await session.page.evaluate(() => { const el = document.getElementById("newBtn"); if (el) { el.focus(); el.click(); } });
        await session.page.waitForTimeout(300);
        const dialog = await session.page.evaluate(() => {
          const el = document.querySelector("#modal .dialog, .dialog");
          if (!el) return { open: false };
          const foot = el.querySelector(".dialogfoot") || el;
          const rect = foot.getBoundingClientRect();
          return { open: true, footVisible: rect.height > 0 && rect.bottom <= innerHeight + 2, scrolledIntoView: (foot.scrollIntoView(true), Math.abs(foot.getBoundingClientRect().bottom - Math.min(innerHeight, foot.getBoundingClientRect().bottom)) >= 0) };
        });
        if (!dialog.open) record({ surface: `theme-${theme}`, locale, viewport: `${width}x${height}`, route: "new-task-dialog", control: "#newBtn", observed: "the new-task dialog did not open" });
        else if (!dialog.footVisible) record({ surface: `theme-${theme}`, locale, viewport: `${width}x${height}`, route: "new-task-dialog", control: "#newBtn", observed: "the dialog actions are clipped below the window" });
        await session.page.keyboard.press("Escape");
        await session.page.waitForTimeout(250);
        const focus = await session.page.evaluate(() => document.activeElement ? (document.activeElement.id || document.activeElement.tagName.toLowerCase()) : "none");
        if (focus !== "newBtn") record({ surface: `theme-${theme}`, locale, viewport: `${width}x${height}`, route: "new-task-dialog", control: "#newBtn", observed: `closing the dialog left focus on ${focus} instead of returning it to the trigger` });
        if (session.errors.length) record({ surface: `theme-${theme}`, locale, viewport: `${width}x${height}`, route: "sweep", control: "-", observed: `page errors: ${session.errors.slice(0, 3).join(" | ")}` });
        await session.context.close();
      }
    }
  }

  const report = { revision, routes: { browser: BROWSER_ROUTES, pluginPrimary: PLUGIN_PRIMARY, pluginMore: PLUGIN_MORE }, sizes: { browser: BROWSER_SIZES, plugin: PLUGIN_SIZES, themes: THEME_SIZES }, failures };
  fs.writeFileSync(path.join(output, "route-matrix-report.json"), JSON.stringify(report, null, 2));
  if (failures.length) {
    const bySurface = failures.reduce((acc, f) => { (acc[f.surface] ||= []).push(`${f.route}@${f.viewport}`); return acc; }, {});
    assert.fail(`route matrix found ${failures.length} defects: ${JSON.stringify(bySurface)}`);
  }
  console.log(`PASS: route matrix — ${BROWSER_ROUTES.length} browser routes x ${BROWSER_SIZES.length} sizes x 2 locales, ${PLUGIN_PRIMARY.length}+${PLUGIN_MORE.length} plugin routes x ${PLUGIN_SIZES.length} sizes x 2 locales, both themes at ${THEME_SIZES.map(([w, h]) => `${w}x${h}`).join(" and ")}, reachable, rendering, overflow-free on ${revision}`);
} finally {
  if (browser) await browser.close();
  if (server) { server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)); }
  fs.rmSync(root, { recursive: true, force: true });
}
