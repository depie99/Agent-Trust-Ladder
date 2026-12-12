#!/usr/bin/env node
// ============================================================================
// dsh_trust_install_test.mjs - P5 clean-install conformance for the ATL DSH
// trust surfaces (atl-marketplace #12/#13/#14: clean install + plugin config).
//
// It proves, against the REAL built package and a REAL DSH host, on a COPY of
// the prepared DSH_HOME, with a free ephemeral port:
//   1. the package builds from dsh/packaging/build-atl-trust-package.mjs
//      (real host plugin, never the --probe-host fixture),
//   2. npm installs the tarball into the web profile and the bundle is added
//      to dsh.profile.bundles,
//   3. the host reports its version and the plugin is in --dump-config,
//   4. the host boots and GET /api/atl/trust/snapshot answers with a JSON
//      snapshot only behind the token fence (no cookie => refused),
//   5. plugins.bundle.config renders the ATL card with three settings switches,
//   6. npm uninstall + bundle removal leaves the host booting clean.
//
// The host under test is .local/dsh-<version> for ATL_DSH_HOST if set, else the
// release pin (release/version.json "host"). A candidate host is an evidence
// run: it never widens the shipped engines.dsh claim (issue #149) - the claim
// changes only through release/version.json "hosts".
//
// No skips. Every step that shells out prints the exact command and exit status
// on failure and exits non-zero.
//
// Run: node verification/dsh_trust_install_test.mjs
//      ATL_DSH_HOST=0.3.0-rc.1 node verification/dsh_trust_install_test.mjs
// ============================================================================
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ATL = path.resolve(HERE, "..");
const WORKSPACE = path.resolve(ATL, "..");
const RELEASE = JSON.parse(fs.readFileSync(path.join(ATL, "release/version.json"), "utf8"));
// ATL_DSH_HOST selects a candidate host for an evidence run (issue #149);
// default is the release pin. An unlisted version warns - it never widens the
// shipped engines.dsh claim, which only changes through release/version.json.
const HOST_VERSION = process.env.ATL_DSH_HOST || RELEASE.host;
if (HOST_VERSION !== RELEASE.host && !(Array.isArray(RELEASE.hosts) ? RELEASE.hosts : [RELEASE.host]).includes(HOST_VERSION)) {
  console.warn("[atl] ATL_DSH_HOST " + HOST_VERSION + " is not in release/version.json hosts; evidence run only, not a supported-host claim");
}
const HOST_INSTALL = path.join(WORKSPACE, ".local", "dsh-" + HOST_VERSION);
const DSH_CLI = path.join(HOST_INSTALL, "node_modules/@deepseek-ai/dsh/lib/bin.js");
const HOME_SRC = path.join(WORKSPACE, ".local/dsh-home");
const SCRATCH = path.join(WORKSPACE, ".local/scratch/install-test");
const HOME = path.join(SCRATCH, "dsh-home");
const PROFILE = path.join(HOME, "profiles/web");
const PROFILE_PKG = path.join(PROFILE, "package.json");
const ROOT_PATCH = path.join(SCRATCH, "trust-root.yml");
const PKG_OUT = path.join(SCRATCH, "atl-trust-dsh-build");
const NPM_CACHE = path.join(WORKSPACE, ".local/npm-cache");
const BUILD_SCRIPT = path.join(ATL, "dsh/packaging/build-atl-trust-package.mjs");
const PACKAGE_NAME = "@depie99/dsh-atl-trust";
const HOST_ROW_ID = "atl-trust";
const TOGGLE_LABELS = [
  "Verdict in chat",
  "Gate indicators",
  "Session panel section",
];
const LOG = [];

