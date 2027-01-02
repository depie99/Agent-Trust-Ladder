// ============================================================================
// ATL policy (P2): task classes, the DSH L0-L5 enforcement ceiling, and caps.
//
// Sources (frozen):
//   - Agent-Trust-Ladder/skills/atl-trust/references/ladder.md: canonical levels L0-L7,
//     conservative task-class ceilings, advancement/downgrade rules.
//   - docs/dsh-trust-surfaces.md: rung {level, cap, label, boundBy};
//     stale evidence caps at L2 (freshness).
//
// Dependency-free: Node 22 stdlib only. No DSH imports.
// ============================================================================

// The canonical ATL ladder has L0-L7. DSH alpha.4 exposes and enforces L0-L5.
// Keep this boundary explicit so a legacy L6/L7 record is retained as history,
// then conservatively clamped when it is evaluated by this host adapter.
export var CANONICAL_MAX_LEVEL = 7;
export var ENFORCED_MAX_LEVEL = 5;

var LEVEL_ROWS = [
  { level: 0, label: "L0", name: "Assist", capability: "Explain, search, draft, suggest edits", evidence: "Human inspects every output", limit: "No independent change claim" },
  { level: 1, label: "L1", name: "Safe implementer", capability: "Discover the repo, make reversible scoped edits, inspect own diff", evidence: "Instruction discovery, git safety, successful local review", limit: "Human verifies behavior" },
  { level: 2, label: "L2", name: "Feedback-loop implementer", capability: "Run and respond to relevant tests/static checks", evidence: "Repeatable commands plus one diagnose-repair-reverify loop", limit: "Checks may miss behavior" },
  { level: 3, label: "L3", name: "Behavior verifier", capability: "Prove accepted behavior project-specifically", evidence: "Acceptance examples mapped to credible checks; evidence packet", limit: "No authority to change intent/policy" },
  { level: 4, label: "L4", name: "Bounded investigator", capability: "Investigate defects/changes across one bounded context", evidence: "Reproducible diagnosis, impact analysis, review, regression evidence", limit: "No unsafe cross-boundary or production action" },
  { level: 5, label: "L5", name: "Coordinated delivery", capability: "Coordinate isolated workers on a bounded plan", evidence: "Ownership, integration evidence, independent review", limit: "Shared assumptions are not independent verification" },
];

export var LEVELS = Object.freeze(LEVEL_ROWS.map(function (row) { return Object.freeze(Object.assign({}, row)); }));
export var LEVEL_NAMES = Object.freeze(LEVEL_ROWS.reduce(function (acc, row) { acc[row.level] = row.name; return acc; }, {}));

// Conservative starting posture. ladder.md: "This template is not a claim about
// any project. Replace it with evidence-backed local policy during bootstrap/trust."
export var TASK_CLASSES = Object.freeze({
  docs_and_examples: Object.freeze({ ceiling: 5, approvals: Object.freeze(["review-before-merge"]) }),
  isolated_refactors: Object.freeze({ ceiling: 4, approvals: Object.freeze(["review-before-merge"]) }),
  feature_work: Object.freeze({ ceiling: 3, approvals: Object.freeze(["approved-spec"]) }),
  migrations: Object.freeze({ ceiling: 2, approvals: Object.freeze(["owner", "rollback-review"]) }),
  auth_payments_privacy: Object.freeze({ ceiling: 2, approvals: Object.freeze(["security-review"]) }),
  production_ops: Object.freeze({ ceiling: 1, approvals: Object.freeze(["explicit-human-authorization"]) }),
});

export var DEFAULT_TASK_CLASS = "feature_work";
export var FRESHNESS_CAP = 2;        // stale evidence caps at L2
export var IRREVERSIBILITY_CAP = 1;  // irreversible actions are not delegated
export var CONTEXT_CAP = 2;          // evidence scoped to another path caps at L2
export var OUT_OF_SCOPE_CAP = 1;     // changes outside the workspace are L1
export var SELF_ATTESTED_CAP = 2;    // self-attested evidence (no verifier ran) caps at L2
export var EDIT_REQUIRED_LEVEL = 3;  // "Rowan needs L3 to edit runtime/forms/validate.ts"
export var COMMAND_REQUIRED_LEVEL = 2;

