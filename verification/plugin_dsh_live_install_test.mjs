// Live DSH acceptance for issue #158 / PR #164: the Control Plane plugin
// bundle and the root TUI bundle must be admitted exactly on their tested
// hosts and refused everywhere else, on real hosts through the real install
// path (dsh plugin --profile <name> add), with clean profiles per scenario.
//
// Acceptance spec: release-evidence/issue-158-live-acceptance.md
// (Given/When/Then table; this file executes its rows).
//
// Gate: ATL_PLUGIN_DSH_E2E=1 — real hosts are required, so CI and casual
// runs skip (the documented env opt-in idiom). Hosts resolve from
// ATL_DSH_HOST_DIRS ("dir;dir;dir", each a host install whose
// node_modules/@deepseek-ai/dsh/package.json carries the real version) or
// default to the prepared installs under D:\AgentData\Runtimes.
//
// Scenarios (id → acceptance row):
//   web.admit.<version>            installed + composed + an AUTHENTICATED ATL
//                                  operation works end to end: token exchange,
//                                  workspace row, panel open, control-plane
//                                  snapshot (issue #165 remediation)
//   web.negative.route-needs-bundle  bare profile: ATL routes absent (404),
//                                  so the probe cannot pass without the plugin
//   web.refuse.<version>           install refused; composition skips the row
//   web.allowversion.<version>     exact-pair exemption persists and works
//   web.public-source.acceptance   the DOCUMENTED public source (GitHub
//                                  archive of depie99/atl-marketplace at a
//                                  ref): verified against its published
//                                  atl-release.json with this checkout's own
//                                  release verifier, tied to origin/main,
//                                  packed, installed and probed on the
//                                  required tested host — the
//                                  post-publication acceptance for the
//                                  release process
//   web.redcontrol.window          the OLD window manifest admits an
//                                  untested host — the defect the suite must
//                                  catch (paired with web.refuse.*)
//   tui.admit.<version>            root TUI bundle installed + composed
//   tui.refuse.<version>           refused
//   hostsemver.build-metadata      the host's own semver admits
//                                  0.3.0-rc.1+next as 0.3.0-rc.1 (recorded
//                                  semantics; hashes pin the artifacts)
// Every scenario records the artifact SHA-256 it exercised; version strings
// are never trusted as artifact identity.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { buildPlugins } from '../scripts/build-plugins.mjs';
import { dshEnginesRange, readRelease, supportedHosts, supportedTuiHosts, tuiEnginesRange } from '../dsh/packaging/host-range.mjs';
import { verifyPluginRelease } from '../runtime/lib/plugin-release.mjs';

const GATE = 'ATL_PLUGIN_DSH_E2E';
const OLD_WINDOW = '>=0.2.3-alpha.3 <0.3.0';
const OLD_ROOT_WINDOW = OLD_WINDOW; // the prior root manifest window (admitted 0.2.3-alpha.3, refused 0.3.0-rc.1)
// Positive rows derive from the release manifest so the matrix can never
// drift from the shipped engines.dsh claim (issue #149/#165).
const WEB_HOSTS = supportedHosts(readRelease()); // tested web hosts (release/version.json hosts)
const TUI_CANDIDATES = supportedTuiHosts(readRelease()); // root TUI hosts (release/version.json tuiHosts)
// Issue #165 required coverage: the current latest host must stay admitted and
// its live scenario must run. Deleting 0.3.0-rc.2 from the manifest — or
// skipping its scenario — fails verification (enforced in main()).
const REQUIRED_WEB_HOST = '0.3.0-rc.2';
const REFUSED_HOSTS = ['0.2.2-rc.5']; // published, never tested, host machinery intact
// dsh 0.2.3-alpha.1 is BLOCKED as a host: its own dsh-app-boot imports an
// export its resolved @deepseek-ai/cordis-plugin-loader@1.1.0 does not ship,
// so every command crashes at module load (upstream packaging defect, not a
// plugin concern). Recorded as BLOCKED, excluded from the refusal matrix.
const PLUGIN_VERSION = JSON.parse(fs.readFileSync(new URL('../.codex-plugin/plugin.json', import.meta.url), 'utf8')).version;

// Post-publication acceptance: install the DOCUMENTED public source (the
// GitHub archive of the marketplace repo) instead of the locally built twin.
// The download retries transient archive errors; exhaustion is marked as a
// transport-class failure, so a flaky network reads as "inconclusive — rerun"
// and never masquerades as a bad release.
const MARKETPLACE_REPO = 'depie99/atl-marketplace';
const MARKETPLACE_REF = process.env.ATL_MARKETPLACE_REF || 'main';
const ARCHIVE_RETRIES = Number(process.env.ATL_ARCHIVE_RETRIES || 3);

const results = [];
const homes = [];
const scenario = (id, fn) => results.push({ id, ok: false, detail: '', run: fn });

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function run(cmd, args, options = {}) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    timeout: options.timeout || 180000,
    env: { ...process.env, ...(options.env || {}) },
    cwd: options.cwd,
    windowsHide: true,
  });
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '', all: (res.stdout || '') + (res.stderr || '') };
}