function log(line) {
  LOG.push(line);
  console.log(line);
}
function tail(text, limit) {
  const value = String(text || "");
  const max = limit || 4000;
  return value.length > max ? "..." + value.slice(value.length - max) : value;
}
function fail(step, error, detail) {
  const message = error && error.message ? error.message : String(error);
  const lines = ["", "FAIL " + step, "  reason: " + message];
  if (detail && detail.command) lines.push("  command: " + detail.command);
  if (detail && detail.status !== undefined && detail.status !== null) lines.push("  exit: " + detail.status);
  if (detail && detail.signal) lines.push("  signal: " + detail.signal);
  if (detail && detail.stdout) lines.push("  stdout: " + tail(detail.stdout));
  if (detail && detail.stderr) lines.push("  stderr: " + tail(detail.stderr));
  const text = lines.join("\n");
  console.error(text);
  try {
    fs.mkdirSync(SCRATCH, { recursive: true });
    fs.writeFileSync(path.join(SCRATCH, "failure.log"), text + "\n");
  } catch {
    /* evidence is best effort */
  }
  process.exitCode = 1;
}
function run(cmd, args, options) {
  const settings = options || {};
  const command = [cmd].concat(args).join(" ");
  const result = spawnSync(cmd, args, {
    cwd: settings.cwd || WORKSPACE,
    env: { ...process.env, ...(settings.env || {}) },
    encoding: "utf8",
    timeout: settings.timeout || 600000,
    maxBuffer: 64 * 1024 * 1024,
  });
  const detail = { command, status: result.status, signal: result.signal, stdout: result.stdout, stderr: result.stderr };
  if (result.error) throw Object.assign(new Error(command + " could not start: " + result.error.message), { detail });
  if (result.status !== 0) throw Object.assign(new Error(command + " exited " + result.status), { detail });
  return { command, status: result.status, stdout: result.stdout || "", stderr: result.stderr || "" };
}
function profileJson() {
  return JSON.parse(fs.readFileSync(PROFILE_PKG, "utf8"));
}
function writeProfileJson(value) {
  fs.writeFileSync(PROFILE_PKG, JSON.stringify(value, null, 2) + "\n");
}
function bundleList() {
  const pkg = profileJson();
  const dsh = pkg.dsh && typeof pkg.dsh === "object" ? pkg.dsh : {};
  const profile = dsh.profile && typeof dsh.profile === "object" ? dsh.profile : {};
  return Array.isArray(profile.bundles) ? profile.bundles.slice() : [];
}
function setBundleList(bundles) {
  const pkg = profileJson();
  pkg.dsh = pkg.dsh && typeof pkg.dsh === "object" ? pkg.dsh : {};
  pkg.dsh.profile = pkg.dsh.profile && typeof pkg.dsh.profile === "object" ? pkg.dsh.profile : {};
  pkg.dsh.profile.bundles = bundles;
  writeProfileJson(pkg);
}
// Strip any ATL install out of the copied profile (package.json, lock, node_modules).
// Returns true when something was removed.
function stripAtFromProfile() {
  let removed = false;
  const pkg = profileJson();
  if (pkg.dependencies && Object.prototype.hasOwnProperty.call(pkg.dependencies, PACKAGE_NAME)) {
    delete pkg.dependencies[PACKAGE_NAME];
    removed = true;
  }
  const bundles = bundleList().filter((name) => name !== PACKAGE_NAME);
  if (bundles.length !== bundleList().length) {
    setBundleList(bundles);
    removed = true;
  }
  const lockPath = path.join(PROFILE, "package-lock.json");
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    const packages = lock.packages && typeof lock.packages === "object" ? lock.packages : null;
    if (packages) {
      if (packages["node_modules/" + PACKAGE_NAME]) {
        delete packages["node_modules/" + PACKAGE_NAME];
        removed = true;
      }
      if (packages[""] && packages[""].dependencies) delete packages[""].dependencies[PACKAGE_NAME];
    }
    if (lock.dependencies && lock.dependencies[PACKAGE_NAME]) {
      delete lock.dependencies[PACKAGE_NAME];
      removed = true;
    }
    if (removed) fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
  }
  const installed = path.join(PROFILE, "node_modules", PACKAGE_NAME);
  if (fs.existsSync(installed)) {
    fs.rmSync(installed, { recursive: true, force: true });
    removed = true;
  }
  const scope = path.join(PROFILE, "node_modules", PACKAGE_NAME.split("/")[0]);
  if (fs.existsSync(scope) && fs.readdirSync(scope).length === 0) fs.rmdirSync(scope);
  return removed;
}

function pickPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : null;
      server.close(() => (port ? resolve(port) : reject(new Error("could not allocate an ephemeral port"))));
    });
  });
}
function httpRequest(url, headers) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { headers: headers || {}, timeout: 30000 }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () =>
        resolve({
          status: response.statusCode,
          headers: response.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
    request.on("timeout", () => request.destroy(new Error("HTTP timeout: " + url)));
    request.on("error", reject);
  });
}
function cookieFrom(setCookie) {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const entry of list) {
    const match = /^([^=;]+)=([^;]*)/.exec(String(entry));
    if (match) return match[1] + "=" + match[2];
  }
  return null;
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class HostProcess {
  constructor() {
    this.child = null;
    this.stdout = "";
    this.stderr = "";
    this.url = null;
    this.tokenUrl = null;
    this.exit = null;
    this.command = "";
  }
  async start(port, cwd, patch) {
    const args = [DSH_CLI, "--profile", "web", ...(patch ? ["--patch", patch] : []), "--no-open", "--port", String(port)];
    this.command = "cd " + (cwd || WORKSPACE) + " && " + [process.execPath, ...args].join(" ");
    this.child = spawn(process.execPath, args, {
      cwd: cwd || WORKSPACE,
      env: { ...process.env, DSH_HOME: HOME },
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stderr.setEncoding("utf8");
    this.child.stdout.on("data", (chunk) => {
      this.stdout += chunk;
    });
    this.child.stderr.on("data", (chunk) => {
      this.stderr += chunk;
    });
    this.child.on("exit", (code, signal) => {
      this.exit = { code, signal };
    });
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      const match = /dsh web:\s+(http:\/\/127\.0\.0\.1:(\d+)\/?\?token=([A-Za-z0-9_-]+))/.exec(this.stdout);
      if (match) {
        this.url = "http://127.0.0.1:" + match[2] + "/";
        this.tokenUrl = match[1];
        if (Number(match[2]) !== port) {
          throw Object.assign(new Error("host bound port " + match[2] + ", expected " + port), {
            detail: { command: this.command, status: this.exit ? this.exit.code : "running", stdout: this.stdout, stderr: this.stderr },
          });
        }
        return this;
      }
      if (this.exit) {
        throw Object.assign(new Error(this.command + " exited before printing its URL"), {
          detail: { command: this.command, status: this.exit.code, signal: this.exit.signal, stdout: this.stdout, stderr: this.stderr },
        });
      }
      await sleep(200);
    }
    throw Object.assign(new Error(this.command + " printed no dsh web URL within 180s"), {
      detail: { command: this.command, status: this.exit ? this.exit.code : "running", stdout: this.stdout, stderr: this.stderr },
    });
  }
  async stop() {
    if (!this.child || this.exit) return;
    this.child.kill("SIGTERM");
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && !this.exit) await sleep(100);
    if (!this.exit) {
      this.child.kill("SIGKILL");
      const hard = Date.now() + 5000;
      while (Date.now() < hard && !this.exit) await sleep(100);
    }
  }
}

async function authenticate(host) {
  const tokenResponse = await httpRequest(host.tokenUrl);
  const cookie = cookieFrom(tokenResponse.headers["set-cookie"]);
  assert.ok(cookie, "the token URL did not set the process cookie (status " + tokenResponse.status + ")");
  return cookie;
}

async function assertSnapshotFence(host, cookie, label) {
  const route = host.url + "api/atl/trust/snapshot";
  const anonymous = await httpRequest(route);
  log("  [" + label + "] no-cookie GET " + route + " -> " + anonymous.status);
  if (anonymous.status === 200) {
    throw new Error("token fence broken: /api/atl/trust/snapshot answered 200 without the process cookie");
  }
  assert.ok([302, 401, 403].includes(anonymous.status), "expected a token-fence refusal, got status " + anonymous.status);
  const authenticated = await httpRequest(route, { cookie });
  log("  [" + label + "] cookie GET    " + route + " -> " + authenticated.status);
  if (authenticated.status !== 200) {
    throw Object.assign(new Error("authenticated snapshot route answered " + authenticated.status + " (expected 200)"), {
      detail: { command: host.command, status: authenticated.status, stdout: host.stdout, stderr: host.stderr },
    });
  }
  assert.match(String(authenticated.headers["content-type"] || ""), /application\/json/);
  assert.equal(String(authenticated.headers["cache-control"] || ""), "no-store");
  const snapshot = JSON.parse(authenticated.body);
  for (const key of ["healthy", "rung", "verdict", "questions", "gates", "config"]) {
    assert.ok(key in snapshot, "snapshot is missing the " + key + " field");
  }
  assert.equal(snapshot.version, 1, "snapshot.version must be 1");
  assert.equal(snapshot.healthy, true, "the seeded workspace must produce a healthy snapshot");
  return { anonymous, authenticated, snapshot };
}

