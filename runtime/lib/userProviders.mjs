// User provider registry: named API providers (e.g. "zai" GLM) with their
// base URL, API key, and model, stored ONCE per machine in ~/.atl/providers.json.
//
// The registry lives outside every repository on purpose: API keys must never
// land in config/manager.json (committed) or .trust/manager state. ATL never
// echoes a key — everything user-facing shows maskKey() output — and the
// launch engine injects credentials into the worker's environment only at
// spawn time (see launch.mjs / credentialContext).

import fs from "node:fs";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";

const REGISTRY_VERSION = 2;

// Shared capability vocabulary. Providers may expose a subset, while
// `default` always means "let the provider decide".
export const THINKING_LEVELS = ["default", "none", "minimal", "low", "medium", "high", "xhigh", "max"];
export const PROVIDER_PROTOCOLS = ["openai", "anthropic", "custom"];
export const PROVIDER_WIRES = ["responses", "chat-completions", "anthropic"];

const WORKER_EXPECTED_WIRE = {
  codex: "responses",
  claude: "anthropic",
  "openai-http": "chat-completions",
};

// Ready-made endpoint presets. `baseUrl` is keyed by the worker that will run
// the provider: claude speaks Anthropic, codex speaks OpenAI Responses, and
// openai-http speaks OpenAI Chat Completions directly.
export const PROVIDER_TEMPLATES = [
  {
    id: "openai",
    label: "OpenAI GPT (OpenAI-compatible)",
    protocol: "openai",
    wire: "responses",
    worker: "codex",
    models: ["gpt-5.6", "gpt-5.6-codex", "gpt-5.3-codex"],
    thinkingLevels: THINKING_LEVELS,
    baseUrl: { codex: "https://api.openai.com/v1", "openai-http": "https://api.openai.com/v1", claude: "" },
  },
  {
    id: "gemini",
    label: "Google Gemini (OpenAI-compatible)",
    protocol: "openai",
    wire: "chat-completions",
    worker: "openai-http",
    models: ["gemini-3.8-pro", "gemini-3.8-flash", "gemini-2.5-pro", "gemini-2.5-flash"],
    thinkingLevels: THINKING_LEVELS,
    baseUrl: { "openai-http": "https://generativelanguage.googleapis.com/v1beta/openai/", codex: "", claude: "" },
  },
  {
    id: "zai",
    label: "Z.ai GLM (international)",
    protocol: "anthropic",
    wire: "anthropic",
    worker: "claude",
    models: ["glm-5.3", "glm-5.3-flash", "glm-4.6", "glm-4.5", "glm-4.5-air"],
    thinkingLevels: THINKING_LEVELS,
    baseUrl: {
      claude: "https://api.z.ai/api/anthropic",
      "openai-http": "https://api.z.ai/api/coding/paas/v4",
      codex: "",
    },
  },
  {
    id: "bigmodel",
    label: "Zhipu bigmodel.cn GLM (mainland China)",
    protocol: "anthropic",
    wire: "anthropic",
    worker: "claude",
    models: ["glm-5.3", "glm-5.3-flash", "glm-4.6", "glm-4.5", "glm-4.5-air"],
    thinkingLevels: THINKING_LEVELS,
    baseUrl: {
      claude: "https://open.bigmodel.cn/api/anthropic",
      "openai-http": "https://open.bigmodel.cn/api/coding/paas/v4",
      codex: "",
    },
  },
  {
    id: "anthropic",
    label: "Anthropic Claude (Anthropic-compatible)",
    protocol: "anthropic",
    wire: "anthropic",
    worker: "claude",
    models: ["sonnet", "opus", "haiku", "claude-sonnet-4-6", "claude-opus-4-6"],
    thinkingLevels: THINKING_LEVELS,
    baseUrl: { claude: "https://api.anthropic.com", codex: "" },
  },
  {
    id: "openrouter",
    label: "OpenRouter (OpenAI-compatible gateway)",
    protocol: "openai",
    wire: "chat-completions",
    worker: "openai-http",
    models: [],
    thinkingLevels: THINKING_LEVELS,
    baseUrl: { "openai-http": "https://openrouter.ai/api/v1", codex: "", claude: "" },
  },
  {
    id: "custom",
    label: "Custom endpoint (OpenAI / Anthropic / other)",
    protocol: "custom",
    wire: "",
    worker: "codex",
    models: [],
    thinkingLevels: THINKING_LEVELS,
    baseUrl: { claude: "", codex: "", "openai-http": "" },
  },
];