function hostDirFor(version, hosts) {
  const hit = hosts.find(host => host.version === version);
  if (!hit) throw new Error(`no prepared host install for ${version}; provide it via ATL_DSH_HOST_DIRS`);
  return hit;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Fetch the marketplace archive with bounded retries; every failure carries
// .transport so the report can separate "could not fetch" from "artifact
// failed its checks".
async function fetchMarketplaceArchive(ref, dest) {
  const url = `https://codeload.github.com/${MARKETPLACE_REPO}/tar.gz/${ref}`;
  let lastError = null;
  for (let attempt = 1; attempt <= ARCHIVE_RETRIES; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status} for ${url}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      fs.writeFileSync(dest, bytes);
      return { url, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
    } catch (error) {
      lastError = error;
      lastError.transport = true;
      if (attempt < ARCHIVE_RETRIES) await sleep(2000 * 2 ** (attempt - 1));
    }
  }
  throw lastError;
}

// GitHub archives untar under <repo>-<sanitized ref>/; return the deepseek
// package directory inside.
function extractMarketplaceTree(archive, dest) {
  const systemTar = process.platform === 'win32' ? `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\tar.exe` : 'tar';
  fs.mkdirSync(dest, { recursive: true });
  const extract = spawnSync(systemTar, ['-xzf', archive, '-C', dest], { encoding: 'utf8', windowsHide: true });
  if (extract.status !== 0) throw new Error(`archive extraction failed: ${String(extract.stderr || extract.stdout).slice(0, 300)}`);
  // GitHub archives root at <repo>-<sanitized ref>/ — the owner is not part
  // of the root name.
  const repoName = MARKETPLACE_REPO.split('/')[1];
  const root = fs.readdirSync(dest).find(name => name === repoName || name.startsWith(`${repoName}-`));
  if (!root) throw new Error(`archive root not found: ${fs.readdirSync(dest).join(', ')}`);
  const tree = path.join(dest, root, 'deepseek');
  if (!fs.existsSync(path.join(tree, 'atl-release.json'))) throw new Error('the archive carries no deepseek/atl-release.json');
  return tree;
}

// Diagnostics can carry the boot banner's launch token; strip it before a
// detail lands in the console or the report.
const sanitized = text => String(text).replace(/token=[A-Za-z0-9_-]+/g, 'token=…');

function freshHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atl-dsh-home-'));
  homes.push(home);
  return home;
}

function dshArgs(host, args) {
  return [host.bin, ...args];
}

function pluginAdd(host, profileName, home, tarball) {
  return run(process.execPath, dshArgs(host, ['plugin', '--profile', profileName, 'add', tarball]), { env: { DSH_HOME: home } });
}

// Web-boot scenarios need the WEB template (base + web-app bundles): a custom
// profile name initialized by `plugin add` alone carries no web app, so
// `dsh web` loads the plugin but never binds a server. Provisioning recreates
// the profile from the shipped web template WITH app args — the recreate
// boots the app once, and without explicit app args the template's webserver
// binds the hard-coded default port 3080 (which collides with any live DSH
// instance). async: waits until the surface answers.
async function provisionWebProfile(host, profile, port) {
  // `=` syntax: the space form leaked 'web' into the app args
  const provision = spawn(process.execPath, dshArgs(host, [profile.name, '--from-default-profile=web', '--no-open', '--port', String(port)]), { env: { ...process.env, DSH_HOME: profile.home }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  let exitCode = null;
  const closed = new Promise(resolve => provision.on('close', resolve));
  provision.stdout.on('data', chunk => { output += chunk; });
  provision.stderr.on('data', chunk => { output += chunk; });
  provision.on('exit', code => { exitCode = code; });
  try {
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 500));
      if (exitCode !== null) {
        await closed; // drain what the exiting process still had in flight
        return { ok: false, detail: `provisioning exited ${exitCode}: ${output.slice(-400)}` };
      }
      try {
        const check = await Promise.race([
          fetch(`http://127.0.0.1:${port}/`),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500)),
        ]);
        if (Number((await check).status) > 0) return { ok: true, output };
      } catch { /* not listening yet */ }
    }
    return { ok: false, detail: output.slice(-400) };
  } finally {
    if (exitCode === null) provision.kill();
    await closed;
  }
}

function dumpConfig(host, profileName, home) {
  return run(process.execPath, dshArgs(host, ['--profile', profileName, '--dump-config']), { env: { DSH_HOME: home } });
}

function allowVersion(host, profileName, home, pkg, pluginVersion, hostVersion, allow = true) {
  const args = ['plugin', '--profile', profileName, allow ? 'allow-version' : 'version-revoke', `${pkg}@${pluginVersion}`, '--dsh-version', hostVersion];
  if (allow) args.push('--accept-risk');
  return run(process.execPath, dshArgs(host, args), { env: { DSH_HOME: home } });
}

