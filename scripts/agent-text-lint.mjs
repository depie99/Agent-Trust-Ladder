#!/usr/bin/env node
// Agent-text lint: turns agent-facing prose contracts into executable checks.
// Dependency-free. Usage: node scripts/agent-text-lint.mjs [--root DIR] [--json]
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const root = path.resolve(option("--root") || path.resolve(here, ".."));
const asJson = argv.includes("--json");
const rel = (file) => path.relative(root, file).split(path.sep).join("/");
const failures = [];
const warnings = [];
const fail = (check, message, file) => failures.push({ check, message, file: file ? rel(file) : undefined });
const warn = (check, message, file) => warnings.push({ check, message, file: file ? rel(file) : undefined });
const readText = (file) => fs.readFileSync(file, "utf8");

function globToRegex(glob) {
  let out = "^";
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === "*" && glob[i + 1] === "*") {
      i += 1;
      if (glob[i + 1] === "/") { i += 1; out += "(?:.*/)?"; } else { out += ".*"; }
    } else if (char === "*") out += "[^/]*";
    else if (char === "?") out += "[^/]";
    else out += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(out + "$");
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(file, out); else out.push(file);
  }
  return out;
}

const allFiles = walkFiles(root);
const matchGlobs = (globs) => {
  const regexes = globs.map(globToRegex);
  return allFiles.filter((file) => regexes.some((regex) => regex.test(rel(file))));
};

const configPath = path.join(root, "config", "agent-text.json");
let config = {};
try { config = JSON.parse(readText(configPath)); } catch { fail("config", "config/agent-text.json is missing or invalid JSON", configPath); }

function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const split = line.indexOf(":");
    if (split < 0) continue;
    const key = line.slice(0, split).trim();
    let value = line.slice(split + 1).trim();
    if ((value.startsWith(String.fromCharCode(34)) && value.endsWith(String.fromCharCode(34))) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (key && value) fields[key] = value;
  }
  return fields;
}

// 1. Root instruction budget: the always-injected layer must stay small.
const rootFile = path.join(root, config.rootInstructions || "AGENTS.md");
if (!fs.existsSync(rootFile)) fail("root-budget", "root instructions file is missing", rootFile);
else {
  const text = readText(rootFile);
  const bytes = Buffer.byteLength(text);
  const lineCount = text.split(/\r?\n/).length;
  if (bytes > (config.rootBudgetBytes || 1200)) fail("root-budget", "root instructions are " + bytes + " bytes; budget is " + (config.rootBudgetBytes || 1200) + " (move rules into lint/tests/config)", rootFile);
  if (lineCount > (config.rootMaxLines || 30)) fail("root-budget", "root instructions are " + lineCount + " lines; budget is " + (config.rootMaxLines || 30), rootFile);
}

// 2. Skill contracts: frontmatter, name/directory agreement, per-skill and total budgets.
const skillsRoot = path.join(root, "skills");
const generated = new Set(config.generatedSkillDirs || []);
const skillDirs = fs.existsSync(skillsRoot)
  ? fs.readdirSync(skillsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(skillsRoot, entry.name, "SKILL.md")))
      .map((entry) => entry.name).sort()
  : [];
for (const name of skillDirs) {
  const file = path.join(skillsRoot, name, "SKILL.md");
  const text = readText(file);
  const bytes = Buffer.byteLength(text);
  const fields = frontmatter(text);
  if (!fields) { fail("skill-frontmatter", "SKILL.md has no YAML frontmatter", file); continue; }
  if (fields.name !== name) fail("skill-frontmatter", "frontmatter name is '" + (fields.name || "") + "' but directory is '" + name + "'", file);
  const description = fields.description || "";
  const min = config.skillDescriptionMinChars || 40;
  const max = config.skillDescriptionMaxChars || 520;
  if (description.length < min) fail("skill-frontmatter", "description is " + description.length + " chars; minimum is " + min, file);
  if (description.length > max) fail("skill-frontmatter", "description is " + description.length + " chars; maximum is " + max + " (routers read this; keep it a trigger sentence)", file);
  if (bytes > (config.skillBudgetBytes || 20000)) fail("skill-budget", "SKILL.md is " + bytes + " bytes; budget is " + (config.skillBudgetBytes || 20000), file);
}
const skillTotal = matchGlobs(["skills/**/*.md"]).reduce((sum, file) => sum + Buffer.byteLength(readText(file)), 0);
if (skillTotal > (config.totalSkillTextBudgetBytes || 500000)) fail("skill-budget", "skill text is " + skillTotal + " bytes; budget is " + (config.totalSkillTextBudgetBytes || 500000) + " (agent-facing text that never gets opened still ships)", skillsRoot);

