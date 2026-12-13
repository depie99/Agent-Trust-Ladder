/**
 * P3 static package conformance: what the built bundle and package must be.
 *
 * No host is started here. The test builds the package into a throwaway
 * directory under .local/ (via the real packaging script), then asserts the
 * contract from docs/dsh-trust-surfaces.md sections 3 and 10:
 * lazy-CJS __ModuleLoader__ form, package manifest flags, cordis patch row,
 * an import graph that resolves entirely inside the package, a Node-importable
 * Host plugin, token-only styles, the selector registry, the registered-slot
 * allowlist, and the five evidence questions in amendment-3 order.
 *
 * Run: node --test Agent-Trust-Ladder/dsh/test/client_package_test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildPackage, PACKAGE_NAME, PACKAGE_VERSION, HOST_ROW_ID } from '../packaging/build-atl-trust-package.mjs';
import { dshEnginesRange, readRelease } from '../packaging/host-range.mjs';
import { ATL_SELECTORS, ATL_SLOTS, ATL_CONSUMED_SLOTS } from '../web/selectors.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const atlRoot = path.resolve(here, '../..');
const workspaceRoot = path.resolve(atlRoot, '..');
const outDir = path.join(workspaceRoot, '.local/atl-trust-dsh-package-test');
const release = readRelease();

/** Required data-atl names for the ATL-rendered web surfaces. */
const REQUIRED_DATA_ATL = [
  'card', 'card-summary', 'junction', 'junction-line', 'evidence-row', 'recheck-tint', 'recheck-button', 'open-receipt-button',
  'gate-chip', 'verify-chip', 'recheck-strip', 'trust-section', 'section-count', 'panel-dot',
  'hover-card', 'session-lead-dot', 'command-view', 'trust-tab', 'plugin-card', 'settings-sheet',
  'settings-toggle',
];

/** Five evidence questions in amendment-3 order. */
const EVIDENCE_QUESTIONS = ['What changed?', 'Why?', 'What could break?', 'Downstream impact?', 'Objective achieved?'];

/** Host-owned / absent surfaces the client must never register into (R37). */
const FORBIDDEN_SLOTS = [
  'conversation.chat.assistant-actions',
  'conversation.chat.node',
  'conversation.input.permission',
  'conversation.approval.card',
  'shell.overlay',
  'forge.diff.line.annotation',
  'forge.change-request.card.actions',
  'forge.changes.toolbar',
];

/** Colour literals that must never appear in the shipped style table (R36). */
const COLOUR_LITERAL = /(#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(\s*\d)/;

let report;
let clientSource;

test.before(() => {
  report = buildPackage({ out: outDir, force: true, tarball: false, probeHost: false });
  clientSource = fs.readFileSync(path.join(atlRoot, 'plugins/atl-trust-client.mjs'), 'utf8');
  assert.equal(report.probe, false, 'the package must be built from the real P2 host, not a probe fixture');
});

test.after(() => {
  try { fs.rmSync(outDir, { recursive: true, force: true }); } catch { /* best effort */ }
});

test('client bundle is the lazy-CJS __ModuleLoader__ registration for the package id', () => {
  const client = fs.readFileSync(path.join(outDir, 'client.js'), 'utf8');
  assert.ok(client.startsWith('window.__ModuleLoader__.load({id:"' + PACKAGE_NAME + '",factory:(require)=>{'), 'banner shape');
  assert.ok(client.trimEnd().endsWith('return module.exports;}});'), 'footer shape');
  assert.ok(client.includes('var module={exports:{}};var exports=module.exports;'), 'module/exports shim');
  assert.ok(client.includes('require("react")'), 'react is required from the shared module table');
});

test('client bundle keeps React and the host primitives external (no vendored runtime)', () => {
  const client = fs.readFileSync(path.join(outDir, 'client.js'), 'utf8');
  assert.ok(client.includes('"@deepseek-ai/dsh-client-ui-primitives/client"'), 'host primitives are external requests');
  assert.ok(!client.includes('ReactCurrentDispatcher'), 'React must not be bundled');
  assert.ok(client.length > 20000, 'the client registers the full surface set');
});

test('package manifest declares the DSH bundle + web client contract', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'package.json'), 'utf8'));
  assert.equal(manifest.name, PACKAGE_NAME);
  assert.equal(manifest.version, PACKAGE_VERSION);
  assert.equal(manifest.main, './plugins/atl-trust-host.mjs');
  assert.equal(manifest.exports['.'], './plugins/atl-trust-host.mjs');
  assert.equal(manifest.exports['./client'], './client.js');
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(manifest.dsh.client.platform, 'web');
  for (const dep of ['dsh-client-ui-renderer', 'dsh-client-ui-chat', 'dsh-client-ui-conversation',
    'dsh-client-ui-session-panel', 'dsh-client-ui-sidebar-right', 'dsh-client-ui-workspace',
    'dsh-client-ui-plugin-manager']) {
    assert.ok(manifest.dsh.client.inject.some((name) => name.includes(dep)), 'client inject lists ' + dep);
  }
  assert.equal(manifest.engines.dsh, dshEnginesRange(release), 'engines.dsh is the exact alternation of the tested hosts (release/version.json)');
});

