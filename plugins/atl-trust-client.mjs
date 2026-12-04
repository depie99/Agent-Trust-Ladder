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
const POLL_MS = 2000;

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

/**
 * Fetch one snapshot. Any failure — transport, non-2xx, unparseable body,
 * snapshot.healthy === false — stores null so every surface hides (fail quiet).
 * @param {string} key - snapshot cache key.
 */
async function refresh(key) {
  const sessionId = key === '__current__' ? '' : key;
  const url = endpoint('api/atl/trust/snapshot' + (sessionId ? '?session=' + encodeURIComponent(sessionId) : ''));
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
    return await response.json();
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
  return snapshot && Array.isArray(snapshot.gates) ? snapshot.gates : [];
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
    const answer = failed && typeof failed.answer === 'string' && failed.answer ? failed.answer : 'the recheck failed';
    return answer + '; edits keep asking until it passes.';
  }
  if (verdict.status === 'stale') {
    return 'Next: re-run receipt ' + String(verdict.itemId) + (verdict.treeHash ? ' on tree ' + String(verdict.treeHash) : '') + '.';
  }
  return 'Next: refresh the evidence for ' + String(verdict.itemId) + '.';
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
 * One evidence row with its inline detail grid (R01).
 * @param {object} props - question projection, index, labels.
 * @returns {object} React element.
 */
function EvidenceRow({ question, index, label }) {
  const [expanded, setExpanded] = useState(false);
  const status = question && question.status ? question.status : 'missing';
  const answer = question && typeof question.answer === 'string' ? question.answer : '';
  const facts = question && Array.isArray(question.facts) ? question.facts.filter((fact) => typeof fact === 'string' && fact) : [];
  const chip = facts.length > 0 ? facts[0] : '';
  return h(React.Fragment, null,
    h('button', {
      type: 'button',
      'data-atl': 'evidence-row',
      'data-status': status,
      'data-question': EVIDENCE_QUESTIONS[index] || '',
      'aria-expanded': expanded ? 'true' : 'false',
      onClick: () => { setExpanded((value) => !value); },
    },
      h('span', { 'data-atl': 'evidence-glyph', 'aria-hidden': 'true' }, STATUS_GLYPH[status] || STATUS_GLYPH.missing),
      h('span', { 'data-atl': 'evidence-question' }, label),
      h('span', { 'data-atl': 'evidence-answer' }, answer || '\u2014'),
      h('span', { 'data-atl': 'evidence-chip' }, chip || status),
      h('span', { 'data-atl': 'evidence-chevron', 'aria-hidden': 'true' }, '\u203A'),
    ),
    expanded
      ? h('div', { 'data-atl': 'evidence-detail' },
        h('dt', null, 'Receipt'), h('dd', null, question && question.facts && question.facts[0] ? String(question.facts[0]) : '\u2014'),
        h('dt', null, 'Tree'), h('dd', null, question && question.facts && question.facts[1] ? String(question.facts[1]) : '\u2014'),
        h('dt', null, 'Result'), h('dd', null, status),
        h('dt', null, 'Ran/Command'), h('dd', null, question && question.key ? String(question.key) : '\u2014'),
      )
      : null,
  );
}

/**
 * The ATL verdict card, or the stopped-turn single line (R02).
 * @param {object} props - TurnTailOwnerProps + session kit.
 * @returns {object|null} React element or null (fail quiet).
 */
