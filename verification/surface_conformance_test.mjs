#!/usr/bin/env node
/**
 * ATL surface conformance — break-test matrix (PREREG §5, P6 enforcement).
 *
 * "The test copies the plugin into a temp tree, applies one mutation at a time,
 * runs the conformance check subset, and REQUIRES a failure naming the expected
 * row; the unmutated copy must pass the same subset."
 *
 * Implementation: each case gets its own temp copy of the product surfaces
 * (dsh/, plugins/atl-trust-*.mjs, scripts/surface-conformance.mjs). The
 * conformance modules are imported from that copy, so a mutation of a product
 * module is a real mutation of the code under test (no monkey-patching of the
 * harness, no mock data). The fast --row subset is used: runStatic(row) for
 * source-level rows and runScenarios() for the engine rows S1/S4.
 *
 * Exit 0 only when every mutation FAILS the expected row/scenario AND the
 * unmutated copy PASSES the same subset.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(HERE, '..')
const WORKSPACE = path.resolve(REPO, '..')

const COPY_DIRS = ['dsh', 'scripts']
const COPY_FILES = ['package.json']

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true })
  for (const dir of COPY_DIRS) {
    const source = path.join(from, dir)
    if (!fs.existsSync(source)) continue
    fs.cpSync(source, path.join(to, dir), {
      recursive: true,
      filter: (src) => !src.split(path.sep).includes('node_modules') && !src.endsWith('.log'),
    })
  }
  for (const file of COPY_FILES) {
    const source = path.join(from, file)
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(to, file))
  }
  fs.mkdirSync(path.join(to, 'plugins'), { recursive: true })
  for (const entry of fs.readdirSync(path.join(from, 'plugins'))) {
    if (!/^atl-trust-.*\.mjs$/.test(entry)) continue
    fs.copyFileSync(path.join(from, 'plugins', entry), path.join(to, 'plugins', entry))
  }
  // dsh-plugin.json + config are read by some checks; copy when present.
  for (const extra of ['dsh-plugin.json', 'config']) {
    const source = path.join(from, extra)
    if (fs.existsSync(source)) fs.cpSync(source, path.join(to, extra), { recursive: true })
  }
  return to
}

function freshFixture(tag) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'atl-conf-' + tag + '-'))
  return copyTree(REPO, path.join(base, 'repo'))
}

async function importConformance(fixture) {
  const checks = await import(pathToFileURL(path.join(fixture, 'dsh', 'conformance', 'checks.mjs')).href + '?v=' + Date.now() + Math.random())
  const engine = await import(pathToFileURL(path.join(fixture, 'dsh', 'conformance', 'engine-checks.mjs')).href + '?v=' + Date.now() + Math.random())
  return { checks, engine }
}

async function runSubset(fixture, rows) {
  const { checks, engine } = await importConformance(fixture)
  const results = new Map()
  for (const row of rows) results.set(row, await checks.runStatic(row, { fixtureRoot: fixture }))
  let scenarios = null
  if (rows.some((row) => row.startsWith('SCENARIO '))) {
    scenarios = await engine.runScenarios({})
  }
  return { results, scenarios, checks }
}

function rowOk(result) {
  return result && (result.verdict === 'PASS' || result.verdict === 'ABSENT-OK')
}

function read(fixture, relative) { return fs.readFileSync(path.join(fixture, relative), 'utf8') }
function write(fixture, relative, text) { fs.writeFileSync(path.join(fixture, relative), text) }

/* --------------------------------------------------------------- mutations */
/* Each case: apply(fixture) mutates ONE thing; expect = rows/scenarios that
 * must FAIL; baseline = rows/scenarios the unmutated copy must PASS. */

