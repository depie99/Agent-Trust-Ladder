import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../../plugins/atl-trust-host.mjs';
import { computeSnapshot } from '../lib/store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atl-cmd-'));
const commands = {};
const routes = {};
const ctx = {
  on() {}, effect(fn) { try { fn(); } catch { /* ignore */ } },
  connection: { fetch: { register(row) { routes[row.path] = row; } } },
  commands: { register(definition) { commands[definition.name] = definition; } },
  jobs: { get() { return null; } },
  tools: {},
  logger: { warn() {}, error() {} },
  workspaceRegistry: { list() { return [{ path: root, active: true }]; } },
};
const failures = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' — ' + detail)); if (!ok) failures.push(name); };

try {
  apply(ctx, { root });
  await new Promise((resolve) => setTimeout(resolve, 50));
  check('trust command registered', typeof commands.trust?.handler === 'function');
  check('gates command registered', typeof commands.gates?.handler === 'function');
  check('snapshot route registered', typeof routes['/api/atl/trust/snapshot']?.fetch === 'function');

  const gates = await commands.gates.handler({ rawInput: '', agent: { sessionId: 's1' } });
  check('gates returns success', gates?.kind === 'success', JSON.stringify(gates));
  const afterGates = await computeSnapshot({ root, sessionId: 's1', config: { root } });
  check('gates writes a toast', afterGates.toast?.text === 'No open gates.', JSON.stringify(afterGates.toast));

  const trust = await commands.trust.handler({ rawInput: '', agent: { sessionId: 's1' } });
  check('trust returns success', trust?.kind === 'success', JSON.stringify(trust));
  check('trust text has no false tab claim', !/Opened the Trust tab/.test(trust?.text || ''));
  check('trust names the ledger root it read', /^Ledger root: /.test((trust?.text || '').split('\n')[1] || ''), JSON.stringify((trust?.text || '').split('\n')[1]));
  const afterTrust = await computeSnapshot({ root, sessionId: 's1', config: { root } });
  check('trust writes a toast', typeof afterTrust.toast?.text === 'string' && afterTrust.toast.text.includes('ATL trust'), JSON.stringify(afterTrust.toast));

  const before = fs.existsSync(path.join(root, '.trust/manager/dsh/receipts.jsonl')) ? fs.statSync(path.join(root, '.trust/manager/dsh/receipts.jsonl')).mtimeMs : 0;
  const res = await routes['/api/atl/trust/snapshot'].fetch(new Request('http://host/api/atl/trust/snapshot?session=s1'));
  const body = await res.json();
  const after = fs.existsSync(path.join(root, '.trust/manager/dsh/receipts.jsonl')) ? fs.statSync(path.join(root, '.trust/manager/dsh/receipts.jsonl')).mtimeMs : 0;
  check('snapshot is healthy', body.healthy === true);
  check('snapshot GET writes nothing', after === before);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(failures.length ? failures.length + ' failure(s)' : 'command wiring OK');
process.exit(failures.length ? 1 : 0);
