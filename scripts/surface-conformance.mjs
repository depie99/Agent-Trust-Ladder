#!/usr/bin/env node
/**
 * ATL surface conformance CLI (PREREG §4) — incremental, resumable runner.
 *
 *   node scripts/surface-conformance.mjs --host <url> --workspace <dir>
 *        --evidence <dir> [--json <file>] [--row R##] [--rows R01,R02]
 *        [--resume <conf.jsonl>] [--skip-live] [--no-scenarios]
 *
 * Contract: parse REFERENCES.md (exactly 38 product rows), bijection with the
 * registry, pinned host/TUI versions, REFERENCES sha, run every check, write
 * evidence, exit 0 only when every row is PASS/ABSENT-OK.
 *
 * Incremental evidence: every finished row is appended immediately to
 * <evidence>/conf-<runId>.jsonl. conformance.json is assembled FROM that JSONL
 * (authoritative on resume). A crash/timeout leaves completed rows intact and
 * writes the remaining rows as NOT-RUN (never BLOCKED); exit 1.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(HERE, '..')
const WORKSPACE_ROOT = path.resolve(REPO_ROOT, '..')
const DEFAULT_REFERENCES = path.join(WORKSPACE_ROOT, 'REFERENCES.md')
const DEFAULT_DIFF = path.join(WORKSPACE_ROOT, 'REFERENCES-DIFF.md')
const REUSABLE = new Set(['PASS', 'ABSENT-OK', 'DIVERGED'])

function parseArgs(argv) {
  const args = { evidence: path.join(WORKSPACE_ROOT, '.local', 'scratch', 'conformance', 'evidence') }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) throw new Error('unexpected argument: ' + token)
    const name = token.slice(2)
    const flags = ['skip-live', 'static-only', 'no-scenarios', 'help', 'json-stdout']
    const takesValue = !flags.includes(name)
    let value = true
    if (takesValue) {
      const next = argv[index + 1]
      if (next === undefined || next.startsWith('--')) throw new Error('--' + name + ' needs a value')
      value = next
      index += 1
    }
    args[name] = value
  }
  return args
}

/** Parse REFERENCES.md into the 38 product rows. */
export function parseReferences(markdown) {
  const lines = String(markdown).split('\n')
  const headerIndex = lines.findIndex((line) => /^\|\s*Element\s*\|\s*State\/interaction\s*\|/.test(line))
  if (headerIndex === -1) return { rows: [], error: 'REFERENCES.md has no product table header' }
  const rows = []
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line.startsWith('|')) break
    if (/^\|\s*-{2,}/.test(line)) continue
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
    if (cells.length < 6) return { rows, error: 'REFERENCES.md table row ' + (index + 1) + ' has ' + cells.length + ' cells' }
    rows.push({ id: 'R' + String(rows.length + 1).padStart(2, '0'), element: cells[0], state: cells[1], api: cells[2], permalink: cells[3], token: cells[4], verdict: cells[5], delta: cells[6] || '', line: index + 1 })
  }
  return { rows }
}

function readDiffRows() {
  try { return new Set((fs.readFileSync(DEFAULT_DIFF, 'utf8').match(/\bR\d{2}\b/g) || [])) } catch { return new Set() }
}

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }) }
function writeJson(file, value) { ensureDir(path.dirname(file)); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n') }
function appendJsonl(file, record) { ensureDir(path.dirname(file)); fs.appendFileSync(file, JSON.stringify(record) + '\n') }

function readJsonl(file) {
  const records = []
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try { records.push(JSON.parse(line)) } catch {}
    }
  } catch {}
  return records
}