test('the package includes its setup guide', () => {
  const guide = fs.readFileSync(path.join(outDir, 'README.md'), 'utf8');
  assert.match(guide, /profiles[\\/]web/);
  assert.match(guide, /\?token=/);
});

test('cordis.patch.yml inserts the atl-trust host row named after the package', () => {
  const patch = fs.readFileSync(path.join(outDir, 'cordis.patch.yml'), 'utf8');
  assert.ok(patch.includes('- insert:'), 'insert row');
  assert.ok(patch.includes('id: ' + HOST_ROW_ID), 'row id');
  assert.ok(patch.includes('name: "' + PACKAGE_NAME + '"'), 'row package name');
});

test('the packaged Host entry is the real P2 plugin (no probe fixture)', () => {
  assert.ok(report.hostSource.endsWith(path.join('plugins', 'atl-trust-host.mjs')), 'host source is the real plugin path');
  assert.ok(!report.hostSource.includes('probe'), 'host source is not the probe fixture');
  const host = fs.readFileSync(path.join(outDir, 'plugins/atl-trust-host.mjs'), 'utf8');
  assert.ok(host.includes('export const name = "atl-trust"'), 'host plugin name');
  assert.ok(host.includes('tools/pre-execute'), 'gate participant');
  assert.ok(host.includes('/api/atl/trust/snapshot'), 'snapshot route');
  assert.ok(!host.includes('probe'), 'no probe marker in the host entry');
});

test('every relative import in the package resolves to a file inside the package', () => {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const target = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(target);
      else if (entry.name.endsWith('.mjs') || entry.name === 'client.js') files.push(target);
    }
  };
  walk(outDir);
  const specifier = /(?:from\s+|import\s+\()\s*['"]([^'"]+)['"]/g;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    let match;
    while ((match = specifier.exec(text)) !== null) {
      const spec = match[1];
      if (!spec.startsWith('.')) continue;
      const resolved = path.resolve(path.dirname(file), spec);
      const relative = path.relative(outDir, resolved);
      assert.ok(relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative),
        'import escapes the package root: ' + spec + ' in ' + path.relative(outDir, file));
      assert.ok(fs.existsSync(resolved), 'unresolved import: ' + spec + ' in ' + path.relative(outDir, file));
    }
  }
  assert.ok(files.includes(path.join(outDir, 'plugins', 'atl-trust-host.mjs')), 'host entry packaged');
  for (const lib of ['ledger.mjs', 'policy.mjs', 'engine.mjs', 'store.mjs', 'format.mjs']) {
    assert.ok(fs.existsSync(path.join(outDir, 'dsh/lib', lib)), 'lib tree copied: ' + lib);
  }
});

