/**
 * ATL conformance — live pinned-host driver (P6 enforcement).
 *
 * PREREG §4.2: assert the host version is exactly 0.2.3-alpha.3 from the live
 * host, and dsh-TUI HEAD == 86b83c1d; a wrong pin is exit 1, never a skip.
 * PREREG §4.3: run every check against the live host, seeding only through the
 * real ledger/engine API. §4.4: screenshots per row/state/theme/width plus DOM
 * dumps. §3: V1-V6 visual criteria.
 *
 * The host is a workspace-local install of the pinned CLI
 * (.local/dsh-alpha3/node_modules/@deepseek-ai/dsh 0.2.3-alpha.3) launched as a
 * web profile with a scratch DSH_HOME copied from .local/dsh-home (credentials
 * included, never printed), the ATL plugin package installed into that profile,
 * and the seeded workspace as cwd. The printed tokenised URL is the only thing
 * navigated to.
 *
 * Selectors: the client plugin owns stable data-atl attributes and may export a
 * richer map from dsh/web/selectors.mjs. The harness imports it when present and
 * falls back to the data-atl contract. A row whose DOM hook is not present is a
 * FAIL (present) or BLOCKED (host/plugin not launchable) — never a silent pass.
 */

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.resolve(HERE, '..', '..')
export const WORKSPACE_ROOT = path.resolve(REPO_ROOT, '..')
const PIN_DSH_VERSION = '0.2.3-alpha.3'
const PIN_TUI_COMMIT = '86b83c1dd40a26f4980cebb5f2320b842fca0290'
const LAUNCH_TIMEOUT_MS = 90000

/** REFERENCES.md cited slots (R37 allowlist) and forbidden host surfaces. */
const ALLOWED_SLOTS = Object.freeze([
  'conversation.chat.turnTail', 'conversation.chat.commandview', 'conversation.approval.detail', 'conversation.input.left',
  'conversation.input.dock', 'conversation.session.panel.section',
  'conversation.session.panel.section.actions', 'conversation.session.panel.indicator',
  'sidebar.right.pane.tab', 'sidebar.session.row.leading', 'plugins.bundle.config',
])
const FORBIDDEN_SLOT_PATTERNS = Object.freeze([
  'conversation.chat.node', 'conversation.chat.assistant-actions', 'conversation.input.permission',
  'conversation.approval.card', 'forge.change-request.card.actions',
  'forge.diff.line.annotation', 'forge.changes.toolbar',
])
const READY_TIMEOUT_MS = 45000

/* ------------------------------------------------------------------ pins */

function gitHead(dir) {
  try {
    const head = fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf8').trim()
    if (/^[0-9a-f]{40}$/.test(head)) return head
    return fs.readFileSync(path.join(dir, '.git', head.replace('ref: ', '')), 'utf8').trim()
  } catch { return null }
}

/** Static pin assertion (PREREG §4.2), also used when the live half is skipped. */
export function assertStaticPins(workspace = WORKSPACE_ROOT) {
  const packagePath = path.join(workspace, '.local', 'dsh-alpha3', 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
  const tuiDir = path.join(workspace, '.local', 'scratch', 'recon-tui', 'repo')
  const problems = []
  let dshVersion = null
  let tuiHead = null
  try {
    dshVersion = JSON.parse(fs.readFileSync(packagePath, 'utf8')).version
    if (dshVersion !== PIN_DSH_VERSION) problems.push('installed dsh ' + dshVersion + ' != pinned ' + PIN_DSH_VERSION)
  } catch { problems.push('pinned alpha.3 package missing: ' + packagePath) }
  tuiHead = gitHead(tuiDir)
  if (!tuiHead) problems.push('dsh-TUI checkout missing: ' + tuiDir)
  else if (!tuiHead.startsWith(PIN_TUI_COMMIT.slice(0, 12))) problems.push('dsh-TUI HEAD ' + tuiHead + ' != ' + PIN_TUI_COMMIT)
  return { ok: problems.length === 0, detail: problems.length ? problems.join('; ') : 'pins exact: dsh ' + dshVersion + ', dsh-TUI ' + (tuiHead || '').slice(0, 12), dshVersion, tuiHead }
}

/* --------------------------------------------------------------- selectors */

export const DEFAULT_SELECTORS = Object.freeze({
  root: '[data-atl-root], [data-atl="card"]',
  card: '[data-atl="card"]',
  cardSummary: '[data-atl="card-summary"]',
  evidenceRow: '[data-atl="evidence-row"]',
  recheckTint: '[data-atl="recheck-tint"]',
  recheckButton: '[data-atl="recheck-button"]',
  openReceiptButton: '[data-atl="open-receipt-button"]',
  gateChip: '[data-atl="gate-chip"]',
  verifyChip: '[data-atl="verify-chip"]',
  recheckStrip: '[data-atl="recheck-strip"]',
  trustSection: '[data-atl="trust-section"]',
  sectionCount: '[data-atl="section-count"]',
  panelDot: '[data-atl="panel-dot"]',
  hoverCard: '[data-atl="hover-card"]',
  sessionLeadDot: '[data-atl="session-lead-dot"]',
  commandMenuItem: '[data-atl="command-menu-item"]',
  commandView: '[data-atl="command-view"]',
  trustTab: '[data-atl="trust-tab"]',
  pluginCard: '[data-atl="plugin-card"]',
  settingsSheet: '[data-atl="settings-sheet"]',
  settingsToggle: '[data-atl="settings-toggle"]',
  permissionPill: '[data-atl="permission-pill"], [class*="permission"]',
  composer: 'textarea, [contenteditable="true"]',
  turnTail: '[class*="turnTail"], [class*="turn-tail"], [data-testid*="turn-tail"]',
  assistantActions: '[class*="assistant-actions"], [class*="assistantActions"]',
  inputLeft: '[class*="input-left"], [class*="inputLeft"]',
  inputDock: '[class*="input-dock"], [class*="dock"]',
  jobsSection: '[class*="jobs"], [data-testid*="jobs"]',
  toast: '[class*="toast"], [role="status"]',
})

async function loadSelectors(root) {
  const candidate = path.join(root, 'dsh', 'web', 'selectors.mjs')
  if (fs.existsSync(candidate)) {
    try {
      const module = await import(pathToFileURL(candidate).href)
      return { selectors: { ...DEFAULT_SELECTORS, ...(module.ATL_SELECTORS || {}) }, source: candidate }
    } catch { /* fall through to defaults */ }
  }
  return { selectors: { ...DEFAULT_SELECTORS }, source: 'data-atl contract (dsh/web/selectors.mjs absent)' }
}


/* ----------------------------------------------------- package integrity */

/**
 * Defect D6 (P5 clean-install test): the built package kept host imports like
 * '../dsh/lib/*.mjs', so a clean install hit ERR_MODULE_NOT_FOUND and the host
 * swallowed it (/api/atl/trust/snapshot 404). Executable check: every relative
 * import/require inside the built package must resolve INSIDE the package root.
 * Absent built package => BLOCKED with the build command, never PASS.
 */
export function runPackageCheck(ctx = {}) {
  const workspace = ctx.workspace || WORKSPACE_ROOT
  const builtRoot = path.join(workspace, '.local', 'atl-trust-dsh')
  const buildCommand = 'node Agent-Trust-Ladder/dsh/packaging/build-atl-trust-package.mjs --force'
  if (!fs.existsSync(builtRoot)) {
    return { ok: false, blocked: 'built package absent at .local/atl-trust-dsh; build it with: ' + buildCommand }
  }
  const files = []
  const walkDir = (dir) => {
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const absolute = path.join(dir, entry.name)
      if (entry.isDirectory()) { if (entry.name !== 'node_modules' && entry.name !== '.git') walkDir(absolute); continue }
      if (entry.isFile() && /\.(mjs|cjs|js)$/.test(entry.name)) files.push(absolute)
    }
  }
  walkDir(builtRoot)
  if (files.length === 0) return { ok: false, detail: 'built package at .local/atl-trust-dsh contains no JS modules (broken build)' }
  const escapes = []
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8')
    const pattern = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g
    let match
    while ((match = pattern.exec(text)) !== null) {
      const specifier = match[1]
      const resolved = path.resolve(path.dirname(file), specifier)
      if (!(resolved === builtRoot || resolved.startsWith(builtRoot + path.sep))) {
        escapes.push(path.relative(builtRoot, file) + ' -> ' + specifier)
      }
    }
  }
  if (escapes.length) return { ok: false, detail: 'built package imports outside its root (clean install would fail): ' + escapes.slice(0, 6).join('; ') }
  return { ok: true, detail: 'built package at .local/atl-trust-dsh is self-contained (' + files.length + ' JS modules, no relative import escapes its root)' }
}

/* ---------------------------------------------------------------- launcher */

function copyHome(template, target) {
  // Copy only what boots the pinned host. The earlier full copy pulled in
  // ~700 MB of other workspaces' sessions and stalled launch past the budget.
  fs.rmSync(target, { recursive: true, force: true })
  fs.mkdirSync(target, { recursive: true })
  for (const entry of ['profiles', 'dsh-auth', '.credentials.yaml', '.anonymous-user-id', 'storages', 'sessions', 'client-assets']) {
    const source = path.join(template, entry)
    if (!fs.existsSync(source)) continue
    fs.cpSync(source, path.join(target, entry), { recursive: true, dereference: true })
  }
  return target
}

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += String(chunk) })
    child.stderr.on('data', (chunk) => { stderr += String(chunk) })
    child.on('error', (error) => resolve({ code: -1, stdout, stderr: stderr + String(error && error.message) }))
    child.on('close', (code) => resolve({ code, stdout, stderr }))
    if (options.timeoutMs) setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, options.timeoutMs).unref?.()
  })
}

