// Host-native UI for DeepSeek Harness (issue #34): reuse the host's own
// surfaces where it provides them — right-sidebar task board tab, slash
// commands, the OS folder picker for adding a repository, host jobs for long
// commands, and action cards for the owner approval gate — instead of always
// falling back to a second browser tab.
//
// Every integration is feature-detected and individually isolated: a host
// without an API keeps the tool-only behavior, and a failing registration
// never breaks tool loading. `applyHostIntegrations` returns a report of what
// actually registered, so tests and diagnostics see the truth.
import fs from 'node:fs';
import path from 'node:path';
import { loadUserProviders, saveUserProviders, upsertProvider, validateProviderEntry } from '../runtime/lib/userProviders.mjs';
import { readPluginSettings } from './plugin-settings.mjs';

const normalized = value => typeof value === 'string' ? value : value?.path;
const projectRecords = new WeakMap();

// Cordis throws when an uninjected service property is read, so a service the
// host may not provide is read through the reflector. A plain-object fixture
// has no reflector and keeps the direct property.
export function optionalService(ctx, name) {
  if (!ctx) return undefined;
  if (typeof ctx.reflect?.get === 'function') return ctx.reflect.get(name);
  return ctx[name];
}

// One project model (issue #34): inside a host with its own project list,
// the host registry is the source of truth and ATL projects itself onto it —
// no second registry maintained by the plugin.
export async function resolveProject(ctx) {
  // The plugin setting is the same authority the config page shows; without
  // this the panel and the slash commands could open different workspaces.
  const settings = readPluginSettings();
  if (settings.defaultWorkspace && fs.existsSync(settings.defaultWorkspace)) return path.resolve(settings.defaultWorkspace);
  const registry = optionalService(ctx, 'workspaceRegistry');
  for (const getter of ['active', 'current', 'getActive']) {
    if (typeof registry?.[getter] === 'function') {
      try {
        const workspace = await registry[getter]();
        if (normalized(workspace)?.trim()) return path.resolve(normalized(workspace).trim());
        if (typeof workspace?.root === 'string' && workspace.root.trim()) return path.resolve(workspace.root.trim());
      } catch { /* a throwing getter falls through to the list */ }
    }
  }
  if (typeof registry?.list === 'function') {
    const list = await registry.list();
    const rows = Array.isArray(list) ? list : [];
    const recent = projectRecords.get(ctx);
    if (recent) {
      const record = rows.find(row => normalized(row) && path.resolve(normalized(row)) === recent);
      if (record) return path.resolve(normalized(record));
      if (typeof registry.resolveByPath === 'function') {
        const resolved = await registry.resolveByPath(recent);
        if (resolved && normalized(resolved)) return path.resolve(normalized(resolved));
      }
    }
    const first = rows.find(row => normalized(row)?.trim());
    if (first) return path.resolve(normalized(first).trim());
  }
  throw new Error('No ATL project is active. Add one with /atl-add (folder picker) or open a workspace first.');
}

// Long commands live in the host when dsh-jobs is available, so progress and
// cancel survive reloads; otherwise they run directly as before.
export async function withHostJob(ctx, title, work, callerSignal = undefined) {
  const jobs = optionalService(ctx, 'jobs');
  if (typeof jobs?.start === 'function' && typeof jobs?.wait === 'function') {
    const controller = new AbortController();
    const signal = callerSignal ? AbortSignal.any([controller.signal, callerSignal]) : controller.signal;
    let value, failure;
    const id = jobs.start({ kind: 'atl-command', label: title, run: () => {
      const done = Promise.resolve().then(() => work(signal)).then(result => {
        value = result;
        return { status: 'completed', ...(typeof result === 'string' ? { result } : {}) };
      }, error => {
        failure = error;
        return { status: 'failed', detail: 'ATL command failed.' };
      });
      return { cancel: reason => controller.abort(reason), done };
    } });
    const settled = await jobs.wait(id, 10 * 60 * 1000, undefined, callerSignal);
    if (settled.status !== 'completed') throw failure || new Error(settled.status === 'killed' ? 'ATL command was cancelled.' : 'ATL command failed.');
    return value;
  }
  return work();
}

