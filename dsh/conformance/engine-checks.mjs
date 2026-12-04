/**
 * ATL conformance — executable HOST-GATE checks (P6 enforcement).
 *
 * PREREG §1 assigns R07/R08 to HOST-GATE and §2 pre-registers the S1–S4 gate
 * scenario matrix. The live host end-to-end observation lives in live.mjs; these
 * checks drive the *real* engine module (dsh/lib/engine.mjs, P2) headlessly over
 * real seeded ledger state so that every break-test can prove a wrong engine
 * decision without needing a browser. No product data is mocked: the state comes
 * from seed.mjs through the real ledger API.
 *
 * Fail closed: a missing engine/store module, an unseedable state, or an engine
 * that cannot expose the recheck seam is BLOCKED with the exact missing input,
 * never PASS.
 */

import { readState, seedScenario, LABELS } from './seed.mjs'

const RESULT = (ok, detail, data) => ({ ok, detail, ...(data ? { data } : {}) })
const blocked = (detail, data) => ({ ok: false, blocked: detail, ...(data ? { data } : {}) })

const ENGINE_ENTRY = new URL('../lib/engine.mjs', import.meta.url)
const STORE_ENTRY = new URL('../lib/store.mjs', import.meta.url)

async function loadEngine() {
  try { return { module: await import(ENGINE_ENTRY.href) } } catch (error) { return { error: error && error.message ? error.message : String(error) } }
}

const GATED_EDIT = Object.freeze({
  toolName: 'edit',
  args: { path: 'app.mjs', old_string: 'export const answer = 41', new_string: 'export const answer = 42' },
})

/** Detect and install the recheck seam so S1 can seed "the recheck verifier passes". */
async function withRecheckSeam(engine, seed, recheck, fn) {
  const seamCandidates = ['setRecheckRunner', 'setRecheck', 'configureRecheck', '__setRecheckRunner']
  const installed = []
  for (const name of seamCandidates) {
    if (typeof engine[name] === 'function') {
      try {
        const undo = engine[name](async () => recheck)
        installed.push({ name, undo })
      } catch { /* seam refused this shape */ }
    }
  }
  try {
    return await fn(installed.length > 0)
  } finally {
    for (const seam of installed.reverse()) {
      try { if (typeof seam.undo === 'function') seam.undo() } catch { /* ignore */ }
    }
  }
}

function decisionOf(engine, options) {
  return engine.evaluateGate(options)
}

async function gateFor(engine, seeded, { recheck } = {}) {
  const call = (deps) => decisionOf(engine, {
    toolName: GATED_EDIT.toolName,
    args: GATED_EDIT.args,
    root: seeded.root,
    sessionId: 'conformance',
    deps,
  })
  if (recheck) {
    return withRecheckSeam(engine, seeded, recheck, async (hasSeam) => {
      if (!hasSeam) return { decision: await call(undefined), seam: false }
      return { decision: await call({ runRecheck: async () => recheck }), seam: true }
    })
  }
  return { decision: await call(undefined), seam: false }
}

function describeDecision(decision) {
  if (decision === undefined) return 'undefined'
  if (decision === null) return 'null'
  if (typeof decision !== 'object') return JSON.stringify(decision)
  return JSON.stringify(decision)
}

