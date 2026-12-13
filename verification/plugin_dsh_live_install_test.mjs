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
//   web.admit.<version>            installed + composed + serves
//   web.refuse.<version>           install refused; composition skips the row
//   web.allowversion.<version>     exact-pair exemption persists and works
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
import { buildPlugins } from '../scripts/build-plugins.mjs';
import { dshEnginesRange, readRelease } from '../dsh/packaging/host-range.mjs';

const GATE = 'ATL_PLUGIN_DSH_E2E';
const OLD_WINDOW = '>=0.2.3-alpha.3 <0.3.0';
const OLD_ROOT_WINDOW = OLD_WINDOW; // the prior root manifest window (admitted 0.2.3-alpha.3, refused 0.3.0-rc.1)
const WEB_HOSTS = ['0.2.3-alpha.4', '0.3.0-alpha.1', '0.3.0-rc.1']; // tested web hosts (release/version.json hosts)
const REFUSED_HOSTS = ['0.2.2-rc.5', '0.2.3-alpha.1']; // published, never tested
const TUI_CANDIDATES = ['0.2.3-alpha.4', '0.3.0-alpha.1', '0.3.0-rc.1', '0.2.3-alpha.3']; // root TUI: prior window admitted alpha.3 — live checks decide retention
const PLUGIN_VERSION = JSON.parse(fs.readFileSync(new URL('../.codex-plugin/plugin.json', import.meta.url), 'utf8')).version;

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

function dumpConfig(host, profileName, home) {
  return run(process.execPath, dshArgs(host, ['--profile', profileName, '--dump-config']), { env: { DSH_HOME: home } });
}

function allowVersion(host, profileName, home, pkg, pluginVersion, hostVersion, allow = true) {
  const args = ['plugin', '--profile', profileName, allow ? 'allow-version' : 'version-revoke', `${pkg}@${pluginVersion}`, '--dsh-version', hostVersion];
  if (allow) args.push('--accept-risk');
  return run(process.execPath, dshArgs(host, args), { env: { DSH_HOME: home } });
}

