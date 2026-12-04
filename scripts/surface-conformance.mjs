#!/usr/bin/env node
/**
 * ATL surface conformance — the CLI exactly as PREREG §4.
 *
 *   node scripts/surface-conformance.mjs --host <url> --workspace <dir> \
 *        --evidence <dir> [--json <file>] [--row R##] [--skip-live]
 *
 * Contract (PREREG §4):
 *  1. Parse REFERENCES.md; require exactly 38 product rows; require a registered
 *     check for every row and no orphan checks (bijection). Any unmapped row,
 *     orphan check, duplicate, or wrong count is exit 1.
 *  2. Assert the host version is exactly 0.2.3-alpha.3 (from the live host) and
 *     dsh-TUI HEAD == 86b83c1d. A wrong pin is exit 1, never a skip.
 *  3. Run every check against the live host/workspace; seed only through the
 *     real ledger/engine API.
 *  4. Write evidence/<row>-<state>-<theme>-<width>.png, evidence/<row>.json,
 *     evidence/dom/<row>.html, conformance.json and conformance.md.
 *  5. Exit 0 only if every row is PASS or ABSENT-OK, S1-S4 pass, V1-V6 pass, and
 *     every DIVERGED row has a matching REFERENCES-DIFF.md entry.
 *  6. Fail closed: a crash in one check is a FAIL for that row; missing evidence
 *     fails the row.
 *
 * Extensions for the break-test harness (PREREG §5) — they never weaken the
 * contract: --fixture-root (run the static/executable subset against a copied
 * tree), --static-only, --no-scenarios (subset speed).
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '..')
const WORKSPACE_ROOT = path.resolve(REPO_ROOT, '..')
const DEFAULT_REFERENCES = path.join(WORKSPACE_ROOT, 'REFERENCES.md')
const DEFAULT_DIFF = path.join(WORKSPACE_ROOT, 'REFERENCES-DIFF.md')

function parseArgs(argv) {
  const args = { evidence: path.join(WORKSPACE_ROOT, '.local', 'scratch', 'conformance', 'evidence') }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) throw new Error('unexpected argument: ' + token)
    const name = token.slice(2)
    const next = argv[index + 1]
    const takesValue = !['skip-live', 'static-only', 'no-scenarios', 'help', 'json-stdout'].includes(name)
    const value = takesValue ? next : true
    if (takesValue) {
      if (next === undefined || next.startsWith('--')) throw new Error('--' + name + ' needs a value')
      index += 1
    }
    args[name] = value
  }
  return args
}

/** Parse REFERENCES.md into the 38 pre-registered product rows. */
export function parseReferences(markdown) {
  const lines = String(markdown).split('\n')
  const headerIndex = lines.findIndex((line) => /^\|\s*Element\s*\|\s*State\/interaction\s*\|/.test(line))
  if (headerIndex === -1) return { rows: [], error: 'REFERENCES.md has no product table header (| Element | State/interaction |)' }
  const rows = []
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line.startsWith('|')) break
    if (/^\|\s*-{2,}/.test(line)) continue
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
    if (cells.length < 6) return { rows, error: 'REFERENCES.md table row ' + (index + 1) + ' has ' + cells.length + ' cells; expected 7' }
    rows.push({
      id: 'R' + String(rows.length + 1).padStart(2, '0'),
      element: cells[0],
      state: cells[1],
      api: cells[2],
      permalink: cells[3],
      token: cells[4],
      verdict: cells[5],
      delta: cells[6] || '',
      line: index + 1,
    })
  }
  return { rows, headerIndex }
}

function readDiffRows(diffPath) {
  try {
    const text = fs.readFileSync(diffPath, 'utf8')
    return new Set((text.match(/\bR\d{2}\b/g) || []))
  } catch { return new Set() }
}

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }) }