function TurnTailCard(props) {
  // Hooks FIRST and unconditionally: the card/line branches below must never
  // change the hook order (a conditional hook throws and the host's slot
  // boundary unmounts the whole entry).
  const snapshot = useSnapshot(props.sessionId);
  const running = recheckRunning(snapshot);
  const complete = isFiveOfFive(snapshot);
  const pulse = usePassPulse(running, complete);
  const [receiptText, setReceiptText] = useState('');
  const tint = running || pulse;
  const turn = props.turn;
  try {
    const debug = globalThis.__ATL_CARD_DEBUG || (globalThis.__ATL_CARD_DEBUG = { renders: [] });
    debug.renders.push({
      at: Date.now(),
      snapshot: Boolean(snapshot),
      status: turn ? String(turn.status) : null,
      endKind: turn && turn.end && turn.end.data && turn.end.data.reason ? String(turn.end.data.reason.kind) : null,
      hasVerdict: snapshot ? hasVerdict(snapshot) : null,
      surface: snapshot ? surfaceEnabled(snapshot, ['verdict']) : null,
    });
    if (debug.renders.length > 30) debug.renders.shift();
  } catch { /* debug only */ }
  if (!snapshot) return null;
  if (!turn || turn.status !== 'closed') return null;
  const end = turn.end && turn.end.data ? turn.end.data : turn.end;
  const endKind = end && end.reason && typeof end.reason.kind === 'string' ? end.reason.kind : 'completed';
  const stopped = endKind !== 'completed';
  const surfaceOn = surfaceEnabled(snapshot, ['verdict']);
  if (!surfaceOn) return null;
  // A closed turn with a trust verdict carries the card; a closed turn with
  // nothing verifiable (including a stopped turn) carries the single line.
  if (!hasVerdict(snapshot)) {
    return h('div', { 'data-atl': 'card-stopped' }, mark('sm'), h('span', null, 'No changes \u00B7 nothing to verify'));
  }
  const verdict = verdictOf(snapshot);
  const rung = rungOf(snapshot);
  const passed = Number.isFinite(verdict.passed) ? verdict.passed : 0;
  const total = Number.isFinite(verdict.total) ? verdict.total : 5;
  const itemId = String(verdict.itemId);
  const title = typeof verdict.title === 'string' && verdict.title ? verdict.title : itemId;
  const sub = String(verdict.treeHash ? itemId + ' \u00B7 ' + title + ' \u00B7 ' + String(verdict.treeHash) : itemId + ' \u00B7 ' + title);
  const questions = questionsOf(snapshot);
  const receiptHref = snapshot.receipt && typeof snapshot.receipt.href === 'string' ? snapshot.receipt.href : '';
  const rows = EVIDENCE_QUESTIONS.map((label, index) => h(EvidenceRow, {
    key: label, question: questions[index], index, label,
  }));
  const footer = complete
    ? h('div', { 'data-atl': 'card-footer' },
      h('span', { 'data-atl': 'card-next' }, 'All five verified. ' + rung.name + ' holds ' + rung.label + ' on this path.'),
    )
    : h('div', { 'data-atl': 'card-footer' },
      h('span', { 'data-atl': 'card-next' }, nextActionText(snapshot)),
      h('button', {
        type: 'button', 'data-atl': 'open-receipt-button', 'data-atl-action': 'open-receipt',
        onClick: () => {
          // R03: open the receipt detail through the Host route (P1 v1 markdown).
          if (receiptText) { setReceiptText(''); return; }
          const base = receiptHref || ('api/atl/trust/receipt?item=' + encodeURIComponent(itemId));
          void fetch(new URL(base, document.baseURI).href, { headers: { accept: 'application/json' }, credentials: 'same-origin' })
            .then((response) => (response.ok ? response.json() : null))
            .then((body) => { setReceiptText(body && typeof body.markdown === 'string' && body.markdown ? body.markdown : 'Receipt unavailable.'); })
            .catch(() => { setReceiptText('Receipt unavailable.'); });
        },
      }, 'Open receipt'),
      h('button', {
        type: 'button', 'data-atl': 'recheck-button', 'data-atl-action': 'recheck', disabled: running,
        onClick: () => { void postAction({ action: 'recheck', itemId, sessionId: props.sessionId || null }); },
      }, running ? 'Rechecking\u2026' : 'Recheck ' + itemId),
    );
  return h('div', { 'data-atl': 'card', 'data-item': itemId, 'data-status': String(verdict.status) },
    tint ? h('div', { 'data-atl': 'recheck-tint', 'data-pulse': running ? '0' : '1', 'aria-hidden': 'true' }) : null,
    h('div', { 'data-atl': 'card-header' },
      mark(),
      h('div', { 'data-atl': 'card-summary' },
        h('span', { 'data-atl': 'card-title' }, 'Trust verdict'),
        h('span', { 'data-atl': 'card-sub' }, sub),
      ),
      h('span', { 'data-atl': 'rung-pill', 'title': rung.name }, rung.label + ' ' + rung.name),
      h('span', { 'data-atl': 'card-score' }, meter(passed, total), h('span', null, passed + ' of ' + total + ' verified')),
    ),
    ...rows,
    footer,
    receiptText ? h('pre', { 'data-atl': 'receipt-detail' }, receiptText) : null,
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
  return h('span', {
    'data-atl': 'gate-chip',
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
  return h('button', {
    type: 'button',
    'data-atl': 'verify-chip',
    title: 'conversation.input.left: suggested next step',
    onClick: () => { void postAction({ action: 'recheck', itemId, sessionId: props.sessionId || null }); },
  }, mark('xs'), '/verify ' + itemId);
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
      key: 'status', row: 'gate', meta: 'needs ' + (gate.why || 'a recheck'),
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
      anchorChildren: [h('span', { key: 'glyph', 'data-atl': 'evidence-glyph', 'aria-hidden': 'true' }, STATUS_GLYPH[verdict.status === 'verified' ? 'ok' : verdict.status === 'failed' ? 'failed' : 'stale'] || STATUS_GLYPH.missing), h('span', { key: 'label' }, passed + ' of ' + total + ' answers verified')],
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
    anchorChildren: [h('span', { key: 'glyph', 'data-atl': 'evidence-glyph', 'aria-hidden': 'true' }, receiptStatus === 'verified' ? STATUS_GLYPH.ok : receiptStatus === 'failed' ? STATUS_GLYPH.failed : STATUS_GLYPH.stale), h('span', { key: 'label' }, 'Receipt ' + (itemId || 'the selected receipt') + ' is ' + receiptStatus)],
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
  const sessionId = props.sessionId;
  const snapshot = useSnapshot(sessionId);
  const info = typeof props.useTabInfo === 'function' ? props.useTabInfo() : null;
  const params = info && info.tab && info.tab.navigation ? info.tab.navigation.params : null;
  const requested = params && typeof params.itemId === 'string' ? params.itemId : '';
  if (!snapshot) return null;
  const verdict = verdictOf(snapshot);
  const rung = rungOf(snapshot);
  const trust = snapshot.trustTab && typeof snapshot.trustTab === 'object' ? snapshot.trustTab : null;
  const ladder = trust && Array.isArray(trust.ladder) && trust.ladder.length > 0
    ? trust.ladder
    : RUNG_NAMES.map((label, level) => ({ level, label: 'L' + level, name: label, earned: level === rung.level, why: level === rung.level ? 'earned here' : 'held' }));
  const whyNot = trust && Array.isArray(trust.whyNot) ? trust.whyNot : [];
  const receipts = trust && Array.isArray(trust.receipts) ? trust.receipts : [];
  const itemId = requested || (verdict && verdict.itemId ? String(verdict.itemId) : '');
  const passed = verdict && Number.isFinite(verdict.passed) ? verdict.passed : 0;
  const total = verdict && Number.isFinite(verdict.total) ? verdict.total : 5;
  const gates = gatesOpen(snapshot);
  const running = recheckRunning(snapshot);
  const rows = [];
  ladder.forEach((entry, index) => {
    const level = Number.isFinite(entry.level) ? entry.level : index;
    const name = entry.name || RUNG_NAMES[Math.max(0, Math.min(RUNG_NAMES.length - 1, level))] || ('L' + level);
    const state = entry.earned ? 'earned' : 'held';
    rows.push(h('div', { key: 'ladder-' + level, 'data-atl': 'ladder-row', 'data-state': state, 'data-level': 'L' + level },
      h('span', { 'data-atl': 'ladder-name' }, 'L' + level + ' ' + name),
      h('span', { 'data-atl': 'ladder-meta' }, entry.why ? String(entry.why) : state),
      entry.earned ? h('span', { 'data-atl': 'ladder-earned' }, 'earned here') : null,
    ));
  });
  const receiptRows = (receipts.length > 0 ? receipts : (verdict ? [{ itemId: String(verdict.itemId), href: snapshot.receipt ? snapshot.receipt.href : '', treeHash: verdict.treeHash, ok: verdict.status === 'verified' }] : []))
    .map((receipt, index) => h('div', { key: 'receipt-' + index, 'data-atl': 'receipt-row', 'data-ok': receipt && receipt.ok ? '1' : '0' },
      h('span', { 'data-atl': 'evidence-glyph', 'aria-hidden': 'true' }, receipt && receipt.ok ? STATUS_GLYPH.ok : STATUS_GLYPH.missing),
      h('span', { 'data-atl': 'ladder-name' }, 'Receipt ' + String(receipt && receipt.itemId ? receipt.itemId : '')),
      h('span', { 'data-atl': 'ladder-meta' }, receipt && receipt.treeHash ? String(receipt.treeHash) : ''),
    ));
  return h('div', { 'data-atl': 'trust-tab', 'data-item': itemId || undefined },
    h('div', null,
      h('h2', null, 'Trust'),
      h('span', { 'data-atl': 'card-sub' }, rung.name + ' \u00B7 this session'),
    ),
    h('div', { 'data-atl': 'trust-tab-stats' },
      h('div', { 'data-atl': 'trust-stat' }, h('strong', null, rung.label), h('span', null, 'earned_max')),
      h('div', { 'data-atl': 'trust-stat' }, h('strong', null, passed + ' / ' + total), h('span', null, 'verified')),
      h('div', { 'data-atl': 'trust-stat' }, h('strong', null, String(gates.length)), h('span', null, 'open gates')),
    ),
    h('div', null, h('h3', null, 'Ladder on this session'), ...rows),
    h('div', null,
      h('h3', null, 'Why not ' + rung.label),
      whyNot.length > 0
        ? whyNot.map((reason, index) => h('div', { key: 'why-' + index, 'data-atl': 'why-row', 'data-state': reason && reason.status ? String(reason.status) : 'stale' },
          h('span', { 'data-atl': 'evidence-glyph', 'aria-hidden': 'true' }, reason && reason.status === 'drift' ? '\u21AF' : reason && reason.status === 'failed' ? STATUS_GLYPH.failed : '\u25F7'),
          h('span', { 'data-atl': 'why-label' }, reason && reason.text ? String(reason.text) : String(reason && reason.status ? reason.status : 'stale')),
        ))
        : h('div', { 'data-atl': 'why-row' }, h('span', { 'data-atl': 'evidence-glyph', 'aria-hidden': 'true' }, STATUS_GLYPH.ok), h('span', { 'data-atl': 'why-label' }, 'Nothing open below this rung')),
    ),
    h('div', null, h('h3', null, 'Receipts'), ...receiptRows),
    !isFiveOfFive(snapshot)
      ? h('button', {
        type: 'button', 'data-atl': 'recheck-button', 'data-atl-action': 'recheck', disabled: running,
        onClick: () => { void postAction({ action: 'recheck', itemId: itemId || null, sessionId: sessionId || null }); },
      }, running ? 'Rechecking\u2026' : 'Recheck ' + (itemId || 'receipt'))
      : null,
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
      h('button', {
        type: 'button', role: 'switch', 'aria-checked': checked ? 'true' : 'false',
        'aria-label': toggle.label,
        'data-atl': 'settings-toggle-control', 'data-on': checked ? '1' : '0',
        onClick: () => {
          void postAction({ action: 'toggle', id: toggle.key, enabled: !checked });
        },
      }, checked ? 'On' : 'Off'),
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
    ctx.slots.inject(slot, () => ctx.slots.register({ ...options, name: slot }, Component));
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
  contribute(ctx, 'conversation.chat.turnTail', { id: PACKAGE + '/verdict', order: 0 }, TurnTailCard);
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
  contribute(ctx, 'sidebar.right.pane.tab', { key: TRUST_TAB_ID }, TrustTabBody);
  // R25: the bundle configuration sheet, keyed by the bundle package name.
  contribute(ctx, 'plugins.bundle.config', { key: PACKAGE }, BundleConfig);
}