var EDITABLE_TOOL_NAMES = new Set([
  "write", "edit", "apply_patch", "write_file", "edit_file", "create_file",
  "str_replace_editor", "str_replace_based_edit_tool", "multi_edit", "multiedit",
  "notebook_edit", "insert", "append_file", "patch", "add_file",
]);
var READ_ONLY_TOOL_NAMES = new Set([
  "read", "read_file", "view", "cat", "ls", "list", "list_dir", "glob", "grep",
  "search", "ripgrep", "find", "stat", "inspect", "fetch", "web_search", "web_fetch",
  // DSH 0.3.0-rc.2 Computer Use (issue #165): the API reference lookup reads
  // shipped documentation and never acts on the desktop.
  "cua_get_api_reference",
]);
// rc.2 Computer Use registers cua_run_code, a persistent program runtime with
// run_code semantics (args {code, description}): it reuses the command policy.
// Reset cancels a running program and discards its persistent environment.
var COMMAND_TOOL_NAMES = new Set(["bash", "pwsh", "run_code", "cua_run_code", "cua_reset", "terminal", "terminal_send", "subprocess", "execute"]);
var PATH_KEYS = ["file_path", "path", "file", "notebook_path", "target_file", "filename", "destination"];
var DESTRUCTIVE_COMMAND = /(git\s+push\s+(--force|-f)|git\s+reset\s+--hard|git\s+clean\s+-[fdx]|rm\s+(-[a-z]*r[a-z]*|-[a-z]*f[a-z]*)\s|rm\s+-rf\s|drop\s+(table|database)|truncate\s+table|shutdown|mkfs|dd\s+if=)/i;
var DESTRUCTIVE_TOOL = /(^|[_-])(delete|remove|destroy|unlink|truncate)([_-]|$)/i;

// ---- #174: Command Effect — what a shell command invokes ------------------
// Decision record: depie99/atl-marketplace#38 tickets #42/#43 (map issue #38,
// fix issue #46); spec release-evidence/issue-174-command-effect.md.
// A command tool is `read-only` only when every part of the command provably
// inspects; everything else — including anything unrecognized — is `mutating`
// and keeps today's pipeline (L2, text-derived class, destructive regex).
var READONLY_PEEL_DEPTH = 3;
var COMMAND_EFFECT_MAX_LENGTH = 10000;
var READONLY_BASH_PROGRAMS = new Set([
  "ls", "cat", "head", "tail", "wc", "stat", "du", "df", "file", "tree",
  "pwd", "which", "grep", "rg", "find",
]);
var GIT_READONLY_SUBCOMMANDS = new Set([
  "status", "log", "diff", "show", "rev-parse",
  "blame", "shortlog", "describe", "ls-files",
]);
var GIT_VETO_OPTION = /^(-c$|--ext-diff|--exec|--output)/;
var FIND_VETO_FLAG = /^(-delete$|-exec|-ok|-fprint|-fls)/;
var PWSH_READONLY_PROGRAMS = new Set([
  "get-childitem", "get-content", "get-item", "get-command", "select-string",
  "test-path", "measure-object", "compare-object",
  "ls", "dir", "gci", "cat", "type", "gc", "sls",
]);
var ASSIGNMENT_TOKEN = /^[A-Za-z_][A-Za-z0-9_]*=/;