function writeJson(file, value) { ensureDir(path.dirname(file)); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n') }

function conformanceMarkdown(report) {
  const lines = []
  lines.push('# ATL surface conformance')
  lines.push('')
  lines.push('Host: ' + report.host + ' · workspace: ' + report.workspace + ' · run: ' + report.startedAt)
  lines.push('Pins: dsh ' + report.pin.dshVersion + ' (' + report.pin.dshCommit + '), dsh-TUI ' + report.pin.tuiCommit)
  lines.push('Rows: ' + report.rows.length + ' · PASS ' + report.counts.PASS + ' · ABSENT-OK ' + report.counts['ABSENT-OK'] + ' · FAIL ' + report.counts.FAIL + ' · BLOCKED ' + report.counts.BLOCKED + ' · DIVERGED ' + report.counts.DIVERGED)
  lines.push('Scenarios: ' + report.scenarios.map((entry) => entry.scenario + '=' + entry.verdict).join(', '))
  lines.push('Visual: ' + report.visual.map((entry) => entry.criterion + '=' + entry.verdict).join(', '))
  lines.push('')
  lines.push('| Row | Element | Kind | Verdict | Detail | Evidence |')
  lines.push('|---|---|---|---|---|---|')
  for (const row of report.rows) {
    lines.push('| ' + row.row + ' | ' + String(row.element).replace(/\|/g, '\\|') + ' | ' + (row.kind || []).join('+') + ' | ' + row.verdict + ' | ' + String(row.detail || '').replace(/\|/g, '\\|').slice(0, 220) + ' | ' + (row.evidencePath || '') + ' |')
  }
  lines.push('')
  lines.push('## Gate scenarios (PREREG §2)')
  lines.push('')
  for (const scenario of report.scenarios) lines.push('- ' + scenario.scenario + ': ' + scenario.verdict + ' — ' + scenario.detail)
  lines.push('')
  lines.push('## Visual criteria (PREREG §3)')
  lines.push('')
  for (const visual of report.visual) lines.push('- ' + visual.criterion + ': ' + visual.verdict + ' — ' + visual.detail)
  lines.push('')
  lines.push('Exit: ' + report.exitCode + (report.blockedReason ? ' (' + report.blockedReason + ')' : ''))
  lines.push('')
  return lines.join('\n')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('usage: node scripts/surface-conformance.mjs --host <url> --workspace <dir> --evidence <dir> [--json <file>] [--row R##] [--skip-live]')
    return 0
  }
  const startedAt = new Date().toISOString()
  const evidenceDir = path.resolve(args.evidence)
  const jsonFile = args.json ? path.resolve(args.json) : path.join(evidenceDir, 'conformance.json')
  const referencesPath = path.resolve(args.references || DEFAULT_REFERENCES)
  const workspace = path.resolve(args.workspace || WORKSPACE_ROOT)
  const fixtureRoot = args.fixtureRoot ? path.resolve(args.fixtureRoot) : null
  const checks = await import(pathToFileURL(path.join(REPO_ROOT, 'dsh', 'conformance', 'checks.mjs')).href)

  const report = {
    tool: 'surface-conformance',
    version: checks.CONFORMANCE_VERSION,
    startedAt,
    finishedAt: null,
    host: args.host || null,
    workspace,
    evidence: evidenceDir,
    pin: { ...checks.PIN },
    references: { path: referencesPath, sha256: null, rows: 0 },
    registry: null,
    rows: [],
    scenarios: [],
    visual: [],
    counts: { PASS: 0, 'ABSENT-OK': 0, FAIL: 0, BLOCKED: 0, DIVERGED: 0, SKIP: 0 },
    exitCode: 1,
    blockedReason: null,
  }

  // 1. Parse REFERENCES.md and enforce the bijection (fail closed).
  let markdown
  try { markdown = fs.readFileSync(referencesPath, 'utf8') } catch (error) {
    report.blockedReason = 'REFERENCES.md unreadable: ' + (error && error.message ? error.message : String(error))
    report.rows = []
    report.exitCode = 1
    finalize(report, jsonFile)
    console.error('FAIL: ' + report.blockedReason)
    return report.exitCode
  }
  report.references.sha256 = (await import('node:crypto')).createHash('sha256').update(markdown).digest('hex')
  // PREREG amendment 5: compare the contract sha dynamically; a mismatch is a hard FAIL.
  if (report.references.sha256 !== checks.PIN.referencesSha256) {
    report.blockedReason = 'REFERENCES.md sha256 ' + report.references.sha256 + ' != pinned ' + checks.PIN.referencesSha256
    report.exitCode = 1
    finalize(report, jsonFile)
    console.error('FAIL references sha256: ' + report.blockedReason)
    return 1
  }
  const parsed = parseReferences(markdown)
  if (parsed.error) {
    report.blockedReason = parsed.error
    finalize(report, jsonFile)
    console.error('FAIL: ' + parsed.error)
    return 1
  }
  report.references.rows = parsed.rows.length
  const validation = checks.validateRegistry(parsed.rows)
  report.registry = { ok: validation.ok, errors: validation.errors, checks: validation.checks, absentRows: validation.absentRows }
  if (!validation.ok) {
    for (const error of validation.errors) console.error('FAIL registry: ' + error)
    console.log('SUMMARY references=' + parsed.rows.length + ' registry=' + checks.REGISTRY.length + ' registryErrors=' + validation.errors.length + ' exit=1')
    report.blockedReason = 'registry bijection failed: ' + validation.errors.join('; ')
    report.exitCode = 1
    finalize(report, jsonFile)
    return 1
  }

  // 2. Pinned host/TUI versions (static part; the live part is asserted by
  //    live.mjs from the running host and is a hard pin mismatch when wrong).
  const pinOnly = await import(pathToFileURL(path.join(REPO_ROOT, 'dsh', 'conformance', 'live.mjs')).href)
  const staticPin = pinOnly.assertStaticPins(workspace)
  report.pinCheck = staticPin
  if (!staticPin.ok) {
    console.error('FAIL pin: ' + staticPin.detail)
  }

  // 3. Static half of every row.
  const selected = args.row ? [String(args.row).toUpperCase()] : checks.REGISTRY.map((entry) => entry.row)
  if (args.row && !checks.REGISTRY.some((entry) => entry.row === selected[0])) {
    console.error('FAIL: --row ' + args.row + ' is not a registered row')
    report.exitCode = 1
    finalize(report, jsonFile)
    return 1
  }
  const ctx = { workspace, fixtureRoot: fixtureRoot || undefined, evidenceDir }
  const staticResults = new Map()
  for (const row of selected) staticResults.set(row, await checks.runStatic(row, ctx))

  // 4. Live half (Playwright against the pinned host) unless --skip-live.
  let live = null
  let liveBlocked = null
  if (args['skip-live'] || args['static-only']) {
    liveBlocked = args['static-only'] ? 'static-only mode (break-test subset)' : '--skip-live'
  } else {
    try {
      live = await pinOnly.launchAndRun({
        host: args.host,
        workspace,
        pluginRoot: args.plugin || REPO_ROOT,
        homeTemplate: args.home || path.join(workspace, checks.ENV_PATHS.dshHomeTemplate),
        evidenceDir,
        rows: selected,
        seed: (await import(pathToFileURL(path.join(REPO_ROOT, 'dsh', 'conformance', 'seed.mjs')).href)),
        checks,
      })
      report.visual = live.visual
      report.pinCheck = live.pinCheck || staticPin
    } catch (error) {
      liveBlocked = error && error.message ? error.message : String(error)
    }
  }

  // 5. Combine per-row verdicts (static + live).
  for (const row of selected) {
    const staticResult = staticResults.get(row)
    const liveResult = live && live.rows ? live.rows.get(row) : null
    let verdict = staticResult.verdict
    let detail = staticResult.detail
    let blocked = staticResult.blocked
    const evidence = []
    if (liveResult) {
      evidence.push(liveResult.evidencePath ? path.relative(evidenceDir, liveResult.evidencePath) : null)
      if (liveResult.verdict === 'DIVERGED') { verdict = 'DIVERGED'; detail = liveResult.detail + ' · static: ' + staticResult.detail }
      else if (liveResult.verdict === 'BLOCKED' && !blocked) { verdict = 'BLOCKED'; blocked = liveResult.detail }
      else if (liveResult.ok === true && (verdict === 'PASS' || verdict === 'ABSENT-OK')) {
        detail = 'static + live: ' + staticResult.detail + ' · live: ' + liveResult.detail
      } else if (liveResult.ok !== true) {
        verdict = liveResult.verdict || 'FAIL'
        detail = 'live: ' + liveResult.detail + ' · static: ' + staticResult.detail
      }
    } else if (verdict === 'PASS' || verdict === 'ABSENT-OK') {
      verdict = 'BLOCKED'
      blocked = liveBlocked || 'live host was not exercised (no --host / --skip-live)'
      detail = 'static assertions hold but the live half did not run: ' + blocked
    }
    const entry = {
      row,
      element: checks.REGISTRY.find((candidate) => candidate.row === row).element,
      kind: checks.REGISTRY.find((candidate) => candidate.row === row).kind,
      absent: checks.REGISTRY.find((candidate) => candidate.row === row).absent,
      verdict,
      ok: verdict === 'PASS' || verdict === 'ABSENT-OK',
      detail,
      blocked: blocked || undefined,
      static: { verdict: staticResult.verdict, detail: staticResult.detail, details: staticResult.details },
      live: liveResult || null,
      evidencePath: path.join(evidenceDir, row + '.json'),
    }
    ensureDir(evidenceDir)
    writeJson(entry.evidencePath, entry)
    report.rows.push(entry)
  }

  // 6. Evidence screenshots must exist for every live row (missing evidence fails).
  for (const row of report.rows) {
    if (!row.live) continue
    const screenshots = (row.live.screenshots || [])
    const missing = screenshots.filter((file) => !fs.existsSync(file))
    if (missing.length) {
      row.verdict = 'FAIL'
      row.ok = false
      row.detail = row.detail + ' · missing evidence: ' + missing.map((file) => path.basename(file)).join(', ')
    }
  }

  // 7. Gate scenario matrix S1-S4 against the real engine.
  if (!args['no-scenarios']) {
    const engineChecks = await import(pathToFileURL(path.join(REPO_ROOT, 'dsh', 'conformance', 'engine-checks.mjs')).href)
    report.scenarios = await engineChecks.runScenarios()
  } else {
    report.scenarios = ['S1', 'S2', 'S3', 'S4'].map((scenario) => ({ scenario, verdict: 'BLOCKED', ok: false, detail: '--no-scenarios' }))
  }

  // 8. Counts + exit code (fail closed).
  for (const row of report.rows) report.counts[row.verdict] = (report.counts[row.verdict] || 0) + 1
  const diffRows = readDiffRows(DEFAULT_DIFF)
  const divergedWithoutEntry = report.rows.filter((row) => row.verdict === 'DIVERGED' && !diffRows.has(row.row))
  const rowsOk = report.rows.every((row) => row.verdict === 'PASS' || row.verdict === 'ABSENT-OK')
  const scenariosOk = report.scenarios.every((scenario) => scenario.verdict === 'PASS')
  const visualOk = !live || report.visual.every((visual) => visual.verdict === 'PASS')
  const pinOk = staticPin.ok && (!live || !live.pinCheck || live.pinCheck.ok !== false)
  const exitCode = rowsOk && scenariosOk && visualOk && pinOk && divergedWithoutEntry.length === 0 ? 0 : 1
  if (exitCode !== 0) {
    if (!rowsOk) report.blockedReason = 'rows not PASS/ABSENT-OK: ' + report.rows.filter((row) => !(row.verdict === 'PASS' || row.verdict === 'ABSENT-OK')).map((row) => row.row + '=' + row.verdict).join(', ')
    else if (!scenariosOk) report.blockedReason = 'scenarios not PASS: ' + report.scenarios.filter((scenario) => scenario.verdict !== 'PASS').map((scenario) => scenario.scenario + '=' + scenario.verdict).join(', ')
    else if (!visualOk) report.blockedReason = 'visual criteria not PASS'
    else if (!pinOk) report.blockedReason = 'pin mismatch'
    else report.blockedReason = 'DIVERGED row without REFERENCES-DIFF.md entry: ' + divergedWithoutEntry.map((row) => row.row).join(', ')
  }
  report.exitCode = exitCode
  finalize(report, jsonFile)

  // Console summary mirrors conformance.md.
  for (const row of report.rows) console.log((row.ok ? 'PASS ' : 'FAIL ') + row.row + ' ' + row.verdict + ' ' + String(row.detail).slice(0, 160))
  for (const scenario of report.scenarios) console.log('SCENARIO ' + scenario.scenario + ' ' + scenario.verdict + ' ' + String(scenario.detail).slice(0, 160))
  for (const visual of report.visual) console.log('VISUAL ' + visual.criterion + ' ' + visual.verdict + ' ' + String(visual.detail).slice(0, 160))
  console.log('SUMMARY rows=' + report.rows.length + ' PASS=' + report.counts.PASS + ' ABSENT-OK=' + report.counts['ABSENT-OK'] + ' FAIL=' + report.counts.FAIL + ' BLOCKED=' + report.counts.BLOCKED + ' DIVERGED=' + report.counts.DIVERGED + ' scenarios=' + report.scenarios.map((scenario) => scenario.scenario + ':' + scenario.verdict).join(',') + ' visual=' + report.visual.map((visual) => visual.criterion + ':' + visual.verdict).join(',') + ' pin=' + (staticPin.ok ? 'ok' : 'mismatch'))
  console.log('exit ' + exitCode + (report.blockedReason ? ' · ' + report.blockedReason : ''))
  return exitCode
}

function finalize(report, jsonFile) {
  report.finishedAt = new Date().toISOString()
  ensureDir(path.dirname(jsonFile))
  writeJson(jsonFile, report)
  ensureDir(path.dirname(path.join(report.evidence, 'conformance.md')))
  fs.writeFileSync(path.join(report.evidence, 'conformance.md'), conformanceMarkdown(report))
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
  main().then((code) => { process.exitCode = code }).catch((error) => {
    console.error('FAIL: conformance runner crashed: ' + (error && error.stack ? error.stack : String(error)))
    process.exitCode = 1
  })
}

export { main, parseArgs, conformanceMarkdown }
