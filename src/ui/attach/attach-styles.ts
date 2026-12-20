// The attach dialog's own stylesheet (documentation/specs/phase-3-technical.md AD-16), as a string the entry puts
// in one <style> element at start. It lives here, not in styles.css (the rail's), because the dialog is a separate
// window, and not in a .css file because the build copies only the entry's html and script. The kit does the same
// for its own styles (`ensureStyle`).
//
// Native fidelity, as everywhere: every colour, the type face and the radius come from the host theme (`--oc-*`,
// written by applyHostReady on each `ready`) and the kit's `.oc-sdk-*` controls. No palette or face of our own.
// Type is in rem against the host root (0.875rem = the kit's body size). Spacing is --dc-s1..6 (4 to 32 px).

export const ATTACH_CSS = `
.dc-attach {
  --dc-s1: 4px;
  --dc-s2: 8px;
  --dc-s3: 12px;
  --dc-s4: 16px;
  --dc-s5: 24px;
  --dc-s6: 32px;
  --dc-r: calc(var(--oc-radius, 9px) - 2px);
  --dc-r-lg: var(--oc-radius, 9px);
  --dc-hair: color-mix(in srgb, var(--oc-border) 70%, transparent);
  --dc-ring: 0 0 0 2px color-mix(in srgb, var(--oc-primary) 55%, transparent);
  --dc-error-text: color-mix(in srgb, var(--oc-error-text) 75%, var(--oc-fg));
  --dc-success-text: color-mix(in srgb, var(--oc-success-text) 75%, var(--oc-fg));
  --dc-warning-text: color-mix(in srgb, var(--oc-warning-text) 75%, var(--oc-fg));
  --at-touch: calc(var(--dc-s4) * 2 + var(--dc-s3));
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  font-size: 0.875rem;
  line-height: 1.45;
  background: var(--oc-bg);
  color: var(--oc-fg);
}
html,
body {
  margin: 0;
  height: 100%;
  background: var(--oc-bg);
  color: var(--oc-fg);
  font-family: var(--oc-font);
}
#root {
  height: 100%;
}
[hidden] {
  display: none !important;
}
*,
*::before,
*::after {
  box-sizing: border-box;
}
.dc-attach :where(p, h1, h2, ul) {
  margin: 0;
  padding: 0;
}
.dc-attach button {
  font: inherit;
  color: inherit;
}
.dc-attach .oc-sdk[data-tone='error'],
.dc-attach .oc-sdk [data-tone='error'] {
  --oc-sdk-tone-text: var(--dc-error-text);
}
.dc-attach .oc-sdk[data-tone='warning'],
.dc-attach .oc-sdk [data-tone='warning'] {
  --oc-sdk-tone-text: var(--dc-warning-text);
}
.dc-attach .oc-sdk[data-tone='success'],
.dc-attach .oc-sdk [data-tone='success'] {
  --oc-sdk-tone-text: var(--dc-success-text);
}

/* One filled primary per view, as in the rail (styles.css): the kit's own default variant is only a tint. */
.dc-attach .oc-sdk-btn[data-emphasis='primary'] {
  background: var(--oc-primary);
  background-image: none;
  color: var(--oc-primary-fg);
  border-color: var(--oc-primary);
}
.dc-attach .oc-sdk-btn[data-emphasis='primary']:hover:not(:disabled) {
  background: color-mix(in srgb, var(--oc-primary) 88%, var(--oc-fg));
}
.dc-attach .oc-sdk-btn[data-emphasis='primary']:active:not(:disabled) {
  background: color-mix(in srgb, var(--oc-primary) 80%, var(--oc-fg));
}
.dc-attach .oc-sdk-btn[data-emphasis='primary'] .oc-sdk-spinner-ring {
  border-color: color-mix(in srgb, currentColor 30%, transparent);
  border-top-color: currentColor;
}
.dc-attach .oc-sdk-btn:focus-visible,
.dc-attach .at-icon-btn:focus-visible,
.dc-attach .at-drop:focus-within,
.dc-attach .oc-sdk-input:focus-visible {
  outline: none;
  box-shadow: var(--dc-ring);
}
.dc-attach .oc-sdk-btn[data-emphasis='primary']:focus-visible {
  box-shadow: 0 0 0 2px var(--oc-bg), 0 0 0 4px color-mix(in srgb, var(--oc-primary) 55%, transparent);
}
.dc-attach .oc-sdk-btn .dc-btn-label {
  min-width: 0;
}
.dc-attach .oc-sdk-btn .dc-icon {
  flex: none;
}

/* ------------------------------------------------------------------ frame */

.at-head {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: var(--dc-s1);
  padding: var(--dc-s5) var(--dc-s5) var(--dc-s3);
}
.at-title {
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1.3;
}
.at-lede {
  color: var(--oc-muted);
  max-width: 62ch;
}
.at-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--dc-s5);
  padding: var(--dc-s2) var(--dc-s5) var(--dc-s5);
}
.at-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--dc-s2) var(--dc-s3);
  padding: var(--dc-s3) var(--dc-s5) calc(var(--dc-s3) + var(--dc-inset-bottom, 0px));
  border-top: 1px solid var(--dc-hair);
  background: var(--oc-bg);
}
.at-hint {
  flex: 1 1 12rem;
  min-width: 0;
  color: var(--oc-muted);
  font-size: 0.8125rem;
}
.at-hint[data-tone='error'] {
  color: var(--dc-error-text);
}
.at-foot-actions {
  display: flex;
  align-items: center;
  gap: var(--dc-s2);
}
.at-section {
  display: flex;
  flex-direction: column;
  gap: var(--dc-s2);
  min-width: 0;
}
.at-label {
  font-weight: 600;
  font-size: 0.8125rem;
}
.at-muted {
  color: var(--oc-muted);
}
.at-help {
  color: var(--oc-muted);
  font-size: 0.8125rem;
}

/* ------------------------------------------------------------------ design picker */

.at-chosen {
  display: flex;
  align-items: center;
  gap: var(--dc-s3);
  min-height: calc(var(--dc-s6) + var(--dc-s4));
  padding: var(--dc-s2) var(--dc-s2) var(--dc-s2) var(--dc-s3);
  border: 1px solid var(--oc-border);
  border-radius: var(--dc-r);
  background: var(--oc-subtle);
}
.at-kind {
  flex: none;
  color: var(--oc-muted);
  display: inline-flex;
}
.at-who {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.at-name {
  font-weight: 500;
  overflow-wrap: anywhere;
}
.at-sub {
  color: var(--oc-muted);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.at-here {
  flex: none;
  font-size: 0.75rem;
  padding: 0 var(--dc-s2);
  border: 1px solid var(--dc-hair);
  border-radius: 999px;
  color: var(--oc-muted);
  white-space: nowrap;
}
.at-used {
  color: var(--oc-muted);
  font-size: 0.8125rem;
}
.at-picker {
  display: flex;
  flex-direction: column;
  gap: var(--dc-s2);
}
.at-list {
  display: flex;
  flex-direction: column;
  max-height: 14rem;
  overflow-y: auto;
  border: 1px solid var(--oc-border);
  border-radius: var(--dc-r);
}
.at-list-row {
  position: relative;
  display: flex;
  width: 100%;
  margin: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  align-items: center;
  gap: var(--dc-s3);
  min-height: calc(var(--dc-s6) + var(--dc-s2));
  padding: var(--dc-s2) var(--dc-s3);
  cursor: pointer;
}
.at-list-row + .at-list-row {
  border-top: 1px solid var(--dc-hair);
}
.at-list-row:hover {
  background: var(--oc-hover);
}
.at-list-row[aria-selected='true'] {
  background: var(--oc-selection);
}
.at-list-row:focus-visible {
  outline: none;
  box-shadow: inset var(--dc-ring);
}
.at-skel {
  display: flex;
  flex-direction: column;
  gap: var(--dc-s2);
}
.at-skel-row {
  height: calc(var(--dc-s6) + var(--dc-s2));
  border-radius: var(--dc-r);
  background: var(--oc-subtle);
  animation: at-pulse 1.4s ease-in-out infinite;
}
@keyframes at-pulse {
  50% {
    opacity: 0.5;
  }
}
.at-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--dc-s2);
  padding: var(--dc-s4);
  border: 1px solid var(--dc-hair);
  border-radius: var(--dc-r);
  background: var(--oc-subtle);
}
.at-empty-title {
  font-weight: 600;
}
.at-none {
  padding: var(--dc-s4) var(--dc-s3);
  display: flex;
  align-items: center;
  gap: var(--dc-s3);
  flex-wrap: wrap;
  color: var(--oc-muted);
}

/* ------------------------------------------------------------------ files */

.at-drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--dc-s2);
  padding: var(--dc-s5) var(--dc-s4);
  border: 1px dashed var(--oc-border);
  border-radius: var(--dc-r-lg);
  text-align: center;
  transition: background-color 120ms ease, border-color 120ms ease;
}
.at-drop[data-over='true'] {
  border-color: var(--oc-primary);
  background: color-mix(in srgb, var(--oc-primary) 8%, transparent);
}
.at-drop[data-disabled='true'] {
  opacity: 0.6;
}
.at-drop-title {
  font-weight: 500;
}
.at-drop-row {
  display: flex;
  align-items: center;
  gap: var(--dc-s2);
  flex-wrap: wrap;
  justify-content: center;
}
.at-files {
  display: flex;
  flex-direction: column;
  list-style: none;
  border: 1px solid var(--oc-border);
  border-radius: var(--dc-r);
}
.at-file {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--dc-s3);
  min-height: calc(var(--dc-s6) + var(--dc-s2));
  padding: var(--dc-s2) var(--dc-s2) var(--dc-s2) var(--dc-s3);
}
.at-file + .at-file {
  border-top: 1px solid var(--dc-hair);
}
.at-file-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.at-file-name {
  font-weight: 500;
  overflow-wrap: anywhere;
}
.at-file-meta {
  display: flex;
  align-items: flex-start;
  gap: var(--dc-s1);
  color: var(--oc-muted);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.at-file-meta .dc-icon {
  margin-top: 2px;
}
.at-file[data-state='refused'] .at-file-meta,
.at-file[data-state='failed'] .at-file-meta {
  color: var(--dc-error-text);
}
.at-file[data-state='added'] .at-file-meta {
  color: var(--dc-success-text);
}
.at-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(var(--dc-s5) + var(--dc-s2));
  height: calc(var(--dc-s5) + var(--dc-s2));
  padding: 0;
  border: 0;
  border-radius: var(--dc-r);
  background: transparent;
  color: var(--oc-muted);
  cursor: pointer;
}
.at-icon-btn:hover:not(:disabled) {
  background: var(--oc-hover);
  color: var(--oc-fg);
}
.at-icon-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

/* ------------------------------------------------------------------ note */

.at-note {
  width: 100%;
  min-height: calc(var(--dc-s6) * 2);
  padding: var(--dc-s2) var(--dc-s3);
  font: inherit;
  line-height: 1.45;
  resize: vertical;
}
.at-count {
  align-self: flex-end;
  color: var(--oc-muted);
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
}
.at-count[data-near='true'] {
  color: var(--dc-warning-text);
}

/* ------------------------------------------------------------------ result, chip views, notices */

.at-result {
  display: flex;
  flex-direction: column;
  gap: var(--dc-s3);
}
.at-reflist {
  display: flex;
  flex-direction: column;
  list-style: none;
  border: 1px solid var(--oc-border);
  border-radius: var(--dc-r);
}
.at-ref {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: var(--dc-s3);
  padding: var(--dc-s2) var(--dc-s3);
}
.at-ref + .at-ref {
  border-top: 1px solid var(--dc-hair);
}
.at-ref .at-kind {
  padding-top: 2px;
}
.at-ref-note {
  color: var(--oc-muted);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.at-banner {
  min-width: 0;
}
.at-spin {
  display: flex;
  align-items: center;
  gap: var(--dc-s2);
  color: var(--oc-muted);
}

/* ------------------------------------------------------------------ phone and touch */

[data-dc-pointer='coarse'] .dc-attach :is(.oc-sdk-btn, .at-list-row, .at-file) {
  min-height: var(--at-touch);
}
[data-dc-pointer='coarse'] .dc-attach .at-icon-btn {
  width: var(--at-touch);
  height: var(--at-touch);
}
[data-dc-pointer='coarse'] .dc-attach .oc-sdk-input {
  min-height: var(--at-touch);
}
@container (max-width: 30rem) {
  .at-head {
    padding: var(--dc-s4) var(--dc-s4) var(--dc-s2);
  }
  .at-body {
    padding: var(--dc-s2) var(--dc-s4) var(--dc-s4);
    gap: var(--dc-s4);
  }
  .at-foot {
    flex-direction: column;
    align-items: stretch;
    padding: var(--dc-s3) var(--dc-s4) calc(var(--dc-s3) + var(--dc-inset-bottom, 0px));
  }
  .at-hint {
    flex: none;
  }
  .at-foot-actions {
    flex-direction: column-reverse;
    align-items: stretch;
  }
  .at-foot-actions .oc-sdk-btn {
    justify-content: center;
    min-height: var(--at-touch);
  }
  .at-drop {
    padding: var(--dc-s4) var(--dc-s3);
  }
}
@media (prefers-reduced-motion: reduce) {
  .at-skel-row {
    animation: none;
  }
  .at-drop {
    transition: none;
  }
}
`;
