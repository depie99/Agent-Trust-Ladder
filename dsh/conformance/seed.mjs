/**
 * ATL conformance — real-state seeding (P6 enforcement).
 *
 * Every state the conformance run renders is produced through the real product
 * APIs: the P1 ledger (dsh/lib/ledger.mjs) for ledger bytes, and the P2 engine
 * (dsh/lib/engine.mjs) for gate/recheck events. The conformance harness never
 * fabricates a rendered state: it creates a scratch git workspace, writes
 * .trust/ through openLedger()/setRung()/recordEvidence(), and asks the real
 * engine to append gate and recheck events where a scenario needs them.
 *
 * Contract facts consumed here:
 *  - PREREG amendment 3: the five evidence questions are
 *    what-changed, why, what-could-break, downstream-impact, objective-achieved
 *    (labels: What changed?, Why?, What could break?, Downstream impact?,
 *    Objective achieved?). boundary-contracts is NOT in the verdict card.
 *  - PREREG §2 scenarios S1–S4.
 *  - PREREG §4.3: seed through the real ledger/engine API in a scratch
 *    workspace; no mock product data.
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { EVIDENCE_QUESTIONS, ledgerPaths, openLedger } from '../lib/ledger.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '..', '..')
const WORKSPACE_ROOT = path.resolve(REPO_ROOT, '..')
const SCRATCH_BASE = path.join(WORKSPACE_ROOT, '.local', 'scratch', 'conformance')

const ENGINE_ENTRY = new URL('../lib/engine.mjs', import.meta.url)

/** PREREG amendment 3 — exact ids, in card order. */
export const LABELS = Object.freeze([
  'what-changed',
  'why',
  'what-could-break',
  'downstream-impact',
  'objective-achieved',
])

/** PREREG amendment 3 — exact visible labels, in card order. */
export const LABEL_TEXT = Object.freeze({
  'what-changed': 'What changed?',
  why: 'Why?',
  'what-could-break': 'What could break?',
  'downstream-impact': 'Downstream impact?',
  'objective-achieved': 'Objective achieved?',
})

export const DEFAULT_ITEM = 'T-002'
export const DEFAULT_RUNG = 'L2'
export const DEFAULT_CAP = 'L4'

/** Assert the installed ledger agrees with amendment 3 (executable check, not a note). */
export function labelContract(ledgerQuestions = EVIDENCE_QUESTIONS) {
  const actual = Array.isArray(ledgerQuestions) ? [...ledgerQuestions] : []
  const ok = actual.length === LABELS.length && LABELS.every((label, index) => actual[index] === label)
  return {
    ok,
    expected: [...LABELS],
    actual,
    labels: { ...LABEL_TEXT },
    detail: ok
      ? 'ledger EVIDENCE_QUESTIONS equals the amended five-row contract in order'
      : 'ledger EVIDENCE_QUESTIONS diverges from PREREG amendment 3: ' + JSON.stringify(actual),
  }
}

function git(root, args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' },
  })
}

/** Create a real git workspace (ledger.treeHash() needs a repo). */
export function initRepo(root, { title = 'ATL conformance fixture' } = {}) {
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'README.md'), '# ' + title + '\n\nScratch workspace seeded through the real ATL ledger API.\n')
  fs.writeFileSync(path.join(root, 'app.mjs'), 'export const answer = 41\n')
  // Evidence artifacts are inputs to the ledger, not product source: keep them
  // out of treeHash() so a fresh answer set stays fresh.
  fs.writeFileSync(path.join(root, '.gitignore'), 'artifacts/\n')
  git(root, ['init', '-q', '-b', 'main'])
  git(root, ['config', 'user.email', 'conformance@atl.invalid'])
  git(root, ['config', 'user.name', 'ATL conformance'])
  git(root, ['add', '-A'])
  git(root, ['commit', '-q', '-m', 'chore: scratch baseline'])
  return root
}

let scratchSeq = 0

/** Fresh scratch workspace under the session workspace (.local/scratch/conformance). */
export function scratchWorkspace(prefix = 'state') {
  fs.mkdirSync(SCRATCH_BASE, { recursive: true })
  scratchSeq += 1
  const dir = fs.mkdtempSync(path.join(SCRATCH_BASE, prefix + '-' + scratchSeq + '-'))
  return initRepo(dir)
}

