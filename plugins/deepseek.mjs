// Native Cordis contribution: tools use the same bridge as the MCP plugins.
// Raw JSON Schema ToolDefinition is part of dsh-tools' public contract;
// validation is owned by plugin-host, so no host package copy is required.
import { createPluginHost, pluginTools } from '../runtime/lib/plugin-host.mjs';
import { registerDeepSeekPanel } from './deepseek-panel.mjs';
import { applyHostIntegrations } from './deepseek-host.mjs';
import { apply as applyTrustHost } from './atl-trust-host.mjs';

export const name = 'agent-trust-ladder';
// Only `tools` is a hard requirement. Cordis turns every injected name into a
// hard dependency that leaves the entry pending when absent, and this package
// still declares support for profiles that have no web surfaces at all. The
// optional host services (commands, jobs, approval, directoryPicker,
// workspaceRegistry, actionCards) are read through the reflector in
// deepseek-host.mjs, which degrades to tool-only instead of blocking load.
export const inject = ['tools'];
// DSH's enforced schema subset omits numeric/item bounds. The shared host
// still validates those bounds; expose their values as model-facing guidance.
function nativeSchema(node) {
  const { minimum, maximum, minItems, maxItems, ...schema } = node;
  const bounds = Object.entries({ minimum, maximum, minItems, maxItems }).filter(([, value]) => value !== undefined);
  if (bounds.length) schema.description = [schema.description, bounds.map(([key, value]) => `${key}: ${value}`).join(', ')].filter(Boolean).join(' ');
  if (schema.properties) schema.properties = Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => [key, nativeSchema(value)]));
  if (schema.items) schema.items = nativeSchema(schema.items);
  return schema;
}
export function apply(ctx, config = {}) {
  const host = createPluginHost();
  ctx.effect(() => () => host.close());
  // Optional: CLI-only profiles keep their tools without waiting for a web host.
  // Host-native surfaces (issue #34): sidebar board tab, slash commands,
  // folder-picker repository flow. Feature-detected; a host without them
  // keeps the tool-only behavior, and a failing registration never breaks
  // tool loading.
  let integrationReport;
  try { integrationReport = applyHostIntegrations(ctx, host); }
  catch (error) { integrationReport = { error: error.message }; }
  integrationReport.nativePanel = config.nativePanel === true;
  console.info('[ATL] host integrations', JSON.stringify(integrationReport));
  // Ali's trust ladder ships inside this plugin: one install, one name. It
  // needs the host services; a profile without them keeps the tool-only shape.
  ctx.inject?.(['connection', 'commands', 'jobs'], child => {
    try { applyTrustHost(child, {}); }
    catch (error) { console.error('[ATL] trust host unavailable', error.message); }
  });
  ctx.inject?.(['connection'], child => registerDeepSeekPanel(child, host, ctx, integrationReport));
  for (const tool of pluginTools) {
    ctx.tools.register({
      name: tool.name,
      description: tool.description,
      parameters: nativeSchema(tool.inputSchema),
      output: { schema: { type: 'object', additionalProperties: true }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      execute: (args, exec) => host.call(tool.name, args, { signal: exec.signal }),
    });
  }
}
