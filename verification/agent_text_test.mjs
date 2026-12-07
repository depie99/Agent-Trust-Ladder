import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const lint = path.join(repo, "scripts", "agent-text-lint.mjs");

function run(root) {
  const result = spawnSync(process.execPath, [lint, "--root", root, "--json"], { encoding: "utf8", timeout: 120000 });
  let report = null;
  try { report = JSON.parse(result.stdout); } catch { report = { ok: false, failures: [{ check: "parse", message: (result.stderr || result.stdout || "").slice(0, 400) }] }; }
  return { status: result.status, report };
}

// 1. The real repository must pass its own agent-text contract.
const real = run(repo);
assert.equal(real.report.ok, true, "real repo must pass agent-text-lint: " + JSON.stringify(real.report.failures.slice(0, 5)));

// 2. Mutation fixtures: an exact copy of the repo is broken in one way per case and the lint must fail closed.
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "atl-agent-text-"));
const skipped = new Set([".git", "node_modules", ".atl-evidence"]);
fs.cpSync(repo, fixture, {
  recursive: true,
  filter: (source) => {
    const relative = path.relative(repo, source).split(path.sep).join("/");
    if (!relative) return true;
    return !skipped.has(relative.split("/")[0]);
  }
});
const restore = new Map();
function snapshot(relativePath) {
  const absolute = path.join(fixture, relativePath);
  restore.set(relativePath, fs.existsSync(absolute) ? fs.readFileSync(absolute, "utf8") : null);
}
function restoreAll() {
  for (const [relativePath, content] of restore) {
    const absolute = path.join(fixture, relativePath);
    if (content === null) fs.rmSync(absolute, { recursive: true, force: true });
    else fs.writeFileSync(absolute, content);
  }
  restore.clear();
}

try {
  const configFile = path.join(fixture, "config", "agent-text.json");
  const config = JSON.parse(fs.readFileSync(configFile, "utf8"));
  config.totalAgentTextBudgetBytes = 10_000_000;
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2) + "\n");

  const baseline = run(fixture);
  assert.equal(baseline.report.ok, true, "fixture baseline must pass: " + JSON.stringify(baseline.report.failures.slice(0, 5)));
  assert.equal(baseline.status, 0, "fixture baseline must exit zero");

  const tick = String.fromCharCode(96);
  const cases = [
    ["cli-command", "AGENTS.md", (file) => fs.appendFileSync(file, "\nRun " + tick + "atl frobnicate --now" + tick + " before merging.\n")],
    ["skill-frontmatter", "skills/atl-verify/SKILL.md", (file) => fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^name: atl-verify$/m, "name: atl-verify-renamed"))],
    ["link", "AGENTS.md", (file) => fs.appendFileSync(file, "\n[dead](../does-not-exist.md)\n")],
    ["root-budget", "AGENTS.md", (file) => fs.appendFileSync(file, "\n" + "x".repeat(2000) + "\n")],
    ["unrouted-skill", "skills/atl-orphan/SKILL.md", (file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "---\nname: atl-orphan\ndescription: A perfectly valid skill that no routing entrypoint mentions, so no agent will ever discover it.\n---\n\n# Orphan\n"); }],
    ["routed-missing", "config/skill-routing.json", (file) => { const registry = JSON.parse(fs.readFileSync(file, "utf8")); registry.routes.push({ name: "ghost", skill: "atl-does-not-exist", keywords: ["ghost"] }); fs.writeFileSync(file, JSON.stringify(registry, null, 2) + "\n"); }],
    ["secret-log", "runtime/atl-manager.mjs", (file) => fs.appendFileSync(file, '\nconsole.log("provider", opts.userProvider.api_key);\n')]
  ];
  for (const [expected, relativePath, mutate] of cases) {
    snapshot(relativePath);
    const absolute = path.join(fixture, relativePath);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    mutate(absolute);
    const result = run(fixture);
    restoreAll();
    assert.equal(result.report.ok, false, expected + " mutation must fail the lint");
    assert.equal(result.status, 1, expected + " mutation must exit nonzero");
    assert.ok(result.report.failures.some((failure) => failure.check === expected), expected + " mutation produced " + JSON.stringify(result.report.failures.map((failure) => failure.check)));
  }

  const paragraph = "Every shipped surface must be inspected before a change lands and the evidence must be recorded in the change handoff so that a reviewer can tell which surfaces were covered and which were skipped. A surface that is omitted silently is a defect even when the shared runtime code that several surfaces consume was updated correctly for the surface that was checked.";
  for (const name of ["docs/dup-a.md", "docs/dup-b.md", "docs/dup-c.md"]) {
    snapshot(name);
    fs.writeFileSync(path.join(fixture, name), "# " + name + "\n\n" + paragraph + "\n");
  }
  const duplicateRun = run(fixture);
  restoreAll();
  assert.ok(duplicateRun.report.failures.some((failure) => failure.check === "duplicate-prose"), "duplicate prose mutation must fail");
  assert.equal(duplicateRun.status, 1, "duplicate prose mutation must exit nonzero");

  console.log("PASS: agent-text-lint passes the real repo and fails closed on " + (cases.length + 1) + " contract mutations");
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