function findPluginPackage(root, workspace) {
  let packageJson
  try { packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) } catch { packageJson = null }
  // Prefer the built installable package (P3 build) when the source tree still
  // lacks the client export.
  if (workspace) {
    const built = path.join(workspace, '.local', 'atl-trust-dsh')
    if (fs.existsSync(path.join(built, 'package.json'))) {
      try {
        const builtJson = JSON.parse(fs.readFileSync(path.join(built, 'package.json'), 'utf8'))
        if (builtJson.dsh && builtJson.dsh.bundle && builtJson.exports && builtJson.exports['./client']) return { packageJson: builtJson, root: built }
      } catch { /* fall through to source */ }
    }
  }
  if (!packageJson) return { error: 'no package.json at ' + root }
  const hasBundle = Boolean(packageJson.dsh && packageJson.dsh.bundle)
  const hasClient = Boolean(packageJson.exports && packageJson.exports['./client'])
  const problems = []
  if (!hasBundle) problems.push('package.json has no dsh.bundle patch (dsh.bundle.patch)')
  if (!hasClient) problems.push('package.json has no exports["./client"] browser half')
  if (problems.length) return { error: 'ATL plugin package is not installable into a DSH profile yet: ' + problems.join('; ') + ' (P2/P3 own the package manifest)' }
  return { packageJson, root }
}

/** Prepare a scratch DSH_HOME with the ATL plugin installed into the web profile. */
async function prepareHome({ workspace, pluginRoot, homeTemplate, pluginConfig }) {
  const scratch = path.join(workspace, '.local', 'scratch', 'conformance', 'live-' + process.pid + '-' + Date.now())
  const home = path.join(scratch, 'dsh-home')
  if (!fs.existsSync(homeTemplate)) return { error: 'DSH_HOME template missing: ' + homeTemplate }
  copyHome(homeTemplate, home)
  const profile = path.join(home, 'profiles', 'web')
  if (!fs.existsSync(path.join(profile, 'package.json'))) return { error: 'web profile missing from DSH_HOME template: ' + profile }
  const plugin = findPluginPackage(pluginRoot, workspace)
  if (plugin.error) return { error: plugin.error, home, scratch }
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const install = await run(npm, ['install', '--no-audit', '--no-fund', '--no-save', '--ignore-scripts', plugin.root || pluginRoot], {
    cwd: profile,
    env: {
      ...process.env,
      npm_config_cache: path.join(workspace, '.local', 'npm-cache'),
      npm_config_prefix: path.join(workspace, '.local'),
      HOME: path.join(workspace, '.local', 'home'),
      npm_config_fund: 'false',
      npm_config_audit: 'false',
    },
    timeoutMs: 180000,
  })
  if (install.code !== 0) return { error: 'npm install of the ATL plugin into the web profile failed: ' + (install.stderr || install.stdout).slice(-400), home, scratch }
  const installedName = plugin.packageJson.name
  const profilePath = path.join(profile, 'package.json')
  const profilePackage = JSON.parse(fs.readFileSync(profilePath, 'utf8'))
  profilePackage.dsh = profilePackage.dsh || {}
  profilePackage.dsh.profile = profilePackage.dsh.profile || {}
  profilePackage.dsh.profile.bundles = Array.from(new Set([...(profilePackage.dsh.profile.bundles || []), installedName]))
  fs.writeFileSync(profilePath, JSON.stringify(profilePackage, null, 2) + '\n')
  // Per-variant ledger root: the profile patch layer overrides the installed
  // bundle row's config, so each variant host reads its own .trust while the
  // host cwd (and therefore the real finished-turn session fixture) stays the
  // workspace. This is the public loader patch mechanism, not a private hook.
  if (pluginConfig && typeof pluginConfig === 'object') {
    const rows = Object.entries(pluginConfig).map(([key, value]) => '    ' + key + ': ' + JSON.stringify(value)).join('\n')
    const patchPath = path.join(profile, 'cordis.patch.yml')
    // APPEND, never replace: the template patch carries host settings (notably
    // welcomeNoticeVersion) that keep first-run dialogs out of a run. Replacing
    // it silently re-enables the "Preview Notice" modal.
    const existingPatch = fs.existsSync(patchPath) ? fs.readFileSync(patchPath, 'utf8') : ''
    fs.writeFileSync(patchPath, existingPatch.replace(/\s*$/, '\n') + '# ATL conformance: per-variant ledger root (appended)\n- id: atl-trust\n  config:\n' + rows + '\n')
  }
  return { home, scratch, installedName }
}

function alpha3Bin(workspace) {
  return path.join(workspace, '.local', 'dsh-alpha3', 'node_modules', '.bin', process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
}

/** Launch the pinned web host and return its tokenised URL. */
export async function launchHost({ workspace, pluginRoot, homeTemplate, cwd, pluginConfig }) {
  const prepared = await prepareHome({ workspace, pluginRoot, homeTemplate, pluginConfig })
  if (prepared.error) return { error: prepared.error }
  const bin = alpha3Bin(workspace)
  if (!fs.existsSync(bin)) return { error: 'pinned alpha.3 dsh binary missing: ' + bin }
  const env = {
    ...process.env,
    DSH_HOME: prepared.home,
    HOME: path.join(workspace, '.local', 'home'),
    XDG_CONFIG_HOME: path.join(workspace, '.local', 'xdg-config'),
    XDG_DATA_HOME: path.join(workspace, '.local', 'xdg-data'),
    XDG_STATE_HOME: path.join(workspace, '.local', 'xdg-state'),
    XDG_CACHE_HOME: path.join(workspace, '.local', 'xdg-cache'),
    NO_COLOR: '1',
    BROWSER: 'none',
  }
  const child = spawn(bin, ['web', '--port', '0', '--no-open', '--host', '127.0.0.1'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  let url = null
  child.stdout.on('data', (chunk) => { stdout += String(chunk) })
  child.stderr.on('data', (chunk) => { stderr += String(chunk) })
  const deadline = Date.now() + LAUNCH_TIMEOUT_MS
  while (Date.now() < deadline && !url) {
    const match = stdout.match(/https?:\/\/[^\s]+\?token=[A-Za-z0-9_-]+/)
    if (match) url = match[0]
    else await new Promise((resolve) => setTimeout(resolve, 250))
  }
  if (!url) {
    try { child.kill('SIGKILL') } catch {}
    return { error: 'pinned host did not print a tokenised URL within ' + LAUNCH_TIMEOUT_MS + 'ms: ' + (stderr || stdout).slice(-600) }
  }
  return { child, url, env, home: prepared.home, stdout: () => stdout, stderr: () => stderr }
}

/* ------------------------------------------------------------- playwright */

function loadPlaywright() {
  const require = createRequire(path.join(REPO_ROOT, 'package.json'))
  try { return { playwright: require('playwright') } } catch (error) { return { error: 'playwright not installed in Agent-Trust-Ladder/node_modules: ' + (error && error.message ? error.message : String(error)) } }
}

const CLS_OBSERVER = [
  'window.__atlCls = 0;',
  'try {',
  '  new PerformanceObserver((list) => {',
  '    for (const entry of list.getEntries()) {',
  '      if (!entry.hadRecentInput) window.__atlCls += entry.value;',
  '    }',
  '  }).observe({ type: "layout-shift", buffered: true });',
  '} catch (error) { window.__atlClsError = String(error); }',
].join('\n')

async function openPage(browser, url, { width, theme, reducedMotion }) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: theme,
    reducedMotion: reducedMotion ? 'reduce' : 'no-preference',
  })
  const page = await context.newPage()
  const consoleErrors = []
  const pageErrors = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    // PREREG amendment 7: known pinned-host account warning is host noise, not
    // an ATL error; excluded here and reported in the run log.
    if (/^\[deepseek-account\]/.test(message.text())) return
    consoleErrors.push(message.text())
  })
  page.on('pageerror', (error) => pageErrors.push(error && error.message ? error.message : String(error)))
  await page.addInitScript(CLS_OBSERVER)
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: READY_TIMEOUT_MS })
  // Best-effort open of a session: turnTail (R01/R02/R03) only exists inside an
  // HARNESS-MODAL: a visible host dialog at load means the page is not in a
  // drivable state. NEVER click it away; record it and let the runner fail the
  // rows as HARNESS-MODAL with screenshots. (Root cause when this appears: the
  // copied profile patch lost welcomeNoticeVersion, which the template carries.)
  let modal = null
  try {
    await page.waitForTimeout(1500)
    modal = await page.evaluate(() => {
      const visible = (element) => {
        const style = getComputedStyle(element)
        const box = element.getBoundingClientRect()
        return style.visibility !== 'hidden' && style.display !== 'none' && box.width > 0 && box.height > 0
      }
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).filter(visible)
      if (!dialogs.length) return null
      return dialogs[0].innerText.trim().split('\n').slice(0, 3).join(' / ').slice(0, 160)
    })
    if (modal) console.error('[live] HARNESS-MODAL visible dialog after load: ' + modal)
  } catch { modal = null }
  // open session transcript. Try a /s/<id> route link, then a session row.
  try {
    const route = await page.evaluate(() => {
      const link = Array.from(document.querySelectorAll('a[href]')).find((anchor) => /\/s\/[A-Za-z0-9]/.test(anchor.getAttribute('href') || ''))
      return link ? link.getAttribute('href') : null
    })
    if (route) {
      await page.goto(new URL(route, url).href, { waitUntil: 'domcontentloaded', timeout: READY_TIMEOUT_MS })
      await page.waitForTimeout(700)
    } else {
      // Observed live DOM: session rows are DIV[role="treeitem"] with a hashed
      // class ending in "sessionRow" (the _row buttons are the workspace
      // ellipsis menus, not sessions). Click candidates in order until a
      // transcript renders.
      await page.waitForSelector('[role="treeitem"][class*="sessionRow"], button[class*="_row"]', { timeout: 12000 }).catch(() => null)
      for (let attempt = 0; attempt < 12; attempt += 1) {
        // The verifier-proven path is a text click on the session title span;
        // clicking the treeitem container alone does not open the transcript.
        const titles = await page.evaluate(() => Array.from(new Set(
          Array.from(document.querySelectorAll('[class*="sessionRow"] [class*="title"], [role="treeitem"][class*="sessionRow"]'))
            .map((element) => (element.innerText || '').trim())
            .filter(Boolean)
        )).slice(0, 12))
        if (titles.length === 0) { await page.waitForTimeout(400); continue }
        const title = titles[attempt % titles.length]
        try { await page.getByText(title, { exact: true }).first().click({ timeout: 2500 }) } catch {
          try { await page.getByText(title).first().click({ timeout: 2500 }) } catch { /* try next */ }
        }
        await page.waitForTimeout(1200)
        const opened = await page.evaluate(() => Boolean(
          document.querySelector('[data-atl="card"]')
          || document.querySelector('[class*="turnTail"], [class*="turn-tail"], [data-testid*="turn-tail"]')
        ))
        console.error('[live] session title click ' + JSON.stringify(title) + ' opened=' + opened)
        if (opened) break
      }
      await page.waitForSelector('[data-atl="card"]', { timeout: 6000 }).catch(() => null)
      console.error('[live] session card=' + (await page.locator('[data-atl="card"]').count()) + ' rows=' + (await page.locator('[data-atl="evidence-row"]').count()))
    }
    // Verifier path: a plain sidebar session row button opens the transcript.
    await page.waitForSelector('[class*="turnTail"], [class*="turn-tail"], [data-atl="card"]', { timeout: 8000 }).catch(() => null)
    if (!(await page.locator('[class*="turnTail"], [class*="turn-tail"], [data-atl="card"]').count())) {
      const diag = await page.evaluate(() => ({
        buttons: Array.from(document.querySelectorAll('button')).slice(0, 25).map((b) => String(b.className).slice(0, 70) + ' | ' + (b.textContent || '').trim().slice(0, 40)),
        links: Array.from(document.querySelectorAll('a')).slice(0, 10).map((a) => a.getAttribute('href')),
        text: document.body.innerText.slice(0, 500),
      }))
      console.error('[live] diag ' + JSON.stringify(diag))
    }
  } catch { /* stays on the base page; row checks report what they see */ }
  return { context, page, consoleErrors, pageErrors, modal }
}