// Quote-aware tokenizer: quoted spans become single opaque tokens; the
// separators ; && || & and newlines split segments. Returns null when the
// text cannot be analyzed safely (unclosed quote) — callers fail closed.
function tokenizeCommand(text) {
  var segments = [];
  var segment = [];
  var current = "";
  var quote = null;
  for (var i = 0; i < text.length; i += 1) {
    var ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    // OCR (PR #177 round 3): a backslash escapes the next character — without
    // this, `\"` outside quotes opened a span that never closed and failed
    // closed (safe, but wrong for ordinary escaped quotes).
    if (ch === "\\" && i + 1 < text.length) { current += text[i + 1]; i += 1; continue; }
    if (ch === "\"" || ch === "'") { quote = ch; continue; }
    if (ch === ";" || ch === "|" || ch === "&" || ch === "\n") {
      if ((ch === "|" || ch === "&") && text[i + 1] === ch) i += 1;
      if (current) { segment.push(current); current = ""; }
      if (segment.length > 0) segments.push(segment);
      segment = [];
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r") {
      if (current) { segment.push(current); current = ""; }
      continue;
    }
    current += ch;
  }
  if (quote) return null;
  if (current) segment.push(current);
  if (segment.length > 0) segments.push(segment);
  return segments;
}

// One segment is read-only when, after peeling the safe wrappers, the first
// token names a read-only program of the dialect and no veto flag follows.
function readSegmentEffect(segment, dialect) {
  var peelLeft = READONLY_PEEL_DEPTH;
  var index = 0;
  while (index < segment.length && peelLeft > 0) {
    var word = segment[index].toLowerCase();
    if (word === "sudo" || word === "nohup" || word === "command") { index += 1; peelLeft -= 1; continue; }
    if (word === "env") {
      if (segment[index + 1] && segment[index + 1].charAt(0) === "-") return false;
      index += 1; peelLeft -= 1; continue;
    }
    if (word === "timeout") {
      if (segment[index + 1] && /^\d+(\.\d+)?$/.test(segment[index + 1])) { index += 2; peelLeft -= 1; continue; }
      return false;
    }
    break;
  }
  if (index >= segment.length) return false;
  if (ASSIGNMENT_TOKEN.test(segment[index])) return false;
  var program = segment[index].normalize("NFKC").toLowerCase();
  if (dialect === "pwsh") return PWSH_READONLY_PROGRAMS.has(program);
  if (dialect === "bash") {
    if (program === "git") {
      var sub = index + 1 < segment.length ? segment[index + 1].toLowerCase() : "";
      if (!GIT_READONLY_SUBCOMMANDS.has(sub)) return false;
      for (var k = index + 2; k < segment.length; k += 1) {
        if (GIT_VETO_OPTION.test(segment[k])) return false;
      }
      return true;
    }
    if (program === "find") {
      for (var j = index + 1; j < segment.length; j += 1) {
        if (FIND_VETO_FLAG.test(segment[j])) return false;
      }
      return true;
    }
    return READONLY_BASH_PROGRAMS.has(program);
  }
  return false;
}

// Command Effect for a shell payload. Only the plain shell tools (bash on
// POSIX, pwsh on Windows) can ever resolve read-only; program runtimes
// (run_code, cua_run_code) and PTY writers (terminal_send) never do.
export function commandEffect(baseName, command) {
  if (baseName !== "bash" && baseName !== "pwsh") return "mutating";
  if (typeof command !== "string" || command.length === 0) return "mutating";
  if (command.length > COMMAND_EFFECT_MAX_LENGTH) return "mutating";
  for (var v = 0; v < command.length; v += 1) {
    var ch = command[v];
    // Redirection, substitution, backticks, and any subshell/process
    // substitution form veto read-only for the whole command.
    if (ch === ">" || ch === "<" || ch === "`" || ch === "(" || ch === ")") return "mutating";
  }
  var segments = tokenizeCommand(command);
  if (!segments || segments.length === 0) return "mutating";
  for (var s = 0; s < segments.length; s += 1) {
    if (!readSegmentEffect(segments[s], baseName)) return "mutating";
  }
  return "read-only";
}

// DSH publishes mcp__<server>__<tool>; mirror actionForTool's suffix unwrap.
function commandToolBaseName(toolName) {
  var name = typeof toolName === "string" ? toolName.toLowerCase() : "";
  if (name.startsWith("mcp__")) {
    var separator = name.lastIndexOf("__");
    if (separator > 5) name = name.slice(separator + 2);
  }
  return name;
}