export function registryPath() {
  // ATL_HOME pins the whole per-machine ATL home (same rule as the supervisor
  // registry); an unset ATL_HOME keeps the historical ~/.atl location.
  const home = process.env.ATL_HOME || path.join(os.homedir(), ".atl");
  return path.join(home, "providers.json");
}

export function loadUserProviders() {
  const file = registryPath();
  if (process.platform !== "win32") {
    try {
      const mode = fs.statSync(file).mode & 0o777;
      if ((mode & 0o077) !== 0) fs.chmodSync(file, 0o600);
    } catch (error) {
      if (error.code !== "ENOENT") throw new Error(`Could not secure provider registry permissions: ${error.message}`);
    }
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const providers = parsed && typeof parsed === "object" && parsed.providers && typeof parsed.providers === "object"
      ? parsed.providers
      : {};
    return { version: REGISTRY_VERSION, providers };
  } catch {
    return { version: REGISTRY_VERSION, providers: {} };
  }
}

export function saveUserProviders(registry) {
  const file = registryPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const clean = {};
  for (const [id, entry] of Object.entries(registry.providers || {})) {
    if (entry && typeof entry === "object") clean[id] = entry;
  }
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ version: REGISTRY_VERSION, providers: clean }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
  return file;
}

const ID_RE = /^[\w][\w.-]*$/;

export function assertProviderId(id) {
  const value = String(id || "").trim().toLowerCase();
  if (!ID_RE.test(value)) {
    throw new Error(`provider id "${id}" must start with a letter/digit and use only letters, digits, dot, dash, underscore`);
  }
  return value;
}