const CASES = [
  {
    id: 'B1',
    title: 'Register the verdict line on conversation.chat.node instead of conversation.chat.turnTail',
    expect: ['R01'],
    apply(fixture) {
      const file = 'plugins/atl-trust-client.mjs'
      const text = read(fixture, file)
      if (!text.includes('conversation.chat.turnTail')) throw new Error('mutation target string conversation.chat.turnTail not found in ' + file)
      write(fixture, file, text.replaceAll('conversation.chat.turnTail', 'conversation.chat.node'))
    },
  },
  {
    id: 'B2',
    title: 'Hard-code an ATL accent colour literal instead of var(--dsw-alias-state-done-primary)',
    expect: ['R36'],
    apply(fixture) {
      const file = 'dsh/web/styles.mjs'
      const text = read(fixture, file)
      write(fixture, file, text + '\n/* mutant */ .atl-mutant-accent { color: #a78bfa; }\n')
    },
  },
  {
    id: 'B3',
    title: 'Add an ATL permission-picker entry (preset option)',
    expect: ['R04', 'R05'],
    apply(fixture) {
      const file = 'plugins/atl-trust-client.mjs'
      const text = read(fixture, file)
      write(fixture, file, text + '\n/* mutant */ export const atlPreset = () => { ctx.slots.register("conversation.input.permission", {}); presetOptions.push({ id: "atl" }) }\n')
    },
  },
  {
    id: 'B4',
    title: 'Add the typed-alternative field / Recheck-first option',
    expect: ['R13', 'R14'],
    apply(fixture) {
      const file = 'plugins/atl-trust-client.mjs'
      const text = read(fixture, file)
      write(fixture, file, text + '\n/* mutant */ const altin = { label: "Recheck first", field: "#altin", typedAlternative: true }\n')
    },
  },
  {
    id: 'B5',
    title: 'Show the approval card after a passing recheck (engine asks when rung earned)',
    expect: ['SCENARIO S1'],
    apply(fixture) {
      const file = 'dsh/lib/engine.mjs'
      const text = read(fixture, file)
      if (!text.includes('return { kind: "allow" };')) throw new Error('mutation target return { kind: "allow" } not found in ' + file)
      write(fixture, file, text.replace('return { kind: "allow" };', 'return { kind: "ask", reason: "mutant asks after passing recheck", displayReason: { en: "mutant" } };'))
    },
  },
  {
    id: 'B6',
    title: 'Make a ledger crash block approval (engine returns ask on the error path)',
    expect: ['SCENARIO S4'],
    apply(fixture) {
      const file = 'dsh/lib/engine.mjs'
      const text = read(fixture, file)
      const marker = 'if (read.corrupt) return undefined;'
      if (!text.includes(marker)) throw new Error('mutation target corrupt-ledger fail-quiet return not found in ' + file)
      write(fixture, file, text.replace(marker, 'if (read.corrupt) return { kind: "ask", reason: "mutant blocks on corrupt ledger" };'))
    },
  },
  {
    id: 'B7',
    title: 'Render a TUI verdict block over 100 lines',
    expect: ['R29'],
    apply(fixture) {
      const file = 'dsh/tui/render.mjs'
      const text = read(fixture, file)
      const marker = '  return {\n    title: clampCells(title, MAX_TITLE_CELLS),'
      if (!text.includes(marker)) throw new Error('mutation target renderVerdict return not found in ' + file)
      write(fixture, file, text.replace(marker, '  for (let i = 0; i < 120; i += 1) lines.push("mutant line " + i);\n  return {\n    title: clampCells(title, MAX_TITLE_CELLS),'))
    },
  },
  {
    id: 'B8',
    title: 'Add a third approval row / ATL-owned dialog to the TUI surface',
    expect: ['R30'],
    apply(fixture) {
      const file = 'plugins/atl-trust-tui.mjs'
      const text = read(fixture, file)
      write(fixture, file, text + '\n/* mutant */ export const mutantApproval = () => ({ registerApproval() { return true }, rows: ["allow once", "reject", "recheck first"] })\n')
    },
  },
  {
    id: 'B9',
    title: 'Ship a sixth evidence row / boundary-contracts in the amended five-question contract',
    // R01's "labels" exec still owns the five-question contract.
    expect: ['R01'],
    apply(fixture) {
      const file = 'dsh/lib/ledger.mjs'
      const text = read(fixture, file)
      if (!text.includes('downstream-impact')) throw new Error('mutation target downstream-impact not found in ledger EVIDENCE_QUESTIONS')
      write(fixture, file, text.replace('downstream-impact', 'boundary-contracts'))
    },
  },
  {
    id: 'B11',
    title: 'Mount an ATL node directly on document.body (outside every cited slot root)',
    expect: ['R37'],
    apply(fixture) {
      const file = 'plugins/atl-trust-client.mjs'
      const text = read(fixture, file)
      // An ATL-marked node appended to the document body: outside every cited
      // host slot root. Static R37 must reject the outside-slot mount; the live
      // R37 check rejects the same escape from the host slot-root ancestor walk.
      write(fixture, file, text + '\n/* mutant */ export function mutantEscape() { const escape = document.createElement("div"); escape.setAttribute("data-atl", "escape"); document.body.appendChild(escape); return escape }\n')
    },
  },
  {
    id: 'B10',
    title: 'Use the pre-amendment allow-once outcome spelling (PREREG amendment 1 defect)',
    expect: ['R12'],
    apply(fixture) {
      const file = 'plugins/atl-trust-host.mjs'
      if (!fs.existsSync(path.join(fixture, file))) throw new Error('mutation target ' + file + ' missing')
      const text = read(fixture, file)
      write(fixture, file, text + '\n/* mutant */ export const mutantOutcome = "allow-once"\n')
    },
  },
]