async function assertConfigCard(host, stepLabel) {
  const { chromium } = await import("playwright");
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  const browser = await chromium.launch({ headless: true, executablePath });
  const context = await browser.newContext();
  const page = await context.newPage();
  const consoleLines = [];
  page.on("console", (message) => consoleLines.push(message.type() + ": " + message.text()));
  page.on("pageerror", (error) => consoleLines.push("pageerror: " + error.message));
  try {
    await page.goto(host.tokenUrl, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.goto(host.url, { waitUntil: "domcontentloaded", timeout: 60000 });
    // The host hydrates its first-run overlay after the shell. On alpha.4 the
    // overlay has no dialog role, and its button can appear after the sidebar.
    const continueButton = page.getByText("Continue", { exact: true }).first();
    const dismissPreview = async (timeout) => {
      const visible = await continueButton.waitFor({ state: "visible", timeout }).then(() => true, () => false);
      if (!visible) return false;
      await continueButton.click({ timeout: 10000 });
      await continueButton.waitFor({ state: "hidden", timeout: 10000 });
      log("  [" + stepLabel + "] dismissed the first-run Preview Notice");
      return true;
    };
    const loginHeading = page.getByRole("heading", { name: "Get started", exact: true });
    const dismissLogin = async (timeout) => {
      const visible = await loginHeading.waitFor({ state: "visible", timeout }).then(() => true, () => false);
      if (!visible) return false;
      const login = page.locator('[role="presentation"]').filter({ has: loginHeading });
      await login.getByRole("button", { name: "Close", exact: true }).first().click({ timeout: 10000 });
      await loginHeading.waitFor({ state: "hidden", timeout: 10000 });
      log("  [" + stepLabel + "] closed the optional sign-in prompt without credentials");
      return true;
    };
    await dismissPreview(8000);
    await dismissLogin(8000);
    // Open the host Plugins page after the first-run overlays have cleared.
    const pluginsNav = [
      page.getByLabel("Plugins", { exact: true }),
      page.getByRole("button", { name: /^plugins$/i }),
      page.getByRole("link", { name: /^plugins$/i }),
      page.getByRole("tab", { name: /^plugins$/i }),
      page.getByText("Plugins", { exact: true }),
    ];
    let opened = false;
    let clickError;
    for (const locator of pluginsNav) {
      if ((await locator.count()) === 0) continue;
      try {
        await locator.first().click({ timeout: 5000 });
        opened = true;
        break;
      } catch (error) {
        clickError = error;
        const previewDismissed = await dismissPreview(1000);
        const loginDismissed = await dismissLogin(1000);
        if (previewDismissed || loginDismissed) {
          await locator.first().click({ timeout: 10000 });
          opened = true;
          break;
        }
      }
    }
    if (!opened) throw new Error("could not open the Plugins page from the sidebar: " + (clickError?.message ?? "no matching control"));
    await page.getByText("Installed plugins").first().waitFor({ timeout: 30000 }).catch(() => {});
    // Open the installed ATL bundle's detail page (label is the package name).
    const bundleLinks = [
      page.getByText(PACKAGE_NAME, { exact: false }),
      page.getByText("Agent Trust Ladder", { exact: false }),
    ];
    let bundleOpened = false;
    for (const locator of bundleLinks) {
      if ((await locator.count()) === 0) continue;
      try {
        await locator.first().click({ timeout: 10000 });
        bundleOpened = true;
        break;
      } catch {
        /* try the next candidate */
      }
    }
    if (!bundleOpened) throw new Error("could not open the installed ATL bundle page");
    await page.waitForSelector('[data-atl="settings-toggle"]', { timeout: 90000 });
    const card = await page.locator('[data-atl="plugin-card"]').first().innerText().catch(() => "");
    assert.match(card, /Agent Trust Ladder/, "the ATL card title is missing");
    for (const width of [1280, 480]) {
      await page.setViewportSize({ width, height: 900 });
      const toggles = page.locator('[data-atl="settings-toggle"]');
      const count = await toggles.count();
      assert.equal(count, TOGGLE_LABELS.length, "unexpected settings switch count at width " + width);
      const labels = [];
      for (let index = 0; index < count; index += 1) {
        const toggle = toggles.nth(index);
        labels.push(await toggle.locator('[data-atl="toggle-label"]').innerText());
        const control = toggle.getByRole("switch");
        await control.scrollIntoViewIfNeeded();
        await control.click({ trial: true });
        const box = await control.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width, "switch clipped at width " + width);
      }
      assert.deepEqual(labels, TOGGLE_LABELS);
      assert.equal(await page.locator('[data-atl="settings-toggle"][data-key="pins"], [data-atl="settings-toggle"][data-key="tuiField"]').count(), 0);
      assert.ok(await page.locator('[data-atl="settings-sheet"]').isVisible(), "settings sheet did not render");
    }
    const labels = await page.locator('[data-atl="toggle-label"]').allInnerTexts();
    log("  [" + stepLabel + "] card: " + JSON.stringify(card.replace(/\s+/g, " ").slice(0, 120)));
    log("  [" + stepLabel + "] toggles: " + JSON.stringify(labels));
    return { labels, card };
  } catch (error) {
    try {
      fs.mkdirSync(SCRATCH, { recursive: true });
      await page.screenshot({ path: path.join(SCRATCH, "config-card-failure.png"), fullPage: true });
      const body = await page.locator("body").innerText().catch(() => "");
      fs.writeFileSync(path.join(SCRATCH, "config-card-failure.txt"), body + "\n\n--- console ---\n" + consoleLines.join("\n"));
    } catch {
      /* evidence is best effort */
    }
    throw error;
  } finally {
    await browser.close();
  }
}

