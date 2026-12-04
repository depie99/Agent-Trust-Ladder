import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { buildInvocation } from "../runtime/lib/worker.mjs";
import { discoverProvider, providerForRole, providerNames, providerProfile, providerSpec } from "../runtime/lib/providers.mjs";
import { PROVIDER_TEMPLATES, providerChoices, requireReadyProvider, stageCodexHome, upsertProvider, validateProviderEntry, wireMismatches } from "../runtime/lib/userProviders.mjs";

assert.deepEqual(
  PROVIDER_TEMPLATES.filter((template) => ["openai", "gemini", "zai", "anthropic", "custom"].includes(template.id)).map((template) => template.id),
  ["openai", "gemini", "zai", "anthropic", "custom"],
  "the provider catalog covers native and compatible endpoint families",
);
// Codex 0.149+ removed the chat-completions wire, so the GLM templates must
// default to the claude worker on Z.ai's Anthropic-compatible endpoint.
for (const glmId of ["zai", "bigmodel"]) {
  const glm = PROVIDER_TEMPLATES.find((template) => template.id === glmId);
  assert.equal(glm.worker, "claude", `${glmId} template defaults to the claude worker`);
  assert.equal(glm.protocol, "anthropic", `${glmId} template uses the Anthropic wire`);
}
const userRegistry = { version: 2, providers: {} };
const providerBin = fs.mkdtempSync(path.join(os.tmpdir(), "atl-provider-bin-"));
for (const name of ["claude", "codex"]) fs.writeFileSync(path.join(providerBin, `${name}.cmd`), "@echo off\n", "utf8");
const providerEnv = { ...process.env, PATH: `${providerBin}${path.delimiter}${process.env.PATH || ""}` };
upsertProvider(userRegistry, "zai-main", {
  label: "My GLM",
  protocol: "anthropic",
  worker: "claude",
  base_url: "https://api.z.ai/api/anthropic",
  api_key: "secret-value",
  model: "glm-5.3",
  models: ["glm-5.3", "glm-5.3-flash"],
  thinking_level: "high",
});
const choice = providerChoices(userRegistry, { env: providerEnv })[0];
assert.deepEqual({ id: choice.id, protocol: choice.protocol, base_url: choice.base_url, model: choice.model, thinking_level: choice.thinking_level }, { id: "zai-main", protocol: "anthropic", base_url: "https://api.z.ai/api/anthropic", model: "glm-5.3", thinking_level: "high" }, "provider choices expose editable connection settings without key material");
assert.equal(Object.hasOwn(choice, "api_key"), false, "provider choices never expose API keys");
assert.equal(choice.ready, true, "claude worker on the Anthropic endpoint is a viable provider");
const missingCliChoice = providerChoices(userRegistry, { env: { PATH: "" }, platform: "win32" })[0];
assert.equal(missingCliChoice.ready, false, "a configured API provider is not ready when its worker CLI is absent");
assert.ok(missingCliChoice.problems.some((problem) => problem.includes('claude') && problem.includes('PATH')), "missing CLI readiness names the executable and PATH");

// Wire mismatches must be flagged BEFORE any spend: requireReadyProvider refuses.
const mismatched = { version: 2, providers: {} };
upsertProvider(mismatched, "codex-glm", {
  label: "GLM via codex", protocol: "openai", worker: "codex",
  base_url: "https://api.z.ai/api/coding/paas/v4", api_key: "secret-value", model: "glm-5.3-flash",
});
const flagged = providerChoices(mismatched)[0];
assert.equal(flagged.ready, false, "codex worker on a chat-only endpoint is refused as not ready");
assert.ok(flagged.problems.some((problem) => problem.includes("claude")), "the refusal names the fix: switch the worker to claude");
assert.throws(() => requireReadyProvider("codex-glm", { registry: mismatched, env: providerEnv }), /claude/, "model generation refuses a wire-mismatched provider before spending");

const claudeMismatch = wireMismatches("claude", "https://api.z.ai/api/coding/paas/v4");
assert.equal(claudeMismatch.length, 1, "claude worker on an OpenAI chat endpoint is flagged");
assert.deepEqual(wireMismatches("codex", "https://api.openai.com/v1"), [], "codex on a Responses-capable endpoint is clean");
assert.deepEqual(wireMismatches("claude", "https://api.z.ai/api/anthropic"), [], "claude on the Anthropic endpoint is clean");
assert.deepEqual(wireMismatches("claude", "https://api.anthropic.com"), [], "claude on native api.anthropic.com is clean");