// 3. Every bundled skill must be reachable from an entrypoint an agent actually reads.
const entrypointText = [
  "skills/atl/SKILL.md",
  "skills/atl/references/routing.md",
  "skills/atl/references/skill-catalog.md",
  "config/skill-routing.json",
  ".codex-plugin/plugin.json",
  ".mcp.json"
].filter((file) => fs.existsSync(path.join(root, file))).map((file) => readText(path.join(root, file))).join("\n");
for (const name of skillDirs) {
  if (generated.has(name)) continue;
  if (config.allowlistedSkills && config.allowlistedSkills[name]) continue;
  if (!entrypointText.includes(name)) fail("unrouted-skill", "skill " + name + " is not referenced by any routing entrypoint (atl router, routing docs, skill catalog, or routing config); it cannot be discovered", path.join(skillsRoot, name, "SKILL.md"));
}

// 4. Routing config may not point at a skill that is not installed.
const routingConfig = path.join(root, "config", "skill-routing.json");
if (fs.existsSync(routingConfig)) {
  let registry = null;
  try { registry = JSON.parse(readText(routingConfig)); } catch { fail("routed-missing", "config/skill-routing.json is invalid JSON", routingConfig); }
  const referenced = [];
  for (const route of (registry && registry.routes) || []) referenced.push(route.skill);
  if (registry && registry.fallback && registry.fallback.skill) referenced.push(registry.fallback.skill);
  for (const skill of referenced) if (!skillDirs.includes(skill)) fail("routed-missing", "config/skill-routing.json routes to missing skill " + skill, routingConfig);
}