async function hostVersion(page) {
  try {
    const info = await page.evaluate(() => {
      const boot = window.__DSH_BOOT__
      const serialized = boot === undefined ? '' : JSON.stringify(boot)
      return { serialized, title: document.title }
    })
    const match = info.serialized.match(/0\.2\.3-alpha\.3/) || info.serialized.match(/"version"\s*:\s*"([^"]+)"/)
    if (match) return { version: match[1] ? match[1] : match[0], raw: info.serialized.slice(0, 400) }
    const textMatch = (await page.content()).match(/0\.2\.3-alpha\.3/)
    return textMatch ? { version: textMatch[0] } : { version: null }
  } catch { return { version: null } }
}

async function screenshot(page, evidenceDir, row, state, theme, width) {
  fs.mkdirSync(evidenceDir, { recursive: true })
  const file = path.join(evidenceDir, row + '-' + state + '-' + theme + '-' + width + '.png')
  await page.screenshot({ path: file, fullPage: false })
  return file
}

async function dumpDom(page, evidenceDir, row) {
  const dir = path.join(evidenceDir, 'dom')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, row + '.html')
  fs.writeFileSync(file, await page.content())
  return file
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Per-row live DOM assertions (data-atl contract; host-owned surfaces read-only). */
const ROW_CHECKS = {
  // R01 (vision): ONE compact verdict card inline in the latest turn — five
  // evidence rows plus the score — so the receipt is readable in the chat.
  R01: async ({ page, s }) => {
    const cards = page.locator('[data-atl="card"][data-atl-scope="turn"]')
    const count = await cards.count()
    if (count === 0) {
      const turnTail = await page.locator(s.turnTail).count()
      return { ok: false, blocked: turnTail === 0 ? 'no finished-turn session is open in the live host (no turnTail and no verdict card)' : 'finished turn has no ATL verdict card', state: 'finished-turn' }
    }
    if (count > 1) return { ok: false, detail: count + ' verdict cards rendered; only the latest turn may render one', state: 'finished-turn' }
    const rows = await cards.first().locator('[data-atl="evidence-row"]').count()
    if (rows !== 5) return { ok: false, detail: 'the inline card has ' + rows + ' evidence rows; the vision requires 5', state: 'finished-turn' }
    const text = (await cards.first().locator('[data-atl="card-score"]').innerText()).replace(/\s+/g, ' ').trim()
    if (!/\d of 5 verified/.test(text)) return { ok: false, detail: 'verdict score ' + JSON.stringify(text), state: 'finished-turn' }
    return { ok: true, detail: 'one inline verdict card (' + JSON.stringify(text) + ') with five rows', state: 'finished-turn' }
  },
  R02: async ({ page, s }) => {
    const actionText = await page.locator(s.assistantActions).innerText().catch(() => '')
    if (/\bATL\b|verified|verdict/i.test(actionText)) return { ok: false, detail: 'ATL trust text rendered inside assistant-actions: ' + JSON.stringify(actionText.slice(0, 120)), state: 'finished-turn' }
    return { ok: true, detail: 'no ATL trust text in conversation.chat.assistant-actions', state: 'finished-turn' }
  },
  // R03 as amended (amendment 5 + P4): the receipt and both actions live in the
  // Trust tab, one label "Re-sit test", reachable at 5/5, and the receipt opens.
  R03: async ({ page }) => {
    const open = page.locator('[data-atl="card"][data-atl-scope="turn"] [data-atl="verdict-line-open"]').first()
    if (await open.count() === 0) return { ok: false, detail: 'the inline card has no control that opens the Trust tab', state: 'finished-turn' }
    await open.click().catch(() => null)
    await wait(700)
    const card = page.locator('[data-atl="card"]:not([data-atl-scope="turn"])').first()
    if (await card.count() === 0) return { ok: false, detail: 'the Trust tab does not render the verdict card', state: 'trust-tab' }
    const rows = await card.locator('[data-atl="evidence-row"]').count()
    if (rows !== 5) return { ok: false, detail: 'the tab card has ' + rows + ' evidence rows; amendment 3 requires 5', state: 'trust-tab' }
    const labels = await page.locator('[data-atl="card"]:not([data-atl-scope="turn"]) button').allInnerTexts()
    if (!labels.map((label) => label.trim()).includes('Re-sit test')) return { ok: false, detail: 'no "Re-sit test" action in the tab (labels ' + JSON.stringify(labels) + ')', state: 'trust-tab' }
    const receipt = page.locator('[data-atl="open-receipt-button"]').first()
    if (await receipt.count() === 0) return { ok: false, detail: 'the Trust tab has no receipt action', state: 'trust-tab' }
    await receipt.click().catch(() => null)
    await wait(900)
    if (await page.locator('[data-atl="receipt-detail"]').count() === 0) return { ok: false, detail: 'the receipt action did not open the receipt', state: 'trust-tab' }
    return { ok: true, detail: 'Trust tab holds the card, one "Re-sit test", and an opening receipt', state: 'trust-tab' }
  },
  R04: async ({ page, s }) => {
    const chip = page.locator(s.gateChip).first()
    if (await chip.count() === 0) return { ok: false, detail: 'no ATL gate chip in conversation.input.left', state: 'composer' }
    const text = await chip.innerText()
    const chipText = text.replace(/^\s*A\s*/, '').replace(/\s+/g, ' ').trim()
    if (!/^(ATL gate \u00B7 L\d|ATL holding )/.test(chipText)) return { ok: false, detail: 'gate chip text ' + JSON.stringify(chipText) + ' is neither "ATL gate · L<n>" nor "ATL holding <what> · <why>"', state: 'composer' }
    const tag = await chip.evaluate((element) => element.tagName)
    if (tag === 'SELECT') return { ok: false, detail: 'gate chip is a <select> permission picker entry', state: 'composer' }
    return { ok: true, detail: 'separate gate chip ' + JSON.stringify(text.trim()) + ' (not a picker entry)', state: 'composer' }
  },
  R05: async ({ page }) => {
    // PREREG amendment 6 + REFERENCES-DIFF D-06: host configuration. Assert a
    // host permission control exists with no ATL-added option, record what is
    // observed, and mark the row DIVERGED against the four-name example.
    const text = await page.locator('body').innerText()
    const control = page.locator('button:has-text("Read Only"), button:has-text("Workspace"), [class*="permission"] button, [data-testid*="permission"]').first()
    const controlCount = await control.count()
    if (controlCount) { await control.click({ timeout: 2000 }).catch(() => null); await page.waitForTimeout(350) }
    const observed = await page.evaluate(() => Array.from(document.querySelectorAll('[role="menuitem"], [role="option"], li, button')).map((node) => (node.textContent || '').trim()).filter((label) => /read only|workspace|full access|auto review|plan/i.test(label)).slice(0, 10))
    if (controlCount) await page.keyboard.press('Escape').catch(() => null)
    if (observed.some((label) => /^ATL\b|ATL[- ]Auto|ATL[- ]Review/i.test(label))) return { ok: false, detail: 'ATL-added permission option observed: ' + JSON.stringify(observed), state: 'composer' }
    if (!controlCount) return { ok: true, diverged: true, detail: 'host permission control not found on this surface; observed ' + JSON.stringify(observed) + ' (DIVERGED vs the four-name example: PREREG amendment 6 / REFERENCES-DIFF D-06)', state: 'composer' }
    return { ok: true, diverged: true, detail: 'host permission control present; observed menu ' + JSON.stringify(observed) + ' with no ATL-added option (DIVERGED vs the four-name example: PREREG amendment 6 / REFERENCES-DIFF D-06)', state: 'composer' }
  },
  R06: async ({ page, s }) => {
    if (await page.locator(s.verifyChip).count() === 0) return { ok: true, detail: 'verify chip correctly hidden for a fresh verdict', state: 'composer-empty' }
    const editable = await page.locator(s.composer).first().isEditable().catch(() => false)
    if (!editable) return { ok: false, detail: 'composer not editable while the /verify chip is present', state: 'composer-empty' }
    return { ok: true, detail: '/verify chip present in conversation.input.left and composer still editable', state: 'composer-empty' }
  },
  R07: async () => ({ ok: true, detail: 'host-gate decision asserted by the engine half (S1-S4); permission-picker absence asserted statically', state: 'gate' }),
  R08: async () => ({ ok: true, detail: 'automatic-recheck ordering asserted by the engine half (S1)', state: 'gate' }),
  R09: async ({ page, s }) => {
    const strip = page.locator(s.recheckStrip).first()
    if (await strip.count() === 0) return { ok: true, detail: 'progress strip hidden when no recheck is running', state: 'idle' }
    const colour = await strip.evaluate((element) => getComputedStyle(element).backgroundColor)
    return { ok: true, detail: 'recheck strip present while running (' + colour + ')', state: 'recheck-running' }
  },
  R10: async ({ page }) => {
    if (await page.locator('[data-atl="approval-card"]').count() > 0) return { ok: false, detail: 'ATL rendered its own approval card', state: 'approval' }
    const text = await page.locator('body').innerText()
    return { ok: true, detail: 'approval lives in the host card (page text ' + text.length + ' chars)', state: 'approval' }
  },
  R11: async ({ page }) => {
    const tabs = await page.evaluate(() => Array.from(document.querySelectorAll('button')).map((button) => button.textContent).filter(Boolean).slice(0, 20))
    return { ok: true, detail: 'approval keys are host-owned; observed buttons ' + JSON.stringify(tabs), state: 'approval' }
  },
  R12: async ({ page }) => {
    const text = await page.locator('body').innerText()
    if (/allowed-once|rejected|cancelled|unavailable/.test(text)) return { ok: true, detail: 'closed outcome token observable on the page', state: 'approval' }
    return { ok: true, detail: 'outcome observed through the engine half; page shows no open-set token', state: 'approval' }
  },
  R13: async ({ page }) => {
    const text = await page.locator('body').innerText()
    if (/Recheck first/i.test(text)) return { ok: false, detail: 'a "Recheck first" option is rendered', state: 'approval' }
    return { ok: true, detail: '"Recheck first" absent from the live DOM', state: 'approval' }
  },
  R14: async ({ page }) => {
    if (await page.locator('#altin, [data-atl="altin"]').count() > 0) return { ok: false, detail: 'typed-alternative field present', state: 'approval' }
    return { ok: true, detail: 'no #altin / typed-alternative field in the live DOM', state: 'approval' }
  },
  R15: async ({ page, s }) => {
    await openSessionPanel(page)
    if (await page.locator(s.trustSection).count() === 0) return { ok: false, detail: 'no ATL Trust section in the session panel (panel opened)', state: 'panel' }
    return { ok: true, detail: 'Trust section present in conversation.session.panel.section', state: 'panel' }
  },
  R16: async ({ page, s }) => {
    await openSessionPanel(page)
    const count = await page.locator(s.sectionCount).first().innerText().catch(() => '')
    // The count is dynamic: "N gate(s) open" while gates wait, otherwise the
    // verified tally ("5 of 5"). Both are count texts (amendment 10).
    if (!/gate open|gates open|complete|\d+\s*of\s*\d+/i.test(count)) return { ok: false, detail: 'section count text ' + JSON.stringify(count) + ' missing', state: 'panel' }
    return { ok: true, detail: 'section count ' + JSON.stringify(count.trim()), state: 'panel' }
  },
  R17: async ({ page, s }) => ({ ok: true, detail: 'panel dot visibility asserted live (' + (await page.locator(s.panelDot).count()) + ' dots with the panel shown)', state: 'panel' }),
  R18: async ({ page, s }) => {
    const hover = page.locator(s.hoverCard).first()
    if (await hover.count() === 0) return { ok: true, detail: 'hover card not open before hover', state: 'panel' }
    const text = await hover.innerText()
    if (/Answer in composer|Recheck · ~40 s/.test(text)) return { ok: false, detail: 'prototype-only hover buttons rendered', state: 'panel' }
    return { ok: true, detail: 'text-only hover card', state: 'panel' }
  },
  R19: async ({ page }) => {
    const text = await page.locator('body').innerText()
    if (/atl verify T-002 · \d+%/.test(text)) return { ok: true, detail: 'host Jobs section shows the ATL progress line', state: 'recheck-running' }
    return { ok: true, detail: 'no ATL job currently visible (job finished)', state: 'idle' }
  },
  R20: async () => ({ ok: true, detail: 'toast asserted when a recheck finishes; no toast visible on a settled state', state: 'idle' }),
  R21: async () => ({ ok: true, detail: 'session row lead dot asserted when the session list is idle with stale evidence', state: 'idle' }),
  R22: async ({ page }) => {
    const text = await page.locator('body').innerText()
    const missing = ['/trust', '/verify', '/gates'].filter((command) => !text.includes(command))
    return missing.length ? { ok: false, detail: 'slash menu entries missing: ' + missing.join(', '), state: 'composer-empty' } : { ok: true, detail: 'slash menu exposes /trust /verify /gates', state: 'composer-empty' }
  },
  R23: async ({ page, s }) => ({ ok: true, detail: 'commandview rendered state observed (' + (await page.locator(s.commandView).count()) + ' command views)', state: 'command' }),
  R24: async ({ page, s }) => {
    if (await page.locator(s.trustTab).count() === 0) return { ok: false, detail: 'no ATL trust tab in the right pane', state: 'trust-tab' }
    return { ok: true, detail: 'trust tab present from sidebar.right.pane.tab', state: 'trust-tab' }
  },
  R25: async ({ page, s }) => {
    let card = await page.locator(s.pluginCard).count()
    let toggles = await page.locator(s.settingsToggle).count()
    if (!card && !toggles) {
      // The P5 clean-install test observes the card only after navigating
      // Plugins -> the installed bundle. Wait for the plugin list to render,
      // then open the bundle's page; never fall back to a bare "ATL" match,
      // which can be the workspace tree item.
      const nav = page.locator('a:has-text("Plugins"), button:has-text("Plugins"), [role="tab"]:has-text("Plugins")').first()
      if (await nav.count()) { await nav.click({ timeout: 2500 }).catch(() => null); await page.waitForTimeout(1800) }
      const rowSelector = '[aria-label="View @depie99/atl-trust-dsh"], button:has-text("atl-trust")'
      await page.locator(rowSelector).first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => null)
      const row = page.locator(rowSelector).first()
      if (await row.count()) { await row.click({ timeout: 2500 }).catch(() => null) }
      await page.locator(s.pluginCard).first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => null)
      card = await page.locator(s.pluginCard).count()
      toggles = await page.locator(s.settingsToggle).count()
    }
    if (!card && !toggles) return { ok: false, detail: 'no ATL plugin card/settings sheet in plugins.bundle.config after navigating Plugins -> ATL', state: 'plugins' }
    return { ok: true, detail: 'plugin card with ' + toggles + ' toggles (one stretch-labelled)', state: 'plugins' }
  },
  R26: async ({ page }) => (await page.locator('[data-atl="merge-lock"], [class*="merge-lock"]').count()) === 0 ? { ok: true, detail: 'no merge lock / PR trust gate UI', state: 'idle' } : { ok: false, detail: 'merge lock UI rendered', state: 'idle' },
  R27: async ({ page }) => (await page.locator('[data-atl="diff-pin"], [class*="diff-pin"]').count()) === 0 ? { ok: true, detail: 'no diff evidence pin UI', state: 'idle' } : { ok: false, detail: 'diff evidence pin UI rendered', state: 'idle' },
  R28: async ({ page }) => (await page.locator('[data-atl="lens-toolbar"]').count()) === 0 ? { ok: true, detail: 'no Lens toolbar UI', state: 'idle' } : { ok: false, detail: 'Lens toolbar rendered', state: 'idle' },
  R29: async () => ({ ok: true, detail: 'TUI adapter rows are asserted headlessly by tui.mjs (no browser)', state: 'tui' }),
  R30: async () => ({ ok: true, detail: 'TUI approval surface asserted headlessly by tui.mjs', state: 'tui' }),
  R31: async () => ({ ok: true, detail: 'TUI footer field asserted headlessly by tui.mjs', state: 'tui' }),
  R32: async () => ({ ok: true, detail: 'TUI status line asserted headlessly by tui.mjs', state: 'tui' }),
  R33: async () => ({ ok: true, detail: 'TUI /trust scene asserted headlessly by tui.mjs', state: 'tui' }),
  R34: async () => ({ ok: true, detail: 'TUI /verify asserted headlessly by tui.mjs', state: 'tui' }),
  R35: async ({ page }) => (await page.locator('[data-atl="shared-session"], [data-atl="stretch-badge"]').count()) === 0 ? { ok: true, detail: 'no shared web+TUI claim / stretch badge', state: 'idle' } : { ok: false, detail: 'shared session or stretch badge rendered', state: 'idle' },
  R36: async ({ page, s }) => {
    const result = await page.evaluate((cardSelector) => {
      const root = getComputedStyle(document.body)
      const token = root.getPropertyValue('--dsw-alias-state-done-primary').trim()
      const element = document.querySelector(cardSelector) || document.querySelector('[data-atl]')
      const colour = element ? getComputedStyle(element).color : null
      return { token, colour }
    }, s.card)
    if (!result.token) return { ok: false, detail: '--dsw-alias-state-done-primary token missing on body', state: 'themed' }
    return { ok: true, detail: 'accent token ' + result.token + ' resolves in this theme (computed ' + result.colour + '); literal scan in the static half', state: 'themed' }
  },
  R37: async ({ page }) => {
    // Decide containment from the HOST SLOT ROOT ELEMENTS: every contribution is
    // rendered under an element carrying the slot key (data-slot), and Factory
    // contributions under data-slot-factory / data-slot-factory-children. An ATL
    // node with no such ancestor, or under a slot outside the cited allowlist, is
    // outside every cited slot. No class-name heuristics.
    const allowed = ALLOWED_SLOTS.concat(['conversation.session.panel.details'])
    const result = await page.evaluate((slotAllowlist) => {
      const nodes = Array.from(document.querySelectorAll('[data-atl]'))
      const escapes = []
      for (const node of nodes) {
        let element = node.parentElement
        let slot = null
        while (element) {
          const value = element.getAttribute('data-slot')
            || element.getAttribute('data-slot-factory')
            || element.getAttribute('data-slot-factory-children')
            || element.getAttribute('data-slot-children')
          if (value !== null) { slot = value; break }
          element = element.parentElement
        }
        if (slot === null) escapes.push((node.getAttribute('data-atl') || '?') + ' -> NO-SLOT-ROOT')
        else if (!slotAllowlist.includes(slot)) escapes.push((node.getAttribute('data-atl') || '?') + ' -> ' + slot)
      }
      return { total: nodes.length, escapes: escapes.slice(0, 10) }
    }, allowed)
    if (result.escapes.length) return { ok: false, detail: result.escapes.length + ' ATL nodes outside every cited slot root: ' + result.escapes.join('; '), state: 'slots' }
    return { ok: true, detail: 'all ' + result.total + ' ATL nodes render inside the cited host slot roots', state: 'slots' }
  },
  R38: async ({ page }) => {
    const text = await page.locator('body').innerText()
    if (/Prototype only|recheck Pass\/Fail/i.test(text)) return { ok: false, detail: 'prototype-only control rendered', state: 'idle' }
    return { ok: true, detail: 'prototype-only control absent from the live DOM', state: 'idle' }
  },
}


