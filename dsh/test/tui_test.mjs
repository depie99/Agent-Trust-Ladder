/**
 * ATL dsh-TUI surfaces - fake-ctx unit tests (REFERENCES R29-R34, P4).
 *
 * These drive the plugin the way dsh-TUI would: a fake Cordis ctx exposes the
 * four adapter services and records every register/set/setField/open call, so
 * the assertions are about the exact arguments the host would receive. The
 * pin's own harness plays the same role (API-TUI.md section 10).
 *
 * Run: node --test dsh/test/tui_test.mjs   (from Agent-Trust-Ladder/)
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  RENDERER_TYPE,
  MAX_LINES,
  MAX_LINE_CELLS,
  MAX_TITLE_CELLS,
  GLYPHS,
  cellWidth,
  renderVerdict,
} from '../tui/render.mjs'
import {
  FIELD_KEY,
  STATUS_KEY,
  FIELD_MAX_CELLS,
  FIELD_SLOT,
  FIELD_TONES,
  fieldModel,
  statusLineText,
  statusSegments,
} from '../tui/status.mjs'
import {
  SCENE_ID,
  SCENE_TITLE,
  SCENE_CLOSE_HINT,
  sceneLines,
  shouldClose,
} from '../tui/scene.mjs'
import {
  createSnapshotCache,
  createTuiPlugin,
  createTrustScene,
  verifyAdapter,
} from '../../plugins/atl-trust-tui.mjs'

const ALLOWED_NON_ASCII = new Set([GLYPHS.ok, GLYPHS.stale, GLYPHS.missing, GLYPHS.failed, '─', '·', '…', '—'])

function seededSnapshot() {
  return {
    healthy: true,
    version: 1,
    sessionId: 'sess-1',
    rung: { level: 2, cap: 'class', label: 'L2', boundBy: 'feature_work' },
    verdict: {
      itemId: 'T-002',
      title: 'Validate empty form submissions',
      status: 'failed',
      passed: 4,
      total: 5,
      treeHash: '5c0de21',
      ageDays: 1,
    },
    questions: [
      { key: 'what-changed', label: 'What changed?', status: 'ok', answer: 'Empty submit path now validates', facts: ['commit b81f3a4'] },
      { key: 'why', label: 'Why?', status: 'ok', answer: 'Three 4xx reports point at the form', facts: ['issue #114'] },
      { key: 'what-could-break', label: 'What could break?', status: 'ok', answer: 'Checkout callers still mapped', facts: ['grep · 2 hits'] },
      { key: 'downstream-impact', label: 'Downstream impact?', status: 'ok', answer: 'Two callers mapped', facts: ['suite'] },
      { key: 'objective-achieved', label: 'Objective achieved?', status: 'failed', answer: 'Empty form still submits', facts: ['run R-118'] },
    ],
    gates: [{ itemId: 'T-002', title: 'Edit runtime/forms', missing: ['q5'], stale: [], why: 'recheck failed' }],
    recheck: null,
    receipt: { itemId: 'T-002', href: 'atl://receipt/T-002', status: 'failed' },
    sessionMarker: { pendingGate: false, idle: true },
    jobs: [],
    toast: null,
    trustTab: {
      itemId: 'T-002',
      ladder: [
        { level: 3, label: 'Trusted', earned: false, why: 'needs a clean recheck' },
        { level: 2, label: 'Implementer', earned: true, why: 'earned' },
        { level: 1, label: 'Contributor', earned: true, why: 'earned' },
        { level: 0, label: 'Observer', earned: true, why: 'earned' },
      ],
      whyNot: ['L3 needs a clean recheck on T-002'],
      receipts: [{ itemId: 'T-002', href: 'atl://receipt/T-002', treeHash: '5c0de21', status: 'failed', ok: false }],
    },
    config: { surfaces: [{ id: 'tui', label: 'TUI', enabled: true }], anyStretchEnabled: false },
  }
}

function makeStore(snapshot) {
  const calls = []
  return {
    calls,
    computeSnapshot(args) {
      calls.push(args)
      if (snapshot instanceof Error) throw snapshot
      return typeof snapshot === 'function' ? snapshot() : snapshot
    },
  }
}

function makeAsyncStore(snapshot, options) {
  const calls = []
  const settings = options || {}
  return {
    calls,
    computeSnapshot(args) {
      calls.push(args)
      if (settings.reject) {
        return Promise.reject(settings.reject instanceof Error ? settings.reject : new Error(String(settings.reject)))
      }
      return Promise.resolve(typeof snapshot === 'function' ? snapshot() : snapshot)
    },
  }
}

function makeCtx(servicesOverride) {
  const calls = { get: [], renderers: [], fields: [], statuses: [], scenes: [], commands: [], effects: [], opened: [] }
  const services = {
    tuiRenderers: {
      register(type, renderer, identity) {
        calls.renderers.push({ type, renderer, identity })
        return () => {}
      },
    },
    tuiStatus: {
      setField(key, text, options, identity) {
        calls.fields.push({ key, text, options, identity })
        return () => {}
      },
      set(key, text, identity) {
        calls.statuses.push({ key, text, identity })
        return () => {}
      },
    },
    tuiScenes: {
      register(descriptor, identity) {
        calls.scenes.push({ descriptor, identity })
        return () => {}
      },
      open(id) {
        calls.opened.push(id)
        return servicesOverride && servicesOverride.openResult === false ? false : true
      },
    },
    tuiPluginHost: {
      registerCommand(pluginCtx, definition) {
        calls.commands.push({ pluginCtx, definition })
        return () => {}
      },
    },
  }
  const ctx = {
    get(service) {
      calls.get.push(service)
      return Object.prototype.hasOwnProperty.call(services, service) ? services[service] : undefined
    },
    effect(fn) {
      // Cordis calls the effect callback now and keeps its return as the
      // disposer, so the fake does the same.
      const dispose = typeof fn === 'function' ? fn() : undefined
      calls.effects.push(dispose)
      return () => {}
    },
  }
  return { ctx, calls }
}

async function applyPlugin(options) {
  const config = options || {}
  const snapshot = config.snapshot === undefined ? seededSnapshot() : config.snapshot
  const store = config.store || makeStore(snapshot)
  const fake = config.fake || makeCtx(config.services)
  const plugin = createTuiPlugin({
    root: '/tmp/atl-tui-test-root',
    loadStore: config.loadStore || (async () => store),
    loadEngine: config.loadEngine,
    verify: config.verify,
    intervalMs: config.intervalMs === undefined ? 0 : config.intervalMs,
  })
  const result = await plugin.apply(fake.ctx)
  return { ctx: fake.ctx, calls: fake.calls, store, result }
}

function commandDef(calls, commandName) {
  const found = calls.commands.find((entry) => entry.definition && entry.definition.name === commandName)
  return found ? found.definition : undefined
}

function assertPlain(text) {
  assert.equal(typeof text, 'string')
  assert.ok(!text.includes('\u001b'), 'renderer output must not contain ANSI')
  for (const ch of text) {
    if (ch.codePointAt(0) > 0x7f) assert.ok(ALLOWED_NON_ASCII.has(ch), 'unexpected glyph: ' + ch)
  }
  return true
}

test('R29 renderer: registered once with a one-slash kebab type', async () => {
  const { calls, ctx, result } = await applyPlugin()
  assert.equal(calls.renderers.length, 1)
  const type = calls.renderers[0].type
  assert.match(type, /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/u)
  assert.equal(type.split('/').length, 2)
  assert.equal(type, RENDERER_TYPE)
  assert.equal(calls.renderers[0].identity, ctx)
  assert.equal(result.registered, true)
  assert.ok(result.surfaces.includes('renderer:' + RENDERER_TYPE))
})

test('R29 renderer: title row + 5 evidence rows + footer inside the pin caps', async () => {
  const { calls } = await applyPlugin()
  const rendered = calls.renderers[0].renderer(undefined)
  assert.ok(rendered && typeof rendered === 'object')
  assert.equal(typeof rendered.title, 'string')
  assert.ok(cellWidth(rendered.title) <= MAX_TITLE_CELLS, 'title over 120 cells')
  assert.ok(Array.isArray(rendered.lines))
  assert.ok(rendered.lines.length <= MAX_LINES)
  for (const line of rendered.lines) {
    assert.equal(typeof line, 'string')
    assertPlain(line)
    assert.ok(cellWidth(line) <= MAX_LINE_CELLS, 'line over 400 cells: ' + cellWidth(line))
  }
  const evidence = rendered.lines.filter((line) => /^ {2}[✓◐○✕] /u.test(line))
  assert.equal(evidence.length, 5)
  const footer = rendered.lines[rendered.lines.length - 1]
  assert.match(footer, /4 of 5 verified/u)
  assert.match(footer, /next: \/verify T-002/u)
  assert.match(rendered.title, /T-002/u)
  assert.match(rendered.title, /L2/u)
})

test('R29 renderer: status glyphs come only from the fixed plain set', async () => {
  const { calls } = await applyPlugin()
  const rendered = calls.renderers[0].renderer(undefined)
  const glyphs = new Set()
  for (const line of rendered.lines) {
    const match = /^ {2}([✓◐○✕]) /u.exec(line)
    if (match) glyphs.add(match[1])
  }
  for (const glyph of glyphs) {
    assert.ok(Object.values(GLYPHS).includes(glyph), 'unexpected status glyph: ' + glyph)
  }
  assert.deepEqual([...glyphs].sort(), [GLYPHS.ok, GLYPHS.failed].sort())
})

test('R29 evidence rows use the amended five-question list, in order, with no sixth row', async () => {
  const { calls } = await applyPlugin()
  const rendered = calls.renderers[0].renderer(undefined)
  const rowLines = rendered.lines.filter((line) => /^ {2}[✓◐○✕] /u.test(line))
  assert.equal(rowLines.length, 5)
  const labels = rowLines.map((line) => line.replace(/^ {2}[✓◐○✕] /u, '').slice(0, 21).trim())
  assert.deepEqual(labels, [
    'What changed?',
    'Why?',
    'What could break?',
    'Downstream impact?',
    'Objective achieved?',
  ])
  // Amendment 3: boundary-contracts is NOT a verdict-card row. Even if a store
  // projection carried it as a sixth question it must never be rendered.
  const sixth = seededSnapshot()
  sixth.questions.push({ key: 'boundary-contracts', label: 'Boundary contracts?', status: 'ok', answer: 'attested', facts: [] })
  const extra = await applyPlugin({ snapshot: sixth })
  const extraRows = extra.calls.renderers[0].renderer(undefined)
  assert.equal(extraRows.lines.filter((line) => /^ {2}[✓◐○✕] /u.test(line)).length, 5)
  assert.ok(!extraRows.lines.some((line) => line.includes('Boundary')))
})

test('R29 renderer: unhealthy or missing snapshot renders nothing', async () => {
  assert.equal(renderVerdict(undefined), undefined)
  assert.equal(renderVerdict({ healthy: false }), undefined)
  const hidden = await applyPlugin({ snapshot: Object.assign(seededSnapshot(), { healthy: false }) })
  assert.equal(hidden.calls.renderers[0].renderer(undefined), undefined)
})

test('R31 footer field: seeded state is ATL L2 ◐ 4/5 within 16 cells', async () => {
  const { calls, ctx } = await applyPlugin()
  assert.equal(calls.fields.length, 1)
  const field = calls.fields[0]
  assert.equal(field.key, FIELD_KEY)
  assert.equal(field.text, 'ATL L2 ◐ 4/5')
  assert.equal(cellWidth(field.text), 12)
  assert.ok(cellWidth(field.text) <= FIELD_MAX_CELLS)
  assert.equal(field.options.maxCells, FIELD_MAX_CELLS)
  assert.equal(field.options.maxCells, 16)
  assert.equal(field.options.slot, FIELD_SLOT)
  assert.ok(FIELD_TONES.includes(field.options.tone))
  assert.equal(field.options.tone, 'warning')
  assert.equal(field.identity, ctx)
})

test('R31 footer field: clamps hostile input to 16 cells and keeps one tone', async () => {
  const snapshot = seededSnapshot()
  snapshot.verdict.itemId = 'T-002-with-a-very-long-identifier'
  const { calls } = await applyPlugin({ snapshot })
  const field = calls.fields[0]
  assert.ok(cellWidth(field.text) <= 16, 'field text over the budget')
  assert.ok(FIELD_TONES.includes(field.options.tone))
  assertPlain(field.text)
})

test('R32 status line: seeded state publishes the exact line', async () => {
  const { calls, ctx } = await applyPlugin()
  assert.equal(calls.statuses.length, 1)
  const status = calls.statuses[0]
  assert.equal(status.key, STATUS_KEY)
  assert.equal(status.text, 'atl: L2 · 1 gate · failed 1')
  assert.equal(status.identity, ctx)
  assert.equal(statusLineText(seededSnapshot()), 'atl: L2 · 1 gate · failed 1')
})

test('R32 status line: retry/running and stale variants stay plain and single-tone', async () => {
  const running = seededSnapshot()
  running.recheck = { running: true, jobId: 'job-1', label: 'atl verify T-002', percent: 42 }
  assert.equal(statusLineText(running), 'atl: L2 · 1 gate · failed 1 · verifying 42%')
  const stale = seededSnapshot()
  stale.questions[4].status = 'stale'
  stale.verdict.status = 'stale'
  stale.verdict.passed = 4
  stale.receipt.status = 'stale'
  stale.trustTab.receipts[0].status = 'stale'
  assert.equal(statusLineText(stale), 'atl: L2 · 1 gate · stale 1')
})

// D2: a REAL failed recheck keeps the five evidence rows ok but flips
// verdict.status to "failed" (store statusFor); the line must still say failed 1.
test('R32 status line: real failed-recheck shape (evidence ok, verdict failed) says failed 1', async () => {
  const failedRecheck = seededSnapshot()
  failedRecheck.questions = seededSnapshot().questions.map((question) => ({ ...question, status: 'ok' }))
  failedRecheck.verdict.status = 'failed'
  failedRecheck.verdict.passed = 5
  failedRecheck.receipt.status = 'failed'
  failedRecheck.trustTab.receipts[0].status = 'failed'
  assert.deepEqual(statusSegments(failedRecheck), { failed: 1, stale: 0 })
  assert.equal(statusLineText(failedRecheck), 'atl: L2 · 1 gate · failed 1')
  const { calls } = await applyPlugin({ snapshot: failedRecheck })
  assert.equal(calls.statuses[0].text, 'atl: L2 · 1 gate · failed 1')
})

test('R32 status line: stale-evidence shape (verdict stale, evidence stale) says stale 1', async () => {
  const staleEvidence = seededSnapshot()
  staleEvidence.questions[4].status = 'stale'
  staleEvidence.verdict.status = 'stale'
  staleEvidence.verdict.passed = 4
  staleEvidence.receipt.status = 'stale'
  staleEvidence.trustTab.receipts[0].status = 'stale'
  assert.deepEqual(statusSegments(staleEvidence), { failed: 0, stale: 1 })
  const { calls } = await applyPlugin({ snapshot: staleEvidence })
  assert.equal(calls.statuses[0].text, 'atl: L2 · 1 gate · stale 1')
})

test('R32 status line: healthy evidence has no failed/stale segment', async () => {
  const healthy = seededSnapshot()
  healthy.questions = healthy.questions.map((question) => ({ ...question, status: 'ok' }))
  healthy.verdict.status = 'verified'
  healthy.verdict.passed = 5
  healthy.receipt.status = 'verified'
  healthy.trustTab.receipts[0].status = 'verified'
  healthy.trustTab.receipts[0].ok = true
  assert.deepEqual(statusSegments(healthy), { failed: 0, stale: 0 })
  assert.equal(statusLineText(healthy), 'atl: L2 · 1 gate')
})

test('R32 status line: failed wins over stale when both evidence kinds exist', async () => {
  const mixed = seededSnapshot()
  mixed.questions[0].status = 'stale'
  mixed.verdict.status = 'failed'
  assert.deepEqual(statusSegments(mixed), { failed: 1, stale: 1 })
  assert.equal(statusLineText(mixed), 'atl: L2 · 1 gate · failed 1')
})

test('R33 scene: descriptor registered; not opened by registration', async () => {
  const { calls, ctx } = await applyPlugin()
  assert.equal(calls.scenes.length, 1)
  const descriptor = calls.scenes[0].descriptor
  assert.equal(descriptor.id, SCENE_ID)
  assert.equal(descriptor.id, 'atl-trust')
  assert.equal(descriptor.title, SCENE_TITLE)
  assert.equal(descriptor.title, 'Trust')
  assert.equal(typeof descriptor.component, 'function')
  assert.equal(calls.scenes[0].identity, ctx)
  assert.deepEqual(calls.opened, [])
  assert.ok(sceneLines(seededSnapshot()).length <= 100)
})

test('R33 scene: opened only from the plugin own /trust command', async () => {
  const { calls } = await applyPlugin()
  assert.deepEqual(calls.opened, [])
  const trust = commandDef(calls, 'trust')
  assert.ok(trust, 'trust command must be registered')
  assert.equal(typeof trust.description, 'string')
  assert.ok(trust.description.length > 0)
  const outcome = await trust.handler({ rawInput: '' })
  assert.equal(outcome.kind, 'success')
  assert.deepEqual(calls.opened, [SCENE_ID])
})

test('R33 scene: q and Esc close through the host close() prop', async () => {
  const Scene = createTrustScene(() => seededSnapshot())
  let pressed
  const closed = []
  const elements = []
  const React = {
    createElement(type, props, children) {
      elements.push({ type, props, children })
      return { type, props, children }
    },
  }
  const ui = {
    useInput(callback) { pressed = callback },
    Box: function Box() {},
    Text: function Text() {},
  }
  const tree = Scene({ React, ui, close: () => closed.push('close') })
  assert.equal(tree.type, ui.Box)
  assert.equal(tree.children.length, sceneLines(seededSnapshot()).length)
  assert.equal(typeof pressed, 'function')
  pressed('q', {})
  pressed('', { escape: true })
  pressed('x', {})
  assert.deepEqual(closed, ['close', 'close'])
  assert.equal(shouldClose('q', {}), true)
  assert.equal(shouldClose('Q', {}), true)
  assert.equal(shouldClose('', { escape: true }), true)
  assert.equal(shouldClose('x', {}), false)
  assert.ok(sceneLines(seededSnapshot()).some((line) => line.includes(SCENE_CLOSE_HINT)))
})

test('R34 verify command: handler invokes the adapter with the store item id', async () => {
  const verified = []
  const { calls } = await applyPlugin({
    verify: {
      async run(itemId, context) {
        verified.push({ itemId, hasContext: Boolean(context && context.ctx) })
        return { status: 'completed' }
      },
    },
  })
  const verify = commandDef(calls, 'verify')
  assert.ok(verify, 'verify command must be registered')
  const outcome = await verify.handler({ rawInput: ' T-002' })
  assert.equal(outcome.kind, 'success')
  assert.equal(typeof outcome.text, 'string')
  assert.equal(outcome.text, 'ATL verify T-002 started')
  assert.deepEqual(verified, [{ itemId: 'T-002', hasContext: true }])
})

test('R34 verify command: uses engine.runRecheck when the P2 engine exists', async () => {
  const engineCalls = []
  const { calls } = await applyPlugin({
    loadEngine: async () => ({
      async runRecheck(itemId) {
        engineCalls.push(itemId)
        return { status: 'completed', jobId: 'job-42' }
      },
    }),
  })
  const outcome = await commandDef(calls, 'verify').handler({})
  assert.equal(outcome.kind, 'success')
  assert.deepEqual(engineCalls, ['T-002'])
})

test('R34 verify command: an unwired adapter returns an explicit error, never a fake success', async () => {
  const { calls } = await applyPlugin({
    loadEngine: async () => { throw new Error('no engine yet') },
  })
  const outcome = await commandDef(calls, 'verify').handler({})
  assert.equal(outcome.kind, 'error')
  assert.match(outcome.text, /not wired/u)
  assert.equal(typeof verifyAdapter.run, 'function')
})

test('fail quiet: a throwing or missing store registers nothing and never throws', async () => {
  const missing = await applyPlugin({ loadStore: async () => { throw new Error('store module missing') } })
  assert.equal(missing.result.registered, false)
  assert.deepEqual(missing.calls.renderers, [])
  assert.deepEqual(missing.calls.fields, [])
  assert.deepEqual(missing.calls.statuses, [])
  assert.deepEqual(missing.calls.scenes, [])
  assert.deepEqual(missing.calls.commands, [])
  assert.deepEqual(missing.calls.effects, [])

  const thrown = await applyPlugin({ store: makeStore(new Error('ledger unreadable')) })
  assert.equal(thrown.result.registered, false)
  assert.deepEqual(thrown.calls.renderers, [])
  assert.deepEqual(thrown.calls.commands, [])

  const malformed = await applyPlugin({ store: makeStore(null) })
  assert.equal(malformed.result.registered, false)
  assert.deepEqual(malformed.calls.renderers, [])
})

test('fail quiet: unhealthy snapshot hides the field, status line and renderer', async () => {
  const { calls, result } = await applyPlugin({ snapshot: Object.assign(seededSnapshot(), { healthy: false }) })
  assert.equal(result.registered, true)
  assert.deepEqual(calls.fields, [])
  assert.deepEqual(calls.statuses, [])
  assert.equal(calls.renderers[0].renderer(undefined), undefined)
  assert.match(sceneLines({ healthy: false }).join('\n'), /unavailable/u)
})

test('R30: no tuiDialogs or approval surface is touched', async () => {
  const { calls } = await applyPlugin()
  assert.ok(!calls.get.includes('tuiDialogs'), 'tuiDialogs must never be probed')
  assert.deepEqual(calls.commands.map((entry) => entry.definition.name).sort(), ['trust', 'verify'])
  assert.equal(calls.scenes.length, 1)
  assert.equal(calls.fields.length, 1)
  assert.equal(calls.statuses.length, 1)
})

test('plain text: every recorded surface string is ANSI-free', async () => {
  const { calls } = await applyPlugin()
  const rendered = calls.renderers[0].renderer(undefined)
  const strings = [rendered.title, ...rendered.lines, calls.fields[0].text, calls.statuses[0].text, ...sceneLines(seededSnapshot())]
  for (const text of strings) assertPlain(text)
})

// ---------------------------------------------------------------------------
// Integration fix (task-7): the P2 store.computeSnapshot is ASYNC.
// ---------------------------------------------------------------------------

test('async store: apply awaits the first resolved snapshot before registering anything', async () => {
  let resolveSnapshot
  const gate = new Promise((resolve) => { resolveSnapshot = resolve })
  const asyncStore = { calls: 0, computeSnapshot() { this.calls += 1; return gate } }
  const fake = makeCtx()
  const plugin = createTuiPlugin({
    root: '/tmp/atl-tui-test-root',
    loadStore: async () => asyncStore,
    intervalMs: 0,
  })
  const pending = plugin.apply(fake.ctx)
  await new Promise((resolve) => setTimeout(resolve, 10))
  // First snapshot still unresolved: nothing may be registered or published.
  assert.equal(fake.calls.renderers.length, 0)
  assert.equal(fake.calls.fields.length, 0)
  assert.equal(fake.calls.statuses.length, 0)
  assert.equal(fake.calls.scenes.length, 0)
  assert.equal(fake.calls.commands.length, 0)
  assert.equal(fake.calls.effects.length, 0)
  resolveSnapshot(seededSnapshot())
  const result = await pending
  assert.equal(result.registered, true)
  assert.equal(asyncStore.calls, 1)
  assert.equal(fake.calls.renderers.length, 1)
  assert.equal(fake.calls.fields.length, 1)
  assert.equal(fake.calls.fields[0].text, 'ATL L2 ◐ 4/5')
  assert.equal(fake.calls.statuses[0].text, 'atl: L2 · 1 gate · failed 1')
})

test('async store: the sync renderer reads the cache and never returns a Promise', async () => {
  const store = makeAsyncStore(seededSnapshot())
  const { calls, result } = await applyPlugin({ store })
  assert.equal(result.registered, true)
  assert.equal(store.calls.length, 1)
  const rendered = calls.renderers[0].renderer(undefined)
  assert.ok(rendered && typeof rendered === 'object')
  assert.equal(typeof rendered.then, 'undefined')
  assert.equal(typeof rendered.title, 'string')
  assert.equal(rendered.lines.filter((line) => /^ {2}[✓◐○✕] /u.test(line)).length, 5)
  // Cache reads are synchronous: the renderer added no store round-trip.
  assert.equal(store.calls.length, 1)
  assert.equal(typeof result.refresh, 'function')
  assert.equal(result.read().healthy, true)
})

test('async cache: refresh updates the cache; a rejected refresh empties it (fail quiet)', async () => {
  let round = 0
  const store = {
    computeSnapshot() {
      round += 1
      if (round === 1) return Promise.resolve(seededSnapshot())
      return Promise.reject(new Error('ledger read failed'))
    },
  }
  const cache = createSnapshotCache(store, { root: '/tmp/atl-tui-test-root' })
  assert.equal(cache.read(), null)
  assert.equal(renderVerdict(cache.read()), undefined)
  const first = await cache.refresh()
  assert.ok(first && first.healthy === true)
  assert.ok(renderVerdict(cache.read()))
  const second = await cache.refresh()
  assert.equal(second, null)
  assert.equal(cache.read(), null)
  assert.equal(renderVerdict(cache.read()), undefined)
  cache.dispose()
  assert.equal(cache.read(), null)
})

test('async store: a rejected snapshot registers nothing and never throws', async () => {
  const rejected = await applyPlugin({ store: makeAsyncStore(null, { reject: new Error('async ledger failure') }) })
  assert.equal(rejected.result.registered, false)
  assert.deepEqual(rejected.calls.renderers, [])
  assert.deepEqual(rejected.calls.fields, [])
  assert.deepEqual(rejected.calls.statuses, [])
  assert.deepEqual(rejected.calls.scenes, [])
  assert.deepEqual(rejected.calls.commands, [])
  assert.deepEqual(rejected.calls.effects, [])

  const missing = await applyPlugin({ loadStore: async () => { throw new Error('async store module missing') } })
  assert.equal(missing.result.registered, false)
  assert.deepEqual(missing.calls.renderers, [])
})

test('async store: the interval refresh updates the cache and republishes the field/status', async () => {
  const finished = seededSnapshot()
  finished.verdict.passed = 5
  finished.verdict.status = 'verified'
  finished.questions[4].status = 'ok'
  finished.receipt.status = 'verified'
  finished.trustTab.receipts[0].status = 'verified'
  finished.trustTab.receipts[0].ok = true
  let round = 0
  const store = {
    computeSnapshot() {
      round += 1
      return Promise.resolve(round === 1 ? seededSnapshot() : finished)
    },
  }
  const { calls } = await applyPlugin({ store, intervalMs: 10 })
  assert.equal(calls.fields.length, 1)
  await new Promise((resolve) => setTimeout(resolve, 60))
  const lastField = calls.fields[calls.fields.length - 1]
  assert.equal(lastField.text, 'ATL L2 ✓ 5/5')
  assert.equal(lastField.options.tone, 'success')
  const lastStatus = calls.statuses[calls.statuses.length - 1]
  assert.equal(lastStatus.text, 'atl: L2 · 1 gate')
  // Effect cleanup stops the timer.
  if (typeof calls.effects[0] === 'function') calls.effects[0]()
  const seen = calls.fields.length
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(calls.fields.length, seen)
})

test('async verify: the adapter starts the same job as web /verify (engine.startRecheck)', async () => {
  const engineCalls = []
  const { calls } = await applyPlugin({
    store: makeAsyncStore(seededSnapshot()),
    loadEngine: async () => ({
      startRecheck(itemId, options) {
        engineCalls.push({ itemId, options })
        return { jobId: 'job-7', itemId }
      },
    }),
  })
  const outcome = await commandDef(calls, 'verify').handler({ rawInput: ' T-002' })
  assert.equal(outcome.kind, 'success')
  assert.deepEqual(engineCalls.map((call) => call.itemId), ['T-002'])
  assert.equal(engineCalls[0].options.root, '/tmp/atl-tui-test-root')
  assert.equal(engineCalls[0].options.sessionId, null)
  assert.ok(engineCalls[0].options.ctx)
})