/** Record an answer set through the real ledger API. */
export async function recordAnswers(ledger, item, { answers = null, treeHash } = {}) {
  const selected = answers || LABELS
  for (const question of selected) {
    const artifact = path.join(ledger.root, 'artifacts', item + '-' + question + '.md')
    fs.mkdirSync(path.dirname(artifact), { recursive: true })
    fs.writeFileSync(artifact, '# ' + (LABEL_TEXT[question] || question) + '\n\nseeded via ledger.recordEvidence\n')
    await ledger.recordEvidence({
      item,
      question,
      answer: 'seeded answer for ' + question + ' in the ATL conformance scratch workspace',
      artifact,
      treeHash: treeHash === undefined ? ledger.treeHash() : treeHash,
    })
  }
  return selected.map((question) => ({ question, label: LABEL_TEXT[question] || question }))
}

function safe(fn) {
  try { return fn() } catch (error) { return { error: error && error.message ? error.message : String(error) } }
}

async function loadEngine() {
  try { return await import(ENGINE_ENTRY.href) } catch { return null }
}

const GATED_EDIT_ARGS = Object.freeze({ path: 'app.mjs', old_string: 'export const answer = 41', new_string: 'export const answer = 42' })

/** Make the real engine record a pending gate (+ optional failed recheck) on the seeded state. */
async function engineGateState(root, item, { failRecheck = false } = {}) {
  const engine = await loadEngine()
  if (!engine || typeof engine.evaluateGate !== 'function') {
    return { ok: false, reason: 'dsh/lib/engine.mjs is missing or has no evaluateGate; cannot seed a gate through the real engine API' }
  }
  if (failRecheck && typeof engine.startRecheck === 'function') {
    try {
      const started = engine.startRecheck(item, {
        root,
        verify: async () => ({ ok: false, detail: 'conformance verifier did not pass' }),
      })
      if (started && started.done && typeof started.done.then === 'function') await started.done
    } catch { /* the gate call below still records the pending gate */ }
  }
  try {
    const decision = await engine.evaluateGate({
      toolName: 'edit',
      args: GATED_EDIT_ARGS,
      root,
      sessionId: null,
      deps: { runRecheck: async () => ({ ok: false, detail: 'conformance recheck failed (seeded S2/S3 state)' }) },
    })
    return { ok: true, decision }
  } catch (error) {
    return { ok: false, reason: 'engine.evaluateGate threw while seeding a gate: ' + (error && error.message ? error.message : String(error)) }
  }
}

/**
 * Scenario definitions (all ledger state is written through the real APIs):
 *  fresh-4of5      rung L2, 4/5 answered, fresh            (verdict card 4 of 5)
 *  fresh-5of5      rung L3, 5/5 answered, fresh
 *  stale-below     rung L2, 5/5 answered, tree changed     (S2/S3: ask)
 *  stale-covers    rung L3/cap L4, 5/5 answered, tree changed (S1: recheck seam)
 *  status-stale    one question recorded against a stale tree hash + a real pending gate => "1 gate · stale 1"
 *  status-failed   a real failed recheck event + a real pending gate            => "1 gate · failed 1"
 *  ledger-missing  real repo, no .trust bytes                (S4)
 *  ledger-corrupt  seeded then state.json corrupted          (S4)
 */
export const SCENARIOS = Object.freeze({
  'fresh-4of5': { rung: 'L2', cap: 'L4', answered: LABELS.slice(0, 4), stale: false, gateEdit: 'L3' },
  'fresh-5of5': { rung: 'L3', cap: 'L4', answered: LABELS.slice(0, 5), stale: false, gateEdit: 'L3' },
  'stale-below': { rung: 'L2', cap: 'L2', answered: LABELS.slice(0, 5), stale: true, gateEdit: 'L3' },
  'stale-covers': { rung: 'L3', cap: 'L4', answered: LABELS.slice(0, 5), stale: true, gateEdit: 'L3' },
  'status-stale': { rung: 'L2', cap: 'L4', answered: LABELS.slice(0, 5), partialStale: true, gate: 'stale' },
  'status-failed': { rung: 'L2', cap: 'L4', answered: LABELS.slice(0, 5), gate: 'failed' },
  'ledger-missing': { rung: null, cap: null, answered: [], stale: false, gateEdit: 'L3' },
  'ledger-corrupt': { rung: 'L2', cap: 'L4', answered: LABELS.slice(0, 5), stale: true, gateEdit: 'L3', corrupt: true },
})

