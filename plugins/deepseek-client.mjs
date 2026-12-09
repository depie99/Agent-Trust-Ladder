import React, { useEffect, useRef, useState } from 'react';
const h = React.createElement;
const PANEL = 'atl-control-plane';
// Every optional surface is off until the owner enables it on the host's
// Plugins screen. The settings form is the only ATL UI that ships enabled.
const SURFACE_LABELS = [
  ['controlPlane', 'Control Plane panel', 'Sidebar entry and the embedded Control Plane.'],
  ['tasksTab', 'Task tab', 'ATL Tasks tab in the right sidebar.'],
  ['sendToAtl', 'Send to ATL', 'Per-message action that captures a draft.'],
  ['approvalCard', 'Approval card', 'Owner-approval action card inside chat.'],
];
export const inject = ['slots', 'layout', 'sidebarRightTabs'];

// dsh unmounts the keyed main slot on every tab switch and remounts it on return,
// but this client module and its plugin fiber stay loaded. Keeping the open panel
// at module scope (plus a durable copy for fresh page loads) is what makes the
// workspace survive navigation; the idempotent open route heals a stale id.

// A clean profile may not compose the optional action-cards bundle; read the
// service through the reflector so the panel still loads without it.
function optionalClientService(ctx, name) {
  if (!ctx) return undefined;
  try {
    if (typeof ctx.reflect?.get === 'function') return ctx.reflect.get(name);
    return ctx[name];
  } catch { return undefined; }
}
let livePanel = null;

function rememberPanel(value) {
  livePanel = { id: value.id, project: value.project, nativePanel: value.nativePanel === true };
}
function recallPanel() { return livePanel; }
function forgetPanel() {
  livePanel = null;
}