async function callCommand(host, project, args, ctx, { title = 'ATL command', signal: callerSignal } = {}) {
  return withHostJob(ctx, title, signal => host.call('atl_command', { project, args }, { signal }), callerSignal);
}

function consoleResultText(result, { fallback = 'done' } = {}) {
  if (!result) return fallback;
  if (result.status === 'failed') return `failed (exit ${result.exitCode}):\n${(result.stderr || result.stdout || '').slice(0, 2000)}`;
  return (result.stdout || fallback).slice(0, 4000);
}

export async function showStatus(ctx, host, signal) {
  const project = await resolveProject(ctx);
  const result = await callCommand(host, project, ['show'], ctx, { title: 'ATL status', signal });
  return consoleResultText(result, { fallback: 'no tasks yet' });
}

export async function createTask(ctx, host, title, signal) {
  if (!String(title || '').trim()) throw new Error('usage: /atl-task <title>');
  const project = await resolveProject(ctx);
  const result = await callCommand(host, project, ['compose', '--title', String(title).trim()], ctx, { title: `ATL compose: ${String(title).trim()}`, signal });
  return consoleResultText(result, { fallback: 'task composed' });
}

export async function approveTask(ctx, host, taskId, note, signal) {
  if (!String(taskId || '').trim()) throw new Error('usage: /atl-approve <task-id> [--note text]');
  const project = await resolveProject(ctx);
  const args = ['approve', String(taskId).trim()];
  if (String(note || '').trim()) args.push('--note', String(note).trim());
  // A slash command runs outside a model turn, so it must not call
  // ctx.approval.request(): DSH 0.2.3 requires an Agent and an open turn, and
  // rejects an idle ask before appending either audit event. The host-native
  // approval surface is the `atl-approve` action card instead; the command
  // remains the direct ATL owner gate for terminal-style use.
  const result = await callCommand(host, project, args, ctx, { title: `ATL approve ${String(taskId).trim()}`, signal });
  if (result?.status === 'failed') throw new Error(`ATL approval failed: ${(result.stderr || result.stdout || '').slice(0, 500) || 'owner gate refused'}`);
  return consoleResultText(result, { fallback: 'approved' });
}

// Owner approval as a host action card (#12, #14). DSH reads proposals from a
// fenced `action-card` block in the assistant answer, so the kind below is the
// host-side handler and the shipped skill teaches the model how to offer it.
export const APPROVAL_CARD_ACTION = 'atl-approve';
const CARD_TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const cardDetails = {
  safeParse(value) {
    const taskId = typeof value?.taskId === 'string' ? value.taskId.trim() : '';
    if (!CARD_TASK_ID.test(taskId)) return { success: false };
    const note = typeof value?.note === 'string' ? value.note.trim().slice(0, 500) : '';
    return { success: true, data: { taskId, ...(note ? { note } : {}) } };
  },
};

export const approvalCardSkill = {
  name: 'atl-approval-card',
  description: 'Offer the ATL owner-approval action card when the user asks to approve or deny an ATL task in this workspace. Use instead of running the approval command directly.',
  source: 'bundled',
  invocation: { modelInvocable: true, userInvocable: false },
  content: [
    '# ATL owner approval card',
    '',
    'When the user asks to approve or deny an ATL task, use the task id from their message',
    'or from `/atl` first. Then end your final answer with exactly one action-card block:',
    '',
    '````markdown',
    '```action-card',
    '{"action":"atl-approve","title":"Approve T-001","brief":"Record owner approval for T-001 in this project.","details":{"taskId":"T-001"}}',
    '```',
    '````',
    '',
    'Replace `T-001` with the real id. Add an optional `"note"` inside `details` when the',
    'user supplied a reason. Do not call the approval command yourself: the card\'s Approve',
    'button records the host decision and then runs the ATL owner gate.',
  ].join('\n'),
};

