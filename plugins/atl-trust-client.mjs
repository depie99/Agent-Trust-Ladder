// ATL DSH web client bundle: chat turn verdict, approval detail, session panel section, settings card.
/**
 * ATL web client plugin (P3) — the DSH 0.2.3-alpha.3 public slot surface.
 *
 * Contract: research/run-2026-12-04/API-WEB.md §1-§3, SPEC-APP.md §1, and the
 * frozen row map in ARCHITECTURE.md. Every surface is driven by ONE source:
 * GET /api/atl/trust/snapshot (host route, P2). No mock data lives here; when
 * that route fails or the snapshot is not healthy every surface renders null
 * (fail quiet, host approval untouched).
 *
 * Colour discipline (R36): every colour comes from the token-only table in
 * dsh/web/styles.mjs. No component in this file spells a colour.
 */
import React from 'react';
import { installAtlStyles } from '../dsh/web/styles.mjs';
import { turnFinishedCleanly } from '../dsh/web/turn.mjs';

const h = React.createElement;
const { useEffect, useRef, useState } = React;

export const name = '@depie99/atl-trust-dsh';
export const inject = ['slots', 'sidebarRightTabs', 'sidebarRight'];

/** Package name doubled as the bundle id and the plugins.bundle.config key. */
const PACKAGE = '@depie99/atl-trust-dsh';
/** Right-pane tab identity (R24). */
const TRUST_TAB_ID = PACKAGE + '/trust';
const TRUST_TAB_KIND = 'atl-trust';
/** Session-panel section identity (R15-R18). */
const SECTION_ID = 'atl-trust';
/** Poll interval for the single snapshot route. */
const POLL_MS = 1000;

/**
 * Amendment 3 (lead, 2026-12-04): the five evidence questions, in order.
 * boundary-contracts is intentionally NOT a sixth row.
 */
const EVIDENCE_QUESTIONS = [
  'What changed?',
  'Why?',
  'What could break?',
  'Downstream impact?',
  'Objective achieved?',
];

/** Rung names L0-L7 (SPEC-APP §2 exact copy). */
const RUNG_NAMES = [
  'Assist',
  'Safe implementer',
  'Feedback loop',
  'Behavior verifier',
  'Bounded investigator',
  'Coordinated delivery',
  'Bounded automation',
  'Selective autonomy',
];