async function main() {
  const started = Date.now();
  let host = null;
  let checks = 0;
  const pass = (name) => {
    checks += 1;
    log("PASS " + name);
  };

  try {
    // ---- preconditions ----------------------------------------------------
    for (const [label, target] of [
      ["ATL package builder", BUILD_SCRIPT],
      ["DSH " + HOST_VERSION + " CLI", DSH_CLI],
      ["prepared DSH_HOME", path.join(HOME_SRC, "profiles/web/package.json")],
    ]) {
      assert.ok(fs.existsSync(target), label + " is missing: " + target);
    }
    const hostVersion = run(process.execPath, [DSH_CLI, "--version"], { env: { DSH_HOME: HOME_SRC } });
    assert.equal(hostVersion.stdout.trim(), HOST_VERSION, "wrong workspace-local DSH version (expected ATL_DSH_HOST or the release pin)");
    log("VERSION " + hostVersion.command + " -> " + hostVersion.stdout.trim());
    const hostSrcPackageBefore = fs.readFileSync(path.join(HOME_SRC, "profiles/web/package.json"), "utf8");
    pass("preconditions: builder, DSH " + HOST_VERSION + ", prepared DSH_HOME, Node " + process.version);

    fs.rmSync(SCRATCH, { recursive: true, force: true });
    fs.mkdirSync(SCRATCH, { recursive: true });

    // ---- 1. build the real package ----------------------------------------
    const build = run(process.execPath, [BUILD_SCRIPT, "--out", PKG_OUT, "--force", "--tarball"], { cwd: WORKSPACE });
    log("BUILD " + build.command + " [exit 0]");
    const reportText = build.stdout.trim();
    const report = JSON.parse(reportText.slice(reportText.indexOf("{")));
    assert.equal(report.probe, false, "the build packaged the probe host fixture; a real host plugin is required");
    assert.ok(report.tarball && fs.existsSync(report.tarball), "the builder reported no tarball");
    const builtManifest = JSON.parse(fs.readFileSync(path.join(PKG_OUT, "package.json"), "utf8"));
    assert.equal(builtManifest.name, PACKAGE_NAME);
    assert.equal(builtManifest.version, RELEASE.plugin, "package version differs from the release pin");
    assert.equal(builtManifest.engines.node, RELEASE.node, "package Node engine differs from the release pin");
    assert.equal(builtManifest.dsh.bundle.patch, "./cordis.patch.yml");
    assert.ok(fs.existsSync(path.join(PKG_OUT, "README.md")), "the build is missing the setup guide");
    const mainEntry = typeof builtManifest.main === "string" ? builtManifest.main : builtManifest.exports && builtManifest.exports["."];
    assert.equal(typeof mainEntry, "string", "the package manifest declares no main entry");
    assert.ok(fs.existsSync(path.resolve(PKG_OUT, mainEntry)), "the package main entry does not exist: " + mainEntry);
    const clientEntry = builtManifest.exports && builtManifest.exports["./client"];
    assert.equal(typeof clientEntry, "string", "the package declares no ./client export");
    assert.ok(fs.existsSync(path.resolve(PKG_OUT, clientEntry)), "the client bundle does not exist: " + clientEntry);
    const patchText = fs.readFileSync(path.join(PKG_OUT, "cordis.patch.yml"), "utf8");
    assert.ok(patchText.includes("- id: " + HOST_ROW_ID), "bundle patch has no " + HOST_ROW_ID + " row");
    assert.ok(patchText.includes('name: "' + PACKAGE_NAME + '"'), "bundle patch does not name " + PACKAGE_NAME);
    log("  package: " + builtManifest.name + "@" + builtManifest.version + " tarball " + report.tarball);
    log("  host row: " + HOST_ROW_ID + " -> " + PACKAGE_NAME);
    pass("build: real " + PACKAGE_NAME + "@" + RELEASE.plugin + " from dsh/packaging (probe=false)");

    // ---- 2. fresh DSH_HOME copy + npm install + bundle registration --------
    fs.cpSync(HOME_SRC, HOME, { recursive: true, verbatimSymlinks: true });
    assert.ok(fs.existsSync(PROFILE_PKG), "the copied DSH_HOME has no web profile package.json");
    const npmEnv = { npm_config_cache: NPM_CACHE, npm_config_update_notifier: "false" };
    // Normalize the copy to a no-ATL state: the prepared DSH_HOME is a shared test
    // host, so a live smoke run may already have installed the bundle into it. A
    // clean-install test must start from a profile that does not carry ATL.
    const stripped = stripAtFromProfile();
    if (stripped) log("CLEANUP removed a pre-existing " + PACKAGE_NAME + " install from the copied profile");
    assert.ok(!bundleList().includes(PACKAGE_NAME), "the copied profile still lists the ATL bundle");
    assert.ok(!fs.existsSync(path.join(PROFILE, "node_modules", PACKAGE_NAME)), "the copied profile still contains the ATL package");
    const install = run("npm", ["install", "--prefix", PROFILE, "--no-audit", "--no-fund", "--prefer-offline", "--loglevel=error", report.tarball], { env: npmEnv });
    log("INSTALL " + install.command + " [exit 0]");
    const installedPkg = JSON.parse(fs.readFileSync(path.join(PROFILE, "node_modules", PACKAGE_NAME, "package.json"), "utf8"));
    assert.equal(installedPkg.name, PACKAGE_NAME);
    assert.equal(installedPkg.version, RELEASE.plugin);
    const bundlesBefore = bundleList();
    assert.ok(!bundlesBefore.includes(PACKAGE_NAME), "the copy already listed the ATL bundle");
    setBundleList(bundlesBefore.concat([PACKAGE_NAME]));
    assert.deepEqual(bundleList().slice(-1), [PACKAGE_NAME]);
    assert.ok(fs.existsSync(path.join(PROFILE, "node_modules", PACKAGE_NAME, "README.md")), "the installed package is missing the setup guide");
    pass("npm install into profiles/web + dsh.profile.bundles += " + PACKAGE_NAME);

    // ---- 2b. seed a healthy ATL workspace ---------------------------------
    // Every ATL surface is fail-quiet by design, including the config card: it
    // renders only from a healthy snapshot. The seed writes real ledger bytes
    // through the product API (dsh/conformance/seed.mjs), never fixture JSON.
    const seedModule = await import(pathToFileURL(path.join(ATL, "dsh/conformance/seed.mjs")).href);
    const seeded = await seedModule.seedScenario("fresh-5of5", { root: path.join(SCRATCH, "atl-workspace") });
    assert.ok(seeded.root && fs.existsSync(seeded.root), "the conformance seed produced no workspace");
    const seededState = seedModule.readState(seeded.root);
    assert.ok(seededState.read && !seededState.read.corrupt, "the seeded ledger is not readable");
    log("SEED " + seeded.root + " (" + seeded.created.join(", ") + ")");
    pass("seed: healthy ATL ledger via dsh/conformance/seed.mjs (real ledger/engine APIs)");

    // ---- 3. resolved profile composition ----------------------------------
    const dumpEnv = { DSH_HOME: HOME, NO_COLOR: "1" };
    fs.writeFileSync(ROOT_PATCH, "- id: atl-trust\n  config:\n    root: " + JSON.stringify(seeded.root) + "\n");
    const dump = run(process.execPath, [DSH_CLI, "--profile", "web", "--patch", ROOT_PATCH, "--dump-config"], { env: dumpEnv });
    assert.ok(dump.stdout.includes(PACKAGE_NAME), "--dump-config does not list " + PACKAGE_NAME);
    assert.ok(dump.stdout.includes(HOST_ROW_ID), "--dump-config does not list the " + HOST_ROW_ID + " row");
    log("DUMPCONFIG " + dump.command + " [exit 0] lists " + PACKAGE_NAME + " / " + HOST_ROW_ID);
    pass("host reports " + HOST_VERSION + " and --dump-config lists the installed bundle");

    // ---- 4. boot on a free ephemeral port ---------------------------------
    const port = await pickPort();
    host = await new HostProcess().start(port, seeded.root, ROOT_PATCH);
    log("BOOT " + host.command + " -> " + host.url);
    pass("boot: pinned DSH web on ephemeral port " + port + " with the temp DSH_HOME");

    // ---- 5. snapshot route behind the token fence --------------------------
    const cookie = await authenticate(host);
    const fence = await assertSnapshotFence(host, cookie, "installed");
    log("  snapshot: healthy=" + fence.snapshot.healthy + " rung=" + JSON.stringify(fence.snapshot.rung));
    pass("GET /api/atl/trust/snapshot: token fence refused the anonymous call, answered JSON behind it");

    // ---- 6. plugins.bundle.config card with three toggles ---------------
    await assertConfigCard(host, "config-card");
    pass("plugins.bundle.config renders the ATL card with three settings switches and no unsupported controls");

    // ---- 7. uninstall leaves the host booting clean ------------------------
    await host.stop();
    const uninstall = run("npm", ["uninstall", "--prefix", PROFILE, "--no-audit", "--no-fund", "--loglevel=error", PACKAGE_NAME], { env: npmEnv });
    log("UNINSTALL " + uninstall.command + " [exit 0]");
    setBundleList(bundleList().filter((name) => name !== PACKAGE_NAME));
    assert.ok(!bundleList().includes(PACKAGE_NAME));
    assert.ok(!fs.existsSync(path.join(PROFILE, "node_modules", PACKAGE_NAME)), "the package directory survived uninstall");
    const dumpAfter = run(process.execPath, [DSH_CLI, "--profile", "web", "--dump-config"], { env: dumpEnv });
    assert.ok(!dumpAfter.stdout.includes(PACKAGE_NAME), "--dump-config still lists " + PACKAGE_NAME + " after uninstall");
    const port2 = await pickPort();
    host = await new HostProcess().start(port2, seeded.root);
    log("REBOOT " + host.command + " -> " + host.url);
    const cookie2 = await authenticate(host);
    const route = host.url + "api/atl/trust/snapshot";
    const afterRemoval = await httpRequest(route, { cookie: cookie2 });
    log("  after uninstall: cookie GET " + route + " -> " + afterRemoval.status);
    assert.equal(afterRemoval.status, 404, "the removed bundle still serves /api/atl/trust/snapshot (status " + afterRemoval.status + ")");
    await host.stop();
    host = null;
    pass("npm uninstall + bundle removal: host reboots clean and the ATL route is gone");
    assert.equal(
      fs.readFileSync(path.join(HOME_SRC, "profiles/web/package.json"), "utf8"),
      hostSrcPackageBefore,
      "the main test host's profile package.json was modified; the test must use a copy only",
    );
    pass("main test host (.local/dsh-home) profile package.json unchanged");

    log("");
    log("PASS dsh trust clean-install conformance - " + checks + " checks in " + Math.round((Date.now() - started) / 1000) + "s");
  } catch (error) {
    if (host) await host.stop().catch(() => {});
    fail("dsh trust clean-install conformance", error, error && error.detail ? error.detail : { command: error && error.command, status: error && error.status });
    process.exitCode = 1;
  }
}

main().catch((error) => {
  fail("dsh trust clean-install conformance (uncaught)", error, error && error.detail ? error.detail : {});
  process.exitCode = 1;
});
