/**
 * ATL web client style table — TOKEN-ONLY (R36).
 *
 * Every colour and surface here resolves through a DSH theme custom property
 * (`--dsw-alias-*`, see API-WEB.md §9). There are NO colour literals in this
 * file; the single labelled exception permitted by R36 — the ATL mark — is
 * drawn from the same token set (a gradient between two aliases), so the
 * product ships zero raw colours.
 *
 * The table is plain CSS keyed by the stable `data-atl` attributes the client
 * renders; it is installed once into <head> by the client plugin inside a
 * cordis effect, and removed on unload (API-WEB.md §3: a hand-built plugin
 * appends its own <style> element; the pin has no ctx.theme.register API).
 */

/** Stable style element id, so a double install replaces itself. */
export const ATL_STYLE_ELEMENT_ID = 'atl-trust-styles';

/** The labelled ATL mark treatment: token-derived, the documented accent exception. */
export const ATL_MARK_GRADIENT =
  'linear-gradient(135deg, var(--dsw-alias-state-done-primary) 0%, var(--dsw-alias-state-business-primary) 100%)';

/**
 * Vertical rhythm / sizing tokens of the prototype (SPEC-APP §3). Sizes are
 * layout, not colour, so they are ordinary numbers here.
 */
export const ATL_CSS = `
[data-atl] { box-sizing: border-box; font: inherit; }
[data-atl="card"] {
  margin: 16px 0 0;
  border-radius: 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
  overflow: hidden;
}
[data-atl="card-stopped"] {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 4px;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
}
[data-atl="card-header"] {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
}
[data-atl="card-header"] [data-atl="card-summary"] {
  flex: 1;
  min-width: 0;
}
[data-atl="card-summary"] {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
[data-atl="card-title"] { font-size: 14px; font-weight: 600; color: var(--dsw-alias-label-primary); }
[data-atl="card-sub"] { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
[data-atl="rung-pill"] {
  height: 20px;
  padding: 0 8px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 700;
  line-height: 20px;
  color: var(--dsw-alias-state-done-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-done-primary) 12%, transparent);
}
[data-atl="card-score"] { font-size: 12px; color: var(--dsw-alias-label-tertiary); display: flex; align-items: center; gap: 8px; }
[data-atl="meter"] { display: flex; gap: 2px; }
[data-atl="meter-bar"] { width: 12px; height: 4px; border-radius: 2px; background: var(--dsw-alias-border-l2); }
[data-atl="meter-bar"][data-on="1"] { background: var(--dsw-alias-state-done-primary); }
[data-atl="evidence-row"] {
  display: grid;
  grid-template-columns: 18px 152px 1fr auto 14px;
  gap: 12px;
  align-items: center;
  width: 100%;
  padding: 8px;
  border: 0;
  border-top: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  text-align: start;
  cursor: pointer;
}
[data-atl="evidence-row"]:hover { background: var(--dsw-alias-bg-layer-2); }
[data-atl="evidence-row"][data-status="stale"] {
  background: linear-gradient(90deg, color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent), transparent);
}
[data-atl="evidence-row"][data-status="failed"] { color: var(--dsw-alias-state-error-primary); }
[data-atl="evidence-glyph"] { color: var(--dsw-alias-state-done-primary); font-size: 12px; }
[data-atl="evidence-row"][data-status="stale"] [data-atl="evidence-glyph"] { color: var(--dsw-alias-state-warn-primary); }
[data-atl="evidence-row"][data-status="failed"] [data-atl="evidence-glyph"] { color: var(--dsw-alias-state-error-primary); }
[data-atl="evidence-question"] { color: var(--dsw-alias-label-secondary); }
[data-atl="evidence-answer"] { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-atl="evidence-chip"] {
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 11.5px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  background: var(--dsw-alias-bg-layer-2);
}
[data-atl="evidence-chevron"] { color: var(--dsw-alias-label-tertiary); transition: transform .14s ease; }
[data-atl="evidence-row"][aria-expanded="true"] [data-atl="evidence-chevron"] { transform: rotate(90deg); }
[data-atl="evidence-detail"] {
  margin: -2px 8px 6px 38px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  display: grid;
  grid-template-columns: 96px 1fr;
  gap: 2px 12px;
  font-size: 11.5px;
  color: var(--dsw-alias-label-secondary);
}
[data-atl="evidence-detail"] dt { color: var(--dsw-alias-label-tertiary); }
[data-atl="evidence-detail"] dd { margin: 0; overflow-wrap: anywhere; }
[data-atl="card-footer"] {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--dsw-alias-border-l1);
  min-height: 44px;
}
[data-atl="card-next"] { flex: 1; min-width: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
[data-atl="button"] {
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  cursor: pointer;
}
[data-atl="button"]:disabled { cursor: default; color: var(--dsw-alias-label-tertiary); }
[data-atl="open-receipt-button"] { background: transparent; }
[data-atl="recheck-button"] {
  border: 1px solid transparent;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-bg-layer-1);
}
[data-atl="recheck-tint"] { position: absolute; inset: 0; pointer-events: none; opacity: 0; background: var(--dsw-alias-state-done-primary); animation: atl-recheck-tint 1.2s ease; }
@keyframes atl-recheck-tint { 0% { opacity: 0; } 15% { opacity: .07; } 100% { opacity: 0; } }
[data-atl="mark"] {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  background: ${ATL_MARK_GRADIENT};
  color: var(--dsw-alias-bg-layer-1);
  font-size: 11px;
  font-weight: 700;
}
[data-atl="mark"][data-size="sm"] { width: 16px; height: 16px; border-radius: 4px; font-size: 9px; }
[data-atl="mark"][data-size="xs"] { width: 14px; height: 14px; border-radius: 4px; font-size: 8px; }
[data-atl="gate-chip"] {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
}
[data-atl="verify-chip"] {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-done-primary) 35%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-done-primary) 10%, transparent);
  color: var(--dsw-alias-state-done-primary);
  font-size: 12px;
  line-height: 16px;
  cursor: pointer;
  white-space: nowrap;
}
[data-atl="recheck-strip"] {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
  padding: 6px 10px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
}
[data-atl="recheck-strip-text"] { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-atl="recheck-bar"] { flex: none; width: 120px; height: 4px; border-radius: 2px; background: var(--dsw-alias-border-l2); overflow: hidden; }
[data-atl="recheck-bar-fill"] { height: 100%; background: var(--dsw-alias-state-business-primary); transform-origin: left center; transition: transform .16s ease; }
[data-atl="recheck-percent"] { color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
[data-atl="strip-note"] { margin-inline-start: auto; color: var(--dsw-alias-label-tertiary); font-size: 11.5px; }
[data-atl="trust-section"] { display: flex; flex-direction: column; }
[data-atl="trust-row"] {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 8px;
  border-radius: 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
}
[data-atl="trust-row"]:hover { background: var(--dsw-alias-bg-layer-2); }
[data-atl="trust-row"] [data-atl="row-meta"] { margin-inline-start: auto; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
[data-atl="trust-action"] { display: flex; align-items: center; gap: 8px; padding: 4px 8px 0; font-size: 13px; }
[data-atl="trust-action-link"] {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-state-done-primary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
[data-atl="section-count"] { color: var(--dsw-alias-label-tertiary); font-size: 12px; }
[data-atl="panel-dot"] {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}
[data-atl="panel-dot"] [data-atl="panel-dot-core"] {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-warn-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-warn-primary) 24%, transparent);
}
[data-atl="panel-dot"][data-tone="accent"] [data-atl="panel-dot-core"] { background: var(--dsw-alias-state-done-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-done-primary) 24%, transparent); }
[data-atl="hover-card"] { display: flex; flex-direction: column; }
[data-atl="session-lead-dot"] {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-done-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-done-primary) 18%, transparent);
}
[data-atl="session-lead-dot"][data-hidden="1"] { visibility: hidden; }
[data-atl="command-view"] {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
}
[data-atl="command-view"] code { color: var(--dsw-alias-label-primary); font-size: 12px; }
[data-atl="command-note"] { margin-inline-start: auto; color: var(--dsw-alias-label-tertiary); font-size: 11.5px; }
[data-atl="trust-tab"] {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 16px;
  height: 100%;
  overflow: auto;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
}
[data-atl="trust-tab"] h2 { margin: 0; font-size: 16px; font-weight: 600; }
[data-atl="trust-tab"] h3 { margin: 0; font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-tertiary); }
[data-atl="trust-tab-stats"] { display: flex; gap: 8px; }
[data-atl="trust-stat"] { flex: 1; padding: 8px 12px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
[data-atl="trust-stat"] strong { display: block; font-size: 16px; color: var(--dsw-alias-label-primary); }
[data-atl="trust-stat"] span { font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
[data-atl="ladder-row"] { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; border-radius: 8px; color: var(--dsw-alias-label-secondary); }
[data-atl="ladder-row"][data-state="earned"] { background: color-mix(in srgb, var(--dsw-alias-state-done-primary) 12%, transparent); color: var(--dsw-alias-label-primary); }
[data-atl="ladder-name"] { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-atl="ladder-meta"] { font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
[data-atl="ladder-earned"] { color: var(--dsw-alias-state-done-primary); font-size: 11.5px; }
[data-atl="receipt-row"] { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; color: var(--dsw-alias-label-secondary); }
[data-atl="why-row"] { display: flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-secondary); }
[data-atl="why-row"][data-state="stale"] [data-atl="why-label"] { color: var(--dsw-alias-state-warn-primary); }
[data-atl="why-row"][data-state="failed"] [data-atl="why-label"] { color: var(--dsw-alias-state-error-primary); }
[data-atl="plugin-card"] {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}
[data-atl="plugin-card-copy"] { flex: 1; min-width: 0; }
[data-atl="plugin-card-title"] { font-size: 14px; font-weight: 600; }
[data-atl="plugin-card-version"] { margin-inline-start: 6px; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
[data-atl="plugin-card-desc"] { font-size: 12px; color: var(--dsw-alias-label-secondary); }
[data-atl="settings-sheet"] {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 12px;
  padding: 16px;
  border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
}
[data-atl="settings-note"] { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
[data-atl="settings-toggle"] { display: flex; align-items: center; gap: 12px; padding: 8px 0; }
[data-atl="settings-toggle"] [data-atl="toggle-copy"] { flex: 1; min-width: 0; }
[data-atl="toggle-label"] { font-size: 13px; color: var(--dsw-alias-label-primary); }
[data-atl="toggle-desc"] { font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
[data-atl="toggle-stretch"] { margin-inline-start: 6px; padding: 0 6px; border-radius: 4px; font-size: 11px; color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent); }
[data-atl="settings-footer"] { margin-top: 8px; padding-top: 12px; border-top: 1px solid var(--dsw-alias-border-l1); font-size: 12px; color: var(--dsw-alias-label-tertiary); }
[data-atl="visually-hidden"] { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@media (prefers-reduced-motion: reduce) {
  [data-atl] { animation: none !important; transition: none !important; }
}
`;

/**
 * Install the style table once, returning its disposer.
 * @param documentLike - the page document (defaults to the global one).
 * @returns disposer that removes the element this call created.
 */
export function installAtlStyles(documentLike = globalThis.document) {
  if (!documentLike) return () => {};
  const existing = documentLike.getElementById(ATL_STYLE_ELEMENT_ID);
  const element = documentLike.createElement('style');
  element.id = ATL_STYLE_ELEMENT_ID;
  element.textContent = ATL_CSS;
  if (existing && existing.parentNode) existing.parentNode.replaceChild(element, existing);
  else documentLike.head.appendChild(element);
  return () => {
    if (element.parentNode) element.parentNode.removeChild(element);
  };
}
