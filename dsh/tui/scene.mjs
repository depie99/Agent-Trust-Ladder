/**
 * ATL /trust scene - pure, framework-free line builder (REFERENCES R33).
 *
 * The scene descriptor is registered through tuiScenes:
 *   TuiSceneDescriptor { id, title?, component }  (scenes.ts:43-49)
 *   TuiSceneProps      { React, ui, channel, close } (scenes.ts:32-41)
 * Esc/q closes because the scene component owns its keyboard: the pin's own
 * example calls ui.useInput and then props.close() (plugin-admission-and-
 * development.md:895-905, "Esc/q ... implemented by the scene itself").
 *
 * This module only builds plain text lines; the React component lives in
 * plugins/atl-trust-tui.mjs (which uses the injected host React, never a
 * bundled copy).
 */
import { clampCells, GLYPHS, MAX_LINE_CELLS, RULE_CHAR, snapshotHealthy } from './render.mjs'

export const SCENE_ID = 'atl-trust'
export const SCENE_TITLE = 'Trust'
export const SCENE_CLOSE_HINT = 'Esc / q closes · /verify runs the ATL recheck'
const RULE = RULE_CHAR.repeat(64)

function scalar(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** Esc/q is the dismiss gesture (input for letter keys, key.escape for Esc). */
export function shouldClose(input, key) {
  if (key && (key.escape === true || key.name === 'escape' || key.name === 'esc')) return true
  return input === 'q' || input === 'Q'
}

function levelLabel(level, row) {
  const base = 'L' + level
  const name = scalar(row && row.label)
  if (!name || name === base) return base
  return name.startsWith(base) ? name : base + '  ' + name
}

function ladderRows(snapshot) {
  const rung = snapshot.rung && typeof snapshot.rung === 'object' ? snapshot.rung : {}
  const earned = Number.isFinite(rung.level) ? rung.level : null
  const declared = Array.isArray(snapshot.trustTab && snapshot.trustTab.ladder) ? snapshot.trustTab.ladder : []
  const rows = declared.length > 0
    ? declared.filter((row) => row && Number.isFinite(row.level))
    : [7, 6, 5, 4, 3, 2, 1, 0].map((level) => ({ level }))
  return rows
    .slice()
    .sort((left, right) => right.level - left.level)
    .map((row) => {
      const level = row.level
      let glyph = GLYPHS.missing
      if (earned !== null && level === earned) glyph = GLYPHS.stale
      else if (earned !== null && level < earned) glyph = GLYPHS.ok
      const here = earned !== null && level === earned ? '  earned here' : ''
      const why = scalar(row.why)
      const detail = why && level === earned ? ' · ' + why : ''
      return '  ' + glyph + ' ' + levelLabel(level, row) + here + detail
    })
}

/**
 * Render the /trust ladder view from the shared store. Plain text only; the
 * component paints these lines with the host UI kit (no colour literals).
 */
export function sceneLines(snapshot) {
  if (!snapshotHealthy(snapshot)) {
    return [
      'ATL trust ladder',
      '  Trust evidence is unavailable for this session.',
      '  ' + SCENE_CLOSE_HINT,
    ]
  }
  const rung = snapshot.rung && typeof snapshot.rung === 'object' ? snapshot.rung : {}
  const rungLabel = scalar(rung.label) || 'L?'
  const boundBy = scalar(rung.boundBy)
  const sessionId = scalar(snapshot.sessionId)
  const lines = []
  lines.push('  ATL trust ladder')
  lines.push('  rung ' + rungLabel + (boundBy ? ' · bound by ' + boundBy : '') + (sessionId ? ' · session ' + sessionId : ''))
  lines.push(RULE)
  for (const row of ladderRows(snapshot)) lines.push(row)
  lines.push(RULE)
  const verdict = snapshot.verdict && typeof snapshot.verdict === 'object' ? snapshot.verdict : undefined
  if (verdict) {
    const state = scalar(verdict.status) || 'unverified'
    const hash = scalar(verdict.treeHash)
    const itemId = scalar(verdict.itemId) || 'item'
    lines.push('  ' + itemId + '  ' + state + (hash ? ' · ' + hash : ''))
  }
  const trustTab = snapshot.trustTab && typeof snapshot.trustTab === 'object' ? snapshot.trustTab : undefined
  if (trustTab && Array.isArray(trustTab.whyNot)) {
    for (const why of trustTab.whyNot.slice(0, 3)) {
      const text = scalar(why && typeof why === 'object' && why.text ? why.text : why)
      if (text) lines.push('  why not: ' + text)
    }
  }
  if (trustTab && Array.isArray(trustTab.receipts)) {
    const okCount = trustTab.receipts.filter((receipt) => receipt && receipt.ok === true).length
    lines.push('  receipts ' + okCount + '/' + trustTab.receipts.length + ' verified')
  }
  lines.push('  ' + SCENE_CLOSE_HINT)
  return lines.slice(0, 100).map((line) => clampCells(line, MAX_LINE_CELLS))
}
