// Plugin-mode settings for the DSH bundle (depie99/atl-marketplace#13).
// They live beside the ATL home and are the single authority for the default
// workspace. The retired ~/.atl/workspace.json record is never written.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const settingsPath = () => path.join(process.env.ATL_HOME || path.join(os.homedir(), '.atl'), 'dsh-plugin.json');

const EMPTY = Object.freeze({ defaultWorkspace: '' });

export function readPluginSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return { defaultWorkspace: typeof parsed?.defaultWorkspace === 'string' ? parsed.defaultWorkspace : '' };
  } catch {
    return { ...EMPTY };
  }
}

export function writePluginSettings(next) {
  const file = settingsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = JSON.stringify({ version: 1, defaultWorkspace: String(next?.defaultWorkspace || ''), updated_at: new Date().toISOString() }, null, 2) + '\n';
  // A partial write would silently clear the setting, so replace atomically.
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, file);
}