/** Status glyph per evidence-question status (plain glyphs, no colour literal). */
const STATUS_GLYPH = { ok: '\u2713', stale: '\u25D0', failed: '\u2715', missing: '\u25CB' };
/** One authored icon family for the four evidence states (12px, 1.6 stroke). */
function statusIcon(status) {
  const svg = { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
  if (status === 'ok') return h('svg', svg, h('path', { d: 'M2.6 6.4 4.8 8.6 9.4 3.7' }));
  if (status === 'failed') return h('svg', svg, h('path', { d: 'M3.4 3.4l5.2 5.2M8.6 3.4 3.4 8.6' }));
  if (status === 'stale') {
    return h('svg', svg,
      h('circle', { cx: 6, cy: 6, r: 4.2 }),
      h('path', { d: 'M6 1.8a4.2 4.2 0 0 1 0 8.4z', fill: 'currentColor', stroke: 'none' }),
    );
  }
  return h('svg', svg, h('circle', { cx: 6, cy: 6, r: 4.2, 'stroke-dasharray': '1.8 2.2' }));
}

/** The row's disclosure chevron, same stroke as the state icons. */
function chevronIcon() {
  return h('svg', { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, h('path', { d: 'M4.6 2.6 8 6l-3.4 3.4' }));
}

/** The receipt's close control. */
function closeIcon() {
  return h('svg', { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'aria-hidden': 'true' }, h('path', { d: 'M3 3l6 6M9 3 3 9' }));
}

/** Status dot mapping for host StateDot states. */
const STATUS_DOT = { ok: 'done', stale: 'warning', failed: 'error', missing: 'idle' };

/* ------------------------------------------------------------------------- */
/* Snapshot transport: ONE source, polled per session id.                    */
/* ------------------------------------------------------------------------- */

/** sessionId (or '__current__') -> { snapshot: object|null, seq: number } */
const snapshots = new Map();
const watchers = new Map();
let pollTimer = null;
let seqCounter = 0;

function snapshotKey(sessionId) {
  return sessionId || '__current__';
}

function notify(key) {
  const set = watchers.get(key);
  if (!set) return;
  for (const fn of [...set]) {
    try { fn(); } catch { /* a broken subscriber never breaks the poll */ }
  }
}

function endpoint(path) {
  try {
    return new URL(path, document.baseURI).href;
  } catch {
    return path;
  }
}

/** Dev-only fixture id from the URL (?atl=worst or #atl=worst); empty in production. */
function previewDataset() {
  try {
    const search = new URLSearchParams(location.search).get('atl') || '';
    if (search) return search;
    const hash = location.hash && location.hash.length > 1 ? location.hash.slice(1) : '';
    return (hash ? new URLSearchParams(hash).get('atl') : '') || '';
  } catch { return ''; }
}

/**
 * Fetch one snapshot. Any failure — transport, non-2xx, unparseable body,
 * snapshot.healthy === false — stores null so every surface hides (fail quiet).
 * @param {string} key - snapshot cache key.
 */
async function refresh(key) {
  const sessionId = key === '__current__' ? '' : key;
  const query = new URLSearchParams();
  if (sessionId) query.set('session', sessionId);
  const preview = previewDataset();
  if (preview) query.set('preview', preview);
  const url = endpoint('api/atl/trust/snapshot' + (query.toString() ? '?' + query.toString() : ''));
  let snapshot = null;
  try {
    const response = await fetch(url, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
    if (response.ok) {
      const body = await response.json();
      if (body && typeof body === 'object' && body.healthy === true) snapshot = body;
    }
  } catch {
    snapshot = null;
  }
  snapshots.set(key, { snapshot, seq: ++seqCounter });
  notify(key);
}

function ensurePolling() {
  if (pollTimer !== null) return;
  pollTimer = setInterval(() => {
    for (const key of watchers.keys()) {
      if (document.hidden) return;
      void refresh(key);
    }
  }, POLL_MS);
}

function stopPollingIfIdle() {
  if (pollTimer === null || watchers.size > 0) return;
  clearInterval(pollTimer);
  pollTimer = null;
}

/**
 * React hook over one session's snapshot. Subscribes on mount, refreshes
 * immediately, and returns null until a healthy snapshot lands.
 * @param {string|undefined} sessionId - the scoped session.
 * @returns {object|null} the frozen projection or null (fail quiet).
 */
function useSnapshot(sessionId) {
  const key = snapshotKey(sessionId);
  const [, force] = useState(0);
  useEffect(() => {
    let set = watchers.get(key);
    if (!set) { set = new Set(); watchers.set(key, set); }
    // force(n => n + 1), never force(0): a same-value state set would bail out
    // and the surface would keep the first snapshot forever.
    const notify = () => { force((value) => value + 1); };
    set.add(notify);
    ensurePolling();
    void refresh(key);
    return () => {
      set.delete(notify);
      stopPollingIfIdle();
    };
  }, [key]);
  const entry = snapshots.get(key);
  return entry ? entry.snapshot : null;
}

/**
 * POST one ATL action; returns the parsed result (or null). Failures are
 * silent: the host route is the authority and the poll loop carries the
 * resulting state.
 * @param {object} body - { action, ...payload }
 * @returns {Promise<object|null>} parsed body or null.
 */
async function postAction(body) {
  try {
    const response = await fetch(endpoint('api/atl/trust/action'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
    if (!response.ok) return null;
    // NOTE: never name this `body`: the fetch options above read the parameter
    // of the same name, and a block-scoped redeclaration puts it in the TDZ, so
    // the request throws before it is sent (an earlier version did exactly that).
    const result = await response.json();
    // Fetch the resulting snapshot immediately (twice: the job's own first
    // progress tick may land after this response) so the strip/toggle reacts
    // without waiting a full poll interval.
    for (const delay of [250, 900]) {
      setTimeout(() => { for (const key of watchers.keys()) void refresh(key); }, delay);
    }
    return result;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------- */
/* Small pure helpers over the frozen projection.                            */
/* ------------------------------------------------------------------------- */

function rungOf(snapshot) {
  const rung = snapshot?.rung;
  if (!rung || typeof rung !== 'object') return { level: 0, label: 'L0', name: RUNG_NAMES[0], boundBy: 'unknown' };
  const level = Number.isFinite(rung.level) ? rung.level : 0;
  return {
    level,
    label: typeof rung.label === 'string' ? rung.label : 'L' + level,
    name: RUNG_NAMES[Math.max(0, Math.min(RUNG_NAMES.length - 1, level))],
    boundBy: typeof rung.boundBy === 'string' ? rung.boundBy : 'unknown',
  };
}

function verdictOf(snapshot) {
  return snapshot && snapshot.verdict && typeof snapshot.verdict === 'object' ? snapshot.verdict : null;
}

function hasVerdict(snapshot) {
  const verdict = verdictOf(snapshot);
  return Boolean(verdict && verdict.itemId && verdict.status !== 'none');
}

function isFiveOfFive(snapshot) {
  const verdict = verdictOf(snapshot);
  return Boolean(verdict && verdict.status === 'verified' && verdict.total === 5 && verdict.passed === 5);
}

function recheckRunning(snapshot) {
  return Boolean(snapshot && snapshot.recheck && snapshot.recheck.running);
}

function gatesOpen(snapshot) {
  const gates = snapshot && Array.isArray(snapshot.gates) ? snapshot.gates : [];
  // A gate the earned rung now covers is no longer blocking; the projection
  // keeps it for the audit trail and /gates, the surfaces do not shout about it.
  return gates.filter((gate) => !gate || gate.covered !== true);
}

function questionsOf(snapshot) {
  const rows = snapshot && Array.isArray(snapshot.questions) ? snapshot.questions : [];
  return rows;
}

/**
 * Whether one plugin-config surface is enabled. The frozen store exposes
 * config.surfaces = [{ id, label, enabled }]; an absent list means "on".
 * @param {object|null} snapshot - the frozen projection.
 * @param {string[]} ids - accepted surface ids (case-insensitive).
 * @returns {boolean} the toggle state.
 */
function surfaceEnabled(snapshot, ids) {
  const config = snapshot && snapshot.config && typeof snapshot.config === 'object' ? snapshot.config : {};
  // The frozen projection carries config.surfaces = [{ id, label, enabled, ... }];
  // a resolved config.toggles map is accepted too so the reader never depends on
  // one representation. The server resolves defaults -> plugin Config -> ledger.
  const toggles = config.toggles && typeof config.toggles === 'object' ? config.toggles : null;
  if (toggles) {
    for (const wanted of ids) {
      if (typeof toggles[wanted] === 'boolean') return toggles[wanted];
    }
  }
  const list = Array.isArray(config.surfaces) ? config.surfaces : [];
  if (list.length === 0) return true;
  for (const wanted of ids) {
    const row = list.find((item) => {
      const id = String(item && item.id ? item.id : '');
      return id.toLowerCase() === wanted.toLowerCase();
    });
    if (row) return row.enabled !== false;
  }
  return true;
}

/**
 * PREREG amendment 4: true for 1.2s after a running recheck settles as 5/5.
 * Uses a render-time effect so no tint appears in any other state.
 * @param {boolean} running - whether the recheck is running now.
 * @param {boolean} verified - whether the verdict is 5/5 verified now.
 * @returns {boolean} whether the pass pulse is active.
 */
function usePassPulse(running, verified) {
  const [active, setActive] = useState(false);
  const wasRunning = useRef(false);
  useEffect(() => {
    const settled = wasRunning.current && !running;
    wasRunning.current = running;
    if (!settled || !verified) return undefined;
    setActive(true);
    const timer = setTimeout(() => { setActive(false); }, 1200);
    return () => { clearTimeout(timer); };
  }, [running, verified]);
  return active;
}

/** Short reason text for the card footer, derived from the projection only. */
function nextActionText(snapshot) {
  const verdict = verdictOf(snapshot);
  if (!verdict) return '';
  if (verdict.status === 'failed') {
    const failed = questionsOf(snapshot).find((question) => question && question.status === 'failed');
    const raw = failed && typeof failed.answer === 'string' && failed.answer ? failed.answer : 'the recheck failed';
    const answer = raw.length > 180 ? raw.slice(0, 177) + '\u2026' : raw;
    return answer + '; edits keep asking until it passes.';
  }
  if (verdict.status === 'stale') {
    return 'Next: re-run the receipt on the current tree.';
  }
  return 'Next: refresh the evidence for this receipt.';
}

/** Short stamp labels: the board's words, not the question's full sentence. */
const STAMP_LABELS = ['Changed', 'Why', 'Could break', 'Downstream', 'Objective'];

/** Remaining-life rail shared by the turn card and the Trust pane. */
function currencyOf(verdict, status) {
  const daysLeft = Number.isFinite(verdict.expiresInDays) ? verdict.expiresInDays : null;
  const staleDays = Number.isFinite(verdict.staleDays) ? verdict.staleDays : 7;
  const pct = daysLeft === null ? 0 : Math.max(4, Math.min(100, Math.round((daysLeft / staleDays) * 100)));
  const state = daysLeft !== null && daysLeft <= 0 ? 'expired' : (daysLeft !== null && daysLeft <= 2 ? 'low' : 'ok');
  const text = status === 'stale'
    ? 'Tree moved \u00B7 re-run the test'
    : daysLeft === null
      ? 'No expiry recorded'
      : daysLeft <= 0
        ? 'Expired \u00B7 re-sit to renew'
        : 'Valid ' + daysLeft + ' more day' + (daysLeft === 1 ? '' : 's');
  return { pct: pct, state: state, text: text };
}

function CurrencyRail({ verdict, status }) {
  const currency = currencyOf(verdict, status);
  return h('div', { 'data-atl': 'currency', 'data-state': currency.state },
    h('span', { 'data-atl': 'currency-track' },
      h('span', { 'data-atl': 'currency-fill', style: { width: currency.pct + '%' } }),
    ),
    h('span', { 'data-atl': 'currency-text' }, currency.text),
  );
}

/** One word for a stamp: the answer's state, not its reputation. */
function stampWord(status) {
  if (status === 'ok' || status === 'verified') return 'ok';
  if (status === 'failed') return 'failed';
  if (status === 'stale') return 'old';
  return 'missing';
}

/** One plain sentence under the task name: what state this receipt is in. */
function statusLine(status, questions) {
  const rows = Array.isArray(questions) ? questions : [];
  const missing = rows.filter((q) => q && q.status === 'missing').map((q) => q.label);
  const failed = rows.filter((q) => q && q.status === 'failed');
  if (status === 'failed') {
    const first = failed[0];
    return first ? 'Failed \u00B7 ' + first.label + ' \u00B7 re-sit to refresh' : 'Failed \u00B7 the recheck did not pass';
  }
  if (status === 'stale') return 'Old proof \u00B7 run the test again';
  if (missing.length > 0) return 'Missing \u00B7 ' + missing[0];
  if (status === 'verified') return 'Verified \u00B7 all five answers in';
  return '';
}

/** The ATL mark — the single labelled colour exception (R36), drawn from tokens. */
function mark(size = '') {
  return h('span', { 'data-atl': 'mark', 'data-size': size || undefined, 'aria-hidden': 'true' }, 'A');
}

function meter(passed, total) {
  const bars = [];
  for (let index = 0; index < (total || 5); index += 1) {
    bars.push(h('span', { key: index, 'data-atl': 'meter-bar', 'data-on': index < passed ? '1' : '0' }));
  }
  return h('span', { 'data-atl': 'meter', 'aria-hidden': 'true' }, ...bars);
}

/* ------------------------------------------------------------------------- */
/* R01/R02/R03 — conversation.chat.turnTail                                   */
/* ------------------------------------------------------------------------- */

/**
 * A compact label for a fact (an artifact path or hash) so the row keeps its
 * answer column. The full value stays in the title attribute and the detail.
 * @param {string} value - raw fact.
 * @returns {string} short label, '' when empty.
 */
function shortFact(value) {
  const text = String(value || '');
  if (!text) return '';
  const parts = text.split(/[\\/]/).filter(Boolean);
  const base = parts.length > 0 ? parts[parts.length - 1] : text;
  // No manual ellipsis: the chip's CSS ellipsizes when the column is tight, and
  // a manual one doubled up ("....").
  return base.length > 48 ? base.slice(0, 47) : base;
}

/**
 * One evidence row with its inline detail grid (R01).
 * @param {object} props - question projection, index, labels.
 * @returns {object} React element.
 */
function EvidenceRow({ question, index, label }) {
  const [expanded, setExpanded] = useState(false);
  const status = question && question.status ? question.status : 'missing';
  const answer = question && typeof question.answer === 'string' ? question.answer : '';
  const facts = question && Array.isArray(question.facts) ? question.facts.filter((fact) => typeof fact === 'string' && fact) : [];
  const rawFact = facts.length > 0 ? String(facts[0]) : '';
  const chip = shortFact(rawFact);
  return h(React.Fragment, null,
    h('button', {
      type: 'button',
      'data-atl': 'evidence-row',
      'data-status': status,
      'data-question': EVIDENCE_QUESTIONS[index] || '',
      'aria-expanded': expanded ? 'true' : 'false',
      onClick: () => { setExpanded((value) => !value); },
    },
      h('span', { 'data-atl': 'evidence-glyph', 'aria-hidden': 'true' }, statusIcon(status)),
      h('span', { 'data-atl': 'evidence-question' }, label),
      h('span', { 'data-atl': 'evidence-answer', title: answer || label }, answer || '\u2014'),
      h('span', { 'data-atl': 'evidence-chip', title: rawFact || status }, chip || status),
      h('span', { 'data-atl': 'evidence-chevron', 'aria-hidden': 'true' }, chevronIcon()),
    ),
    expanded
      ? h('div', { 'data-atl': 'evidence-detail' },
        answer ? h('dt', { key: 'a' }, 'Answer') : null,
        answer ? h('dd', { key: 'av', 'data-atl': 'evidence-answer-full' }, answer) : null,
        rawFact ? h('dt', { key: 'r' }, 'Receipt') : null,
        rawFact ? h('dd', { key: 'rv', title: rawFact }, rawFact) : null,
        facts[1] ? h('dt', { key: 't' }, 'Tree') : null,
        facts[1] ? h('dd', { key: 'tv' }, String(facts[1])) : null,
        h('dt', { key: 'res' }, 'Result'), h('dd', { key: 'resv' }, status),
        question && question.key ? h('dt', { key: 'c' }, 'Ran/Command') : null,
        question && question.key ? h('dd', { key: 'cv' }, String(question.key)) : null,
      )
      : null,
  );
}

/**
 * P1: only the session's latest closed turn renders a verdict; every older turn
 * renders nothing. The map keeps the highest turn number seen per session.
 */
const latestTurnNumber = new Map();

/** Open the Trust tab for one item through the host's right pane. */
function openTrustTab(ctx, itemId) {
  try {
    if (!ctx || !ctx.sidebarRight || typeof ctx.sidebarRight.openTab !== 'function') return;
    ctx.sidebarRight.openTab(TRUST_TAB_KIND, itemId ? { params: { itemId } } : {});
  } catch { /* no sidebar in this frame: the line still renders */ }
}

/** State in words for the compact chat summary line. */
function verdictLineText(snapshot, verdict, rung, passed, total) {
  const questions = questionsOf(snapshot);
  const failed = questions.filter((q) => q && q.status === 'failed').length;
  const stale = questions.filter((q) => q && q.status === 'stale').length;
  const missing = questions.filter((q) => q && q.status === 'missing').length;
  const base = passed + ' of ' + total + ' verified';
  if (verdict.status === 'failed') return 'ATL \u00B7 ' + base + ' \u00B7 ' + (failed > 0 ? failed + ' failed' : 'recheck failed');
  if (verdict.status === 'stale') return 'ATL \u00B7 ' + base + ' \u00B7 evidence stale';
  if (missing > 0) return 'ATL \u00B7 ' + base + ' \u00B7 ' + missing + ' missing';
  return 'ATL \u00B7 ' + base + ' \u00B7 ' + rung.label;
}

// turnFinishedCleanly lives in dsh/web/turn.mjs so the tests exercise the same
// predicate the card uses.

/**
 * The verdict for this turn: the frozen receipt of the last recheck when one
 * exists for the item, else the live projection. Freezing keeps the card honest
 * through the edit it approved (the live tree has already moved on).
 * @param {object} snapshot - the frozen projection.
 * @param {object} verdict - the live verdict.
 * @returns {object} { questions, passed, total, status, detail, treeHash }.
 */
function turnVerdict(snapshot, verdict) {
  const receipt = snapshot && snapshot.turnReceipt && typeof snapshot.turnReceipt === 'object' ? snapshot.turnReceipt : null;
  const live = questionsOf(snapshot);
  const frozen = receipt && receipt.questions && receipt.itemId === verdict.itemId ? receipt.questions : null;
  const questions = frozen || live;
  const passed = Number.isFinite(receipt && receipt.passed) && frozen
    ? receipt.passed
    : questions.filter((question) => question && (question.status === 'ok' || question.status === 'verified')).length;
  const total = Number.isFinite(receipt && receipt.total) ? receipt.total : (Number.isFinite(verdict.total) ? verdict.total : 5);
  const status = frozen ? (receipt.ok ? 'verified' : 'failed') : String(verdict.status);
  return {
    questions,
    passed,
    total,
    status,
    frozen: Boolean(frozen),
    detail: frozen && receipt.detail ? receipt.detail : null,
    treeHash: frozen && receipt.treeHash ? receipt.treeHash : verdict.treeHash,
  };
}

/**
 * R02 (vision): a compact five-row verdict card inline in the latest turn, so
 * the evidence can be read without leaving the conversation. The full body and
 * the live view stay in the Trust tab.
 * @param {object} props - TurnTailOwnerProps + session kit + ctx.
 * @returns {object|null} React element or null (fail quiet).
 */
function TurnTailCard(props) {
  const snapshot = useSnapshot(props.sessionId);
  const running = recheckRunning(snapshot);
  const complete = isFiveOfFive(snapshot);
  usePassPulse(running, complete);
  const turn = props.turn;
  if (!snapshot) return null;
  if (!turn || turn.status !== 'closed') return null;
  if (!turnFinishedCleanly(turn)) return null;
  if (!surfaceEnabled(snapshot, ['verdict'])) return null;
  const key = props.sessionId || '__current__';
  const number = Number.isFinite(turn.turn) ? turn.turn : null;
  if (number !== null) {
    const seen = latestTurnNumber.get(key);
    if (seen === undefined || number > seen) latestTurnNumber.set(key, number);
    if (number < latestTurnNumber.get(key)) return null;
  }
  if (!hasVerdict(snapshot)) {
    return h('div', { 'data-atl': 'card-stopped' }, mark('sm'), h('span', null, 'No changes \u00B7 nothing to verify'));
  }
  const verdict = verdictOf(snapshot);
  const rung = rungOf(snapshot);
  const state = turnVerdict(snapshot, verdict);
  return h(NativeCard, {
    scope: 'turn', itemId: String(verdict.itemId), questions: state.questions,
    passed: state.passed, total: state.total, status: state.status, detail: state.detail,
    treeHash: state.treeHash, rung, verdict, running,
    sessionId: props.sessionId, ctx: props.ctx,
    receiptHref: snapshot.receipt && typeof snapshot.receipt.href === 'string' ? snapshot.receipt.href : '',
  });
}

const PROOF_LABELS = ['Changed', 'Why', 'Could break', 'Downstream', 'Objective'];
const PROOF_METHODS = ['diff', 'note', 'check', 'scope', 'test'];

function proofState(question) {
  const status = question && question.status ? question.status : 'missing';
  if (status === 'ok' || status === 'verified') return 'ok';
  if (status === 'stale') return 'stale';
  if (status === 'failed') return 'failed';
  return 'missing';
}

function proofIcon(state) {
  const common = { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': 'true', style: { flex: '0 0 auto' } };
  if (state === 'ok') {
    return h('svg', common, h('circle', { cx: 8, cy: 8, r: 8, fill: 'var(--atl)' }),
      h('path', { d: 'M4.6 8.2l2.4 2.4 4.4-4.9', fill: 'none', stroke: 'var(--on)', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }));
  }
  if (state === 'failed') {
    return h('svg', common, h('circle', { cx: 8, cy: 8, r: 8, fill: 'var(--rose)' }),
      h('path', { d: 'M5.4 5.4l5.2 5.2M10.6 5.4l-5.2 5.2', stroke: 'var(--on)', strokeWidth: 1.8, strokeLinecap: 'round' }));
  }
  if (state === 'stale') {
    return h('svg', common, h('circle', { cx: 8, cy: 8, r: 6.9, fill: 'none', stroke: 'var(--ambf)', strokeWidth: 1.8 }),
      h('path', { d: 'M8 1.1a6.9 6.9 0 0 1 0 13.8z', fill: 'var(--ambf)' }));
  }
  return h('svg', common, h('circle', { cx: 8, cy: 8, r: 6.9, fill: 'none', stroke: 'var(--ambf)', strokeWidth: 1.8, strokeDasharray: '3.2 2.6' }));
}

function RungTrack({ rung, status }) {
  const level = rung && Number.isFinite(rung.level) ? Math.max(0, Math.min(7, rung.level)) : 0;
  const lapsed = status === 'stale';
  const segments = [];
  for (let i = 0; i < 8; i += 1) {
    let state = 'empty';
    if (i <= level) state = lapsed && i === level ? 'capped' : 'earned';
    else if (i === level + 1) state = lapsed ? 'capped' : 'next';
    segments.push(h('i', { key: i, 'data-atl': 'rung-seg', 'data-state': state }));
  }
  return h('div', { 'data-atl': 'rung-track' },
    ...segments,
    h('span', { 'data-atl': 'rung-earned', style: { gridColumn: String(level + 1) } }, 'L' + level + ' earned'),
    level < 7 ? h('span', { 'data-atl': 'rung-next', style: { gridColumn: String(level + 2) } }, 'L' + (level + 1) + (lapsed ? ' lapsed' : ' needed')) : null,
  );
}

function ProofTrack({ questions, onOpen }) {
  return h('div', { 'data-atl': 'proof-track' },
    ...PROOF_LABELS.map((label, index) => {
      const question = questions[index];
      const state = proofState(question);
      const answer = question && typeof question.answer === 'string' ? question.answer : '';
      const method = state === 'missing' ? (question && question.status === 'missing' ? 'not run' : 'no artifact')
        : state === 'stale' ? 'stale'
          : state === 'failed' ? 'failed'
            : PROOF_METHODS[index];
      return h('button', {
        key: label, type: 'button', 'data-atl': 'proof-cell', 'data-state': state,
        title: label + (answer ? ' \u00B7 ' + answer : ' \u00B7 no answer'),
        onClick: () => { if (typeof onOpen === 'function') onOpen(index); },
      }, proofIcon(state), h('span', { 'data-atl': 'proof-label' }, label), h('small', { 'data-atl': 'proof-method' }, method));
    }),
  );
}

function ValidTrack({ verdict, status, treeHash }) {
  const daysLeft = verdict && Number.isFinite(verdict.expiresInDays) ? verdict.expiresInDays : null;
  const voided = status === 'stale';
  const filled = voided ? 0 : (daysLeft === null ? 7 : Math.max(0, Math.min(7, Math.ceil(daysLeft))));
  const warn = !voided && daysLeft !== null && daysLeft <= 2;
  const text = voided
    ? 'Void \u00B7 tree moved'
    : (daysLeft === null ? 'No expiry recorded' : daysLeft + ' day' + (daysLeft === 1 ? '' : 's') + ' left' + (treeHash ? ' \u00B7 ' + treeHash : ''));
  return h('div', { 'data-atl': 'valid-track', 'data-state': voided ? 'void' : warn ? 'warn' : 'ok' },
    h('span', { 'data-atl': 'valid-ticks', 'aria-hidden': 'true' },
      ...Array.from({ length: 7 }, (_, i) => h('i', { key: i, 'data-atl': 'valid-tick', 'data-on': !voided && i < filled ? '1' : '0' }))),
    h('span', { 'data-atl': 'valid-text' }, text),
  );
}

function nativeCopy(status, questions, rung, verdict) {
  const rows = Array.isArray(questions) ? questions : [];
  const missing = rows.filter((q) => q && q.status === 'missing');
  const next = 'L' + Math.min(7, (rung.level || 0) + 1);
  if (status === 'failed') return { title: 'Re-sit failed.', sub: 'The check did not pass. Your rung stays at ' + rung.label + '.' };
  if (status === 'stale') return { title: 'Evidence is stale.', sub: 'The tree moved after this was recorded. Re-sit runs the checks again.' };
  if (missing.length === 1) return { title: 'One proof from ' + next + '.', sub: missing[0].label + ' has no artifact yet. Re-sit runs the check and records it.' };
  if (missing.length > 1) return { title: missing.length + ' proofs from ' + next + '.', sub: 'Next: ' + missing[0].label + '.' };
  if (status === 'verified') {
    const days = verdict && Number.isFinite(verdict.expiresInDays) ? verdict.expiresInDays : null;
    if (days !== null && days <= 2) return { title: 'Valid for ' + days + ' more day' + (days === 1 ? '' : 's') + '.', sub: 'All five proofs hold. Re-sit renews them before they lapse.' };
    return { title: 'Nothing is held.', sub: 'All five proofs are on this tree.' };
  }
  return { title: 'Nothing is held.', sub: 'All five proofs are on this tree.' };
}

function NativeCard(props) {
  const { scope, itemId, questions, status, rung, running, sessionId, ctx, detail, verdict } = props;
  const [receiptText, setReceiptText] = useState('');
  const copy = nativeCopy(status, questions, rung, verdict);
  const openReceipt = () => {
    if (receiptText) { setReceiptText(''); return; }
    const preview = previewDataset();
    const raw = props.receiptHref || ('api/atl/trust/receipt?item=' + encodeURIComponent(itemId));
    const target = new URL(raw, document.baseURI);
    if (preview) target.searchParams.set('preview', preview);
    void fetch(target.href, { headers: { accept: 'application/json' }, credentials: 'same-origin' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { setReceiptText(body && typeof body.markdown === 'string' && body.markdown ? body.markdown : 'Receipt unavailable.'); })
      .catch(() => { setReceiptText('Receipt unavailable.'); });
  };
  return h('div', {
    'data-atl': 'card', 'data-atl-scope': scope, 'data-item': itemId, 'data-status': status,
    title: 'Receipt ' + itemId + (detail ? ' \u00B7 ' + detail : ''),
  },
    props.tint ? h('div', { 'data-atl': 'recheck-tint', 'data-pulse': running ? '0' : '1', 'aria-hidden': 'true' }) : null,
    h('div', { 'data-atl': 'card-header' },
      mark('lg'),
      h('div', { 'data-atl': 'card-summary' },
        h('h2', { 'data-atl': 'card-title' }, copy.title),
        h('p', { 'data-atl': 'card-sub' }, copy.sub),
      ),
      h('div', { 'data-atl': 'card-actions' },
        scope === 'turn' ? h('button', { type: 'button', 'data-atl': 'verdict-line-open', 'data-emphasis': 'ghost', onClick: () => openTrustTab(ctx, itemId) }, 'Details') : null,
        h('button', {
          type: 'button', 'data-atl': 'recheck-button', 'data-emphasis': 'primary', disabled: running,
          onClick: () => { void postAction({ action: 'recheck', itemId, sessionId: sessionId || null }); },
        }, running ? h(React.Fragment, null, h('span', { 'data-atl': 'spinner', 'aria-hidden': 'true' }), 'Re-sitting\u2026') : 'Re-sit test'),
      ),
    ),
    h('div', { 'data-atl': 'card-rows' },
      h('div', { 'data-atl': 'card-line' }, h('span', { 'data-atl': 'card-line-label' }, 'Rung'), h(RungTrack, { rung, status })),
      h('div', { 'data-atl': 'card-line' }, h('span', { 'data-atl': 'card-line-label' }, 'Proof'), h(ProofTrack, { questions, onOpen: () => openTrustTab(ctx, itemId) })),
      h('div', { 'data-atl': 'card-line' }, h('span', { 'data-atl': 'card-line-label' }, 'Valid'), h(ValidTrack, { verdict, status, treeHash: props.treeHash })),
    ),
    receiptText ? h(ReceiptView, { text: receiptText, onClose: () => setReceiptText('') }) : null,
  );
}

/* ------------------------------------------------------------------------- */
/* The Proof Ledger: claims left, proof right, one line open.                 */
/* ------------------------------------------------------------------------- */

function ledgerStatusSentence(status, questions, detail) {
  const rows = Array.isArray(questions) ? questions : [];
  if (detail) {
    const text = String(detail);
    return 'Recheck: ' + (text.length > 120 ? text.slice(0, 117) + '\u2026' : text);
  }
  const missing = rows.find((q) => q && q.status === 'missing');
  const failed = rows.find((q) => q && q.status === 'failed');
  if (status === 'failed') return failed ? 'The recheck failed on ' + failed.label + '.' : 'The recheck did not pass.';
  if (status === 'stale') return 'The tree moved after this was recorded.';
  if (missing) return 'Missing ' + missing.label;
  if (status === 'verified') return 'All five answers are in.';
  return '';
}

function sealOf(status, verdict) {
  const staleDays = Number.isFinite(verdict && verdict.staleDays) ? verdict.staleDays : 7;
  const daysLeft = Number.isFinite(verdict && verdict.expiresInDays) ? verdict.expiresInDays : null;
  const ratio = daysLeft === null ? 1 : Math.max(0, Math.min(1, daysLeft / staleDays));
  let filled = Math.round((1 - ratio) * 7);
  let state = 'ok';
  if (daysLeft !== null && daysLeft <= 0) { filled = 7; state = 'spent'; }
  else if (filled >= 5) state = 'low';
  if (status === 'stale') { filled = 7; state = 'spent'; }
  return { filled: Math.max(0, Math.min(7, filled)), state, daysLeft };
}

function Seal({ status, verdict }) {
  const seal = sealOf(status, verdict);
  const text = seal.state === 'spent' ? 'spent' : (seal.daysLeft === null ? 'no expiry' : seal.daysLeft + 'd');
  const title = seal.state === 'spent' ? 'Evidence spent' : (seal.daysLeft === null ? 'No expiry recorded' : 'Valid ' + seal.daysLeft + ' more day' + (seal.daysLeft === 1 ? '' : 's'));
  return h('span', { 'data-atl': 'seal', 'data-state': seal.state, title },
    h('span', { 'data-atl': 'seal-track', 'aria-hidden': 'true' },
      ...Array.from({ length: 7 }, (_, i) => h('span', { key: i, 'data-atl': 'seal-tick', 'data-on': i < seal.filled ? '1' : '0' }))),
    h('span', { 'data-atl': 'seal-text' }, text),
  );
}

function LedgerRow({ label, index, question, open, onOpen }) {
  const status = question && question.status ? question.status : 'missing';
  const answer = question && typeof question.answer === 'string' ? question.answer : '';
  const facts = question && Array.isArray(question.facts) ? question.facts.filter((f) => typeof f === 'string' && f) : [];
  const proven = status === 'ok' || status === 'verified';
  const hasArtifact = facts.length > 0;
  const base = facts[0] ? shortFact(facts[0]) : '';
  const proof = question && question.key ? String(question.key) + '.md' : (base.length > 18 ? '…' + base.slice(-17) : base);
  const detailId = 'atl-evidence-' + index;
  return h(React.Fragment, null,
    h('button', {
      type: 'button', 'data-atl': 'evidence-row', 'data-status': status, 'data-open': open ? '1' : '0',
      'data-proven': proven ? '1' : '0', 'data-artifact': hasArtifact ? '1' : '0',
      'aria-expanded': open ? 'true' : 'false', 'aria-controls': detailId,
      onClick: () => onOpen(index),
    },
      h('span', { 'data-atl': 'evidence-glyph', 'data-proven': proven ? '1' : '0', 'aria-hidden': 'true' },
        statusIcon(status === 'failed' ? 'failed' : status === 'stale' ? 'stale' : proven ? 'ok' : 'missing')),
      h('span', { 'data-atl': 'evidence-question' }, label),
      h('span', { 'data-atl': 'evidence-answer', title: answer || label }, answer || 'Not recorded'),
      h('span', { 'data-atl': 'evidence-chip', title: facts[0] || 'No artifact' }, hasArtifact ? proof : 'No artifact'),
      h('span', { 'data-atl': 'evidence-chevron', 'aria-hidden': 'true' }, chevronIcon()),
    ),
    open ? h('div', { 'data-atl': 'evidence-detail', id: detailId },
      h('p', { 'data-atl': 'evidence-answer-full' }, answer || 'No answer recorded.'),
      h('div', { 'data-atl': 'evidence-facts' },
        h('span', { 'data-atl': 'evidence-fact' },
          h('span', { 'data-atl': 'evidence-fact-label' }, 'Artifact'),
          h('code', { title: facts[0] || 'No artifact recorded' }, facts[0] || 'none')),
        h('span', { 'data-atl': 'evidence-fact' },
          h('span', { 'data-atl': 'evidence-fact-label' }, 'Result'),
          h('span', null, status)),
        question && question.key ? h('span', { 'data-atl': 'evidence-fact' },
          h('span', { 'data-atl': 'evidence-fact-label' }, 'Ran'),
          h('code', { title: String(question.key) }, String(question.key))) : null,
      ),
    ) : null,
  );
}

function LedgerCard(props) {
  const { itemId, title, by, questions, passed, total, status, treeHash, rung, running, scope, ctx, sessionId, tint } = props;
  const [open, setOpen] = useState(0);
  const [receiptText, setReceiptText] = useState('');
  const meta = [by, treeHash ? 'tree ' + treeHash : null].filter(Boolean).join(' \u00B7 ');
  const sentence = ledgerStatusSentence(status, questions, props.detail);
  const openReceipt = () => {
    if (receiptText) { setReceiptText(''); return; }
    const preview = previewDataset();
    const raw = props.receiptHref || ('api/atl/trust/receipt?item=' + encodeURIComponent(itemId));
    const target = new URL(raw, document.baseURI);
    if (preview) target.searchParams.set('preview', preview);
    void fetch(target.href, { headers: { accept: 'application/json' }, credentials: 'same-origin' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { setReceiptText(body && typeof body.markdown === 'string' && body.markdown ? body.markdown : 'Receipt unavailable.'); })
      .catch(() => { setReceiptText('Receipt unavailable.'); });
  };
  return h('div', {
    'data-atl': 'card', 'data-atl-scope': scope, 'data-item': itemId, 'data-status': status,
  },
    tint ? h('div', { 'data-atl': 'recheck-tint', 'data-pulse': running ? '0' : '1', 'aria-hidden': 'true' }) : null,
    h('div', { 'data-atl': 'card-header' },
      h('div', { 'data-atl': 'card-summary' },
        h('div', { 'data-atl': 'card-eyebrow' },
          h('span', { 'data-atl': 'card-serial' }, 'Receipt ' + itemId),
          h('span', { 'data-atl': 'card-score' }, passed + ' / ' + total)),
        h('h2', { 'data-atl': 'card-title', title }, title),
        meta ? h('div', { 'data-atl': 'card-sub', title: meta }, meta) : null,
        h('p', { 'data-atl': 'card-status', 'data-status': status }, sentence),
      ),
      h('div', { 'data-atl': 'card-side' },
        h('span', { 'data-atl': 'rung-pill', title: rung.name }, rung.label),
        h(Seal, { status, verdict: props.verdict }),
      ),
    ),
    h('div', { 'data-atl': 'evidence-list', role: 'list' },
      ...EVIDENCE_QUESTIONS.map((label, index) => h(LedgerRow, {
        key: label, label, index, question: questions[index], open: index === open, onOpen: setOpen,
      })),
    ),
    h('div', { 'data-atl': 'card-footer' },
      h('div', { 'data-atl': 'card-actions' },
        h('button', { type: 'button', 'data-atl': 'open-receipt-button', 'data-emphasis': 'quiet', onClick: openReceipt },
          receiptText ? 'Hide receipt' : 'Receipt'),
        scope === 'turn' ? h('button', {
          type: 'button', 'data-atl': 'verdict-line-open', 'data-emphasis': 'quiet',
          onClick: () => openTrustTab(ctx, itemId),
        }, 'Trust tab') : null,
        h('button', {
          type: 'button', 'data-atl': 'recheck-button', 'data-emphasis': 'primary', disabled: running,
          onClick: () => { void postAction({ action: 'recheck', itemId, sessionId: sessionId || null }); },
        }, running ? h(React.Fragment, null, h('span', { 'data-atl': 'spinner', 'aria-hidden': 'true' }), 'Rechecking\u2026') : 'Re-sit test'),
      ),
    ),
    receiptText ? h(ReceiptView, { text: receiptText, onClose: () => setReceiptText('') }) : null,
  );
}

/**
 * The verdict body: header, five rows, receipt and both actions. It renders in
 * the Trust tab (P3), so the actions are available at 5/5 too.
 * @param {object} props - sessionId, ctx.
 * @returns {object|null} React element or null (fail quiet).
 */
function VerdictCard(props) {
  // Hooks FIRST and unconditionally: the branches below must never change the
  // hook order (a conditional hook throws and the host unmounts the entry).
  const snapshot = useSnapshot(props.sessionId);
  const running = recheckRunning(snapshot);
  const complete = isFiveOfFive(snapshot);
  const pulse = usePassPulse(running, complete);
  const tint = running || pulse;
  if (!snapshot) return null;
  if (!hasVerdict(snapshot)) return null;
  if (!surfaceEnabled(snapshot, ['verdict'])) return null;
  const verdict = verdictOf(snapshot);
  const rung = rungOf(snapshot);
  const passed = Number.isFinite(verdict.passed) ? verdict.passed : 0;
  const total = Number.isFinite(verdict.total) ? verdict.total : 5;
  return h(NativeCard, {
    scope: 'tab', itemId: String(verdict.itemId), questions: questionsOf(snapshot),
    passed, total, status: String(verdict.status), treeHash: verdict.treeHash, rung, verdict,
    running, sessionId: props.sessionId, ctx: props.ctx, tint,
    receiptHref: snapshot.receipt && typeof snapshot.receipt.href === 'string' ? snapshot.receipt.href : '',
  });
}

/* ------------------------------------------------------------------------- */
/* R07 detail — conversation.approval.detail                                  */
/* ------------------------------------------------------------------------- */

/**
 * The approval card's detail: the change itself, laid out. The host owns the
 * decision; this only shows what is being decided — the held call, its scope,
 * the missing answer and the proposed lines, in red and green rather than a
 * paragraph.
 * @param {object} props - approval-detail props (callId) + session kit.
 * @returns {object|null} React element or null (fail quiet).
 */
function approvalCommandOf(useChat, callId) {
  return useChat((chat) => {
    for (const node of chat.nodes.values()) {
      const root = node && node.kind === 'tool-call' ? node.data.root : undefined;
      if (root === undefined || root.callId !== callId || 'kind' in root || root.phase !== 'start') continue;
      try {
        const args = JSON.parse(root.argsRaw);
        const command = root.name === 'terminal_send' ? args.text : args.command;
        return typeof command === 'string' && command.length > 0 ? command : null;
      } catch { return null; }
    }
    return null;
  });
}

/** Keep the host's shell-command detail for approvals that are not ATL gates. */
function ApprovalDetailWithChat(props) {
  const command = approvalCommandOf(props.useChat, props.callId);
  return h(ApprovalDetailBody, { ...props, command });
}

function ApprovalDetail(props) {
  return props && typeof props.useChat === 'function'
    ? h(ApprovalDetailWithChat, props)
    : h(ApprovalDetailBody, props);
}

function ApprovalDetailBody(props) {
  const snapshot = useSnapshot(props.sessionId);
  if (!snapshot) return props.command ? h('pre', { 'data-atl': 'approval-command' }, String(props.command)) : null;
  if (!surfaceEnabled(snapshot, ['gate'])) return null;
  const gate = gatesOpen(snapshot)[0];
  if (!gate) {
    return props.command ? h('pre', { 'data-atl': 'approval-command' }, String(props.command)) : null;
  }
  const preview = typeof gate.preview === 'string' ? gate.preview : '';
  const lines = preview ? preview.split('\n') : [];
  return h('div', { 'data-atl': 'junction', 'data-item': gate.itemId ? String(gate.itemId) : undefined },
    h('div', { 'data-atl': 'junction-meta' },
      'ATL GATE'
        + (gate.itemId ? ' \u00B7 ' + String(gate.itemId) : '')
        + (gate.earnedLabel ? ' \u00B7 ' + String(gate.earnedLabel) : ''),
    ),
    // The card above states the need in one sentence; the detail carries what
    // text cannot show — the change itself.
    lines.length > 0
      ? h('div', { 'data-atl': 'junction-change' },
        h('div', { 'data-atl': 'junction-change-label' }, 'Proposed change'),
        ...lines.map((line, index) => h('div', {
          key: 'l' + index,
          'data-atl': 'junction-line',
          'data-kind': line.indexOf('+ ') === 0 ? 'add' : line.indexOf('- ') === 0 ? 'remove' : 'context',
        }, line)),
      )
      : null,
  );
}

/* ------------------------------------------------------------------------- */
/* R04/R06 — conversation.input.left                                          */
/* ------------------------------------------------------------------------- */

/** R04: the "ATL gate · Lx" chip, immediately after the host permission pill. */
function GateChip(props) {
  const snapshot = useSnapshot(props.sessionId);
  if (!snapshot) return null;
  if (!surfaceEnabled(snapshot, ['gate'])) return null;
  const rung = rungOf(snapshot);
  // P6: while ATL is holding a call, the chip says so in words instead of
  // advertising the rung; the same held/missing/unblock text is on the approval
  // card through displayReason.
  const gates = gatesOpen(snapshot);
  if (gates.length > 0) {
    const gate = gates[0] || {};
    const rawWhat = typeof gate.title === 'string' && gate.title ? gate.title : 'a call';
    const whyRaw = typeof gate.why === 'string' && gate.why ? gate.why : 'needs more evidence';
    const missingCount = questionsOf(snapshot).filter((q) => q && q.status === 'missing').length;
    const next = 'L' + Math.min(7, rung.level + 1);
    const full = 'ATL is holding this call — ' + rawWhat + ': ' + whyRaw;
    return h('span', {
      'data-atl': 'gate-chip', 'data-state': 'blocked', title: full,
    },
      h('span', { 'data-atl': 'chip-rung', 'aria-hidden': 'true' },
        ...Array.from({ length: 8 }, (_, i) => h('i', { key: i, 'data-on': i <= rung.level ? '1' : i === rung.level + 1 ? 'next' : '0' }))),
      h('span', { 'data-atl': 'gate-chip-text' }, rung.label + ' → ' + next + (missingCount > 0 ? ' · ' + missingCount + ' proof' + (missingCount === 1 ? '' : 's') : '')));
  }
  return h('span', {
    'data-atl': 'gate-chip', 'data-state': 'open',
    title: 'conversation.input.left \u00B7 after the host permission control',
  }, mark('xs'), 'ATL gate \u00B7 ' + rung.label);
}

/** R06: the "/verify T-002" chip while the composer is empty and the verdict is not 5/5. */
function VerifyChip(props) {
  const snapshot = useSnapshot(props.sessionId);
  const input = typeof props.useInput === 'function' ? props.useInput((state) => state) : props.input;
  if (!snapshot) return null;
  if (!surfaceEnabled(snapshot, ['verdict', 'gate'])) return null;
  if (!hasVerdict(snapshot) || isFiveOfFive(snapshot) || recheckRunning(snapshot)) return null;
  const empty = !input || ((input.draft || '').trim() === '' && (input.attachmentIds || []).length === 0);
  if (!empty) return null;
  const verdict = verdictOf(snapshot);
  const itemId = String(verdict.itemId);
  const chipLabel = itemId.length > 22 ? '/verify' : '/verify ' + itemId;
  return h('button', {
    type: 'button',
    'data-atl': 'verify-chip',
    title: 'Run the evidence recheck for ' + itemId,
    onClick: () => { void postAction({ action: 'recheck', itemId, sessionId: props.sessionId || null }); },
  }, mark('xs'), h('span', { 'data-atl': 'verify-chip-text' }, chipLabel));
}

/* ------------------------------------------------------------------------- */
/* R09/R20 — conversation.input.dock (recheck strip + host Toast)             */
/* ------------------------------------------------------------------------- */

/** R09: the while-running strip; R20: the host Toast primitive after settle. */
function RecheckDock(props) {
  const snapshot = useSnapshot(props.sessionId);
  const toastText = snapshot && snapshot.toast && typeof snapshot.toast.text === 'string' ? snapshot.toast.text : '';
  const toastTone = snapshot && snapshot.toast ? snapshot.toast.tone : null;
  const shownRef = useRef('');
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!toastText) { if (toast) setToast(null); return; }
    if (shownRef.current === toastText) return;
    shownRef.current = toastText;
    setToast({ text: toastText, tone: toastTone });
  }, [toastText, toastTone]);
  if (!snapshot) return null;
  const running = recheckRunning(snapshot);
  if (running) {
    const recheck = snapshot.recheck;
    const percent = Number.isFinite(recheck.percent) ? Math.max(0, Math.min(100, recheck.percent)) : 0;
    const label = typeof recheck.label === 'string' && recheck.label ? recheck.label : 'atl verify';
    return h('div', { 'data-atl': 'recheck-strip', role: 'status' },
      mark('xs'),
      h('span', { 'data-atl': 'recheck-strip-text' }, 'Rechecking receipt ' + label.replace(/^atl verify /, '') + (verdictOf(snapshot) && verdictOf(snapshot).treeHash ? ' on ' + String(verdictOf(snapshot).treeHash) : '')),
      h('span', { 'data-atl': 'recheck-bar', 'aria-hidden': 'true' },
        h('span', { 'data-atl': 'recheck-bar-fill', style: { transform: 'scaleX(' + percent / 100 + ')' } }),
      ),
      h('span', { 'data-atl': 'recheck-percent' }, percent + '%'),
      h('span', { 'data-atl': 'strip-note' }, 'ctx.jobs'),
    );
  }
  if (!toast) return null;
  return h(ToastNotice, {
    text: toast.text,
    tone: toast.tone,
    onDone: () => { setToast(null); },
  });
}

/**
 * R20: the host Toast primitive when the module table provides it, otherwise a
 * labelled alert with the same content. The primitive portals itself over the
 * frame; ATL only supplies text/icon/tone.
 */
function ToastNotice(props) {
  const icon = props.tone === 'success'
    ? h('span', { 'aria-hidden': 'true' }, '\u2713')
    : h('span', { 'aria-hidden': 'true' }, '\u2715');
  const primitives = loadPrimitives();
  if (primitives && typeof primitives.Toast === 'function') {
    return h(primitives.Toast, {
      text: props.text,
      icon,
      tone: props.tone === 'success' ? 'success' : undefined,
      onDone: props.onDone,
    });
  }
  return h('div', { role: 'alert', 'data-atl': 'toast', style: {} }, icon, props.text);
}

/** Lazily resolve host primitives from the shared module table; null when absent. */
let primitivesCache;
function loadPrimitives() {
  if (primitivesCache !== undefined) return primitivesCache;
  primitivesCache = null;
  for (const spec of ['@deepseek-ai/dsh-client-ui-primitives/client', '@deepseek-ai/dsh-client-ui-primitives']) {
    try {
      const loaded = require(spec);
      if (loaded && typeof loaded === 'object') {
        primitivesCache = loaded;
        return loaded;
      }
    } catch { /* not in this host's module table — fall back below */ }
  }
  return primitivesCache;
}

/**
 * R18 hover card: the host HoverCard primitive renders the content supplied to
 * the conversation.session.panel.details factory.
 * @param {object} props - anchor, content, disabled.
 * @returns {object} React element.
 */
function Hover(props) {
  const primitives = loadPrimitives();
  if (props.disabled) return h(React.Fragment, null, props.anchor);
  if (primitives && typeof primitives.HoverCard === 'function') {
    return h(primitives.HoverCard, { anchor: props.anchor, content: props.content, openDelayMs: 250, grouped: true });
  }
  return h('span', { title: typeof props.fallbackTitle === 'string' ? props.fallbackTitle : undefined }, props.anchor);
}

/* ------------------------------------------------------------------------- */
/* R15/R16/R17/R18 — session panel section, actions, indicator                */
/* ------------------------------------------------------------------------- */

/** Build the PanelDetailsProps object for one row's hover card (R18). */
function panelDetails(props) {
  return {
    title: props.title,
    lines: props.lines,
    status: props.status,
    facts: props.facts,
  };
}

/** One Trust section row wrapped in the host hover-critical factory content. */
function TrustRow(props) {
  return h(Hover, {
    anchor: h('div', { 'data-atl': 'trust-row', 'data-row': props.row }, props.anchorChildren, h('span', { 'data-atl': 'row-meta' }, props.meta)),
    content: h('div', { 'data-atl': 'hover-card' }, props.renderFactorySlot('conversation.session.panel.details', panelDetails(props.details))),
    fallbackTitle: props.details.title + (props.details.lines && props.details.lines.length ? ' \u2014 ' + props.details.lines.join(' \u00B7 ') : ''),
  });
}

/**
 * R15-R18: the ATL Trust section. Four fixed rows (rung, status, receipt,
 * action); the row count never changes and rows without data are not drawn.
 */
function TrustSection(props) {
  const snapshot = useSnapshot(props.sessionId);
  if (!snapshot) return null;
  if (!surfaceEnabled(snapshot, ['panel'])) return null;
  if (!hasVerdict(snapshot) && gatesOpen(snapshot).length === 0) return null;
  const rung = rungOf(snapshot);
  const verdict = verdictOf(snapshot);
  const gates = gatesOpen(snapshot);
  const gate = gates.length > 0 ? gates[0] : null;
  const passed = verdict && Number.isFinite(verdict.passed) ? verdict.passed : 0;
  const total = verdict && Number.isFinite(verdict.total) ? verdict.total : 5;
  const tree = verdict && verdict.treeHash ? String(verdict.treeHash) : '';
  const itemId = verdict && verdict.itemId ? String(verdict.itemId) : '';
  const receiptStatus = recheckRunning(snapshot) ? 'rechecking' : (verdict ? String(verdict.status) : 'none');
  const rows = [];
  // 1. Rung row.
  rows.push(h(TrustRow, {
    key: 'rung', row: 'rung', meta: 'earned',
    anchorChildren: [h('span', { key: 'pill', 'data-atl': 'rung-pill' }, rung.label + ' ' + rung.name), h('span', { key: 'name' }, rung.name)],
    details: {
      title: rung.label + ' ' + rung.name,
      lines: ['Safe autonomy for this path', 'Rung capped by ' + rung.boundBy],
      status: { state: 'done', label: 'earned' },
      facts: [{ kind: 'duration', label: 'level ' + rung.level + ' of 7' }],
    },
    renderFactorySlot: props.renderFactorySlot,
  }));
  // 2. Status row: the open gate wins, else the verdict.
  if (gate) {
    rows.push(h(TrustRow, {
      key: 'status', row: 'gate', meta: String(gate.why || 'needs more evidence'),
      anchorChildren: [h('span', { key: 'glyph', 'data-atl': 'evidence-glyph', 'aria-hidden': 'true' }, '\u25CF'), h('span', { key: 'label' }, 'Gate \u00B7 ' + String(gate.title || 'edit'))],
      details: {
        title: 'Gate \u00B7 ' + String(gate.title || 'edit'),
        lines: [String(gate.why || 'Requested by the agent'), 'Waiting in the composer'],
        status: { state: 'warning', label: 'Waiting in the composer' },
        facts: [{ kind: 'duration', label: (gate.missing && gate.missing.length ? gate.missing.join(', ') : 'needs more evidence') }],
      },
      renderFactorySlot: props.renderFactorySlot,
    }));
  } else if (verdict) {
    rows.push(h(TrustRow, {
      key: 'status', row: 'verdict', meta: tree,
      anchorChildren: [h('span', { key: 'glyph', 'data-atl': 'evidence-glyph', 'aria-hidden': 'true' }, statusIcon(verdict.status === 'verified' ? 'ok' : verdict.status === 'failed' ? 'failed' : 'stale')), h('span', { key: 'label' }, passed + ' of ' + total + ' answers verified')],
      details: {
        title: 'Verdict ' + itemId,
        lines: [String(verdict.title || ''), tree ? 'Tree ' + tree : 'this session'],
        status: { state: STATUS_DOT[verdict.status === 'verified' ? 'ok' : verdict.status === 'failed' ? 'failed' : 'stale'] || 'idle', label: String(verdict.status) },
        facts: [{ kind: 'duration', label: (verdict.ageDays != null ? verdict.ageDays : 0) + ' days old' }],
      },
      renderFactorySlot: props.renderFactorySlot,
    }));
  }
  // 3. Receipt row.
  rows.push(h(TrustRow, {
    key: 'receipt', row: 'receipt',
    meta: tree || 'this session',
    anchorChildren: [h('span', { key: 'glyph', 'data-atl': 'evidence-glyph', 'aria-hidden': 'true' }, statusIcon(receiptStatus === 'verified' ? 'ok' : receiptStatus === 'failed' ? 'failed' : 'stale')), h('span', { key: 'label' }, 'Receipt ' + (itemId || 'the selected receipt') + ' \u00B7 ' + receiptStatus)],
    details: {
      title: 'Receipt ' + (itemId || 'the selected receipt') + (verdict && verdict.title ? ' \u00B7 ' + String(verdict.title) : ''),
      lines: [String(verdict && verdict.title ? verdict.title : 'Trust receipt'), tree ? 'Tree ' + tree : 'this session'],
      status: { state: STATUS_DOT[receiptStatus === 'verified' ? 'ok' : receiptStatus === 'failed' ? 'failed' : 'stale'] || 'warning', label: receiptStatus },
      facts: [{ kind: 'duration', label: (verdict && verdict.ageDays != null ? verdict.ageDays : 0) + ' days old' }],
    },
    renderFactorySlot: props.renderFactorySlot,
  }));
  // 4. Action row.
  rows.push(h('div', { key: 'action', 'data-atl': 'trust-action', 'data-row': 'action' },
    recheckRunning(snapshot)
      ? h('span', { 'data-atl': 'trust-action-link' }, 'Rechecking\u2026')
      : (isFiveOfFive(snapshot)
        ? h('span', { 'data-atl': 'trust-action-link' }, 'Evidence is current')
        : [
          h('button', {
            key: 'recheck', type: 'button', 'data-atl': 'trust-action-link', 'data-atl-action': 'recheck',
            onClick: () => { void postAction({ action: 'recheck', itemId: itemId || null, sessionId: props.sessionId || null }); },
          }, 'Recheck now'),
          h('button', {
            key: 'verify', type: 'button', 'data-atl': 'trust-action-link', 'data-atl-action': 'verify',
            onClick: () => { void postAction({ action: 'recheck', itemId: itemId || null, sessionId: props.sessionId || null }); },
          }, '/verify'),
        ]),
  ));
  return h('div', { 'data-atl': 'trust-section' }, ...rows);
}

/** R16: the read-only count in the section title's actions seat, keyed by section id. */
function SectionCount(props) {
  const snapshot = useSnapshot(props.sessionId);
  if (!snapshot) return null;
  const gate = gatesOpen(snapshot).length;
  const verdict = verdictOf(snapshot);
  const passed = verdict && Number.isFinite(verdict.passed) ? verdict.passed : 0;
  const total = verdict && Number.isFinite(verdict.total) ? verdict.total : 5;
  const text = gate > 0 ? gate + (gate === 1 ? ' gate open' : ' gates open') : passed + ' of ' + total;
  return h('span', { 'data-atl': 'section-count' }, text);
}

/** R17: the panel-toggle mark, drawn only while the panel is hidden. */
function PanelIndicator(props) {
  const snapshot = useSnapshot(props.sessionId);
  if (!snapshot) return null;
  if (props.panelShown) return null;
  const pending = gatesOpen(snapshot).length > 0;
  const verified = isFiveOfFive(snapshot);
  if (!pending && verified) return null;
  if (!hasVerdict(snapshot) && !pending) return null;
  const tone = pending ? 'accent' : 'warn';
  return h('span', { 'data-atl': 'panel-dot', 'data-tone': tone, 'aria-label': pending ? 'ATL gate pending' : 'ATL evidence needs attention' },
    h('span', { 'data-atl': 'panel-dot-core', 'aria-hidden': 'true' }),
  );
}

/* ------------------------------------------------------------------------- */
/* R21 — sidebar.session.row.leading (root scope, idle rows only)             */
/* ------------------------------------------------------------------------- */

/**
 * R21: the lead dot on an idle session row. The host mounts this seat only for
 * idle rows; the occupant keeps the 6px gutter reserved and toggles visibility.
 */
function SessionLeadDot(props) {
  const snapshot = useSnapshot(props.sessionId);
  if (!snapshot) return null;
  const pending = gatesOpen(snapshot).length > 0;
  const verified = isFiveOfFive(snapshot);
  const hidden = pending || verified || !hasVerdict(snapshot);
  return h('span', {
    'data-atl': 'session-lead-dot',
    'data-hidden': hidden ? '1' : '0',
    title: 'sidebar.session.row.leading \u00B7 idle rows only',
    'aria-hidden': 'true',
  });
}

/* ------------------------------------------------------------------------- */
/* R23 — conversation.chat.commandview (keyed by command name)                */
/* ------------------------------------------------------------------------- */

/**
 * One command row. The trust command also opens the Trust tab (R24) on mount;
 * command rows never create a model turn.
 * @param {object} ctx - client context (for the right sidebar).
 * @param {string} commandName - the key this renderer is registered under.
 * @param {boolean} openTrust - whether mounting opens the Trust tab.
 * @returns {Function} the slot component.
 */
function commandView(ctx, commandName, openTrust) {
  return function CommandRow(props) {
    const opened = useRef(false);
    useEffect(() => {
      if (!openTrust || opened.current) return;
      opened.current = true;
      const itemId = props.node && typeof props.node.args === 'string' ? props.node.args.trim().split(/\s+/)[0] : '';
      try {
        ctx.sidebarRight.openTab(TRUST_TAB_KIND, itemId ? { params: { itemId } } : {});
      } catch { /* no sidebar in this frame: the row still renders */ }
    }, []);
    const node = props.node || {};
    const outcome = node.outcome || null;
    const text = outcome && typeof outcome.text === 'string' ? outcome.text : (outcome ? '' : 'Running\u2026');
    return h('div', { 'data-atl': 'command-view', 'data-command': commandName },
      mark('sm'),
      h('code', null, '/' + commandName + (node.args ? ' ' + String(node.args).trim() : '')),
      h('span', null, text),
      h('span', { 'data-atl': 'command-note' }, 'commandview \u00b7 no model turn'),
    );
  };
}

/* ------------------------------------------------------------------------- */
/* R24 — sidebar.right.pane.tab: the Trust tab                                */
/* ------------------------------------------------------------------------- */

/** The Trust tab body: ladder, why-not, receipts (R24). */
function TrustTabBody(props) {
  const snapshot = useSnapshot(props.sessionId);
  const info = typeof props.useTabInfo === 'function' ? props.useTabInfo() : null;
  const params = info && info.tab && info.tab.navigation ? info.tab.navigation.params : null;
  const requested = params && typeof params.itemId === 'string' ? params.itemId : '';
  const [allRungs, setAllRungs] = useState(false);
  const [openRow, setOpenRow] = useState(null);
  const [receiptText, setReceiptText] = useState('');
  if (!snapshot) return null;
  const verdict = verdictOf(snapshot);
  const rung = rungOf(snapshot);
  const trust = snapshot.trustTab && typeof snapshot.trustTab === 'object' ? snapshot.trustTab : null;
  const questions = questionsOf(snapshot);
  const ladder = trust && Array.isArray(trust.ladder) && trust.ladder.length > 0
    ? trust.ladder
    : RUNG_NAMES.map((label, level) => ({ level, label: 'L' + level, name: label, earned: level <= rung.level, why: level === rung.level ? 'you are here' : 'held' }));
  const receipts = trust && Array.isArray(trust.receipts) ? trust.receipts : [];
  const itemId = requested || (verdict && verdict.itemId ? String(verdict.itemId) : '');
  const running = recheckRunning(snapshot);
  const status = verdict ? String(verdict.status) : 'missing';
  const missing = questions.filter((q) => q && q.status === 'missing');
  const nextLevel = Math.min(7, rung.level + 1);
  const nextLabel = 'L' + nextLevel;
  const statement = status === 'stale'
    ? rung.label + ' earned. ' + nextLabel + ' lapsed with the tree.'
    : status === 'failed'
      ? rung.label + ' earned. The last re-sit failed.'
      : missing.length > 0
        ? rung.label + ' earned. ' + nextLabel + ' needs ' + missing.length + ' more proof' + (missing.length === 1 ? '' : 's') + '.'
        : rung.label + ' earned. ' + nextLabel + ' is covered.';
  const byLevel = new Map(ladder.map((entry, index) => [Number.isFinite(entry.level) ? entry.level : index, entry]));
  const currentRow = byLevel.get(rung.level);
  const nextRow = byLevel.get(nextLevel);
  const visible = allRungs ? ladder : [nextRow, currentRow].filter(Boolean);
  const recheck = () => { void postAction({ action: 'recheck', itemId, sessionId: props.sessionId || null }); };
  const openReceipt = () => {
    if (receiptText) { setReceiptText(''); return; }
    const preview = previewDataset();
    const raw = snapshot.receipt && typeof snapshot.receipt.href === 'string' ? snapshot.receipt.href : ('api/atl/trust/receipt?item=' + encodeURIComponent(itemId));
    const target = new URL(raw, document.baseURI);
    if (preview) target.searchParams.set('preview', preview);
    void fetch(target.href, { headers: { accept: 'application/json' }, credentials: 'same-origin' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { setReceiptText(body && typeof body.markdown === 'string' && body.markdown ? body.markdown : 'Receipt unavailable.'); })
      .catch(() => { setReceiptText('Receipt unavailable.'); });
  };
  const reason = trust && Array.isArray(trust.whyNot) && trust.whyNot.length > 0
    ? (typeof trust.whyNot[0] === 'string' ? trust.whyNot[0] : String(trust.whyNot[0].text || ''))
    : '';
  return h('div', { 'data-atl': 'trust-tab', 'data-item': itemId || undefined },
    h('div', { 'data-atl': 'trust-head' },
      h('div', null,
        h('div', { 'data-atl': 'trust-title' }, 'Trust'),
        h('div', { 'data-atl': 'trust-sub' }, 'Feedback loop \u00B7 this session')),
      h('button', {
        type: 'button', 'data-atl': 'recheck-button', 'data-emphasis': 'primary', disabled: running, onClick: recheck,
      }, running ? 'Re-sitting\u2026' : 'Re-sit test'),
    ),
    h('div', { 'data-atl': 'trust-block' },
      h('div', { 'data-atl': 'trust-statement' }, statement),
      h(RungTrack, { rung, status }),
      h('div', { 'data-atl': 'ladder' },
        ...visible.map((entry) => {
          const level = Number.isFinite(entry.level) ? entry.level : 0;
          const name = entry.name || RUNG_NAMES[Math.max(0, Math.min(7, level))];
          const isCurrent = level === rung.level;
          const isNext = level === nextLevel && !isCurrent;
          const meta = isCurrent ? 'you are here' : isNext ? ('next \u00B7 ' + (missing.length || 1) + ' missing') : 'held';
          return h('div', { key: 'ladder-' + level, 'data-atl': 'ladder-row', 'data-state': isCurrent ? 'earned' : isNext ? 'next' : 'held' },
            h('b', null, 'L' + level), h('span', { 'data-atl': 'ladder-name' }, name), h('span', { 'data-atl': 'ladder-meta' }, meta));
        }),
        h('button', { type: 'button', 'data-atl': 'ladder-more', onClick: () => setAllRungs((value) => !value) }, allRungs ? 'Show less' : 'Show all 8 rungs'),
      ),
      reason ? h('div', { 'data-atl': 'trust-why' }, reason) : null,
    ),
    h('div', { 'data-atl': 'trust-block' },
      h('div', { 'data-atl': 'trust-section-head' },
        h('div', { 'data-atl': 'trust-section-title' }, 'Receipt ' + itemId),
        h('button', { type: 'button', 'data-atl': 'open-receipt-button', 'data-emphasis': 'ghost', onClick: openReceipt }, receiptText ? 'Hide' : 'Receipt'),
      ),
      h('div', { 'data-atl': 'receipt-meta', title: [verdict && verdict.by ? String(verdict.by) : '', verdict && verdict.treeHash ? 'tree ' + String(verdict.treeHash) : '', verdict && Number.isFinite(verdict.ageDays) ? verdict.ageDays + 'd ago' : ''].filter(Boolean).join(' \u00B7 ') }, [verdict && verdict.by ? String(verdict.by) : '', verdict && verdict.treeHash ? 'tree ' + String(verdict.treeHash) : '', verdict && Number.isFinite(verdict.ageDays) ? verdict.ageDays + 'd ago' : ''].filter(Boolean).join(' \u00B7 ')),
      ...questions.map((question, index) => {
        const state = proofState(question);
        const missingIndex = questions.findIndex((q) => q && q.status === 'missing');
        const activeRow = openRow === null ? (missingIndex >= 0 ? missingIndex : -1) : openRow;
        const open = activeRow === index;
        const fact = question && question.key ? String(question.key) + '.md' : (question && Array.isArray(question.facts) && question.facts[0] ? shortFact(question.facts[0]) : '');
        const label = question && question.label ? question.label : EVIDENCE_QUESTIONS[index];
        return h('div', { key: 'row-' + index, 'data-atl': 'receipt-item', 'data-open': open ? '1' : '0', 'data-status': question && question.status ? question.status : 'missing' },
          h('button', {
            type: 'button', 'data-atl': 'evidence-row', 'data-status': question && question.status ? question.status : 'missing',
            'aria-expanded': open ? 'true' : 'false',
            onClick: () => setOpenRow((value) => (value === index ? -1 : index)),
          },
            proofIcon(state),
            h('span', { 'data-atl': 'evidence-question' }, label),
            h('span', { 'data-atl': 'evidence-chip' }, fact || (state === 'missing' ? 'no artifact' : '—')),
            h('span', { 'data-atl': 'evidence-chevron', 'aria-hidden': 'true' }, chevronIcon()),
          ),
          open ? h('div', { 'data-atl': 'evidence-detail' },
            h('p', { 'data-atl': 'evidence-answer-full' }, question && question.answer ? String(question.answer) : 'Not run. ' + nextLabel + ' needs this proof, and nothing else.'),
            h('div', { 'data-atl': 'receipt-run' },
              question && question.key ? h('code', null, String(question.key)) : null,
              state !== 'ok' && state !== 'verified' ? h('button', { type: 'button', 'data-atl': 'run-it', onClick: recheck }, 'Run it') : null),
          ) : null,
        );
      }),
      h(ValidTrack, { verdict, status, treeHash: verdict && verdict.treeHash }),
      receiptText ? h(ReceiptView, { text: receiptText, onClose: () => setReceiptText('') }) : null,
    ),
    h('div', { 'data-atl': 'trust-block' },
      h('div', { 'data-atl': 'trust-section-title' }, 'Receipts'),
      ...(receipts.length > 0 ? receipts : (verdict ? [{ itemId: String(verdict.itemId), ok: status === 'verified', treeHash: verdict.treeHash }] : [])).slice(0, 5).map((receipt, index) => h('div', { key: 'receipt-' + index, 'data-atl': 'receipt-row' },
        h('span', { 'data-atl': 'receipt-id' }, String(receipt && receipt.itemId ? receipt.itemId : '')),
        h('span', { 'data-atl': 'receipt-dots' }, ...Array.from({ length: 5 }, (_, i) => h('span', { key: i, 'data-atl': 'receipt-dot', 'data-on': receipt && receipt.ok ? '1' : (i < 4 ? '1' : '0') }))),
        h('span', { 'data-atl': 'receipt-meta' }, receipt && receipt.treeHash ? String(receipt.treeHash) : ''),
      )),
    ),
  );
}

/* ------------------------------------------------------------------------- */
/* R25 — plugins.bundle.config: the ATL settings sheet                        */
/* ------------------------------------------------------------------------- */

/** The five product toggles (SPEC-APP §2 settings rows; one labelled stretch). */
const CONFIG_TOGGLES = [
  { key: 'verdict', label: 'Verdict in chat', desc: 'Verdict card after each finished turn', slot: 'conversation.chat.turnTail' },
  { key: 'gate', label: 'ATL gate', desc: 'Asks before calls above the earned rung; rechecks stale evidence first', slot: 'tools/pre-execute \u00B7 conversation.input.left' },
  { key: 'panel', label: 'Session panel section', desc: 'Trust section, indicator mark and row details', slot: 'conversation.session.panel.*' },
  { key: 'pins', label: 'Evidence pins and PR gate (stretch)', desc: 'Experimental forge slots; needs Change requests & worktrees', slot: 'forge.diff.line.annotation \u00B7 card.actions', stretch: true },
  { key: 'tuiField', label: 'TUI footer field', desc: 'ATL field in the dsh-TUI footer', slot: 'tuiStatus.setField' },
];

/**
 * Read one resolved config toggle from the snapshot only (the server resolves
 * defaults -> plugin Config -> ledger toggle events).
 * @param {object} snapshot - frozen projection.
 * @param {string} id - surface id (verdict/gate/panel/pins/tuiField).
 * @returns {boolean|null} resolved value, or null when the snapshot has none.
 */
function snapshotToggle(snapshot, id) {
  const config = snapshot && snapshot.config && typeof snapshot.config === 'object' ? snapshot.config : null;
  if (!config) return null;
  if (config.toggles && typeof config.toggles[id] === 'boolean') return config.toggles[id];
  const list = Array.isArray(config.surfaces) ? config.surfaces : [];
  const row = list.find((item) => item && String(item.id) === id);
  return row && typeof row.enabled === 'boolean' ? row.enabled : null;
}

/** Long values in a receipt are truncated in place, full value in the title. */
function receiptValue(key, value) {
  const text = String(value == null ? '' : value);
  if (/^Recorded$/i.test(key)) {
    return text
      .replace(/\s*\(ts\s+\d+\)\s*$/i, '')
      .replace(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):\d{2}\.\d+Z$/, '$1 $2')
      .replace('T', ' ')
      .replace(/\.\d+Z$/, '')
      .replace(/Z$/, '');
  }
  if (/^Tree hash$/i.test(key) && text.length > 18) return text.slice(0, 18) + '\u2026';
  if (/^Tree$/i.test(key) && text.length > 18) return text.slice(0, 18) + '\u2026';
  return text;
}

/**
 * Parse the receipt markdown (P1 v1) into the small structure the card shows:
 * a title, the item's meta rows, then one section per "## ..." heading with one
 * block per "### ..." question. Never renders raw markdown at the user.
 * @param {string} markdown - receipt text.
 * @returns {{title: string, meta: string[][], sections: object[]}} parsed receipt.
 */
function parseReceipt(markdown) {
  const out = { title: '', meta: [], sections: [] };
  let section = null;
  let item = null;
  const lines = String(markdown || '').split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('### ')) {
      item = { title: line.slice(4).trim(), rows: [] };
      if (!section) { section = { name: '', items: [] }; out.sections.push(section); }
      section.items.push(item);
      continue;
    }
    if (line.startsWith('## ')) { section = { name: line.slice(3).trim(), items: [] }; out.sections.push(section); item = null; continue; }
    if (line.startsWith('# ')) { out.title = line.slice(2).trim(); continue; }
    if (line.startsWith('- ')) {
      const body = line.slice(2);
      const at = body.indexOf(': ');
      const row = at > 0 ? [body.slice(0, at), body.slice(at + 2)] : [body, ''];
      if (item) item.rows.push(row); else out.meta.push(row);
    }
  }
  return out;
}

/** Renders one receipt as a bounded, scrollable block inside the card. */
function ReceiptView({ text, onClose }) {
  const parsed = parseReceipt(text);
  const rows = (list, prefix) => list.map((row, index) => h(React.Fragment, { key: prefix + index },
    h('dt', null, row[0]),
    h('dd', { title: row[1] }, receiptValue(row[0], row[1])),
  ));
  return h('div', { 'data-atl': 'receipt-detail' },
    h('div', { 'data-atl': 'receipt-head' },
      h('span', { 'data-atl': 'receipt-title' }, parsed.title || 'Trust receipt'),
      h('button', { type: 'button', 'data-atl': 'receipt-close', 'aria-label': 'Close receipt', onClick: onClose }, closeIcon()),
    ),
    h('div', { 'data-atl': 'receipt-body' },
      parsed.meta.length > 0
        ? h('dl', { 'data-atl': 'receipt-meta' },
          rows(parsed.meta.filter((row) => !/^(mode|verified|not verified|escalation|boundary mode)$/i.test(String(row[0]).trim())), 'm'))
        : null,
      parsed.sections
        .filter((section) => !/^boundary$/i.test(String(section.name || '').trim()))
        .map((section, si) => h('div', { key: 's' + si, 'data-atl': 'receipt-section' },
          section.name ? h('div', { 'data-atl': 'receipt-section-name' }, section.name) : null,
          section.items.map((entry, ii) => h('div', { key: 'i' + ii, 'data-atl': 'receipt-item' },
            h('div', { 'data-atl': 'receipt-item-title' }, entry.title),
            h('dl', { 'data-atl': 'receipt-rows' },
              rows(entry.rows.filter((row) => !/^Tree$/i.test(String(row[0]).trim())), 'r')),
          )),
        )),
    ),
  );
}

/**
 * One settings row. It keeps no local state: the flip posts the action and the
 * snapshot poll repaints the resolved value.
 */
function ToggleRow({ toggle, checked }) {
  return h('button', {
    type: 'button', role: 'switch', 'aria-checked': checked ? 'true' : 'false',
    'aria-label': toggle.label, 'data-toggle-key': toggle.key,
    'data-atl': 'settings-toggle-control', 'data-on': checked ? '1' : '0',
    onClick: () => { void postAction({ action: 'toggle', id: toggle.key, enabled: !checked }); },
  }, checked ? 'On' : 'Off');
}

/** R25: the plugin card + live settings sheet, rendered on the bundle's page. */
function BundleConfig(props) {
  const { view } = props;
  if (view !== 'page') return null;
  // The settings sheet mirrors the SERVER-resolved config from the snapshot and
  // never keeps local toggle state; a flip posts the ledger toggle action.
  const snapshot = useSnapshot(undefined);
  if (!snapshot) return null;
  const toggles = CONFIG_TOGGLES.map((toggle) => {
    const checked = snapshotToggle(snapshot, toggle.key) === true;
    return h('div', { key: toggle.key, 'data-atl': 'settings-toggle', 'data-key': toggle.key },
      h('span', { 'data-atl': 'toggle-copy' },
        h('span', { 'data-atl': 'toggle-label' }, toggle.label, toggle.stretch ? h('span', { 'data-atl': 'toggle-stretch' }, 'stretch') : null),
        h('span', { 'data-atl': 'toggle-desc' }, toggle.desc + ' \u00B7 ' + toggle.slot),
      ),
      h(ToggleRow, { toggle, checked }),
    );
  });
  return h('div', { 'data-atl': 'plugin-card' },
    mark(),
    h('div', { 'data-atl': 'plugin-card-copy' },
      h('div', null,
        h('span', { 'data-atl': 'plugin-card-title' }, 'Agent Trust Ladder'),
        h('span', { 'data-atl': 'plugin-card-version' }, '0.9 \u00B7 local'),
      ),
      h('div', { 'data-atl': 'plugin-card-desc' }, 'Earned autonomy per agent and path. Verdicts in chat, gates through the host approval card, evidence on diffs (stretch).'),
    ),
    h('div', { 'data-atl': 'settings-sheet' },
      h('div', null,
        h('span', { 'data-atl': 'settings-note' }, 'Changes apply live (plugins.bundle.config)'),
      ),
      ...toggles,
      h('div', { 'data-atl': 'settings-footer' },
        h('div', null, 'That is the whole control plane.'),
        h('div', null, 'Everything else happens in chat with /trust, /verify and /gates.'),
      ),
    ),
  );
}

/* ------------------------------------------------------------------------- */
/* Registration                                                              */
/* ------------------------------------------------------------------------- */

/**
 * Register one slot contribution, isolating failures: one unavailable slot
 * never prevents the rest of the plugin from loading.
 * @param {object} ctx - client context.
 * @param {string} slot - slot key.
 * @param {object} options - register options (name is filled).
 * @param {Function} Component - slot component.
 */
function contribute(ctx, slot, options, Component) {
  try {
    // The inner try matters: the injector callback runs later, and a slot
    // conflict thrown there can fail the host's whole web boot (seen live:
    // "single slot conversation.approval.detail already has a registration").
    ctx.slots.inject(slot, () => {
      try {
        return ctx.slots.register({ ...options, name: slot }, Component);
      } catch (error) {
        try { ctx.logger?.warn?.('atl: slot ' + slot + ' registration failed: ' + (error && error.message ? error.message : String(error))); } catch { /* logging must not throw */ }
        return undefined;
      }
    });
  } catch (error) {
    try { ctx.logger?.warn?.('atl: slot ' + slot + ' unavailable: ' + (error && error.message ? error.message : String(error))); } catch { /* logging must not throw */ }
  }
}

/**
 * Client plugin body.
 * @param {object} ctx - client context.
 */
export function apply(ctx) {
  ctx.effect(() => installAtlStyles());

  // R01/R02/R03: the verdict card (turnTail) — nothing in assistant-actions.
  contribute(ctx, 'conversation.chat.turnTail', { id: PACKAGE + '/verdict', order: 0 }, (props) => h(TurnTailCard, { ...props, ctx }));
  // R07: the approval card's correlated detail — the change, laid out.
  // Priority -1 shadows the host's default detail (lowest priority renders);
  // at the default 0 it would collide and fail the host's boot.
  contribute(ctx, 'conversation.approval.detail', { priority: -1 }, ApprovalDetail);
  // R04/R06: the gate chip and the /verify chip in the composer's left seat.
  contribute(ctx, 'conversation.input.left', { id: PACKAGE + '/gate', order: 10 }, GateChip);
  contribute(ctx, 'conversation.input.left', { id: PACKAGE + '/verify', order: 20 }, VerifyChip);
  // R09/R20: the recheck strip and the host Toast.
  contribute(ctx, 'conversation.input.dock', { id: PACKAGE + '/recheck', order: 0 }, RecheckDock);
  // R15/R16/R17/R18: the Trust section, its count, and the panel indicator.
  contribute(ctx, 'conversation.session.panel.section', { id: SECTION_ID, order: 100, label: () => 'Trust' }, TrustSection);
  contribute(ctx, 'conversation.session.panel.section.actions', { key: SECTION_ID }, SectionCount);
  contribute(ctx, 'conversation.session.panel.indicator', { id: PACKAGE + '/panel', order: 30 }, PanelIndicator);
  // R23: command rows (keyed by command name; the trust command opens R24's tab).
  contribute(ctx, 'conversation.chat.commandview', { key: 'trust' }, commandView(ctx, 'trust', true));
  contribute(ctx, 'conversation.chat.commandview', { key: 'verify' }, commandView(ctx, 'verify', false));
  contribute(ctx, 'conversation.chat.commandview', { key: 'gates' }, commandView(ctx, 'gates', false));
  // R21: the session-row lead dot (root scope, inline; the host mounts idle rows only).
  contribute(ctx, 'sidebar.session.row.leading', { id: PACKAGE + '/lead', order: 0 }, SessionLeadDot);
  // R24: the Trust tab type plus its body.
  try {
    ctx.effect(() => ctx.sidebarRightTabs.register({
      id: TRUST_TAB_ID,
      kind: TRUST_TAB_KIND,
      title: () => 'Trust',
    }));
  } catch (error) {
    try { ctx.logger?.warn?.('atl: trust tab type unavailable: ' + (error && error.message ? error.message : String(error))); } catch { /* ignore */ }
  }
  contribute(ctx, 'sidebar.right.pane.tab', { key: TRUST_TAB_ID }, (props) => h(TrustTabBody, { ...props, ctx }));
  // R25: the bundle configuration sheet, keyed by the bundle package name.
  contribute(ctx, 'plugins.bundle.config', { key: PACKAGE }, BundleConfig);
}