async function main() {
  // Issue #165 required coverage is enforced BEFORE the gate: even a skipped
  // run fails when the manifest no longer admits the required host, so
  // deleting 0.3.0-rc.2 from release/version.json can never pass quietly.
  const releaseManifest = readRelease();
  if (!supportedHosts(releaseManifest).includes(REQUIRED_WEB_HOST)) {
    console.error(`FAIL: release/version.json hosts no longer admit ${REQUIRED_WEB_HOST} — issue #165 required coverage is gone: ${JSON.stringify(supportedHosts(releaseManifest))}`);
    process.exitCode = 1;
    return;
  }
  if (process.env[GATE] !== '1') {
    console.log(`SKIP: set ${GATE}=1 to run the live DSH install scenarios (real hosts, real install path)`);
    process.exit(0);
  }

  // ---- hosts ----
  const hostRoots = (process.env.ATL_DSH_HOST_DIRS
    ? process.env.ATL_DSH_HOST_DIRS.split(';')
    : ['dsh-alpha4', 'dsh-0.2.3-alpha.3', 'dsh-0.2.3-alpha.1', 'dsh-0.2.2-rc.5', 'dsh-0.3.0-alpha.1', 'dsh-0.3.0-rc.1', 'dsh-0.3.0-rc.2'].map(name => `D:/AgentData/Runtimes/${name}`)).map(dir => path.resolve(dir));
  const hosts = hostRoots.map(dir => {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), 'utf8'));
    return { dir, bin: path.join(dir, 'node_modules', '@deepseek-ai', 'dsh', manifest.bin.dsh), version: manifest.version };
  });
  const byVersion = Object.fromEntries(hosts.map(host => [host.version, host]));
  for (const needed of [...new Set([...WEB_HOSTS, ...REFUSED_HOSTS, ...TUI_CANDIDATES])]) {
    if (!byVersion[needed]) throw new Error(`missing prepared host ${needed} — install it first (npm install --prefix D:/AgentData/Runtimes/dsh-${needed} @deepseek-ai/dsh@${needed})`);
  }

  // ---- artifacts: build once, hash once ----
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'atl-plugin-live-'));
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  // options object: targets list + a fresh out dir INSIDE the checkout (the
  // build refuses out-of-checkout and existing output directories by design —
  // stale artifacts must never ship)
  const bundleOut = path.resolve('dist/plugins/live-' + Date.now());
  fs.rmSync(bundleOut, { recursive: true, force: true });
  const bundles = await buildPlugins({ targets: ['deepseek'], out: bundleOut });
  const webBundleDir = bundles.find(bundle => bundle.target === 'deepseek').path;
  const packedWeb = JSON.parse(spawnSync(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', scratch], { cwd: webBundleDir, encoding: 'utf8', shell: process.platform === 'win32' }).stdout)[0];
  const webTarball = path.join(scratch, packedWeb.filename);
  const webHash = sha256(webTarball);

  // red control: same bundle content, the OLD window range
  const webWindowPackDir = fs.mkdtempSync(path.join(scratch, 'web-window-'));
  const webManifest = JSON.parse(fs.readFileSync(path.join(webBundleDir, 'package.json'), 'utf8'));
  const priorRange = webManifest.engines.dsh;
  webManifest.engines.dsh = OLD_WINDOW;
  fs.writeFileSync(path.join(webBundleDir, 'package.json'), JSON.stringify(webManifest, null, 2) + '\n');
  const packedWindow = JSON.parse(spawnSync(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', webWindowPackDir], { cwd: webBundleDir, encoding: 'utf8', shell: process.platform === 'win32' }).stdout)[0];
  const windowTarball = path.join(webWindowPackDir, packedWindow.filename);
  const windowHash = sha256(windowTarball);
  webManifest.engines.dsh = priorRange;
  fs.writeFileSync(path.join(webBundleDir, 'package.json'), JSON.stringify(webManifest, null, 2) + '\n');

  // root TUI tarball + its window red control
  const packedRoot = JSON.parse(spawnSync(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', scratch], { encoding: 'utf8', shell: process.platform === 'win32' }).stdout)[0];
  const rootTarball = path.join(scratch, packedRoot.filename);
  const rootHash = sha256(rootTarball);
  const rootStaging = fs.mkdtempSync(path.join(os.tmpdir(), 'atl-root-window-'));
  const rootExtract = path.join(rootStaging, 'package');
  const systemTar = process.platform === 'win32' ? `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\tar.exe` : 'tar';
  spawnSync(systemTar, ['-xf', rootTarball, '-C', rootStaging]);
  const rootManifestPath = path.join(rootExtract, 'package.json');
  const rootManifest = JSON.parse(fs.readFileSync(rootManifestPath, 'utf8'));
  rootManifest.engines.dsh = OLD_ROOT_WINDOW;
  fs.writeFileSync(rootManifestPath, JSON.stringify(rootManifest, null, 2) + '\n');
  const rootWindowPackDir = fs.mkdtempSync(path.join(scratch, 'root-window-'));
  const packedRootWindow = JSON.parse(spawnSync(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', rootWindowPackDir], { cwd: rootExtract, encoding: 'utf8', shell: process.platform === 'win32' }).stdout)[0];
  const rootWindowTarball = path.join(rootWindowPackDir, packedRootWindow.filename);
  const rootWindowHash = sha256(rootWindowTarball);

  console.log(`artifacts: web ${path.basename(webTarball)} sha256=${webHash.slice(0, 12)}… | window-control sha256=${windowHash.slice(0, 12)}… | root ${path.basename(rootTarball)} sha256=${rootHash.slice(0, 12)}… | root-window-control sha256=${rootWindowHash.slice(0, 12)}…`);

  let profileSeq = 0;
  const freshProfile = () => {
    const home = freshHome();
    // always a CUSTOM profile name: --from-default-profile refuses shipped
    // names ('web', 'tui', …) as custom targets
    const name = `live-${++profileSeq}-${Date.now().toString(36)}`;
    return { name, home };
  };

  const rowPresent = (host, profileName, home, needle) => {
    const dump = dumpConfig(host, profileName, home);
    return { dump, present: dump.status === 0 && dump.all.includes(needle) };
  };

  // ---- authenticated ATL operation helpers (issue #165 remediation) ----
  // An HTTP answer of any status never proved the plugin works. The admit
  // scenarios now finish with the same act a real session performs: exchange
  // the launch token, open the project panel, and read a snapshot back from
  // the ATL control plane daemon — asserting statuses and structures.

  // The boot banner carries the entry URL with the launch token
  // (dsh-host-authentication-token webserver/entry-url). Same banner the
  // trust install suite parses, on every tested host.
  const entryUrlFrom = output => {
    const match = /dsh web:\s+(http:\/\/127\.0\.0\.1:(\d+)\/?\?token=([A-Za-z0-9_-]+))/.exec(output);
    return match ? match[1] : null;
  };

  async function cookieFor(tokenUrl) {
    const exchange = await fetch(tokenUrl, { redirect: 'manual' });
    const cookie = (exchange.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie, `the token URL did not set a session cookie (status ${exchange.status})`);
    return cookie;
  }

  // The host workspace registry has no headless create path — its GUI remote
  // owns creation — so the scenario seeds the persisted registry with exactly
  // the record the host's own createCanonical writes (dsh-workspace), for a
  // disposable project directory. The host validates the registry at boot:
  // a malformed seed fails the boot loudly, not the assertion.
  function seedWorkspaceRegistry(home, projectDir, title) {
    const file = path.join(home, 'storages', 'workspace.json');
    const existing = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    const rows = (existing && existing.tables && existing.tables.workspaces) || {};
    const order = (existing && existing.global && existing.global.workspaceIds) || [];
    assert.ok(order.length === 0 && Object.keys(rows).length === 0, 'refusing to seed a profile whose workspace registry already holds rows');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      unit: (existing && existing.unit) || { name: 'workspace', version: 2 },
      global: { initialized: true, workspaceIds: [id], archivedSessionIds: [], pinnedSessionIds: [], defaultWorkspaceId: id },
      tables: { workspaces: { [id]: { path: projectDir, title, sessionIds: [], createdAt: now, updatedAt: now } } },
    }, null, 2) + '\n');
    return { id, path: projectDir };
  }

  // The panel open leaves a detached per-project daemon (issue #34). Stop it
  // the way the product does: only after health ties this pid to this project.
  async function stopProjectDaemon(projectDir) {
    let record = null;
    try { record = JSON.parse(fs.readFileSync(path.join(projectDir, '.atl', 'daemon.json'), 'utf8')); } catch { return false; }
    const pid = Number(record.pid || 0);
    const url = `http://127.0.0.1:${record.port}/`;
    const project = fs.realpathSync(projectDir);
    let confirmed = false;
    try {
      const health = await fetch(new URL('/api/health', url), { signal: AbortSignal.timeout(2000) });
      const body = await health.json();
      confirmed = body && body.ok === true && Number(body.pid) === pid && body.project === project;
    } catch { confirmed = false; }
    if (confirmed) {
      try { await fetch(new URL('/api/daemon/shutdown', url), { method: 'POST', signal: AbortSignal.timeout(3000) }); } catch { /* fall through to the liveness wait */ }
    }
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      let gone = true;
      try { process.kill(pid, 0); gone = false; } catch (error) { gone = error.code !== 'EPERM'; }
      if (gone) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    return confirmed;
  }

  // ---- the authenticated acceptance probe (issue #165 remediation), shared
  // by the locally built matrix and the public-source acceptance: install a
  // tarball on a fresh web profile, boot the host, and finish with the same
  // acts a real session performs — launch-token exchange, anonymous fence,
  // workspace listing, panel open, control-plane snapshot, stale-panel
  // refusal. Returns the receipt fields the report records. ----
  async function installAndProbeWeb(host, tarball) {
    const profile = freshProfile();
    const port = 38200 + Math.floor(Math.random() * 2000);
    const provisioned = await provisionWebProfile(host, profile, port);
    assert.ok(provisioned.ok, `web template profile provisions and serves: ${provisioned.detail || 'no HTTP answer in 180s'}`);
    const add = pluginAdd(host, profile.name, profile.home, tarball);
    assert.equal(add.status, 0, `install must succeed on tested host ${host.version}: ${add.all.slice(0, 400)}`);
    assert.equal(/incompatible/i.test(add.stderr), false, 'no incompatibility on a tested host');
    // --dump-config renders only id/name for composed rows (requirements
    // appear solely in refusal stderr), so admission is proven by row
    // presence + the authenticated operation below.
    const { present } = rowPresent(host, profile.name, profile.home, '@depie99/atl-plugin');
    assert.ok(present, 'composed profile must keep the plugin row');

    // A disposable project + a seeded registry row: the panel needs a host
    // workspace, and the registry has no headless create path.
    const projectDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atl-live-project-')));
    seedWorkspaceRegistry(profile.home, projectDir, 'atl-live-install');

    const web = spawn(process.execPath, dshArgs(host, ['--profile', profile.name, '--no-open', '--port', String(port)]), { env: { ...process.env, DSH_HOME: profile.home }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let bootOutput = '';
    let bootExit = null;
    const closed = new Promise(resolve => web.on('close', resolve));
    web.stdout.on('data', chunk => { bootOutput += chunk; });
    web.stderr.on('data', chunk => { bootOutput += chunk; });
    web.on('exit', code => { bootExit = code; });
    try {
      const deadline = Date.now() + 120000;
      let tokenUrl = null;
      while (Date.now() < deadline && !tokenUrl) {
        await new Promise(resolve => setTimeout(resolve, 500));
        tokenUrl = entryUrlFrom(bootOutput);
        if (bootExit !== null && !tokenUrl) {
          throw new Error(`host exited ${bootExit} before printing its entry URL (home ${profile.home}): ${bootOutput.slice(-400)}`);
        }
      }
      assert.ok(tokenUrl, `the host printed no entry URL within 120s (home ${profile.home}): ${bootOutput.slice(-400)}`);
      assert.equal(/skipping profile bundle/i.test(bootOutput), false, 'no composition skip for an admitted bundle');

      const cookie = await cookieFor(tokenUrl);
      const base = tokenUrl.split('?')[0];

      // The token fence: the same ATL route must refuse the anonymous caller.
      const anonymous = await fetch(base + 'api/atl/workspaces', { redirect: 'manual' });
      assert.equal(anonymous.status, 401, 'anonymous workspace access must require authentication');

      const workspaces = await fetch(base + 'api/atl/workspaces', { headers: { cookie } });
      const workspacesBody = await workspaces.text();
      assert.equal(workspaces.status, 200, `authenticated workspaces route must answer 200, got ${workspaces.status} ${workspacesBody.slice(0, 200)}`);
      const rows = (JSON.parse(workspacesBody).workspaces) || [];
      assert.equal(rows.length, 1, 'the seeded workspace is the only registry row');
      assert.equal(rows[0].path, projectDir, 'the registry row names the disposable project');

      const open = await fetch(base + 'api/atl/open', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ project: projectDir }) });
      const openBody = await open.json();
      assert.equal(open.status, 200, `panel open must answer 200: ${JSON.stringify(openBody).slice(0, 200)}`);
      assert.match(String(openBody.id), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'panel open must return a panel id');
      assert.equal(openBody.project, projectDir, 'panel open must name the requested project');

      // The snapshot rides the panel gateway to the ATL control plane daemon.
      const snapshot = await fetch(base + 'api/atl/request', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ id: openBody.id, path: '/api/snapshot', method: 'GET' }) });
      const frame = await snapshot.json();
      assert.equal(snapshot.status, 200, `panel snapshot request must answer 200: ${JSON.stringify(frame).slice(0, 200)}`);
      assert.equal(frame.status, 200, `the control plane answered ${frame.status} for /api/snapshot`);
      const payload = JSON.parse(Buffer.from(frame.body, 'base64').toString('utf8'));
      const inner = payload && payload.snapshot ? payload.snapshot : payload;
      const records = inner && (inner.state ? inner.state.tasks : inner.tasks);
      assert.ok(records && typeof records === 'object', 'the control plane snapshot carries the task records');

      // A stale panel id must fail the probe, never serve a snapshot.
      const bogus = await fetch(base + 'api/atl/request', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ id: '00000000-0000-0000-0000-000000000000', path: '/api/snapshot', method: 'GET' }) });
      assert.equal(bogus.status, 400, 'an unknown panel must be rejected by the gateway');
      assert.equal((await bogus.json()).error, 'Panel expired. Open the project again.');
      return { installExit: add.status, composed: present, anonymousStatus: anonymous.status, workspacesStatus: workspaces.status, panelOpenStatus: open.status, snapshotStatus: frame.status, stalePanelStatus: bogus.status };
    } finally {
      web.kill();
      await closed;
      try { await stopProjectDaemon(projectDir); } catch { /* the idle exit owns leftovers */ }
      try { fs.rmSync(projectDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); } catch { /* temp */ }
    }
  }

  // ---- positive: web plugin admitted, composed, and WORKING on each tested
  // host — the acceptance act is the shared authenticated probe above,
  // never a bare "the socket answered" ----
  for (const version of WEB_HOSTS) {
    scenario(`web.admit.${version}`, () => installAndProbeWeb(byVersion[version], webTarball));
  }

  // ---- post-publication acceptance: the DOCUMENTED public source. Downloads
  // the marketplace archive at ATL_MARKETPLACE_REF, verifies the downloaded
  // tree against its published atl-release.json using THIS checkout's release
  // verifier (the coverage rules cannot drift from the source), ties the
  // manifest's source commit to origin/main, packs those exact bytes, and
  // runs the shared authenticated probe on the required tested host. ----
  let publicSourceReceipt = null;
  scenario('web.public-source.acceptance', async () => {
    const host = byVersion[REQUIRED_WEB_HOST];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atl-public-source-'));
    const fetched = await fetchMarketplaceArchive(MARKETPLACE_REF, path.join(dir, 'marketplace.tar.gz'));
    const tree = extractMarketplaceTree(path.join(dir, 'marketplace.tar.gz'), path.join(dir, 'extract'));
    verifyPluginRelease(tree);
    const manifest = JSON.parse(fs.readFileSync(path.join(tree, 'atl-release.json'), 'utf8'));
    // The marketplace release version is bumped per release PR and is
    // deliberately decoupled from the source plugin version; the acceptance
    // requires self-consistency and records both, not equality.
    const packageVersion = JSON.parse(fs.readFileSync(path.join(tree, 'package.json'), 'utf8')).version;
    assert.equal(manifest.version, packageVersion, 'the published manifest version must match the downloaded package.json');
    // Tie the released source to THIS checkout's history: HEAD resolves in
    // every environment (CI's actions/checkout leaves a detached PR merge
    // HEAD and creates no origin/main ref, so origin/main would silently
    // skip the tie there). The manifest records the source commit in short
    // form. Shallow checkouts (atl-live-scenarios.yml uses fetch-depth 1)
    // hold only the head object, so a failed resolve means "history absent",
    // not "source absent": deepen once, then retry before declaring the
    // released source unverified.
    const head = run('git', ['rev-parse', 'HEAD'], { timeout: 30000 });
    const checkoutHead = head.status === 0 ? head.stdout.trim() : null;
    let releasedSourceTied = null;
    let resolvedSourceCommit = null;
    if (checkoutHead) {
      const resolve = () => run('git', ['rev-parse', '--verify', '--quiet', `${manifest.commit}^{commit}`], { timeout: 30000 });
      let resolved = resolve();
      if (resolved.status !== 0) {
        const shallow = run('git', ['rev-parse', '--is-shallow-repository'], { timeout: 30000 });
        if (shallow.status === 0 && shallow.stdout.trim() === 'true') {
          run('git', ['fetch', '--quiet', '--unshallow', 'origin'], { timeout: 300000 });
          resolved = resolve();
        }
      }
      assert.equal(resolved.status, 0, `the released manifest names source ${manifest.commit}, which does not exist in this checkout — the public bundle does not correspond to verified source`);
      resolvedSourceCommit = resolved.stdout.trim();
      releasedSourceTied = run('git', ['merge-base', '--is-ancestor', resolvedSourceCommit, checkoutHead], { timeout: 30000 }).status === 0;
      assert.ok(releasedSourceTied, `the released manifest names source ${manifest.commit}, which is not part of this checkout's history — the public bundle no longer corresponds to verified source`);
    }
    const packed = JSON.parse(spawnSync(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', dir], { cwd: tree, encoding: 'utf8', shell: process.platform === 'win32' }).stdout)[0];
    publicSourceReceipt = {
      ref: MARKETPLACE_REF,
      archiveSha256: fetched.sha256,
      archiveBytes: fetched.bytes,
      installedVersion: packageVersion,
      sourcePluginVersion: PLUGIN_VERSION,
      sourceCommit: manifest.commit,
      resolvedSourceCommit,
      checkoutHead,
      releasedSourceTied,
      contentFiles: Object.keys(manifest.content.files).length,
      contentSha256: manifest.content.sha256,
      clientSha256: manifest.ui && manifest.ui.deepseek && manifest.ui.deepseek.sha256,
      host: REQUIRED_WEB_HOST,
      ...(await installAndProbeWeb(host, path.join(dir, packed.filename))),
    };
  });

  // ---- the probe must fail without the bundle: on a bare web profile the
  // ATL routes do not exist (404), so an HTTP-stack-only success can never
  // hide a missing plugin ----
  scenario('web.negative.route-needs-bundle', async () => {
    const version = WEB_HOSTS[WEB_HOSTS.length - 1]; // the newest tested host carries the newest API
    const host = byVersion[version];
    const profile = freshProfile();
    const port = 38200 + Math.floor(Math.random() * 2000);
    const provisioned = await provisionWebProfile(host, profile, port);
    assert.ok(provisioned.ok, `bare web profile provisions and serves: ${provisioned.detail || 'no HTTP answer in 180s'}`);
    // NO plugin add — the probe must discriminate on the missing plugin.
    const web = spawn(process.execPath, dshArgs(host, ['--profile', profile.name, '--no-open', '--port', String(port)]), { env: { ...process.env, DSH_HOME: profile.home }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let bootOutput = '';
    let bootExit = null;
    const closed = new Promise(resolve => web.on('close', resolve));
    web.stdout.on('data', chunk => { bootOutput += chunk; });
    web.stderr.on('data', chunk => { bootOutput += chunk; });
    web.on('exit', code => { bootExit = code; });
    try {
      const deadline = Date.now() + 120000;
      let tokenUrl = null;
      while (Date.now() < deadline && !tokenUrl) {
        await new Promise(resolve => setTimeout(resolve, 500));
        tokenUrl = entryUrlFrom(bootOutput);
        if (bootExit !== null && !tokenUrl) {
          throw new Error(`bare host exited ${bootExit} before printing its entry URL: ${bootOutput.slice(-400)}`);
        }
      }
      assert.ok(tokenUrl, `the bare host printed no entry URL within 120s: ${bootOutput.slice(-400)}`);
      const cookie = await cookieFor(tokenUrl);
      const base = tokenUrl.split('?')[0];
      const missing = await fetch(base + 'api/atl/workspaces', { headers: { cookie } });
      assert.equal(missing.status, 404, `without the bundle the ATL route must be absent (404), got ${missing.status}`);
    } finally {
      web.kill();
      await closed;
    }
  });

  // ---- negative: real published untested hosts refuse ----
  for (const version of REFUSED_HOSTS) {
    scenario(`web.refuse.${version}`, async () => {
      const host = byVersion[version];
      const profile = freshProfile();
      // no web provisioning: the install preflight fires on the plain profile
      const add = pluginAdd(host, profile.name, profile.home, webTarball);
      assert.notEqual(add.status, 0, `install must be refused on untested host ${version}`);
      assert.match(add.all, /incompatible|allow-version/i, `refusal names the incompatibility and the exemption path: ${add.all.slice(0, 300)}`);
      const { present } = rowPresent(host, profile.name, profile.home, '@depie99/atl-plugin');
      assert.equal(present, false, 'composition must not keep a refused bundle row');
    });
  }

  // ---- the behavior change itself: the alternation refuses 0.2.3-alpha.3
  // on a host whose preflight is active (alpha.4), while the OLD window
  // admitted it (red control below) ----
  // ---- red control: the OLD window manifest admits 0.2.3-alpha.3 on the
  // alpha.3 host (no preflight there), while the alternation refuses the
  // same pair on alpha.4 — the pair proves the suite discriminates. The two
  // legs use separate hosts where each mechanism is active. ----
  scenario('web.redcontrol.window-admits-alpha3', () => {
    const host = byVersion['0.2.3-alpha.3'];
    const windowProfile = freshProfile();
    const add = pluginAdd(host, windowProfile.name, windowProfile.home, windowTarball);
    assert.equal(add.status, 0, 'the prior window manifest admits 0.2.3-alpha.3 — if this fails the red control no longer discriminates');
    const { present } = rowPresent(host, windowProfile.name, windowProfile.home, '@depie99/atl-plugin');
    assert.ok(present, 'the window-built bundle composes on alpha.3');
  });

  // ---- allow-version exemption on rc.5: exact pair, persisted, and the
  // exempted install then succeeds ----
  scenario('web.allowversion.0.2.2-rc.5', () => {
    const host = byVersion['0.2.2-rc.5'];
    const profile = freshProfile();
    // no web provisioning: preflight + composition checks need no web server
    const refused = pluginAdd(host, profile.name, profile.home, webTarball);
    assert.notEqual(refused.status, 0, 'precondition: refused without the exemption');
    const allow = allowVersion(host, profile.name, profile.home, '@depie99/atl-plugin', PLUGIN_VERSION, '0.2.2-rc.5', true);
    assert.equal(allow.status, 0, `allow-version must register the exact pair: ${allow.all.slice(0, 200)}`);
    const exempt = path.join(profile.home, 'profiles', profile.name, 'compatibility.json');
    assert.ok(fs.existsSync(exempt), 'the exemption persists in the profile compatibility.json');
    const add = pluginAdd(host, profile.name, profile.home, webTarball);
    assert.equal(add.status, 0, 'install succeeds under the exact-pair exemption');
    const { present } = rowPresent(host, profile.name, profile.home, '@depie99/atl-plugin');
    assert.ok(present, 'exempted bundle composes');
  });

  // ---- blocked host: dsh 0.2.3-alpha.1 cannot boot any command (upstream
  // packaging defect — its dsh-app-boot imports an export its resolved
  // loader does not ship). Recorded as BLOCKED, excluded from the matrix. ----
  scenario('blocked.0.2.3-alpha.1-recorded', () => {
    const host = byVersion['0.2.3-alpha.1'];
    const probe = run(process.execPath, dshArgs(host, ['--version']), { env: { DSH_HOME: freshHome() }, timeout: 60000 });
    const crashedAtLoad = probe.all.includes('cordis-plugin-loader') && probe.all.includes('EntryValidationError');
    if (!crashedAtLoad) {
      // the host became bootable — the BLOCKED note no longer applies and the
      // refusal matrix should grow an alpha.1 row
      console.log('NOTE: dsh 0.2.3-alpha.1 boots again; consider adding its refusal row back');
    }
    assert.ok(crashedAtLoad, 'the recorded BLOCKED state (upstream loader/export mismatch) still holds');
  });

  // ---- root TUI bundle: admitted on evidence-backed candidates, refused elsewhere ----
  for (const version of TUI_CANDIDATES) {
    scenario(`tui.admit.${version}`, () => {
      const host = byVersion[version];
      const profile = freshProfile();
      const add = pluginAdd(host, profile.name, profile.home, rootTarball);
      assert.equal(add.status, 0, `root TUI bundle installs on ${version}: ${add.all.slice(0, 300)}`);
      const { present, dump } = rowPresent(host, profile.name, profile.home, 'atl-trust-tui');
      assert.ok(present, `composed profile keeps the TUI row (${path.basename(rootTarball)}); dump: ${dump.all.slice(0, 300)}`);
    });
  }
  scenario('tui.refuse.0.2.2-rc.5', () => {
    const host = byVersion['0.2.2-rc.5'];
    const profile = freshProfile();
    const add = pluginAdd(host, profile.name, profile.home, rootTarball);
    assert.notEqual(add.status, 0, 'root TUI bundle refused on an untested host');
  });

  // red control for the ROOT manifest: under includePrerelease the old
  // window ADMITS every 0.3.0 prerelease — including rc.2/alpha.2-style
  // untested neighbours that the alternation refuses. Those versions are not
  // published, so the discrimination is provable at the evaluation-semantics
  // level only (disclosed; the install-path proof is the web red control).
  scenario('tui.redcontrol.window-semver', () => {
    const semver = require('semver');
    for (const neighbour of ['0.3.0-rc.2', '0.2.3-alpha.5', '0.2.4-0']) {
      assert.equal(semver.satisfies(neighbour, OLD_ROOT_WINDOW, { includePrerelease: true }), true, `the prior root window ADMITS ${neighbour} — the untested-prerelease defect the TUI list removes; if this fails the red control no longer discriminates`);
      assert.equal(semver.satisfies(neighbour, tuiEnginesRange(readRelease()), { includePrerelease: true }), false, `the TUI alternation refuses ${neighbour}`);
    }
    void rootWindowTarball; // packed and hashed for the evidence record
  });

  // ---- semver discrimination: the TUI window vs alternation differ only on
  // unpublished neighbours, so the honest automatable check is the host
  // evaluation semantics themselves (the host bundles semver internally and
  // is not require-resolvable; the repo's semver is the same library family
  // — disclosed). The live TUI red control stays as the install-path proof.
  scenario('hostsemver.build-metadata', () => {
    const semver = require('semver');
    const webRange = dshEnginesRange(readRelease());
    assert.equal(semver.satisfies('0.3.0-rc.3', webRange, { includePrerelease: true }), false, 'the NEXT rc after a tested host is refused');
    assert.equal(semver.satisfies('0.3.0', webRange, { includePrerelease: true }), false, 'the untested final release is refused');
    assert.equal(semver.satisfies('0.2.3-alpha.5', webRange, { includePrerelease: true }), false, 'the NEXT alpha after a tested host is refused');
    assert.equal(semver.satisfies('0.3.0-rc.1+next', webRange, { includePrerelease: true }), true, 'build metadata compares equal for a tested host (hashes, not versions, pin artifacts)');
    const tuiRange = tuiEnginesRange(readRelease());
    assert.equal(semver.satisfies('0.2.3-alpha.3', tuiRange, { includePrerelease: true }), true, 'the TUI list admits alpha.3 (live-checked)');
    assert.equal(semver.satisfies('0.2.3-alpha.2', tuiRange, { includePrerelease: true }), false, 'the TUI list refuses the alpha below its floor');
  });

  // ---- report ----
  // A required scenario that is not registered is a silent skip: fail instead.
  const requiredScenario = `web.admit.${REQUIRED_WEB_HOST}`;
  if (!results.some(row => row.id === requiredScenario)) {
    console.error(`FAIL: the required live scenario ${requiredScenario} (issue #165) is not registered — verification fails rather than silently skipping it`);
    process.exitCode = 1;
    return;
  }
  let failures = 0;
  for (const r of results) {
    try {
      await r.run();
      r.ok = true;
      console.log(`PASS ${r.id}`);
    } catch (error) {
      failures += 1;
      r.detail = sanitized(error && error.message || error).slice(0, 500);
      r.transport = Boolean(error && error.transport);
      console.log(`FAIL${r.transport ? ' [transport]' : ''} ${r.id}: ${r.detail}`);
    }
  }
  fs.mkdirSync(path.resolve('.atl-evidence/plugin-dsh-live'), { recursive: true });
  fs.writeFileSync(path.resolve('.atl-evidence/plugin-dsh-live/report.json'), JSON.stringify({
    run_id: `plugin-dsh-live-${Date.now()}`,
    artifacts: { web: webHash, webWindowControl: windowHash, root: rootHash, rootWindowControl: rootWindowHash },
    pluginVersion: PLUGIN_VERSION,
    webRange: dshEnginesRange(readRelease()),
    publicSource: publicSourceReceipt,
    scenarios: results.map(({ id, ok, detail, transport }) => ({ scenario_id: id, status: ok ? 'pass' : 'fail', ...(transport ? { class: 'transport' } : {}), detail })),
  }, null, 2));
  console.log(failures === 0 ? `PASS: ${results.length} live install scenarios on real hosts` : `FAIL: ${failures} of ${results.length} live scenarios`);
  // keep failed scenarios' profile homes for post-mortem; clean the passing ones
  const keep = new Set(results.filter(r => !r.ok).flatMap(r => (String(r.detail).match(/atl-dsh-home-[^\\/]*/g) || [])));
  for (const home of homes) {
    if (!keep.has(path.basename(home))) fs.rmSync(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
  }
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch(error => {
  console.error('FATAL', error);
  process.exit(1);
});