var TASK_CLASS_RULES = [
  { taskClass: "migrations", test: function (value) { return /(^|\/)(migrations?|migrate|schema|ddl)(\/|\.|$)/i.test(value) || /\.sql$/i.test(value); } },
  { taskClass: "auth_payments_privacy", test: function (value) { return /(^|\/)(auth|login|oauth|sessions?|passwords?|secrets?|credentials?|tokens?|payments?|billing|privacy)(\/|\.|$)/i.test(value); } },
  { taskClass: "production_ops", test: function (value) { return /(^|\/)(deploy|deployment|release|infra|terraform|k8s|helm|production|prod)(\/|\.|$)/i.test(value); } },
  { taskClass: "docs_and_examples", test: function (value) { return /\.(md|mdx|txt|rst)$/i.test(value) || /(^|\/)docs?\//i.test(value); } },
];

// Parse a rung value ("L3", 3) into a level number; null when absent/invalid.
export function parseLevel(rung) {
  // Older records may hold L6/L7. Preserve their meaning as legacy input while
  // clamping the evaluated DSH rung to its currently enforced ceiling.
  if (typeof rung === "number") return Number.isInteger(rung) && rung >= 0 && rung <= CANONICAL_MAX_LEVEL ? Math.min(ENFORCED_MAX_LEVEL, rung) : null;
  if (typeof rung !== "string") return null;
  var match = /^l?\s*([0-7])$/i.exec(rung.trim());
  return match ? Math.min(ENFORCED_MAX_LEVEL, Number(match[1])) : null;
}

export function labelForLevel(level) {
  var value = Number(level);
  if (!Number.isInteger(value) || value < 0) return null;
  return "L" + Math.min(ENFORCED_MAX_LEVEL, value);
}

export function classCeiling(taskClass) {
  var record = Object.hasOwn(TASK_CLASSES, taskClass) ? TASK_CLASSES[taskClass] : null;
  return record ? record.ceiling : TASK_CLASSES[DEFAULT_TASK_CLASS].ceiling;
}

export function taskClassForPath(value) {
  if (typeof value !== "string" || value.length === 0) return DEFAULT_TASK_CLASS;
  var normalized = value.replace(/\\/g, "/");
  for (var i = 0; i < TASK_CLASS_RULES.length; i += 1) {
    if (TASK_CLASS_RULES[i].test(normalized)) return TASK_CLASS_RULES[i].taskClass;
  }
  return DEFAULT_TASK_CLASS;
}

// Hosts that apply a patch pass the change as text, not as a file_path. Read the
// first file the patch names so the gate can say which file it held and apply
// the path's task class instead of defaulting to feature_work.
var PATCH_PATH_PATTERNS = [
  /^\*\*\* (?:Update|Add|Delete) File:\s*(.+)$/m,
  /^\+\+\+ b\/(.+)$/m,
  /^--- a\/(.+)$/m,
  /^diff --git a\/(\S+) b\//m,
];

function pathFromPatchText(text) {
  if (typeof text !== "string" || text.length === 0) return null;
  for (var i = 0; i < PATCH_PATH_PATTERNS.length; i += 1) {
    var match = PATCH_PATH_PATTERNS[i].exec(text);
    if (match && match[1] && match[1].trim().length > 0) return match[1].trim();
  }
  return null;
}

// The shipped apply_patch tool accepts multiple operations and move targets.
export function pathsForAction(toolName, args, parsePatch) {
  if (toolName === "apply_patch") {
    const patch = args?.input ?? args?.patch;
    if (typeof patch !== "string") return [];
    if (typeof parsePatch !== "function") throw new Error("DSH apply_patch parser is unavailable");
    return parsePatch(patch).flatMap((operation) =>
      operation.kind === "update" && operation.moveTo
        ? [operation.path, operation.moveTo]
        : [operation.path],
    );
  }
  const target = pathFromArgs(args);
  return target ? [target] : [];
}

function pathFromArgs(args) {
  if (!args || typeof args !== "object") return null;
  for (var i = 0; i < PATH_KEYS.length; i += 1) {
    var value = args[PATH_KEYS[i]];
    if (typeof value === "string" && value.length > 0) return value;
  }
  var textKeys = ["patch", "diff", "input", "content"];
  for (var k = 0; k < textKeys.length; k += 1) {
    var path = pathFromPatchText(args[textKeys[k]]);
    if (path) return path;
  }
  return null;
}

// DSH publishes mcp__<server>__<tool>. Either component can contain "__".
// Keep every full-name restriction and use the suffix only as a fallback.
export function actionForTool(toolName, args) {
  var name = typeof toolName === "string" ? toolName.toLowerCase() : "";
  var action = actionForName(name, args);
  if (action !== "other" || !name.startsWith("mcp__")) return action;
  var separator = name.lastIndexOf("__");
  return separator > 5 ? actionForName(name.slice(separator + 2), args) : action;
}

function actionForName(name, args) {
  if (READ_ONLY_TOOL_NAMES.has(name)) return "read";
  if (name === "str_replace_editor" && args?.command === "view") return "read";
  if (EDITABLE_TOOL_NAMES.has(name) || DESTRUCTIVE_TOOL.test(name)) return "edit";
  if (COMMAND_TOOL_NAMES.has(name)) return "command";
  if (/(^|[_-])(edit|write|patch)([_-]|$)/.test(name)) return "edit";
  return "other";
}

function isIrreversible(toolName, args) {
  var name = typeof toolName === "string" ? toolName.toLowerCase() : "";
  if (DESTRUCTIVE_TOOL.test(name)) return true;
  var command = args && typeof args === "object" && typeof args.command === "string" ? args.command : "";
  if (command && DESTRUCTIVE_COMMAND.test(command)) return true;
  var value = args && typeof args === "object" ? args.force : undefined;
  if (value === true && command) return true;
  return false;
}

export function requiredLevelForAction(action) {
  if (action === "edit") return EDIT_REQUIRED_LEVEL;
  if (action === "command") return COMMAND_REQUIRED_LEVEL;
  return 0;
}

// classify({toolName, args}) -> { toolName, action, effect, path, taskClass, requiredLevel, irreversible }
// Default task class is feature_work (ladder template default posture).
// #174: command tools resolve a Command Effect first. A read-only command is
// admitted at level 0 and derives no task class from its text; a mutating
// command keeps today's pipeline exactly (L2, text-derived class, destructive
// regex) — the text class is load-bearing protection for mutating commands.
export function classify(options) {
  var input = options && typeof options === "object" ? options : {};
  var toolName = typeof input.toolName === "string" ? input.toolName : "";
  var args = input.args && typeof input.args === "object" ? input.args : {};
  var filePath = pathFromArgs(args);
  var action = actionForTool(toolName, args);
  var effect = action === "command"
    ? commandEffect(commandToolBaseName(toolName), typeof args.command === "string" ? args.command : undefined)
    : null;
  var requiredLevel = requiredLevelForAction(action);
  var taskClass;
  if (effect === "read-only") {
    requiredLevel = 0;
    taskClass = DEFAULT_TASK_CLASS;
  } else {
    taskClass = taskClassForPath(filePath || (typeof args.command === "string" ? args.command : ""));
  }
  return {
    toolName: toolName,
    action: action,
    effect: effect,
    path: filePath,
    taskClass: taskClass,
    requiredLevel: requiredLevel,
    irreversible: effect === "read-only" ? false : isIrreversible(toolName, args),
  };
}

function freshnessBinding(status) {
  if (status === "stale" || status === "failed" || status === "pending") {
    return { cap: "freshness", value: FRESHNESS_CAP, detail: status + " evidence" };
  }
  return null;
}

function contextBinding(record, options) {
  var scope = record && typeof record.scope === "string" && record.scope.length > 0 ? record.scope : null;
  var edited = typeof options.path === "string" && options.path.length > 0 ? options.path : null;
  var root = typeof options.root === "string" && options.root.length > 0 ? options.root : null;
  if (edited && root) {
    // Tool arguments are usually workspace-relative ("src/app.js"); only an
    // absolute path can be judged as outside the workspace.
    var absolute = edited.charAt(0) === "/";
    var normalizedRoot = root.replace(/\/+$/, "");
    if (absolute && !edited.startsWith(normalizedRoot + "/") && edited !== normalizedRoot) {
      return { cap: "context", value: OUT_OF_SCOPE_CAP, detail: "change outside the workspace" };
    }
  }
  if (edited && scope) {
    var pattern = scope.indexOf("/**") >= 0 ? scope.slice(0, scope.indexOf("/**")) : scope;
    if (pattern && edited.indexOf(pattern) < 0) {
      return { cap: "context", value: CONTEXT_CAP, detail: "evidence scope " + scope + " does not cover " + edited };
    }
  }
  return null;
}

// rungFor({ record, status, taskClass, path, root, irreversible, selfAttested })
// record is the P1 ledger item (rung/cap/by/title/scope); status is the frozen
// verdict status ("verified"|"stale"|"failed"|"pending"|"none"). selfAttested
// marks verified-status evidence that no verifier has backed; it caps at L2,
// because the agent cannot certify its own work past the command tier.
// Returns the frozen rung projection { level, cap, label, boundBy } plus the
// assessed level and class ceiling used to derive it.
export function rungFor(options) {
  var input = options && typeof options === "object" ? options : {};
  var record = input.record && typeof input.record === "object" ? input.record : null;
  var status = typeof input.status === "string" ? input.status : "none";
  var taskClass = typeof input.taskClass === "string" && Object.hasOwn(TASK_CLASSES, input.taskClass) ? input.taskClass : DEFAULT_TASK_CLASS;
  // An explicit assessed level lets a caller judge the rung from a fresh
  // verdict instead of the level frozen into the record. A passing recheck is
  // exactly that case: the evidence is verified now even though the last
  // recording stored a lower rung.
  var explicitAssessed = Number.isInteger(input.assessed) && input.assessed >= 0 && input.assessed <= 7
    ? Math.min(5, input.assessed)
    : null;
  var assessed = explicitAssessed !== null
    ? explicitAssessed
    : (record ? (parseLevel(record.rung) === null ? 1 : parseLevel(record.rung)) : 0);
  var ceiling = classCeiling(taskClass);
  var candidates = [{ cap: "class", value: ceiling, detail: taskClass + " ceiling L" + ceiling }];
  var freshness = freshnessBinding(status);
  if (freshness) candidates.push(freshness);
  var context = contextBinding(record, input);
  if (context) candidates.push(context);
  if (input.irreversible) {
    candidates.push({ cap: "irreversibility", value: IRREVERSIBILITY_CAP, detail: "irreversible action" });
  }
  if (input.selfAttested === true) {
    candidates.push({ cap: "self-attested", value: SELF_ATTESTED_CAP, detail: "self-attested evidence - no verifier has run" });
  }
  var binding = candidates[0];
  for (var i = 1; i < candidates.length; i += 1) {
    if (candidates[i].value < binding.value) binding = candidates[i];
  }
  var level = assessed;
  var cap = "class";
  var boundBy;
  if (binding.value < assessed) {
    level = binding.value;
    cap = binding.cap;
    boundBy = binding.cap + " - " + binding.detail + " (caps at " + labelForLevel(binding.value) + ")";
  } else {
    boundBy = "assessed " + labelForLevel(assessed) + " held by " + taskClass + " ceiling " + labelForLevel(ceiling);
  }
  return {
    level: level,
    cap: cap,
    label: labelForLevel(level),
    boundBy: boundBy,
    assessed: assessed,
    ceiling: ceiling,
    taskClass: taskClass,
  };
}

export { EDITABLE_TOOL_NAMES, READ_ONLY_TOOL_NAMES, COMMAND_TOOL_NAMES, PATH_KEYS };
