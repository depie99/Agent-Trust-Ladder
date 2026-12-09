import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const require = createRequire(path.join(root, 'package.json'));
const esbuild = require('esbuild');
const { chromium } = require('playwright');

const out = path.join(root, '.local/test/ui-offline.js');
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  entryPoints: [path.join(here, 'ui_offline_entry.mjs')],
  bundle: true, platform: 'browser', format: 'iife', outfile: out,
  define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent',
});

const browser = await chromium.launch({ headless: true });
const scenarios = ['verified', 'stale', 'blocked', 'other-session', 'empty', 'unhealthy'];
let failed = 0;
for (const scenario of scenarios) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.setContent('<!doctype html><html><head></head><body></body></html>');
  await page.evaluate((value) => { window.__ATL_SCENARIO__ = value; }, scenario);
  await page.addScriptTag({ path: out });
  await page.waitForFunction(() => window.__ATL_RESULT__, null, { timeout: 20000 });
  const result = await page.evaluate(() => window.__ATL_RESULT__);
  const failures = result.results.filter((row) => !row.ok);
  for (const row of result.results) {
    console.log((row.ok ? 'PASS ' : 'FAIL ') + scenario + ' · ' + row.name + (row.ok ? '' : ' — ' + row.detail));
    if (!row.ok) failed++;
  }
  if (errors.length) { console.log('FAIL ' + scenario + ' · page errors — ' + errors.slice(0, 3).join(' | ')); failed++; }
  await page.close();
}
await browser.close();
console.log(failed ? failed + ' failure(s)' : 'offline UI OK (' + scenarios.length + ' scenarios)');
process.exit(failed ? 1 : 0);
