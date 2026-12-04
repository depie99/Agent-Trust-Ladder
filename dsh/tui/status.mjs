/**
 * ATL TUI footer field + status line - pure, framework-free (REFERENCES R31/R32).
 *
 * Consumer contract from dsh-TUI @ 86b83c1dd40a26f4980cebb5f2320b842fca0290:
 * - src/dsh-adapter/status.ts:543-548  setField(key, text, options?, identity?)
 * - src/dsh-adapter/status.ts:143-158  options: slot / tone / maxCells (default 16, hard cap 32)
 * - src/dsh-adapter/status.ts:134-138  tone is exactly dim | accent | success | warning | error
 * - src/dsh-adapter/status.ts:421      set(key, text, identity?)
 *
 * One tone per field, text is plain (no ANSI, no colour literals). The field is
 * clipped here to 16 cells and the host clips again: never exceed the budget.
 * The status line has no tone argument on the pin - the host paints it subtle.
 */
import { clampCells, countGlyph, countPassed, GLYPHS, snapshotHealthy } from './render.mjs'

export const FIELD_KEY = 'atl'
export const STATUS_KEY = 'atl'
export const FIELD_MAX_CELLS = 16
export const FIELD_SLOT = 'right-tail'
export const STATUS_MAX_CELLS = 200

export const FIELD_TONES = Object.freeze(['dim', 'accent', 'success', 'warning', 'error'])
export const STATUS_TONES = Object.freeze(['dim', 'accent', 'success', 'warning', 'error'])

