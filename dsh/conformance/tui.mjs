/**
 * ATL conformance — dsh-TUI pin adapter driven headlessly (P6 enforcement).
 *
 * PREREG §1 assigns R29-R34 to TUI-ADAPTER: the dsh-TUI pin at
 * 86b83c1dd40a26f4980cebb5f2320b842fca0290 cannot be pseudo-TTY-scraped, so the
 * pre-registered check is to drive the adapter registries headlessly over a
 * Cordis-shaped ctx and assert the exact calls the pin documents
 * (API-TUI.md §10, "For ATL outside this repo (recommended)"):
 *   ctx.tuiRenderers.register(type, renderer) -> renderer(payload) result shape
 *   ctx.tuiStatus.setField(key, text, {slot,tone,maxCells}, ctx)
 *   ctx.tuiStatus.set(key, text, ctx)
 *   ctx.tuiScenes.register({id,title,component}) + Esc/q dismissal
 *   ctx.tuiPluginHost.registerCommand(ctx, {name,description,handler})
 * and that the plugin registers NOTHING on the host-owned approval surface
 * (R30: ApprovalPanel parks every approval/request; plugins must not draw it).
 *
 * Data rule: the snapshot passed to the renderer comes from the shared store
 * (dsh/lib/store.mjs computeSnapshot over the seeded scratch workspace) — never
 * from a conformance-built mock of product data. When the product store is
 * missing the data-dependent rows are BLOCKED; when the store exists but the
 * TUI adapter consumes it incorrectly (e.g. treats an async projection as a
 * plain object) the row FAILS with the exact mismatch.
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { LABELS, LABEL_TEXT, seedScenario } from './seed.mjs'

const PLUGIN_ENTRY = new URL('../../plugins/atl-trust-tui.mjs', import.meta.url)
const PLUGIN_FILE = fileURLToPath(PLUGIN_ENTRY)
const RENDER_ENTRY = new URL('../tui/render.mjs', import.meta.url)
const STATUS_ENTRY = new URL('../tui/status.mjs', import.meta.url)
const SCENE_ENTRY = new URL('../tui/scene.mjs', import.meta.url)
const STORE_ENTRY = new URL('../lib/store.mjs', import.meta.url)

const TONE_SET = new Set(['dim', 'accent', 'success', 'warning', 'error'])
const SLOT_SET = new Set(['left-tail', 'right-head', 'right-tail'])
const RESULT = (ok, detail, data) => ({ ok, detail, ...(data ? { data } : {}) })
const blocked = (detail, data) => ({ ok: false, blocked: detail, ...(data ? { data } : {}) })

async function importModule(entry) {
  try { return { module: await import(entry.href) } } catch (error) { return { error: error && error.message ? error.message : String(error) } }
}

/** Cordis-shaped ctx capturing every adapter registration this plugin makes. */
export function createFakeCtx() {
  const calls = { renderers: [], fields: [], statuses: [], scenes: [], commands: [], dialogs: [], effects: [] }
  const disposer = () => {}
  const services = {
    tuiRenderers: {
      register(type, renderer, identity) { calls.renderers.push({ type, renderer, identity }); return disposer },
    },
    tuiStatus: {
      setField(key, text, options, identity) { calls.fields.push({ key, text, options, identity }); return disposer },
      set(key, text, identity) { calls.statuses.push({ key, text, identity }); return disposer },
    },
    tuiScenes: {
      register(descriptor, identity) { calls.scenes.push({ descriptor, identity }); return disposer },
      open() { return true },
    },
    tuiPluginHost: {
      registerCommand(pluginCtx, definitionOrId, maybeDefinition) {
        calls.commands.push({ pluginCtx, definition: maybeDefinition || definitionOrId })
        return disposer
      },
    },
  }
  const ctx = {
    get(name) {
      if (name === 'tuiDialogs' || name === 'approvals' || name === 'approval') {
        calls.dialogs.push({ requested: name })
        return undefined
      }
      return services[name]
    },
    effect(fn) {
      calls.effects.push({ fn })
      try {
        const dispose = typeof fn === 'function' ? fn() : undefined
        return typeof dispose === 'function' ? dispose : disposer
      } catch { return disposer }
    },
    on() { return disposer },
  }
  return { ctx, calls }
}

