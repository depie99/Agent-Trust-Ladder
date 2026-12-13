// Offline contract test for @depie99/dsh-atl-trust. No host, no install, no React.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const failures = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' — ' + detail)); if (!ok) failures.push(name); };

const host = read('plugins/atl-trust-host.mjs');
const client = read('plugins/atl-trust-client.mjs');
const builder = read('dsh/packaging/build-atl-trust-package.mjs');
const libs = fs.readdirSync(path.join(root, 'dsh/lib')).filter((f) => f.endsWith('.mjs')).map((f) => read(path.join('dsh/lib', f))).join('\n');

check('core has no control-plane imports', !/from ['"][^'"]*runtime\//.test(host + client + libs));
check('root never falls back to cwd', !/return process\.cwd\(\)/.test(host));
check('client declares sidebarRight', /export const inject = \[[^\]]*'sidebarRight'/.test(client));
check('exactly one settings registration', (client.match(/contribute\(ctx, 'plugins\.bundle\.config'/g) || []).length === 1);
check('no false "Opened the Trust tab" text', !/Opened the Trust tab/.test(host));
check('package name is dsh-atl-trust', /PACKAGE_NAME = '@depie99\/dsh-atl-trust'/.test(builder));
const releaseJson = JSON.parse(fs.readFileSync(path.join(root, 'release/version.json'), 'utf8'));
check('version from release/version.json', /PACKAGE_VERSION = RELEASE\.plugin/.test(builder) && releaseJson.plugin === '0.10.1');
check('host range derived from release/version.json hosts (issue #149)', /dshEnginesRange\(RELEASE\)/.test(builder)
  && !/['"]>=['"]\s*\+/.test(builder)
  && !/['"] <0\.\d/.test(builder)
  && Array.isArray(releaseJson.hosts) && releaseJson.hosts.length >= 1 && releaseJson.hosts.includes(releaseJson.host));
check('client keeps its own config key', /const PACKAGE = '@depie99\/dsh-atl-trust'/.test(client));
check('build stamps the version', /__ATL_VERSION__/.test(builder) && /__ATL_VERSION__/.test(client));

console.log(failures.length ? failures.length + ' contract failure(s)' : 'contract OK');
process.exit(failures.length ? 1 : 0);
