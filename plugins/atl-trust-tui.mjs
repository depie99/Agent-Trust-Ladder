// ATL dsh-TUI bundle layer: verdict renderer, footer field, status line, and the /trust and /verify scenes.
/**
 * ATL dsh-TUI surface entry (P4) - the bundle-layer plugin
 * (Agent-Trust-Ladder/dsh-plugin.json, facets.host.entry).
 *
 * It implements requirements R29-R34 against dsh-TUI @
 * 86b83c1dd40a26f4980cebb5f2320b842fca0290:
 *   R29  ctx.tuiRenderers.register('atl/verdict', renderer)   renderers.ts:122
 *   R30  no tuiDialogs / no approval UI at all: the host ApprovalPanel parks
 *        every approval/request (plugin.ts:2918-2926); ATL only supplies the
 *        displayReason text through the host gate (P2).
 *   R31  tuiStatus.setField('atl', 'ATL L2 ◐ 4/5', {slot,tone,maxCells:16}, ctx)
 *   R32  tuiStatus.set('atl', 'atl: L2 · 1 gate · failed 1', ctx)
 *   R33  tuiScenes.register({ id:'atl-trust', title:'Trust', component }) and
 *        tuiScenes.open('atl-trust') only from this plugin's own /trust handler
 *   R34  tuiPluginHost.registerCommand(ctx, { name:'verify', description, handler })
 *
 * The plugin is a Cordis plugin (default/apply export, no hard inject): every
 * service is a soft probe via ctx.get(name, false) so a stale profile degrades
 * to an inert seam instead of a failed boot (plugin-admission doc :54-56, :610).
 *
 * Fail quiet: the store is imported lazily; a missing/throwing store or a
 * malformed/rejected snapshot registers NOTHING and the TUI keeps working.
 * Every surface also re-checks the cached snapshot and renders nothing when it
 * is unhealthy.
 *
 * P2's store.computeSnapshot is ASYNC (dsh/lib/store.mjs:533 Promise<projection>).
 * apply() awaits the first resolved snapshot before registering any surface; an
 * async refresh (2 s default, ctx.effect cleanup) updates the cache; the
 * synchronous renderer/scene readers only read that cache.
 *
 * The pure logic lives in ../dsh/tui/{render,status,scene}.mjs; this file is
 * wiring plus the one React component, and it never imports React - the host
 * injects its own React into TuiSceneProps (scenes.ts:32-41).
 */
import { makeRenderer, RENDERER_TYPE } from '../dsh/tui/render.mjs'
import { FIELD_KEY, fieldModel, STATUS_KEY, statusModel } from '../dsh/tui/status.mjs'
import { SCENE_ID, SCENE_TITLE, sceneLines, shouldClose } from '../dsh/tui/scene.mjs'

export const name = 'atl-trust-tui'

const STORE_ENTRY = new URL('../dsh/lib/store.mjs', import.meta.url).href
const ENGINE_ENTRY = new URL('../dsh/lib/engine.mjs', import.meta.url).href

export const defaultLoadStore = () => import(STORE_ENTRY)
export const defaultLoadEngine = () => import(ENGINE_ENTRY)

function messageOf(error) {
  return error && typeof error.message === 'string' ? error.message : String(error)
}

