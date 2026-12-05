/**
 * ATL conformance — row -> executable check registry (P6 enforcement).
 *
 * PREREG §4.1 and §1 require EXACTLY one registered check per REFERENCES.md
 * product row, a bijection with no orphan/duplicate/unmapped rows, and a hard
 * FAIL on any wrong count. This module is that registry: 38 entries, R01..R38,
 * each carrying the row's REFERENCES.md element text, PREREG check kind(s), the
 * static (source/bundle) assertions that are executable without a browser, and
 * the name of the executable check that proves the row in the live/headless
 * layer (live.mjs for WEB-DOM/TOKEN/HOST, tui.mjs for TUI-ADAPTER,
 * dsh/lib/engine.mjs for HOST-GATE).
 *
 * The registry is DATA. The runner (scripts/surface-conformance.mjs) calls
 * runStatic(row, ctx) and records PASS / FAIL / ABSENT-OK / BLOCKED. BLOCKED is
 * never a pass: a missing product file or a missing live host is reported with
 * the exact missing input.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { LABELS, LABEL_TEXT, labelContract } from './seed.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.resolve(HERE, '..', '..')
export const WORKSPACE_ROOT = path.resolve(REPO_ROOT, '..')
export const CONFORMANCE_VERSION = '1.0.0'

/* ------------------------------------------------------------------ pins */

export const PIN = Object.freeze({
  dshVersion: '0.2.3-alpha.3',
  dshCommit: '841f76d3c51966375ebed9b25512ebce4ac02079',
  dshTag: 'dsh-v0.2.3-alpha.3',
  tuiCommit: '86b83c1dd40a26f4980cebb5f2320b842fca0290',
  referencesSha256: '4f2a34fb22a060a0afbe233e17a2e49e6ce0e35928a143bfcd340db9910f4837', // PREREG amendment 5
  rows: 38,
})

/** Where the pinned installs live (relative to the workspace root). */
export const ENV_PATHS = Object.freeze({
  alpha3Package: '.local/dsh-alpha3/node_modules/@deepseek-ai/dsh/package.json',
  alpha3Bin: '.local/dsh-alpha3/node_modules/.bin/dsh',
  tuiCheckout: '.local/scratch/recon-tui/repo',
  dshCheckout: '.local/scratch/recon-web/dsh',
  dshHomeTemplate: '.local/dsh-home',
  scratch: '.local/scratch/conformance',
})

/* --------------------------------------------------- product source scope */

/** Product surfaces the static checks are allowed to read (never research/docs/app.html). */
export const PRODUCT_DIRS = Object.freeze(['plugins', 'dsh'])
export const PRODUCT_EXCLUDES = Object.freeze([
  'dsh/conformance/',
  'dsh/test/',
  'node_modules/',
])
export const PRODUCT_FILE_GLOBS = Object.freeze([
  'plugins/atl-trust-*.mjs',
  'dsh/lib/*.mjs',
  'dsh/web/**/*',
  'dsh/tui/*.mjs',
  'dsh-plugin.json',
  'package.json',
])

/** Slots REFERENCES.md cites. R37 fails if the client registers anything else. */
export const ALLOWED_SLOTS = Object.freeze([
  'conversation.chat.turnTail',
  'conversation.chat.commandview',
  'conversation.input.left',
  'conversation.input.dock',
  'conversation.session.panel.section',
  'conversation.session.panel.section.actions',
  'conversation.session.panel.indicator',
  'conversation.session.panel.details',
  'sidebar.right.pane.tab',
  'sidebar.session.row.leading',
  'plugins.bundle.config',
])

/** Forbidden registrations (absence rows + host-owned surfaces). */
export const FORBIDDEN_SLOT_PATTERNS = Object.freeze([
  'conversation.chat.node',
  'conversation.chat.assistant-actions',
  'conversation.input.permission',
  'conversation.approval.card',
  'forge.change-request.card.actions',
  'forge.diff.line.annotation',
  'forge.changes.toolbar',
])

/** The single documented ATL mark colour exception is tagged in source. */
export const MARK_EXCEPTION_MARKER = 'ATL-MARK-ALLOW'

// 6/8-digit hex is unambiguous; 3/4-digit hex only counts in a colour context
// (never an issue number like "#114"). rgb()/hsl() are always colour literals.
const COLOUR_LITERAL_LONG = /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b/
const COLOUR_LITERAL_SHORT = /#[0-9a-fA-F]{3,4}\b/
const COLOUR_FUNCTION = /\brgba?\([^)]*\)|\bhsla?\([^)]*\)/
const COLOUR_CONTEXT = /colou?r|background|border|fill|stroke|shadow|gradient|accent|mark/i

/* ------------------------------------------------------------- row contract */

