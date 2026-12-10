import React from 'react';
import { createRoot } from 'react-dom/client';
import { apply } from '../../plugins/atl-trust-client.mjs';

const h = React.createElement;
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail });
const scenario = window.__ATL_SCENARIO__ || 'verified';

const base = {
  healthy: true, version: 1, sessionId: 's1',
  rung: { level: 3, cap: 'class', ceiling: 3, label: 'L3', name: 'Behavior verifier', boundBy: 'evidence' },
  verdict: { itemId: 'T-1', title: 'Fix login', status: 'verified', passed: 5, by: 'owner', scope: 'repo', total: 5, treeHash: 'abc123', ageDays: 1, staleDays: 7, expiresInDays: 6, recordedAt: Date.now() },
  questions: [
    { q: 'What changed?', status: 'ok', method: 'test' }, { q: 'Why?', status: 'ok', method: 'test' },
    { q: 'What could break?', status: 'ok', method: 'test' }, { q: 'Downstream impact?', status: 'ok', method: 'test' },
    { q: 'Objective achieved?', status: 'ok', method: 'test' },
  ],
  gates: [], recheck: null, turnReceipt: null, receipt: null,
  sessionMarker: { pendingGate: false, idle: true }, jobs: [], toast: { text: 'No open gates.', tone: 'success' },
  trustTab: { itemId: 'T-1', ladder: { level: 3 }, whyNot: [], receipts: [] },
  config: { anyStretchEnabled: false, surfaces: [
    { id: 'verdict', enabled: true }, { id: 'gate', enabled: true }, { id: 'panel', enabled: true },
    { id: 'tuiField', enabled: true },
  ] },
};
if (scenario === 'stale') {
  base.verdict = { ...base.verdict, status: 'stale', passed: 3, ageDays: 10 };
  base.questions = base.questions.map((q, i) => ({ ...q, status: i < 3 ? 'ok' : 'stale' }));
}
if (scenario === 'blocked') {
  base.verdict = null;
  base.trustTab = null;
  base.gates = [{ kind: 'gate', itemId: 'T-2', ts: 1, title: 'edit src/x', why: 'missing evidence', missing: ['Why?'] }];
  base.sessionMarker = { pendingGate: true, idle: false };
}
if (scenario === 'other-session') {
  base.trustTab = {
    ...base.trustTab,
    selectedBySession: false,
    receipts: [{ itemId: 'T-1', ok: true, passed: 5, total: 5, updatedAt: Date.now(), rung: '3' }],
  };
}
if (scenario === 'empty') { base.verdict = null; base.gates = []; base.trustTab = null; }
const snapshot = scenario === 'unhealthy' ? { healthy: false, version: 1 } : base;

const posts = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.includes('/snapshot')) return json(snapshot);
  if (u.includes('/action')) { try { posts.push(JSON.parse(opts.body || '{}')); } catch { /* ignore */ } return json({ ok: true }); }
  return json({});
};

const openCalls = [];
const slots = [];
const ctx = {
  effect(fn) { try { const d = fn(); return typeof d === 'function' ? d : () => {}; } catch { return () => {}; } },
  logger: { warn() {}, error() {} }, layout: {},
  sidebarRightTabs: { register: () => () => {} },
  sidebarRight: { openTab: (kind, options) => openCalls.push({ kind, options }) },
  slots: {
    inject(name, cb) { try { cb(); } catch (error) { check('slot ' + name, false, String(error)); } return () => {}; },
    register(options, Component) { slots.push({ ...options, Component }); return () => {}; },
  },
};
apply(ctx);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mount = (id, Component, props) => { const node = document.createElement('div'); node.id = id; document.body.appendChild(node); createRoot(node).render(h(Component, props)); };
const setValue = (element, value, prototype) => {
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set;
  setter.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
};