// 5. Relative markdown links in agent-facing text must resolve.
const linkPattern = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
for (const file of matchGlobs(config.linkGlobs || ["AGENTS.md", "skills/**/*.md", "commands/**/*.md"])) {
  for (const match of readText(file).matchAll(linkPattern)) {
    let target = match[1];
    if (!target || target.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//") || /[<>{}]/.test(target)) continue;
    target = target.split("#")[0].split("?")[0];
    if (!target) continue;
    let decoded = target;
    try { decoded = decodeURIComponent(target); } catch { /* keep raw */ }
    const resolved = decoded.startsWith("/") ? path.join(root, decoded) : path.resolve(path.dirname(file), decoded);
    if (!fs.existsSync(resolved)) fail("link", "link target does not exist: " + match[1], file);
  }
}

// 6. Command files must point at files that exist.
for (const file of matchGlobs(["commands/**/*.md"])) {
  for (const match of readText(file).matchAll(/(?:^|[\s(`"'])((?:skills|runtime|scripts|verification|config|docs)\/[A-Za-z0-9._/-]+)/g)) {
    const target = match[1].replace(/[.,;:)]+$/, "");
    if (!fs.existsSync(path.join(root, target))) fail("command-reference", "command file points at missing path: " + target, file);
  }
}

// 7. Backticked atl <command> mentions must exist in the CLI usage source.
const cliSource = path.join(root, "runtime", "atl-manager.mjs");
const usageMatch = fs.existsSync(cliSource) ? /function usage\(\)\s*\{\s*return \x60([\s\S]*?)\x60;/.exec(readText(cliSource)) : null;
if (!usageMatch) fail("cli-command", "could not read the CLI usage() source; the doc/code agreement check is disabled", cliSource);
else {
  const singles = new Set();
  const chains = new Set();
  for (const line of usageMatch[1].split(/\r?\n/)) {
    const match = /^ {2}([a-z][a-z0-9-]*(?: [a-z][a-z0-9-]*)?)(?=[ ]|$)/.exec(line);
    if (!match) continue;
    const words = match[1].split(" ");
    singles.add(words[0]);
    if (words[1]) chains.add(words.join(" "));
  }
  const exemptions = new Set(config.cliExemptions || []);
  for (const file of matchGlobs(config.cliMentionGlobs || ["AGENTS.md", "skills/**/SKILL.md"])) {
    for (const match of readText(file).matchAll(/\x60atl\s+([^\x60\n]+)\x60/g)) {
      const mention = match[1].trim().replace(/[.,;:]+$/, "");
      if (exemptions.has(mention)) continue;
      const tokens = mention.split(/\s+/).filter(Boolean);
      const first = tokens[0];
      if (!first || !/^[a-z][a-z0-9-]*$/.test(first)) continue;
      if (!singles.has(first)) { fail("cli-command", "documented command atl " + mention + " does not exist in the CLI usage source", file); continue; }
      const second = tokens[1];
      if (second && /^[a-z][a-z0-9-]*$/.test(second) && !chains.has(first + " " + second)) fail("cli-command", "documented command atl " + mention + " has no " + first + " " + second + " entry in the CLI usage source", file);
    }
  }
}

// 8. Generated references must match their sources (cli-reference, state-contract, skills catalog).
const docsReference = path.join(root, "scripts", "docs-reference.mjs");
if (fs.existsSync(docsReference)) {
  const result = spawnSync(process.execPath, [docsReference, "--check"], { cwd: root, encoding: "utf8", timeout: 60000 });
  if (result.status !== 0) fail("generated-docs", "generated docs are stale: " + ((result.stderr || "").trim().split(/\r?\n/).slice(0, 3).join(" | ") || "docs-reference --check failed"), docsReference);
}

// 9. Secrets must not be interpolated into logs.
const denyWords = config.secretScanDenyWords || ["api_key", "password"];
const secretExempt = config.secretScanExempt || [];
for (const file of matchGlobs(config.secretScanGlobs || [])) {
  readText(file).split(/\r?\n/).forEach((line, index) => {
    if (!/console\.(?:log|error|warn)\s*\(/.test(line)) return;
    const hit = denyWords.find((word) => line.toLowerCase().includes(word));
    if (!hit) return;
    if (/(mask|redact|\[hidden\]|not set|missing|hint)/i.test(line)) return;
    if (secretExempt.some((exempt) => line.includes(exempt))) return;
    fail("secret-log", "log statement at line " + (index + 1) + " may interpolate a secret (" + hit + "); route it through a masking helper", file);
  });
}

// 10. Duplicated prose: a paragraph copied across files is a maintenance liability and a context tax.
const minBytes = config.duplicateParagraphMinBytes || 320;
const paragraphs = new Map();
const excluded = new Set(matchGlobs(config.duplicateExcludeGlobs || []));
for (const file of matchGlobs(["AGENTS.md", "skills/**/*.md", "commands/**/*.md", "docs/**/*.md"])) {
  if (excluded.has(file)) continue;
  const parts = rel(file).split("/");
  if (parts[0] === "skills" && generated.has(parts[1])) continue;
  const text = readText(file).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").replace(/\x60\x60\x60[\s\S]*?\x60\x60\x60/g, "");
  for (const block of text.split(/\n\s*\n/)) {
    const normalized = block.replace(/\s+/g, " ").trim();
    if (Buffer.byteLength(normalized) < minBytes) continue;
    if (!paragraphs.has(normalized)) paragraphs.set(normalized, []);
    paragraphs.get(normalized).push(rel(file));
  }
}
const duplicated = [...paragraphs.entries()].filter(([, files]) => files.length > (config.duplicateParagraphMaxFiles || 2));
for (const [text, files] of duplicated.slice(0, 10)) fail("duplicate-prose", "identical " + Buffer.byteLength(text) + "-byte paragraph appears in " + files.length + " files: " + files.join(", ") + " :: " + text.slice(0, 90) + "...");

// 11. Surface coverage map: every shipped surface has paths and an existing machine check.
const surfacesPath = path.join(root, "config", "agent-surfaces.json");
if (!fs.existsSync(surfacesPath)) fail("surface-coverage", "config/agent-surfaces.json is missing; the rule inspect every shipped surface is not machine-checked", surfacesPath);
else {
  let surfaces = null;
  try { surfaces = JSON.parse(readText(surfacesPath)); } catch { fail("surface-coverage", "config/agent-surfaces.json is invalid JSON", surfacesPath); }
  if (Array.isArray(surfaces)) {
    const covered = new Set();
    for (const surface of surfaces) {
      if (!surface.id || !surface.description) { fail("surface-coverage", "a surface entry is missing id or description", surfacesPath); continue; }
      const matched = matchGlobs(surface.paths || []);
      if (!matched.length) fail("surface-coverage", "surface " + surface.id + " path globs match no file", surfacesPath);
      for (const check of surface.checks || []) if (!fs.existsSync(path.join(root, check))) fail("surface-coverage", "surface " + surface.id + " claims a check that does not exist: " + check, surfacesPath);
      if (!(surface.checks || []).length) fail("surface-coverage", "surface " + surface.id + " has no machine check", surfacesPath);
      for (const file of matched) covered.add(rel(file));
    }
    for (const directory of config.requiredSurfaceDirs || []) {
      const prefix = directory.replace(/\/$/, "") + "/";
      if (![...covered].some((file) => file === directory || file.startsWith(prefix))) fail("surface-coverage", "shipped directory " + directory + " is not mapped to any surface in config/agent-surfaces.json; the change rule cannot be checked", surfacesPath);
    }
  }
}

// 12. Orphan monitoring: text with no reading path is dead weight even when it is well written.
const publishedDocs = new Set();
const sitePath = path.join(root, "docs", "site.json");
if (fs.existsSync(sitePath)) {
  try {
    for (const page of JSON.parse(readText(sitePath))) if (page && page.source) publishedDocs.add(path.basename(page.source));
  } catch { warn("orphan-doc", "docs/site.json is not parseable; orphan monitoring skipped", sitePath); }
}
const markdownFiles = matchGlobs(["**/*.md"]);
const inboundText = markdownFiles.filter((file) => publishedDocs.has(path.basename(file)) || /^(README|GUIDE|USAGE)/.test(rel(file).split("/").pop())).map((file) => readText(file)).join("\n");
if (publishedDocs.size) {
  for (const file of matchGlobs(["docs/*.md"])) {
    const name = path.basename(file);
    if (publishedDocs.has(name) || inboundText.includes(name)) continue;
    warn("orphan-doc", "docs page is not published on the docs site and is not linked from any published page", file);
  }
}
const referenceText = matchGlobs(["skills/**/*.md"]).filter((file) => !/\.md$/.test(path.basename(file)) === false).map((file) => readText(file)).join("\n");
for (const file of matchGlobs(["skills/*/references/*.md"])) {
  const parts = rel(file).split("/");
  if (generated.has(parts[1])) continue;
  const name = path.basename(file);
  const others = referenceText.split(name).length - 1;
  if (others === 0) warn("orphan-reference", "skill reference is not linked from any skill text", file);
}

const agentTextFiles = matchGlobs(["AGENTS.md", "skills/**/*.md", "commands/**/*.md", "docs/**/*.md", "README.md", "GUIDE.md", "USAGE.md"]);
const agentTextBytes = agentTextFiles.reduce((sum, file) => sum + Buffer.byteLength(readText(file)), 0);
if (agentTextBytes > (config.totalAgentTextBudgetBytes || 1600000)) fail("total-budget", "agent-facing text is " + agentTextBytes + " bytes; budget is " + (config.totalAgentTextBudgetBytes || 1600000));

const report = {
  ok: failures.length === 0,
  root: rel(root),
  checked: { skills: skillDirs.length, markdownFiles: matchGlobs(["**/*.md"]).length },
  totals: { agentTextBytes, skillTextBytes: skillTotal },
  failures,
  warnings
};
if (asJson) console.log(JSON.stringify(report, null, 2));
else if (report.ok) console.log("agent-text-lint: PASS  " + skillDirs.length + " skills | " + agentTextBytes + " agent-facing bytes | " + report.checked.markdownFiles + " markdown files");
else {
  for (const item of failures) console.error("FAIL [" + item.check + "] " + item.message + (item.file ? "  (" + item.file + ")" : ""));
  console.error("agent-text-lint: " + failures.length + " failure(s), " + warnings.length + " warning(s)");
}
if (warnings.length && !asJson) for (const item of warnings) console.log("WARN [" + item.check + "] " + item.message + (item.file ? "  (" + item.file + ")" : ""));
process.exitCode = failures.length ? 1 : 0;