export function upsertProvider(registry, id, fields) {
  const cleanId = assertProviderId(id);
  const existing = registry.providers[cleanId] || {};
  const entry = {
    id: cleanId,
    label: String(fields.label || existing.label || cleanId),
    worker: String(fields.worker || existing.worker || "claude").toLowerCase(),
    protocol: String(fields.protocol || existing.protocol || "custom").toLowerCase(),
    wire: normalizeWire(fields.wire ?? existing.wire ?? ""),
    base_url: String(fields.base_url ?? existing.base_url ?? ""),
    api_key: fields.api_key !== undefined ? String(fields.api_key) : String(existing.api_key || ""),
    model: fields.model ? String(fields.model) : String(existing.model || ""),
    models: Array.isArray(fields.models) ? fields.models.map(String) : (existing.models || []),
    thinking_level: normalizeThinkingLevel(fields.thinking_level ?? existing.thinking_level ?? ""),
    thinking_levels: Array.isArray(fields.thinking_levels) && fields.thinking_levels.length
      ? fields.thinking_levels.map(String)
      : (existing.thinking_levels || THINKING_LEVELS),
    created_at: existing.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  registry.providers[cleanId] = entry;
  return entry;
}

export function normalizeWire(value) {
  return String(value || "").trim().toLowerCase();
}

export function normalizeThinkingLevel(value) {
  const level = String(value || "").trim().toLowerCase();
  return !level || level === "default" ? "" : (THINKING_LEVELS.includes(level) ? level : level.slice(0, 32));
}

export function removeProvider(registry, id) {
  const cleanId = assertProviderId(id);
  const entry = registry.providers[cleanId];
  if (!entry) throw new Error(`no provider named "${cleanId}" in ~/.atl/providers.json`);
  delete registry.providers[cleanId];
  return entry;
}

export function getProvider(registry, id) {
  const cleanId = String(id || "").trim().toLowerCase();
  return registry.providers[cleanId] || null;
}

// `sk-abc123...wxyz` — enough to recognize a key, never enough to leak it.
export function maskKey(key) {
  const value = String(key || "");
  if (!value) return "(no key stored)";
  if (value.length <= 8) return `${value.slice(0, 2)}••••`;
  return `${value.slice(0, 5)}••••${value.slice(-4)}`;
}

// The browser-facing picker shape: configured providers only, never keys.
// `ready: false` entries stay visible with their problems so the manager can
// see WHY a provider cannot plan yet instead of a silently empty dropdown.
export function providerChoices(registry = loadUserProviders(), { env = process.env, platform = process.platform } = {}) {
  return Object.values(registry.providers || {}).map((entry) => {
    const problems = validateProviderEntry(entry, { env, platform });
    return {
      id: entry.id,
      label: entry.label || entry.id,
      worker: entry.worker,
      planning_only: entry.worker === "openai-http",
      protocol: entry.protocol || "custom",
      wire: entry.wire || "",
      base_url: entry.base_url || "",
      model: entry.model || "",
      models: Array.isArray(entry.models) ? entry.models : [],
      thinking_level: entry.thinking_level || "",
      thinking_levels: Array.isArray(entry.thinking_levels) && entry.thinking_levels.length ? entry.thinking_levels : THINKING_LEVELS,
      ready: problems.length === 0,
      problems,
    };
  });
}

// Model work refuses BEFORE any spend when the provider is missing or
// unconfigured. The registry is injectable so callers (and tests) can pin
// exactly what is visible without touching the machine-wide ~/.atl state.
export function requireReadyProvider(id, { registry = loadUserProviders(), env = process.env, platform = process.platform } = {}) {
  const cleanId = String(id || "").trim().toLowerCase();
  if (!cleanId) throw new Error("a provider id is required for model generation");
  const entry = getProvider(registry, cleanId);
  if (!entry) {
    const known = Object.keys(registry.providers || {});
    throw new Error(`provider "${cleanId}" is not configured — add it with 'atl provider add ${cleanId}' or the provider screen${known.length ? ` (configured: ${known.join(", ")})` : "; no providers are configured yet"}`);
  }
  const problems = validateProviderEntry(entry, { env, platform });
  if (problems.length) throw new Error(`provider "${cleanId}" is not ready to plan: ${problems.join("; ")}`);
  const resolved = { ...entry };
  return {
    entry: resolved,
    withModel(model) {
      const requested = String(model || "").trim();
      if (requested) resolved.model = requested;
      return resolved;
    },
  };
}

export function templateById(id) {
  return PROVIDER_TEMPLATES.find((t) => t.id === String(id || "").toLowerCase()) || null;
}

function suggestedWorkerForWire(wire) {
  if (wire === "anthropic") return "claude";
  if (wire === "responses") return "codex";
  if (wire === "chat-completions") return "openai-http";
  return "";
}

function classifyEndpointUrl(baseUrl) {
  const raw = String(baseUrl || "").trim();
  const lower = raw.toLowerCase();
  let host = "";
  let port = "";
  let pathname = lower;
  try {
    const parsed = new URL(raw);
    host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    port = parsed.port || "";
    pathname = parsed.pathname.replace(/\/+$/, "").toLowerCase();
  } catch {
    // Keep raw lowercased fallback when baseUrl is not a full URL yet.
  }
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(host);
  const anthropicUrl = host === "api.anthropic.com"
    || host.endsWith(".anthropic.com")
    || pathname.includes("/anthropic")
    || pathname.endsWith("/messages");
  const isOpenAiNative = host === "api.openai.com";
  const isOpenRouter = host === "openrouter.ai" || host.endsWith(".openrouter.ai");
  const isDeepSeekOpenAi = (host === "api.deepseek.com" || host.endsWith(".deepseek.com")) && !anthropicUrl;
  const isGeminiOpenAi = host === "generativelanguage.googleapis.com" && pathname.includes("/openai");
  const isAzureDeployment = pathname.includes("/openai/deployments");
  const isOllamaV1 = loopback && port === "11434" && /\/v1(\/|$)/.test(pathname);
  const responsesOnlyUrl = pathname.endsWith("/responses");
  const responsesCapableUrl = isOpenAiNative
    || responsesOnlyUrl
    || (host.endsWith(".openai.azure.com") && pathname.startsWith("/openai/v1"));
  const zaiCodingPaas = pathname.includes("/api/coding/paas");
  const hardChatOnlyUrl = zaiCodingPaas
    || pathname.includes("/chat/completions")
    || lower.includes("chat/completions")
    || isDeepSeekOpenAi
    || isGeminiOpenAi;
  const defaultChatRelayUrl = isOpenRouter || isAzureDeployment || isOllamaV1;
  const hardOpenAiOnlyUrl = isOpenAiNative
    || hardChatOnlyUrl
    || responsesOnlyUrl
    || host.endsWith(".openai.azure.com");
  const genericV1Url = /\/v1(\/|$)/.test(pathname) && !anthropicUrl;
  return {
    anthropicUrl,
    responsesOnlyUrl,
    responsesCapableUrl,
    zaiCodingPaas,
    hardChatOnlyUrl,
    defaultChatRelayUrl,
    hardOpenAiOnlyUrl,
    genericV1Url,
  };
}

// Wire mismatches workers cannot survive. Codex 0.149+ speaks only the OpenAI
// Responses wire ("responses"), Claude Code speaks only the Anthropic wire
// ("anthropic"), and openai-http speaks OpenAI Chat Completions
// ("chat-completions"). Check explicit wire/protocol declarations first, then
// enforce hard wire-incompatible endpoints unconditionally while letting an
// explicit matching wire override multi-wire gateways (OpenRouter, Azure
// deployments, Ollama, or custom /v1 relays).
export function wireMismatches(worker, baseUrl, { protocol = "", wire = "" } = {}) {
  const cleanWorker = String(worker || "").trim().toLowerCase();
  const cleanProtocol = String(protocol || "").trim().toLowerCase();
  const cleanWire = normalizeWire(wire);
  const expectedWire = WORKER_EXPECTED_WIRE[cleanWorker] || "";
  const mismatches = [];

  if (cleanWire && !PROVIDER_WIRES.includes(cleanWire)) {
    mismatches.push(`wire "${wire}" is not responses, chat-completions, or anthropic`);
  } else if (cleanWire && expectedWire && cleanWire !== expectedWire) {
    const suggested = suggestedWorkerForWire(cleanWire);
    mismatches.push(`wire "${cleanWire}" does not match worker "${cleanWorker}" (expected wire: ${expectedWire})${suggested ? ` — set worker to ${suggested} or wire to ${expectedWire}` : ""}`);
  }
  if (cleanWorker === "claude" && cleanProtocol === "openai") {
    mismatches.push(`protocol "openai" is incompatible with worker "claude" (expected wire: anthropic) — set worker to openai-http or codex, or protocol to anthropic`);
  }
  if (cleanWorker === "codex" && cleanProtocol === "anthropic") {
    mismatches.push(`protocol "anthropic" is incompatible with worker "codex" (expected wire: responses) — set worker to claude`);
  }
  if (cleanWorker === "openai-http" && cleanProtocol === "anthropic") {
    mismatches.push(`protocol "anthropic" is incompatible with worker "openai-http" (expected wire: chat-completions) — set worker to claude`);
  }

  const rawUrl = String(baseUrl || "").trim();
  if (!rawUrl) return mismatches;
  const info = classifyEndpointUrl(rawUrl);

  if (cleanWorker === "codex") {
    if (info.anthropicUrl) {
      mismatches.push(`base URL "${baseUrl}" is the Anthropic wire (expected wire: responses) — set this provider's worker to claude`);
    } else if (info.hardChatOnlyUrl) {
      const fix = info.zaiCodingPaas ? "claude (Anthropic endpoint) or openai-http" : "openai-http";
      mismatches.push(`endpoint "${baseUrl}" speaks chat completions only (expected wire: responses) — codex 0.149+ removed that wire, so set this provider's worker to ${fix}`);
    } else if (info.defaultChatRelayUrl && cleanWire !== "responses") {
      mismatches.push(`endpoint "${baseUrl}" defaults to chat completions (expected wire: responses) — set this provider's worker to openai-http, or set wire="responses" if this endpoint implements /responses`);
    } else if (!info.responsesCapableUrl && !info.defaultChatRelayUrl && info.genericV1Url && cleanWire !== "responses") {
      mismatches.push(`endpoint "${baseUrl}" is a generic /v1 relay not known to support the OpenAI Responses wire (expected wire: responses) — use worker "openai-http" for chat completions, or set wire="responses" if this relay implements /responses`);
    }
  } else if (cleanWorker === "claude") {
    if (info.hardOpenAiOnlyUrl) {
      const fix = info.responsesOnlyUrl ? "codex" : "openai-http or codex";
      mismatches.push(`endpoint "${baseUrl}" is an OpenAI wire endpoint (expected wire: anthropic) — set this provider's worker to ${fix} (claude only speaks the Anthropic wire)`);
    } else if (!info.anthropicUrl && (info.defaultChatRelayUrl || info.genericV1Url) && cleanWire !== "anthropic" && cleanProtocol !== "anthropic") {
      mismatches.push(`endpoint "${baseUrl}" defaults to the OpenAI wire (expected wire: anthropic) — set worker to openai-http or codex, or set wire="anthropic" if this endpoint speaks the Anthropic wire`);
    }
  } else if (cleanWorker === "openai-http") {
    if (info.anthropicUrl) {
      mismatches.push(`base URL "${baseUrl}" is the Anthropic wire (expected wire: chat-completions) — set this provider's worker to claude`);
    } else if (info.responsesOnlyUrl) {
      mismatches.push(`endpoint "${baseUrl}" is an OpenAI Responses endpoint (expected wire: chat-completions) — set this provider's worker to codex`);
    }
  }
  return mismatches;
}

function workerOnPath(worker, env = process.env, platform = process.platform) {
  const dirs = String(env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':').filter(Boolean);
  const names = platform === 'win32' ? [`${worker}.cmd`, `${worker}.exe`, `${worker}.bat`, worker] : [worker];
  return dirs.some(dir => names.some(name => {
    try { return fs.statSync(path.join(dir, name)).isFile(); } catch { return false; }
  }));
}

export function validateProviderEntry(entry, { env = process.env, platform = process.platform } = {}) {
  const problems = [];
  if (!entry) problems.push("provider does not exist in ~/.atl/providers.json");
  else {
    if (!entry.base_url) problems.push(`no base URL stored — set it with 'atl provider add ${entry.id} --base-url ...' or the TUI p screen`);
    if (!entry.api_key) problems.push(`no API key stored — set it with 'atl provider key ${entry.id} --key-env VAR' or the TUI p screen`);
    if (!["claude", "codex", "openai-http"].includes(String(entry.worker || ""))) {
      problems.push(`worker "${entry.worker}" is not claude, codex, or openai-http`);
    } else if (entry.worker === "openai-http") {
      try {
        const endpoint = new URL(entry.base_url);
        const loopback = ["localhost", "127.0.0.1", "::1"].includes(endpoint.hostname.replace(/^\[|\]$/g, "").toLowerCase());
        if (endpoint.username || endpoint.password) problems.push("base URL must not contain credentials");
        if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && loopback)) problems.push("openai-http requires HTTPS, or HTTP on localhost/loopback");
        if (endpoint.search || endpoint.hash) problems.push("base URL must not contain a query or fragment");
      } catch { problems.push("base URL must be a valid HTTP(S) URL"); }
      if (String(entry.protocol || "").toLowerCase() !== "openai") problems.push("openai-http requires protocol=openai");
      if (!entry.model) problems.push("no model stored; set a model before planning");
    } else if (!workerOnPath(entry.worker, env, platform)) {
      problems.push(`required CLI "${entry.worker}" was not found on PATH; install it or add its directory to PATH`);
    }
    if (!PROVIDER_PROTOCOLS.includes(String(entry.protocol || "custom").toLowerCase())) {
      problems.push(`protocol "${entry.protocol}" is not openai, anthropic, or custom`);
    }
    problems.push(...wireMismatches(entry.worker, entry.base_url, { protocol: entry.protocol, wire: entry.wire }));
  }
  return problems;
}