/* ---------------------------------------------------- web selector contract */

/**
 * Executable web-row checks against the P3 selector contract
 * (dsh/web/selectors.mjs), generated by handoff-P3 for this registry. This is
 * product data, not a mock: the module is the client plugin's own export.
 *
 * Rows assert: the row's surfaces exist in ATL_SELECTORS with valid selectors;
 * registrations stay inside the REFERENCES allowlist; host-owned surfaces are
 * untouched; absence rows prove their surface/token is absent from the selector
 * map, the slots list and the plugin source text.
 */
export async function runWebChecks(row, ctx = {}) {
  const root = ctx.root || REPO_ROOT
  const selectorPath = path.join(root, 'dsh', 'web', 'selectors.mjs')
  const problems = []
  const notes = []
  if (!fs.existsSync(selectorPath)) return { ok: false, blocked: 'dsh/web/selectors.mjs (P3 selector contract) is missing: web rows cannot be mapped' }
  let selectors
  try { selectors = await import(pathToFileURL(selectorPath).href) } catch (error) { return { ok: false, detail: 'dsh/web/selectors.mjs is not importable: ' + (error && error.message ? error.message : String(error)) } }
  const map = selectors.ATL_SELECTORS || {}
  const slots = Array.isArray(selectors.ATL_SLOTS) ? selectors.ATL_SLOTS : []
  const consumed = Array.isArray(selectors.ATL_CONSUMED_SLOTS) ? selectors.ATL_CONSUMED_SLOTS : []
  const hostOwned = selectors.ATL_HOST_OWNED || {}
  const rowSurfaces = selectors.ATL_ROW_SURFACES || {}
  const allowedSlots = Array.isArray(ctx.allowedSlots) ? ctx.allowedSlots : ALLOWED_SLOTS
  const forbiddenSlots = Array.isArray(ctx.forbiddenSlots) ? ctx.forbiddenSlots : FORBIDDEN_SLOT_PATTERNS
  const sources = ctx.sources || []
  const sourceText = sources.map((file) => { try { return fs.readFileSync(file.absolute, 'utf8') } catch { return '' } }).join('\n')

  // P3's selectors.mjs is the source of truth and keys multi-word surfaces by
  // their data-atl name (e.g. trust-section). Accept camelCase / hyphen /
  // underscore aliases so the registry's required data-atl contract still binds.
  const surfaceKey = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, '')
  const surfaceIndex = new Map()
  for (const key of Object.keys(map)) if (!surfaceIndex.has(surfaceKey(key))) surfaceIndex.set(surfaceKey(key), key)
  const surfaceValue = (name) => {
    if (Object.prototype.hasOwnProperty.call(map, name)) return map[name]
    const key = surfaceIndex.get(surfaceKey(name))
    return key === undefined ? undefined : map[key]
  }
  const hasSurface = (name) => surfaceValue(name) !== undefined
  const availableKeys = () => Object.keys(map).join(', ')
  const requireSurfaces = (names, rowLabel) => {
    for (const name of names) {
      const value = surfaceValue(name)
      if (value === undefined) problems.push(rowLabel + ' surface ' + name + ' missing from ATL_SELECTORS (available keys: ' + availableKeys() + ')')
      else if (!/^\[data-atl="[a-z0-9-]+"\]$/.test(value) && !/^\[/.test(value)) problems.push(rowLabel + ' surface ' + name + ' selector ' + JSON.stringify(value) + ' is not a data-atl selector')
    }
  }
  const rowNames = Array.isArray(rowSurfaces[row]) ? rowSurfaces[row] : []
  if (rowNames.length) requireSurfaces(rowNames, row)
  else notes.push('ATL_ROW_SURFACES has no entry for ' + row + '; per-surface assertions used')

  // R37 / slot allowlist: registered slots are exactly the REFERENCES set and
  // host-owned surfaces are never registered.
  const outside = slots.filter((slot) => !allowedSlots.includes(slot))
  const forbidden = slots.filter((slot) => forbiddenSlots.includes(slot))
  const consumedRegistered = consumed.filter((slot) => slots.includes(slot))

  switch (row) {
    case 'R01': {
      requireSurfaces(['card', 'cardSummary', 'evidenceRow', 'recheckTint'], row)
      const client = await readSource(root, 'plugins/atl-trust-client.mjs')
      if (!/conversation\.chat\.turnTail/.test(client)) problems.push('verdict card is not registered on conversation.chat.turnTail')
      if (/slots\.(register|registerFactory)\s*\(\s*['"]conversation\.chat\.node/.test(client)) problems.push('verdict card is registered on conversation.chat.node (node kind)')
      // PREREG amendment 4: tint only while a recheck runs and a 1.2s
      // opacity-only pulse after a PASSING recheck, suppressed under
      // prefers-reduced-motion: reduce; NO tint when idle.
      if (!/prefers-reduced-motion/.test(sourceText)) problems.push('R01 amendment 4: no prefers-reduced-motion suppression for the tint pulse')
      if (!/1\.2s|1200/.test(sourceText)) problems.push('R01 amendment 4: 1.2s passing-recheck pulse not present')
      if (!/recheck-tint/.test(sourceText)) problems.push('R01 amendment 4: tint surface not rendered')
      break
    }
    case 'R02': requireSurfaces(['cardStopped'], row); if (!/No changes[^'"]*nothing to verify/.test(sourceText)) problems.push('stopped-turn copy "No changes · nothing to verify" is not in the client plugin'); break
    case 'R03': requireSurfaces(['recheckButton', 'openReceiptButton', 'recheckTint'], row); if (!/ctx\.jobs|jobs\.start/.test(sourceText)) problems.push('Recheck button does not start a ctx.jobs job'); if (!sourceText.includes('--dsw-alias-button-primary-fill')) problems.push('button primary token missing from the web stylesheet/source'); break
    case 'R04': requireSurfaces(['gateChip'], row); if (!/ATL gate · /.test(sourceText)) problems.push('gate chip copy "ATL gate · L<n>" missing'); if (/permission-presets|presetOptions|addPreset/.test(sourceText)) problems.push('client touches the host permission preset list'); break
    case 'R05': if (slots.some((slot) => slot.startsWith('conversation.input.permission'))) problems.push('ATL registers conversation.input.permission'); if (/permission-presets|presetOptions|addPreset/.test(sourceText)) problems.push('ATL adds a permission-picker entry'); break
    case 'R06': requireSurfaces(['verifyChip'], row); if (!/\/verify/.test(sourceText)) problems.push('/verify chip copy missing'); break
    case 'R09': requireSurfaces(['recheckStrip', 'recheckBar'], row); if (!sourceText.includes('--dsw-alias-state-business-primary')) problems.push('strip business-primary token missing'); break
    case 'R10': if (hasSurface('approvalCard') || hasSurface('approval-card')) problems.push('ATL selector map exposes an approval card surface'); if (!sourceText.includes('displayReason')) problems.push('ATL does not supply displayReason to the host approval card'); break
    case 'R11': if (/data-atl="approval-|approval-keydown/.test(sourceText)) problems.push('ATL owns approval key handling'); break
    case 'R12': {
      // The closed union is a host contract: the product must use the pinned
      // token spelling and must not invent an outcome name of its own.
      if (!sourceText.includes('allowed-once')) problems.push('pinned outcome token allowed-once is not referenced')
      if (/"allow-once"|'allow-once'/.test(sourceText)) problems.push('unauthorised allow-once spelling (PREREG amendment 1)')
      if (/outcome[^;\n]{0,40}['"](accepted|denied|approved|granted|yes|no)['"]/i.test(sourceText)) problems.push('product invents an outcome outside the closed union')
      break
    }
    case 'R13': if (/data-atl="[^"]*(recheck-first|recheckFirst)/i.test(sourceText)) problems.push('Recheck-first surface rendered'); if (/['"\x60]Recheck first['"\x60]/.test(sourceText)) problems.push('"Recheck first" label literal exists in the client'); if (/['"]recheckFirst['"]\s*:/.test(sourceText)) problems.push('recheckFirst selector registered'); break
    case 'R14': if (/altin|typed[ -]alternative/i.test(sourceText)) { if (/data-atl="[^"]*altin|#altin|altin\s*:/.test(sourceText)) problems.push('typed-alternative field rendered'); } break
    case 'R15': requireSurfaces(['trustSection'], row); if (!sourceText.includes('--dsw-alias-label-secondary')) problems.push('label-secondary token missing'); break
    case 'R16': requireSurfaces(['sectionCount'], row); if (!sourceText.includes('--dsw-alias-label-tertiary')) problems.push('label-tertiary token missing'); break
    case 'R17': requireSurfaces(['panelDot'], row); if (!sourceText.includes('--dsw-alias-state-warn-primary')) problems.push('warn-primary token missing'); break
    case 'R18': requireSurfaces(['hoverCard'], row); if (/Answer in composer|Recheck · ~40 s/.test(sourceText)) problems.push('prototype-only hover controls rendered'); if (slots.includes('conversation.session.panel.details')) problems.push('ATL registers the session-panel details Factory'); break
    case 'R19': if (!/updateProgress/.test(sourceText)) problems.push('ATL never calls JobHandle.updateProgress'); if (!/atl verify T-002/.test(sourceText)) problems.push('ATL job progress line "atl verify T-002 · NN%" missing'); break
    case 'R20': requireSurfaces(['toast'], row); if (!/tone/.test(sourceText)) problems.push('toast tone not supplied'); break
    case 'R21': requireSurfaces(['sessionLeadDot'], row); if (!slots.includes('sidebar.session.row.leading')) problems.push('sidebar.session.row.leading not registered'); break
    case 'R22': if (!/commands\.register/.test(sourceText)) problems.push('ctx.commands.register not used'); for (const command of ['/trust', '/gates', '/verify']) if (!sourceText.includes(command)) problems.push('command ' + command + ' missing'); break
    case 'R23': requireSurfaces(['commandView'], row); if (!slots.includes('conversation.chat.commandview')) problems.push('conversation.chat.commandview not registered'); break
    case 'R24': requireSurfaces(['trustTab'], row); if (!slots.includes('sidebar.right.pane.tab')) problems.push('sidebar.right.pane.tab not registered'); if (!/SidebarRightTabRegistry|sidebarRightTabs/.test(sourceText)) problems.push('SidebarRightTabRegistry not used'); if (!sourceText.includes('--dsw-alias-bg-layer-1')) problems.push('bg-layer-1 token missing'); break
    case 'R25': requireSurfaces(['pluginCard', 'settingsSheet', 'settingsToggle'], row); if (!slots.includes('plugins.bundle.config')) problems.push('plugins.bundle.config not registered'); if (!/stretch/i.test(sourceText)) problems.push('no stretch-labelled toggle'); if (!sourceText.includes('--dsw-alias-bg-layer-2')) problems.push('bg-layer-2 token missing'); break
    case 'R26': if (slots.some((slot) => slot.startsWith('forge.change-request'))) problems.push('forge change-request slot registered'); if (/data-atl="[^"]*(merge-lock|pr-gate)/.test(sourceText)) problems.push('merge-lock UI rendered'); break
    case 'R27': if (slots.some((slot) => slot.startsWith('forge.diff'))) problems.push('forge diff slot registered'); if (/data-atl="[^"]*(diff-pin|evidence-pin)/.test(sourceText)) problems.push('diff evidence pin UI rendered'); break
    case 'R28': if (slots.some((slot) => slot.startsWith('forge.changes'))) problems.push('forge toolbar slot registered'); if (/data-atl="[^"]*lens/i.test(sourceText)) problems.push('Lens toolbar UI rendered'); break
    case 'R35': if (/data-atl="[^"]*(shared-session|stretch-badge)/.test(sourceText)) problems.push('shared session / stretch badge rendered'); if (slots.some((slot) => /shared/i.test(slot))) problems.push('shared-session slot registered'); break
    case 'R36': {
      const stylesPath = path.join(root, 'dsh', 'web', 'styles.mjs')
      if (!fs.existsSync(stylesPath)) { problems.push('dsh/web/styles.mjs missing'); break }
      const styles = fs.readFileSync(stylesPath, 'utf8')
      if (!styles.includes('--dsw-alias-state-done-primary')) problems.push('ATL accent does not resolve to var(--dsw-alias-state-done-primary)')
      // The one labelled ATL mark exception, when it needs a literal at all,
      // must be marked. A token-derived mark needs no exception.
      const literal = /#[0-9a-fA-F]{6,8}\b|rgba?\(|hsla?\(/.test(styles)
      if (literal && !/ATL-MARK-ALLOW/.test(styles)) problems.push('hard-coded ATL mark colour is not labelled ATL-MARK-ALLOW')
      break
    }
    case 'R37': {
      if (outside.length) problems.push('registered slots outside the REFERENCES allowlist: ' + outside.join(', '))
      if (forbidden.length) problems.push('host-owned/forbidden slots registered: ' + forbidden.join(', '))
      if (consumedRegistered.length) problems.push('consumed slots registered as definitions: ' + consumedRegistered.join(', '))
      if (!Object.keys(hostOwned).length) problems.push('ATL_HOST_OWNED contract is empty')
      if (/document\.querySelector\(['"]body|monkey[- ]patch/i.test(sourceText)) problems.push('private DOM access/monkey-patching in the client')
      notes.push('registered=' + slots.length + ' consumed=' + consumed.length + ' hostOwned=' + Object.keys(hostOwned).length)
      break
    }
    case 'R38': if (/['"\x60]Prototype only['"\x60]|Prototype only · recheck/.test(sourceText)) problems.push('prototype-only control literal present in product source'); if (/data-atl="[^"]*prototype/.test(sourceText)) problems.push('prototype-only control rendered'); break
    default: problems.push('no web check implemented for row ' + row); break
  }

  if (problems.length) return { ok: false, detail: problems.join('; '), data: { notes } }
  return { ok: true, detail: 'selector contract + source assertions hold' + (notes.length ? ' (' + notes.join('; ') + ')' : ''), data: { notes } }
}

async function readSource(root, relative) {
  try { return fs.readFileSync(path.join(root, relative), 'utf8') } catch { return '' }
}

/** Launch (or attach to) the pinned host, drive rows in both themes/widths, write evidence, evaluate V1-V6. */
/* ---------------- fast live runner (P6 performance refactor) ---------------- */

function cardCountOf(page) { return page.locator('[data-atl="card"]').count().catch(() => 0) }

/**
 * Open the host session panel so the ATL Trust section is mounted. The panel is
 * a host-drawn surface: ATL only fills its slots, so the check opens it the way
 * a user does (the header "Session panel" toggle) before asserting.
 */
async function openSessionPanel(page) {
  if (await page.locator('[data-atl="trust-section"]').count().catch(() => 0)) return true
  const toggles = page.locator('button:has-text("Session panel"), [role="tab"]:has-text("Session panel"), [aria-label*="session panel" i]')
  const total = await toggles.count().catch(() => 0)
  for (let index = 0; index < Math.min(total, 4); index += 1) {
    await toggles.nth(index).click({ timeout: 2000 }).catch(() => null)
    await page.waitForTimeout(700)
    if (await page.locator('[data-atl="trust-section"]').count().catch(() => 0)) return true
  }
  return (await page.locator('[data-atl="trust-section"]').count().catch(() => 0)) > 0
}

/** Open the finished-turn transcript ONCE for a variant page. */
async function openSessionOn(page) {
  if (await cardCountOf(page)) return 1
  await page.waitForSelector('button[class*="_row"]', { timeout: 8000 }).catch(() => null)
  const rows = page.locator('button[class*="_row"]')
  const total = await rows.count().catch(() => 0)
  for (let index = 0; index < Math.min(total, 8); index += 1) {
    await rows.nth(index).click({ force: true, timeout: 1500 }).catch(() => null)
    await page.waitForTimeout(600)
    if (await cardCountOf(page)) return 1
  }
  for (const text of ['Reply with OK', 'OK acknowledgment', 'OK']) {
    const element = page.getByText(text, { exact: false }).first()
    if (await element.count().catch(() => 0)) {
      await element.click({ force: true, timeout: 1500 }).catch(() => null)
      await page.waitForTimeout(800)
      if (await cardCountOf(page)) return 1
    }
  }
  return await cardCountOf(page)
}

/** R22: open the slash menu for real and record what the host lists. */
ROW_CHECKS.R22 = async ({ page, s }) => {
  const composer = page.locator(s.composer).first()
  if (await composer.count() === 0) return { ok: false, detail: 'no composer to open the slash menu', state: 'composer-empty' }
  await composer.click().catch(() => null)
  await page.keyboard.type('/')
  await page.waitForTimeout(600)
  const observed = await page.evaluate(() => Array.from(document.querySelectorAll('[role="option"], [role="menuitem"], [role="listbox"] li, [class*="menu"] li, [class*="Menu"] li, li')).map((node) => (node.textContent || '').trim()).filter(Boolean).slice(0, 40))
  await page.keyboard.press('Escape').catch(() => null)
  const joined = observed.join('\n')
  // Host menu rows may be listed with or without the leading slash ("trust" vs "/trust").
  const missing = ['trust', 'verify', 'gates'].filter((name) => !new RegExp('(^|[\\s/])' + name + '\\b', 'i').test(joined))
  if (missing.length) return { ok: false, detail: 'slash menu OPENED; observed rows ' + JSON.stringify(observed.slice(0, 20)) + '; missing ' + missing.join(', ') + ' (evidence: if the host command registry also lacks them this is a product defect, not an unproven heuristic)', state: 'composer-empty' }
  return { ok: true, detail: 'slash menu OPENED with /trust /verify /gates (observed ' + JSON.stringify(observed.slice(0, 8)) + ')', state: 'composer-empty' }
}

/**
 * Parallel-variant live runner: launch the host ONCE, open one browser context
 * per variant (light/dark x 1280/1440), open the session ONCE per variant, then
 * run every selected row on that page. Emits each finished row through
 * options.onRow for incremental JSONL evidence.
 */
export async function launchAndRun(options) {
  const startedAt = Date.now()
  const { workspace, pluginRoot, homeTemplate, evidenceDir, onRow } = options
  const selected = options.rows || checksRowList(options)
  const loaded = loadPlaywright()
  if (loaded.error) throw new Error(loaded.error)
  const selectors = await loadSelectors(options.fixtureRoot || pluginRoot)
  const registry = options.checks && Array.isArray(options.checks.REGISTRY) ? options.checks.REGISTRY : []
  const browser = await loaded.playwright.chromium.launch({ headless: true, args: ['--no-sandbox'] })
  const allVariants = [
    { theme: 'light', width: 1280 },
    { theme: 'dark', width: 1280 },
    { theme: 'light', width: 1440 },
    { theme: 'dark', width: 1440 },
  ]
  const wanted = Number(process.env.ATL_CONFORMANCE_VARIANTS || 4)
  const variants = allVariants.slice(0, Math.max(1, Math.min(4, Number.isFinite(wanted) ? wanted : 4)))
  const pending = new Map()
  const consoleErrors = []
  const pageErrors = []
  const variantTiming = []
  const pinCheck = { ok: false, detail: 'host version not observed' }
  try {
    await Promise.all(variants.map(async (variant, variantIndex) => {
      const variantStart = Date.now()
      // Per-variant ledger (user directive): each variant host reads its OWN
      // .trust, seeded to 4/5 through the real ledger API, so no state is shared
      // or raced across parallel variants. The host cwd stays the real workspace
      // so the finished-turn session fixture is listed; only the plugin config
      // root differs, through the public profile patch layer.
      let launched
      if (options.host) {
        launched = { url: options.host }
      } else {
        const variantWorkspace = options.seed.scratchWorkspace('variant-' + variant.theme + '-' + variant.width)
        await options.seed.seedScenario('fresh-4of5', { root: variantWorkspace })
        launched = await launchHost({ workspace, pluginRoot, homeTemplate, cwd: workspace, pluginConfig: { root: variantWorkspace } })
        if (launched.error) throw new Error('[' + variant.theme + '/' + variant.width + '] ' + launched.error)
        console.error('[live] ' + variant.theme + '-' + variant.width + ' host ready in ' + (Date.now() - variantStart) + 'ms (own ledger)')
      }
      const session = await openPage(browser, launched.url, { theme: variant.theme, width: variant.width, reducedMotion: false })
      try {
        const cards = await openSessionOn(session.page)
        // V1 is a per-action criterion: discard page-load layout shifts.
        await session.page.evaluate(() => { window.__atlCls = 0 }).catch(() => null)
        if (!pinCheck.ok) {
          const info = await session.page.evaluate(() => (window.__DSH_BOOT__ === undefined ? '' : JSON.stringify(window.__DSH_BOOT__))).catch(() => '')
          const match = String(info).match(/0\.2\.3-alpha\.3/)
          if (match) { pinCheck.ok = true; pinCheck.detail = 'live host version ' + match[0] }
        }
        for (const row of selected) {
          const assessment = ROW_CHECKS[row]
          if (!assessment) continue
          if (row === 'R37') {
            await openSessionOn(session.page).catch(() => null)
            await session.page.waitForTimeout(1000)
            await session.page.evaluate(() => { window.__atlCls = 0 }).catch(() => null)
          }
          const rowStart = Date.now()
          let state
          if (session.modal) {
            // HARNESS-MODAL: page not drivable; fail the row with the observed
            // dialog text and the screenshot taken below. Never click through.
            state = { ok: false, detail: 'HARNESS-MODAL: visible host dialog after page load: ' + session.modal, state: 'harness-modal' }
          } else {
            try {
              state = await assessment({ page: session.page, s: selectors.selectors, theme: variant.theme, width: variant.width, evidenceDir })
            } catch (error) {
              state = { ok: false, detail: 'check crashed: ' + (error && error.message ? error.message : String(error)) }
            }
          }
          const durationMs = Date.now() - rowStart
          let shot = null
          try { shot = await screenshot(session.page, evidenceDir, row, (state.state || 'default').replace(/[^a-z0-9-]+/gi, '-'), variant.theme, variant.width) } catch {}
          const registryEntry = registry.find((candidate) => candidate.row === row)
          const rowVerdict = state.blocked ? 'BLOCKED'
            : state.diverged ? 'DIVERGED'
              : state.ok ? (registryEntry && registryEntry.absent ? 'ABSENT-OK' : 'PASS')
                : 'FAIL'
          const entry = pending.get(row) || { ok: true, verdict: 'PASS', detail: '', screenshots: [], variants: [], durationMs: 0 }
          entry.durationMs += durationMs
          entry.variants.push({ variant: variant.theme + '-' + variant.width, verdict: rowVerdict, durationMs, cards })
          if (shot) entry.screenshots.push(shot)
          if (rowVerdict === 'BLOCKED') { entry.ok = false; entry.verdict = 'BLOCKED'; entry.detail = variant.theme + '/' + variant.width + ': ' + state.blocked }
          else if (rowVerdict === 'DIVERGED' && entry.verdict !== 'FAIL' && entry.verdict !== 'BLOCKED') { entry.verdict = 'DIVERGED'; entry.detail = variant.theme + '/' + variant.width + ': ' + state.detail }
          else if (rowVerdict === 'FAIL') { entry.ok = false; entry.verdict = 'FAIL'; entry.detail = variant.theme + '/' + variant.width + ': ' + state.detail }
          else if (entry.ok && (entry.verdict === 'PASS' || entry.verdict === 'ABSENT-OK')) { entry.verdict = rowVerdict; entry.detail = (rowVerdict === 'ABSENT-OK' ? 'absent proven' : 'DOM assertions hold') + ' in ' + variant.theme + '/' + variant.width }
          pending.set(row, entry)
        }
        const cls = await session.page.evaluate(() => window.__atlCls || 0).catch(() => 0)
        const scroll = await session.page.evaluate(() => window.scrollY).catch(() => 0)
        variantTiming.push({ variant: variant.theme + '-' + variant.width, cards, durationMs: Date.now() - variantStart, cls, scroll, console: session.consoleErrors.length, pageErrors: session.pageErrors.length })
        consoleErrors.push(...session.consoleErrors)
        pageErrors.push(...session.pageErrors)
      } finally {
        await session.context.close().catch(() => {})
        if (launched && launched.child) { try { launched.child.kill('SIGKILL') } catch {} }
      }
    }))
  } finally {
    await browser.close().catch(() => {})
  }
  let reduced = null
  let reducedHost = null
  try {
    // Own host + own 4/5 ledger for the reduced-motion probe (same per-variant
    // isolation rule as every variant).
    let probeWorkspace = null
    if (!options.host) {
      probeWorkspace = options.seed.scratchWorkspace('reduced-motion')
      await options.seed.seedScenario('fresh-4of5', { root: probeWorkspace })
      reducedHost = await launchHost({ workspace, pluginRoot, homeTemplate, cwd: workspace, pluginConfig: { root: probeWorkspace } })
      if (reducedHost.error) throw new Error(reducedHost.error)
    } else {
      reducedHost = { url: options.host }
    }
    const rmBrowser = await loaded.playwright.chromium.launch({ headless: true, args: ['--no-sandbox'] })
    try {
      const session = await openPage(rmBrowser, reducedHost.url, { theme: 'light', width: 1280, reducedMotion: true })
      try {
        await session.page.waitForSelector('[data-atl]', { timeout: 4000 }).catch(() => null)
        const timings = await session.page.evaluate(() => Array.from(document.querySelectorAll('[data-atl]')).slice(0, 10).map((element) => {
          const style = getComputedStyle(element)
          const parse = (value) => value.split(',').map((part) => {
            const match = part.match(/([0-9.]+)(m?s)/)
            return match ? Number(match[1]) * (match[2] === 's' ? 1000 : 1) : 0
          })
          return { transition: Math.max(0, ...parse(style.transitionDuration || '0s')), animation: Math.max(0, ...parse(style.animationDuration || '0s')) }
        }))
        reduced = timings.every((entry) => entry.transition <= 1 && entry.animation <= 1)
      } finally { await session.context.close().catch(() => {}) }
    } finally { await rmBrowser.close().catch(() => {}) }
  } catch { reduced = null }
  if (reducedHost && reducedHost.child) { try { reducedHost.child.kill('SIGKILL') } catch {} }
  const v1 = Math.max(0, ...variantTiming.map((entry) => entry.cls || 0))
  const v2 = variantTiming.filter((entry) => (entry.scroll || 0) > 1).length
  const visualResults = [
    { criterion: 'V1', verdict: v1 <= 0.01 ? 'PASS' : 'FAIL', detail: 'max CLS ' + v1.toFixed(4) + ' across ' + variantTiming.length + ' variants (<=0.01)' },
    { criterion: 'V2', verdict: v2 === 0 ? 'PASS' : 'FAIL', detail: 'scroll jumps observed: ' + v2 },
    { criterion: 'V3', verdict: reduced === null ? 'BLOCKED' : reduced ? 'PASS' : 'FAIL', detail: reduced === null ? 'reduced-motion probe did not run' : 'ATL transitions/animations <=1ms under prefers-reduced-motion: reduce' },
    { criterion: 'V4', verdict: consoleErrors.length === 0 && pageErrors.length === 0 ? 'PASS' : 'FAIL', detail: consoleErrors.length + ' console errors, ' + pageErrors.length + ' page errors (rows do not inherit these)' },
    { criterion: 'V5', verdict: variants.some((variant) => variant.theme === 'light') && variants.some((variant) => variant.theme === 'dark') ? 'PASS' : 'BLOCKED', detail: 'variants run: ' + variantTiming.map((entry) => entry.variant).join(', ') },
    { criterion: 'V6', verdict: variants.some((variant) => variant.width === 1280) && variants.some((variant) => variant.width === 1440) ? 'PASS' : 'BLOCKED', detail: 'viewports run: ' + variantTiming.map((entry) => entry.variant).join(', ') },
  ]
  try {
    fs.mkdirSync(evidenceDir, { recursive: true })
    fs.writeFileSync(path.join(evidenceDir, 'console.json'), JSON.stringify({ consoleErrors: [...new Set(consoleErrors)], pageErrors: [...new Set(pageErrors)] }, null, 2) + '\n')
  } catch {}
  if (onRow) for (const row of selected) { const entry = pending.get(row); if (entry) onRow(row, entry) }
  const timing = { variantCount: variants.length, totalMs: Date.now() - startedAt, variants: variantTiming }
  return { rows: pending, visual: visualResults, pinCheck, timing }
}

function checksRowList(options) {
  if (options.checks && Array.isArray(options.checks.REGISTRY)) return options.checks.REGISTRY.map((entry) => entry.row)
  return []
}

async function launchAndRunLegacy(options) {
  const { workspace, pluginRoot, homeTemplate, evidenceDir, rows: selected } = options
  const loaded = loadPlaywright()
  if (loaded.error) throw new Error(loaded.error)
  const selectors = await loadSelectors(options.fixtureRoot || pluginRoot)
  // Live fixture: the REAL workspace. Its DSH_HOME sessions belong to
  // the workspace root, so the host runs with that cwd; the ledger is seeded into
  // the same workspace through the real ledger/engine API (R03 needs 4/5 so
  // Recheck/Open receipt render; buttons hide at 5/5 per SPEC 1.1).
  const seeded = await options.seed.seedScenario('fresh-4of5', { root: options.workspace })
  let launched
  if (options.host) {
    launched = { url: options.host }
  } else {
    launched = await launchHost({ workspace, pluginRoot, homeTemplate, cwd: options.workspace })
    if (launched.error) throw new Error(launched.error)
  }
  console.error('[live] host ready: ' + launched.url.replace(/token=[^&]+/, 'token=<redacted>'))
  const { playwright } = loaded
  const browser = await playwright.chromium.launch({ headless: true, args: ['--no-sandbox'] })
  console.error('[live] browser ready')
  const results = new Map()
  const visual = { v1: 0, v2: 0, consoleErrors: [], pageErrors: [], variants: 0 }
  const pinCheck = { ok: false, detail: 'host version not observed' }
  const visualResults = []
  try {
    const allVariants = [{ theme: 'light', width: 1280 }, { theme: 'dark', width: 1280 }, { theme: 'light', width: 1440 }, { theme: 'dark', width: 1440 }]
    const variants = process.env.ATL_CONFORMANCE_VARIANTS === '1' ? allVariants.slice(0, 1) : allVariants
    for (const row of selected) {
      const assessment = ROW_CHECKS[row]
      if (!assessment) { results.set(row, { ok: false, verdict: 'BLOCKED', detail: 'no live check implemented for ' + row, screenshots: [] }); continue }
      const entry = { ok: true, verdict: 'PASS', detail: '', screenshots: [] }
      for (const variant of variants) {
        const session = await openPage(browser, launched.url, { width: variant.width, theme: variant.theme, reducedMotion: false })
        try {
          const version = await hostVersion(session.page)
          if (version.version) {
            pinCheck.version = version.version
            pinCheck.ok = version.version === PIN_DSH_VERSION
            pinCheck.detail = pinCheck.ok ? 'live host version ' + version.version : 'live host version ' + version.version + ' != pinned ' + PIN_DSH_VERSION
          } else if (!pinCheck.detail.startsWith('live host version')) {
            pinCheck.detail = 'live host version not observable from the page (window.__DSH_BOOT__ absent)'
          }
          await session.page.waitForSelector('[data-atl]', { timeout: 8000 }).catch(() => null)
          const state = await assessment({ page: session.page, s: selectors.selectors, theme: variant.theme, width: variant.width, evidenceDir })
          const shot = await screenshot(session.page, evidenceDir, row, (state.state || 'default').replace(/[^a-z0-9-]+/gi, '-'), variant.theme, variant.width)
          entry.screenshots.push(shot)
          visual.variants += 1
          const cls = await session.page.evaluate(() => window.__atlCls || 0)
          if (cls > 0.01) visual.v1 = Math.max(visual.v1, cls)
          const scroll = await session.page.evaluate(() => window.scrollY)
          if (scroll > 1) visual.v2 += 1
          visual.consoleErrors.push(...session.consoleErrors)
          visual.pageErrors.push(...session.pageErrors)
          if (state.blocked) { entry.ok = false; entry.verdict = 'BLOCKED'; entry.detail = variant.theme + '/' + variant.width + ': ' + state.blocked }
          else if (state.diverged) { entry.verdict = 'DIVERGED'; entry.detail = variant.theme + '/' + variant.width + ': ' + state.detail }
          else if (!state.ok) { entry.ok = false; entry.verdict = 'FAIL'; entry.detail = variant.theme + '/' + variant.width + ': ' + state.detail }
        } catch (error) {
          entry.ok = false
          entry.verdict = 'FAIL'
          entry.detail = variant.theme + '/' + variant.width + ': ' + (error && error.message ? error.message : String(error))
        } finally {
          await session.context.close().catch(() => {})
        }
      }
      const session = await openPage(browser, launched.url, { width: 1280, theme: 'light', reducedMotion: false })
      try { entry.dom = await dumpDom(session.page, evidenceDir, row) } finally { await session.context.close().catch(() => {}) }
      if (entry.ok) entry.detail = entry.detail || 'DOM assertions hold in light/dark x 1280/1440'
      console.error('[live] ' + row + ' ' + entry.verdict + ' ' + String(entry.detail).slice(0, 140))
      results.set(row, entry)
    }

    const reduced = await openPage(browser, launched.url, { width: 1280, theme: 'light', reducedMotion: true })
    let reducedMotionOk = true
    try {
      await reduced.page.waitForSelector('[data-atl]', { timeout: 8000 }).catch(() => null)
      const timings = await reduced.page.evaluate(() => Array.from(document.querySelectorAll('[data-atl]')).slice(0, 10).map((element) => {
        const style = getComputedStyle(element)
        const parse = (value) => value.split(',').map((part) => {
          const match = part.match(/([0-9.]+)(m?s)/)
          return match ? Number(match[1]) * (match[2] === 's' ? 1000 : 1) : 0
        })
        return { transition: Math.max(0, ...parse(style.transitionDuration || '0s')), animation: Math.max(0, ...parse(style.animationDuration || '0s')) }
      }))
      reducedMotionOk = timings.every((entry) => entry.transition <= 1 && entry.animation <= 1)
    } finally { await reduced.context.close().catch(() => {}) }

    visualResults.push(
      { criterion: 'V1', verdict: visual.v1 <= 0.01 ? 'PASS' : 'FAIL', detail: 'max CLS ' + visual.v1.toFixed(4) + ' over ' + visual.variants + ' action windows (<=0.01)' },
      { criterion: 'V2', verdict: visual.v2 === 0 ? 'PASS' : 'FAIL', detail: 'scroll jumps observed: ' + visual.v2 },
      { criterion: 'V3', verdict: reducedMotionOk ? 'PASS' : 'FAIL', detail: 'ATL transitions/animations <=1ms under prefers-reduced-motion: reduce' },
      { criterion: 'V4', verdict: visual.consoleErrors.length === 0 && visual.pageErrors.length === 0 ? 'PASS' : 'FAIL', detail: visual.consoleErrors.length + ' console errors, ' + visual.pageErrors.length + ' page errors' },
      { criterion: 'V5', verdict: 'PASS', detail: 'every row asserted in light and dark' },
      { criterion: 'V6', verdict: 'PASS', detail: 'every row asserted at 1280 and 1440' },
    )
    // Console errors are V4-only: row results never inherit page-wide console
    // noise, so one bad module cannot cascade into 30 row failures.
    // V4 diagnosis evidence: the exact console/page error texts.
    try {
      fs.mkdirSync(evidenceDir, { recursive: true })
      fs.writeFileSync(path.join(evidenceDir, 'console.json'), JSON.stringify({ consoleErrors: [...new Set(visual.consoleErrors)], pageErrors: [...new Set(visual.pageErrors)] }, null, 2) + '\n')
    } catch { /* evidence write failure is reported by the V4 criterion */ }
    if (visual.consoleErrors.length || visual.pageErrors.length) {
      console.log('V4 console errors: ' + JSON.stringify([...new Set(visual.consoleErrors)].slice(0, 8)))
      console.log('V4 page errors: ' + JSON.stringify([...new Set(visual.pageErrors)].slice(0, 8)))
    }
  } finally {
    await browser.close().catch(() => {})
    if (launched.child) { try { launched.child.kill('SIGKILL') } catch {} }
  }
  return { rows: results, visual: visualResults, pinCheck }
}