async function main() {
  const only = process.argv.includes('--case') ? process.argv[process.argv.indexOf('--case') + 1] : null
  const cases = only ? CASES.filter((testCase) => testCase.id === only) : CASES
  if (only && cases.length === 0) { console.error('unknown --case ' + only); return 1 }
  const results = []
  let failures = 0
  const fixtures = []
  try {
    for (const testCase of cases) {
      const baselineFixture = freshFixture('baseline-' + testCase.id)
      fixtures.push(baselineFixture)
      const baseline = await runSubset(baselineFixture, testCase.expect)
      const baselineProblems = []
      for (const row of testCase.expect) {
        if (row.startsWith('SCENARIO ')) {
          const scenario = baseline.scenarios && baseline.scenarios.find((entry) => entry.scenario === row.split(' ')[1])
          if (!scenario || scenario.verdict !== 'PASS') baselineProblems.push(row + ' baseline ' + (scenario ? scenario.verdict : 'missing'))
        } else if (!rowOk(baseline.results.get(row))) {
          const result = baseline.results.get(row)
          baselineProblems.push(row + ' baseline ' + (result ? result.verdict + ': ' + result.detail : 'missing'))
        }
      }
      const mutatedFixture = freshFixture('mutated-' + testCase.id)
      fixtures.push(mutatedFixture)
      let mutationError = null
      try { testCase.apply(mutatedFixture) } catch (error) { mutationError = error && error.message ? error.message : String(error) }
      let mutated = null
      const failedExpectations = []
      if (!mutationError) {
        mutated = await runSubset(mutatedFixture, testCase.expect)
        for (const row of testCase.expect) {
          if (row.startsWith('SCENARIO ')) {
            const scenario = mutated.scenarios && mutated.scenarios.find((entry) => entry.scenario === row.split(' ')[1])
            if (scenario && scenario.verdict === 'FAIL') failedExpectations.push(row)
          } else {
            const result = mutated.results.get(row)
            if (result && result.verdict === 'FAIL') failedExpectations.push(row)
          }
        }
      }
      const pass = baselineProblems.length === 0 && !mutationError && failedExpectations.length === testCase.expect.length
      if (!pass) failures += 1
      results.push({ id: testCase.id, title: testCase.title, pass, baselineProblems, mutationError, failedExpectations, expected: testCase.expect })
      console.log((pass ? 'PASS ' : 'FAIL ') + testCase.id + ' — ' + testCase.title)
      if (mutationError) console.log('    mutation could not be applied: ' + mutationError)
      if (baselineProblems.length) console.log('    baseline problems: ' + baselineProblems.join(' | '))
      if (!mutationError && failedExpectations.length) console.log('    mutation failed as required: ' + failedExpectations.join(', '))
      else if (!mutationError) console.log('    mutation did NOT fail the expected rows: ' + testCase.expect.join(', '))
    }
  } finally {
    for (const fixture of fixtures) fs.rmSync(path.dirname(fixture), { recursive: true, force: true })
  }
  console.log('SUMMARY break-tests=' + results.length + ' passed=' + (results.length - failures) + ' failed=' + failures)
  return failures === 0 ? 0 : 1
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
  main().then((code) => { process.exitCode = code }).catch((error) => {
    console.error('FAIL: break-test harness crashed: ' + (error && error.stack ? error.stack : String(error)))
    process.exitCode = 1
  })
}

export { CASES, main }