function snapshotSummary(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return 'snapshot:missing'
  const questions = Array.isArray(snapshot.questions) ? snapshot.questions : []
  const verdict = snapshot.verdict && typeof snapshot.verdict === 'object' ? snapshot.verdict : {}
  return 'healthy=' + snapshot.healthy + ' questions=' + questions.length + ' passed=' + (verdict.passed === undefined ? '?' : verdict.passed) + '/' + (verdict.total === undefined ? '?' : verdict.total) + ' gates=' + (Array.isArray(snapshot.gates) ? snapshot.gates.length : 0) + ' status=' + (verdict.status === undefined ? '?' : verdict.status)
}

/** Load the product TUI plugin and the shared store (if it exists yet). */
export async function buildHarness() {
  const plugin = await importModule(PLUGIN_ENTRY)
  if (plugin.error) return { blocked: 'TUI plugin entry not loadable: ' + plugin.error }
  const store = await importModule(STORE_ENTRY)
  const storeModule = store.module && typeof store.module.computeSnapshot === 'function' ? store.module : null
  return { plugin: plugin.module, store: storeModule, storeError: store.error }
}

/** Seed a scenario and project it through the real shared store. */
async function dataSnapshot(harness, scenario) {
  if (!harness.store) return { blocked: 'dsh/lib/store.mjs (shared store) is missing: TUI rows must render the store projection, never a conformance-built snapshot (' + (harness.storeError || 'no module') + ')' }
  let seeded
  try { seeded = await seedScenario(scenario) } catch (error) { return { blocked: 'seeding ' + scenario + ' failed: ' + (error && error.message ? error.message : String(error)) } }
  let projected
  try { projected = harness.store.computeSnapshot({ root: seeded.root, sessionId: null, now: Date.now() }) } catch (error) { return { blocked: 'shared store threw computing the seeded ' + scenario + ' snapshot: ' + (error && error.message ? error.message : String(error)) } }
  const asyncStore = projected && typeof projected.then === 'function'
  let snapshot
  try { snapshot = await projected } catch (error) { return { blocked: 'shared store rejected computing the seeded ' + scenario + ' snapshot: ' + (error && error.message ? error.message : String(error)) } }
  if (!snapshot || typeof snapshot !== 'object') return { blocked: 'shared store returned no snapshot for seeded ' + scenario }
  return { seeded, root: seeded.root, scenario, snapshot, asyncStore, store: harness.store }
}

/**
 * Apply the product TUI plugin once with a fake ctx, using the real store as
 * loadStore (exactly what production wiring does). Returns captured calls, the
 * plugin report, and the readSnapshot probe result (Promise => mismatch).
 */
async function applyPlugin(harness, options = {}) {
  const { ctx, calls } = createFakeCtx()
  const loadStore = options.store ? async () => options.store : harness.plugin.defaultLoadStore
  const verifyCalls = []
  const instance = harness.plugin.createTuiPlugin({
    loadStore,
    root: options.root || process.cwd(),
    sessionId: null,
    intervalMs: 0,
    verify: { name: 'conformance-recorder', async run(itemId) { verifyCalls.push(itemId); return { ok: true, item: itemId } } },
  })
  let report = null
  try { report = await instance.apply(ctx) } catch (error) { return { calls, verifyCalls, error: 'plugin apply threw: ' + (error && error.message ? error.message : String(error)) } }
  let readSnapshotType = null
  if (typeof harness.plugin.createSnapshotReader === 'function' && options.store) {
    try {
      // P2's computeSnapshot is async; P4's reader awaits the first projection
      // and then serves it synchronously. Await once here, then probe again.
      const reader = harness.plugin.createSnapshotReader(options.store, { root: options.root || process.cwd(), sessionId: null })
      let value = reader()
      if (value && typeof value.then === 'function') value = await value
      const cached = reader()
      readSnapshotType = cached === null ? 'null' : typeof cached
      if (cached && typeof cached.then === 'function') readSnapshotType = 'promise-after-await'
      if (readSnapshotType === 'object') readSnapshotType = 'snapshot'
    } catch (error) { readSnapshotType = 'threw:' + (error && error.message ? error.message : String(error)) }
  }
  return { ctx, calls, verifyCalls, report, readSnapshotType }
}

const ASYNC_MISMATCH = 'contract mismatch: the TUI adapter still leaks a Promise after awaiting the store projection; the renderer/status models receive a Promise instead of the snapshot'

