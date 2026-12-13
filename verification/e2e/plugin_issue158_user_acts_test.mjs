// Issue #158 user-act acceptance (rows from release-evidence/issue-158-live-acceptance.md):
// on a REAL admitted host with the Control Plane plugin installed through the
// real install path, drive the plugin surface as a user — open the Control
// Plane (data-atl-context="plugin"), create a task from the issue's own
// text, verify it lists, restart the host and verify persistence, and check
// the error surface for an invalid workspace. Gate: ATL_PLUGIN_DSH_E2E=1.
// DSH UI mechanics (from verification/e2e/dsh_zero_to_hero_journey.mjs):
// locator clicks race the 2s snapshot repaint — click via DOM evaluate.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { buildPlugins } from '../../scripts/build-plugins.mjs';
const require = createRequire(import.meta.url);

const ISSUE_TEXT = '#158 atl-plugin engines.dsh window admits untested 0.3.0 prereleases (live acceptance task)';
const steps = [];
const record = (id, ok, detail = '') => { steps.push({ id, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ': ' + detail : ''}`); };
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const run = (cmd, args, options = {}) => {
  const res = spawnSync(cmd, args, { encoding: 'utf8', timeout: options.timeout || 240000, env: { ...process.env, ...(options.env || {}) }, cwd: options.cwd, windowsHide: true });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '', all: (res.stdout || '') + (res.stderr || '') };
};

const stopBoot = async (proc, home, waitMs = 10000) => {
  if (!proc || proc.exitCode !== null) return;
  proc.kill();
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline && proc.exitCode === null) await sleep(300);
  // a hard kill can strand the host's atomic-write locks (*.lock); a stale
  // lock blocks the next boot, so sweep them once the process is gone
  const sweep = (dir) => {
    let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) sweep(full);
      else if (entry.name.endsWith('.lock')) { try { fs.rmSync(full, { force: true }); } catch { /* best effort */ } }
    }
  };
  sweep(home);
};

let browser, boot;
async function main() {
  if (process.env.ATL_PLUGIN_DSH_E2E !== '1') {
    console.log('SKIP: set ATL_PLUGIN_DSH_E2E=1 to run the user-act acceptance on a real host');
    process.exit(0);
  }
  const hostDir = process.env.ATL_DSH_HOST_DIR || 'D:/AgentData/Runtimes/dsh-alpha4';
  const hostVersion = JSON.parse(fs.readFileSync(path.join(hostDir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), 'utf8')).version;
  const bin = path.join(hostDir, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'atl-useracts-'));
  const home = path.join(scratch, 'dsh-home');
  const workspace = path.join(scratch, 'workspace');
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'README.md'), '# user-act acceptance workspace\n');
  const port = 38600 + Math.floor(Math.random() * 300);
  const baseUrl = `http://127.0.0.1:${port}`;

  // artifact: build once from the PR head, hash recorded
  const bundles = await buildPlugins({ targets: ['deepseek'], out: path.resolve('dist/plugins/useracts-' + Date.now()) });
  const webBundleDir = bundles.find(bundle => bundle.target === 'deepseek').path;
  const packed = JSON.parse(spawnSync(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', scratch], { cwd: webBundleDir, encoding: 'utf8', shell: process.platform === 'win32' }).stdout)[0];
  const tarball = path.join(scratch, packed.filename);
  const tarballHash = require('node:crypto').createHash('sha256').update(fs.readFileSync(tarball)).digest('hex');
  console.log(`artifact: ${path.basename(tarball)} sha256=${tarballHash.slice(0, 12)}… on host ${hostVersion}`);

  // provision: recreate from the web template (custom name, explicit port —
  // the template webserver binds 3080 otherwise)
  const profileName = 'useracts';
  const provision = spawn(process.execPath, [bin, profileName, '--from-default-profile=web', '--no-open', '--port', String(port)], { env: { ...process.env, DSH_HOME: home }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let provisioned = false;
  const provisionDeadline = Date.now() + 180000;
  while (Date.now() < provisionDeadline && !provisioned) {
    await sleep(500);
    if (provision.exitCode !== null) break;
    try {
      const check = await Promise.race([fetch(`${baseUrl}/`), new Promise((_, reject) => setTimeout(() => reject(new Error('t')), 1500))]);
      provisioned = Number((await check).status) > 0;
    } catch { /* not yet */ }
  }
  await stopBoot(provision, home);
  record('provision', provisioned, provisioned ? 'web template profile serves on the ephemeral port' : 'the template boot never served');

  // install through the real install path
  const add = run(process.execPath, [bin, 'plugin', '--profile', profileName, 'add', tarball], { env: { ...process.env, DSH_HOME: home } });
  record('install', add.status === 0, add.status === 0 ? 'plugin installs on the admitted host' : add.all.slice(0, 300));
  if (add.status !== 0) { console.log('BLOCKED: the install failed; later user acts cannot run'); process.exitCode = 1; return; }

  // boot + scrape the token from stdout
  const bootOnce = async () => {
    boot = spawn(process.execPath, [bin, '--profile', profileName, '--no-open', '--port', String(port)], { env: { ...process.env, DSH_HOME: home }, cwd: workspace, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    // piped stdio is a stream — accumulate chunks (toString() on a Socket is
    // always empty, which silently starves the banner scrape)
    let out = '';
    boot.stdout.on('data', chunk => { out += chunk; });
    boot.stderr.on('data', chunk => { out += chunk; });
    const deadline = Date.now() + 180000;
    let banner = null;
    while (Date.now() < deadline && !banner) {
      await sleep(500);
      if (boot.exitCode !== null) throw new Error(`host exited early (${boot.exitCode}): ${out.slice(-200)}`);
      banner = (out.match(/dsh web: http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+/) || [null])[0];
    }
    assert.ok(banner, `the host web surface serves with the plugin composed (token banner scraped from boot output): ${out.slice(-200)}`);
    return banner;
  };
  let banner = await bootOnce();
  const tokenOf = (b) => /token=([^\s]+)/.exec(b)[1];
  let token = tokenOf(banner);

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  // enable the Control Plane surface (defaults off in a fresh ATL_HOME)
  await page.goto(`${baseUrl}/?token=${token}`);
  await sleep(2500);
  const enable = await page.evaluate(async () => {
    const res = await fetch('/api/atl/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surfaces: { controlPlane: true, tasksTab: true } }) });
    return res.status;
  });
  record('surface-enable', enable === 200, `settings POST status ${enable}; DSH reload applies it`);
  await page.reload();
  await sleep(3500);
  // the ATL panel opens from the host sidebar entry (zero-to-hero stage 1)
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('button, a, [role]')].find(el => /ATL/i.test(el.textContent || '') && (el.textContent || '').length < 60);
    if (el) el.click();
  });
  await sleep(3000);

  // open the plugin Control Plane frame
  let cpFrame = null;
  try {
    const handle = await page.waitForSelector('iframe[title*="Control Plane"], iframe[src*="/api/atl/view"]', { timeout: 30000 });
    cpFrame = await handle.contentFrame();
    await cpFrame.waitForSelector('[data-atl-context="plugin"]', { timeout: 30000 });
    record('control-plane-opens', true, 'the plugin frame serves the plugin presentation (data-atl-context=plugin)');
  } catch (error) {
    record('control-plane-opens', false, String(error.message).slice(0, 200));
  }

  // create the task through the plugin's own intake
  if (cpFrame) {
    try {
      // the plugin intake (zero-to-hero stage 7): Tasks nav -> New task ->
      // "Describe the task" -> Create task. The snapshot repaint rebuilds
      // nodes every 2s, so each action resolves the node fresh via evaluate.
      await cpFrame.evaluate(() => { const b = [...document.querySelectorAll('button')].find(el => (el.textContent || '').trim() === 'Tasks'); if (b) b.click(); });
      await sleep(1200);
      let opened = false;
      for (let attempt = 0; attempt < 5 && !opened; attempt++) {
        await cpFrame.evaluate(() => { const b = [...document.querySelectorAll('button')].find(el => /new task/i.test(el.textContent || '')); if (b) b.click(); });
        await sleep(900);
        opened = await cpFrame.evaluate(() => !!document.querySelector('input[placeholder="Describe the task"]'));
      }
      if (!opened) throw new Error('the New task form never opened');
      await cpFrame.fill('input[placeholder="Describe the task"]', ISSUE_TEXT);
      await cpFrame.evaluate(() => { const b = [...document.querySelectorAll('button')].filter(el => (el.textContent || '').trim() === 'Create task').pop(); if (b) b.click(); else throw new Error('no Create task button'); });
      await sleep(2500);
      const listed = await cpFrame.evaluate(needle => document.body.textContent.includes(needle.slice(0, 40)), ISSUE_TEXT);
      record('task-create', listed, listed ? 'the task created through the plugin UI appears in the surface' : 'the task text is not visible after creation');
    } catch (error) {
      record('task-create', false, String(error.message).slice(0, 200));
    }

    // error surface: an invalid workspace must show a visible error, no crash
    try {
      const errorShown = await cpFrame.evaluate(async () => {
        const res = await fetch('/api/atl/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: 'D:/definitely/not/a/workspace' }) });
        return { status: res.status, text: (await res.text()).slice(0, 120) };
      });
      record('invalid-workspace-error', errorShown.status >= 400 || /choose|registered|error/i.test(errorShown.text), `open of a missing workspace answers ${errorShown.status}: ${errorShown.text}`);
    } catch (error) {
      record('invalid-workspace-error', false, String(error.message).slice(0, 200));
    }
  }

  // restart the host; persistence
  try { await browser.close(); } catch { /* closed */ }
  browser = null;
  await stopBoot(boot, home);
  banner = await bootOnce();
  token = tokenOf(banner);
  browser = await chromium.launch({ headless: true });
  const page2 = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await page2.goto(`${baseUrl}/?token=${token}`);
  await sleep(3500);
  await page2.evaluate(() => {
    const el = [...document.querySelectorAll('button, a, [role]')].find(el => /ATL/i.test(el.textContent || '') && (el.textContent || '').length < 60);
    if (el) el.click();
  });
  await sleep(3000);
  let frame2 = null;
  try {
    const handle = await page2.waitForSelector('iframe[title*="Control Plane"], iframe[src*="/api/atl/view"]', { timeout: 30000 });
    frame2 = await handle.contentFrame();
    await frame2.waitForSelector('[data-atl-context="plugin"]', { timeout: 30000 });
    await sleep(1500);
    const listed = await frame2.evaluate(needle => document.body.textContent.includes(needle.slice(0, 40)), ISSUE_TEXT);
    record('restart-persistence', listed, listed ? 'the created task survives a host restart' : 'the task is gone after restart');
  } catch (error) {
    record('restart-persistence', false, String(error.message).slice(0, 200));
  }
  assert.deepEqual(pageErrors, [], `no page errors on the plugin surface (${pageErrors.slice(0, 2).join(' | ')})`);
  record('no-page-errors', pageErrors.length === 0, pageErrors.length ? pageErrors.slice(0, 2).join(' | ') : 'zero page errors across the journey');

  // ---- verdict ----
  try { await browser.close(); } catch { /* closed */ }
  browser = null;
  boot?.kill();
  const failures = steps.filter(s => !s.ok).length;
  fs.mkdirSync(path.resolve('.atl-evidence/plugin-dsh-live'), { recursive: true });
  fs.writeFileSync(path.resolve('.atl-evidence/plugin-dsh-live/user-acts-report.json'), JSON.stringify({
    run_id: `plugin-useracts-${Date.now()}`, host: hostVersion, pluginVersion: JSON.parse(fs.readFileSync(new URL('../../.codex-plugin/plugin.json', import.meta.url), 'utf8')).version,
    tarballHash, issueText: ISSUE_TEXT,
    steps: steps.map(({ id, ok, detail }) => ({ step: id, status: ok ? 'pass' : 'fail', detail })),
  }, null, 2));
  console.log(failures === 0 ? `PASS: user-act acceptance on ${hostVersion} (${steps.length} steps)` : `FAIL: ${failures} of ${steps.length} user-act steps`);
  process.exitCode = failures === 0 ? 0 : 1;
  void os;
}

main().catch(error => { console.error('FATAL', error && error.stack || error); process.exit(1); }).finally(async () => { try { await browser?.close(); } catch { /* closed */ } try { boot?.kill(); } catch { /* dead */ } });