// The exact environment a spawned worker needs to reach this provider.
//  - claude worker: point the Anthropic-compatible CLI at the endpoint and pin
//    every model slot (Claude Code routes "small/fast" background calls
//    separately — leaving them unset breaks against third-party endpoints).
//  - codex worker: stage an isolated CODEX_HOME whose config.toml defines the
//    provider with env_key; the key travels in ATL_PROVIDER_API_KEY.
export function credentialContext(entry) {
  const problems = validateProviderEntry(entry);
  if (problems.length) throw new Error(problems.join("; "));
  const model = entry.model || "";
  if (entry.worker === "openai-http") return { worker: "openai-http", env: {} };
  if (entry.worker === "claude") {
    return {
      worker: "claude",
      env: {
        ANTHROPIC_BASE_URL: entry.base_url,
        ANTHROPIC_AUTH_TOKEN: entry.api_key,
        ANTHROPIC_API_KEY: entry.api_key,
        ...(model ? {
          ANTHROPIC_MODEL: model,
          ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
          ANTHROPIC_DEFAULT_SONNET_MODEL: model,
          ANTHROPIC_DEFAULT_OPUS_MODEL: model,
        } : {}),
      },
    };
  }
  const home = stageCodexHome(entry);
  return {
    worker: "codex",
    env: {
      CODEX_HOME: home,
      ATL_PROVIDER_API_KEY: entry.api_key,
    },
  };
}