async function main() {
  if (process.env[GATE] !== '1') {
    console.log(`SKIP: set ${GATE}=1 to run the live DSH install scenarios (real hosts, real install path)`);
    process.exit(0);
  }

  // ---- hosts ----
  const hostRoots = (process.env.ATL_DSH_HOST_DIRS
    ? process.env.ATL_DSH_HOST_DIRS.split(';')
    : ['dsh-alpha4', 'dsh-0.3.0-alpha.1', 'dsh-0.3.0-rc.1'].map(name => `D:/AgentData/Runtimes/${name}`)).map(dir => path.resolve(dir));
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
  const bundles = await buildPlugins(['deepseek']);
  const webBundleDir = bundles.find(bundle => bundle.target === 'deepseek').path;
  const packedWeb = JSON.parse(spawnSync(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', scratch], { cwd: webBundleDir, encoding: 'utf8', shell: process.platform === 'win32' }).stdout)[0];
  const webTarball = path.join(scratch, packedWeb.filename);
  const webHash = sha256(webTarball);

  // red control: same bundle content, the OLD window range
  const webManifest = JSON.parse(fs.readFileSync(path.join(webBundleDir, 'package.json'), 'utf8'));
  const priorRange = webManifest.engines.dsh;
  webManifest.engines.dsh = OLD_WINDOW;
  fs.writeFileSync(path.join(webBundleDir, 'package.json'), JSON.stringify(webManifest, null, 2) + '\n');
  const packedWindow = JSON.parse(spawnSync(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', scratch], { cwd: webBundleDir, encoding: 'utf8', shell: process.platform === 'win32' }).stdout)[0];
  const windowTarball = path.join(scratch, packedWindow.filename);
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
  const packedRootWindow = JSON.parse(spawnSync(npm, ['pack', '--ignore-scripts', '--json', '--pack-destination', scratch], { cwd: rootExtract, encoding: 'utf8', shell: process.platform === 'win32' }).stdout)[0];
  const rootWindowTarball = path.join(scratch, packedRootWindow.filename);
  const rootWindowHash = sha256(rootWindowTarball);

  console.log(`artifacts: web ${path.basename(webTarball)} sha256=${webHash.slice(0, 12)}… | window-control sha256=${windowHash.slice(0, 12)}… | root ${path.basename(rootTarball)} sha256=${rootHash.slice(0, 12)}… | root-window-control sha256=${rootWindowHash.slice(0, 12)}…`);

  let profileSeq = 0;
  const freshProfile = () => ({ name: `live-${++profileSeq}-${Date.now().toString(36)}`, home: freshHome() });

  const rowPresent = (host, profileName, home, needle) => {
    const dump = dumpConfig(host, profileName, home);
    return { dump, present: dump.status === 0 && dump.all.includes(needle) };
  };

  // ---- positive: web plugin admitted and composed on each tested host ----
  for (const version of WEB_HOSTS) {
    scenario(`web.admit.${version}`, async () => {
      const host = byVersion[version];
      const profile = freshProfile();
      const add = pluginAdd(host, profile.name, profile.home, webTarball);
      assert.equal(add.status, 0, `install must succeed on tested host ${version}: ${add.all.slice(0, 400)}`);
      assert.equal(/incompatible/i.test(add.stderr), false, 'no incompatibility on a tested host');
      const { present, dump } = rowPresent(host, profile.name, profile.home, '@depie99/atl-plugin');
      assert.ok(present, `composed profile must keep the plugin row; dump head: ${dump.all.slice(0, 300)}`);
      assert.ok(dump.all.includes(dshEnginesRange(readRelease())), 'the composed row carries the exact alternation');
      // the served plugin UI answers on the host web surface (admission end to end)
      const port = 38200 + Math.floor(Math.random() * 2000);
      const web = spawn(process.execPath, dshArgs(host, ['--profile', profile.name, 'web', '--no-open', '--port', String(port)]), { env: { ...process.env, DSH_HOME: profile.home }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let stderrTail = '';
      web.stderr.on('data', chunk => { stderrTail = (stderrTail + chunk).slice(-2000); });
      try {
        const deadline = Date.now() + 30000;
        let served = false;
        while (Date.now() < deadline && !served) {
          await new Promise(resolve => setTimeout(resolve, 500));
          try {
            const res = fetch(`http://127.0.0.1:${port}/`);
            const check = await Promise.race([res, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500))]);
            served = (await check).ok;
          } catch { /* not listening yet */ }
        }
        assert.ok(served, `the host web surface serves with the plugin composed (stderr tail: ${stderrTail.slice(0, 200)})`);
        assert.equal(/skipping profile bundle/i.test(stderrTail), false, 'no composition skip for an admitted bundle');
      } finally {
        web.kill();
      }
    });
  }

  // ---- negative: real published untested hosts refuse ----
  for (const version of REFUSED_HOSTS) {
    scenario(`web.refuse.${version}`, () => {
      const host = byVersion[version];
      const profile = freshProfile();
      const add = pluginAdd(host, profile.name, profile.home, webTarball);
      assert.notEqual(add.status, 0, `install must be refused on untested host ${version}`);
      assert.match(add.all, /incompatible|allow-version/i, `refusal names the incompatibility and the exemption path: ${add.all.slice(0, 300)}`);
      const { present } = rowPresent(host, profile.name, profile.home, '@depie99/atl-plugin');
      assert.equal(present, false, 'composition must not keep a refused bundle row');
    });
  }

  // ---- red control: the OLD window manifest admits an untested host ----
  scenario('web.redcontrol.window-admits-untested', () => {
    const host = byVersion['0.2.3-alpha.1'];
    const profile = freshProfile();
    const add = pluginAdd(host, profile.name, profile.home, windowTarball);
    assert.equal(add.status, 0, 'the prior window manifest admits 0.2.3-alpha.1 — this is the defect the alternation removes; if this fails the red control no longer discriminates');
  });

  // ---- allow-version exemption: exact pair, persisted, revocable ----
  scenario('web.allowversion.0.2.3-alpha.1', () => {
    const host = byVersion['0.2.3-alpha.1'];
    const profile = freshProfile();
    const refused = pluginAdd(host, profile.name, profile.home, webTarball);
    assert.notEqual(refused.status, 0, 'precondition: refused without the exemption');
    const allow = allowVersion(host, profile.name, profile.home, '@depie99/atl-plugin', PLUGIN_VERSION, '0.2.3-alpha.1', true);
    assert.equal(allow.status, 0, `allow-version must register the exact pair: ${allow.all.slice(0, 200)}`);
    const exempt = path.join(profile.home, 'profiles', profile.name, 'compatibility.json');
    assert.ok(fs.existsSync(exempt), 'the exemption persists in the profile compatibility.json');
    const add = pluginAdd(host, profile.name, profile.home, webTarball);
    assert.equal(add.status, 0, 'install succeeds under the exact-pair exemption');
    const { present } = rowPresent(host, profile.name, profile.home, '@depie99/atl-plugin');
    assert.ok(present, 'exempted bundle composes');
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

  // red control for the ROOT manifest: the old window refused 0.3.0-rc.1 — a
  // host the TUI list now admits (the old defect ran the other direction).
  scenario('tui.redcontrol.window-refuses-rc1', () => {
    const host = byVersion['0.3.0-rc.1'];
    const profile = freshProfile();
    const add = pluginAdd(host, profile.name, profile.home, rootWindowTarball);
    assert.notEqual(add.status, 0, 'the prior root window refuses 0.3.0-rc.1 — this is the defect the TUI list removes; if this fails the red control no longer discriminates');
  });

  // ---- the host's own semver: build metadata compares equal (recorded semantics) ----
  scenario('hostsemver.build-metadata', () => {
    let semver = null;
    for (const host of hosts) {
      try {
        semver = require(require.resolve('semver', { paths: [host.dir] }));
        break;
      } catch { /* next host */ }
    }
    assert.ok(semver, 'the host tree exposes a semver module');
    assert.equal(semver.satisfies('0.3.0-rc.1+next', dshEnginesRange(readRelease()), { includePrerelease: true }), false, 'build-metadata twin of an UNTESTED neighbour is still refused');
    assert.equal(semver.satisfies('0.3.0-rc.1+next', '0.3.0-rc.1', { includePrerelease: true }), true, 'build metadata compares equal for a tested host (hashes, not versions, pin artifacts)');
  });

  // ---- report ----
  let failures = 0;
  const homes = [];
  for (const r of results) {
    try {
      await r.run();
      r.ok = true;
      console.log(`PASS ${r.id}`);
    } catch (error) {
      failures += 1;
      r.detail = String(error && error.message || error).slice(0, 500);
      console.log(`FAIL ${r.id}: ${r.detail}`);
    }
  }
  fs.mkdirSync(path.resolve('.atl-evidence/plugin-dsh-live'), { recursive: true });
  fs.writeFileSync(path.resolve('.atl-evidence/plugin-dsh-live/report.json'), JSON.stringify({
    run_id: `plugin-dsh-live-${Date.now()}`,
    artifacts: { web: webHash, webWindowControl: windowHash, root: rootHash, rootWindowControl: rootWindowHash },
    pluginVersion: PLUGIN_VERSION,
    webRange: dshEnginesRange(readRelease()),
    scenarios: results.map(({ id, ok, detail }) => ({ scenario_id: id, status: ok ? 'pass' : 'fail', detail })),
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