(async () => {
  try {
    const cardSlots = slots.filter((s) => s.name === 'plugins.bundle.config');
    check('settings slot registered once', cardSlots.length === 1, String(cardSlots.length));
    if (cardSlots.length) {
      mount('card', cardSlots[0].Component, { view: 'page' });
      await wait(250);
      const card = document.querySelector('[data-atl="plugin-card"]');
      if (scenario === 'unhealthy') {
        check('unhealthy hides the card', !card);
      } else {
        check('card renders', !!card);
        check('card title', !!card && card.textContent.includes('Agent Trust Ladder'));
        check('four settings switches', document.querySelectorAll('[data-atl="settings-toggle-control"]').length === 4);
        check('pins setting absent', !document.querySelector('[data-key="pins"]'));
        if (scenario === 'verified') {
          const toggle = document.querySelector('[data-atl="settings-toggle-control"]');
          if (toggle) { toggle.click(); await wait(250); }
          check('toggle posts verdict', posts.some((p) => p.action === 'toggle' && p.id === 'verdict'), JSON.stringify(posts));
        }
      }
    }
    const section = slots.find((s) => s.name === 'conversation.session.panel.section');
    check('section registered', !!section || scenario === 'empty');
    if (section) {
      mount('section', section.Component, { sessionId: 's1', renderFactorySlot: () => null });
      await wait(250);
      const sectionNode = document.querySelector('[data-atl="trust-section"]');
      if (scenario === 'empty' || scenario === 'unhealthy') {
        check('no-data state hides the section', !sectionNode && !document.querySelector('[data-atl="trust-open"]'));
      } else {
        const button = document.querySelector('[data-atl="trust-open"]');
        check('open button exists', !!button);
        if (button) { button.click(); await wait(80); }
        check('open button opens trust tab', openCalls.some((call) => call.kind === 'atl-trust'), JSON.stringify(openCalls));
        if (scenario === 'blocked') check('blocked state names the gate', document.body.textContent.includes('Gate'));
      }
    }
    const tab = slots.find((s) => s.name === 'sidebar.right.pane.tab');
    check('tab body registered', !!tab);
    if (tab) {
      mount('tab', tab.Component, { sessionId: 's1', ctx });
      await wait(250);
      if (scenario === 'verified' || scenario === 'stale') {
        check('tab body shows rung', document.body.textContent.includes('L3'));
        check('six rung segments', document.querySelectorAll('[data-atl="rung-seg"]').length === 6, String(document.querySelectorAll('[data-atl="rung-seg"]').length));
        check('six-rung label', document.body.textContent.includes('Show all 6 rungs'));
        check('re-verify gated on a receipt', document.querySelectorAll('[data-atl="recheck-button"]').length === 1);
        check('re-verify label', document.body.textContent.includes('Re-verify evidence'));
      } else if (scenario === 'other-session') {
        check('other session · no receipt detail', document.body.textContent.includes('No receipt selected in this session'));
        check('other session · no re-verify without a selection', document.querySelectorAll('[data-atl="recheck-button"]').length === 0);
        check('other session · receipts stay selectable', document.querySelectorAll('[data-atl="receipt-row"]').length === 1);
      } else {
        check('no re-verify without a receipt', document.querySelectorAll('[data-atl="recheck-button"]').length === 0);
        check('no receipt action without a receipt', document.querySelectorAll('[data-atl="open-receipt-button"]').length === 0);
        if (scenario === 'empty') {
          check('empty · evidence form renders', document.querySelectorAll('[data-atl="evidence-form"]').length === 1);
          check('empty · five answer fields', document.querySelectorAll('[data-atl="evidence-field"][data-key]').length === 5);
          const itemInput = document.querySelector('[data-atl="evidence-field"] input[aria-label="Item id"]');
          const answer = document.querySelector('textarea[aria-label="What changed?"]');
          const save = document.querySelector('[data-atl="evidence-save"]');
          check('empty · save button', !!save);
          if (itemInput && answer && save) {
            setValue(itemInput, 'T-777', window.HTMLInputElement.prototype);
            setValue(answer, 'Added the field.', window.HTMLTextAreaElement.prototype);
            save.click();
            await wait(150);
          }
          check('empty · save posts the answers', posts.some((post) => post.action === 'record-evidence' && post.itemId === 'T-777' && Array.isArray(post.answers) && post.answers.length === 1), JSON.stringify(posts));
        }
      }
    }
    const dock = slots.find((s) => s.name === 'conversation.input.dock');
    if (dock) {
      mount('dock', dock.Component, { sessionId: 's1' });
      await wait(200);
      if (scenario !== 'unhealthy') check('toast shows command text', document.body.textContent.includes('No open gates.'));
    }
    const chipSlot = slots.find((s) => s.name === 'conversation.input.left' && String(s.id || '').endsWith('/trust-open'));
    check('trust chip registered', !!chipSlot);
    if (chipSlot) {
      mount('chip', chipSlot.Component, {});
      await wait(120);
      const chip = document.querySelector('[data-atl="trust-open-chip"]');
      check('trust chip renders', !!chip);
      if (chip) { chip.click(); await wait(80); }
      check('trust chip opens tab', openCalls.some((call) => call.kind === 'atl-trust'));
    }
    check('gate chip registered', slots.some((s) => s.name === 'conversation.input.left' && String(s.id || '').endsWith('/gate')));
    check('verdict card registered', slots.some((s) => s.name === 'conversation.chat.turnTail'));
  } catch (error) {
    check('harness', false, String((error && error.stack) || error));
  } finally {
    window.__ATL_RESULT__ = { results, posts, openCalls };
  }
})();
