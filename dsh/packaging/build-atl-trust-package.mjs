#!/usr/bin/env node
/**
 * Build the installable ATL DSH web bundle (P3).
 *
 * Output is a DSH package (docs/dsh-trust-surfaces.md sections 3 and 10):
 *   - ./client  built by esbuild into the lazy-CJS __ModuleLoader__ factory form
 *               (same banner/footer as Agent-Trust-Ladder/scripts/build-plugins.mjs:36),
 *               React and the host primitives kept external (shared module table);
 *   - main      the DSH Host plugin entry (tools/pre-execute gate, ctx.jobs
 *               recheck worker, ctx.commands, GET/POST /api/atl/trust routes);
 *   - lib/      the dsh/lib tree the Host entry needs (ledger, lock, policy,
 *               engine, store, format, tokens);
 *   - dsh.bundle.patch -> ./cordis.patch.yml inserting the Host row
 *               { id: atl-trust, name: "@depie99/dsh-atl-trust" }; engines.dsh
 *               is the exact alternation of the tested hosts
 *               (release/version.json "hosts", see ./host-range.mjs).
 *
 * Usage (from the workspace root or from Agent-Trust-Ladder):
 *   node dsh/packaging/build-atl-trust-package.mjs [--out <dir>] [--force]
 *        [--tarball] [--probe-host]
 *
 * --out        output directory (default <ATL>/.local/atl-trust-dsh; must stay
 *              inside the workspace and under .local/).
 * --force      replace an existing output directory (verified inside .local/).
 * --tarball    also run npm pack and leave .local/atl-trust-dsh-<version>.tgz.
 * --probe-host when plugins/atl-trust-host.mjs is absent, package the temporary
 *              probe host at .local/probe-atl-host.mjs (fixture for live smoke
 *              until P2 lands). NEVER use this for a real install.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dshEnginesRange, validateRelease } from './host-range.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const atlRoot = path.resolve(here, '../..');
const workspaceRoot = path.resolve(atlRoot, '..');
const requireFromAtl = createRequire(path.join(atlRoot, 'package.json'));
const esbuild = requireFromAtl('esbuild');

const RELEASE = JSON.parse(fs.readFileSync(path.join(atlRoot, 'release/version.json'), 'utf8'));
// The engines.dsh range only admits hosts with recorded evidence (issue #149);
// a manifest without a valid hosts list must fail the build, not ship a claim.
validateRelease(RELEASE);
export const PACKAGE_NAME = '@depie99/dsh-atl-trust';
export const PACKAGE_VERSION = RELEASE.plugin;
export const HOST_ROW_ID = 'atl-trust';
const CLIENT_SOURCE = path.join(atlRoot, 'plugins/atl-trust-client.mjs');
const HOST_SOURCE = path.join(atlRoot, 'plugins/atl-trust-host.mjs');
const PROBE_HOST_SOURCE = path.join(workspaceRoot, '.local/probe-atl-host.mjs');
const DEFAULT_OUT = path.join(workspaceRoot, '.local/atl-trust-dsh');
/** The shared module table keeps React and the host primitives external. */
const EXTERNALS = ['react', '@deepseek-ai/dsh-client-ui-primitives/client', '@deepseek-ai/dsh-client-ui-primitives'];
/** Host lib modules copied beside the Host entry. */
const HOST_LIBS = ['ledger.mjs', 'lock.mjs', 'policy.mjs', 'engine.mjs', 'store.mjs', 'format.mjs', 'tokens.mjs'];

function parseArgs(argv) {
  const options = { out: DEFAULT_OUT, force: false, tarball: false, probeHost: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--out') {
      const value = argv[index + 1];
      if (!value) throw new Error('--out needs a directory');
      options.out = path.resolve(process.cwd(), value);
      index += 1;
    } else if (arg === '--force') options.force = true;
    else if (arg === '--tarball') options.tarball = true;
    else if (arg === '--probe-host') options.probeHost = true;
    else throw new Error('unknown flag: ' + arg);
  }
  return options;
}

function assertSafeOutput(out) {
  const relativeWorkspace = path.relative(path.resolve(workspaceRoot), path.resolve(out));
  const insideWorkspace = relativeWorkspace !== '' && !relativeWorkspace.startsWith('..') && !path.isAbsolute(relativeWorkspace);
  const insideLocal = path.resolve(out).split(path.sep).includes('.local');
  const labelled = path.basename(out).startsWith('atl-trust');
  if (!insideWorkspace || !insideLocal || !labelled) {
    throw new Error('refusing to write outside the workspace .local/ atl-trust* directory: ' + out);
  }
}

function resolveHostSource(options) {
  if (fs.existsSync(HOST_SOURCE)) return { file: HOST_SOURCE, probe: false };
  if (options.probeHost && fs.existsSync(PROBE_HOST_SOURCE)) return { file: PROBE_HOST_SOURCE, probe: true };
  throw new Error('missing Host plugin: ' + HOST_SOURCE
    + ' (P2 has not landed it yet; build with --probe-host only for local smoke)');
}