export function AtlPanel() {
  const [project, setProject] = useState('');
  const [workspaces, setWorkspaces] = useState([]);
  const [panel, setPanel] = useState(recallPanel());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [auto, setAuto] = useState(true);
  const restored = useRef(false);

  async function openProject(value) {
    const response = await fetch(new URL('api/atl/open', document.baseURI), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: value }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Could not open ATL (${response.status})`);
    rememberPanel(result);
    return result;
  }
  async function open(event) {
    event.preventDefault();
    setAuto(false);
    submit(project.trim());
  }
  function submit(value) {
    setBusy(true); setError('');
    openProject(value).then(setPanel).catch(failure => setError(failure.message)).finally(() => setBusy(false));
  }
  useEffect(() => {
    const controller = new AbortController();
    fetch(new URL('api/atl/workspaces', document.baseURI), { signal: controller.signal }).then(response => response.json()).then(result => {
      if (Array.isArray(result.workspaces)) { setWorkspaces(result.workspaces); setProject(current => current || result.workspaces[0]?.path || ''); }
    }).catch(() => {});
    return () => controller.abort();
  }, []);
  useEffect(() => {
    // Automatic workspace opening: first launch selects the host's current
    // registered workspace, then remembers only the live panel in this process.
    // The open route
    // is idempotent — the same project returns the live panel id, and a control
    // plane that died while hidden is re-spawned under a fresh id.
    if (restored.current) return;
    restored.current = true;
    const attached = recallPanel();
    const attachedId = attached?.id ?? null;
    const attachedPresentation = attached?.nativePanel;
    setBusy(true);
    openProject('').then(result => { if (result.id !== attachedId || result.nativePanel !== attachedPresentation) setPanel(result); }).catch(failure => { if (!recallPanel()) setError(failure.message); }).finally(() => { setBusy(false); setAuto(false); });
  }, []);
  const buttonStyle = { border: '1px solid currentColor', borderRadius: 8, padding: '8px 14px', background: 'transparent', cursor: 'pointer' };
  if (panel) return h('section', { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px', flexShrink: 0 } }, h('strong', null, 'ATL'), h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }, title: panel.project }, panel.project), h('button', { type: 'button', style: buttonStyle, onClick: () => { forgetPanel(); setPanel(null); setProject(''); setError(''); } }, 'Change project')),
    panel.nativePanel ? h(AtlTasksTab, { panel }) : h('iframe', { title: 'ATL Control Plane', src: new URL(`api/atl/view?id=${encodeURIComponent(panel.id)}`, document.baseURI).href, style: { border: 0, width: '100%', flex: 1, minHeight: 400 }, allow: 'clipboard-write' }));
  // First launch never sees the directory setup: the workspace opens itself.
  // The form remains only as the explicit "Change project" path and as the
  // fallback when automatic opening fails.
  if (auto && !error) return h('section', { style: { maxWidth: 680, margin: '48px auto', padding: 24 } },
    h('h1', null, 'ATL Control Plane'),
    h('p', { style: { opacity: 0.75 } }, 'Opening your ATL workspace…'));
  return h('section', { style: { maxWidth: 680, margin: '48px auto', padding: 24 } },
    h('h1', null, 'ATL Control Plane'),
    h('p', null, 'Plan work, review tasks and manage runs inside DeepSeek Harness.'),
    h('form', { onSubmit: open },
      h('label', { htmlFor: 'atl-project', style: { display: 'block', marginBottom: 8 } }, 'Host workspace'),
      h('select', { id: 'atl-project', value: project, onChange: event => setProject(event.target.value), required: true, disabled: busy || !workspaces.length, style: { width: '100%', padding: 12, border: '1px solid currentColor', borderRadius: 8, background: 'transparent', font: 'inherit', marginBottom: 16 } }, ...workspaces.map(item => h('option', { key: item.id, value: item.path }, `${item.title} — ${item.path}`))),
      h('p', { style: { opacity: 0.75 } }, workspaces.length ? 'ATL opens a project registered in the host. Opening prepares ATL task state and starts no workers.' : 'Add a workspace in the host first, then reopen ATL.'),
      h('button', { type: 'submit', disabled: busy || !project, style: { ...buttonStyle, cursor: busy || !project ? 'not-allowed' : 'pointer', opacity: busy || !project ? 0.55 : 1 } }, busy ? 'Opening…' : 'Open workspace'),
      error ? h('p', { role: 'alert' }, error) : null));
}

function AtlConfig(ctx) {
  const [report, setReport] = useState(null);
  const [binding, setBinding] = useState(null);
  const [chosen, setChosen] = useState('');
  const [bindingNote, setBindingNote] = useState('');
  const [workspace, setWorkspace] = useState('');
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceNote, setWorkspaceNote] = useState('');
  const [workspaceSaving, setWorkspaceSaving] = useState(false);
  const [surfaces, setSurfaces] = useState({});
  const [surfacesNote, setSurfacesNote] = useState('');
  const [surfacesSaving, setSurfacesSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(new URL('api/atl/settings', document.baseURI), { signal: controller.signal })
      .then(response => response.ok ? response.json() : Promise.reject(new Error(`Settings unavailable (${response.status})`)))
      .then(result => { setWorkspace(result.defaultWorkspace || ''); setWorkspaces(result.workspaces || []); setSurfaces(result.surfaces || {}); })
      .catch(error => { if (error.name !== 'AbortError') setWorkspaceNote(error.message); });
    return () => controller.abort();
  }, []);
  const saveSurfaces = async () => {
    setSurfacesSaving(true); setSurfacesNote('');
    try {
      const response = await fetch(new URL('api/atl/settings', document.baseURI), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ surfaces }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Could not save the surfaces (${response.status})`);
      setSurfaces(result.surfaces || surfaces);
      setSurfacesNote('Saved. Reload DSH to apply.');
    } catch (error) { setSurfacesNote(error.message); }
    finally { setSurfacesSaving(false); }
  };
  const saveWorkspace = async () => {
    setWorkspaceSaving(true); setWorkspaceNote('');
    try {
      const response = await fetch(new URL('api/atl/settings', document.baseURI), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ defaultWorkspace: workspace }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Could not save the default workspace (${response.status})`);
      setWorkspaces(result.workspaces || workspaces);
      setWorkspaceNote('Saved. The next ATL open uses this workspace.');
    } catch (error) { setWorkspaceNote(error.message); }
    finally { setWorkspaceSaving(false); }
  };
  useEffect(() => {
    const controller = new AbortController();
    fetch(new URL('api/atl/integrations', document.baseURI), { signal: controller.signal })
      .then(response => response.ok ? response.json() : Promise.reject(new Error(`Integration status unavailable (${response.status})`)))
      .then(setReport).catch(error => { if (error.name !== 'AbortError') setReport({ error: error.message }); });
    return () => controller.abort();
  }, []);
  const panelRequest = async (path, init = {}) => {
    const opened = await fetch(new URL('api/atl/open', document.baseURI), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: '' }) });
    const openedBody = await opened.json();
    if (!opened.ok) throw new Error(openedBody.error || `ATL connection failed (${opened.status})`);
    const response = await fetch(new URL('api/atl/request', document.baseURI), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: openedBody.id, path, ...init }) });
    const envelope = await response.json();
    if (!response.ok) throw new Error(envelope.error || `ATL request failed (${response.status})`);
    return { status: envelope.status, body: JSON.parse(atob(envelope.body || 'e30=')), headers: envelope.headers || {} };
  };
  const loadBinding = () => {
    panelRequest('/api/providers').then(({ body }) => { setBinding(body); setChosen(body.defaultProvider || ''); }).catch(error => setBindingNote(error.message));
  };
  useEffect(loadBinding, []);
  const saveBinding = () => {
    setBindingNote('');
    panelRequest('/', { method: 'GET' }).then(({ body: html }) => {
      const csrf = String(html).match(/name=["']atl-csrf["']\s+content=["']([^"']+)["']/)?.[1] || '';
      if (!csrf) throw new Error('The panel session has no CSRF token yet; reopen this page.');
      return panelRequest('/api/providers', { method: 'POST', headers: { 'content-type': 'application/json', 'x-atl-csrf': csrf }, body: JSON.stringify({ action: 'use', id: chosen }) });
    }).then(() => { setBindingNote(`Provider binding saved: ${chosen}`); loadBinding(); }).catch(error => setBindingNote(error.message));
  };
  const items = report ? [
    ['Native task panel', report.nativePanel ? 'Enabled in this profile' : 'Control Plane panel (interactive)'],
    ['Commands', Array.isArray(report.commands) ? report.commands.join(', ') || 'Unavailable' : 'Unavailable'],
    ['Directory picker', report.directoryPicker ? 'Available' : 'Unavailable'],
    ['Jobs', report.jobs ? 'Available' : 'Unavailable'],
    ['Action cards', report.actionCards === true ? 'Available' : typeof report.actionCards === 'string' ? report.actionCards : 'Unavailable'],
    ['Approval service', report.approval ? 'Available' : 'Unavailable'],
    ...(typeof report.hostProvider === 'string' ? [['Host provider', report.hostProvider]] : []),
  ] : [];
  const options = binding
    ? [...(binding.builtin || []).filter(worker => worker.installed).map(worker => ({ id: worker.id, label: `${worker.label} (built-in)` })), ...(binding.providers || []).map(provider => ({ id: provider.id, label: `${provider.label || provider.id}${provider.ready === false ? ' (not ready)' : ''}` }))]
    : [];
  return h('section', { style: { padding: 20 } },
    h('h2', null, 'ATL plugin'),
    h('p', null, 'Choose which ATL surfaces appear in this host. Everything is off until you enable it; the plugin tools and slash commands stay available.'),
    h('fieldset', { style: { border: '1px solid color-mix(in srgb, currentColor 18%, transparent)', borderRadius: 8, padding: 12, margin: '0 0 16px' } },
      h('legend', null, 'Surfaces'),
      ...SURFACE_LABELS.map(([key, label, detail]) => h('label', { key, style: { display: 'flex', gap: 8, alignItems: 'flex-start', padding: '4px 0' } },
        h('input', { type: 'checkbox', checked: surfaces[key] === true, onChange: event => setSurfaces(old => ({ ...old, [key]: event.target.checked })) }),
        h('span', null, h('strong', null, label), h('span', { style: { display: 'block', fontSize: 12, opacity: 0.75 } }, detail)))),
      h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 } },
        h('button', { type: 'button', onClick: saveSurfaces, disabled: surfacesSaving, style: { padding: '8px 14px' } }, surfacesSaving ? 'Saving…' : 'Save surfaces'),
        surfacesNote ? h('p', { role: 'status' }, surfacesNote) : null)),
    surfaces.controlPlane === true ? h('button', { type: 'button', onClick: () => ctx.layout.selectPanel(PANEL) }, 'Open Control Plane') : null,
    h('h3', null, 'Default workspace'),
    h('p', null, 'Which workspace the ATL panel opens. Drawn from the host workspace registry.'),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
      h('label', { htmlFor: 'atlDefaultWorkspace', style: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' } }, 'Default workspace'),
      h('select', { id: 'atlDefaultWorkspace', value: workspace, onChange: event => setWorkspace(event.target.value), style: { minWidth: 260, padding: 8 } },
        h('option', { value: '' }, 'Host active workspace'),
        ...workspaces.map(row => h('option', { key: row.path, value: row.path }, row.title))),
      h('button', { type: 'button', onClick: saveWorkspace, disabled: workspaceSaving, style: { padding: '8px 14px' } }, workspaceSaving ? 'Saving…' : 'Save workspace')),
    workspaceNote ? h('p', { role: 'status' }, workspaceNote) : null,
    h('h3', null, 'Provider binding'),
    h('p', null, 'Which provider ATL uses for planning and task runs in this project.'),
    h('div', null,
      h('select', { 'aria-label': 'Provider binding', value: chosen, onChange: event => setChosen(event.target.value), disabled: !options.length, style: { minWidth: 260, padding: 8 } },
        ...(options.length ? options.map(option => h('option', { key: option.id, value: option.id }, option.label)) : [h('option', { value: '' }, binding ? 'No provider registered yet' : 'Loading providers…')])),
      ' ',
      h('button', { type: 'button', onClick: saveBinding, disabled: !chosen || chosen === binding?.defaultProvider, style: { padding: '8px 14px' } }, 'Save binding'),
      bindingNote ? h('p', { role: 'status' }, bindingNote) : null),
    h('h3', null, 'Host integrations'),
    report?.error ? h('p', { role: 'alert' }, report.error) : null,
    !report ? h('p', { role: 'status' }, 'Checking host capabilities…') : null,
    report ? h('ul', { 'aria-label': 'ATL host integration status' }, ...items.map(([name, value]) => h('li', { key: name }, h('strong', null, `${name}: `), value))) : null);
}

function registerTasksOpener(ctx) {
  const sidebar = optionalClientService(ctx, 'sidebarRight');
  if (!sidebar || typeof sidebar.openTab !== 'function') return;
  const style = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, padding: 0, border: 0, borderRadius: 6, background: 'transparent', cursor: 'pointer', opacity: 0.72 };
  const icon = h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: 'M3 4h10M3 8h10M3 12h6' }));
  ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
    name: 'conversation.input.left', id: '@depie99/atl-plugin/tasks-opener', order: 30,
  }, () => h('button', { type: 'button', 'aria-label': 'Open ATL Tasks', title: 'Open the ATL Tasks tab', onClick: () => sidebar.openTab('atl-tasks'), style }, icon)));
}

function AtlTasksTab(ctx) {
  const nativePanel = optionalClientService(ctx, 'panel');
  const [state, setState] = useState({ loading: true, error: '', tasks: [] });
  useEffect(() => {
    let stopped = false, timer = null, failures = 0, panelId = nativePanel?.id || null, refreshing = false;
    const controller = new AbortController();
    const api = (path, init = {}) => fetch(new URL(path, document.baseURI), { ...init, signal: controller.signal });
    async function refresh() {
      if (refreshing) return;
      if (stopped || document.hidden) { if (!stopped) timer = setTimeout(refresh, 4000); return; }
      refreshing = true;
      try {
        if (!panelId) {
          const opened = await api('api/atl/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: nativePanel?.project || '' }) });
          const openedBody = await opened.json();
          if (!opened.ok) throw new Error(openedBody.error || `ATL connection failed (${opened.status})`);
          panelId = openedBody.id;
        }
        const response = nativePanel ? await api('api/atl/native/tasks?id=' + encodeURIComponent(panelId)) : await api('api/atl/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: panelId, path: '/api/snapshot', method: 'GET' }) });
        const envelope = await response.json();
        if (!response.ok) throw new Error(envelope.error || `ATL snapshot failed (${response.status})`);
        const payload = nativePanel ? null : JSON.parse(atob(envelope.body || 'e30='));
        const tasks = nativePanel ? envelope.tasks : Object.values(payload.state?.tasks || payload.snapshot?.state?.tasks || payload.snapshot?.tasks || {});
        if (!Array.isArray(tasks)) throw new Error('ATL did not return a task list.');
        if (!stopped) setState({ loading: false, error: '', tasks });
        failures = 0;
        timer = setTimeout(refresh, 5000);
      } catch (error) {
        if (stopped || error.name === 'AbortError') return;
        failures++;
        if (!stopped) setState(old => ({ ...old, loading: false, error: error.message }));
        if (failures >= 3) panelId = null;
        timer = setTimeout(refresh, Math.min(20000, 1000 * (2 ** Math.min(failures, 4))));
      } finally { refreshing = false; }
    }
    const visible = () => { if (!document.hidden) { clearTimeout(timer); void refresh(); } };
    document.addEventListener('visibilitychange', visible);
    void refresh();
    return () => { stopped = true; clearTimeout(timer); controller.abort(); document.removeEventListener('visibilitychange', visible); };
  }, [nativePanel?.id, nativePanel?.project]);
  const buttonStyle = { border: '1px solid currentColor', borderRadius: 8, padding: '8px 14px', background: 'transparent', cursor: 'pointer' };
  const active = state.tasks.filter(task => !['done', 'archived', 'rejected'].includes(task.status));
  return h('section', { style: { padding: 16, overflow: 'auto', maxHeight: '100%' }, 'aria-label': 'ATL task status' },
    h('header', { style: { display: 'flex', alignItems: 'center', gap: 10 } }, h('h2', { style: { flex: 1 } }, 'ATL Tasks'), nativePanel ? null : h('button', { type: 'button', onClick: () => ctx.layout.selectPanel(PANEL), style: buttonStyle }, 'Open task workspace')),
    state.loading ? h('p', { role: 'status' }, 'Loading tasks…') : null,
    state.error ? h('p', { role: 'alert' }, state.error) : null,
    !state.loading && !state.error ? h('p', null, `${active.length} active · ${state.tasks.length - active.length} completed`) : null,
    h('ul', { style: { listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 } }, ...active.map(task => h('li', { key: task.id, style: { border: '1px solid color-mix(in srgb, currentColor 18%, transparent)', borderRadius: 8, padding: 10 } }, h('strong', null, task.id), h('span', { style: { marginLeft: 8, opacity: .7 } }, task.status), h('div', { style: { marginTop: 4, overflowWrap: 'anywhere' } }, task.title || 'Untitled task')))),
    !state.loading && !state.error && !active.length ? h('p', null, 'No active tasks in this workspace.') : null);
}

function AtlApprovalCardBody({ proposal, decision, act, summary, fallback }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const details = proposal?.details;
  if (!details || typeof details.taskId !== 'string') return fallback;
  const phase = decision?.phase;
  const closed = phase === 'approved' || phase === 'denied';
  const run = async verb => {
    setBusy(true); setMessage('');
    try {
      const result = await act(verb, verb === 'approve' && note.trim() ? { note: note.trim() } : undefined);
      if (result?.status === 'refused') setMessage(result.reason || 'The host refused the action.');
      else if (result?.status === 'settled') setMessage(`Recorded: ${result.decision?.phase || verb}`);
      else if (result === undefined) setMessage('The result was lost; reopen the card to check its state.');
    } catch (error) {
      setMessage(error?.message || 'The action failed.');
    } finally { setBusy(false); }
  };
  const buttonStyle = { border: '1px solid currentColor', borderRadius: 8, padding: '6px 12px', background: 'transparent', cursor: busy || closed ? 'not-allowed' : 'pointer', opacity: busy || closed ? 0.55 : 1 };
  return h('div', { style: { display: 'grid', gap: 8 } },
    summary,
    h('p', { style: { margin: 0, opacity: 0.75 } }, `Task ${details.taskId}${details.note ? ` — ${details.note}` : ''}`),
    phase ? h('p', { role: 'status', style: { margin: 0 } }, `Host decision: ${phase}`) : null,
    h('label', { htmlFor: `atl-approve-note-${proposal.cardId}`, style: { display: 'grid', gap: 4 } },
      h('span', { style: { fontSize: 12, opacity: 0.75 } }, 'Optional note'),
      h('input', { id: `atl-approve-note-${proposal.cardId}`, value: note, onChange: event => setNote(event.target.value), disabled: busy || closed, maxLength: 500, style: { padding: 8, border: '1px solid currentColor', borderRadius: 8, background: 'transparent', font: 'inherit' } })),
    h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
      h('button', { type: 'button', onClick: () => run('approve'), disabled: busy || closed, style: buttonStyle }, phase === 'approved' ? 'Approved' : 'Approve'),
      h('button', { type: 'button', onClick: () => run('deny'), disabled: busy || closed, style: buttonStyle }, phase === 'denied' ? 'Denied' : 'Deny')),
    message ? h('p', { role: 'status', style: { margin: 0, opacity: 0.8 } }, message) : null);
}

function registerApprovalCard(ctx) {
  const locale = optionalClientService(ctx, 'locale');
  const cards = optionalClientService(ctx, 'actionCards');
  if (typeof locale?.register === 'function') {
    ctx.effect(() => locale.register('atlCards', { en: { approve: 'Approve', deny: 'Deny', note: 'Optional note' } }));
  }
  if (typeof cards?.register === 'function') {
    ctx.effect(() => cards.register({ action: 'atl-approve', locale: 'atlCards', Body: AtlApprovalCardBody }));
  }
}

// "Send to ATL" on a finalized assistant message (#17). The slot supplies the
// message identity; Chat's standard useChat hook supplies the answer text.
async function captureMessage({ sessionId, messageId, kind, text }) {
  const opened = await fetch(new URL('api/atl/open', document.baseURI), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: '' }) });
  const openedBody = await opened.json();
  if (!opened.ok) throw new Error(openedBody.error || `ATL connection failed (${opened.status})`);
  // The ATL owner route requires the panel's CSRF token as well as its cookie.
  // Read it from the served shell before posting, like the settings form does.
  const shellResponse = await fetch(new URL('api/atl/request', document.baseURI), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: openedBody.id, path: '/', method: 'GET' }),
  });
  const shell = await shellResponse.json();
  if (!shellResponse.ok) throw new Error(shell.error || `ATL panel unavailable (${shellResponse.status})`);
  const html = shell.body ? atob(shell.body) : '';
  const csrf = String(html).match(/name=["']atl-csrf["']\s+content=["']([^"']+)["']/)?.[1] || '';
  if (!csrf) throw new Error('The ATL panel session has no CSRF token yet; reopen the panel.');
  const response = await fetch(new URL('api/atl/request', document.baseURI), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id: openedBody.id, path: '/api/plan/conversation-capture', method: 'POST',
      headers: { 'content-type': 'application/json', 'x-atl-csrf': csrf },
      body: JSON.stringify({ sessionId, messageId, kind, text }),
    }),
  });
  const envelope = await response.json();
  if (!response.ok) throw new Error(envelope.error || `ATL capture failed (${response.status})`);
  const payload = JSON.parse(atob(envelope.body || 'e30='));
  if (!payload.ok) throw new Error(payload.error || 'ATL capture was refused.');
  return payload;
}

const CAPTURE_KINDS = [['plan', 'Standard spec'], ['task', 'Quick task'], ['investigate', 'Bug investigation'], ['verify', 'Verification']];
const CAPTURE_STYLE_ID = 'atl-capture-styles';

// One scoped stylesheet, ATL's palette with the host's own surface and ink so
// the control belongs to both. Colour comes from the host token set only.
function ensureCaptureStyles() {
  if (typeof document === 'undefined' || document.getElementById(CAPTURE_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = CAPTURE_STYLE_ID;
  style.textContent = [
    '.atl-cap{--atl-accent:var(--dsw-alias-state-business-primary);--atl-accent-strong:var(--dsw-alias-button-primary-fill);--atl-accent-bg:var(--dsw-alias-bg-layer-2);position:relative;display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}',
        '.atl-cap-glyph{font-size:14px;font-weight:700;line-height:1}',
    '.atl-cap-trigger{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:0;border-radius:7px;background:transparent;color:inherit;cursor:pointer;opacity:.72}',
    '.atl-cap-trigger:hover,.atl-cap-trigger:focus-visible{background:var(--atl-accent-bg);color:var(--atl-accent);opacity:1;outline:none}',
    '.atl-cap-trigger:focus-visible{box-shadow:0 0 0 2px var(--atl-accent)}',
    '.atl-cap-menu{position:absolute;bottom:calc(100% + 6px);left:0;min-width:196px;padding:5px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;box-shadow:0 12px 32px color-mix(in srgb,var(--dsw-alias-label-primary) 22%,transparent);z-index:40}',
    '.atl-cap-item{display:block;width:100%;text-align:start;padding:7px 10px;border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;font-size:12.5px;cursor:pointer}',
    '.atl-cap-item:hover,.atl-cap-item:focus-visible{background:var(--atl-accent-bg);color:var(--atl-accent);outline:none}',
    '.atl-cap-card{display:inline-flex;align-items:center;gap:10px;max-width:100%;padding:6px 8px 6px 10px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-inline-start:3px solid var(--atl-accent);border-radius:8px;color:var(--dsw-alias-label-primary);font-size:12px}',
    '.atl-cap-main{display:flex;align-items:baseline;gap:8px;min-width:0}',
    '.atl-cap-title{font-weight:600;color:var(--atl-accent)}',
    '.atl-cap-kind{color:var(--dsw-alias-label-secondary);font-size:11.5px}',
    '.atl-cap-id{color:var(--dsw-alias-label-secondary);font-size:10.5px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;max-width:132px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.atl-cap-actions{display:inline-flex;align-items:center;gap:8px}',
    '.atl-cap-link{border:0;background:transparent;color:var(--atl-accent);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;padding:0}',
    '.atl-cap-link:hover{color:var(--atl-accent-strong);text-decoration:underline}',
    '.atl-cap-link.muted{color:var(--dsw-alias-label-tertiary);font-weight:400}',
    '.atl-cap-hint{color:var(--dsw-alias-label-tertiary);font-size:10.5px}',
    '.atl-cap-error{color:var(--dsw-alias-state-error-primary);font-size:11px;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  ].join('\n');
  document.head.appendChild(style);
}

// The ATL mark, the same diamond the sidebar uses, so the action reads as ATL
// rather than as a generic document glyph.
const captureIcon = h('span', { className: 'atl-cap-glyph', 'aria-hidden': true }, '\u25C7');

function SendToAtlAction({ sessionId, messageId, useChat, canOpenPanel, onOpenPanel }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState('');
  const text = typeof useChat === 'function' ? useChat(snapshot => {
    for (const node of snapshot.nodes.values()) {
      const id = node.messageId || node.data?.messageId || node.data?.finalNode?.messageId;
      if (id !== messageId) continue;
      const blocks = node.data?.blocks || node.blocks;
      if (!Array.isArray(blocks)) continue;
      return blocks.filter(block => block.kind === 'text').map(block => block.text).join('\n\n').trim();
    }
    return '';
  }) : '';
  if (!text) return null;
  ensureCaptureStyles();
  const send = async (kind) => {
    setOpen(false); setBusy(true); setError(''); setSaved(null);
    try {
      const result = await captureMessage({ sessionId, messageId, kind, text });
      const label = CAPTURE_KINDS.find(([value]) => value === kind)?.[1] || kind;
      setSaved({ id: result.draft.id, label, existed: result.existed });
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  return h('span', { className: 'atl-cap' },
    h('button', {
      type: 'button', className: 'atl-cap-trigger', 'aria-label': 'Send to ATL', 'aria-haspopup': 'menu', 'aria-expanded': open,
      title: 'Send this answer to ATL', disabled: busy, onClick: () => setOpen(value => !value),
      onKeyDown: event => { if (event.key === 'Escape') setOpen(false); },
    }, busy ? h('span', { style: { fontSize: 11 } }, '\u2026') : captureIcon),
    open ? h('div', { role: 'menu', className: 'atl-cap-menu', 'aria-label': 'Send to ATL target' },
      ...CAPTURE_KINDS.map(([value, label]) => h('button', {
        key: value, role: 'menuitem', type: 'button', className: 'atl-cap-item', onClick: () => send(value),
      }, label))) : null,
    saved ? h('span', { className: 'atl-cap-card', role: 'status' },
      h('span', { className: 'atl-cap-main' },
        h('span', { className: 'atl-cap-title' }, 'Sent to ATL'),
        h('span', { className: 'atl-cap-kind' }, saved.label),
        h('code', { className: 'atl-cap-id', title: saved.id }, saved.id.length > 20 ? saved.id.slice(0, 20) + '\u2026' : saved.id)),
      h('span', { className: 'atl-cap-actions' },
        canOpenPanel
          ? h('button', { type: 'button', className: 'atl-cap-link', onClick: onOpenPanel }, 'Open ATL panel')
          : h('span', { className: 'atl-cap-hint' }, 'Enable Control Plane to open it'),
        h('button', { type: 'button', className: 'atl-cap-link muted', 'aria-label': 'Dismiss', onClick: () => setSaved(null) }, '\u00d7'))) : null,
    error ? h('span', { role: 'alert', className: 'atl-cap-error', title: error }, 'Failed') : null);
}

function registerSendToAtl(ctx, canOpenPanel = false) {
  const layout = optionalClientService(ctx, 'layout');
  const openPanel = () => { try { layout?.selectPanel?.(PANEL); } catch { /* panel unavailable */ } };
  const Bound = (props) => h(SendToAtlAction, { ...props, canOpenPanel, onOpenPanel: openPanel });
  ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
    name: 'conversation.chat.assistant-actions', id: '@depie99/atl-plugin/capture', order: 30,
  }, Bound));
}

// A right-pane tab only becomes visible once something opens it. The composer
// seat renders third-party entries on this host (the trust gate chip lives
// there), so the enabled Task tab gets an opener beside it.
// Slots and sidebar tab types are consumed during the host's initial render:
// registrations that wait for a fetch arrive too late. Read the small local
// document synchronously at module load.
function readSettings() {
  try {
    const request = new XMLHttpRequest();
    request.open('GET', new URL('api/atl/settings', document.baseURI).href, false);
    request.send();
    return request.status === 200 ? JSON.parse(request.responseText) : null;
  } catch { return null; }
}

function registerSurfaces(ctx, surfaces = {}) {
  if (surfaces.controlPlane === true) {
    ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL }, AtlPanel));
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL, order: 15, label: () => 'ATL' }, ({ size = 20 }) => h('span', { 'aria-hidden': true, style: { fontSize: size, fontWeight: 700 } }, '◇')));
  }
  if (surfaces.tasksTab === true) {
    ctx.effect(() => ctx.sidebarRightTabs.register({ id: '@depie99/atl-plugin/tasks', kind: 'atl-tasks', title: () => 'ATL Tasks' }));
    ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: '@depie99/atl-plugin/tasks' }, () => AtlTasksTab(ctx)));
    registerTasksOpener(ctx);
  }
  if (surfaces.sendToAtl === true) registerSendToAtl(ctx, surfaces.controlPlane === true);
  if (surfaces.approvalCard === true) registerApprovalCard(ctx);
}

export function apply(ctx) {
  // The settings form is the one ATL surface that is always registered, so the
  // owner can turn the others on without editing files.
  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({ name: 'plugins.bundle.config', key: '@depie99/atl-plugin' }, () => AtlConfig(ctx)));
  const settings = readSettings();
  registerSurfaces(ctx, settings?.surfaces || {});
}
