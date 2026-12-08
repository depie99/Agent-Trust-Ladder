// ATL DSH web client bundle: chat turn verdict, approval detail, session panel section, settings card.
/**
 * ATL web client plugin (P3) — the DSH 0.2.3-alpha.3 public slot surface.
 *
 * Contract: docs/dsh-trust-surfaces.md sections 1-3 and the frozen row map below.
 * Every surface is driven by ONE source:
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

export const name = '@depie99/dsh-atl-trust';
export const inject = ['slots', 'sidebarRightTabs', 'sidebarRight'];

/** Package name doubled as the bundle id and the plugins.bundle.config key. */
const PACKAGE = '@depie99/dsh-atl-trust';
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

/** The ledger keys for those five questions, same order (ledger.mjs). */
const EVIDENCE_KEYS = [
  'what-changed',
  'why',
  'what-could-break',
  'downstream-impact',
  'objective-achieved',
];

/** Rung names L0-L5: the enforced ladder. Higher labels stay out of the UI. */
const RUNG_NAMES = [
  'Assist',
  'Safe implementer',
  'Feedback loop',
  'Behavior verifier',
  'Bounded investigator',
  'Coordinated delivery',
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
    // NOTE: never name this `body`: the fetch options above read the parameter
    // of the same name, and a block-scoped redeclaration puts it in the TDZ, so
    // the request throws before it is sent (an earlier version did exactly that).
    // A refused action still carries { error }, which the evidence form shows
    // verbatim instead of a generic failure.
    const result = await response.json().catch(() => null);
    if (!response.ok) return result;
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
    cap: rung.cap === undefined ? null : rung.cap,
    ceiling: Number.isFinite(rung.ceiling) ? rung.ceiling : 7,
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



/** The ATL mark — the single labelled colour exception (R36), drawn from tokens. */
function mark(size = '') {
  return h('span', { 'data-atl': 'mark', 'data-size': size || undefined, 'aria-hidden': 'true' }, 'A');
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

/** Local wall-clock HH:MM for a Unix-ms instant ('' when unknown). */
function clockOf(ms) {
  if (!Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch { return ''; }
}

/** Whole days between an instant and now (null when unknown). */
function daysAgoOf(ms) {
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 86400000));
}

/** The label for one ledger question key, from the live projection. */
function labelOf(questions, key) {
  const row = (Array.isArray(questions) ? questions : []).find((question) => question && question.key === key);
  return row && row.label ? String(row.label) : String(key || '');
}



/**
 * P1: only the session's latest closed turn renders a verdict; every older turn
 * renders nothing. The map keeps the highest turn number seen per session.
 */
const latestTurnNumber = new Map();

/** Open the Trust tab for one item through the host's right pane. */
function TrustAutoOpen(props) {
  const snapshot = useSnapshot(props.sessionId);
  const item = snapshot && snapshot.trustTab && snapshot.trustTab.itemId ? String(snapshot.trustTab.itemId) : '';
  const seen = useRef(item);
  useEffect(() => {
    if (!item || item === seen.current) return;
    seen.current = item;
    openTrustTab(props.ctx, item);
  }, [item]);
  return null;
}

function openTrustTab(ctx, itemId) {
  try {
    if (!ctx || !ctx.sidebarRight || typeof ctx.sidebarRight.openTab !== 'function') return;
    ctx.sidebarRight.openTab(TRUST_TAB_KIND, itemId ? { params: { itemId } } : {});
  } catch { /* no sidebar in this frame: the line still renders */ }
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
  const level = rung && Number.isFinite(rung.level) ? Math.max(0, Math.min(5, rung.level)) : 0;
  const lapsed = status === 'stale';
  const segments = [];
  for (let i = 0; i < 6; i += 1) {
    let state = 'empty';
    if (i <= level) state = lapsed && i === level ? 'capped' : 'earned';
    else if (i === level + 1) state = lapsed ? 'capped' : 'next';
    segments.push(h('i', { key: i, 'data-atl': 'rung-seg', 'data-state': state }));
  }
  return h('div', { 'data-atl': 'rung-track' },
    ...segments,
    h('span', { 'data-atl': 'rung-earned', style: { gridColumn: String(level + 1) } }, 'L' + level + ' earned'),
    level < 5 ? h('span', { 'data-atl': 'rung-next', style: { gridColumn: String(level + 2) } }, 'L' + (level + 1) + (lapsed ? ' lapsed' : ' needed')) : null,
  );
}

function ProofTrack({ questions, onOpen }) {
  const Cell = typeof onOpen === 'function' ? 'button' : 'div';
  return h('div', { 'data-atl': 'proof-track' },
    ...PROOF_LABELS.map((label, index) => {
      const question = questions[index];
      const state = proofState(question);
      const answer = question && typeof question.answer === 'string' ? question.answer : '';
      const method = state === 'missing' ? (question && question.status === 'missing' ? 'not run' : 'no artifact')
        : state === 'stale' ? 'stale'
          : state === 'failed' ? 'failed'
            : PROOF_METHODS[index];
      return h(Cell, {
        key: label, 'data-atl': 'proof-cell', 'data-state': state,
        title: label + (answer ? ' \u00B7 ' + answer : ' \u00B7 no answer'),
        ...(Cell === 'button' ? { type: 'button', onClick: () => onOpen(index) } : {}),
      }, proofIcon(state), h('span', { 'data-atl': 'proof-label' }, label), h('small', { 'data-atl': 'proof-method' }, method));
    }),
  );
}

function ValidTrack({ verdict, status, treeHash, explain }) {
  const daysLeft = verdict && Number.isFinite(verdict.expiresInDays) ? verdict.expiresInDays : null;
  const voided = status === 'stale';
  const filled = voided ? 0 : (daysLeft === null ? 7 : Math.max(0, Math.min(7, Math.ceil(daysLeft))));
  const warn = !voided && daysLeft !== null && daysLeft <= 2;
  // The card names the tree it was recorded on; the Trust tab says what the
  // clock actually covers, because the tree hash is already in the receipt meta.
  const tail = explain ? ' \u00B7 valid until a covered file changes' : (treeHash ? ' \u00B7 tree ' + treeHash : '');
  const text = voided
    ? 'Void \u00B7 tree moved'
    : (daysLeft === null ? 'No expiry recorded' : daysLeft + ' day' + (daysLeft === 1 ? '' : 's') + ' left' + tail);
  return h('div', { 'data-atl': 'valid-track', 'data-state': voided ? 'void' : warn ? 'warn' : 'ok' },
    h('span', { 'data-atl': 'valid-ticks', 'aria-hidden': 'true' },
      ...Array.from({ length: 7 }, (_, i) => h('i', { key: i, 'data-atl': 'valid-tick', 'data-on': !voided && i < filled ? '1' : '0' }))),
    h('span', { 'data-atl': 'valid-text' }, text),
  );
}

function nativeCopy(status, questions, rung, verdict) {
  const rows = Array.isArray(questions) ? questions : [];
  const missing = rows.filter((q) => q && q.status === 'missing');
  const next = 'L' + Math.min(5, (rung.level || 0) + 1);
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

/** Fetch one receipt's markdown through the host route (preview-aware). */
function fetchReceipt(itemId, href, setText) {
  const preview = previewDataset();
  const raw = href || ('api/atl/trust/receipt?item=' + encodeURIComponent(itemId));
  const target = new URL(raw, document.baseURI);
  if (preview) target.searchParams.set('preview', preview);
  void fetch(target.href, { headers: { accept: 'application/json' }, credentials: 'same-origin' })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => { setText(body && typeof body.markdown === 'string' && body.markdown ? body.markdown : 'Receipt unavailable.'); })
    .catch(() => { setText('Receipt unavailable.'); });
}

function NativeCard(props) {
  const { scope, itemId, questions, status, rung, running, sessionId, ctx, detail, verdict } = props;
  const [receiptText, setReceiptText] = useState('');
  const copy = nativeCopy(status, questions, rung, verdict);
  const openReceipt = () => {
    if (receiptText) { setReceiptText(''); return; }
    fetchReceipt(itemId, props.receiptHref, setReceiptText);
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
        }, running ? h(React.Fragment, null, h('span', { 'data-atl': 'spinner', 'aria-hidden': 'true' }), 'Re-verifying\u2026') : 'Re-verify evidence'),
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
  const fallback = props.command ? h('pre', { 'data-atl': 'approval-command' }, String(props.command)) : null;
  if (!snapshot) return fallback;
  if (!surfaceEnabled(snapshot, ['gate'])) return null;
  // The host opens one approval at a time and a queue can hold older gates: the
  // pending call is the newest gate, never the first one by id.
  const openGates = gatesOpen(snapshot).filter((entry) => entry && entry.kind === 'gate');
  const gate = openGates.length > 0 ? openGates[openGates.length - 1] : null;
  // The host owns the decision chrome; this slot only carries ATL's gate. Any
  // other approval keeps the host's own detail.
  if (!gate) return fallback;
  const questions = questionsOf(snapshot);
  const rung = rungOf(snapshot);
  const verdict = verdictOf(snapshot) || {};
  const status = String(verdict.status || 'missing');
  const level = Number.isFinite(rung.level) ? Math.max(0, Math.min(5, rung.level)) : 0;
  const nextLabel = 'L' + Math.min(5, level + 1);
  const missingKeys = Array.isArray(gate.missing) && gate.missing.length > 0
    ? gate.missing
    : questions.filter((question) => question && question.status === 'missing').map((question) => question.key);
  const staleKeys = Array.isArray(gate.stale) ? gate.stale : [];
  const failedKeys = Array.isArray(gate.failed) ? gate.failed : [];
  const need = failedKeys.length > 0
    ? 'The last re-sit failed on ' + labelOf(questions, failedKeys[0]) + '.'
    : staleKeys.length > 0
      ? staleKeys.length + ' answer' + (staleKeys.length === 1 ? ' is' : 's are') + ' stale; a re-sit re-records them.'
      : missingKeys.length === 0
        ? 'All five proofs hold; the ' + nextLabel + ' cap holds this call.'
        : missingKeys.length === 1
          ? 'One proof is missing: ' + labelOf(questions, missingKeys[0])
          : missingKeys.length + ' proofs are missing; next is ' + labelOf(questions, missingKeys[0]) + '.';
  const preview = typeof gate.preview === 'string' ? gate.preview : '';
  const lines = preview ? preview.split('\n') : [];
  const file = typeof gate.title === 'string' ? gate.title.replace(/^edit\s+/, '') : '';
  const breakRow = questions.find((question) => question && question.key === 'what-could-break');
  const breakAnswer = breakRow && typeof breakRow.answer === 'string' ? breakRow.answer : '';
  return h('div', { 'data-atl': 'junction', 'data-item': gate.itemId ? String(gate.itemId) : undefined, 'data-status': status },
    h('div', { 'data-atl': 'junction-meta' }, 'Needs your approval' + (gate.itemId ? ' \u00B7 ' + String(gate.itemId) : '')),
    h('p', { 'data-atl': 'junction-need' }, need),
    h('div', { 'data-atl': 'junction-strips' },
      h('div', { 'data-atl': 'junction-strip' },
        h('span', { 'data-atl': 'junction-strip-label' }, 'Rung'),
        h(RungTrack, { rung, status })),
      h('div', { 'data-atl': 'junction-strip' },
        h('span', { 'data-atl': 'junction-strip-label' }, 'Proof'),
        h(ProofTrack, { questions })),
      h('div', { 'data-atl': 'junction-strip' },
        h('span', { 'data-atl': 'junction-strip-label' }, 'Valid'),
        h(ValidTrack, { verdict, status, treeHash: verdict.treeHash })),
    ),
    lines.length > 0
      ? h('div', { 'data-atl': 'junction-change' },
        h('div', { 'data-atl': 'junction-file', title: file || 'Proposed change' }, file || 'Proposed change'),
        ...lines.map((line, index) => h('div', {
          key: 'l' + index,
          'data-atl': 'junction-line',
          'data-kind': line.indexOf('+ ') === 0 ? 'add' : line.indexOf('- ') === 0 ? 'remove' : 'context',
        }, line)),
      )
      : null,
    breakAnswer
      ? h('p', { 'data-atl': 'junction-break' },
        h('span', { 'data-atl': 'junction-break-label' }, 'Could break: '), breakAnswer)
      : null,
    h('p', { 'data-atl': 'junction-note' }, 'Recorded as approved by you. Not refunded. It does not raise your rung.'),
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
  // R04: while ATL is holding a call, the chip says so in words ("ATL holding
  // <what> · <why>") instead of advertising the rung; the same held/missing text
  // is on the approval card through displayReason.
  const gates = gatesOpen(snapshot);
  if (gates.length > 0) {
    const gate = gates[0] || {};
    const rawWhat = typeof gate.title === 'string' && gate.title ? gate.title : 'a call';
    const whyRaw = typeof gate.why === 'string' && gate.why ? gate.why : 'needs more evidence';
    const full = 'ATL is holding this call — ' + rawWhat + ': ' + whyRaw;
    return h('span', {
      'data-atl': 'gate-chip', 'data-state': 'blocked', title: full,
    },
      mark('xs'),
      h('span', { 'data-atl': 'chip-rung', 'aria-hidden': 'true' },
        ...Array.from({ length: 6 }, (_, i) => h('i', { key: i, 'data-on': i <= rung.level ? '1' : i === rung.level + 1 ? 'next' : '0' }))),
      h('span', { 'data-atl': 'gate-chip-text' }, 'ATL holding ' + rawWhat + ' · ' + whyRaw));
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
      facts: [{ kind: 'duration', label: 'level ' + rung.level + ' of 5' }],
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
  return h('div', { 'data-atl': 'trust-section' },
    h('div', { 'data-atl': 'trust-open-row' },
      h('button', { type: 'button', 'data-atl': 'trust-open', onClick: () => openTrustTab(props.ctx, itemId || null) }, 'Open Trust')),
    ...rows);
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
/**
 * The front door: write the five proofs from the tab itself. The first save
 * creates the item, which is what arms the gate; a complete set runs the check
 * immediately so the receipt appears without a second trip.
 * @param {object} props - itemId, questions, sessionId, onDone.
 * @returns {object} the form element.
 */
function EvidenceForm({ itemId, questions, sessionId, onDone }) {
  const existing = Array.isArray(questions) ? questions : [];
  const [item, setItem] = useState(itemId || '');
  const [rows, setRows] = useState(() => EVIDENCE_KEYS.map((key, index) => {
    const question = existing[index];
    const fact = question && Array.isArray(question.facts) && question.facts[0] ? shortFact(question.facts[0]) : '';
    return {
      key: key,
      answer: question && typeof question.answer === 'string' ? question.answer : '',
      artifact: fact,
    };
  }));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const update = (index, patch) => setRows((old) => old.map((row, i) => (i === index ? Object.assign({}, row, patch) : row)));
  const save = async () => {
    const name = item.trim();
    if (!name) { setNote('Name the item first, for example T-001.'); return; }
    const answers = rows.filter((row) => row.answer.trim()).map((row) => {
      const out = { question: row.key, answer: row.answer.trim() };
      if (row.artifact.trim()) out.artifact = row.artifact.trim();
      return out;
    });
    if (answers.length === 0) { setNote('Write at least one answer.'); return; }
    setBusy(true);
    setNote('');
    const result = await postAction({ action: 'record-evidence', itemId: name, answers: answers, sessionId: sessionId || null });
    if (!result || result.error) {
      setBusy(false);
      setNote(result && result.error ? String(result.error) : 'Could not record the evidence.');
      return;
    }
    if (result.complete) {
      setNote('Saved. Running the check\u2026');
      await postAction({ action: 'recheck', itemId: name, sessionId: sessionId || null });
      setBusy(false);
      if (onDone) onDone();
      return;
    }
    setBusy(false);
    setNote('Saved ' + answers.length + ' proof' + (answers.length === 1 ? '' : 's') + '; ' + (EVIDENCE_KEYS.length - answers.length) + ' to go.');
  };
  return h('div', { 'data-atl': 'evidence-form' },
    h('div', { 'data-atl': 'evidence-form-head' },
      h('div', { 'data-atl': 'trust-section-title' }, 'Record evidence'),
      h('span', { 'data-atl': 'evidence-form-note', role: 'status' }, note)),
    h('label', { 'data-atl': 'evidence-field' },
      h('span', { 'data-atl': 'evidence-field-label' }, 'Item'),
      h('input', {
        value: item,
        placeholder: 'T-001',
        'aria-label': 'Item id',
        onChange: (event) => setItem(event.target.value),
      })),
    ...rows.map((row, index) => h('div', { key: row.key, 'data-atl': 'evidence-field', 'data-key': row.key },
      h('span', { 'data-atl': 'evidence-field-label' }, EVIDENCE_QUESTIONS[index]),
      h('textarea', {
        rows: 2,
        value: row.answer,
        placeholder: 'What actually happened, in one or two sentences.',
        'aria-label': EVIDENCE_QUESTIONS[index],
        onChange: (event) => update(index, { answer: event.target.value }),
      }),
      h('input', {
        value: row.artifact,
        placeholder: 'evidence/' + row.key + '.md (optional)',
        'aria-label': 'Artifact for ' + EVIDENCE_QUESTIONS[index],
        onChange: (event) => update(index, { artifact: event.target.value }),
      }))),
    h('div', { 'data-atl': 'evidence-form-actions' },
      h('button', { type: 'button', 'data-atl': 'evidence-save', 'data-emphasis': 'primary', disabled: busy, onClick: () => { void save(); } },
        busy ? 'Saving\u2026' : 'Save & run check'),
      onDone ? h('button', { type: 'button', 'data-atl': 'evidence-cancel', onClick: onDone }, 'Cancel') : null),
  );
}

function TrustTabBody(props) {
  const snapshot = useSnapshot(props.sessionId);
  const info = typeof props.useTabInfo === 'function' ? props.useTabInfo() : null;
  const params = info && info.tab && info.tab.navigation ? info.tab.navigation.params : null;
  const requested = params && typeof params.itemId === 'string' ? params.itemId : '';
  const [allRungs, setAllRungs] = useState(false);
  const [openRow, setOpenRow] = useState(null);
  const [receiptText, setReceiptText] = useState('');
  const [recording, setRecording] = useState(false);
  if (!snapshot) return null;
  const verdict = verdictOf(snapshot);
  const rung = rungOf(snapshot);
  const trust = snapshot.trustTab && typeof snapshot.trustTab === 'object' ? snapshot.trustTab : null;
  // The ladder is the workspace's earned autonomy; a receipt is "this
  // session's" only when this session selected it (recorded or /trust).
  const selectedBySession = !trust || trust.selectedBySession !== false;
  const questions = questionsOf(snapshot);
  const ladder = trust && Array.isArray(trust.ladder) && trust.ladder.length > 0
    ? trust.ladder
    : RUNG_NAMES.map((label, level) => ({ level, label: 'L' + level, name: label, earned: level <= rung.level, why: level === rung.level ? 'you are here' : 'held' }));
  const receipts = trust && Array.isArray(trust.receipts) ? trust.receipts : [];
  const itemId = requested || (verdict && verdict.itemId ? String(verdict.itemId) : '');
  // Re-sit and Receipt are operations on a receipt. With none selected there is
  // nothing to re-run or open, so the tab shows an empty state instead of two
  // controls that can only fail.
  const canAct = Boolean(itemId);
  // No item means no gate and no receipt: the form is the only useful thing on
  // the tab, so it opens itself. With an item it stays behind the header button.
  const showForm = recording || !canAct;
  const running = recheckRunning(snapshot);
  const status = verdict ? String(verdict.status) : 'missing';
  const missing = questions.filter((q) => q && q.status === 'missing');
  const nextLevel = Math.min(5, rung.level + 1);
  const nextLabel = 'L' + nextLevel;
  // The class ceiling is a rung number. Below it the next rung is available;
  // at it the ceiling is what holds the next rung. The cap name alone cannot
  // tell those apart because it stays 'class' unless a stricter binding wins.
  const ceiling = Number.isFinite(rung.ceiling) ? rung.ceiling : 5;
  const capWords = { context: 'the evidence scope', freshness: 'freshness', irreversibility: 'irreversibility' };
  const statement = status === 'stale'
    ? rung.label + ' earned. ' + nextLabel + ' lapsed with the tree.'
    : status === 'failed'
      ? rung.label + ' earned. The last re-sit failed.'
      : missing.length > 0
        ? rung.label + ' earned. ' + nextLabel + ' needs ' + missing.length + ' more proof' + (missing.length === 1 ? '' : 's') + '.'
        : rung.level >= 5
          ? rung.label + ' earned. This is the top rung.'
          : rung.label + ' earned. ' + (nextLevel > ceiling
            ? nextLabel + ' is held by the task-class ceiling.'
            : rung.cap && rung.cap !== 'class'
              ? nextLabel + ' is held by ' + (capWords[rung.cap] || 'a cap') + '.'
              : nextLabel + ' is covered.');
  const byLevel = new Map(ladder.map((entry, index) => [Number.isFinite(entry.level) ? entry.level : index, entry]));
  const currentRow = byLevel.get(rung.level);
  const nextRow = byLevel.get(nextLevel);
  const visible = allRungs ? ladder : [nextRow, currentRow].filter(Boolean);
  const recheck = () => { void postAction({ action: 'recheck', itemId, sessionId: props.sessionId || null }); };
  const openReceipt = () => {
    if (receiptText) { setReceiptText(''); return; }
    fetchReceipt(itemId, snapshot.receipt && typeof snapshot.receipt.href === 'string' ? snapshot.receipt.href : '', setReceiptText);
  };
  const reason = trust && Array.isArray(trust.whyNot) && trust.whyNot.length > 0
    ? (typeof trust.whyNot[0] === 'string' ? trust.whyNot[0] : String(trust.whyNot[0].text || ''))
    : '';
  const recordedClock = verdict && Number.isFinite(verdict.recordedAt) ? clockOf(verdict.recordedAt) : '';
  const receiptMeta = [
    verdict && verdict.by ? String(verdict.by) : '',
    verdict && verdict.treeHash ? 'tree ' + String(verdict.treeHash) : '',
    recordedClock ? 'recorded ' + recordedClock : (verdict && Number.isFinite(verdict.ageDays) ? verdict.ageDays + 'd ago' : ''),
  ].filter(Boolean).join(' \u00B7 ');
  // Only a verdict with an item is a receipt. A bare L0 verdict has itemId null
  // and must not render a phantom "null · 0 of 5" row.
  const receiptRows = receipts.length > 0
    ? receipts
    : (verdict && verdict.itemId ? [{ itemId: String(verdict.itemId), ok: status === 'verified', passed: verdict.passed, total: verdict.total, updatedAt: verdict.recordedAt }] : []);
  return h('div', { 'data-atl': 'trust-tab', 'data-item': itemId || undefined },
    h('div', { 'data-atl': 'trust-head' },
      h('div', null,
        h('div', { 'data-atl': 'trust-title' }, 'Trust'),
        h('div', { 'data-atl': 'trust-sub' }, 'Feedback loop \u00B7 this workspace')),
      h('div', { 'data-atl': 'trust-actions' },
        canAct
          ? h('button', {
              type: 'button', 'data-atl': 'evidence-open', 'data-emphasis': 'ghost',
              onClick: () => setRecording((value) => !value),
            }, recording ? 'Hide form' : 'Record evidence')
          : null,
        canAct && selectedBySession
          ? h('button', {
              type: 'button', 'data-atl': 'recheck-button', 'data-emphasis': 'primary', disabled: running, onClick: recheck,
            }, running ? 'Re-verifying\u2026' : 'Re-verify evidence')
          : null,
      ),
    ),
    h('div', { 'data-atl': 'trust-block' },
      h('div', { 'data-atl': 'trust-statement' }, statement),
      h(RungTrack, { rung, status }),
      h('div', { 'data-atl': 'ladder' },
        ...visible.map((entry) => {
          const level = Number.isFinite(entry.level) ? entry.level : 0;
          const name = entry.name || RUNG_NAMES[Math.max(0, Math.min(5, level))];
          const isCurrent = level === rung.level;
          const isNext = level === nextLevel && !isCurrent;
          // The store already words the next row ("next \u00B7 class ceiling", "next \u00B7 1 missing"); trust it.
          const storedWhy = entry.why && String(entry.why).trim() ? String(entry.why) : '';
          const meta = isCurrent ? 'you are here' : storedWhy || (isNext ? 'next' : 'held');
          return h('div', { key: 'ladder-' + level, 'data-atl': 'ladder-row', 'data-state': isCurrent ? 'earned' : isNext ? 'next' : 'held' },
            h('b', null, 'L' + level), h('span', { 'data-atl': 'ladder-name' }, name), h('span', { 'data-atl': 'ladder-meta' }, meta));
        }),
        h('button', { type: 'button', 'data-atl': 'ladder-more', onClick: () => setAllRungs((value) => !value) }, allRungs ? 'Show less' : 'Show all 6 rungs'),
      ),
      reason ? h('div', { 'data-atl': 'trust-why' }, reason) : null,
    ),
    showForm
      ? h(EvidenceForm, {
          itemId: selectedBySession ? itemId : '',
          questions: selectedBySession ? questions : [],
          sessionId: props.sessionId,
          onDone: canAct ? () => setRecording(false) : undefined,
        })
      : null,
    canAct && !selectedBySession ? h('div', { 'data-atl': 'trust-block' },
      h('div', { 'data-atl': 'trust-section-title' }, 'No receipt selected in this session'),
      h('p', { 'data-atl': 'receipt-empty' }, 'The ladder is the workspace\u2019s. Pick a receipt below to work on it here, or record evidence.'),
    ) : null,
    canAct && selectedBySession ? h('div', { 'data-atl': 'trust-block' },
      h('div', { 'data-atl': 'trust-section-head' },
        h('div', { 'data-atl': 'trust-section-title' }, (selectedBySession ? 'Receipt ' : 'Latest receipt \u00B7 ') + itemId),
        h('button', { type: 'button', 'data-atl': 'open-receipt-button', 'data-emphasis': 'ghost', onClick: openReceipt }, receiptText ? 'Hide' : 'Receipt'),
      ),
      h(React.Fragment, null,
            h('div', { 'data-atl': 'receipt-meta', title: receiptMeta }, receiptMeta),
            selectedBySession ? null : h('div', { 'data-atl': 'receipt-note' }, 'Not selected in this session. /trust ' + itemId + ' pins it here.'),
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
            state !== 'ok' && state !== 'verified'
              ? h('div', { 'data-atl': 'receipt-run' },
                h('code', { title: 'Runs the evidence recheck for ' + (itemId || 'this receipt') }, '$ /verify'))
              : null,
            h('p', { 'data-atl': 'evidence-answer-full' }, question && question.answer ? String(question.answer) : 'Not run. ' + nextLabel + ' needs this proof, and nothing else.'),
            state !== 'ok' && state !== 'verified' ? h('button', { type: 'button', 'data-atl': 'run-it', onClick: recheck }, 'Run it') : null,
          ) : null,
        );
            }),
            h(ValidTrack, { verdict, status, explain: true })),
      receiptText ? h(ReceiptView, { text: receiptText, onClose: () => setReceiptText('') }) : null,
    ) : null,
    receiptRows.length > 0 ? h('div', { 'data-atl': 'trust-block' },
      h('div', { 'data-atl': 'trust-section-title' }, 'Receipts'),
      ...receiptRows.slice(0, 5).map((receipt, index) => {
        const fullId = String(receipt && receipt.itemId ? receipt.itemId : '');
        const shortId = fullId.length > 18 ? fullId.slice(0, 17) + '\u2026' : fullId;
        const passed = Number.isFinite(receipt && receipt.passed) ? receipt.passed : (receipt && receipt.ok ? 5 : 4);
        const total = Number.isFinite(receipt && receipt.total) ? receipt.total : 5;
        const age = daysAgoOf(receipt && receipt.updatedAt);
        // A finished receipt names the rung it earned; a partial one counts proofs.
        const rawRung = receipt && receipt.rung ? String(receipt.rung) : '';
        const rungLabel = rawRung ? (/^L\d/.test(rawRung) ? rawRung : 'L' + rawRung) : 'verified';
        const meta = passed >= total
          ? [rungLabel, age !== null ? age + 'd ago' : ''].filter(Boolean).join(' \u00B7 ')
          : passed + ' of ' + total;
        return h('button', {
          key: 'receipt-' + index,
          type: 'button',
          'data-atl': 'receipt-row',
          title: 'Work on ' + fullId + ' in this session',
          onClick: () => { void postAction({ action: 'select-item', itemId: fullId, sessionId: props.sessionId || null }); },
        },
          h('span', { 'data-atl': 'receipt-id', title: fullId }, shortId),
          h('span', { 'data-atl': 'receipt-dots' }, ...Array.from({ length: total }, (_, i) => h('span', { key: i, 'data-atl': 'receipt-dot', 'data-on': i < passed ? '1' : '0' }))),
          h('span', { 'data-atl': 'receipt-meta' }, meta),
        );
      }),
    ) : null,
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
        h('span', { 'data-atl': 'plugin-card-version' }, (typeof __ATL_VERSION__ !== 'undefined' ? __ATL_VERSION__ : 'dev') + ' \u00B7 local'),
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
  // Deterministic opener: the composer seat renders even when no command row does.
  contribute(ctx, 'conversation.input.left', { id: PACKAGE + '/trust-auto', order: 999 }, (props) => h(TrustAutoOpen, { ...props, ctx }));
  contribute(ctx, 'conversation.input.left', { id: PACKAGE + '/trust-open', order: 25 }, (props) => h('button', {
    type: 'button', 'data-atl': 'trust-open-chip',
    style: { border: '1px solid currentColor', borderRadius: 8, padding: '2px 8px', background: 'transparent', color: 'inherit', fontSize: 12, cursor: 'pointer' },
    onClick: () => openTrustTab(ctx, null),
  }, 'Trust'));
  contribute(ctx, 'conversation.input.left', { id: PACKAGE + '/verify', order: 20 }, VerifyChip);
  // R09/R20: the recheck strip and the host Toast.
  contribute(ctx, 'conversation.input.dock', { id: PACKAGE + '/recheck', order: 0 }, RecheckDock);
  // R15/R16/R17/R18: the Trust section, its count, and the panel indicator.
  contribute(ctx, 'conversation.session.panel.section', { id: SECTION_ID, order: 100, label: () => 'Trust' }, (props) => h(TrustSection, { ...props, ctx }));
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