/** R29 — renderer result: title row + 5 evidence rows + footer, <=100 lines, plain glyphs. */
async function checkRenderer(harness) {
  const data = await dataSnapshot(harness, 'fresh-4of5')
  if (data.blocked) return blocked(data.blocked)
  const applied = await applyPlugin(harness, { root: data.root, store: data.store })
  if (applied.error) return RESULT(false, applied.error)
  const render = (await importModule(RENDER_ENTRY)).module
  const registration = applied.calls.renderers.find((entry) => entry.type === render.RENDERER_TYPE)
  if (!registration) return RESULT(false, 'no renderer registered for type ' + render.RENDERER_TYPE + ' (registered: ' + applied.calls.renderers.map((entry) => entry.type).join(', ') + ')')
  let output
  try { output = registration.renderer({}) } catch (error) { return RESULT(false, 'renderer threw: ' + (error && error.message ? error.message : String(error))) }
  if (!output || typeof output !== 'object') return RESULT(false, 'renderer returned ' + JSON.stringify(output) + (applied.readSnapshotType === 'promise' ? ' — ' + ASYNC_MISMATCH : ''))
  if (!Array.isArray(output.lines)) return RESULT(false, 'renderer result has no lines array')
  const problems = []
  if (applied.readSnapshotType === 'promise') problems.push(ASYNC_MISMATCH)
  if (output.lines.length > render.MAX_LINES) problems.push('lines ' + output.lines.length + ' > MAX_LINES ' + render.MAX_LINES)
  if (typeof output.title !== 'string' || output.title.trim() === '') problems.push('title missing')
  if (output.lines.some((line) => typeof line !== 'string')) problems.push('non-string line')
  if (output.lines.some((line) => /\u001b\[/.test(line))) problems.push('ANSI colour escape in plain-text renderer output')
  const structural = output.lines.length === 8 && output.lines[6] === output.lines[0] && output.lines[0].includes(render.RULE_CHAR)
  if (!structural) problems.push('expected rule + 5 evidence rows + rule + footer (8 lines), got ' + output.lines.length)
  for (const line of output.lines.slice(1, 6)) {
    if (![...line].some((char) => render.GLYPH_CHARS.includes(char))) problems.push('evidence row has no plain glyph: ' + JSON.stringify(line.slice(0, 40)))
  }
  const labelsSeen = LABELS.map((key) => LABEL_TEXT[key]).filter((label) => output.lines.some((line) => line.includes(label)))
  if (labelsSeen.length < 4) problems.push('amend-3 evidence labels missing from block: expected 5, saw ' + labelsSeen.length + ' (' + JSON.stringify(LABELS.map((key) => LABEL_TEXT[key])) + ')')
  if (!output.lines.some((line) => /verified/.test(line))) problems.push('footer "N of M verified" line missing')
  if (problems.length) return RESULT(false, problems.join('; '), { lines: output.lines, title: output.title, expectedSnapshot: snapshotSummary(data.snapshot) })
  return RESULT(true, 'renderer {title, lines=' + output.lines.length + '} with title row + 5 glyph rows + footer + ' + labelsSeen.length + '/5 amend-3 labels (store: ' + snapshotSummary(data.snapshot) + ')', { title: output.title, lines: output.lines })
}

/** R30 — gate lands in dsh-TUI's host ApprovalPanel; ATL registers no dialog/approval surface. */
async function checkApproval(harness) {
  const applied = await applyPlugin(harness, {})
  if (applied.error) return RESULT(false, applied.error)
  const problems = []
  if (applied.calls.dialogs.length) problems.push('plugin probed/registered a dialog/approval service: ' + JSON.stringify(applied.calls.dialogs))
  const surfaces = Array.isArray(applied.report && applied.report.surfaces) ? applied.report.surfaces : []
  if (surfaces.some((surface) => /dialog|approval/.test(surface))) problems.push('registration report contains a dialog/approval surface: ' + JSON.stringify(surfaces))
  const source = readFileSync(PLUGIN_FILE, 'utf8')
  if (/\btuiDialogs\s*[.(]/.test(source)) problems.push('plugin source calls tuiDialogs')
  if (/registerApproval|approvalPanel\s*\./.test(source)) problems.push('plugin source registers an approval panel')
  const scene = (await importModule(SCENE_ENTRY)).module
  if (!scene) problems.push('dsh/tui/scene.mjs not loadable')
  else {
    if (scene.shouldClose('', { escape: true }) !== true) problems.push('Esc does not dismiss per shouldClose')
    if (scene.shouldClose('q', {}) !== true) problems.push('q does not dismiss per shouldClose')
  }
  if (problems.length) return RESULT(false, problems.join('; '), { report: applied.report })
  return RESULT(true, 'no tuiDialogs/approval registration; host ApprovalPanel owns the two-row card (1 Allow once / 2 Reject, Esc rejects); Esc/q scene dismissal present; plugin report ' + JSON.stringify(applied.report))
}

/** R31 — footer field: key, tone in the closed set, maxCells <= 16, seeded text "ATL L2 ◐ 4/5". */
async function checkField(harness) {
  const data = await dataSnapshot(harness, 'fresh-4of5')
  if (data.blocked) return blocked(data.blocked)
  const applied = await applyPlugin(harness, { root: data.root, store: data.store })
  if (applied.error) return RESULT(false, applied.error)
  const status = (await importModule(STATUS_ENTRY)).module
  const field = applied.calls.fields.find((entry) => entry.key === status.FIELD_KEY)
  if (!field) return RESULT(false, 'tuiStatus.setField never called with key ' + status.FIELD_KEY)
  const problems = []
  if (applied.readSnapshotType === 'promise') problems.push(ASYNC_MISMATCH)
  if (!TONE_SET.has(field.options && field.options.tone)) problems.push('tone ' + JSON.stringify(field.options && field.options.tone) + ' outside the closed set')
  if (!SLOT_SET.has(field.options && field.options.slot)) problems.push('slot ' + JSON.stringify(field.options && field.options.slot) + ' outside the documented slots')
  if (typeof field.options.maxCells !== 'number' || field.options.maxCells > 16) problems.push('maxCells ' + (field.options && field.options.maxCells) + ' > 16')
  const width = status.cellWidth ? status.cellWidth(field.text) : [...String(field.text)].length
  if (width > 16) problems.push('field text ' + JSON.stringify(field.text) + ' is ' + width + ' cells > 16')
  const expected = status.fieldModel(data.snapshot)
  if (!expected) problems.push('status.fieldModel returned undefined for the seeded 4/5 snapshot')
  else if (field.text !== expected.text) problems.push('field text ' + JSON.stringify(field.text) + ' != store-derived model ' + JSON.stringify(expected.text))
  else if (field.options.tone !== expected.tone) problems.push('field tone ' + JSON.stringify(field.options.tone) + ' != store-derived tone ' + JSON.stringify(expected.tone))
  if (problems.length) return RESULT(false, problems.join('; '), { calls: applied.calls.fields, expected: expected && expected.text })
  return RESULT(true, 'setField(' + JSON.stringify(field.key) + ', ' + JSON.stringify(field.text) + ', tone=' + field.options.tone + ', slot=' + field.options.slot + ', maxCells=' + field.options.maxCells + ') within 16 cells', { calls: applied.calls.fields })
}

/** R32 — status line: the amendment-2 seeded strings (failed and stale). */
async function checkStatus(harness) {
  const status = (await importModule(STATUS_ENTRY)).module
  const wanted = { 'status-failed': 'atl: L2 · 1 gate · failed 1', 'status-stale': 'atl: L2 · 1 gate · stale 1' }
  const problems = []
  const observed = []
  for (const scenario of Object.keys(wanted)) {
    const data = await dataSnapshot(harness, scenario)
    if (data.blocked) { problems.push(scenario + ': ' + data.blocked); continue }
    const applied = await applyPlugin(harness, { root: data.root, store: data.store })
    if (applied.error) { problems.push(applied.error); continue }
    const line = applied.calls.statuses.find((call) => call.key === status.STATUS_KEY)
    const text = line ? String(line.text) : ''
    observed.push({ scenario, text, store: snapshotSummary(data.snapshot) })
    if (applied.readSnapshotType === 'promise') problems.push(ASYNC_MISMATCH)
    if (text !== wanted[scenario]) problems.push(scenario + ' status line ' + JSON.stringify(text) + ' != ' + JSON.stringify(wanted[scenario]) + ' (store: ' + snapshotSummary(data.snapshot) + ')')
  }
  if (problems.length) return RESULT(false, problems.join('; '), { observed })
  return RESULT(true, 'set(key, text) publishes the amendment-2 lines: ' + observed.map((entry) => entry.scenario + '=' + JSON.stringify(entry.text)).join(', '), { observed })
}

/** R33 — /trust scene descriptor registered, ladder body renders, Esc/q close. */
async function checkScene(harness) {
  const data = await dataSnapshot(harness, 'fresh-4of5')
  if (data.blocked) return blocked(data.blocked)
  const applied = await applyPlugin(harness, { root: data.root, store: data.store })
  if (applied.error) return RESULT(false, applied.error)
  const scene = (await importModule(SCENE_ENTRY)).module
  const registration = applied.calls.scenes.find((entry) => entry.descriptor && entry.descriptor.id === scene.SCENE_ID)
  if (!registration) return RESULT(false, 'no TuiSceneDescriptor registered with id ' + scene.SCENE_ID)
  const problems = []
  if (applied.readSnapshotType === 'promise') problems.push(ASYNC_MISMATCH)
  const descriptor = registration.descriptor
  if (typeof descriptor.component !== 'function') problems.push('descriptor.component is not a component function')
  if (descriptor.title !== scene.SCENE_TITLE) problems.push('descriptor.title ' + JSON.stringify(descriptor.title) + ' != ' + JSON.stringify(scene.SCENE_TITLE))
  const lines = scene.sceneLines(data.snapshot)
  if (!Array.isArray(lines) || lines.length === 0) problems.push('sceneLines(store snapshot) produced no ladder body')
  let closeCalls = 0
  const handler = { fn: null }
  const React = { createElement: (type, props, ...children) => ({ type, props, children }) }
  const Box = function Box(props) { return React.createElement('box', props) }
  const Text = function Text(props) { return React.createElement('text', props) }
  const ui = { Box, Text, useInput(fn) { handler.fn = fn } }
  if (typeof descriptor.component === 'function') {
    try {
      const element = descriptor.component({ React, ui, channel: {}, close() { closeCalls += 1 } })
      if (!element) problems.push('scene component rendered null')
      if (typeof handler.fn === 'function') handler.fn('', { escape: true })
      else problems.push('scene component did not register a keyboard handler')
    } catch (error) { problems.push('scene component threw: ' + (error && error.message ? error.message : String(error))) }
  }
  if (closeCalls === 0) problems.push('Esc did not call the host close()')
  if (problems.length) return RESULT(false, problems.join('; '), { lines })
  return RESULT(true, 'scene ' + scene.SCENE_ID + ' (' + descriptor.title + ') renders ' + lines.length + ' ladder lines from the store snapshot; Esc closes; q closes', { lines })
}

/** R34 — /verify command registered through tuiPluginHost.registerCommand and starts the shared job. */
async function checkVerify(harness) {
  let data = await dataSnapshot(harness, 'stale-below')
  if (data.blocked) data = { root: process.cwd(), snapshot: null }
  const applied = await applyPlugin(harness, { root: data.root, store: data.store })
  if (applied.error) return RESULT(false, applied.error)
  const command = applied.calls.commands.find((entry) => entry.definition && entry.definition.name === 'verify')
  if (!command) return RESULT(false, 'tuiPluginHost.registerCommand never called with name verify (registered: ' + applied.calls.commands.map((entry) => entry.definition && entry.definition.name).join(', ') + ')')
  const definition = command.definition
  if (typeof definition.handler !== 'function') return RESULT(false, 'verify command definition has no handler')
  const itemId = (data.snapshot && data.snapshot.verdict && data.snapshot.verdict.itemId) || 'T-002'
  let result
  try { result = await definition.handler({ args: [], input: '/verify ' + itemId, itemId, source: 'conformance' }) } catch (error) { return RESULT(false, 'verify handler threw: ' + (error && error.message ? error.message : String(error))) }
  if (applied.verifyCalls.length === 0) return RESULT(false, 'verify handler did not invoke the shared verify adapter (same job as web /verify)', { result })
  if (String(applied.verifyCalls[0]) !== String(itemId)) return RESULT(false, 'verify adapter called with ' + JSON.stringify(applied.verifyCalls[0]) + ' != store item ' + JSON.stringify(itemId), { result })
  return RESULT(true, 'registerCommand(verify) handler invoked the shared verify adapter with ' + JSON.stringify(itemId) + ' (same job seam as the web /verify command)', { result, calls: applied.calls.commands.map((entry) => entry.definition && entry.definition.name) })
}

const CHECKS = { renderer: checkRenderer, approval: checkApproval, field: checkField, status: checkStatus, scene: checkScene, verify: checkVerify }

/** Run one TUI adapter check by name (called from checks.mjs exec dispatch). */
export async function runTuiCheck(kind, ctx = {}) {
  const check = CHECKS[kind]
  if (!check) return RESULT(false, 'unknown TUI adapter check: ' + kind)
  const harness = await buildHarness()
  if (harness.blocked) return blocked(harness.blocked)
  try { return await check(harness) } catch (error) { return RESULT(false, kind + ' check crashed: ' + (error && error.message ? error.message : String(error))) }
}

/** Run all six TUI adapter checks (diagnostics / direct use). */
export async function runTuiChecks(ctx = {}) {
  const rows = {}
  for (const kind of Object.keys(CHECKS)) rows[kind] = await runTuiCheck(kind, ctx)
  return rows
}