test('the packaged Host plugin is Node-importable and exports the Cordis module shape', async () => {
  const module = await import(pathToFileURL(path.join(outDir, 'plugins/atl-trust-host.mjs')).href);
  assert.equal(module.name, 'atl-trust');
  assert.equal(typeof module.apply, 'function');
  assert.ok(Array.isArray(module.inject) && module.inject.includes('tools'), 'inject list');
  assert.equal(typeof module.Config, 'function', 'Config is a Standard Schema validator');
  const resolved = module.Config({ gate: false });
  assert.equal(resolved.gate, false, 'Config validates and normalises');
});

test('styles are token-only: no colour literal in the shipped table (R36)', () => {
  const styles = fs.readFileSync(path.join(atlRoot, 'dsh/web/styles.mjs'), 'utf8');
  const body = styles.slice(styles.indexOf('export const ATL_CSS'), styles.indexOf('export function installAtlStyles'));
  assert.ok(!COLOUR_LITERAL.test(body), 'ATL_CSS must not contain a colour literal');
  assert.ok(!/color:\s*['"](?:#|rgb|hsl|oklch)/i.test(clientSource), 'client components must not inline a colour literal');
  assert.ok(body.includes('var(--dsw-alias-state-done-primary)'), 'ATL accent token is used');
  assert.ok(body.includes('ATL_MARK_GRADIENT'), 'the labelled ATL mark exception is centralised');
  const mark = styles.slice(styles.indexOf('ATL_MARK_GRADIENT ='), styles.indexOf('ATL_MARK_GRADIENT =') + 240);
  assert.ok(/labelled|ATL mark/i.test(styles), 'the mark exception is labelled');
  assert.ok(!COLOUR_LITERAL.test(mark), 'even the mark stays token-derived');
});

test('every data-atl styling selector is produced by the client (dead-selector guard)', () => {
  // The bug that made the card buttons flat: ATL_CSS styled [data-atl="button"]
  // while the client rendered data-atl="recheck-button". A styling selector that
  // no element can carry is dead weight and looks like an unstyled control.
  const styles = fs.readFileSync(path.join(atlRoot, 'dsh/web/styles.mjs'), 'utf8');
  const body = styles.slice(styles.indexOf('export const ATL_CSS'), styles.indexOf('export function installAtlStyles'));
  const styled = new Set([...body.matchAll(/\[data-atl="([a-z0-9-]+)"/g)].map((match) => match[1]));
  const emitted = new Set([...clientSource.matchAll(/'data-atl':\s*'([a-z0-9-]+)'/g)].map((match) => match[1]));
  const dead = [...styled].filter((name) => !emitted.has(name));
  assert.deepEqual(dead, [], 'styling selectors that match no element the client renders: ' + dead.join(', '));
});

test('the Trust tab gates receipt actions and names the recheck honestly', () => {
  // With no receipt selected, Re-sit and Receipt can only fail. The tab must
  // show the empty state and no controls, and must not turn a bare L0 verdict
  // (itemId null) into a phantom "null · 0 of 5" receipt row.
  assert.ok(clientSource.includes('const canAct = Boolean(itemId)'), 'one guard derives from the selected receipt');
  assert.ok(clientSource.includes("canAct && selectedBySession ? h('div', { 'data-atl': 'trust-block' }"), 'the receipt block only renders for a receipt this session selected');
  assert.ok(clientSource.includes("'No receipt selected in this session'"), 'a receipt from another session is named as such, not shown as this session receipt');
  assert.ok(clientSource.includes("'data-atl': 'open-receipt-button'"), 'the receipt control lives inside that block');
  assert.ok(!clientSource.includes("'trust-empty'"), 'no placeholder copy stands in for a missing receipt');
  assert.ok(clientSource.includes('verdict && verdict.itemId ? [{ itemId'), 'a bare L0 verdict cannot become a receipt row');
  assert.ok(clientSource.includes("'Re-verify evidence'"), 'the control is named for what it does');
  assert.ok(!clientSource.includes("'Re-sit test'"), 'the overstated label is gone');
});

test('selector registry exposes every data-atl surface and the R37 slot allowlist', () => {
  for (const name of REQUIRED_DATA_ATL) {
    assert.ok(ATL_SELECTORS[name], 'selector missing for data-atl ' + name);
    assert.ok(ATL_SELECTORS[name].includes('data-atl="' + name + '"'), 'selector points at data-atl ' + name);
  }
  assert.deepEqual([...ATL_SLOTS].sort(), [
    'conversation.approval.detail',
    'conversation.chat.commandview',
    'conversation.chat.turnTail',
    'conversation.input.dock',
    'conversation.input.left',
    'conversation.session.panel.indicator',
    'conversation.session.panel.section',
    'conversation.session.panel.section.actions',
    'plugins.bundle.config',
    'sidebar.right.pane.tab',
    'sidebar.session.row.leading',
  ].sort(), 'registered slot allowlist');
  assert.deepEqual([...ATL_CONSUMED_SLOTS], ['conversation.session.panel.details'], 'details is consumed, not registered');
  for (const slot of ATL_SLOTS) assert.ok(!FORBIDDEN_SLOTS.includes(slot), 'forbidden slot registered: ' + slot);
});

test('the client source registers only allowlisted slots and never host-owned surfaces', () => {
  const registered = [...clientSource.matchAll(/contribute\(ctx, '([^']+)'/g)].map((match) => match[1]);
  assert.ok(registered.length >= 10, 'expected every surface registered');
  for (const slot of registered) {
    assert.ok(ATL_SLOTS.includes(slot), 'unexpected slot registration: ' + slot);
    assert.ok(!FORBIDDEN_SLOTS.includes(slot), 'forbidden slot registration: ' + slot);
  }
  assert.ok(clientSource.includes("ctx.sidebarRightTabs.register("), 'R24 tab type registered through SidebarRightTabRegistry');
  assert.ok(!/(?:^|\n)\s*(?:ctx\.)?slots\.register\(\{\s*name:\s*'conversation\.chat\.assistant-actions'/.test(clientSource), 'nothing in assistant-actions');
});

test('the five evidence questions are the amendment-3 list, in order, with no sixth row', () => {
  const start = clientSource.indexOf('const EVIDENCE_QUESTIONS = [');
  const block = clientSource.slice(start, clientSource.indexOf('];', start));
  const labels = [...block.matchAll(/'([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(labels, EVIDENCE_QUESTIONS, 'evidence questions order');
  assert.ok(!/'Boundary contracts'/i.test(clientSource), 'boundary-contracts must not be rendered as a row');
  assert.ok(!labels.some((label) => /boundary/i.test(label)), 'no boundary-contracts label in the evidence list');
});

test('every required data-atl attribute is rendered by the client source', () => {
  for (const name of REQUIRED_DATA_ATL) {
    assert.ok(clientSource.includes("'data-atl': '" + name + "'") || clientSource.includes("'data-atl': '" + name + "'"),
      'client does not render data-atl ' + name);
  }
});

test('the client renders from the snapshot route only (no mock data, no local toggle state)', () => {
  assert.ok(clientSource.includes("api/atl/trust/snapshot"), 'snapshot route is the data source');
  assert.ok(clientSource.includes("api/atl/trust/action"), 'actions go through the host route');
  assert.ok(!/const\s+MOCK|mockData|fixtureSnapshot/i.test(clientSource), 'no mock data in product code');
  assert.ok(!/form\.mutate/.test(clientSource), 'config toggles do not write plugin form state locally');
  assert.ok(clientSource.includes("action: 'toggle'"), 'toggles post the ledger toggle action');
});
