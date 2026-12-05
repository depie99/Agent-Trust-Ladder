/**
 * ATL web client style table — TOKEN-ONLY (R36).
 *
 * Every colour and surface here resolves through a DSH theme custom property
 * (`--dsw-alias-*`, see docs/dsh-trust-surfaces.md). There are NO colour literals in this
 * file; the single labelled exception permitted by R36 — the ATL mark — is
 * drawn from the same token set (a gradient between two aliases), so the
 * product ships zero raw colours.
 *
 * The table is plain CSS keyed by the stable `data-atl` attributes the client
 * renders; it is installed once into <head> by the client plugin inside a
 * cordis effect, and removed on unload (docs/dsh-trust-surfaces.md section 3: a hand-built plugin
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
  container-type: inline-size;
  margin: 16px 0 0;
  border-radius: 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
  /* No overflow clip: an expanded row's detail must never be cut by the card. */
  overflow: visible;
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
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: start;
  gap: 8px 12px;
  padding: 12px 16px;
}
[data-atl="card-header"] > [data-atl="mark"] { grid-column: 1; grid-row: 1; margin-top: 2px; }
[data-atl="card-header"] [data-atl="card-summary"] { grid-column: 2 / 4; grid-row: 1; }
[data-atl="card-header"] [data-atl="rung-pill"] { grid-column: 2; grid-row: 2; justify-self: start; }
[data-atl="card-header"] [data-atl="card-score"] { grid-column: 3; grid-row: 2; justify-self: end; }
[data-atl="card-summary"] {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
[data-atl="card-title"] {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--dsw-alias-label-primary);
}
[data-atl="card-status"] {
  padding: 0 16px 10px;
  font-size: 12.5px;
  line-height: 18px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
[data-atl="card-status"][data-status="verified"] {
  color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 58%, var(--dsw-alias-label-primary));
}
[data-atl="card-status"][data-status="failed"],
[data-atl="card-status"][data-status="stale"] {
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, var(--dsw-alias-label-primary));
}
[data-atl="card-sub"] {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
[data-atl="rung-pill"] {
  white-space: nowrap;
  height: 20px;
  padding: 0 8px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 700;
  line-height: 20px;
  color: var(--dsw-alias-state-done-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-done-primary) 12%, transparent);
}
[data-atl="card-score"] { font-size: 12px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-tertiary); display: flex; align-items: center; gap: 8px; }
[data-atl="meter"] { display: flex; gap: 2px; }
[data-atl="meter-bar"] { width: 12px; height: 4px; border-radius: 2px; background: var(--dsw-alias-border-l2); }
[data-atl="meter-bar"][data-on="1"] { background: var(--dsw-alias-state-done-primary); }
[data-atl="evidence-row"] {
  display: grid;
  grid-template-columns: 18px minmax(84px, 152px) minmax(120px, 1fr) minmax(0, auto) 14px;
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
[data-atl="evidence-glyph"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 12px;
  height: 12px;
  color: var(--dsw-alias-state-done-primary);
}
[data-atl="evidence-glyph"] svg { display: block; }
[data-atl="evidence-row"][data-status="stale"] [data-atl="evidence-glyph"] { color: var(--dsw-alias-state-warn-primary); }
[data-atl="evidence-row"][data-status="failed"] [data-atl="evidence-glyph"] { color: var(--dsw-alias-state-error-primary); }
[data-atl="evidence-question"] { color: var(--dsw-alias-label-secondary); }
[data-atl="evidence-answer"] { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-atl="evidence-chip"] {
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 11.5px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  background: var(--dsw-alias-bg-layer-2);
}
[data-atl="evidence-chevron"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-label-tertiary);
  transition: transform .16s cubic-bezier(.22,1,.36,1);
}
[data-atl="evidence-row"]:focus-visible { outline: 2px solid var(--dsw-alias-state-done-primary); outline-offset: -2px; }
[data-atl="evidence-row"]:hover [data-atl="evidence-chevron"] { color: var(--dsw-alias-label-secondary); }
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
[data-atl="evidence-answer-full"] { max-height: 180px; overflow: auto; }
[data-atl="verify-chip-text"] {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[data-atl="card-footer"] {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--dsw-alias-border-l1);
  min-height: 44px;
}
[data-atl="recheck-button"][data-emphasis="primary"],
[data-atl="open-receipt-button"][data-emphasis="primary"] {
  background: var(--dsw-alias-state-done-primary);
  border-color: transparent;
  color: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-state-done-primary) 40%, transparent);
}
[data-atl="recheck-button"][data-emphasis="secondary"] { background: transparent; color: var(--dsw-alias-label-secondary); }
[data-atl="trust-tab"] [data-atl="card-title"] { -webkit-line-clamp: 4; }
[data-atl="currency"] {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 16px 10px;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary);
}
[data-atl="currency-track"] {
  flex: 1;
  height: 3px;
  border-radius: 2px;
  background: var(--dsw-alias-border-l2);
  overflow: hidden;
}
[data-atl="currency-fill"] {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--dsw-alias-label-primary);
}
[data-atl="currency"][data-state="low"] [data-atl="currency-fill"] { background: var(--dsw-alias-state-warn-primary); }
[data-atl="currency"][data-state="expired"] [data-atl="currency-fill"] { background: var(--dsw-alias-state-error-primary); }
[data-atl="currency-text"] { white-space: nowrap; }
[data-atl="evidence-list"] { margin-top: 4px; }
[data-atl="verdict-line-open"] {
  flex: none;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-state-done-primary);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}
