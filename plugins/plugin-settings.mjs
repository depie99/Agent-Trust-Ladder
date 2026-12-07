// Plugin-mode settings for the DSH bundle (depie99/atl-marketplace#13).
// They live beside the ATL home and are the single authority for the default
// workspace and for which optional ATL surfaces are mounted in the host.
// The retired ~/.atl/workspace.json record is never written.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const settingsPath = () => path.join(process.env.ATL_HOME || path.join(os.homedir(), '.atl'), 'dsh-plugin.json');

// Every optional host surface is off until the owner turns it on. The settings
// page on the host's Plugins screen is always available; it is the only ATL UI
// that ships enabled.
export const SURFACES = Object.freeze({
  controlPlane: 'Control Plane panel and sidebar entry',
  tasksTab: 'ATL Tasks tab in the right sidebar',
  sendToAtl: 'Send to ATL action on assistant messages',
  approvalCard: 'Owner-approval action card',
});

const DEFAULT_SURFACES = Object.freeze(Object.fromEntries(Object.keys(SURFACES).map(key => [key, false])));
const EMPTY = Object.freeze({ defaultWorkspace: '', surfaces: DEFAULT_SURFACES });

function normalizeSurfaces(value) {
  const source = value && typeof value === 'object' ? value : {};
  return Object.fromEntries(Object.keys(SURFACES).map(key => [key, source[key] === true]));
}

export function readPluginSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return {
      defaultWorkspace: typeof parsed?.defaultWorkspace === 'string' ? parsed.defaultWorkspace : '',
      surfaces: normalizeSurfaces(parsed?.surfaces),
    };
  } catch {
    return { defaultWorkspace: EMPTY.defaultWorkspace, surfaces: { ...DEFAULT_SURFACES } };
  }
}

export function writePluginSettings(next) {
  const file = settingsPath();
  const current = readPluginSettings();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = JSON.stringify({
    version: 1,
    defaultWorkspace: next?.defaultWorkspace === undefined ? current.defaultWorkspace : String(next.defaultWorkspace || ''),
    surfaces: next?.surfaces === undefined ? current.surfaces : normalizeSurfaces(next.surfaces),
    updated_at: new Date().toISOString(),
  }, null, 2) + '\n';
  // A partial write would silently clear a setting, so replace atomically.
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, file);
}

export function surfaceEnabled(name) {
  return readPluginSettings().surfaces[name] === true;
}
