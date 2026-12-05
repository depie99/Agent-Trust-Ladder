/**
 * ATL web surface selectors for the conformance registry.
 *
 * Pure Node-importable module (no DOM, no React, no dsh imports): the
 * conformance harness maps REFERENCES rows to these selectors instead of
 * guessing. ATL_SELECTORS maps the stable data-atl surface name to a CSS
 * selector the live DOM must satisfy; every ATL-rendered element carries
 * data-atl="<name>". ATL_SLOTS lists the slot keys this client registers (the
 * R37 allowlist); host-owned surfaces are listed separately and ATL never
 * renders into them.
 *
 * Builders other than the web client (TUI, host, enforcement) may import this
 * file; it has no side effects.
 */

/** data-atl surface name -> the CSS selector that identifies the ATL element. */
export const ATL_SELECTORS = Object.freeze({
  /** R01: the five compact stamps in the turn card. */
  stamps: '[data-atl="stamps"]',
  stamp: '[data-atl="stamp"]',
  currency: '[data-atl="currency"]',
  /** R01 (amended): the line's control that opens the Trust tab. */
  'verdict-line-open': '[data-atl="verdict-line-open"]',
  /** R03 (amended): the verdict card body, rendered in the Trust tab. */
  card: '[data-atl="card"]',
  /** R03 (amended): the card's action row (receipt + recheck). */
  'card-actions': '[data-atl="card-actions"]',
  /** R03 (amended): inline progress inside the recheck action while it runs. */
  spinner: '[data-atl="spinner"]',
  /** R01: the card's summary block (title/rung/sub, meter, n of 5). */
  'card-summary': '[data-atl="card-summary"]',
  /** R02: the stopped-turn single line (the card alternative). */
  'card-stopped': '[data-atl="card-stopped"]',
  /** R01: one expandable evidence row; five render in question order. */
  'evidence-row': '[data-atl="evidence-row"]',
  /** R01: the inline detail grid of an expanded evidence row. */
  'evidence-detail': '[data-atl="evidence-detail"]',
  /** R01: the 5-bar meter in the card header. */
  meter: '[data-atl="meter"]',
  /** R03: the while-running tint / pass pulse overlay. */
  'recheck-tint': '[data-atl="recheck-tint"]',
  /** R03: starts the ATL recheck job. */
  'recheck-button': '[data-atl="recheck-button"]',
  /** R03: opens the receipt detail through the host receipt route. */
  'open-receipt-button': '[data-atl="open-receipt-button"]',
  /** R03: the fetched receipt markdown block. */
  'receipt-detail': '[data-atl="receipt-detail"]',
  /** R07: the approval card's correlated detail (the change, laid out). */
  junction: '[data-atl="junction"]',
  'junction-line': '[data-atl="junction-line"]',
  /** R04: the gate chip in conversation.input.left (after the permission pill). */
  'gate-chip': '[data-atl="gate-chip"]',
  /** R06: the /verify suggestion chip in conversation.input.left. */
  'verify-chip': '[data-atl="verify-chip"]',
  /** R09: the recheck progress strip in conversation.input.dock. */
  'recheck-strip': '[data-atl="recheck-strip"]',
  /** R09: the strip's 4px ATL-fill progress bar (scaled by percent). */
  'recheck-bar': '[data-atl="recheck-bar"]',
  /** R15: the Trust section body in conversation.session.panel.section. */
  'trust-section': '[data-atl="trust-section"]',
  /** R16: the read-only count in conversation.session.panel.section.actions. */
  'section-count': '[data-atl="section-count"]',
  /** R17: the panel-toggle mark in conversation.session.panel.indicator. */
  'panel-dot': '[data-atl="panel-dot"]',
  /** R18: a row's text-only hover card content supplied to the host factory. */
  'hover-card': '[data-atl="hover-card"]',
  /** R21: the lead dot in sidebar.session.row.leading. */
  'session-lead-dot': '[data-atl="session-lead-dot"]',
  /** R22: ui-input-trigger menu row (host-drawn from the host command registry). */
  'command-menu-item': '[data-atl="command-menu-item"]',
  /** R23: the command row in conversation.chat.commandview. */
  'command-view': '[data-atl="command-view"]',
  /** R24: the Trust tab body in sidebar.right.pane.tab. */
  'trust-tab': '[data-atl="trust-tab"]',
  /** R25: the card block on the bundle configuration page. */
  'plugin-card': '[data-atl="plugin-card"]',
  /** R25: the live settings sheet with five toggles. */
  'settings-sheet': '[data-atl="settings-sheet"]',
  /** R25: one settings toggle row; the control carries data-atl="settings-toggle-control". */
  'settings-toggle': '[data-atl="settings-toggle"]',
  /** R25: the stretch label on the pins toggle. */
  'toggle-stretch': '[data-atl="toggle-stretch"]',
  /** R20: the host Toast primitive after a recheck settles. It portals itself; the primitive renders role="alert". */
  toast: '[role="alert"]',
  /** Every surface the ATL web client contributes (any data-atl element). */
  any: '[data-atl]',
});