function conformanceMarkdown(report) {
  const lines = []
  lines.push('# ATL surface conformance')
  lines.push('')
  lines.push('Host: ' + (report.host || '(launched)') + ' · workspace: ' + report.workspace + ' · run: ' + report.runId)
  lines.push('Pins: dsh ' + report.pin.dshVersion + ' (' + report.pin.dshCommit + '), dsh-TUI ' + report.pin.tuiCommit)
  lines.push('Rows: ' + report.rows.length + ' · PASS ' + report.counts.PASS + ' · ABSENT-OK ' + report.counts['ABSENT-OK'] + ' · FAIL ' + report.counts.FAIL + ' · BLOCKED ' + report.counts.BLOCKED + ' · DIVERGED ' + report.counts.DIVERGED + ' · NOT-RUN ' + report.counts['NOT-RUN'])
  lines.push('Scenarios: ' + report.scenarios.map((entry) => entry.scenario + '=' + entry.verdict).join(', '))
  lines.push('Visual: ' + report.visual.map((entry) => entry.criterion + '=' + entry.verdict).join(', '))
  lines.push('Timing: ' + JSON.stringify(report.timing))
  lines.push('')
  lines.push('| Row | Element | Kind | Verdict | Detail | Evidence |')
  lines.push('|---|---|---|---|---|---|')
  for (const row of report.rows) lines.push('| ' + row.row + ' | ' + String(row.element).replace(/\|/g, '\\|') + ' | ' + (row.kind || []).join('+') + ' | ' + row.verdict + ' | ' + String(row.detail || '').replace(/\|/g, '\\|').slice(0, 220) + ' | ' + (row.evidencePath || '') + ' |')
  lines.push('')
  lines.push('## Gate scenarios (PREREG §2)')
  for (const scenario of report.scenarios) lines.push('- ' + scenario.scenario + ': ' + scenario.verdict + ' — ' + scenario.detail)
  lines.push('')
  lines.push('## Visual criteria (PREREG §3)')
  for (const visual of report.visual) lines.push('- ' + visual.criterion + ': ' + visual.verdict + ' — ' + visual.detail)
  lines.push('')
  lines.push('Exit: ' + report.exitCode + (report.blockedReason ? ' (' + report.blockedReason + ')' : ''))
  lines.push('')
  return lines.join('\n')
}