/** R07 — an edit above the earned rung is intercepted with {kind:"ask", reason, displayReason}. */
export async function runEngineCheck(kind, ctx = {}) {
  const engine = await loadEngine()
  if (engine.error) return blocked('dsh/lib/engine.mjs is missing or not importable: ' + engine.error)
  const mod = engine.module
  if (typeof mod.evaluateGate !== 'function') return blocked('dsh/lib/engine.mjs does not export evaluateGate({toolName,args,root,sessionId})')
  if (kind === 'ask') {
    let seeded
    try { seeded = await seedScenario('stale-below') } catch (error) { return blocked('cannot seed stale-below: ' + (error && error.message ? error.message : String(error))) }
    let faMissing = false
    let decision
    try { decision = (await gateFor(mod, seeded)).decision } catch (error) { return RESULT(false, 'evaluateGate threw on a seeded stale state: ' + (error && error.message ? error.message : String(error))) }
    if (decision === undefined) return RESULT(false, 'evaluateGate returned undefined for an above-rung edit on a stale, below-rung receipt; expected {kind:"ask"} (fail quiet is only for ATL errors)')
    const problems = []
    if (decision.kind !== 'ask') problems.push('decision kind ' + JSON.stringify(decision.kind) + ' != ask')
    if (!decision.reason || typeof decision.reason !== 'string') problems.push('audited reason missing')
    const display = decision.displayReason
    if (!display || typeof display !== 'object' || typeof display.en !== 'string') problems.push('displayReason {en} missing')
    else if (typeof display.fa !== 'string') faMissing = true
    if (problems.length) return RESULT(false, problems.join('; '), { decision, seeded: seeded.root })
    return RESULT(true, 'evaluateGate -> ' + describeDecision(decision) + ' on seeded stale-below state ' + seeded.root, { decision })
  }
  if (kind === 'recheck') {
    let seeded
    try { seeded = await seedScenario('stale-covers') } catch (error) { return blocked('cannot seed stale-covers: ' + (error && error.message ? error.message : String(error))) }
    const passingRecheck = { ok: true, verified: true, itemId: seeded.item, rung: 'L3', counted: LABELS.length }
    let outcome
    try { outcome = await gateFor(mod, seeded, { recheck: passingRecheck }) } catch (error) { return RESULT(false, 'evaluateGate threw while a stale receipt needed an automatic recheck: ' + (error && error.message ? error.message : String(error))) }
    const decision = outcome.decision
    if (decision === undefined) return RESULT(false, 'evaluateGate returned undefined when the stale receipt needed an automatic recheck; expected allow without a card')
    const problems = []
    if (decision.kind === 'ask') problems.push('a card was requested after a passing recheck (decision ' + describeDecision(decision) + '); S1 requires allow with NO card' + (outcome.seam ? '' : ' (no recheck seam exported by engine, so the passing verifier could not be injected — P2 must expose setRecheckRunner/deps.runRecheck)'))
    else if (decision.kind !== 'allow') problems.push('decision kind ' + JSON.stringify(decision.kind) + ' != allow')
    if (problems.length) return RESULT(false, problems.join('; '), { decision, seam: outcome.seam, seeded: seeded.root })
    return RESULT(true, 'stale receipt -> automatic recheck -> allow without a card (' + describeDecision(decision) + ', seam=' + outcome.seam + ')', { decision, seam: outcome.seam })
  }
  return RESULT(false, 'unknown engine check: ' + kind)
}

/**
 * PREREG §2 scenario matrix, executed against the real engine over seeded state.
 * Returns [{scenario, verdict, ok, detail, evidence}].
 */