/** Seed one scenario through the real ledger/engine APIs. */
export async function seedScenario(scenario, options = {}) {
  const spec = SCENARIOS[scenario]
  if (!spec) throw new Error('unknown conformance scenario: ' + scenario + ' (known: ' + Object.keys(SCENARIOS).join(', ') + ')')
  const root = options.root || scratchWorkspace(scenario)
  const item = options.item || DEFAULT_ITEM
  const result = { scenario, root, item, expect: { ...spec }, labels: [...LABELS], labelText: { ...LABEL_TEXT }, created: [] }
  if (scenario === 'ledger-missing') return result

  const ledger = openLedger({ root, mode: 'local' })
  const rung = options.rung || spec.rung
  await ledger.setRung({ item, rung, cap: options.cap || spec.cap, by: 'conformance-seed', title: 'Conformance item ' + item })
  result.created.push('setRung:' + item + ':' + rung)
  const baselineHash = ledger.treeHash()
  result.baselineTreeHash = baselineHash

  if (spec.partialStale) {
    // Exactly one stale question: a real record whose tree hash differs from
    // the current tree, written through recordEvidence.
    const staleQuestion = LABELS[0]
    await recordAnswers(ledger, item, { answers: [staleQuestion], treeHash: 'stale-tree-before-change' })
    await recordAnswers(ledger, item, { answers: LABELS.slice(1) })
    result.created.push('recordEvidence:1 stale + 4 fresh')
    const gate = await engineGateState(root, item, {})
    result.created.push('engine.evaluateGate:' + (gate.ok ? 'gate recorded' : gate.reason))
  } else {
    await recordAnswers(ledger, item, { answers: spec.answered.length ? spec.answered : LABELS, treeHash: baselineHash })
    result.created.push('recordEvidence:' + (spec.answered.length || LABELS.length))
    if (spec.stale) {
      // A real tree change after evidence: staleness must come from ledger.treeHash().
      fs.appendFileSync(path.join(root, 'app.mjs'), '// stale-after-evidence ' + Date.now() + '\n')
      result.created.push('tree-change:stale')
      result.treeChanged = ledger.treeHash() !== baselineHash
    }
    if (spec.gate) {
      const gate = await engineGateState(root, item, { failRecheck: spec.gate === 'failed' })
      result.created.push('engine gate state:' + (gate.ok ? 'recorded' : gate.reason))
    }
  }

  if (spec.corrupt) {
    // Deliberate fixture corruption: proves the S4 fail-quiet crash path.
    fs.writeFileSync(ledgerPaths(root).state, '{ this is not json')
    result.created.push('corrupt-state.json')
  }
  result.ledger = ledger
  result.verify = safe(() => ledger.verify(item))
  result.evidence = safe(() => ledger.evidence(item)) || []
  result.missing = safe(() => ledger.missingQuestions(item))
  result.receipt = safe(() => ledger.receiptMarkdown(item))
  result.treeHash = safe(() => ledger.treeHash())
  return result
}

/** Read the seeded ledger back through the public reader (checks call this). */
export function readState(root, item = DEFAULT_ITEM) {
  const ledger = openLedger({ root, mode: 'local' })
  const read = safe(() => ledger.read())
  return {
    ledger,
    read,
    evidence: safe(() => ledger.evidence(item)),
    missing: safe(() => ledger.missingQuestions(item)),
    verify: safe(() => ledger.verify(item)),
    rung: read && read.state && read.state.items ? read.state.items[item] || null : null,
  }
}

/** Produce the descriptor the conformance runner records for a scenario row. */
export function scenarioEvidence(result) {
  return {
    scenario: result.scenario,
    root: result.root,
    item: result.item,
    created: result.created,
    expect: result.expect,
    treeChanged: result.treeChanged === true,
    verify: result.verify,
    missing: result.missing,
  }
}