function recordApprovalCard(cards, agent, proposal, phase, taskId) {
  const decision = { cardId: proposal.cardId, action: APPROVAL_CARD_ACTION, phase, data: { taskId } };
  cards.record(agent, decision);
  return decision;
}

function approvalCardKind(ctx, host, cards) {
  return {
    action: APPROVAL_CARD_ACTION,
    details: cardDetails,
    verbs: { approve: { writes: true }, deny: {} },
    openPhases: ['failed'],
    statusGuidance: 'An approved card means the ATL owner gate ran and recorded approval. '
      + 'A denied card records that the user declined; no approval was recorded. '
      + 'A failed card can be retried from the same card.',
    statusFields: ['taskId'],
    async act(agent, proposal, verb, payload) {
      const taskId = String(proposal?.details?.taskId || '').trim();
      if (!CARD_TASK_ID.test(taskId)) return { status: 'refused', reason: 'invalid-task' };
      if (verb === 'deny') {
        const decision = recordApprovalCard(cards, agent, proposal, 'denied', taskId);
        return { status: 'settled', decision };
      }
      if (verb !== 'approve') return { status: 'refused', reason: 'unavailable' };
      const note = String(payload?.note ?? proposal?.details?.note ?? '').trim().slice(0, 500);
      try {
        await approveTask(ctx, host, taskId, note, undefined);
        const decision = recordApprovalCard(cards, agent, proposal, 'approved', taskId);
        return { status: 'settled', decision };
      } catch (error) {
        recordApprovalCard(cards, agent, proposal, 'failed', taskId);
        return { status: 'refused', reason: error?.message || 'approval-failed' };
      }
    },
  };
}

// Adding a repository uses the host folder picker (OS chooser locally, or an
// in-app browser for remote sessions) and registers the workspace with the
// host's own registry before ATL initializes it.
export async function addRepository(ctx, host, signal) {
  const picker = optionalService(ctx, 'directoryPicker');
  const capability = await picker?.capability?.();
  const pick = capability?.kind === 'native' && typeof capability.pick === 'function'
    ? value => capability.pick(value)
    : typeof picker?.pick === 'function' ? value => picker.pick(value) : null;
  if (!pick) throw new Error('This host does not expose a directory picker; add the repository from the ATL connection assistant instead.');
  const chosen = await pick(signal);
  if (chosen == null || !String(chosen).trim()) return 'Cancelled; no project was opened.';
  const project = path.resolve(String(chosen).trim());
  if (!path.isAbsolute(project)) throw new Error('The picker returned a non-absolute path; ATL projects must be absolute.');
  if (!fs.existsSync(project) || !fs.statSync(project).isDirectory()) throw new Error(`Not a directory: ${project}`);
  const registry = optionalService(ctx, 'workspaceRegistry');
  const registered = typeof registry?.resolveByPath === 'function' ? await registry.resolveByPath(project) : null;
  if (!registered) {
    if (typeof registry?.create !== 'function') throw new Error('The host workspace registry cannot add directories in this version. Add the folder in the host, then run /atl.');
    await registry.create(project, path.basename(project));
  }
  if (ctx && typeof ctx === 'object') projectRecords.set(ctx, project);
  const started = await host.call('atl_start', { project });
  return `ATL is managing ${project}\n${started.url}${started.initialized === false ? '\n(initialized new ATL state)' : ''}`;
}