function combineRow(staticRecord, liveRecord, registryEntry) {
  const entry = registryEntry || { row: '?', element: '?', kind: [], absent: false }
  if (!staticRecord && !liveRecord) return { row: entry.row, element: entry.element, kind: entry.kind, verdict: 'NOT-RUN', ok: false, detail: 'row never started (no record in the JSONL)' }
  const staticVerdict = staticRecord ? staticRecord.verdict : 'NOT-RUN'
  const liveVerdict = liveRecord ? liveRecord.verdict : 'NOT-RUN'
  if (liveVerdict === 'NOT-RUN' && staticVerdict === 'NOT-RUN') return { row: entry.row, element: entry.element, kind: entry.kind, verdict: 'NOT-RUN', ok: false, detail: 'no static or live record' }
  if (liveVerdict === 'PASS' || liveVerdict === 'ABSENT-OK') {
    if (staticVerdict === 'PASS' || staticVerdict === 'ABSENT-OK') {
      const verdict = (entry.absent && (staticRecord.absent || true)) ? 'ABSENT-OK' : 'PASS'
      return { row: entry.row, element: entry.element, kind: entry.kind, verdict, ok: true, detail: 'static + live: ' + staticRecord.detail + ' · live: ' + liveRecord.detail }
    }
    return { row: entry.row, element: entry.element, kind: entry.kind, verdict: staticVerdict, ok: false, detail: 'live passed but static is ' + staticVerdict + ': ' + (staticRecord ? staticRecord.detail : '') }
  }
  if (liveVerdict === 'DIVERGED') return { row: entry.row, element: entry.element, kind: entry.kind, verdict: 'DIVERGED', ok: false, detail: liveRecord.detail }
  if (liveVerdict === 'BLOCKED') return { row: entry.row, element: entry.element, kind: entry.kind, verdict: 'BLOCKED', ok: false, detail: liveRecord.detail, blocked: true }
  if (liveVerdict === 'FAIL') return { row: entry.row, element: entry.element, kind: entry.kind, verdict: 'FAIL', ok: false, detail: liveRecord.detail }
  return { row: entry.row, element: entry.element, kind: entry.kind, verdict: 'BLOCKED', ok: false, detail: 'live half did not run and static is ' + staticVerdict, blocked: true }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('usage: node scripts/surface-conformance.mjs --host <url> --workspace <dir> --evidence <dir> [--json <file>] [--row R##] [--rows R01,R02] [--resume <conf.jsonl>] [--skip-live]')
    return 0
  }
  const startedAt = new Date().toISOString()
  const startMs = Date.now()
  const evidenceDir = path.resolve(args.evidence)
  const jsonFile = args.json ? path.resolve(args.json) : path.join(evidenceDir, 'conformance.json')
  const referencesPath = path.resolve(args.references || DEFAULT_REFERENCES)
  const workspace = path.resolve(args.workspace || WORKSPACE_ROOT)
  const fixtureRoot = args.fixtureRoot ? path.resolve(args.fixtureRoot) : null
  const runId = String(args['run-id'] || startedAt.replace(/[^0-9]/g, '').slice(0, 14))
  const jsonlPath = args.resume ? path.resolve(args.resume) : path.join(evidenceDir, 'conf-' + runId + '.jsonl')
  const checks = await import(pathToFileURL(path.join(REPO_ROOT, 'dsh', 'conformance', 'checks.mjs')).href)
  const live = await import(pathToFileURL(path.join(REPO_ROOT, 'dsh', 'conformance', 'live.mjs')).href)

  const report = {
    tool: 'surface-conformance', version: checks.CONFORMANCE_VERSION, runId, startedAt, finishedAt: null,
    host: args.host || null, workspace, evidence: evidenceDir, jsonl: jsonlPath, resumed: Boolean(args.resume),
    pin: { ...checks.PIN }, references: { path: referencesPath, sha256: null, rows: 0 },
    registry: null, rows: [], scenarios: [], visual: [], timing: {},
    counts: { PASS: 0, 'ABSENT-OK': 0, FAIL: 0, BLOCKED: 0, DIVERGED: 0, 'NOT-RUN': 0 },
    exitCode: 1, blockedReason: null,
  }

  let markdown
  try { markdown = fs.readFileSync(referencesPath, 'utf8') } catch (error) {
    report.blockedReason = 'REFERENCES.md unreadable: ' + (error && error.message ? error.message : String(error))
    return finish(report, jsonFile, 1)
  }
  const crypto = await import('node:crypto')
  report.references.sha256 = crypto.createHash('sha256').update(markdown).digest('hex')
  if (report.references.sha256 !== checks.PIN.referencesSha256) {
    report.blockedReason = 'REFERENCES.md sha256 ' + report.references.sha256 + ' != pinned ' + checks.PIN.referencesSha256
    console.error('FAIL references sha256: ' + report.blockedReason)
    return finish(report, jsonFile, 1)
  }
  const parsed = parseReferences(markdown)
  if (parsed.error) { report.blockedReason = parsed.error; return finish(report, jsonFile, 1) }
  report.references.rows = parsed.rows.length
  const validation = checks.validateRegistry(parsed.rows)
  report.registry = { ok: validation.ok, errors: validation.errors, checks: validation.checks, absentRows: validation.absentRows }
  if (!validation.ok) {
    for (const error of validation.errors) console.error('FAIL registry: ' + error)
    report.blockedReason = 'registry bijection failed: ' + validation.errors.join('; ')
    return finish(report, jsonFile, 1)
  }
  const staticPin = live.assertStaticPins(workspace)
  report.pinCheck = staticPin
  if (!staticPin.ok) console.error('FAIL pin: ' + staticPin.detail)

  // Row selection (--row compatibility + --rows subset + --resume skipping completed rows).
  const requestedArg = args.rows || args.row
  let requested = requestedArg ? String(requestedArg).split(',').map((row) => row.trim().toUpperCase()).filter(Boolean) : parsed.rows.map((row) => row.id)
  for (const row of requested) if (!parsed.rows.some((reference) => reference.id === row)) { report.blockedReason = 'unknown row in --row/--rows: ' + row; return finish(report, jsonFile, 1) }
  const prior = args.resume ? readJsonl(jsonlPath) : []
  const priorStatic = new Map()
  const priorLive = new Map()
  for (const record of prior) { if (!record || !record.row) continue; (record.phase === 'static' ? priorStatic : priorLive).set(record.row, record) }
  const reused = new Set()
  if (args.resume) {
    for (const row of requested) { const record = priorLive.get(row); if (record && REUSABLE.has(record.verdict)) reused.add(row) }
    requested = requested.filter((row) => !reused.has(row))
    console.log('[conformance] resume: ' + (requested.length ? 'running ' + requested.join(',') : 'nothing left to run') + ' (' + reused.size + ' completed rows reused)')
  }

  // Signal handling: a killed run must leave completed JSONL rows intact and
  // write every unfinished row as NOT-RUN (never BLOCKED), then exit 1.
  const shutdown = (signal) => {
    const recorded = new Set(readJsonl(jsonlPath).filter((record) => record && record.phase === 'live').map((record) => record.row))
    for (const row of requested) {
      if (recorded.has(row)) continue
      if (row in Object.fromEntries(reused ? [] : [])) continue
      appendJsonl(jsonlPath, { runId, row, phase: 'live', verdict: 'NOT-RUN', ok: false, detail: 'run interrupted by ' + signal + '; row did not finish', ts: new Date().toISOString() })
    }
    console.error('FAIL: interrupted by ' + signal + '; unfinished rows written as NOT-RUN')
    process.exit(1)
  }
  process.once('SIGTERM', () => shutdown('SIGTERM'))
  process.once('SIGINT', () => shutdown('SIGINT'))
  const ctx = { workspace, fixtureRoot: fixtureRoot || undefined, evidenceDir }
  const staticResults = new Map()
  if (!args['static-only']) {
    for (const row of requested) {
      const rowStart = Date.now()
      let result
      try { result = await checks.runStatic(row, ctx) } catch (error) { result = { row, verdict: 'FAIL', ok: false, detail: 'static check crashed: ' + (error && error.message ? error.message : String(error)) } }
      staticResults.set(row, result)
      appendJsonl(jsonlPath, { runId, row, phase: 'static', verdict: result.verdict, ok: result.ok === true, detail: result.detail || '', absent: result.absent === true, durationMs: Date.now() - rowStart, ts: new Date().toISOString() })
      console.log('[static] ' + row + ' ' + result.verdict)
    }
  }

  let liveResult = null
  let liveError = null
  if (!args['skip-live'] && !args['static-only'] && requested.length) {
    try {
      liveResult = await live.launchAndRun({
        host: args.host, workspace, pluginRoot: args.plugin || REPO_ROOT,
        homeTemplate: args.home || path.join(workspace, checks.ENV_PATHS.dshHomeTemplate),
        evidenceDir, rows: requested,
        seed: await import(pathToFileURL(path.join(REPO_ROOT, 'dsh', 'conformance', 'seed.mjs')).href),
        checks,
        onRow(row, entry) {
          appendJsonl(jsonlPath, { runId, row, phase: 'live', verdict: entry.verdict, ok: entry.ok === true, detail: entry.detail || '', durationMs: entry.durationMs || 0, variants: entry.variants || [], screenshots: entry.screenshots || [], ts: new Date().toISOString() })
          console.log('[live] ' + row + ' ' + entry.verdict + ' ' + String(entry.detail || '').slice(0, 120))
        },
      })
      report.visual = liveResult.visual || []
      report.timing = liveResult.timing || {}
      if (liveResult.pinCheck && liveResult.pinCheck.ok === false) report.pinCheck = liveResult.pinCheck
    } catch (error) {
      liveError = error && error.message ? error.message : String(error)
      console.error('[live] FAILED: ' + liveError)
    }
  } else if (args['skip-live'] || args['static-only']) {
    liveError = args['static-only'] ? 'static-only mode' : '--skip-live'
  }

  // Authoritative assembly from the JSONL on disk.
  const allRecords = readJsonl(jsonlPath)
  const staticRecords = new Map()
  const liveRecords = new Map()
  for (const record of allRecords) { if (!record || !record.row) continue; (record.phase === 'static' ? staticRecords : liveRecords).set(record.row, record) }
  const selectedAll = Array.from(new Set([...requested, ...reused]))
  const rows = []
  for (const row of requested.concat(Array.from(reused))) {
    const registryEntry = checks.REGISTRY.find((entry) => entry.row === row)
    const staticRecord = staticRecords.get(row) || priorStatic.get(row) || null
    const liveRecord = liveRecords.get(row) || priorLive.get(row) || null
    rows.push(combineRow(staticRecord, liveRecord, registryEntry))
  }
  rows.sort((left, right) => left.row.localeCompare(right.row))
  report.rows = rows
  for (const row of report.rows) {
    row.evidencePath = path.join(evidenceDir, row.row + '.json')
    writeJson(row.evidencePath, row)
    report.counts[row.verdict] = (report.counts[row.verdict] || 0) + 1
  }

  // Never overwrite completed rows: emit NOT-RUN only for rows with no live record.
  const notRun = []
  for (const row of report.rows) {
    if (row.verdict === 'NOT-RUN' || (row.verdict === 'BLOCKED' && !liveRecords.get(row.row) && !priorLive.get(row.row) && !staticRecords.get(row.row))) notRun.push(row.row)
  }
  for (const row of notRun) {
    if (!liveRecords.has(row) && !priorLive.has(row)) appendJsonl(jsonlPath, { runId, row, phase: 'live', verdict: 'NOT-RUN', ok: false, detail: liveError ? 'not run: ' + liveError : 'not run', ts: new Date().toISOString() })
  }

  if (!args['no-scenarios']) {
    const engineChecks = await import(pathToFileURL(path.join(REPO_ROOT, 'dsh', 'conformance', 'engine-checks.mjs')).href)
    report.scenarios = await engineChecks.runScenarios()
  } else {
    report.scenarios = ['S1', 'S2', 'S3', 'S4'].map((scenario) => ({ scenario, verdict: 'NOT-RUN', ok: false, detail: '--no-scenarios' }))
  }
  if (!report.visual.length) report.visual = [{ criterion: 'V1-V6', verdict: 'NOT-RUN', detail: 'live half did not run' }]

  const diffRows = readDiffRows()
  const divergedWithoutEntry = report.rows.filter((row) => row.verdict === 'DIVERGED' && !diffRows.has(row.row))
  // PREREG §4.5 + user directive: a DIVERGED row is accepted for exit purposes
  // only when REFERENCES-DIFF.md records it; it is still reported as DIVERGED.
  const rowsOk = report.rows.every((row) => row.verdict === 'PASS'
    || row.verdict === 'ABSENT-OK'
    || (row.verdict === 'DIVERGED' && diffRows.has(row.row)))
  const scenariosOk = report.scenarios.every((scenario) => scenario.verdict === 'PASS')
  const visualOk = report.visual.every((visual) => visual.verdict === 'PASS')
  const pinOk = staticPin.ok && (!report.pinCheck || report.pinCheck.ok !== false)
  const exitCode = rowsOk && scenariosOk && visualOk && pinOk && divergedWithoutEntry.length === 0 ? 0 : 1
  if (exitCode !== 0) {
    if (!rowsOk) report.blockedReason = 'rows not green: ' + report.rows.filter((row) => !(row.verdict === 'PASS' || row.verdict === 'ABSENT-OK' || (row.verdict === 'DIVERGED' && diffRows.has(row.row)))).map((row) => row.row + '=' + row.verdict).join(', ')
    else if (!scenariosOk) report.blockedReason = 'scenarios not PASS: ' + report.scenarios.filter((scenario) => scenario.verdict !== 'PASS').map((scenario) => scenario.scenario + '=' + scenario.verdict).join(', ')
    else if (!visualOk) report.blockedReason = 'visual criteria not PASS'
    else if (!pinOk) report.blockedReason = 'pin mismatch'
    else report.blockedReason = 'DIVERGED row without REFERENCES-DIFF.md entry: ' + divergedWithoutEntry.map((row) => row.row).join(', ')
  }
  report.timing = { ...report.timing, cliTotalMs: Date.now() - startMs }
  for (const row of report.rows) console.log((row.ok ? 'PASS ' : 'FAIL ') + row.row + ' ' + row.verdict + ' ' + String(row.detail).slice(0, 160))
  for (const scenario of report.scenarios) console.log('SCENARIO ' + scenario.scenario + ' ' + scenario.verdict + ' ' + String(scenario.detail).slice(0, 140))
  for (const visual of report.visual) console.log('VISUAL ' + visual.criterion + ' ' + visual.verdict + ' ' + String(visual.detail).slice(0, 140))
  console.log('SUMMARY rows=' + report.rows.length + ' PASS=' + report.counts.PASS + ' ABSENT-OK=' + report.counts['ABSENT-OK'] + ' FAIL=' + report.counts.FAIL + ' BLOCKED=' + report.counts.BLOCKED + ' DIVERGED=' + report.counts.DIVERGED + ' NOT-RUN=' + report.counts['NOT-RUN'] + ' jsonl=' + jsonlPath)
  console.log('TIMING variants=' + (report.timing.variantCount || 0) + ' liveTotalMs=' + (report.timing.totalMs || 0) + ' cliTotalMs=' + report.timing.cliTotalMs)
  console.log('exit ' + exitCode + (report.blockedReason ? ' · ' + report.blockedReason : ''))
  return finish(report, jsonFile, exitCode)
}

function finish(report, jsonFile, exitCode) {
  report.finishedAt = new Date().toISOString()
  report.exitCode = exitCode
  try { writeJson(jsonFile, report) } catch (error) { console.error('FAIL could not write ' + jsonFile + ': ' + (error && error.message)) }
  try { fs.writeFileSync(path.join(report.evidence || path.dirname(jsonFile), 'conformance.md'), conformanceMarkdown(report)) } catch {}
  return exitCode
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
  main().then((code) => { process.exitCode = code }).catch((error) => {
    console.error('FAIL: conformance runner crashed: ' + (error && error.stack ? error.stack : String(error)))
    process.exitCode = 1
  })
}

export { main, parseArgs, conformanceMarkdown }