// Explicit wire + expanded endpoint matrix (issue #1 wire readiness coverage).
for (const url of [
  "https://openrouter.ai/api/v1",
  "https://api.deepseek.com/v1",
  "https://generativelanguage.googleapis.com/v1beta/openai/",
  "https://myres.openai.azure.com/openai/deployments/gpt-4o",
  "https://api.anthropic.com",
  "http://localhost:11434/v1",
  "https://relay.example.com/v1",
]) {
  const issues = wireMismatches("codex", url);
  assert.ok(issues.length >= 1, `codex must flag incompatible or unverified wire endpoint ${url}`);
  assert.ok(issues.some((msg) => /responses/i.test(msg)), `codex mismatch for ${url} names expected wire (responses)`);
}
for (const url of [
  "https://api.openai.com/v1",
  "https://openrouter.ai/api/v1",
  "https://api.deepseek.com/v1",
  "https://generativelanguage.googleapis.com/v1beta/openai/",
  "https://myres.openai.azure.com/openai/deployments/gpt-4o",
  "http://localhost:11434/v1",
  "https://relay.example.com/v1",
]) {
  const issues = wireMismatches("claude", url);
  assert.ok(issues.length >= 1, `claude must flag OpenAI endpoint ${url}`);
  assert.ok(issues.some((msg) => /anthropic/i.test(msg)), `claude mismatch for ${url} names expected wire (anthropic)`);
}
// Explicit wire/protocol declarations catch mismatches even on known/custom URLs and unlock custom gateways.
assert.ok(wireMismatches("codex", "https://api.openai.com/v1", { wire: "chat-completions" }).some((msg) => /responses/i.test(msg)), "explicit chat-completions wire mismatches codex even on api.openai.com/v1");
assert.ok(wireMismatches("claude", "https://custom.example.com/gw", { protocol: "openai" }).some((msg) => /anthropic/i.test(msg)), "explicit protocol=openai mismatches claude");
assert.ok(wireMismatches("codex", "https://custom.example.com/gw", { protocol: "anthropic" }).some((msg) => /responses/i.test(msg)), "explicit protocol=anthropic mismatches codex");
assert.ok(wireMismatches("openai-http", "https://api.anthropic.com", { protocol: "openai" }).some((msg) => /chat-completions/i.test(msg)), "openai-http rejects Anthropic endpoints");
assert.deepEqual(wireMismatches("codex", "https://relay.example.com/v1", { protocol: "openai", wire: "responses" }), [], "explicit wire=responses allows a custom Responses-capable /v1 gateway");
assert.deepEqual(wireMismatches("claude", "https://relay.example.com/v1", { protocol: "anthropic", wire: "anthropic" }), [], "explicit wire=anthropic allows a custom Anthropic /v1 gateway");
assert.deepEqual(wireMismatches("claude", "https://openrouter.ai/api/v1", { protocol: "anthropic", wire: "anthropic" }), [], "explicit wire=anthropic unlocks multi-wire gateways like OpenRouter for claude");
assert.deepEqual(wireMismatches("codex", "https://myres.openai.azure.com/openai/deployments/gpt-5", { protocol: "openai", wire: "responses" }), [], "explicit wire=responses unlocks Azure deployments when configured for Responses");
assert.deepEqual(wireMismatches("codex", "http://localhost:11434/v1", { protocol: "openai", wire: "responses" }), [], "explicit wire=responses unlocks Responses-capable Ollama builds");
assert.ok(wireMismatches("codex", "https://api.z.ai/api/anthropic", { protocol: "openai", wire: "responses" }).length >= 1, "definitive Anthropic paths stay blocked for codex even with explicit wire=responses");
assert.ok(wireMismatches("codex", "https://api.openai.com/v1/chat/completions", { protocol: "openai", wire: "responses" }).length >= 1, "literal chat/completions URLs stay blocked for codex even with explicit wire=responses");
assert.ok(wireMismatches("claude", "https://api.openai.com/v1", { protocol: "anthropic", wire: "anthropic" }).length >= 1, "native api.openai.com stays blocked for claude even with explicit wire=anthropic");
for (const chatUrl of [
  "https://openrouter.ai/api/v1",
  "https://api.deepseek.com/v1",
  "https://generativelanguage.googleapis.com/v1beta/openai/",
  "https://myres.openai.azure.com/openai/deployments/gpt-4o",
  "http://localhost:11434/v1",
]) {
  assert.deepEqual(
    validateProviderEntry({ id: "relay", worker: "openai-http", protocol: "openai", wire: "chat-completions", base_url: chatUrl, api_key: "sk-test", model: "m-1" }),
    [],
    `openai-http validates cleanly against chat-completions endpoint ${chatUrl}`,
  );
}
assert.ok(
  validateProviderEntry({ id: "bad-wire", worker: "openai-http", protocol: "openai", wire: "bogus", base_url: "https://relay.example.com/v1", api_key: "sk-test", model: "m-1" })
    .some((msg) => /wire "bogus"/.test(msg)),
  "unknown wire values fail validation",
);
for (const chatTemplateId of ["gemini", "openrouter"]) {
  const tpl = PROVIDER_TEMPLATES.find((template) => template.id === chatTemplateId);
  assert.equal(tpl.worker, "openai-http", `${chatTemplateId} template defaults to openai-http instead of Responses-only codex`);
  assert.equal(tpl.wire, "chat-completions", `${chatTemplateId} template declares chat-completions wire`);
}