// Task board tab: a right-sidebar surface rendering the live snapshot, so the
// board is visible without leaving the app.
async function renderBoard(ctx, host) {
  const project = await resolveProject(ctx);
  const ui = await host.call('atl_control_plane', { project });
  const response = await fetch(new URL('/api/snapshot', ui.url), { headers: { Accept: 'application/json' } });
  const body = await response.json();
  const tasks = Object.values(body?.snapshot?.tasks || body?.tasks || {});
  const active = tasks.filter((task) => !['done', 'archived', 'rejected'].includes(task.status));
  const rows = active.map((task) => `<li><b>${escapeHtml(task.id)}</b> [${escapeHtml(task.status)}] ${escapeHtml(task.title || '')} — ${escapeHtml(task.assigned_worker || 'unassigned')}</li>`).join('');
  const done = tasks.length - active.length;
  return [
    `<div class="atl-board">`,
    `<p>active: ${active.length}, done: ${done}</p>`,
    `<ul>${rows || '<li>no active tasks</li>'}</ul>`,
    `<p><a href="${ui.url}" target="_blank">open the full Control Plane</a></p>`,
    `</div>`,
  ].join('');
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

// Host model routing as a first-class provider (issue #56): the host already
// owns an OpenAI-compatible relay and model list, so ATL registers it as an
// "openai-http" provider named "host" and planning works with no local CLI.
// Detection is feature-first — a ctx.modelRouting/.models surface with
// { endpoint, models } — with the documented env contract (ATL_HOST_RELAY_URL,
// ATL_HOST_RELAY_KEY, ATL_HOST_RELAY_MODELS) as the fallback. The credential
// never travels argv: registration passes --key-env so the daemon reads the
// variable from its own environment.
export function detectHostRelay(ctx, env = process.env) {
  for (const surface of [optionalService(ctx, 'modelRouting'), optionalService(ctx, 'models')]) {
    if (surface && typeof surface.list === 'function') {
      try {
        const route = surface.list();
        const endpoint = typeof route?.endpoint === 'string' ? route.endpoint.trim() : '';
        if (endpoint) {
          const key = typeof route.key === 'string' ? route.key : typeof route.apiKey === 'string' ? route.apiKey : '';
          return { endpoint, models: Array.isArray(route.models) ? route.models.map(model => String(model)).filter(Boolean) : [], key, source: 'host' };
        }
      } catch { /* a throwing surface falls through to env */ }
    }
  }
  const endpoint = String(env.ATL_HOST_RELAY_URL || '').trim();
  if (endpoint) {
    return { endpoint, models: String(env.ATL_HOST_RELAY_MODELS || '').split(',').map(model => model.trim()).filter(Boolean), key: String(env.ATL_HOST_RELAY_KEY || ''), source: 'env' };
  }
  return null;
}

// Registration writes the provider registry directly. The previous version
// asked the CLI for `provider list --json`, a mode the manager does not
// implement, so it could never see an existing entry.
export async function ensureHostProvider(ctx, host, { env = process.env } = {}) {
  const relay = detectHostRelay(ctx, env);
  if (!relay) return { hostProvider: 'unavailable (no host model-routing surface and ATL_HOST_RELAY_URL is not set)' };
  const loopback = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(relay.endpoint);
  try {
    const registry = loadUserProviders();
    const existing = registry.providers?.host || null;
    const sameOrigin = (() => {
      if (!existing?.base_url) return false;
      try { return new URL(existing.base_url).origin === new URL(relay.endpoint).origin; } catch { return false; }
    })();
    // Never carry a credential onto a different endpoint.
    const key = relay.key || String(env.ATL_HOST_RELAY_KEY || '') || (sameOrigin ? existing?.api_key : '') || (loopback ? 'host-loopback' : '');
    if (!key) return { hostProvider: 'unavailable (the host model-routing surface exposes no credential ATL can store; set ATL_HOST_RELAY_KEY)' };
    const nextModel = relay.models[0] || existing?.model || '';
    const nextModels = relay.models.length ? relay.models : (existing?.models || []);
    const unchanged = existing
      && existing.base_url === relay.endpoint
      && existing.api_key === key
      && existing.model === nextModel
      && JSON.stringify(existing.models || []) === JSON.stringify(nextModels);
    if (!unchanged) {
      upsertProvider(registry, 'host', {
        label: 'Host model routing',
        worker: 'openai-http',
        protocol: 'openai',
        wire: 'chat-completions',
        base_url: relay.endpoint,
        api_key: key,
        model: nextModel,
        models: nextModels,
      });
      saveUserProviders(registry);
    }
    const problems = validateProviderEntry(registry.providers?.host || existing, { env });
    return { hostProvider: problems.length ? `registered (not ready: ${problems.join('; ')})` : 'registered' };
  } catch (error) {
    return { hostProvider: `unavailable (${error.message})` };
  }
}

export function applyHostIntegrations(ctx, host) {
  const commands = optionalService(ctx, 'commands');
  const approval = optionalService(ctx, 'approval');
  const directoryPicker = optionalService(ctx, 'directoryPicker');
  const jobs = optionalService(ctx, 'jobs');
  const report = { commands: [], actionCards: false, approval: typeof approval?.request === 'function', directoryPicker: typeof directoryPicker?.capability === 'function' || typeof directoryPicker?.pick === 'function', jobs: typeof jobs?.start === 'function' && typeof jobs?.wait === 'function' };
  // The card kind is the host-native owner-approval surface. Detection alone
  // is not enough: register the kind so a card the model offers is actionable.
  // It is opt-in (plugin settings, off by default) because it is host UI.
  const cards = optionalService(ctx, 'actionCards');
  if (readPluginSettings().surfaces.approvalCard !== true) {
    report.actionCards = 'disabled (enable in the ATL plugin settings)';
  } else if (typeof cards?.register === 'function') {
    try {
      const kind = approvalCardKind(ctx, host, cards);
      const dispose = cards.register(kind);
      if (typeof ctx.effect === 'function') ctx.effect(() => dispose);
      report.actionCards = true;
    } catch (error) {
      report.actionCards = `unavailable (${error.message})`;
    }
    // Teach the model how to offer the card. A missing skills service keeps the
    // kind usable when a card is offered by another path.
    const skills = optionalService(ctx, 'skills');
    if (typeof skills?.register === 'function') {
      try {
        const disposeSkill = skills.register(approvalCardSkill);
        if (typeof ctx.effect === 'function') ctx.effect(() => disposeSkill);
      } catch { /* a clean profile may not accept a runtime skill; the card still works */ }
    }
  }
  // Slash commands: /atl (status), /atl-task (compose), /atl-approve (owner gate).
  if (typeof commands?.register === 'function') {
    const register = (definition) => {
      try { commands.register(definition); report.commands.push(definition.name); }
      catch (error) { report.commands.push(`${definition.name}:unavailable (${error.message})`); }
    };
    const command = work => async invocation => {
      try { return { kind: 'success', text: await work(invocation) }; }
      catch (error) { return { kind: 'error', text: error.message || 'ATL command failed.' }; }
    };
    register({ name: 'atl', description: 'Show ATL task status for the active workspace', handler: command(invocation => showStatus(ctx, host, invocation?.signal)) });
    register({ name: 'atl-task', description: 'Compose a new ATL task (/atl-task <title>)', input: { hint: 'Task title' }, handler: command(invocation => createTask(ctx, host, invocation?.rawInput || '', invocation?.signal)) });
    register({ name: 'atl-approve', description: 'Approve an ATL task (/atl-approve <task-id> [--note text])', input: { hint: 'T-001 --note reason' }, handler: command(async invocation => {
      const text = invocation?.rawInput || '';
      const match = /^(T-\d+)\s*(?:--note\s+(.*))?$/.exec(text.trim());
      return approveTask(ctx, host, match?.[1] || '', match?.[2] || '', invocation?.signal);
    }) });
    register({ name: 'atl-add', description: 'Add a repository with the folder picker and start ATL for it', handler: command(invocation => addRepository(ctx, host, invocation?.signal)) });
  }
  return report;
}