/** Slot keys this client plugin registers (R37 allowlist). */
export const ATL_SLOTS = Object.freeze([
  'conversation.chat.turnTail',
  'conversation.approval.detail',
  'conversation.input.left',
  'conversation.input.dock',
  'conversation.session.panel.section',
  'conversation.session.panel.section.actions',
  'conversation.session.panel.indicator',
  'conversation.chat.commandview',
  'sidebar.right.pane.tab',
  'sidebar.session.row.leading',
  'plugins.bundle.config',
]);

/**
 * Slots ATL consumes but does not register. conversation.session.panel.details is
 * a Factory: the session-panel package owns its single definition
 * (SlotCore.registerFactory throws on a second definition), and ATL rows supply
 * their hover-card content through renderFactorySlot.
 */
export const ATL_CONSUMED_SLOTS = Object.freeze(['conversation.session.panel.details']);

/** R07 detail surfaces rendered inside the host approval card. */
export const ATL_APPROVAL_DETAIL = Object.freeze({
  junction: '[data-atl="junction"]',
  headline: '[data-atl="junction-headline"]',
  missing: '[data-atl="junction-missing"]',
  line: '[data-atl="junction-line"]',
});

/** Host-owned surfaces ATL must not render into (PREREG R05/R10/R22/R37). */
export const ATL_HOST_OWNED = Object.freeze({
  approvalCard: 'host ui-approval card + decision controls (ATL renders only conversation.approval.detail)',
  permissionPill: 'host conversation.input.permission (no ATL preset or entry)',
  commandMenu: 'host ui-input-trigger menu (rows come from host ctx.commands descriptors)',
  toast: 'host Toast primitive (ATL supplies text/icon/tone; the primitive draws itself)',
});

/** Row -> data-atl surface names, for the conformance registry. */
export const ATL_ROW_SURFACES = Object.freeze({
  R01: ['stamps', 'stamp', 'currency', 'verdict-line-open'],
  R02: ['card-stopped'],
  R03: ['recheck-tint', 'card', 'card-actions', 'recheck-button', 'open-receipt-button', 'spinner', 'receipt-detail'],
  R04: ['gate-chip'],
  R06: ['verify-chip'],
  R09: ['recheck-strip', 'recheck-bar'],
  R15: ['trust-section'],
  R16: ['section-count'],
  R17: ['panel-dot'],
  R18: ['hover-card'],
  R19: [],
  R20: ['toast'],
  R21: ['session-lead-dot'],
  R22: ['command-menu-item'],
  R23: ['command-view'],
  R24: ['trust-tab'],
  R25: ['plugin-card', 'settings-sheet', 'settings-toggle', 'toggle-stretch'],
});