function buildClient() {
  const result = esbuild.buildSync({
    entryPoints: [CLIENT_SOURCE],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'cjs',
    target: 'chrome120',
    external: EXTERNALS,
    define: { __ATL_VERSION__: JSON.stringify(PACKAGE_VERSION) },
    banner: { js: 'window.__ModuleLoader__.load({id:"' + PACKAGE_NAME + '",factory:(require)=>{var module={exports:{}};var exports=module.exports;' },
    footer: { js: 'return module.exports;}});' },
    logLevel: 'silent',
  });
  const text = result.outputFiles[0].text;
  if (!text.includes('__ModuleLoader__.load')) throw new Error('client bundle lost the ModuleLoader registration');
  if (!text.includes(PACKAGE_NAME)) throw new Error('client bundle does not name the package id');
  return text;
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

/**
 * Build the package.
 * @param {object} options - parsed CLI options.
 * @returns {object} build report.
 */
export function buildPackage(options) {
  assertSafeOutput(options.out);
  const host = resolveHostSource(options);
  const client = buildClient();
  if (fs.existsSync(options.out)) {
    if (!options.force) throw new Error('output exists: ' + options.out + ' (use --force to replace)');
    fs.rmSync(options.out, { recursive: true, force: true });
  }
  // Preserve the repository layout inside the package: plugins/ host entry beside
  // dsh/lib, so the host plugin's relative imports resolve unchanged.
  fs.mkdirSync(path.join(options.out, 'plugins'), { recursive: true });
  fs.mkdirSync(path.join(options.out, 'dsh/lib'), { recursive: true });
  fs.mkdirSync(path.join(options.out, 'dsh/web'), { recursive: true });
  // Client half.
  fs.writeFileSync(path.join(options.out, 'client.js'), client);
  // Host half + the lib tree it needs.
  fs.copyFileSync(host.file, path.join(options.out, 'plugins/atl-trust-host.mjs'));
  const copiedLibs = [];
  for (const lib of HOST_LIBS) {
    const source = path.join(atlRoot, 'dsh/lib', lib);
    if (!fs.existsSync(source)) continue;
    fs.copyFileSync(source, path.join(options.out, 'dsh/lib', lib));
    copiedLibs.push(lib);
  }
  for (const asset of ['selectors.mjs', 'styles.mjs', 'turn.mjs']) {
    const source = path.join(atlRoot, 'dsh/web', asset);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(options.out, 'dsh/web', asset));
  }
  fs.copyFileSync(path.join(here, 'README.md'), path.join(options.out, 'README.md'));
  // Package manifest.
  const manifest = {
    name: PACKAGE_NAME,
    version: PACKAGE_VERSION,
    description: 'ATL native DSH surfaces: trust verdicts in chat, an evidence-gated approval ask, a Trust panel section and settings.',
    license: 'MIT',
    type: 'module',
    main: './plugins/atl-trust-host.mjs',
    exports: {
      '.': './plugins/atl-trust-host.mjs',
      './client': './client.js',
      './selectors': './dsh/web/selectors.mjs',
    },
    engines: { node: RELEASE.node, dsh: dshEnginesRange(RELEASE) },
    dsh: {
      bundle: { patch: './cordis.patch.yml' },
      client: {
        platform: 'web',
        inject: [
          '@deepseek-ai/dsh-client-ui-renderer',
          '@deepseek-ai/dsh-client-ui-chat',
          '@deepseek-ai/dsh-client-ui-conversation',
          '@deepseek-ai/dsh-client-ui-session-panel',
          '@deepseek-ai/dsh-client-ui-sidebar-right',
          '@deepseek-ai/dsh-client-ui-workspace',
          '@deepseek-ai/dsh-client-ui-plugin-manager',
        ],
      },
    },
  };
  writeJson(path.join(options.out, 'package.json'), manifest);
  // Bundle patch: the Host row for the web profile (docs/dsh-trust-surfaces.md section 10.1).
  fs.writeFileSync(path.join(options.out, 'cordis.patch.yml'),
    '- insert:\n'
    + '    - id: ' + HOST_ROW_ID + '\n'
    + '      name: "' + PACKAGE_NAME + '"\n');
  writeJson(path.join(options.out, 'atl-build.json'), {
    package: PACKAGE_NAME,
    version: PACKAGE_VERSION,
    builtAt: new Date().toISOString(),
    hostSource: path.relative(workspaceRoot, host.file),
    probe: host.probe,
    externals: EXTERNALS,
    copiedLibs,
  });
  let tarball = null;
  if (options.tarball) {
    const destination = path.join(workspaceRoot, '.local');
    const npmCache = path.join(workspaceRoot, '.local/npm-cache');
    fs.mkdirSync(npmCache, { recursive: true });
    const output = execFileSync('npm', ['pack', options.out, '--pack-destination', destination, '--json'], {
      encoding: 'utf8',
      env: { ...process.env, npm_config_cache: npmCache },
    });
    const packed = JSON.parse(output);
    tarball = path.join(destination, packed[0].filename);
  }
  return {
    out: options.out,
    tarball,
    probe: host.probe,
    hostSource: path.relative(workspaceRoot, host.file),
    clientBytes: client.length,
    copiedLibs,
    files: fs.readdirSync(options.out, { recursive: true }).map(String).sort(),
  };
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    const report = buildPackage(parseArgs(process.argv.slice(2)));
    console.log(JSON.stringify(report, null, 2));
    if (report.probe) console.error('atl-build: WARNING packaged the temporary probe Host (fixture) - rebuild once plugins/atl-trust-host.mjs lands.');
  } catch (error) {
    console.error('atl-build: ' + (error && error.message ? error.message : String(error)));
    process.exitCode = 1;
  }
}