// The staged codex home must declare the only wire current codex accepts.
const stagedHome = stageCodexHome({ id: "atl-wire-probe", label: "probe", worker: "codex", base_url: "https://api.openai.com/v1", api_key: "k", model: "gpt-5.6" });
const stagedConfig = fs.readFileSync(path.join(stagedHome, "config.toml"), "utf8");
assert.match(stagedConfig, /wire_api = "responses"/, "staged codex config declares the Responses wire (chat was removed in codex 0.149)");
assert.doesNotMatch(stagedConfig, /wire_api = "chat"/, "staged codex config never declares the removed chat wire");
fs.rmSync(stagedHome, { recursive: true, force: true });
assert.equal(fs.existsSync(path.join(os.homedir(), ".atl", "codex", "atl-wire-probe")), false, "the probe's staged codex home is cleaned up");
fs.rmSync(providerBin, { recursive: true, force: true });

const config = {
  providers: {
    default: "glm",
    auth: "subscription",
    by_role: { sage: "claude" },
    catalog: {
      glm: {
        command: process.execPath,
        model: "glm-4.6",
        args: ["--version", "--task", "{task_id}", "--workspace", "{workspace}", "-"],
      },
    },
  },
};

const profile = providerProfile(config);
assert.deepEqual(providerForRole(profile, "rowan"), { worker: "glm", auth: "subscription", model: "glm-4.6", source: "project default" });
assert.deepEqual(providerForRole(profile, "sage"), { worker: "claude", auth: "subscription", model: null, source: "role-override" });
assert.ok(providerNames(config).includes("glm"), "custom catalog providers appear in discovery and UI lists");
assert.equal(providerSpec(profile, "glm").model, "glm-4.6");

const discovered = discoverProvider("glm", { command: process.execPath, env: { PATH: "" } });
assert.equal(discovered.available, true, "absolute custom commands can be preflighted without PATH");

const invocation = buildInvocation("glm", {
  root: "C:\\project",
  workspace: "C:\\project\\.trust\\manager\\workspaces\\T-001",
  role: "rowan",
  task: { id: "T-001", title: "custom provider", status: "assigned", completion_checks: [] },
  auth: "subscription",
  provider: providerSpec(profile, "glm"),
});
assert.equal(invocation.command, process.execPath);
assert.deepEqual(invocation.args.slice(0, 5), ["--version", "--task", "T-001", "--workspace", "C:\\project\\.trust\\manager\\workspaces\\T-001"]);
assert.equal(invocation.args.at(-1), "-", "custom provider receives its ATL prompt on stdin when configured with '-' ");

const codexProfile = providerProfile({ providers: { default: "codex", model: "gpt-5.6-terra" } });
const codexInvocation = buildInvocation("codex", {
  root: "C:\\project",
  workspace: "C:\\project\\.trust\\manager\\workspaces\\T-002",
  role: "rowan",
  task: { id: "T-002", title: "pinned model", status: "assigned", completion_checks: [] },
  auth: "subscription",
  provider: providerSpec(codexProfile, "codex"),
});
assert.deepEqual(codexInvocation.args.slice(0, 3), ["exec", "--model", "gpt-5.6-terra"], "built-in Codex receives the selected model flag");

const claudeSelected = providerProfile({ providers: { default: "codex", use: "claude", by_role: { rowan: "claude" }, model_by_role: { rowan: "claude-sonnet" } } });
assert.deepEqual(providerForRole(claudeSelected, "rowan"), { worker: "claude", auth: "subscription", model: "claude-sonnet", source: "role-override" }, "built-in provider can be selected for Rowan");
const codexSelectedDefault = providerProfile({ providers: { default: "claude", use: "codex", model: "gpt-5.6-terra" } });
assert.equal(providerForRole(codexSelectedDefault, "rowan").worker, "codex", "built-in project selection controls the task-run worker");
const claudeSelectedDefault = providerProfile({ providers: { default: "codex", use: "claude", model: "claude-sonnet" } });
assert.equal(providerForRole(claudeSelectedDefault, "rowan").model, "claude-sonnet", "a model pin follows the selected built-in provider, not only the configured default");

console.log("PASS: configurable provider registry — GLM/ZCode-style command + model + argv expansion");