// Managed per-provider Codex home: never touches the user's real
// ~/.codex/config.toml, and the staged home has no auth.json, so codex can
// only authenticate through the env_key we inject.
export function stageCodexHome(entry) {
  const home = path.join(os.homedir(), ".atl", "codex", entry.id);
  fs.mkdirSync(home, { recursive: true });
  const providerId = entry.id.replace(/[^\w-]/g, "-");
  const config = [
    `# Managed by ATL for user provider "${entry.id}" — safe to delete.`,
    `model = ${JSON.stringify(entry.model || "default")}`,
    ...(entry.thinking_level ? [`model_reasoning_effort = ${JSON.stringify(entry.thinking_level)}`] : []),
    `model_provider = ${JSON.stringify(providerId)}`,
    "",
    `[model_providers.${providerId}]`,
    `name = ${JSON.stringify(entry.label || entry.id)}`,
    `base_url = ${JSON.stringify(entry.base_url)}`,
    `env_key = "ATL_PROVIDER_API_KEY"`,
    // Codex 0.149+ hard-rejects wire_api = "chat" at config load (chat
    // completions support was removed), so the staged home always declares
    // codex's native Responses wire. Endpoints that never grew a /responses
    // route are rejected earlier by validateProviderEntry's wire checks.
    `wire_api = "responses"`,
    "",
  ].join("\n");
  fs.writeFileSync(path.join(home, "config.toml"), config, "utf8");
  return home;
}