[data-atl="verdict-line-open"]:hover { text-decoration: underline; }
[data-atl="verdict-line-open"]:focus-visible { outline: 2px solid var(--dsw-alias-state-done-primary); outline-offset: 2px; border-radius: 4px; }
[data-atl="card-actions"] { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 0 16px 12px; }
[data-atl="spinner"] {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
  animation: atl-spin .7s linear infinite;
}
@keyframes atl-spin { to { transform: rotate(360deg); } }
[data-atl="junction"] {
  margin: 10px 0 0;
  border-top: 1px solid var(--dsw-alias-border-l1);
  padding-top: 10px;
  font-size: 12.5px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
[data-atl="junction-meta"] {
  font-size: 10.5px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-tertiary);
}
[data-atl="junction-change"] {
  margin-top: 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  padding: 6px 0;
  max-height: 180px;
  overflow: auto;
}
[data-atl="junction-change-label"] {
  padding: 0 10px 4px;
  font-size: 10.5px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--dsw-alias-label-tertiary);
}
[data-atl="junction-line"] {
  padding: 0 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 16px;
  white-space: pre;
  color: var(--dsw-alias-label-secondary);
}
[data-atl="junction-line"][data-kind="add"] {
  color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 55%, var(--dsw-alias-label-primary));
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent);
}
[data-atl="junction-line"][data-kind="remove"] {
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 62%, var(--dsw-alias-label-primary));
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent);
}
[data-atl="recheck-button"]:focus-visible,
[data-atl="open-receipt-button"]:focus-visible {
  outline: 2px solid var(--dsw-alias-state-done-primary);
  outline-offset: 2px;
}
[data-atl="approval-command"] {
  margin: 10px 0 0;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  line-height: 16px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--dsw-alias-label-secondary);
}
[data-atl="gate-chip"][data-state="blocked"] { color: var(--dsw-alias-state-warn-primary); }
[data-atl="recheck-button"],
[data-atl="open-receipt-button"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  transition: background .14s ease, border-color .14s ease, box-shadow .14s ease, transform .06s ease;
}
[data-atl="open-receipt-button"] { background: transparent; color: var(--dsw-alias-label-secondary); }
[data-atl="open-receipt-button"]:hover:not(:disabled) {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);
  color: var(--dsw-alias-label-primary);
}
[data-atl="recheck-button"]:hover:not(:disabled) { border-color: var(--dsw-alias-border-l1); }
[data-atl="recheck-button"]:active:not(:disabled),
[data-atl="open-receipt-button"]:active:not(:disabled) { transform: translateY(1px); }
[data-atl="recheck-button"]:focus-visible,
[data-atl="open-receipt-button"]:focus-visible {
  outline: 2px solid var(--dsw-alias-state-done-primary);
  outline-offset: 2px;
}
[data-atl="recheck-button"]:disabled { cursor: default; color: var(--dsw-alias-label-tertiary); }
[data-atl="recheck-button"][data-emphasis="primary"]:hover:not(:disabled) { filter: brightness(1.06); }
[data-atl="receipt-detail"] {
  margin: 0 12px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2);
  overflow: hidden;
}
[data-atl="receipt-head"] {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}
[data-atl="receipt-title"] { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
[data-atl="receipt-close"] {
  margin-inline-start: auto;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
[data-atl="receipt-close"]:hover { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); }
[data-atl="receipt-body"] { max-height: 300px; overflow: auto; padding: 12px; display: grid; gap: 10px; }
[data-atl="receipt-body"]::-webkit-scrollbar { width: 10px; }
[data-atl="receipt-body"]::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 6px; }
[data-atl="receipt-meta"],
[data-atl="receipt-rows"] {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 4px 12px;
  margin: 0;
  font-size: 12px;
  line-height: 18px;
}
[data-atl="receipt-meta"] dt,
[data-atl="receipt-rows"] dt { color: var(--dsw-alias-label-tertiary); }
[data-atl="receipt-meta"] dd,
[data-atl="receipt-rows"] dd {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[data-atl="receipt-section"] { display: grid; gap: 8px; }
[data-atl="receipt-section-name"] { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--dsw-alias-label-tertiary); }
[data-atl="receipt-item"] { display: grid; gap: 4px; padding-top: 8px; border-top: 1px solid var(--dsw-alias-border-l1); }
[data-atl="receipt-item"]:first-child { padding-top: 0; border-top: 0; }
[data-atl="receipt-item-title"] { font-size: 12.5px; font-weight: 500; color: var(--dsw-alias-label-primary); }
[data-atl="open-receipt-button"] { background: transparent; }
[data-atl="recheck-button"] {
  border: 1px solid transparent;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-bg-layer-1);
}
[data-atl="recheck-tint"] { position: absolute; inset: 0; border-radius: inherit; pointer-events: none; opacity: 0; background: var(--dsw-alias-state-done-primary); animation: atl-recheck-tint 1.2s ease; }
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
  min-width: 96px;
  max-width: 100%;
  flex: 0 1 auto;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  overflow: hidden;
}
[data-atl="gate-chip-text"] {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[data-atl="verify-chip"] {
  display: inline-flex;
  min-width: 96px;
  max-width: 100%;
  overflow: hidden;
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
  min-height: 32px;
  padding: 4px 8px;
  border-radius: 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
}
[data-atl="trust-row"] > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-atl="trust-row"] [data-atl="rung-pill"] { flex: none; }
[data-atl="trust-row"] [data-atl="row-meta"] { flex: none; white-space: nowrap; }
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
[data-atl="ladder-row"] { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; border-radius: 8px; color: var(--dsw-alias-label-secondary); }
[data-atl="ladder-row"][data-state="earned"] { background: color-mix(in srgb, var(--dsw-alias-state-done-primary) 12%, transparent); color: var(--dsw-alias-label-primary); }
[data-atl="ladder-name"] { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-atl="ladder-meta"] { font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
[data-atl="receipt-row"] { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; color: var(--dsw-alias-label-secondary); }
[data-atl="plugin-card"] {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}
[data-atl="plugin-card-copy"] { flex: 1 1 220px; min-width: 0; }
@container (max-width: 420px) {
  [data-atl="evidence-row"] {
    grid-template-columns: 18px minmax(84px, 152px) minmax(0, 1fr) 14px;
    gap: 8px;
  }
  [data-atl="evidence-chip"] { display: none; }
}
[data-atl="plugin-card-title"] { font-size: 14px; font-weight: 600; }
[data-atl="plugin-card-version"] { margin-inline-start: 6px; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
[data-atl="plugin-card-desc"] { font-size: 12px; color: var(--dsw-alias-label-secondary); }
[data-atl="settings-sheet"] {
  flex: 1 0 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 14px;
  padding: 14px 0 0;
  border-top: 1px solid var(--dsw-alias-border-l1);
}
[data-atl="settings-note"] { padding: 0 0 10px; font-size: 12px; color: var(--dsw-alias-label-tertiary); border-bottom: 1px solid var(--dsw-alias-border-l1); }
[data-atl="settings-toggle"] { display: flex; align-items: center; gap: 12px; padding: 12px 0; }
[data-atl="settings-toggle"] + [data-atl="settings-toggle"] { border-top: 1px solid var(--dsw-alias-border-l1); }
[data-atl="settings-toggle"] [data-atl="toggle-copy"] { flex: 1; min-width: 0; }
[data-atl="toggle-label"] { display: block; font-size: 13px; line-height: 18px; color: var(--dsw-alias-label-primary); }
[data-atl="toggle-desc"] { display: block; margin-top: 2px; font-size: 11.5px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
[data-atl="settings-toggle-control"] {
  flex: none; position: relative; width: 36px; height: 20px; padding: 0;
  border: 0; border-radius: 999px; color: transparent; font-size: 0; cursor: pointer;
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 35%, transparent);
  transition: background .15s ease;
}
[data-atl="settings-toggle-control"]::after {
  content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px;
  border-radius: 50%; background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 22%, transparent);
  transition: transform .15s ease;
}
[data-atl="settings-toggle-control"][data-on="1"] { background: var(--dsw-alias-button-primary-fill); }
[data-atl="settings-toggle-control"][data-on="1"]::after { transform: translateX(16px); }
[data-atl="settings-toggle-control"]:focus-visible { outline: 2px solid var(--dsw-alias-button-primary-fill); outline-offset: 2px; }
[data-atl="toggle-stretch"] { margin-inline-start: 6px; padding: 0 6px; border-radius: 4px; font-size: 11px; color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent); }
[data-atl="settings-footer"] { margin-top: 8px; padding-top: 12px; border-top: 1px solid var(--dsw-alias-border-l1); font-size: 12px; color: var(--dsw-alias-label-tertiary); }
/* ------------------------------------------------------------------------- */
/* The Proof Ledger — claims left, proof right, one line open                 */
/* ------------------------------------------------------------------------- */
[data-atl="card"][data-atl-scope] {
  position: relative;
  border-radius: 16px;
  border: 1px solid var(--dsw-alias-border-l1);
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-layer-2) 52%, var(--dsw-alias-bg-layer-1)), var(--dsw-alias-bg-layer-1) 132px);
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent),
    0 24px 48px -36px color-mix(in srgb, var(--dsw-alias-label-primary) 45%, transparent);
  overflow: clip;
  animation: atl-settle 220ms cubic-bezier(.22,1,.36,1);
}
@keyframes atl-settle {
  from { opacity: 0; transform: translateY(5px) scale(.996); }
  to { opacity: 1; transform: none; }
}
[data-atl="card"][data-atl-scope] [data-atl="card-header"] {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 16px;
  padding: 18px 18px 12px;
}
[data-atl="card"] [data-atl="card-summary"] { display: flex; flex-direction: column; min-width: 0; grid-column: 1; grid-row: 1; }
[data-atl="card"] [data-atl="card-side"] { grid-column: 2; grid-row: 1; }
[data-atl="card-eyebrow"] {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11.5px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
[data-atl="card-serial"] { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-atl="card"] [data-atl="card-score"] {
  margin-inline-start: auto;
  display: inline-flex;
  font-size: 11.5px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
[data-atl="card"][data-atl-scope="tab"] [data-atl="card-title"] { -webkit-line-clamp: 3; }
[data-atl="card"] [data-atl="card-title"] {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  margin: 7px 0 0;
  font-size: 15.5px;
  line-height: 21px;
  font-weight: 600;
  letter-spacing: -0.011em;
  color: var(--dsw-alias-label-primary);
}
[data-atl="card"] [data-atl="card-sub"] {
  margin-top: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
[data-atl="card"] [data-atl="card-status"] {
  margin: 8px 0 0;
  padding: 0;
  font-size: 13px;
  line-height: 19px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
[data-atl="card"] [data-atl="card-status"][data-status="stale"] {
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 64%, var(--dsw-alias-label-primary));
}
[data-atl="card"] [data-atl="card-status"][data-status="failed"] {
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 70%, var(--dsw-alias-label-primary));
}
[data-atl="card"] [data-atl="card-status"][data-status="verified"] {
  color: color-mix(in srgb, var(--dsw-alias-state-done-primary) 56%, var(--dsw-alias-label-primary));
}
[data-atl="card-side"] { display: flex; flex-direction: column; align-items: flex-end; gap: 12px; }
[data-atl="card"] [data-atl="rung-pill"] {
  height: 22px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: transparent;
  font-size: 11px;
  line-height: 20px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--dsw-alias-label-secondary);
}
[data-atl="seal"] { display: flex; align-items: center; gap: 6px; }
[data-atl="seal-track"] { display: flex; gap: 2px; }
[data-atl="seal-tick"] {
  width: 3px;
  height: 12px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 18%, transparent);
  transition: background 220ms ease;
}
[data-atl="seal-tick"][data-on="1"] { background: var(--dsw-alias-label-secondary); }
[data-atl="seal"][data-state="low"] [data-atl="seal-tick"][data-on="1"] { background: var(--dsw-alias-state-warn-primary); }
[data-atl="seal"][data-state="spent"] [data-atl="seal-tick"][data-on="1"] { background: var(--dsw-alias-state-error-primary); }
[data-atl="seal-text"] {
  font-size: 10.5px;
  line-height: 12px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
[data-atl="card"] [data-atl="evidence-list"] { position: relative; display: block; margin: 2px 8px 0; }
[data-atl="card"] [data-atl="evidence-list"]::before {
  content: "";
  position: absolute;
  top: 8px;
  bottom: 8px;
  left: 158px;
  width: 1px;
  background: var(--dsw-alias-border-l1);
  pointer-events: none;
}
[data-atl="card"] [data-atl="evidence-row"] {
  display: grid;
  grid-template-columns: 14px minmax(84px, 118px) minmax(0, 1fr) minmax(56px, 104px) 12px;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 42px;
  padding: 0 10px;
  border: 0;
  border-top: 1px solid var(--dsw-alias-border-l1);
  border-radius: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12.5px;
  line-height: 18px;
  text-align: start;
  cursor: pointer;
}
[data-atl="card"] [data-atl="evidence-row"]:first-child { border-top-color: transparent; }
[data-atl="card"] [data-atl="evidence-row"]:hover { background: var(--dsw-alias-bg-layer-2); }
[data-atl="card"] [data-atl="evidence-row"][data-open="1"] {
  background: var(--dsw-alias-bg-layer-2);
  border-radius: 10px 10px 0 0;
  border-top-color: transparent;
}
[data-atl="card"] [data-atl="evidence-question"] { font-weight: 500; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
[data-atl="card"] [data-atl="evidence-row"][data-open="1"] [data-atl="evidence-question"] { color: var(--dsw-alias-label-primary); font-size: 13.5px; }
[data-atl="card"] [data-atl="evidence-answer"] {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-tertiary);
  min-width: 0;
}
[data-atl="card"] [data-atl="evidence-chip"] {
  justify-self: end;
  max-width: 132px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 6px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 5px;
  background: transparent;
  font-size: 10.5px;
  line-height: 14px;
  color: var(--dsw-alias-label-tertiary);
}
[data-atl="card"] [data-atl="evidence-row"][data-artifact="0"] [data-atl="evidence-chip"] {
  border-style: dashed;
  clip-path: polygon(0 0, 100% 0, 100% 58%, calc(100% - 6px) 100%, 0 100%);
}
[data-atl="card"] [data-atl="evidence-glyph"] { width: 12px; height: 12px; color: var(--dsw-alias-label-tertiary); }
[data-atl="card"] [data-atl="evidence-row"][data-status="ok"] [data-atl="evidence-glyph"],
[data-atl="card"] [data-atl="evidence-row"][data-status="verified"] [data-atl="evidence-glyph"] { color: var(--dsw-alias-state-done-primary); }
[data-atl="card"] [data-atl="evidence-row"][data-status="stale"] [data-atl="evidence-glyph"] { color: var(--dsw-alias-state-warn-primary); }
[data-atl="card"] [data-atl="evidence-row"][data-status="failed"] [data-atl="evidence-glyph"] { color: var(--dsw-alias-state-error-primary); }
[data-atl="card"] [data-atl="evidence-chevron"] { color: var(--dsw-alias-label-tertiary); transition: transform 180ms cubic-bezier(.22,1,.36,1); }
[data-atl="card"] [data-atl="evidence-row"][data-open="1"] [data-atl="evidence-chevron"] { transform: rotate(90deg); }
[data-atl="card"] [data-atl="evidence-detail"] {
  margin: 0 10px;
  padding: 2px 12px 14px 34px;
  border-radius: 0 0 10px 10px;
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: inset 2px 0 0 color-mix(in srgb, var(--dsw-alias-state-done-primary) 34%, transparent);
  display: block;
  animation: atl-open 170ms cubic-bezier(.22,1,.36,1);
}
@keyframes atl-open {
  from { opacity: 0; transform: translateY(-3px); }
  to { opacity: 1; transform: none; }
}
[data-atl="card"] [data-atl="evidence-answer-full"] {
  margin: 0;
  font-size: 15px;
  line-height: 23px;
  letter-spacing: -0.003em;
  color: var(--dsw-alias-label-primary);
  overflow-wrap: anywhere;
}
[data-atl="evidence-facts"] { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 10px; }
[data-atl="evidence-fact"] { display: flex; align-items: baseline; gap: 6px; min-width: 0; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
[data-atl="evidence-fact-label"] { color: var(--dsw-alias-label-tertiary); }
[data-atl="evidence-fact"] code {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 320px;
  font-family: var(--dsw-alias-font-mono, ui-monospace, monospace);
  font-size: 10.5px;
  color: var(--dsw-alias-label-secondary);
}
[data-atl="card"] [data-atl="card-footer"] { display: flex; justify-content: flex-end; padding: 10px 14px 14px; }
[data-atl="card"] [data-atl="card-actions"] { display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 0; }
[data-atl="card"] [data-atl="open-receipt-button"],
[data-atl="card"] [data-atl="verdict-line-open"] {
  height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}
[data-atl="card"] [data-atl="open-receipt-button"]:hover,
[data-atl="card"] [data-atl="verdict-line-open"]:hover { background: var(--dsw-alias-bg-layer-2); }
[data-atl="card"] [data-atl="recheck-button"] {
  height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: 9px;
  background: var(--dsw-alias-label-primary);
  color: var(--dsw-alias-bg-layer-1);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
[data-atl="card"] [data-atl="recheck-button"]:hover:not(:disabled) { filter: brightness(1.05); }
[data-atl="card"] [data-atl="recheck-button"]:disabled { opacity: .55; cursor: default; }
@container (max-width: 430px) {
  [data-atl="card"] [data-atl="card-header"] { grid-template-columns: minmax(0, 1fr); gap: 10px; padding: 16px 14px 10px; }
  [data-atl="card-side"] { grid-column: 1; grid-row: 2; flex-direction: row; align-items: center; justify-content: space-between; gap: 10px; }
  [data-atl="card"] [data-atl="evidence-row"] {
    grid-template-columns: 12px minmax(0, 1fr) 12px;
    grid-template-areas: "g c ch" "g a ch";
    height: auto;
    padding: 10px;
    row-gap: 2px;
  }
  [data-atl="card"] [data-atl="evidence-list"]::before { display: none; }
  [data-atl="card"] [data-atl="evidence-glyph"] { grid-area: g; }
  [data-atl="card"] [data-atl="evidence-question"] { grid-area: c; }
  [data-atl="card"] [data-atl="evidence-answer"] { grid-area: a; }
  [data-atl="card"] [data-atl="evidence-chip"] { display: none; }
  [data-atl="card"] [data-atl="evidence-chevron"] { grid-area: ch; }
  [data-atl="card"] [data-atl="evidence-detail"] { padding-left: 24px; }
  [data-atl="card"] [data-atl="card-footer"] { padding: 8px 10px 12px; }
}
/* Softer trust-tab sections: no dashboard boxes, no heavy earned fill. */
[data-atl="ladder-row"] { height: 26px; padding: 0 2px; border-radius: 0; background: none; }
[data-atl="ladder-row"][data-state="earned"] { background: none; color: var(--dsw-alias-label-primary); }
[data-atl="ladder-row"][data-state="earned"] [data-atl="ladder-name"]::before {
  content: "";
  display: inline-block;
  width: 4px;
  height: 4px;
  margin-inline-end: 7px;
  border-radius: 50%;
  background: var(--dsw-alias-state-done-primary);
  vertical-align: 2px;
}
[data-atl="ladder-name"] { font-size: 12.5px; }
[data-atl="ladder-meta"] { font-size: 11px; }
[data-atl="receipt-row"] { height: 30px; border-radius: 6px; }
[data-atl="receipt-row"]:hover { background: var(--dsw-alias-bg-layer-2); }
[data-atl="trust-tab"] h3 { font-size: 11px; font-weight: 500; letter-spacing: 0.02em; color: var(--dsw-alias-label-tertiary); }

/* ------------------------------------------------------------------------- */
/* Native ATL: one card, three strips                                        */
/* ------------------------------------------------------------------------- */
[data-atl="card"][data-atl-scope], [data-atl="trust-tab"] {
  --atl: var(--dsw-alias-state-done-primary);
  --atb: color-mix(in srgb, var(--atl) 9%, transparent);
  --amb: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 74%, var(--dsw-alias-label-primary));
  --ambf: var(--dsw-alias-state-warn-primary);
  --amb-bg: color-mix(in srgb, var(--ambf) 11%, transparent);
  --rose: var(--dsw-alias-state-error-primary);
  --rose-bg: color-mix(in srgb, var(--rose) 7%, transparent);
  --sf: var(--dsw-alias-bg-layer-1);
  --sf2: var(--dsw-alias-bg-layer-2);
  --bd: var(--dsw-alias-border-l1);
  --tx: var(--dsw-alias-label-primary);
  --t2: var(--dsw-alias-label-secondary);
  --cp: var(--dsw-alias-label-tertiary);
  --on: var(--dsw-alias-bg-layer-1);
  --sh: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent), 0 10px 30px color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);
}
[data-atl="card"][data-atl-scope] {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 20px;
  border: 1px solid var(--bd);
  border-radius: 16px;
  background: var(--sf);
  box-shadow: var(--sh);
  container-type: inline-size;
  animation: atl-settle 200ms cubic-bezier(.22,1,.36,1);
}
[data-atl="card"][data-atl-scope] [data-atl="card-header"] {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) auto;
  gap: 14px;
  align-items: start;
  padding: 0;
}
[data-atl="card"][data-atl-scope] [data-atl="card-summary"] { display: block; grid-column: 2; grid-row: 1; min-width: 0; }
[data-atl="card"][data-atl-scope] [data-atl="mark"] { width: 32px; height: 32px; border-radius: 9px; background: var(--atl); color: var(--on); font: 600 15px/1 inherit; display: grid; place-items: center; grid-column: 1; grid-row: 1; }
[data-atl="card"][data-atl-scope] [data-atl="card-title"] {
  display: block;
  -webkit-line-clamp: unset;
  overflow: visible;
  margin: 0;
  font-size: 17px;
  line-height: 1.3;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--tx);
}
[data-atl="card"][data-atl-scope] [data-atl="card-sub"] {
  margin: 2px 0 0;
  overflow: visible;
  white-space: normal;
  font-size: 13.5px;
  line-height: 1.45;
  color: var(--t2);
}
[data-atl="card"][data-atl-scope] [data-atl="card-actions"] { display: flex; align-items: flex-start; gap: 8px; padding: 0; grid-column: 3; grid-row: 1; }
[data-atl="card"][data-atl-scope] [data-atl="verdict-line-open"],
[data-atl="card"][data-atl-scope] [data-atl="open-receipt-button"],
[data-atl="trust-tab"] [data-atl="open-receipt-button"] {
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--bd);
  border-radius: 10px;
  background: var(--sf);
  color: var(--tx);
  font: 500 13.5px/1 inherit;
  cursor: pointer;
}
[data-atl="card"][data-atl-scope] [data-atl="recheck-button"],
[data-atl="trust-tab"] [data-atl="recheck-button"] {
  height: 36px;
  padding: 0 14px;
  border: 0;
  border-radius: 10px;
  background: var(--tx);
  color: var(--sf);
  font: 600 13.5px/1 inherit;
  cursor: pointer;
}
[data-atl="card"][data-atl-scope] [data-atl="recheck-button"]:disabled { opacity: .55; cursor: default; }
[data-atl="card-rows"] { display: flex; flex-direction: column; gap: 14px; }
[data-atl="card-line"] { display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 14px; align-items: start; }
[data-atl="card-line-label"] { padding-top: 9px; font-size: 12.5px; color: var(--cp); }
[data-atl="rung-track"] { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 6px 4px; padding-top: 9px; }
[data-atl="rung-seg"] { display: block; height: 8px; border-radius: 3px; border: 1px solid var(--bd); background: var(--sf2); }
[data-atl="rung-seg"][data-state="earned"] { background: var(--atl); border-color: var(--atl); }
[data-atl="rung-seg"][data-state="next"] { background: var(--amb-bg); border: 1.5px solid var(--ambf); }
[data-atl="rung-seg"][data-state="capped"] {
  background: repeating-linear-gradient(135deg, var(--atl) 0 2px, transparent 2px 5px);
  border-color: var(--atl);
}
[data-atl="rung-earned"], [data-atl="rung-next"] { grid-row: 2; font-size: 12.5px; font-weight: 500; white-space: nowrap; }
[data-atl="rung-earned"] { justify-self: end; color: var(--atl); }
[data-atl="rung-next"] { justify-self: start; color: var(--amb); }
[data-atl="proof-track"] { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; }
[data-atl="proof-cell"] {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  padding: 10px;
  border: 0;
  border-radius: 10px;
  background: var(--sf2);
  color: var(--tx);
  font: inherit;
  font-size: 13px;
  text-align: start;
  cursor: pointer;
}
[data-atl="proof-cell"]:focus-visible { outline: 2px solid var(--atl); outline-offset: 2px; }
[data-atl="proof-label"] { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-atl="proof-method"] {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  color: var(--cp);
}
[data-atl="proof-cell"][data-state="missing"] { background: var(--amb-bg); outline: 1.5px dashed var(--ambf); outline-offset: -1.5px; }
[data-atl="proof-cell"][data-state="stale"] { background: var(--amb-bg); outline: 1.5px solid var(--ambf); outline-offset: -1.5px; }
[data-atl="proof-cell"][data-state="failed"] { background: var(--rose-bg); outline: 1.5px solid var(--rose); outline-offset: -1.5px; }
[data-atl="proof-cell"][data-state="missing"] [data-atl="proof-method"],
[data-atl="proof-cell"][data-state="stale"] [data-atl="proof-method"] { color: var(--amb); }
[data-atl="proof-cell"][data-state="failed"] [data-atl="proof-method"] { color: var(--rose); }
[data-atl="valid-track"] { display: flex; align-items: center; gap: 14px; padding-top: 4px; min-width: 0; }
[data-atl="valid-ticks"] { display: flex; gap: 3px; flex: 0 1 160px; }
[data-atl="valid-tick"] { flex: 1 1 0; height: 6px; border-radius: 2px; border: 1px solid var(--bd); background: var(--sf2); }
[data-atl="valid-tick"][data-on="1"] { background: var(--atl); border-color: var(--atl); }
[data-atl="valid-track"][data-state="warn"] [data-atl="valid-tick"][data-on="1"] { background: var(--ambf); border-color: var(--ambf); }
[data-atl="valid-track"][data-state="void"] [data-atl="valid-ticks"] { height: 0; border-top: 2px dotted var(--rose); align-self: center; }
[data-atl="valid-track"][data-state="void"] [data-atl="valid-tick"] { display: none; }
[data-atl="valid-text"] { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; color: var(--t2); }
[data-atl="card"] [data-atl="evidence-detail"] { display: block; margin: 0 0 8px; }
[data-atl="trust-tab"] { display: flex; flex-direction: column; gap: 20px; padding: 20px 24px; container-type: inline-size; }
[data-atl="trust-head"] { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
[data-atl="trust-title"] { font-size: 17px; font-weight: 600; color: var(--tx); }
[data-atl="trust-sub"] { font-size: 12.5px; color: var(--cp); }
[data-atl="trust-block"] { display: flex; flex-direction: column; gap: 8px; }
[data-atl="trust-statement"] { font-size: 14px; font-weight: 600; color: var(--tx); }
[data-atl="trust-tab"] [data-atl="rung-track"] { padding-top: 0; }
[data-atl="ladder"] { display: flex; flex-direction: column; gap: 4px; margin-top: 2px; }
[data-atl="ladder-row"] { display: flex; gap: 10px; align-items: center; height: auto; padding: 7px 10px; border-radius: 8px; background: none; color: var(--cp); font-size: 13.5px; }
[data-atl="ladder-row"] b { font-weight: 600; }
[data-atl="ladder-row"][data-state="next"] { outline: 1.5px solid var(--ambf); background: var(--amb-bg); color: var(--amb); }
[data-atl="ladder-row"][data-state="earned"] { background: var(--atb); color: var(--atl); }
[data-atl="ladder-row"] [data-atl="ladder-meta"] { margin-inline-start: auto; font-size: 12.5px; }
[data-atl="ladder-more"] { align-self: flex-start; padding: 4px 2px; border: 0; background: none; color: var(--cp); font: inherit; font-size: 12.5px; cursor: pointer; }
[data-atl="trust-why"] { font-size: 12.5px; color: var(--cp); }
[data-atl="trust-section-head"] { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
[data-atl="trust-section-title"] { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 600; color: var(--tx); }
[data-atl="receipt-meta"] { margin-bottom: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; color: var(--cp); }
[data-atl="receipt-item"] { border-top: 1px solid var(--bd); }
[data-atl="receipt-item"] [data-atl="evidence-row"] {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) auto 14px;
  gap: 10px;
  align-items: center;
  width: 100%;
  height: auto;
  padding: 9px 0;
  border: 0;
  background: none;
  color: var(--tx);
  font: inherit;
  font-size: 13.5px;
  text-align: start;
  cursor: pointer;
}
[data-atl="receipt-item"] [data-atl="evidence-question"] { font-weight: 400; white-space: normal; }
[data-atl="receipt-item"] [data-atl="evidence-chip"] {
  justify-self: end;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 8px;
  border: 0;
  border-radius: 6px;
  background: var(--sf2);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  color: var(--cp);
}
[data-atl="receipt-item"][data-open="1"] [data-atl="evidence-row"] { border-top-color: transparent; }
[data-atl="receipt-item"] [data-atl="evidence-detail"] {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 4px 0 8px;
  padding: 12px 14px;
  border: 1.5px dashed var(--ambf);
  border-radius: 12px;
  background: var(--amb-bg);
  box-shadow: none;
}
[data-atl="receipt-item"][data-status="ok"] [data-atl="evidence-detail"],
[data-atl="receipt-item"][data-status="verified"] [data-atl="evidence-detail"] {
  border: 1px solid var(--bd);
  background: var(--sf2);
}
[data-atl="receipt-item"] [data-atl="evidence-answer-full"] { margin: 0; font-size: 13px; line-height: 1.5; color: var(--tx); }
[data-atl="receipt-run"] { display: flex; align-items: center; gap: 10px; }
[data-atl="receipt-run"] code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; color: var(--amb); }
[data-atl="run-it"] { height: 30px; padding: 0 12px; border: 1px solid var(--bd); border-radius: 9px; background: var(--sf); color: var(--tx); font: 500 12.5px/1 inherit; cursor: pointer; }
[data-atl="receipt-row"] { display: grid; grid-template-columns: 96px minmax(0, 1fr) auto; gap: 10px; align-items: center; height: auto; padding: 7px 0; border-top: 1px solid var(--bd); color: var(--tx); font-size: 13.5px; }
[data-atl="receipt-id"] { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; color: var(--cp); }
[data-atl="receipt-dots"] { display: flex; gap: 6px; }
[data-atl="receipt-dot"] { width: 14px; height: 14px; border-radius: 50%; border: 1.5px dashed var(--ambf); background: transparent; }
[data-atl="receipt-dot"][data-on="1"] { border: 1.5px solid var(--atl); background: var(--atl); }
[data-atl="receipt-row"] [data-atl="receipt-meta"] { margin: 0; font-size: 12.5px; color: var(--cp); }
@container (max-width: 430px) {
  [data-atl="card"][data-atl-scope] { padding: 14px; gap: 14px; }
  [data-atl="card"][data-atl-scope] [data-atl="card-header"] { grid-template-columns: 32px minmax(0, 1fr); }
  [data-atl="card"][data-atl-scope] [data-atl="card-actions"] { grid-column: 1 / -1; grid-row: 2; justify-content: flex-end; }
  [data-atl="card"][data-atl-scope] [data-atl="card-title"] { font-size: 15.5px; }
  [data-atl="card-line"] { grid-template-columns: 44px minmax(0, 1fr); gap: 10px; }
  [data-atl="card-line-label"] { padding-top: 8px; font-size: 11.5px; }
  [data-atl="proof-cell"] { padding: 7px; gap: 6px; font-size: 10.5px; }
  [data-atl="proof-method"] { display: none; }
  [data-atl="proof-label"] { white-space: nowrap; overflow: visible; text-overflow: clip; letter-spacing: -0.01em; line-height: 1.2; }
  [data-atl="rung-earned"], [data-atl="rung-next"] { font-size: 10.5px; }
  [data-atl="valid-ticks"] { flex-basis: 110px; }
  [data-atl="valid-text"] { font-size: 11.5px; }
  [data-atl="trust-tab"] { padding: 14px; gap: 16px; }
  [data-atl="trust-tab"] [data-atl="receipt-item"] [data-atl="evidence-chip"] { display: none; }
  [data-atl="trust-tab"] [data-atl="evidence-row"] { grid-template-columns: 20px minmax(0, 1fr) 14px; }
}
[data-atl="chip-rung"] { display: inline-flex; gap: 2px; margin-inline-end: 6px; }
[data-atl="chip-rung"] i { width: 4px; height: 8px; border-radius: 1.5px; background: var(--dsw-alias-border-l2); }
[data-atl="chip-rung"] i[data-on="1"] { background: var(--dsw-alias-state-done-primary); }
[data-atl="chip-rung"] i[data-on="next"] { background: transparent; border: 1px solid var(--dsw-alias-state-warn-primary); }
/* Browser surfaces belong to the system too. */
[data-atl] ::selection { background: color-mix(in srgb, var(--dsw-alias-state-done-primary) 30%, transparent); color: var(--dsw-alias-label-primary); }
[data-atl] textarea,
[data-atl] input { caret-color: var(--dsw-alias-state-done-primary); }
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