function scalar(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function percentOf(recheck) {
  if (!recheck || typeof recheck !== 'object') return null
  if (!Number.isFinite(recheck.percent)) return null
  return Math.max(0, Math.min(100, Math.round(recheck.percent)))
}

function itemIdOf(snapshot) {
  return scalar(snapshot?.verdict?.itemId) || scalar(snapshot?.recheck?.itemId) || 'T-002'
}

function rungLabelOf(snapshot) {
  return scalar(snapshot?.rung?.label) || 'L?'
}

/**
 * The footer field model, mirroring the prototype's seeded states:
 *   recheck running  -> ATL L2 ◐ T-002 42%   (accent)
 *   verdict 4/5      -> ATL L2 ◐ 4/5         (warning)   <- seeded state
 *   verdict 5/5      -> ATL L2 ✓ 5/5         (success)
 *   gate open only   -> ATL L2 ◐ gate        (accent)
 *   failed receipt   -> ATL L2 ✕ T-002 failed (error)
 *   verified receipt -> ATL L2 ✓             (success)
 * R31/R32 assert the same seeded snapshot, so the verdict wins over an open
 * gate (recorded as a deliberate deviation from app.html field() ordering).
 */
export function fieldModel(snapshot) {
  if (!snapshotHealthy(snapshot)) return undefined
  const label = rungLabelOf(snapshot)
  const itemId = itemIdOf(snapshot)
  const recheck = snapshot.recheck && typeof snapshot.recheck === 'object' ? snapshot.recheck : undefined
  let text
  let tone
  if (recheck && recheck.running === true) {
    const percent = percentOf(recheck)
    text = 'ATL ' + label + ' ' + GLYPHS.stale + ' ' + itemId + (percent === null ? '' : ' ' + percent + '%')
    tone = 'accent'
  } else if (snapshot.verdict && typeof snapshot.verdict === 'object') {
    const counts = countPassed(snapshot)
    if (counts.total > 0 && counts.passed >= counts.total) {
      text = 'ATL ' + label + ' ' + GLYPHS.ok + ' ' + counts.passed + '/' + counts.total
      tone = 'success'
    } else if (counts.passed > 0) {
      text = 'ATL ' + label + ' ' + GLYPHS.stale + ' ' + counts.passed + '/' + counts.total
      tone = 'warning'
    } else {
      text = 'ATL ' + label + ' ' + countGlyph(counts.passed, counts.total, counts.failed) + ' ' + counts.passed + '/' + counts.total
      tone = 'error'
    }
  } else {
    const gates = Array.isArray(snapshot.gates) ? snapshot.gates.length : 0
    const receiptStatus = scalar(snapshot.receipt && snapshot.receipt.status) || scalar(snapshot.receipt && snapshot.receipt.ok)
    if (gates > 0) {
      text = 'ATL ' + label + ' ' + GLYPHS.stale + ' gate'
      tone = 'accent'
    } else if (receiptStatus === 'failed' || receiptStatus === 'false') {
      text = 'ATL ' + label + ' ' + GLYPHS.failed + ' ' + itemId + ' failed'
      tone = 'error'
    } else if (receiptStatus === 'verified' || receiptStatus === 'true') {
      text = 'ATL ' + label + ' ' + GLYPHS.ok
      tone = 'success'
    } else if (receiptStatus === 'stale') {
      text = 'ATL ' + label + ' ' + GLYPHS.stale + ' ' + itemId + ' stale'
      tone = 'warning'
    } else {
      text = 'ATL ' + label + ' ' + GLYPHS.missing
      tone = 'dim'
    }
  }
  return {
    key: FIELD_KEY,
    text: clampCells(text, FIELD_MAX_CELLS),
    tone,
    slot: FIELD_SLOT,
    maxCells: FIELD_MAX_CELLS,
  }
}

/**
 * Failed/stale evidence counts for the status line (D2/R32, PREREG amendment 2).
 *
 * The store's question rows are only "ok" | "stale" | "missing": a failed
 * recheck flips verdict.status to "failed" while the five evidence rows stay
 * ok/stale (dsh/lib/store.mjs statusFor: a recheck-end ok:false newer than the
 * newest evidence => "failed"). The status line therefore reads the real
 * sources instead of only question statuses:
 *   - question statuses (failed/stale evidence rows),
 *   - per-item receipt rows in trustTab.receipts ({status:"failed"|"stale"}),
 *   - verdict.status itself (a failed/stale recheck => at least one item).
 * "failed N" wins over "stale N" when both are present (lead directive D2).
 */
export function statusSegments(snapshot) {
  const counts = countPassed(snapshot)
  const verdict = snapshot && snapshot.verdict && typeof snapshot.verdict === 'object' ? snapshot.verdict : {}
  const trustTab = snapshot && snapshot.trustTab && typeof snapshot.trustTab === 'object' ? snapshot.trustTab : {}
  const receipts = Array.isArray(trustTab.receipts) ? trustTab.receipts : []
  const receiptCount = (wanted) => receipts.filter((receipt) => receipt && String(receipt.status || '').toLowerCase() === wanted).length
  let failed = Math.max(counts.failed, receiptCount('failed'))
  let stale = Math.max(counts.stale, receiptCount('stale'))
  const verdictStatus = String(verdict.status || '').toLowerCase()
  if (verdictStatus === 'failed' && failed === 0) failed = 1
  if (verdictStatus === 'stale' && stale === 0) stale = 1
  return { failed, stale }
}

/**
 * The keyed status line above the prompt: "atl: L2 · 1 gate · failed 1".
 * Failed evidence emits "failed N"; with no failure but stale evidence it
 * emits "stale N"; with neither the line stays "atl: L2 · 1 gate".
 * Returns undefined when the snapshot is unhealthy so the line stays hidden.
 */
export function statusLineText(snapshot) {
  if (!snapshotHealthy(snapshot)) return undefined
  const parts = ['atl: ' + rungLabelOf(snapshot)]
  const gates = Array.isArray(snapshot.gates) ? snapshot.gates.length : 0
  if (gates > 0) parts.push(gates + ' gate' + (gates === 1 ? '' : 's'))
  const segments = statusSegments(snapshot)
  if (segments.failed > 0) parts.push('failed ' + segments.failed)
  else if (segments.stale > 0) parts.push('stale ' + segments.stale)
  const recheck = snapshot.recheck && typeof snapshot.recheck === 'object' ? snapshot.recheck : undefined
  const percent = percentOf(recheck)
  if (recheck && recheck.running === true && percent !== null) parts.push('verifying ' + percent + '%')
  return clampCells(parts.join(' · '), STATUS_MAX_CELLS)
}

export function statusModel(snapshot) {
  const text = statusLineText(snapshot)
  if (!text) return undefined
  return { key: STATUS_KEY, text }
}