function scalar(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function probe(ctx, service) {
  try {
    return ctx && typeof ctx.get === 'function' ? ctx.get(service, false) : undefined
  } catch {
    return undefined
  }
}

function rootOf(options) {
  if (typeof options.root === 'function') {
    try { return options.root() } catch { return process.cwd() }
  }
  if (options.root === undefined || options.root === null) return process.env.ATL_TUI_ROOT || process.cwd()
  return options.root
}

function isPromiseLike(value) {
  return Boolean(value && typeof value.then === 'function')
}

/**
 * Async snapshot cache for the P2 store.
 *
 * store.computeSnapshot(options) returns a Promise<projection> (handoff-P2,
 * "What P4 (TUI) must wire"). We await it once here and keep the resolved
 * projection cached so the synchronous dsh-TUI surfaces (renderer / scene /
 * status line / footer field) never see a Promise:
 * - read() is null before the first refresh and after a failed refresh, so the
 *   surfaces render nothing / publish nothing (fail quiet);
 * - refresh() is single-flight (concurrent callers share one read) and always
 *   resolves to the cached projection or null - it never rejects;
 * - dispose() stops future cache writes when the activation unloads.
 * Sync stores (unit-test doubles) are supported because the result is awaited
 * either way.
 */
export function createSnapshotCache(store, options) {
  const settings = options || {}
  let cache = null
  let refreshing = null
  let disposed = false

  async function refresh() {
    if (disposed || !store || typeof store.computeSnapshot !== 'function') return null
    if (refreshing) return refreshing
    refreshing = (async () => {
      try {
        const request = {
          root: rootOf(settings),
          sessionId: settings.sessionId === undefined ? (process.env.ATL_TUI_SESSION || null) : settings.sessionId,
          now: Date.now(),
        }
        if (settings.config !== undefined) request.config = settings.config
        const value = store.computeSnapshot(request)
        const snapshot = isPromiseLike(value) ? await value : value
        if (disposed) return cache
        cache = snapshot && typeof snapshot === 'object' ? snapshot : null
        return cache
      } catch (error) {
        if (!disposed) cache = null
        return null
      } finally {
        refreshing = null
      }
    })()
    return refreshing
  }

  return {
    read() { return cache },
    refresh,
    clear() { cache = null },
    dispose() {
      disposed = true
      cache = null
      refreshing = null
    },
  }
}

/**
 * P2 wiring point. The verify adapter starts the SAME job the web /verify
 * command starts: engine.startRecheck(itemId, {root, sessionId, ctx}) first
 * (handoff-P2 "What P4 (TUI) must wire"), then engine.runRecheck, then any
 * store recheck action, then this clearly-named refusal. createTuiPlugin(
 * { verify }) or the exported verifyAdapter let P2 inject the real
 * implementation without touching this file's control flow.
 */
export const verifyAdapter = Object.freeze({
  name: 'atl-tui-verify-adapter',
  async run() {
    throw new Error('ATL TUI verify adapter is not wired yet: P2 must export startRecheck(itemId, {root, sessionId, ctx}) or runRecheck from dsh/lib/engine.mjs and bind it here.')
  },
})

export function createDefaultVerify(deps) {
  const loadEngine = deps.loadEngine || defaultLoadEngine
  const store = deps.store
  const verifyOptions = {
    root: deps.root,
    sessionId: deps.sessionId === undefined ? null : deps.sessionId,
    ctx: deps.ctx,
  }
  let enginePromise
  return {
    name: 'atl-tui-verify-adapter',
    async run(itemId) {
      if (enginePromise === undefined) {
        enginePromise = Promise.resolve()
          .then(() => loadEngine())
          .catch(() => null)
      }
      const engine = await enginePromise
      if (engine && typeof engine.startRecheck === 'function') return engine.startRecheck(itemId, verifyOptions)
      if (engine && typeof engine.runRecheck === 'function') return engine.runRecheck(itemId, verifyOptions)
      const candidates = [
        store && store.startRecheck,
        store && store.runRecheck,
        store && store.recheck,
        store && store.recheckItem,
        store && store.actions && store.actions.recheck,
      ]
      for (const candidate of candidates) {
        if (typeof candidate === 'function') return candidate.call(store, itemId)
      }
      return verifyAdapter.run(itemId)
    },
  }
}

/**
 * The /trust scene component. It receives the host React and ui kit through
 * TuiSceneProps and calls the host's close() on Esc/q - the pin's own pattern
 * (plugin-admission-and-development.md:895-905; close() is documented at
 * scenes.ts:39-40).
 */
export function createTrustScene(readSnapshot) {
  return function AtlTrustScene(props) {
    const host = props || {}
    const React = host.React
    const ui = host.ui
    const close = host.close
    if (ui && typeof ui.useInput === 'function') {
      ui.useInput((input, key) => {
        if (shouldClose(input, key) && typeof close === 'function') close()
      })
    }
    let snapshot = null
    try { snapshot = readSnapshot() } catch { snapshot = null }
    let lines
    try { lines = sceneLines(snapshot) } catch { lines = ['ATL trust ladder', '  unavailable'] }
    if (!React || typeof React.createElement !== 'function') return null
    if (!ui || typeof ui.Box !== 'function' || typeof ui.Text !== 'function') return null
    return React.createElement(
      ui.Box,
      { flexDirection: 'column', width: '100%', paddingX: 1 },
      lines.map((line, index) => React.createElement(ui.Text, { key: 'atl-line-' + index }, line)),
    )
  }
}

function makePublisher(ctx, status) {
  let fieldDisposer
  let statusDisposer
  const publish = (snapshot) => {
    if (!status || !snapshot || snapshot.healthy === false) return
    let field
    try { field = fieldModel(snapshot) } catch { field = undefined }
    if (field && typeof status.setField === 'function') {
      try {
        const next = status.setField(field.key, field.text, { slot: field.slot, tone: field.tone, maxCells: field.maxCells }, ctx)
        if (typeof next === 'function') fieldDisposer = next
      } catch {}
    }
    let line
    try { line = statusModel(snapshot) } catch { line = undefined }
    if (line && typeof status.set === 'function') {
      try {
        const next = status.set(line.key, line.text, ctx)
        if (typeof next === 'function') statusDisposer = next
      } catch {}
    }
  }
  publish.dispose = () => {
    try { if (typeof fieldDisposer === 'function') fieldDisposer() } catch {}
    try { if (typeof statusDisposer === 'function') statusDisposer() } catch {}
  }
  return publish
}

/**
 * Build the plugin with injectable dependencies (tests use fake loaders and a
 * fake verify adapter; production uses the defaults).
 */
export function createTuiPlugin(options) {
  const settings = options || {}
  const loadStore = settings.loadStore || defaultLoadStore
  const report = []
  const note = (surface, error) => {
    report.push(surface + ':error:' + messageOf(error))
  }

  function apply(ctx) {
    const disposers = []
    let publish = null
    let timer = null
    let snapshots = null
    let store = null
    const cleanup = () => {
      if (timer !== null) {
        try { clearInterval(timer) } catch {}
        timer = null
      }
      if (snapshots) snapshots.dispose()
      if (publish) publish.dispose()
      while (disposers.length > 0) {
        const dispose = disposers.pop()
        try { dispose() } catch {}
      }
    }
    // Admission guidance: apply must not await. Load the store lazily and let the
    // first refresh happen after registration; a missing/throwing store only
    // leaves the cache null, so every surface renders nothing (fail quiet).
    const storeReady = Promise.resolve()
      .then(function () { return loadStore() })
      .then(function (loaded) { store = loaded; return loaded })
      .catch(function (error) { note('store', error); return null })
    const storeFacade = {
      computeSnapshot: function (request) {
        return storeReady.then(function (loaded) {
          if (!loaded || typeof loaded.computeSnapshot !== 'function') throw new Error('store-shape')
          return loaded.computeSnapshot(request)
        })
      },
    }
    snapshots = createSnapshotCache(storeFacade, settings)
    const readSnapshot = () => snapshots.read()
    try {
      if (ctx && typeof ctx.effect === 'function') ctx.effect(() => cleanup)
    } catch (error) {
      note('effect', error)
    }

    const surfaces = []
    const rendererService = probe(ctx, 'tuiRenderers')
    const statusService = probe(ctx, 'tuiStatus')
    const sceneService = probe(ctx, 'tuiScenes')
    const hostService = probe(ctx, 'tuiPluginHost')

    if (statusService) {
      publish = makePublisher(ctx, statusService)
      if (typeof statusService.setField === 'function') surfaces.push('field:' + FIELD_KEY)
      if (typeof statusService.set === 'function') surfaces.push('status:' + STATUS_KEY)
    }

    if (rendererService && typeof rendererService.register === 'function') {
      try {
        const render = makeRenderer(() => {
          const snapshot = readSnapshot()
          if (publish) publish(snapshot)
          return snapshot
        })
        const dispose = rendererService.register(RENDERER_TYPE, render, ctx)
        if (typeof dispose === 'function') disposers.push(dispose)
        surfaces.push('renderer:' + RENDERER_TYPE)
      } catch (error) {
        note('renderer', error)
      }
    }

    if (sceneService && typeof sceneService.register === 'function') {
      try {
        const component = createTrustScene(readSnapshot)
        const dispose = sceneService.register({ id: SCENE_ID, title: SCENE_TITLE, component }, ctx)
        if (typeof dispose === 'function') disposers.push(dispose)
        surfaces.push('scene:' + SCENE_ID)
      } catch (error) {
        note('scene', error)
      }
    }

    let verifyInstance = null
    const verify = settings.verify || {
      name: 'atl-tui-verify-adapter',
      async run(itemId, extra) {
        await storeReady
        if (!verifyInstance) {
          verifyInstance = createDefaultVerify({
            store,
            loadEngine: settings.loadEngine || defaultLoadEngine,
            root: rootOf(settings),
            sessionId: settings.sessionId === undefined ? (process.env.ATL_TUI_SESSION || null) : settings.sessionId,
            ctx,
          })
        }
        return verifyInstance.run(itemId, extra)
      },
    }

    const trustHandler = async () => {
      try {
        await snapshots.refresh()
        if (publish) { try { publish(readSnapshot()) } catch {} }
        if (!sceneService || typeof sceneService.open !== 'function') {
          return { kind: 'error', text: 'ATL trust scene is not available in this TUI' }
        }
        const opened = sceneService.open(SCENE_ID)
        if (!opened) return { kind: 'error', text: 'ATL trust scene is not registered' }
        return { kind: 'success' }
      } catch (error) {
        return { kind: 'error', text: 'ATL trust scene failed to open: ' + messageOf(error) }
      }
    }

    const verifyHandler = async () => {
      const snapshot = readSnapshot()
      if (snapshot && snapshot.healthy === false) {
        return { kind: 'error', text: 'ATL trust evidence is unavailable for this session' }
      }
      const itemId = scalar(snapshot && snapshot.verdict && snapshot.verdict.itemId)
        || scalar(snapshot && snapshot.recheck && snapshot.recheck.itemId)
        || settings.defaultItemId
        || 'T-002'
      let outcome
      try {
        // The adapter starts the same job as the web /verify (P2:
        // engine.startRecheck(itemId, {root, sessionId, ctx})); await it.
        outcome = await verify.run(itemId, { ctx, snapshot })
      } catch (error) {
        return { kind: 'error', text: 'ATL verify failed: ' + messageOf(error) }
      }
      // Reflect the ledger state the job just wrote through the async cache.
      await snapshots.refresh()
      if (publish) {
        try { publish(readSnapshot()) } catch {}
      }
      const text = outcome && typeof outcome.text === 'string' && outcome.text !== ''
        ? outcome.text
        : 'ATL verify ' + itemId + ' started'
      return { kind: 'success', text }
    }

    if (hostService && typeof hostService.registerCommand === 'function') {
      const definitions = [
        { name: 'trust', description: 'Open the ATL trust ladder scene', handler: trustHandler },
        { name: 'verify', description: 'Run the ATL evidence recheck job', handler: verifyHandler },
      ]
      for (const definition of definitions) {
        try {
          const dispose = hostService.registerCommand(ctx, definition)
          if (typeof dispose === 'function') disposers.push(dispose)
          surfaces.push('command:' + definition.name)
        } catch (error) {
          note('command:' + definition.name, error)
        }
      }
    }

    // First refresh after registration; it feeds the status field/renderer cache.
    snapshots.refresh().then(function (snapshot) {
      if (snapshot && publish) { try { publish(snapshot) } catch {} }
    }).catch(function () {})

    // Async refresh keeps the cache (and therefore every sync surface) current.
    // 2 s is the integration default; intervalMs: 0 disables the timer.
    const intervalMs = settings.intervalMs === undefined
      ? 2000
      : (Number.isFinite(settings.intervalMs) ? settings.intervalMs : 0)
    if (intervalMs > 0) {
      try {
        timer = setInterval(() => {
          snapshots.refresh().then(() => {
            try { if (publish) publish(readSnapshot()) } catch {}
          }).catch(() => {})
        }, intervalMs)
        if (timer && typeof timer.unref === 'function') timer.unref()
      } catch (error) {
        note('interval', error)
      }
    }

    return {
      registered: true,
      surfaces,
      report: report.slice(),
      healthy: readSnapshot() ? readSnapshot().healthy !== false : undefined,
      ready: storeReady.then(() => snapshots.refresh()),
      refresh: () => snapshots.refresh(),
      read: readSnapshot,
    }
  }

  return { name, apply }
}

/** Cordis entry: a profile row may pass { root, sessionId, intervalMs } as config. */
export const apply = (ctx, config) => createTuiPlugin(config || {}).apply(ctx)

const plugin = { name, apply }
export default plugin
