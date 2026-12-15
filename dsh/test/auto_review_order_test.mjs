// Run both production plugins through the installed DSH pre-dispatch pipeline.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { apply as applyAtl } from '../../plugins/atl-trust-host.mjs';
import { openLedger } from '../lib/ledger.mjs';

const hostDir = process.env.DSH_HOST_DIR;
assert.ok(hostDir, 'Set DSH_HOST_DIR to a directory with the pinned DSH installation.');
const host = createRequire(path.resolve(hostDir, 'package.json'));
const dsh = createRequire(host.resolve('@deepseek-ai/dsh/package.json'));
const release = JSON.parse(readFileSync(new URL('../../release/version.json', import.meta.url), 'utf8'));
// DSH_HOST_VERSION points the suite at a candidate host (issue #149 evidence
// runs); it never widens the shipped engines.dsh claim.
const requestedVersion = process.env.DSH_HOST_VERSION || release.host;
const listedHosts = Array.isArray(release.hosts) ? release.hosts : [release.host];
if (!listedHosts.includes(requestedVersion)) {
  console.warn('[atl] DSH_HOST_VERSION ' + requestedVersion + ' is not in release/version.json hosts; evidence run only, not a supported-host claim');
}
const hostVersion = dsh('./package.json').version;
assert.equal(hostVersion, requestedVersion);
assert.equal(dsh('@deepseek-ai/dsh-experimental-auto-review/package.json').version, hostVersion);
const { apply: applyReview } = await import(pathToFileURL(dsh.resolve('@deepseek-ai/dsh-experimental-auto-review')));
const { ToolExecutionPipeline } = await import(pathToFileURL(dsh.resolve('@deepseek-ai/dsh-tools/pipeline')));
const { Context } = await import(pathToFileURL(dsh.resolve('@deepseek-ai/cordis')));

function pendingCall(tool, args = { file_path: 'app.js' }) {
  const block = { type: 'tool-call', id: 'one', name: tool, arguments: JSON.stringify(args) };
  const step = { turn: 1, step: 1 };
  const events = [
    { type: 'step/start', data: step },
    { type: 'assistant/message', data: { ...step, message: { content: [block] } } },
    { type: 'tool/call', data: { ...step, ...block, callId: block.id } },
  ];
  const session = {
    id: 'session', surface: { nodes: [1] }, snapshotEvents: () => events,
    requestHeader: () => ({
      config: { provider: 'fixture', model: 'reviewer' },
      tools: [{ name: tool, description: 'fixture tool', parameters: { type: 'object' } }],
    }),
  };
  return { name: tool, arguments: args, rootCallId: block.id, callId: block.id,
    signal: new AbortController().signal, agent: { session, sessionId: session.id } };
}

for (const order of ['ATL first', 'Auto review first']) {
  test(order + ' on DSH ' + hostVersion, async (t) => {
    const root = mkdtempSync(path.join(tmpdir(), 'atl-order-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    await openLedger({ root }).setRung({ item: 'order', rung: 'L0' });
    const ctx = new Context();
    let review, override, reviews = 0;
    ctx.provide('permissionPresets', { current: () => 'auto', registerAuto: () => () => {} });
    const prompts = [];
    ctx.provide('approval', {
      overrideOf: () => override,
      request(request) { prompts.push(request); return 'rejected'; },
    });
    ctx.provide('workingDirectory', { ensure: () => root });
    ctx.provide('llm', { async *stream(options) {
      assert.equal(options.purpose, 'auto-review');
      reviews++;
      const text = JSON.stringify(review);
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'text-delta', index: 0, text };
      yield { type: 'block-end', index: 0, block: { type: 'text', text } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    } });
    ctx.provide('commands', { register() {} });
    ctx.provide('tools', { register() {}, checkGuards() {} });
    ctx.provide('connection', { fetch: { register() {} } });
    ctx.provide('jobs', {});
    if (order === 'ATL first') applyAtl(ctx, { root });
    applyReview(ctx);
    if (order === 'Auto review first') applyAtl(ctx, { root });
    const pipeline = new ToolExecutionPipeline(ctx, {
      get: (name) => ({ name, description: 'fixture tool', parameters: { type: 'object' } }),
    });
    const prepare = (name, args) => pipeline.prepare(pendingCall(name, args));

    review = { risk: 'low', decision: 'allow' };
    override = 'ask';
    const held = await prepare('write');
    assert.equal(held.result?.error?.info?.code, 'APPROVAL_REJECTED', JSON.stringify(held.result));
    assert.match(prompts.at(-1).displayReason.en, /Needs L3/);
    assert.equal((await prepare('read')).kind, 'dispatch');
    // Issue #165: rc.2 ships Computer Use. The run_code-semantics cua tool takes
    // the command tier in both composition orders, under its registered name and
    // under the mcp__<server>__<raw> name an MCP client sees, while the read-only
    // reference lookup stays a passthrough.
    const cuaProgram = { code: 'inspect(1 + 1)', description: 'fixture program' };
    const cuaHeld = await prepare('cua_run_code', cuaProgram);
    assert.equal(cuaHeld.result?.error?.info?.code, 'APPROVAL_REJECTED', JSON.stringify(cuaHeld.result));
    assert.match(prompts.at(-1).displayReason.en, /Needs L2 to run/);
    const mcpCuaHeld = await prepare('mcp__cua-mcp__cua_run_code', cuaProgram);
    assert.equal(mcpCuaHeld.result?.error?.info?.code, 'APPROVAL_REJECTED', JSON.stringify(mcpCuaHeld.result));
    for (const name of ['cua_reset', 'mcp__cua-mcp__cua_reset']) {
      const reset = await prepare(name, {});
      assert.equal(reset.result?.error?.info?.code, 'APPROVAL_REJECTED', name);
      assert.match(prompts.at(-1).displayReason.en, /Needs L2 to run/);
    }
    assert.equal((await prepare('cua_get_api_reference', {})).kind, 'dispatch');

    review = { risk: 'high', decision: 'deny', reason: 'fixture denial' };
    override = 'never';
    const denied = await prepare('read');
    assert.equal(denied.result?.error?.info?.code, 'AUTO_REVIEW_DENIED', JSON.stringify(denied.result));
    assert.equal(prompts.length, 5, 'a hard denial never asks');
    override = 'ask';
    const escalated = await prepare('read');
    assert.equal(escalated.result?.error?.info?.code, 'APPROVAL_REJECTED', JSON.stringify(escalated.result));
    assert.match(prompts.at(-1).reason, /fixture denial/);
    assert.equal(reviews, 9, 'each case reached the actual reviewer');
  });
}
