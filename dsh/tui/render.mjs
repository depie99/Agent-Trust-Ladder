/**
 * ATL TUI verdict block - pure, framework-free (REFERENCES R29).
 *
 * Input: the frozen computeSnapshot projection from dsh/lib/store.mjs.
 * Output: { title, lines } for ctx.tuiRenderers.register('atl/verdict', fn).
 *
 * Hard rules from dsh-TUI @ 86b83c1dd40a26f4980cebb5f2320b842fca0290:
 * - src/dsh-adapter/renderers.ts:36-41  result shape { title?, lines }
 * - src/dsh-adapter/renderers.ts:68-70  caps: 100 lines / 400 cells per line / 120 cells title
 * - src/dsh-adapter/renderers.ts:52     type grammar: one slash, kebab case
 * - renderers are plain text only: no ANSI, no React, no colour. The only
 *   status glyphs are the fixed set CHECK STALE MISSING FAIL.
 * - returning undefined means "do not render this entry" (fail quiet).
 */
export const RENDERER_TYPE = 'atl/verdict'
export const MAX_LINES = 100
export const MAX_LINE_CELLS = 400
export const MAX_TITLE_CELLS = 120
export const RULE_CHAR = '─'
export const EVIDENCE_ROWS = 5

export const GLYPHS = Object.freeze({
  ok: '✓',
  stale: '◐',
  missing: '○',
  failed: '✕',
})
export const GLYPH_CHARS = Object.freeze([GLYPHS.ok, GLYPHS.stale, GLYPHS.missing, GLYPHS.failed])

const RULE = RULE_CHAR.repeat(64)
const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1FAFF}]/u
const ZERO_WIDTH = /[\u0300-\u036F\u200B-\u200F\uFE00-\uFE0F]/u

function scalar(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function charCells(ch) {
  if (ZERO_WIDTH.test(ch)) return 0
  return WIDE.test(ch) ? 2 : 1
}

/** Terminal cell width of a plain string (no ANSI is ever present). */
export function cellWidth(text) {
  let width = 0
  for (const ch of String(text ?? '')) width += charCells(ch)
  return width
}

/** Clip a string to a cell budget, marking truncation with one ellipsis cell. */
export function clipCells(text, maxCells) {
  const value = String(text ?? '')
  if (cellWidth(value) <= maxCells) return value
  let out = ''
  let width = 0
  const budget = Math.max(0, maxCells - 1)
  for (const ch of value) {
    const cells = charCells(ch)
    if (width + cells > budget) break
    out += ch
    width += cells
  }
  return out + '…'
}

export function clampCells(text, maxCells) {
  return clipCells(text, maxCells)
}

export function padCells(text, width) {
  const value = String(text ?? '')
  const cells = cellWidth(value)
  return cells >= width ? clipCells(value, width) : value + ' '.repeat(width - cells)
}

/** Fail-quiet gate: only a real, healthy snapshot may produce a surface. */
export function snapshotHealthy(snapshot) {
  return Boolean(snapshot && typeof snapshot === 'object' && snapshot.healthy !== false)
}

/** Question/row status maps onto exactly one of the four allowed glyphs. */
export function questionGlyph(status) {
  const value = String(status ?? '').toLowerCase()
  if (value === 'ok' || value === 'verified' || value === 'pass') return GLYPHS.ok
  if (value === 'stale') return GLYPHS.stale
  if (value === 'failed' || value === 'fail') return GLYPHS.failed
  return GLYPHS.missing
}

/** Field/badge glyph for a passed/total pair (seeded state 4/5 renders ◐). */
export function countGlyph(passed, total, failed) {
  if (total > 0 && passed >= total) return GLYPHS.ok
  if (passed > 0) return GLYPHS.stale
  if (total > 0 && failed > 0) return GLYPHS.failed
  return GLYPHS.missing
}

/** Counts derived from the store questions, with the verdict block authoritative. */
export function countPassed(snapshot) {
  const questions = Array.isArray(snapshot?.questions) ? snapshot.questions : []
  const ok = questions.filter((q) => q && (q.status === 'ok' || q.status === 'verified')).length
  const stale = questions.filter((q) => q && q.status === 'stale').length
  const failed = questions.filter((q) => q && q.status === 'failed').length
  const verdict = snapshot?.verdict && typeof snapshot.verdict === 'object' ? snapshot.verdict : {}
  const total = Number.isFinite(verdict.total) ? verdict.total : (questions.length || EVIDENCE_ROWS)
  const passed = Number.isFinite(verdict.passed) ? verdict.passed : ok
  return { passed, total, ok, stale, failed }
}

function evidenceRows(snapshot) {
  const questions = Array.isArray(snapshot?.questions) ? snapshot.questions : []
  const rows = []
  for (let index = 0; index < EVIDENCE_ROWS; index += 1) {
    const question = questions[index]
    if (!question || typeof question !== 'object') {
      rows.push({ glyph: GLYPHS.missing, label: '—', answer: '', facts: '' })
      continue
    }
    const facts = Array.isArray(question.facts)
      ? question.facts.filter((fact) => typeof fact === 'string' && fact !== '').join(' · ')
      : (scalar(question.facts) || '')
    rows.push({
      glyph: questionGlyph(question.status),
      label: scalar(question.label) || scalar(question.key) || '—',
      answer: scalar(question.answer) || '',
      facts,
    })
  }
  return rows
}

function formatRow(row) {
  const line = '  ' + row.glyph + ' ' + padCells(row.label, 21) + padCells(clipCells(row.answer, 60), 60) + ' ' + clipCells(row.facts, 44)
  return line.replace(/\s+$/u, '')
}

function footerText(counts, itemId) {
  let text = '  ' + counts.passed + ' of ' + counts.total + ' verified'
  if (counts.stale > 0) text += ' · stale ' + counts.stale
  if (counts.failed > 0) text += ' · failed ' + counts.failed
  if (counts.passed < counts.total) text += ' · next: /verify ' + itemId
  return text
}

/**
 * Render the ATL verdict block: host notice title row + 5 evidence rows + footer.
 * Returns undefined when the store is missing, unhealthy or malformed.
 */
export function renderVerdict(snapshot) {
  if (!snapshotHealthy(snapshot)) return undefined
  const counts = countPassed(snapshot)
  const verdict = snapshot.verdict && typeof snapshot.verdict === 'object' ? snapshot.verdict : {}
  const itemId = scalar(verdict.itemId) || scalar(snapshot.itemId) || 'ATL'
  const rungLabel = scalar(snapshot.rung && snapshot.rung.label) || 'L?'
  const lines = [RULE]
  for (const row of evidenceRows(snapshot)) lines.push(clampCells(formatRow(row), MAX_LINE_CELLS))
  lines.push(RULE)
  lines.push(clampCells(footerText(counts, itemId), MAX_LINE_CELLS))
  const title = 'ATL verdict  ' + itemId + ' · ' + rungLabel + ' · ' + counts.passed + '/' + counts.total + ' verified'
  return {
    title: clampCells(title, MAX_TITLE_CELLS),
    lines: lines.slice(0, MAX_LINES),
  }
}

/**
 * Bind the pure renderer to a snapshot source. The renderer deliberately
 * ignores its session-event payload: the shared store is the only data source
 * (no mock data), and a renderer that cannot read it renders nothing.
 */
export function makeRenderer(readSnapshot) {
  return function atlVerdictRenderer() {
    let snapshot
    try {
      snapshot = typeof readSnapshot === 'function' ? readSnapshot() : undefined
    } catch {
      return undefined
    }
    try {
      return renderVerdict(snapshot)
    } catch {
      return undefined
    }
  }
}