export const ROW_CONTRACT = Object.freeze([
  { row: 'R01', element: 'Verdict card', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R01' },
  { row: 'R02', element: 'Turn tail line in the action row', verdict: 'ADJUST', kind: ['WEB-DOM'], absent: false, live: 'R02' },
  { row: 'R03', element: "Verdict 'Re-sit test' / 'Open receipt'", verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R03' },
  { row: 'R04', element: 'ATL gate badge', verdict: 'ADJUST', kind: ['WEB-DOM', 'ABSENT'], absent: false, live: 'R04' },
  { row: 'R05', element: 'Host permission menu', verdict: 'EXACT', kind: ['HOST'], absent: false, live: 'R05' },
  { row: 'R06', element: '@@BT@@/verify T-002@@BT@@ chip', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R06' },
  { row: 'R07', element: 'Gate decision (enforcement)', verdict: 'EXACT', kind: ['HOST-GATE'], absent: false, live: 'R07' },
  { row: 'R08', element: 'Automatic recheck before the card', verdict: 'EXACT', kind: ['HOST-GATE'], absent: false, live: 'R08' },
  { row: 'R09', element: 'Recheck progress strip', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R09' },
  { row: 'R10', element: 'Web approval card', verdict: 'ADJUST', kind: ['WEB-DOM'], absent: false, live: 'R10' },
  { row: 'R11', element: 'Approval keys', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R11' },
  { row: 'R12', element: 'Approval outcome', verdict: 'EXACT', kind: ['HOST-GATE'], absent: false, live: 'R12' },
  { row: 'R13', element: "'Recheck first' option", verdict: 'NO-HOOK', kind: ['ABSENT'], absent: true, live: 'R13' },
  { row: 'R14', element: 'Typed alternative instruction', verdict: 'NO-HOOK', kind: ['ABSENT'], absent: true, live: 'R14' },
  { row: 'R15', element: 'Trust section', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R15' },
  { row: 'R16', element: 'Section count @@BT@@1 gate open@@BT@@', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R16' },
  { row: 'R17', element: 'Panel toggle dot', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R17' },
  { row: 'R18', element: 'Row hover cards (gate, receipt)', verdict: 'ADJUST', kind: ['WEB-DOM'], absent: false, live: 'R18' },
  { row: 'R19', element: 'Jobs row', verdict: 'ADJUST', kind: ['WEB-DOM'], absent: false, live: 'R19' },
  { row: 'R20', element: 'Toast', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R20' },
  { row: 'R21', element: 'Session row lead dot', verdict: 'ADJUST', kind: ['WEB-DOM'], absent: false, live: 'R21' },
  { row: 'R22', element: 'Slash menu @@BT@@/trust@@BT@@ @@BT@@/verify@@BT@@ @@BT@@/gates@@BT@@', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R22' },
  { row: 'R23', element: 'Command rows', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R23' },
  { row: 'R24', element: 'Trust tab', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R24' },
  { row: 'R25', element: 'Plugin card + settings sheet', verdict: 'EXACT', kind: ['WEB-DOM'], absent: false, live: 'R25' },
  { row: 'R26', element: 'PR trust gate + Merge lock', verdict: 'NO-HOOK', kind: ['ABSENT'], absent: true, live: 'R26' },
  { row: 'R27', element: 'Diff evidence pins', verdict: 'NO-HOOK', kind: ['ABSENT'], absent: true, live: 'R27' },
  { row: 'R28', element: 'Lens · Trust / Verify toolbar', verdict: 'NO-HOOK', kind: ['ABSENT'], absent: true, live: 'R28' },
  { row: 'R29', element: 'TUI verdict block', verdict: 'ADJUST', kind: ['TUI-ADAPTER'], absent: false, live: 'R29' },
  { row: 'R30', element: 'TUI approval', verdict: 'ADJUST', kind: ['TUI-ADAPTER', 'ABSENT'], absent: false, live: 'R30' },
  { row: 'R31', element: 'TUI footer field', verdict: 'EXACT', kind: ['TUI-ADAPTER'], absent: false, live: 'R31' },
  { row: 'R32', element: 'TUI status line', verdict: 'EXACT', kind: ['TUI-ADAPTER'], absent: false, live: 'R32' },
  { row: 'R33', element: 'TUI /trust scene', verdict: 'EXACT', kind: ['TUI-ADAPTER'], absent: false, live: 'R33' },
  { row: 'R34', element: 'TUI /verify', verdict: 'EXACT', kind: ['TUI-ADAPTER'], absent: false, live: 'R34' },
  { row: 'R35', element: 'Shared web+TUI session', verdict: 'NO-HOOK', kind: ['ABSENT'], absent: true, live: 'R35' },
  { row: 'R36', element: 'ATL accent violet', verdict: 'ADJUST', kind: ['TOKEN'], absent: false, live: 'R36' },
  { row: 'R37', element: 'Host chrome', verdict: 'EXACT', kind: ['HOST'], absent: false, live: 'R37' },
  { row: 'R38', element: 'Prototype-only control', verdict: 'n/a', kind: ['ABSENT'], absent: true, live: 'R38' },
].map((entry) => ({ ...entry, element: entry.element.replaceAll('@@BT@@', String.fromCharCode(96)) })))

/* --------------------------------------------------------------- helpers */

const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim()

/** Verdict cells are compared modulo the literal parentheses REFERENCES.md uses for n/a. */
const normVerdict = (value) => norm(value).toLowerCase().replace(/[()]/g, '').replace(/\s+/g, '')

function walk(dir, out, root) {
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    const absolute = path.join(dir, entry.name)
    const relative = path.relative(root, absolute).split(path.sep).join('/')
    if (PRODUCT_EXCLUDES.some((prefix) => relative.startsWith(prefix))) continue
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue
      walk(absolute, out, root)
    } else if (entry.isFile()) {
      out.push({ path: relative, absolute })
    }
  }
  return out
}

/** Load the product surface sources for static checks. */
export function loadProductSources(root = REPO_ROOT) {
  const files = []
  for (const dir of PRODUCT_DIRS) walk(path.join(root, dir), files, root)
  // Only this run's plugin surfaces: dsh/** and plugins/atl-trust-*.mjs. Older
  // deepseek-* plugins and other phases' plugins are outside REFERENCES.md.
  for (let index = files.length - 1; index >= 0; index -= 1) {
    const relative = files[index].path
    if (relative.startsWith('plugins/') && !/^plugins\/atl-trust-[a-z-]+\.mjs$/.test(relative)) files.splice(index, 1)
  }
  for (const name of ['dsh-plugin.json', 'package.json']) {
    const absolute = path.join(root, name)
    try {
      if (fs.statSync(absolute).isFile()) files.push({ path: name, absolute })
    } catch { /* absent */ }
  }
  return files
}

function texts(sources) {
  return sources.map((file) => {
    let text = ''
    try { text = fs.readFileSync(file.absolute, 'utf8') } catch { text = '' }
    return { path: file.path, text }
  })
}

function scan(sources, regex) {
  const matches = []
  for (const file of texts(sources)) {
    const re = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : regex.flags + 'g')
    let match
    while ((match = re.exec(file.text)) !== null) {
      const line = file.text.slice(0, match.index).split('\n').length
      matches.push({ path: file.path, line, text: match[0] })
      if (match.index === re.lastIndex) re.lastIndex += 1
    }
  }
  return matches
}

function gitHead(dir) {
  try {
    const head = fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf8').trim()
    if (/^[0-9a-f]{40}$/.test(head)) return head
    const ref = head.replace('ref: ', '')
    return fs.readFileSync(path.join(dir, '.git', ref), 'utf8').trim()
  } catch {
    return null
  }
}

/* --------------------------------------------------------- static rules */

const rule = (type, spec) => ({ type, ...spec })

function requireSources(sources) {
  if (sources.length) return null
  return 'no product surface sources exist yet (plugins/atl-trust-*.mjs, dsh/lib/*.mjs, dsh/web/**); nothing can be asserted'
}

function rulePresent(spec, sources) {
  const missing = requireSources(sources)
  if (missing) return { ok: false, blocked: missing }
  const matches = scan(sources, spec.re)
  if (matches.length === 0) return { ok: false, detail: 'expected ' + spec.note + ' (' + spec.re + '), found none' }
  return { ok: true, detail: spec.note + ' present', matches: matches.slice(0, 3) }
}

function ruleAbsent(spec, sources) {
  const matches = scan(sources, spec.re)
  if (matches.length) {
    return { ok: false, detail: spec.note + ' must be absent but appears at ' + matches.slice(0, 3).map((m) => m.path + ':' + m.line + ' ' + m.text).join('; ') }
  }
  return { ok: true, detail: spec.note + ' absent from ' + sources.length + ' product source files' }
}

function ruleSlots(spec, sources) {
  const missingSources = requireSources(sources)
  if (missingSources) return { ok: false, blocked: missingSources }
  const registrations = new Map()
  for (const match of scan(sources, /(?:conversation|sidebar|plugins|forge)\.[a-z][a-z0-9.-]+/gi)) {
    const key = match.text.toLowerCase()
    if (!registrations.has(key)) registrations.set(key, match)
  }
  const outside = [...registrations.keys()].filter((key) => !ALLOWED_SLOTS.some((slot) => key === slot || key.startsWith(slot + '.')))
  if (outside.length) {
    return { ok: false, detail: 'client registers slots outside the REFERENCES allowlist: ' + outside.join(', ') }
  }
  const forbidden = FORBIDDEN_SLOT_PATTERNS.filter((key) => registrations.has(key.toLowerCase()))
  if (forbidden.length) return { ok: false, detail: 'forbidden host slots referenced: ' + forbidden.join(', ') }
  return { ok: true, detail: registrations.size + ' cited slot references, all inside the allowlist' }
}

function ruleColours(spec, sources) {
  const findings = []
  for (const file of texts(sources)) {
    const lines = file.text.split('\n')
    lines.forEach((line, index) => {
      const hasColour = COLOUR_LITERAL_LONG.test(line) || COLOUR_FUNCTION.test(line) || (COLOUR_LITERAL_SHORT.test(line) && COLOUR_CONTEXT.test(line))
      if (!hasColour) return
      if (line.includes(MARK_EXCEPTION_MARKER)) return
      let marked = false
      for (let back = index - 1; back >= 0 && back >= index - 6; back--) {
        if (lines[back].includes(MARK_EXCEPTION_MARKER)) { marked = true; break }
        if (lines[back].includes('*/')) break
      }
      if (!marked) findings.push(file.path + ':' + (index + 1) + ' ' + line.trim().slice(0, 140))
    })
  }
  if (findings.length) return { ok: false, detail: 'hard-coded colour literal(s) outside the labelled ATL mark exception: ' + findings.slice(0, 5).join(' | ') }
  return { ok: true, detail: 'no hard-coded colour literals outside the labelled ATL mark exception' }
}

function ruleLabelContract() {
  const report = labelContract()
  return { ok: report.ok, detail: report.detail, data: { actual: report.actual, expected: report.expected, labels: report.labels } }
}

function rulePin(spec, ctx) {
  const packagePath = path.join(WORKSPACE_ROOT, ENV_PATHS.alpha3Package)
  const pkg = (() => { try { return JSON.parse(fs.readFileSync(packagePath, 'utf8')) } catch { return null } })()
  const tuiDir = path.join(WORKSPACE_ROOT, ENV_PATHS.tuiCheckout)
  const head = gitHead(tuiDir)
  const problems = []
  if (!pkg) problems.push('pinned alpha.3 package not installed at ' + ENV_PATHS.alpha3Package)
  else if (pkg.version !== PIN.dshVersion) problems.push('installed dsh version ' + pkg.version + ' != ' + PIN.dshVersion)
  if (!head) problems.push('dsh-TUI checkout missing at ' + ENV_PATHS.tuiCheckout)
  else if (!head.startsWith(PIN.tuiCommit.slice(0, 12))) problems.push('dsh-TUI HEAD ' + head + ' != ' + PIN.tuiCommit)
  if (problems.length) return { ok: false, detail: 'pin mismatch: ' + problems.join('; ') }
  return { ok: true, detail: 'pins exact: dsh ' + pkg.version + ', dsh-TUI ' + head.slice(0, 12) }
}

/* --------------------------------------------------------- exec dispatch */

async function execCheck(name, ctx) {
  switch (name) {
    case 'pin': return rulePin({}, ctx)
    case 'labels': return ruleLabelContract()
    default:
      if (name.startsWith('tui.')) {
        const tui = await import('./tui.mjs')
        return tui.runTuiCheck(name.slice(4), ctx)
      }
      if (name.startsWith('engine.')) {
        const engine = await import('./engine-checks.mjs')
        return engine.runEngineCheck(name.slice(7), ctx)
      }
      if (name === 'web') {
        const live = await import('./live.mjs')
        return live.runWebChecks(ctx.row, ctx)
      }
      if (name === 'package') {
        const live = await import('./live.mjs')
        return live.runPackageCheck(ctx)
      }
      return { ok: false, detail: 'unknown executable check: ' + name }
  }
}

/* ---------------------------------------------------------------- registry */

const present = (re, note) => rule('present', { re, note })
const absent = (re, note) => rule('absent', { re, note })

const ROWS = [
  /* R01 */ { ...ROW_CONTRACT[0], static: [present(/conversation\.chat\.turnTail/, 'turnTail registration'), absent(/conversation\.chat\.node/, 'chat.node registration'), present(/data-atl="verdict-line"/, 'one-line verdict data-atl marker'), present(/latestTurnNumber/, 'latest-turn-only gate'), present(/Open trust tab/, 'line links to the Trust tab'), present(/evidence-row/, 'evidence rows (tab card)')] },
  /* R02 */ { ...ROW_CONTRACT[1], static: [present(/No changes · nothing to verify/, 'stopped-turn turnTail line'), absent(/conversation\.chat\.assistant-actions/, 'assistant-actions registration'), present(/data-atl="card-summary"/, 'card summary carrier')] },
  /* R03 */ { ...ROW_CONTRACT[2], static: [present(/data-atl="card-actions"/, 'card action row'), present(/data-atl="open-receipt-button"/, 'Open receipt button'), present(/data-atl="recheck-button"/, 'Recheck button'), present(/'Recheck'/, 'single action label "Recheck"'), present(/data-atl="spinner"/, 'inline progress'), present(/ctx\.jobs|jobs\.start/, 'ctx.jobs start'), present(/--dsw-alias-state-done-primary/, 'accent primary token')] },
  /* R04 */ { ...ROW_CONTRACT[3], static: [present(/ATL gate · /, 'ATL gate chip label'), present(/data-atl="gate-chip"/, 'gate chip marker'), present(/conversation\.input\.left/, 'input.left registration'), absent(/permission-presets|presetOptions|addPreset/, 'permission-picker additions')] },
  /* R05 */ { ...ROW_CONTRACT[4], static: [absent(/permission-presets|presetOptions|addPreset|Read Only \/ Workspace Write/, 'host permission menu additions')] },
  /* R06 */ { ...ROW_CONTRACT[5], static: [present(/data-atl="verify-chip"/, 'verify chip marker'), present(/\/verify/, '/verify command'), present(/conversation\.input\.left/, 'input.left registration')] },
  /* R07 */ { ...ROW_CONTRACT[6], static: [present(/tools\/pre-execute/, 'pre-execute registration'), present(/kind:\s*'ask'|kind:\s*"ask"/, 'ask decision'), present(/displayReason/, 'displayReason')], exec: ['engine.ask'] },
  /* R08 */ { ...ROW_CONTRACT[7], static: [present(/runRecheck|recheck/i, 'automatic recheck'), present(/kind:\s*'allow'|kind:\s*"allow"/, 'allow decision when rung earned')], exec: ['engine.recheck'] },
  /* R09 */ { ...ROW_CONTRACT[8], static: [present(/conversation\.input\.dock/, 'input.dock registration'), present(/--dsw-alias-state-business-primary/, 'business-primary token'), present(/data-atl="recheck-strip"/, 'strip marker')] },
  /* R10 */ { ...ROW_CONTRACT[9], static: [absent(/data-atl="approval-card"/, 'ATL-rendered approval card'), absent(/data-atl="approval-button"/, 'ATL approval buttons'), present(/displayReason/, 'displayReason supplied to host card')] },
  /* R11 */ { ...ROW_CONTRACT[10], static: [absent(/data-atl="approval-key"|approval-keydown/, 'ATL approval key handler')] },
  /* R12 */ { ...ROW_CONTRACT[11], static: [present(/allowed-once/, 'closed-union token allowed-once'), present(/rejected/, 'closed-union token rejected'), present(/cancelled/, 'closed-union token cancelled'), present(/unavailable/, 'closed-union token unavailable'), absent(/'allow-once'|"allow-once"|(?:^|[^w])allow-once(?:[^w]|$)/, 'unauthorised allow-once spelling (PREREG amendment 1: allowed-once)')] },
  /* R13 */ { ...ROW_CONTRACT[12], static: [absent(/Recheck first/i, 'Recheck-first approval option')] },
  /* R14 */ { ...ROW_CONTRACT[13], static: [absent(/#altin|data-atl="altin"|typed[ -]alternative/i, 'typed-alternative instruction field')] },
  /* R15 */ { ...ROW_CONTRACT[14], static: [present(/conversation\.session\.panel\.section/, 'panel section registration'), present(/--dsw-alias-label-secondary/, 'label secondary token')] },
  /* R16 */ { ...ROW_CONTRACT[15], static: [present(/1 gate open|gate open/, 'gate count text'), present(/--dsw-alias-label-tertiary/, 'label tertiary token')] },
  /* R17 */ { ...ROW_CONTRACT[16], static: [present(/conversation\.session\.panel\.indicator/, 'panel indicator registration'), present(/--dsw-alias-state-warn-primary/, 'warn primary token')] },
  /* R18 */ { ...ROW_CONTRACT[17], static: [present(/conversation\.session\.panel\.details/, 'panel details registration'), absent(/Answer in composer/, 'prototype-only hover button'), absent(/Recheck · ~40 s/, 'prototype-only recheck hover button')] },
  /* R19 */ { ...ROW_CONTRACT[18], static: [present(/updateProgress/, 'JobHandle.updateProgress'), present(/atl verify T-002/, 'ATL job label')] },
  /* R20 */ { ...ROW_CONTRACT[19], static: [present(/toast/i, 'toast primitive'), present(/tone/, 'toast tone')] },
  /* R21 */ { ...ROW_CONTRACT[20], static: [present(/sidebar\.session\.row\.leading/, 'session row leading registration')] },
  /* R22 */ { ...ROW_CONTRACT[21], static: [present(/commands\.register/, 'ctx.commands.register'), present(/\/trust/, '/trust command'), present(/\/gates/, '/gates command'), present(/--dsw-alias-menu-icon/, 'menu icon token')] },
  /* R23 */ { ...ROW_CONTRACT[22], static: [present(/conversation\.chat\.commandview/, 'commandview registration')] },
  /* R24 */ { ...ROW_CONTRACT[23], static: [present(/sidebar\.right\.pane\.tab/, 'right pane tab registration'), present(/SidebarRightTabRegistry|sidebarRightTabs/, 'SidebarRightTabRegistry'), present(/--dsw-alias-bg-layer-1/, 'bg layer 1 token')] },
  /* R25 */ { ...ROW_CONTRACT[24], static: [present(/plugins\.bundle\.config/, 'plugins.bundle.config registration'), present(/stretch/, 'stretch-labelled toggle'), present(/--dsw-alias-bg-layer-2/, 'bg layer 2 token')] },
  /* R26 */ { ...ROW_CONTRACT[25], static: [absent(/forge\.change-request\.card\.actions/, 'forge change-request registration'), absent(/Merge lock/i, 'merge lock UI')] },
  /* R27 */ { ...ROW_CONTRACT[26], static: [absent(/forge\.diff\.line\.annotation/, 'forge diff annotation registration'), absent(/Diff evidence pins/i, 'diff evidence pins UI')] },
  /* R28 */ { ...ROW_CONTRACT[27], static: [absent(/forge\.changes\.toolbar/, 'forge toolbar registration'), absent(/Lens · Trust/i, 'Lens toolbar UI')] },
  /* R29 */ { ...ROW_CONTRACT[28], static: [], exec: ['tui.renderer'] },
  /* R30 */ { ...ROW_CONTRACT[29], static: [absent(/tuiDialogs\s*[.(]|registerApproval\s*\(/, 'ATL-owned TUI approval registration')], exec: ['tui.approval'] },
  /* R31 */ { ...ROW_CONTRACT[30], static: [], exec: ['tui.field'] },
  /* R32 */ { ...ROW_CONTRACT[31], static: [], exec: ['tui.status'] },
  /* R33 */ { ...ROW_CONTRACT[32], static: [], exec: ['tui.scene'] },
  /* R34 */ { ...ROW_CONTRACT[33], static: [], exec: ['tui.verify'] },
  /* R35 */ { ...ROW_CONTRACT[34], static: [absent(/shared web\s*\+\s*TUI|cross-client gate|stretch badge/i, 'shared web+TUI claim')] },
  /* R36 */ { ...ROW_CONTRACT[35], static: [present(/--dsw-alias-state-done-primary/, 'ATL accent token'), rule('colours', {})] },
  /* R37 */ { ...ROW_CONTRACT[36], static: [rule('slots', {}), absent(/document\.getElementById|querySelector\('body|monkey[- ]patch/i, 'private DOM access / monkey-patching'), absent(/document\.body\.(appendChild|append|prepend|insertBefore)|document\.documentElement\.appendChild|createPortal\([\s\S]{0,80}?,\s*document\.body/, 'ATL node rendered outside a cited slot root (direct document/body mount)')] },
  /* R38 */ { ...ROW_CONTRACT[37], static: [absent(/Prototype only/i, 'prototype-only control'), absent(/recheck Pass\/Fail/i, 'recheck Pass/Fail switch')] },
]

/**
 * Web rows are asserted through the P3 selector contract (dsh/web/selectors.mjs)
 * by the executable "web" check instead of fragile prose greps. The selector
 * map is product-owned and exported precisely for this registry.
 */
const WEB_ROWS = new Set(['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R09', 'R10', 'R11', 'R12', 'R13', 'R14', 'R15', 'R16', 'R17', 'R18', 'R19', 'R20', 'R21', 'R22', 'R23', 'R24', 'R25', 'R26', 'R27', 'R28', 'R35', 'R36', 'R37', 'R38'])
const ROW_OVERRIDES = Object.fromEntries([...WEB_ROWS].map((row) => [row, {
  // R01 also carries the amended five-question contract (amendment 3).
  static: row === 'R36' ? [rule('colours', {})]
    : row === 'R37' ? [absent(/document\.getElementById|querySelector\('body|monkey[- ]patch|document\.body\.(appendChild|append|prepend|insertBefore)|document\.documentElement\.appendChild|createPortal\([\s\S]{0,80}?,\s*document\.body/, 'ATL node rendered outside a cited slot root (direct document/body mount or monkey-patching)')]
      : [],
  exec: row === 'R01' ? ['web', 'labels'] : row === 'R07' ? ['engine.ask', 'package'] : ['web'],
}]))
const RESOLVED_ROWS = ROWS.map((entry) => ({ ...entry, ...(ROW_OVERRIDES[entry.row] || {}) }))

export const REGISTRY = Object.freeze(RESOLVED_ROWS)

/**
 * Product files a row cannot be checked without. When one is missing the row is
 * BLOCKED (PREREG §6: "A row that cannot be checked executably is BLOCKED — not
 * skipped"), never FAIL and never PASS. This keeps a missing builder phase
 * distinguishable from a wrong implementation.
 */
export const NEEDS = Object.freeze({
  R01: ['plugins/atl-trust-client.mjs', 'dsh/web/selectors.mjs'], R02: ['plugins/atl-trust-client.mjs', 'dsh/web/selectors.mjs'],
  R03: ['plugins/atl-trust-client.mjs'], R04: ['plugins/atl-trust-client.mjs'],
  R05: ['plugins/atl-trust-client.mjs'], R06: ['plugins/atl-trust-client.mjs'],
  R07: ['dsh/lib/engine.mjs', 'plugins/atl-trust-host.mjs'], R08: ['dsh/lib/engine.mjs', 'plugins/atl-trust-host.mjs'],
  R09: ['plugins/atl-trust-client.mjs'], R10: ['plugins/atl-trust-client.mjs'],
  R11: ['plugins/atl-trust-client.mjs'], R12: ['plugins/atl-trust-host.mjs', 'plugins/atl-trust-client.mjs'],
  R13: ['plugins/atl-trust-client.mjs', 'plugins/atl-trust-tui.mjs'],
  R14: ['plugins/atl-trust-client.mjs', 'plugins/atl-trust-tui.mjs'],
  R15: ['plugins/atl-trust-client.mjs'], R16: ['plugins/atl-trust-client.mjs'],
  R17: ['plugins/atl-trust-client.mjs'], R18: ['plugins/atl-trust-client.mjs'],
  R19: ['plugins/atl-trust-client.mjs'], R20: ['plugins/atl-trust-client.mjs'],
  R21: ['plugins/atl-trust-client.mjs'], R22: ['plugins/atl-trust-client.mjs'],
  R23: ['plugins/atl-trust-client.mjs'], R24: ['plugins/atl-trust-client.mjs'],
  R25: ['plugins/atl-trust-client.mjs'],
  R26: ['plugins/atl-trust-client.mjs'], R27: ['plugins/atl-trust-client.mjs'],
  R28: ['plugins/atl-trust-client.mjs'],
  R29: ['plugins/atl-trust-tui.mjs', 'dsh/lib/store.mjs'],
  R30: ['plugins/atl-trust-tui.mjs'],
  R31: ['plugins/atl-trust-tui.mjs', 'dsh/lib/store.mjs'],
  R32: ['plugins/atl-trust-tui.mjs', 'dsh/lib/store.mjs'],
  R33: ['plugins/atl-trust-tui.mjs', 'dsh/lib/store.mjs'],
  R34: ['plugins/atl-trust-tui.mjs'],
  R35: ['plugins/atl-trust-client.mjs', 'plugins/atl-trust-tui.mjs'],
  R36: ['plugins/atl-trust-client.mjs'],
  R37: ['plugins/atl-trust-client.mjs'],
  R38: ['plugins/atl-trust-client.mjs', 'plugins/atl-trust-tui.mjs'],
})

const needsProblems = (root, row) => (NEEDS[row] || [])
  .filter((relative) => !(() => { try { return fs.statSync(path.join(root, relative)).isFile() } catch { return false } })())
  .map((relative) => 'missing product file ' + relative)

/* ------------------------------------------------------------- validation */

/** Bijection validation against the parsed REFERENCES.md rows. */
export function validateRegistry(referenceRows) {
  const errors = []
  if (!Array.isArray(referenceRows) || referenceRows.length !== PIN.rows) {
    errors.push('REFERENCES.md parsed ' + (Array.isArray(referenceRows) ? referenceRows.length : 0) + ' product rows; exactly ' + PIN.rows + ' required')
  }
  const seen = new Set()
  for (const entry of REGISTRY) {
    if (seen.has(entry.row)) errors.push('duplicate check for ' + entry.row)
    seen.add(entry.row)
  }
  const expectedIds = Array.from({ length: PIN.rows }, (_, index) => 'R' + String(index + 1).padStart(2, '0'))
  for (const id of expectedIds) if (!seen.has(id)) errors.push('row ' + id + ' has no registered check')
  for (const entry of REGISTRY) if (!expectedIds.includes(entry.row)) errors.push('orphan check with no row: ' + entry.row)
  if (Array.isArray(referenceRows)) {
    for (const reference of referenceRows) {
      const entry = REGISTRY.find((candidate) => candidate.row === reference.id)
      if (!entry) { errors.push('unmapped row ' + reference.id); continue }
      if (norm(entry.element) !== norm(reference.element)) {
        errors.push(reference.id + ' element text mismatch: registry ' + JSON.stringify(entry.element) + ' vs REFERENCES.md ' + JSON.stringify(reference.element))
      }
      if (reference.verdict && normVerdict(entry.verdict) !== normVerdict(reference.verdict)) {
        errors.push(reference.id + ' verdict mismatch: registry ' + entry.verdict + ' vs REFERENCES.md ' + reference.verdict)
      }
    }
  }
  const absentRows = REGISTRY.filter((entry) => entry.absent).map((entry) => entry.row)
  const expectedAbsent = ['R13', 'R14', 'R26', 'R27', 'R28', 'R35', 'R38']
  for (const row of expectedAbsent) if (!absentRows.includes(row)) errors.push(row + ' must be an ABSENT row')
  for (const row of absentRows) if (!expectedAbsent.includes(row)) errors.push(row + ' is absent but PREREG does not pre-register it as an absence row')
  return { ok: errors.length === 0, errors, rows: referenceRows, absentRows, checks: REGISTRY.length }
}

/* ---------------------------------------------------------------- running */

function combine(ruleResults) {
  const blocked = ruleResults.filter((result) => result.blocked)
  if (blocked.length) return { ok: false, blocked: blocked.map((result) => result.blocked).join('; '), details: ruleResults }
  const failing = ruleResults.filter((result) => !result.ok)
  if (failing.length) return { ok: false, details: ruleResults }
  return { ok: true, details: ruleResults }
}

/** Run the static half of one row's checks. Never throws; fail closed. */
export async function runStatic(rowId, ctx = {}) {
  const entry = REGISTRY.find((candidate) => candidate.row === rowId)
  if (!entry) return { row: rowId, verdict: 'FAIL', ok: false, detail: 'no registered check for ' + rowId }
  const root = ctx.fixtureRoot || REPO_ROOT
  const sources = ctx.sources || loadProductSources(root)
  const missing = needsProblems(root, rowId)
  if (missing.length) {
    return { row: rowId, element: entry.element, kind: entry.kind, absent: entry.absent, verdict: 'BLOCKED', ok: false, blocked: missing.join('; '), detail: missing.join('; '), details: [] }
  }
  const results = []
  try {
    for (const spec of entry.static || []) {
      let outcome
      if (spec.type === 'present') outcome = rulePresent(spec, sources)
      else if (spec.type === 'absent') outcome = ruleAbsent(spec, sources)
      else if (spec.type === 'slots') outcome = ruleSlots(spec, sources)
      else if (spec.type === 'colours') outcome = ruleColours(spec, sources)
      else outcome = { ok: false, detail: 'unknown rule type ' + spec.type }
      results.push({ rule: spec.type + (spec.note ? ':' + spec.note : ''), ...outcome })
    }
    for (const name of entry.exec || []) {
      const outcome = await execCheck(name, { ...ctx, row: rowId, root, sources, repoRoot: REPO_ROOT })
      results.push({ rule: 'exec:' + name, ...outcome })
    }
  } catch (error) {
    return { row: rowId, element: entry.element, verdict: 'FAIL', ok: false, detail: 'check crashed: ' + (error && error.message ? error.message : String(error)), details: results }
  }
  const combined = combine(results)
  const verdict = combined.ok ? (entry.absent ? 'ABSENT-OK' : 'PASS') : combined.blocked ? 'BLOCKED' : 'FAIL'
  return {
    row: rowId,
    element: entry.element,
    kind: entry.kind,
    absent: entry.absent,
    verdict,
    ok: combined.ok,
    blocked: combined.blocked,
    detail: combined.ok
      ? (entry.absent ? 'absent as pre-registered' : 'static assertions hold')
      : combined.blocked || combined.details.filter((result) => !result.ok).slice(0, 3).map((result) => result.rule + ': ' + result.detail).join(' | '),
    details: combined.details,
  }
}

/** Run every statically runnable row (used by --static-only and break tests). */
export async function runStaticAll(ctx = {}) {
  const rows = []
  for (const entry of REGISTRY) rows.push(await runStatic(entry.row, ctx))
  return rows
}

export { LABELS, LABEL_TEXT }
