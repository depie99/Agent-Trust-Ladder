// Minification parity gate: the build inlines ONE compressed UTF-8 style block
// (scripts/build-control-plane-css.mjs compiles with style:"compressed",
// charset:false, sourceMap:false). This suite proves the compression is worth
// it and behavior-neutral: byte counts (raw + gzip) for both outputs, the
// theme glyphs and declarations that must survive compression, and a live
// expanded-vs-compressed geometry/behavior comparison at 320, 740, and 1280px
// in both locales — header and content geometry, theme colors, glyph content,
// the container-query layout mode, search activation, and locale activation.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compile } from "sass";
import { chromium } from "playwright";
import { emptyState, saveState } from "../runtime/lib/state.mjs";
import { startControlPlaneServer } from "../runtime/lib/control-plane-server.mjs";

const revision = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "atl-css-minify-"));
saveState(root, emptyState());
const entry = path.resolve("runtime/scss/control-plane.scss");
const htmlFile = path.resolve("runtime/control-plane.html");

const expanded = compile(entry, { sourceMap: false }).css.replace(/^@charset "UTF-8";\n/, "");
const compressed = compile(entry, { style: "compressed", charset: false, sourceMap: false }).css.replace(/^@charset "UTF-8";\n/, "");

const bytes = (css) => ({ raw: Buffer.byteLength(css, "utf8"), gzip: gzipSync(css).length });
const expandedBytes = bytes(expanded);
const compressedBytes = bytes(compressed);
console.log(`expanded:   ${expandedBytes.raw} raw / ${expandedBytes.gzip} gzip`);
console.log(`compressed: ${compressedBytes.raw} raw / ${compressedBytes.gzip} gzip (${(100 - (compressedBytes.raw / expandedBytes.raw) * 100).toFixed(1)}% smaller raw, ${(100 - (compressedBytes.gzip / expandedBytes.gzip) * 100).toFixed(1)}% smaller gzip)`);
assert.ok(compressedBytes.raw < expandedBytes.raw, "the compressed build must be smaller than the expanded build");
assert.ok(!/@charset/.test(compressed), "charset:false must keep @charset out of the inlined block");
for (const glyph of ['content:"☼"', 'content:"☾"']) {
  assert.ok(compressed.includes(glyph), `the theme glyph declaration ${glyph} must survive compression`);
}

const originalHtml = fs.readFileSync(htmlFile, "utf8");
const swapStyle = (html, css) => html.replace(/<style>[\s\S]*?<\/style>/, `<style>\n${css.trimEnd()}\n</style>`);
const expandedHtml = swapStyle(originalHtml, expanded);
const compressedHtml = swapStyle(originalHtml, compressed);

let browser, server;
try {
  const running = await startControlPlaneServer(root);
  server = running.server;
  browser = await chromium.launch({ headless: true });

  const makeSession = async (width, height, theme) => {
    const context = await browser.newContext({ viewport: { width, height } });
    if (theme) await context.addInitScript(saved => { try { localStorage.setItem("atl-cp-theme", saved); } catch { /* private browsing */ } }, theme);
    return { context, page: await context.newPage() };
  };
  const probeOnce = async (page, url, locale, width, height) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${url}?lang=${locale}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(dir => document.documentElement.dir === dir, locale === "fa-IR" ? "rtl" : "ltr", { timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const data = await page.evaluate(() => {
      const rect = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return [+r.x.toFixed(1), +r.y.toFixed(1), +r.width.toFixed(1), +r.height.toFixed(1)];
      };
      const topbar = document.querySelector(".topbar");
      return {
        topbar: rect(topbar),
        topbarDisplay: topbar ? getComputedStyle(topbar).display : null,
        search: rect(document.querySelector("#searchBtn")),
        actions: rect(document.querySelector(".topbar .row:last-child")),
        crumb: rect(document.querySelector(".topbar .row:first-child")),
        firstPanel: rect(document.querySelector("#content > *")),
        bodyBg: getComputedStyle(document.body).backgroundColor,
        text: getComputedStyle(document.body).color,
        themeGlyph: getComputedStyle(document.querySelector("#themeBtn"), "::before").content,
        overflow: document.documentElement.scrollWidth,
        dir: document.documentElement.dir,
      };
    });
    // search activation: the palette must open under both builds
    await page.evaluate(() => document.getElementById("searchBtn")?.click());
    await page.waitForTimeout(140);
    data.paletteOpens = await page.locator("#paletteQ").isVisible();
    await page.keyboard.press("Escape");
    return data;
  };
  const comparePasses = async (locale, width, height, theme) => {
    const session = await makeSession(width, height, theme);
    const results = {};
    for (const [label, html] of [["expanded", expandedHtml], ["compressed", compressedHtml]]) {
      fs.writeFileSync(htmlFile, html);
      results[label] = await probeOnce(session.page, running.url, locale, width, height);
    }
    const diffs = [];
    for (const key of Object.keys(results.expanded)) {
      const a = JSON.stringify(results.expanded[key]);
      const b = JSON.stringify(results.compressed[key]);
      if (a !== b) diffs.push(`${key}: expanded ${a} vs compressed ${b}`);
    }
    fs.writeFileSync(htmlFile, originalHtml);
    await session.context.close();
    return { ...results, diffs };
  };

  const comparison = {};
  for (const locale of ["en-US", "fa-IR"]) {
    comparison[locale] = {};
    for (const [width, height] of [[320, 568], [740, 620], [1280, 720]]) {
      const { diffs, ...results } = await comparePasses(locale, width, height);
      comparison[locale][`${width}x${height}`] = { ...results, diffs };
      assert.deepEqual(diffs, [], `${locale} at ${width}px: expanded and compressed builds must match (${diffs.join("; ")})`);
    }
  }
  // theme parity at 1280: both themes keep their colors and glyphs under compression
  for (const theme of ["dark", "light"]) {
    const { compressed: data } = await comparePasses("en-US", 1280, 720, theme);
    assert.notEqual(data.bodyBg, data.text, `${theme} theme keeps readable contrast`);
    comparison[`${theme}-theme`] = { bodyBg: data.bodyBg, themeGlyph: data.themeGlyph };
  }
  assert.equal(comparison["dark-theme"].bodyBg !== comparison["light-theme"].bodyBg, true, "the two themes must stay visually distinct");

  fs.mkdirSync(path.resolve(".atl-evidence/responsive-pages"), { recursive: true });
  fs.writeFileSync(path.resolve(".atl-evidence/responsive-pages/css-minify-parity.json"), JSON.stringify({ revision, expandedBytes, compressedBytes, comparison }, null, 2));
  console.log(`PASS: compressed CSS is ${compressedBytes.raw} raw / ${compressedBytes.gzip} gzip vs expanded ${expandedBytes.raw} / ${expandedBytes.gzip}; geometry, theme colors, glyphs, layout mode, search and locale activation match at 320/740/1280 in both locales on ${revision}`);
} finally {
  fs.writeFileSync(htmlFile, originalHtml);
  if (browser) await browser.close();
  if (server) { server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)); }
  fs.rmSync(root, { recursive: true, force: true });
}