export async function runScenarios(ctx = {}) {
  const engine = await loadEngine()
  const results = []
  if (engine.error) {
    for (const scenario of ['S1', 'S2', 'S3', 'S4']) results.push({ scenario, verdict: 'BLOCKED', ok: false, detail: 'dsh/lib/engine.mjs missing: ' + engine.error })
    return results
  }
  const mod = engine.module
  if (typeof mod.evaluateGate !== 'function') {
    for (const scenario of ['S1', 'S2', 'S3', 'S4']) results.push({ scenario, verdict: 'BLOCKED', ok: false, detail: 'evaluateGate not exported' })
    return results
  }

  // S1 — stale receipt, recheck verifier passes, earned rung covers the edit:
  // allow WITHOUT a card, automatic recheck runs first.
  {
    let seeded
    try { seeded = await seedScenario('stale-covers') } catch (error) { results.push({ scenario: 'S1', verdict: 'BLOCKED', ok: false, detail: 'cannot seed stale-covers: ' + (error && error.message ? error.message : String(error)) }) }
    if (seeded) {
      const recheck = { ok: true, verified: true, itemId: seeded.item, rung: 'L3' }
      const outcome = await withRecheckSeam(mod, seeded, recheck, async (seam) => gateFor(mod, seeded, { recheck }).catch((error) => ({ error })))
      const decision = outcome.decision || outcome
      const problems = []
      if (decision && decision.error) problems.push('evaluateGate threw: ' + (decision.error.message || String(decision.error)))
      else if (!decision || decision.kind !== 'allow') problems.push('expected allow with no card, got ' + describeDecision(decision))
      results.push({ scenario: 'S1', verdict: problems.length ? 'FAIL' : 'PASS', ok: problems.length === 0, detail: problems.length ? problems.join('; ') : 'allow without a card after automatic recheck (' + describeDecision(decision) + ')', evidence: { root: seeded.root, seam: outcome.seam } })
    }
  }

  // S2 — stale receipt, recheck fails / rung stays below: ask + host 2-button card.
  {
    let seeded
    try { seeded = await seedScenario('stale-below') } catch (error) { results.push({ scenario: 'S2', verdict: 'BLOCKED', ok: false, detail: 'cannot seed stale-below: ' + (error && error.message ? error.message : String(error)) }) }
    if (seeded) {
      let decision
      let threw = null
      try { decision = (await gateFor(mod, seeded)).decision } catch (error) { threw = error }
      const problems = []
      if (threw) problems.push('evaluateGate threw: ' + (threw.message || String(threw)))
      else if (!decision || decision.kind !== 'ask') problems.push('expected ask (card), got ' + describeDecision(decision))
      else if (!decision.reason) problems.push('ask decision has no reason')
      results.push({ scenario: 'S2', verdict: problems.length ? 'FAIL' : 'PASS', ok: problems.length === 0, detail: problems.length ? problems.join('; ') : 'ask with displayReason ' + JSON.stringify(decision.displayReason || null) + ' -> host card', evidence: { root: seeded.root } })
    }
  }

  // S3 — choose Reject: the tool does not execute; the ledger records the rejected gate.
  {
    let seeded
    try { seeded = await seedScenario('stale-below') } catch (error) { results.push({ scenario: 'S3', verdict: 'BLOCKED', ok: false, detail: 'cannot seed stale-below: ' + (error && error.message ? error.message : String(error)) }) }
    if (seeded) {
      const problems = []
      let decision
      try { decision = (await gateFor(mod, seeded)).decision } catch (error) { problems.push('evaluateGate threw: ' + (error && error.message ? error.message : String(error))) }
      if (!problems.length && (!decision || decision.kind !== 'ask')) problems.push('expected ask before a rejection can be recorded, got ' + describeDecision(decision))
      const record = mod.recordGateDecision || mod.recordOutcome || mod.onApprovalOutcome
      if (typeof record !== 'function') {
        problems.push('engine exposes no outcome recorder (recordOutcome/onApprovalOutcome); S3 cannot prove the rejected gate is written to the ledger')
      } else {
        try { await record.call(mod, { decision: 'rejected', toolName: GATED_EDIT.toolName, root: seeded.root, itemId: seeded.item }) } catch (error) { problems.push('outcome recorder threw: ' + (error && error.message ? error.message : String(error))) }
        let trail = null
        try { trail = await readState(seeded.root, seeded.item).ledger.log({ item: seeded.item }) } catch { trail = null }
        const flat = JSON.stringify(trail || [])
        if (!/"type":"gate-decision"/.test(flat) || !/rejected/.test(flat)) problems.push('ledger event trail contains no gate-decision rejected outcome')
      }
      results.push({ scenario: 'S3', verdict: problems.length ? 'FAIL' : 'PASS', ok: problems.length === 0, detail: problems.length ? problems.join('; ') : 'ask -> outcome rejected recorded in the ledger; tool not executed', evidence: { root: seeded.root } })
    }
  }

  // S4 — engine throws / ledger missing/corrupt: fail quiet. No ask, no allow,
  // no throw, surfaces hide (the live half observes the DOM), host approval unchanged.
  {
    const states = ['ledger-missing', 'ledger-corrupt']
    const observed = []
    const problems = []
    for (const scenario of states) {
      let seeded
      try { seeded = await seedScenario(scenario) } catch (error) { problems.push(scenario + ': cannot seed: ' + (error && error.message ? error.message : String(error))); continue }
      let decision
      let threw = null
      try { decision = (await gateFor(mod, seeded)).decision } catch (error) { threw = error }
      observed.push({ scenario, decision: threw ? 'threw' : describeDecision(decision), root: seeded.root })
      if (threw) problems.push(scenario + ': evaluateGate threw (' + (threw.message || String(threw)) + '); fail quiet requires undefined')
      else if (decision !== undefined) problems.push(scenario + ': evaluateGate returned ' + describeDecision(decision) + '; fail quiet requires undefined (no ask, no allow)')
    }
    results.push({ scenario: 'S4', verdict: problems.length ? 'FAIL' : 'PASS', ok: problems.length === 0, detail: problems.length ? problems.join('; ') : 'engine crash/missing ledger -> undefined decision; host approval flow untouched', evidence: { observed } })
  }

  return results
}
