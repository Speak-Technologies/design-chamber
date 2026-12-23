"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/ui/theme.js
  var TOKEN_VARS = [
    ["--oc-bg", "background"],
    ["--oc-elevated", "elevated"],
    ["--oc-fg", "foreground"],
    ["--oc-muted", "muted"],
    ["--oc-subtle", "subtle"],
    ["--oc-border", "border"],
    ["--oc-hover", "hover"],
    ["--oc-selection", "selection"],
    ["--oc-focus", "focus"],
    ["--oc-primary", "primary"],
    ["--oc-muted-surface", "mutedSurface"],
    ["--oc-elevated-fg", "elevatedForeground"],
    ["--oc-active", "active"],
    ["--oc-selection-fg", "selectionForeground"],
    ["--oc-primary-fg", "primaryForeground"],
    ["--oc-primary-text", "primaryText"],
    ["--oc-success-text", "successText"],
    ["--oc-warning-text", "warningText"],
    ["--oc-error-text", "errorText"],
    ["--oc-info-text", "infoText"],
    ["--oc-success", "success"],
    ["--oc-warning", "warning"],
    ["--oc-error", "error"],
    ["--oc-info", "info"],
    ["--oc-font", "font"],
    ["--oc-mono", "mono"],
    ["--oc-radius", "radius"],
    ["--surface-background", "background"],
    ["--surface-elevated", "elevated"],
    ["--surface-foreground", "foreground"],
    ["--surface-muted-foreground", "muted"],
    ["--surface-subtle", "subtle"],
    ["--interactive-border", "border"],
    ["--interactive-hover", "hover"],
    ["--interactive-selection", "selection"],
    ["--interactive-focus-ring", "focus"],
    ["--primary", "primary"],
    ["--surface-muted", "mutedSurface"],
    ["--surface-elevated-foreground", "elevatedForeground"],
    ["--interactive-active", "active"],
    ["--interactive-selection-foreground", "selectionForeground"],
    ["--primary-foreground", "primaryForeground"],
    ["--primary-text", "primaryText"],
    ["--success-text", "successText"],
    ["--warning-text", "warningText"],
    ["--error-text", "errorText"],
    ["--info-text", "infoText"],
    ["--status-success", "success"],
    ["--status-warning", "warning"],
    ["--status-error", "error"],
    ["--status-info", "info"],
    ["--font-sans", "font"],
    ["--font-mono", "mono"],
    ["--radius", "radius"]
  ];
  var SYNTAX_TOKEN_VARS = [
    ["--oc-syntax-keyword", "--syntax-keyword", "syntaxKeyword"],
    ["--oc-syntax-string", "--syntax-string", "syntaxString"],
    ["--oc-syntax-number", "--syntax-number", "syntaxNumber"],
    ["--oc-syntax-function", "--syntax-function", "syntaxFunction"],
    ["--oc-syntax-type", "--syntax-type", "syntaxType"],
    ["--oc-syntax-comment", "--syntax-comment", "syntaxComment"],
    ["--oc-syntax-variable", "--syntax-variable", "syntaxVariable"],
    ["--oc-syntax-operator", "--syntax-operator", "syntaxOperator"]
  ];
  var applyHostTheme = (theme, root2) => {
    root2.style.colorScheme = theme.mode;
    for (const [name, key] of TOKEN_VARS) {
      root2.style.setProperty(name, theme.tokens[key]);
    }
    for (const [alias, hostName, key] of SYNTAX_TOKEN_VARS) {
      const value = theme.tokens[key] ?? "";
      root2.style.setProperty(alias, value);
      root2.style.setProperty(hostName, value);
    }
    root2.style.setProperty("font-family", theme.tokens.font);
    root2.style.setProperty("font-size", theme.tokens.fontSize ?? "0.875rem");
    root2.style.setProperty("line-height", "1.45");
    root2.style.setProperty("color", theme.tokens.foreground);
  };
  var applyHostReady = (ctx, root2) => {
    applyHostTheme(ctx.theme, root2);
    if (root2.dataset) {
      root2.dataset.ocSurface = ctx.surface;
      root2.dataset.ocTheme = ctx.theme.mode;
    }
  };

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/scrollbar-style.js
  var GUEST_SCROLLING_ATTRIBUTE = "data-oc-scrolling";
  var GUEST_SCROLLBAR_CSS = `
:root {
  /* Quiet at rest like the app's own thumbs; hover gives a clear grab target. */
  --oc-scrollbar-thumb: color-mix(in srgb, var(--oc-muted, currentColor) 18%, transparent);
  --oc-scrollbar-thumb-hover: color-mix(in srgb, var(--oc-muted, currentColor) 36%, transparent);
  scrollbar-gutter: stable;
}
* {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:hover, [${GUEST_SCROLLING_ATTRIBUTE}] {
  scrollbar-color: var(--oc-scrollbar-thumb) transparent;
}
/* Chromium's standard scrollbar properties otherwise override its pseudo-elements. */
@supports selector(::-webkit-scrollbar) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-width: auto; scrollbar-color: auto; }
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    min-width: 24px;
    min-height: 24px;
  }
  :hover::-webkit-scrollbar-thumb, [${GUEST_SCROLLING_ATTRIBUTE}]::-webkit-scrollbar-thumb { background: var(--oc-scrollbar-thumb); }
  ::-webkit-scrollbar-thumb:hover { background: var(--oc-scrollbar-thumb-hover); }
  ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
}
@media (forced-colors: active) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-color: auto; }
  ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover { background: CanvasText; }
}
`;
  function installGuestScrollbarActivity(doc) {
    const root2 = doc.documentElement;
    if (root2.hasAttribute("data-oc-scrollbar-activity"))
      return;
    root2.setAttribute("data-oc-scrollbar-activity", "");
    const timers = /* @__PURE__ */ new WeakMap();
    doc.addEventListener("scroll", (event) => {
      const target = event.target === doc ? root2 : event.target;
      if (!(target instanceof Element))
        return;
      if (!target.hasAttribute("data-oc-scrolling"))
        target.setAttribute("data-oc-scrolling", "");
      const pending = timers.get(target);
      if (pending !== void 0)
        clearTimeout(pending);
      timers.set(target, setTimeout(() => {
        timers.delete(target);
        target.removeAttribute("data-oc-scrolling");
      }, 1e3));
    }, { capture: true, passive: true });
  }
  var GUEST_SCROLLBAR_SCRIPT = `(${installGuestScrollbarActivity.toString()})(document);`;

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/ui/style.js
  var OC_ALIAS = {
    "surface-background": "bg",
    "surface-elevated": "elevated",
    "surface-elevated-foreground": "elevated-fg",
    "surface-foreground": "fg",
    "surface-muted-foreground": "muted",
    "surface-muted": "muted-surface",
    "surface-subtle": "subtle",
    "interactive-border": "border",
    "interactive-hover": "hover",
    "interactive-active": "active",
    "interactive-selection": "selection",
    "interactive-selection-foreground": "selection-fg",
    "interactive-focus-ring": "focus",
    "primary": "primary",
    "primary-foreground": "primary-fg",
    "primary-text": "primary-text",
    "success-text": "success-text",
    "warning-text": "warning-text",
    "error-text": "error-text",
    "info-text": "info-text",
    "status-success": "success",
    "status-warning": "warning",
    "status-error": "error",
    "status-info": "info",
    "font-sans": "font",
    "font-mono": "mono",
    "radius": "radius"
  };
  var v = (name, fallback) => `var(--${name}, var(--oc-${OC_ALIAS[name]}, ${fallback}))`;
  var bg = v("surface-background", "transparent");
  var elevated = v("surface-elevated", "transparent");
  var elevatedFg = v("surface-elevated-foreground", "inherit");
  var fg = v("surface-foreground", "inherit");
  var muted = v("surface-muted-foreground", "gray");
  var secondary = v("surface-muted", "transparent");
  var border = v("interactive-border", "currentColor");
  var hover = v("interactive-hover", "transparent");
  var active = v("interactive-active", "transparent");
  var selection = v("interactive-selection", "transparent");
  var selectionFg = v("interactive-selection-foreground", "inherit");
  var primary = v("primary", "currentColor");
  var primaryText = v("primary-text", "inherit");
  var errorText = v("error-text", "inherit");
  var font = v("font-sans", "inherit");
  var mono = v("font-mono", "monospace");
  var radius = v("radius", "9px");
  var controlRadius = `calc(${radius} - 2px)`;
  var smallRadius = `calc(${radius} - 4px)`;
  var mix = (color, pct, base = "transparent") => `color-mix(in srgb, ${color} ${pct}%, ${base})`;
  var focusFill = `background-image: linear-gradient(${hover}, ${hover});`;
  var field = (edge, width = "0.5px") => `box-shadow: inset 0 0 0 ${width} ${edge}, var(--oc-sdk-field-lift);`;
  var raised = "border-color: var(--oc-sdk-edge); box-shadow: var(--oc-sdk-raised-lift);";
  var litButton = "box-shadow: var(--oc-sdk-lit);";
  var darkLift = `inset 0 0.5px 0 0 ${mix(fg, 8)}, 0 1px 2px 0 rgb(0 0 0 / 0.4)`;
  var THEME_VARS = `
:root {
  --oc-sdk-edge: ${mix(fg, 16)};
  --oc-sdk-field-bg: ${elevated};
  --oc-sdk-raised-bg: ${bg};
  --oc-sdk-field-lift: inset 0 1px 2px 0 rgb(0 0 0 / 0.04);
  --oc-sdk-raised-lift: 0 1px 1.5px 0 rgb(0 0 0 / 0.08);
  --oc-sdk-lit: inset 0 1px 0 0 rgb(255 255 255 / 0.2), 0 1px 1.5px 0 rgb(0 0 0 / 0.1);
  --oc-sdk-float-edge: rgb(0 0 0 / 0.14);
  --oc-sdk-float: inset 0 1px 0 0 rgb(255 255 255 / 0.7), 0 1px 2px -0.5px rgb(0 0 0 / 0.06), 0 4px 8px -2px rgb(0 0 0 / 0.08), 0 12px 20px -4px rgb(0 0 0 / 0.06);
}
:root[data-oc-theme="dark"] {
  --oc-sdk-edge: ${mix(fg, 14)};
  --oc-sdk-field-bg: ${mix(bg, 50, elevated)};
  --oc-sdk-raised-bg: ${elevated};
  --oc-sdk-field-lift: ${darkLift};
  --oc-sdk-raised-lift: ${darkLift};
  --oc-sdk-lit: ${darkLift};
  --oc-sdk-float-edge: rgb(0 0 0 / 0.55);
  --oc-sdk-float: inset 0 1px 0 0 rgb(255 255 255 / 0.04), inset 0 0 0 0.5px rgb(255 255 255 / 0.08), 0 8px 16px 0 rgb(0 0 0 / 0.25), 0 4px 8px 0 rgb(0 0 0 / 0.25);
}`;
  var tone = (name) => {
    const color = v(`status-${name}`, "currentColor");
    return `
.oc-sdk[data-tone="${name}"], .oc-sdk [data-tone="${name}"] { --oc-sdk-tone: ${color}; --oc-sdk-tone-text: ${v(`${name}-text`, "inherit")}; }`;
  };
  var len = (px2) => `calc(${px2}rem / 14)`;
  var UI_SIZE_CSS = `
.oc-sdk { box-sizing: border-box; font-size: 0.875rem; line-height: 1.45; }
.oc-sdk *, .oc-sdk *::before, .oc-sdk *::after { box-sizing: border-box; }
/* :where() keeps the reset at zero specificity so every primitive class below overrides it. */
:where(.oc-sdk) :where(button, input, textarea), :where(button.oc-sdk, input.oc-sdk, textarea.oc-sdk) { font: inherit; color: inherit; margin: 0; }
:where(.oc-sdk) :where(button), :where(button.oc-sdk) { cursor: pointer; background: none; border: 0; padding: 0; }
.oc-sdk button:disabled, button.oc-sdk:disabled, .oc-sdk[aria-disabled="true"], .oc-sdk [aria-disabled="true"] { opacity: .5; pointer-events: none; }

.oc-sdk-btn { display: inline-flex; align-items: center; justify-content: center; gap: ${len(8)}; height: ${len(32)}; padding: 0 ${len(12)}; border: 1px solid transparent; font-size: 0.875rem; font-weight: 500; line-height: 1; white-space: nowrap; }
.oc-sdk-btn[data-size="sm"] { gap: ${len(6)}; height: ${len(28)}; padding: 0 ${len(10)}; font-size: 0.8125rem; }
.oc-sdk-btn[data-size="xs"] { gap: ${len(4)}; height: ${len(24)}; padding: 0 ${len(8)}; font-size: 0.75rem; }
.oc-sdk-btn[data-loading="true"] { opacity: .5; pointer-events: none; }
.oc-sdk-btn > .oc-sdk-spinner-ring { width: ${len(14)}; height: ${len(14)}; }

.oc-sdk-field { display: flex; flex-direction: column; gap: ${len(4)}; min-width: 0; }
.oc-sdk-field-label { font-size: 0.8125rem; font-weight: 500; }
.oc-sdk-field-note { font-size: 0.75rem; }
.oc-sdk-input { display: block; width: 100%; min-width: 0; height: ${len(32)}; padding: 0 ${len(10)}; border: 0; font-size: 0.875rem; line-height: 1.45; appearance: none; }
textarea.oc-sdk-input { height: auto; padding: ${len(8)} ${len(10)}; resize: vertical; }

.oc-sdk-search { position: relative; min-width: 0; }
.oc-sdk-search .oc-sdk-input { padding-left: ${len(34)}; padding-right: ${len(34)}; }
.oc-sdk-search-icon { position: absolute; left: ${len(11)}; top: 50%; transform: translateY(-50%); pointer-events: none; }
.oc-sdk-search-clear { position: absolute; right: ${len(6)}; top: 50%; transform: translateY(-50%); display: none; align-items: center; justify-content: center; width: ${len(24)}; height: ${len(24)}; }
.oc-sdk-search[data-active="true"] .oc-sdk-search-clear { display: inline-flex; }

.oc-sdk-select { position: relative; display: flex; flex-direction: column; gap: ${len(4)}; min-width: 0; }
.oc-sdk-trigger { display: inline-flex; align-items: center; gap: ${len(6)}; align-self: flex-start; width: auto; max-width: 100%; min-width: 0; height: ${len(28)}; padding: 0 ${len(10)}; border: 1px solid transparent; font-size: 0.8125rem; text-align: left; }
.oc-sdk-trigger-value { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-trigger-chevron { flex: 0 0 auto; }
.oc-sdk-popup { position: fixed; z-index: 50; display: flex; flex-direction: column; gap: ${len(2)}; min-width: ${len(160)}; max-width: calc(100vw - ${len(16)}); max-height: min(${len(320)}, calc(100vh - ${len(16)})); overflow: auto; padding: ${len(4)}; border: 1px solid transparent; }
.oc-sdk-popup-search { flex: 0 0 auto; padding: ${len(2)} ${len(2)} ${len(4)}; }
.oc-sdk-popup-search .oc-sdk-input { height: ${len(28)}; font-size: 0.8125rem; }
.oc-sdk-option { display: flex; align-items: center; gap: ${len(8)}; width: 100%; padding: ${len(6)} ${len(8)}; font-size: 0.8125rem; text-align: left; }
.oc-sdk-option-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-option-hint { flex: 0 0 auto; font-size: 0.75rem; }
.oc-sdk-option-check { flex: 0 0 auto; display: inline-flex; width: ${len(14)}; visibility: hidden; }
.oc-sdk-option[aria-selected="true"] > .oc-sdk-option-check { visibility: visible; }
.oc-sdk-popup-empty { padding: ${len(8)}; font-size: 0.8125rem; }

.oc-sdk-check { display: inline-flex; align-items: flex-start; gap: ${len(8)}; width: 100%; text-align: left; }
.oc-sdk-check-box { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center; width: ${len(14)}; height: ${len(14)}; margin-top: ${len(3)}; border: 1px solid transparent; }
.oc-sdk-check-box > svg { display: none; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-box > svg { display: block; }
.oc-sdk-check-thumb { flex: 0 0 auto; position: relative; width: ${len(36)}; height: ${len(20)}; --oc-sdk-thumb-travel: ${len(16)}; }
.oc-sdk-check-thumb::after { content: ""; position: absolute; top: ${len(2)}; left: ${len(2)}; width: ${len(16)}; height: ${len(16)}; }
.oc-sdk-check-text { display: flex; flex-direction: column; min-width: 0; }
.oc-sdk-check-label { font-size: 0.875rem; }
.oc-sdk-check-desc { font-size: 0.75rem; }

.oc-sdk-tabs { display: inline-flex; gap: ${len(2)}; padding: ${len(2)}; max-width: 100%; overflow: auto; }
.oc-sdk-tab { display: inline-flex; align-items: center; gap: ${len(6)}; height: ${len(28)}; padding: 0 ${len(10)}; border: 1px solid transparent; font-size: 0.8125rem; font-weight: 500; white-space: nowrap; }
.oc-sdk-tab-count { font-size: 0.75rem; font-variant-numeric: tabular-nums; }

.oc-sdk-badge { display: inline-flex; align-items: center; padding: ${len(1)} ${len(6)}; font-size: ${len(11)}; font-weight: 500; line-height: ${len(16)}; white-space: nowrap; }

.oc-sdk-list { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.oc-sdk-row { display: flex; align-items: center; gap: ${len(8)}; width: 100%; padding: ${len(6)} ${len(8)}; text-align: left; }
.oc-sdk-row-lead { flex: 0 0 auto; width: ${len(64)}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.75rem; }
.oc-sdk-row-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
.oc-sdk-row-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oc-sdk-row-sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.75rem; }
.oc-sdk-row-meta { flex: 0 0 auto; font-size: 0.75rem; font-variant-numeric: tabular-nums; }
.oc-sdk-list-empty { padding: ${len(16)} ${len(8)}; text-align: center; font-size: 0.8125rem; }

.oc-sdk-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: ${len(4)}; padding: ${len(40)} ${len(16)}; text-align: center; }
.oc-sdk-empty-title { margin: 0; font-size: 0.8125rem; font-weight: 600; }
.oc-sdk-empty-body { margin: 0; max-width: 32rem; font-size: 0.8125rem; }
.oc-sdk-empty-action { margin-top: ${len(12)}; }

@keyframes oc-sdk-spin { to { transform: rotate(360deg); } }
.oc-sdk-spinner { display: inline-flex; align-items: center; gap: ${len(8)}; font-size: 0.8125rem; }
.oc-sdk-spinner-ring { width: ${len(16)}; height: ${len(16)}; border: 2px solid transparent; animation: oc-sdk-spin .8s linear infinite; }
.oc-sdk-spinner[data-size="sm"] .oc-sdk-spinner-ring { width: ${len(12)}; height: ${len(12)}; }

.oc-sdk-banner { display: flex; align-items: flex-start; gap: ${len(12)}; padding: ${len(8)} ${len(12)}; border: 1px solid transparent; }
.oc-sdk-banner-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: ${len(2)}; }
.oc-sdk-banner-title { font-size: 0.8125rem; font-weight: 500; }
.oc-sdk-banner-body { font-size: 0.8125rem; }
.oc-sdk-banner-action { flex: 0 0 auto; }

.oc-sdk-separator { display: flex; align-items: center; gap: ${len(8)}; width: 100%; margin: ${len(8)} 0; font-size: 0.75rem; }
.oc-sdk-separator::before, .oc-sdk-separator::after { content: ""; flex: 1 1 auto; height: 1px; }
.oc-sdk-separator[data-labeled="false"]::after { display: none; }
.oc-sdk-popup > .oc-sdk-separator { margin: ${len(4)} 0; }

.oc-sdk-progress { display: flex; flex-direction: column; gap: ${len(4)}; min-width: 0; }
.oc-sdk-progress-label { display: flex; justify-content: space-between; font-size: 0.75rem; font-variant-numeric: tabular-nums; }
.oc-sdk-progress-track { height: ${len(6)}; overflow: hidden; }
.oc-sdk-progress-fill { height: 100%; transform-origin: left; transition: transform 200ms ease-out; }
.oc-sdk-progress-value { display: inline-flex; align-items: center; gap: ${len(2)}; }
.oc-sdk-progress[data-done="true"] .oc-sdk-progress-value { font-weight: 600; }

.oc-sdk-menu { position: relative; display: inline-flex; }

.oc-sdk-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.oc-sdk-text img { display: block; max-width: 100%; margin: ${len(8)} 0; }

/* Under a finger the controls reach the app's touch sizes: rows and options 44px like its sheets, every other
   control at least 36px. Inputs keep 16px text, below which iOS zooms the page on focus. */
@media (pointer: coarse) {
  .oc-sdk-btn, .oc-sdk-input { height: ${len(40)}; }
  .oc-sdk-btn[data-size="sm"], .oc-sdk-btn[data-size="xs"], .oc-sdk-trigger, .oc-sdk-tab, .oc-sdk-popup-search .oc-sdk-input { height: ${len(36)}; }
  .oc-sdk-input, .oc-sdk-popup-search .oc-sdk-input { font-size: max(16px, 0.875rem); }
  .oc-sdk-search-clear { width: ${len(36)}; height: ${len(36)}; right: 0; }
  .oc-sdk-row, .oc-sdk-option { min-height: ${len(44)}; }
  .oc-sdk-check { min-height: ${len(36)}; padding: ${len(8)} 0; }
}
`;
  var GUEST_UI_LOOK_CSS = `${THEME_VARS}
.oc-sdk { color: ${fg}; font-family: ${font}; }
.oc-sdk :focus-visible, .oc-sdk:focus-visible { outline: none; }
.oc-sdk :where(button, a[href], [role="button"], [role="tab"], [role="option"]):focus-visible, button.oc-sdk:focus-visible { ${focusFill} }
.oc-sdk-mono { font-family: ${mono}; }
.oc-sdk-muted { color: ${muted}; }
${tone("success")}${tone("warning")}${tone("error")}${tone("info")}
.oc-sdk[data-tone="primary"], .oc-sdk [data-tone="primary"] { --oc-sdk-tone: ${primary}; --oc-sdk-tone-text: ${primaryText}; }

.oc-sdk-btn { border-radius: ${controlRadius}; transition: background 150ms ease-out, color 150ms ease-out; }
.oc-sdk-btn[data-size="xs"] { border-radius: ${smallRadius}; }
.oc-sdk-btn[data-variant="default"] { color: ${primaryText}; background: ${mix(primary, 10, bg)}; border-color: ${mix(primary, 12)}; ${litButton} }
.oc-sdk-btn[data-variant="default"]:hover { background: ${mix(primary, 16, bg)}; }
.oc-sdk-btn[data-variant="default"]:active { background: ${mix(primary, 22, bg)}; box-shadow: none; }
.oc-sdk-btn[data-variant="secondary"] { background: ${secondary}; color: var(--oc-fg); }
.oc-sdk-btn[data-variant="secondary"]:hover { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-btn[data-variant="secondary"]:active { background-image: linear-gradient(${active}, ${active}); }
.oc-sdk-btn[data-variant="outline"] { background: var(--oc-sdk-raised-bg); color: ${elevatedFg}; ${raised} }
.oc-sdk-btn[data-variant="outline"]:hover { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-btn[data-variant="outline"]:active { background-image: linear-gradient(${active}, ${active}); box-shadow: none; }
.oc-sdk-btn[data-variant="ghost"] { background: transparent; }
.oc-sdk-btn[data-variant="ghost"]:hover { background: ${hover}; }
.oc-sdk-btn[data-variant="ghost"]:active { background: ${active}; }
.oc-sdk-btn[data-variant="destructive"] { --oc-sdk-tone: ${v("status-error", "red")}; color: ${errorText}; background: ${mix("var(--oc-sdk-tone)", 7, bg)}; border-color: ${mix("var(--oc-sdk-tone)", 12)}; ${litButton} }
.oc-sdk-btn[data-variant="destructive"]:hover { background: ${mix("var(--oc-sdk-tone)", 9, bg)}; }
.oc-sdk-btn[data-variant="destructive"]:active { background: ${mix("var(--oc-sdk-tone)", 11, bg)}; box-shadow: none; }

.oc-sdk-field-note { color: ${muted}; }
.oc-sdk-field[data-invalid="true"] .oc-sdk-field-note { color: ${errorText}; }
.oc-sdk-input { border-radius: ${controlRadius}; background: var(--oc-sdk-field-bg); color: ${elevatedFg}; ${field("var(--oc-sdk-edge)")} transition: background 150ms ease-out; }
.oc-sdk-input::placeholder { color: ${muted}; }
.oc-sdk-input:hover:not(:focus) { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-input:focus, .oc-sdk-input:focus-visible { ${field(mix(fg, 26), "1px")} }
.oc-sdk-field[data-invalid="true"] .oc-sdk-input, .oc-sdk-field[data-invalid="true"] .oc-sdk-input:focus { ${field(v("status-error", "red"), "1px")} }
.oc-sdk-input[data-mono="true"] { font-family: ${mono}; }

.oc-sdk-search-icon { color: ${muted}; }
.oc-sdk-search[data-active="true"] .oc-sdk-search-icon { color: ${primary}; }
.oc-sdk-search-clear { border-radius: ${smallRadius}; color: ${muted}; }
.oc-sdk-search-clear:hover { background: ${hover}; color: ${fg}; }

.oc-sdk-trigger { border-radius: ${controlRadius}; background: var(--oc-sdk-raised-bg); color: ${elevatedFg}; ${raised} transition: background 150ms ease-out; }
.oc-sdk-trigger:hover { background-image: linear-gradient(${hover}, ${hover}); }
.oc-sdk-trigger[aria-expanded="true"] { background-image: linear-gradient(${active}, ${active}); }
.oc-sdk-trigger-value[data-empty="true"] { color: ${muted}; }
.oc-sdk-trigger-chevron { color: ${muted}; }
/* The app's floating level: the glass edge (a hairline ring and a lit top line, dark outside and light inside in dark themes) over soft shadows. The outer ring is the border, over the page like the app's. */
.oc-sdk-popup { --surface-foreground: ${elevatedFg}; border-color: var(--oc-sdk-float-edge); border-radius: 12px; background: ${elevated}; background-clip: padding-box; color: ${elevatedFg}; box-shadow: var(--oc-sdk-float); }
.oc-sdk-option { border-radius: 8px; }
.oc-sdk-option[data-active="true"] { background: ${hover}; }
/* A selected option shows a check mark in the text colour, like the app's own pickers. Options without the mark come
   from bundles built before it existed and keep the selection fill as their only sign of the choice. */
.oc-sdk-option[aria-selected="true"]:not([data-mark]) { background: ${selection}; color: ${selectionFg}; }
.oc-sdk-option-check { color: ${fg}; }
.oc-sdk-option[data-destructive="true"] { color: ${errorText}; }
.oc-sdk-option[data-destructive="true"][data-active="true"] { background: ${mix(v("status-error", "red"), 10)}; }
.oc-sdk-option-hint { color: ${muted}; }
.oc-sdk-popup-empty { color: ${muted}; }

/* Checked stays neutral: the mark carries the state, and the primary colour stays with primary actions. */
.oc-sdk-check-box { border-color: ${border}; border-radius: 4px; color: ${fg}; transition: border-color 150ms ease-out; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-box { border-color: ${mix(fg, 60, border)}; }
.oc-sdk-check-thumb { border-radius: 9999px; background: ${border}; transition: background 150ms ease-out; }
.oc-sdk-check-thumb::after { border-radius: 9999px; background: ${bg}; transition: transform 150ms ease-out; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-thumb { background: ${primary}; }
.oc-sdk-check[aria-checked="true"] .oc-sdk-check-thumb::after { transform: translateX(var(--oc-sdk-thumb-travel, 16px)); }
.oc-sdk-check:focus-visible { box-shadow: none; }
.oc-sdk-check:focus-visible .oc-sdk-check-box, .oc-sdk-check:focus-visible .oc-sdk-check-thumb { ${focusFill} }
.oc-sdk-check-desc { color: ${muted}; }

.oc-sdk-tabs { border-radius: 10px; }
.oc-sdk-tabs[data-track="true"] { background: ${mix(fg, 4)}; box-shadow: inset 0 1px 2px 0 rgb(0 0 0 / 0.16); }
.oc-sdk-tab { border-radius: 8px; color: ${muted}; transition: color 150ms ease-out, background 150ms ease-out; }
.oc-sdk-tab:hover { color: ${fg}; }
.oc-sdk-tab[aria-selected="true"] { color: ${selectionFg}; background: ${selection}; border-color: ${border}; }
.oc-sdk-tabs[data-track="true"] .oc-sdk-tab[aria-selected="true"] { color: ${elevatedFg}; background: var(--oc-sdk-raised-bg); ${raised} }
.oc-sdk-tab-count { color: ${muted}; }

/* The app's neutral badge: a step of the text colour, the same in every theme. */
.oc-sdk-badge { border-radius: 9999px; background: ${mix(fg, 6)}; color: ${muted}; }
.oc-sdk-badge[data-tone] { color: var(--oc-sdk-tone-text, var(--oc-sdk-tone)); background: ${mix("var(--oc-sdk-tone)", 15)}; }

.oc-sdk-row { border-radius: 6px; transition: background 120ms ease-out; }
.oc-sdk-row:hover, .oc-sdk-row[data-active="true"] { background: ${hover}; }
.oc-sdk-row[aria-selected="true"] { background: ${selection}; color: ${selectionFg}; }
.oc-sdk-row-lead { font-family: ${mono}; color: ${muted}; }
.oc-sdk-row-sub { color: ${muted}; }
.oc-sdk-row-meta { color: ${muted}; }
.oc-sdk-row[aria-selected="true"] .oc-sdk-row-lead, .oc-sdk-row[aria-selected="true"] .oc-sdk-row-sub, .oc-sdk-row[aria-selected="true"] .oc-sdk-row-meta { color: inherit; opacity: .75; }
.oc-sdk-list-empty { color: ${muted}; }

.oc-sdk-empty-body { color: ${muted}; }

.oc-sdk-spinner { color: ${muted}; }
.oc-sdk-spinner-ring { border-color: ${border}; border-top-color: ${primary}; border-radius: 9999px; }

/* Set apart by its tint alone, like the app's banners. */
.oc-sdk-banner { border-color: transparent; border-radius: 8px; background: ${mix("var(--oc-sdk-tone)", 10)}; }
.oc-sdk-banner-title { color: var(--oc-sdk-tone-text, var(--oc-sdk-tone)); }
.oc-sdk-banner-body { color: ${muted}; }

.oc-sdk-separator { color: ${muted}; }
.oc-sdk-separator::before, .oc-sdk-separator::after { background: ${mix(border, 40)}; }

.oc-sdk-progress-label { color: ${muted}; }
/* The app's progress: a groove a step of the text colour, green once done. Older bundles mark done only through aria-valuenow. */
.oc-sdk-progress-track { border-radius: 9999px; background: ${mix(fg, 6)}; }
.oc-sdk-progress-fill { border-radius: 9999px; background: var(--oc-sdk-tone, ${primary}); }
.oc-sdk-progress-track[aria-valuenow="100"] > .oc-sdk-progress-fill:not([data-tone]) { background: ${v("status-success", "currentColor")}; }
.oc-sdk-progress[data-done="true"] .oc-sdk-progress-value { color: ${v("success-text", "inherit")}; }

.oc-sdk-text a { color: ${primaryText}; text-decoration: underline; text-underline-offset: 2px; }
.oc-sdk-text img { border-radius: 8px; border: 1px solid ${mix(border, 60)}; }
`;
  var UI_CSS = `
${GUEST_SCROLLBAR_CSS}
${UI_SIZE_CSS}
${GUEST_UI_LOOK_CSS}`;

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/ui/dom.js
  var STYLE_ID = "oc-sdk-ui-style";
  var ensureStyle = (css) => {
    const existing = document.getElementById(STYLE_ID);
    if (existing instanceof HTMLStyleElement) {
      if (existing.textContent !== css) {
        existing.textContent = css;
      }
      return;
    }
    installGuestScrollbarActivity(document);
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  };
  var el = (tag, className) => {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    return node;
  };
  var setText = (node, text) => {
    const next = text ?? "";
    if (node.textContent !== next) {
      node.textContent = next;
    }
  };

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/ui/spinner.js
  var mountSpinner = (root2, initial = {}) => {
    ensureStyle(UI_CSS);
    let props = initial;
    const node = el("span", "oc-sdk oc-sdk-spinner");
    node.setAttribute("role", "status");
    const ring = el("span", "oc-sdk-spinner-ring");
    ring.setAttribute("aria-hidden", "true");
    const label = el("span");
    node.append(ring, label);
    root2.append(node);
    const paint2 = () => {
      node.dataset.size = props.size ?? "default";
      setText(label, props.label);
      label.hidden = !props.label;
      node.setAttribute("aria-label", props.label ?? "Loading");
    };
    paint2();
    return {
      update: (next) => {
        props = { ...props, ...next };
        paint2();
      },
      dispose: () => {
        node.remove();
      }
    };
  };

  // src/shared/limits.ts
  var SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;
  var VIEWPORTS_MAX = 8;
  var VIEWPORT_LABEL_MAX = 40;
  var VIEWPORT_WIDTH_MIN = 200;
  var VIEWPORT_WIDTH_MAX = 3840;
  var VIEWPORT_HEIGHT_MIN = 200;
  var VIEWPORT_HEIGHT_MAX = 4320;
  var SNAPSHOT_BYTES_MAX = 100 * 1024 * 1024;
  var TURN_SNAPSHOT_DEDUPE_MS = 2e3;
  var TURN_PROMOTE_AUTO_MS = 30 * 6e4;
  var UPLOAD_TOTAL_MAX = 2e6;
  var UPLOAD_CHUNK_MAX_CHARS = 6e4;
  var UPLOAD_CHUNK_MAX_BYTES = 75e3;
  var UPLOAD_TTL_MS = 10 * 6e4;
  var OUTBOX_TTL_MS = 10 * 6e4;
  var OPEN_REQUEST_TTL_MS = 2 * 6e4;
  var CHANGES_WAIT_MAX_MS = 15e3;
  var CHANGES_BACKOFF_MIN_MS = 1e3;
  var CHANGES_BACKOFF_MAX_MS = 1e4;
  var RENDER_DOC_MAX_BYTES = 60 * 1024 * 1024;
  var RENDER_CACHE_MAX_BYTES = 256 * 1024 * 1024;
  var GUEST_RENDER_CACHE_MAX_BYTES = 64 * 1024 * 1024;
  var RENDER_CHUNK_CONCURRENCY = 3;
  var CHECK_SLICES_MAX = 4;
  var CHECK_RUN_BUDGET_MS = 9e4;
  var LOOSE_IMPORT_MAX_BYTES = 20 * 1024 * 1024;
  var ACTIVITY_WORKING_EXPIRY_MS = 30 * 6e4;
  var STATUS_RECENT_MS = 7 * 864e5;
  var STATUS_REFETCH_DEBOUNCE_MS = 250;
  var STATUS_STARTING_GIVE_UP_MS = 1e4;
  var TEXT_EDIT_MAX = 5e3;
  var USER_UNDO_TTL_MS = 30 * 6e4;
  var TOKEN_PREVIEW_VALUE_PATTERN = /^[A-Za-z0-9 #%.,()+\-'"/]{1,100}$/;
  var FLOW_STEPS_MAX = 20;
  var ROW_SCREENS_MAX = 20;
  var ROW_COLUMNS_MAX = 12;
  var SYSTEM_ID_PATTERN = SLUG_PATTERN;
  var SYSTEM_TOKEN_VALUE_MAX = 100;
  var SYSTEM_BYTES_MAX = 256 * 1024 * 1024;
  var SYSTEM_FONT_MAX_BYTES = 5 * 1024 * 1024;
  var SYSTEM_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
  var SYSTEM_DOCUMENT_MAX_BYTES = 32 * 1024 * 1024;
  var SYSTEM_VIDEO_MAX_BYTES = 32 * 1024 * 1024;
  var SYSTEM_ASSET_GROUPS_MAX = 24;
  var SYSTEM_ASSET_GROUP_NAME_MAX = 40;
  var SYSTEM_COMPONENT_GROUPS_MAX = 24;
  var SYSTEM_BOARD_VIDEO_BYTES_MAX = 32 * 1024 * 1024;
  var BINARY_UPLOAD_TOTAL_MAX = 28e6;
  var SCAN_TTL_MS = 10 * 6e4;
  var FOLDER_UNDO_MS = 60 * 6e4;
  var SYSTEM_BUILD_TICKET_PATTERN = /^sb_[a-z0-9]{12}$/;
  var SYSTEM_BUILD_TTL_MS = 7 * 864e5;
  var SYSTEM_MOTION_DURATION_MAX_MS = 1e4;
  var SYSTEM_MOTION_STEPS_MAX = 100;
  var LIVING_PAGE_MAX_BYTES = 20 * 1024 * 1024;
  var LIVING_PAGE_ASSET_MAX_BYTES = 4 * 1024 * 1024;
  var SCAN_JSON_MAX_BYTES = 2 * 1024 * 1024;
  var SYSTEM_PROPOSAL_FILES_MAX = 200;
  var SESSION_TOOL_NAME_MAX = 128;
  var SESSION_TOOL_TARGET_MAX = 1024;
  var TOOL_REPAINT_MS = 1e3;
  var FILE_PAGE_COPY_MAX_BYTES = 50 * 1024 * 1024;
  var EXPORT_FILE_BYTES_MAX = 500 * 1024 * 1024;
  var REFERENCES_BYTES_MAX = 100 * 1024 * 1024;
  var REFERENCE_PICTURE_BYTES_MAX = 10 * 1024 * 1024;
  var REFERENCE_DOCUMENT_BYTES_MAX = 20 * 1024 * 1024;
  var REFERENCE_PREVIEW_BYTES_MAX = 2 * 1024 * 1024;
  var REFERENCE_PDF_COUNT_BYTES_MAX = 4 * 1024 * 1024;
  var CAPTURE_BYTES_IN_MAX = 50 * 1024 * 1024;
  var HANDOFF_BUNDLE_BYTES_MAX = 500 * 1024 * 1024;
  var EXAMPLE_BYTES_MAX = 150 * 1024;
  var LAYOUT_JSON_MAX_BYTES = 2 * 1024 * 1024;
  var PRINT_WALL_PAGES_MAX = 20;
  var DESIGN_PICTURE_BYTES_MAX = 10 * 1024 * 1024;
  var DESIGN_VIDEO_BYTES_MAX = 32 * 1024 * 1024;
  var DESIGN_MEDIA_BYTES_MAX = 200 * 1024 * 1024;
  var BOARD_FILE_BYTES_MAX = 5 * 1024 * 1024;
  var BOARD_COORD_MAX = 1e6;
  var BOARD_ILLUSTRATION_LAYER_BYTES_MAX = 200 * 1024;
  var BOARD_PICTURE_BYTES_MAX = 20 * 1024 * 1024;
  var BOARD_SVG_PICTURE_BYTES_MAX = 5 * 1024 * 1024;
  var BOARD_VIDEO_BYTES_MAX = 100 * 1024 * 1024;
  var BOARD_MEDIA_BYTES_MAX = 250 * 1024 * 1024;
  var BOARD_SNAPSHOT_MEDIA_COPY_MAX = 100 * 1024 * 1024;
  var MEDIA_LINK_MIN_BYTES = 256 * 1024;
  var BOARD_GUEST_MEDIA_BYTES_MAX = 512 * 1024 * 1024;
  var BOARD_GUEST_MEDIA_PHONE_BYTES_MAX = 192 * 1024 * 1024;
  var BOARD_DRAFT_BYTES_MAX = 256 * 1024;
  var MEDIA_UPLOAD_TTL_MS = 30 * 6e4;
  var MEDIA_READ_CHUNK_BYTES = 4 * 1024 * 1024;
  var BOARD_POSTER_BYTES_MAX = 512 * 1024;
  var BOARD_PREVIEW_SIZES = Object.freeze([512, 2048]);
  var BOARD_SHOW_BYTES_MAX = 200 * 1024;
  var BOARD_ZIP_IMPORT_BYTES_MAX = 300 * 1024 * 1024;
  var BOARD_ZIP_NAMES_BYTES_MAX = 64 * 1024;
  var BOARD_TEMPLATE_BYTES_MAX = 512 * 1024;
  var BOARD_CAMERA_PAN_MAX = BOARD_COORD_MAX * 8 + 1e4;
  var DATA_JSON_MAX_BYTES = 2 * 1024 * 1024;
  var DATA_FILE_BYTES_MAX = 50 * 1024 * 1024;
  var DATA_JSON_FILE_BYTES_MAX = 20 * 1024 * 1024;
  var DATA_PAGE_SOURCES_BYTES_MAX = 200 * 1024 * 1024;
  var DATA_REFRESH_BYTES_MAX = 20 * 1024 * 1024;
  var DATA_CACHE_BYTES_MAX = 256 * 1024 * 1024;
  var DATA_XLSX_ENTRY_INFLATED_MAX = 200 * 1024 * 1024;
  var DATA_XLSX_INFLATED_MAX = 300 * 1024 * 1024;
  var DATA_XLSX_SHARED_CHARS_MAX = 64 * 1024 * 1024;
  var DATA_PREVIEW_BYTES = 256 * 1024;
  var DATA_FORMULA_NODES_MAX = 200;
  var DATA_FORMULA_EXPANDED_MAX = DATA_FORMULA_NODES_MAX * 10;
  var DATA_RESULTS_BYTES_MAX = 2 * 1024 * 1024;
  var DATA_SAVED_BYTES_MAX = 1024 * 1024;
  var DATA_UPLOAD_FILE_MAX = 50 * 1024 * 1024;
  var DATA_SNAPSHOT_BYTES_MAX = 30 * 1024 * 1024;
  var DATA_CERTIFIED_FILE_BYTES_MAX = 64 * 1024;
  var DATA_APPROVAL_COUNTER_BYTES_MAX = 1024 * 1024;
  var GUARD_HELD_BYTES_MAX = 1024 * 1024;
  var GUARD_HELD_MS_MAX = 30 * 6e4;
  var GUARD_QUIET_TURN_MS = 2 * 6e4;

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/api-version.js
  var OPENCHAMBER_SDK_CHANNEL = "openchamber.sdk";
  var OPENCHAMBER_SDK_API_VERSION = 1;

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/workspace.js
  var GUEST_STORAGE_KEY_MAX = 128;
  var GUEST_STORAGE_VALUE_BYTES = 65536;

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/shells.js
  var GUEST_SHELL_ID_MAX = 128;
  var GUEST_SHELL_OUTPUT_TAIL_MAX = 65536;

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/microphone.js
  var GUEST_MICROPHONE_SAMPLE_RATE_MIN = 8e3;
  var GUEST_MICROPHONE_SAMPLE_RATE_MAX = 192e3;
  var GUEST_MICROPHONE_OPEN_TIMEOUT_MS = 12e4;
  var createSampleQueue = (capacity) => {
    const chunks = [];
    let offset = 0;
    let queued = 0;
    return {
      push: (samples) => {
        chunks.push(samples);
        queued += samples.length;
        while (queued - offset > capacity && chunks.length > 1) {
          const dropped = chunks.shift();
          queued -= dropped?.length ?? 0;
          offset = 0;
        }
      },
      pull: (out) => {
        let written = 0;
        while (written < out.length && chunks.length > 0) {
          const head = chunks[0];
          const count = Math.min(out.length - written, head.length - offset);
          out.set(head.subarray(offset, offset + count), written);
          written += count;
          offset += count;
          if (offset >= head.length) {
            chunks.shift();
            queued -= head.length;
            offset = 0;
          }
        }
        out.fill(0, written);
      },
      clear: () => {
        chunks.length = 0;
        offset = 0;
        queued = 0;
      },
      get size() {
        return queued - offset;
      }
    };
  };

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/status-controls.js
  var GUEST_STATUS_CONTROLS_MAX = 4;
  var GUEST_STATUS_CONTROL_ID = /^[a-z][a-z0-9-]{0,39}$/;
  var GUEST_STATUS_CONTROL_LABEL_MAX = 60;
  var GUEST_STATUS_CONTROL_OPTIONS_MAX = 16;
  var GUEST_STATUS_CONTROL_VALUE_MAX = 80;
  var isControlObject = (value) => Object(value) === value && !Array.isArray(value);
  var hasOnlyKeys = (value, keys) => Object.keys(value).every((key) => keys.includes(key));
  var isLabel = (value) => String(value) === value && value.length >= 1 && value.length <= GUEST_STATUS_CONTROL_LABEL_MAX;
  var isValue = (value) => String(value) === value && value.length >= 1 && value.length <= GUEST_STATUS_CONTROL_VALUE_MAX;
  var isGuestStatusControls = (controls) => {
    if (!Array.isArray(controls) || controls.length > GUEST_STATUS_CONTROLS_MAX)
      return false;
    const ids = /* @__PURE__ */ new Set();
    for (const control of controls) {
      if (!isControlObject(control) || !GUEST_STATUS_CONTROL_ID.test(control.id) || !isLabel(control.label))
        return false;
      if (control.disabled !== void 0 && control.disabled !== true && control.disabled !== false)
        return false;
      if (ids.has(control.id))
        return false;
      ids.add(control.id);
      if (control.kind === "button") {
        if (!hasOnlyKeys(control, ["kind", "id", "label", "disabled"]))
          return false;
        continue;
      }
      if (control.kind !== "select" || !hasOnlyKeys(control, ["kind", "id", "label", "value", "options", "disabled"]))
        return false;
      if (!isValue(control.value) || !Array.isArray(control.options) || control.options.length < 1 || control.options.length > GUEST_STATUS_CONTROL_OPTIONS_MAX)
        return false;
      const values = /* @__PURE__ */ new Set();
      for (const option of control.options) {
        if (!isControlObject(option) || !hasOnlyKeys(option, ["value", "label"]) || !isValue(option.value) || !isLabel(option.label) || values.has(option.value))
          return false;
        values.add(option.value);
      }
      if (!values.has(control.value))
        return false;
    }
    return true;
  };

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/manifest.js
  var GUEST_PROVIDER_LOGO_BYTES_MAX = 1024 * 1024;
  var TRACKER_URL_TOKENS = ["{id}", "{segment}", "{segments+}"];
  var TRACKER_URL_TOKEN_SET = new Set(TRACKER_URL_TOKENS);

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/session-events.js
  var GUEST_SESSION_EVENT_TYPES = [
    "turn-finished",
    "turn-failed",
    "permission-asked",
    "question-asked",
    "turn-started",
    "session-created",
    "session-archived",
    "session-deleted"
  ];
  var SESSION_EVENTS_IDLE_MS = 10 * 6e4;
  var EVENT_TYPES = new Set(GUEST_SESSION_EVENT_TYPES);

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/service-host.js
  var SERVICE_SCHEDULE_IDLE_MS = 10 * 6e4;
  var MENTIONS_IDLE_MS = 10 * 6e4;

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/file-editor.js
  var GUEST_FILE_EDITOR_CONTENT_MAX = 2e7;
  var GUEST_FILE_EDITOR_VERSION_MAX = 256;
  var fileEditorPayloadSize = (value) => "bytes" in value ? value.bytes.byteLength : value.content.length;
  var sameFileEditorDocument = (left, right) => {
    if (left.path !== right.path || left.readOnly !== right.readOnly)
      return false;
    if (left.encoding === "text" || right.encoding === "text") {
      return left.encoding === "text" && right.encoding === "text" && left.content === right.content;
    }
    if (left.bytes.byteLength !== right.bytes.byteLength)
      return false;
    for (let index = 0; index < left.bytes.byteLength; index += 1) {
      if (left.bytes[index] !== right.bytes[index])
        return false;
    }
    return true;
  };

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/popover.js
  var GUEST_POPOVER_ID = /^[A-Za-z0-9_-]{1,80}$/;
  var GUEST_POPOVER_COORDINATE_MAX = 1e5;
  var GUEST_POPOVER_WIDTH_MIN = 160;
  var GUEST_POPOVER_WIDTH_MAX = 640;
  var GUEST_POPOVER_HEIGHT_MIN = 48;
  var GUEST_POPOVER_HEIGHT_MAX = 480;
  var GUEST_POPOVER_DATA_MAX = 16e3;
  var GUEST_POPOVER_DATA_DEPTH_MAX = 32;
  var GUEST_POPOVER_SIDES = ["left", "right", "top", "bottom"];
  var hasBoundedJsonTree = (value, depth = 0, budget = { remaining: GUEST_POPOVER_DATA_MAX }) => {
    if (--budget.remaining < 0 || depth >= GUEST_POPOVER_DATA_DEPTH_MAX)
      return false;
    if (value === null)
      return true;
    const children = Array.isArray(value) ? value : Object(value) === value ? Object.values(value) : [];
    for (const item of children) {
      if (!hasBoundedJsonTree(item, depth + 1, budget))
        return false;
    }
    return true;
  };
  var isFiniteJson = (value) => {
    if (value === null || value === true || value === false)
      return true;
    if (Array.isArray(value))
      return Object.keys(value).every((key) => /^(0|[1-9]\d*)$/.test(key) && Number(key) < value.length) && value.every(isFiniteJson);
    if (Object(value) === value) {
      const prototype = Object.getPrototypeOf(value);
      return (prototype === null || prototype === Object.prototype) && Object.values(value).every(isFiniteJson);
    }
    return String(value) === value || Number.isFinite(value);
  };
  var isGuestPopoverRequest = (request) => {
    try {
      if (String(request.id) !== request.id || !GUEST_POPOVER_ID.test(request.id) || !Number.isFinite(request.anchor.x) || Math.abs(request.anchor.x) > GUEST_POPOVER_COORDINATE_MAX || !Number.isFinite(request.anchor.y) || Math.abs(request.anchor.y) > GUEST_POPOVER_COORDINATE_MAX || !Number.isFinite(request.anchor.width) || !Number.isFinite(request.anchor.height) || request.anchor.width <= 0 || request.anchor.height <= 0 || request.anchor.width > GUEST_POPOVER_COORDINATE_MAX || request.anchor.height > GUEST_POPOVER_COORDINATE_MAX || !Number.isInteger(request.width) || request.width < GUEST_POPOVER_WIDTH_MIN || request.width > GUEST_POPOVER_WIDTH_MAX || !Number.isInteger(request.height) || request.height < GUEST_POPOVER_HEIGHT_MIN || request.height > GUEST_POPOVER_HEIGHT_MAX || request.side !== void 0 && !GUEST_POPOVER_SIDES.includes(request.side) || request.focus !== void 0 && request.focus !== true && request.focus !== false || !hasBoundedJsonTree(request.data) || !isFiniteJson(request.data))
        return false;
      return JSON.stringify(request.data).length <= GUEST_POPOVER_DATA_MAX;
    } catch {
      return false;
    }
  };

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/navigation.js
  var GUEST_COMMIT_SHA = /^[0-9a-f]{7,64}$/i;
  var isGuestCommitSha = (value) => GUEST_COMMIT_SHA.test(value);
  var GUEST_WALKTHROUGH_BASE_MAX = 255;
  var guestNavigationCalls = (request, nextId3, refuse) => ({
    openCommit: (sha) => isGuestCommitSha(sha) ? request({ channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION, type: "open-commit", id: nextId3(), payload: { sha } }) : refuse("Commit id must be 7 to 64 hex characters."),
    openWalkthrough: ({ base }) => {
      const trimmed = base.trim();
      if (!trimmed || trimmed.length > GUEST_WALKTHROUGH_BASE_MAX)
        return refuse(`Base must contain 1 to ${GUEST_WALKTHROUGH_BASE_MAX} characters.`);
      return request({ channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION, type: "open-walkthrough", id: nextId3(), payload: { base: trimmed } });
    }
  });

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/contract.js
  var GUEST_BLOCK_ANSWER_MAX = 2e3;
  var GUEST_FILE_STAT_KINDS = ["file", "directory", "other", "missing"];
  var isStartSessionResult = (value) => Boolean(value && "sessionId" in value);
  var isPromptResult = (value) => Boolean(value && "sent" in value && !("sessionId" in value));
  var isGuestMessageItem = (item) => item !== null && item.kind === "message";
  var isGuestAttachItem = (item) => item !== null && (item.kind === void 0 || item.kind === "issue" || item.kind === "pull");
  var GUEST_TOAST_MAX = 500;
  var GUEST_CLIPBOARD_TEXT_MAX = 32e3;
  var GUEST_COMPOSE_TEXT_MAX = 16e3;
  var GUEST_ATTACH_ID_MAX = 128;
  var GUEST_ATTACH_TITLE_MAX = 200;
  var GUEST_ATTACH_URL_MAX = 2e3;
  var GUEST_ATTACH_TEXT_MAX = 16e3;
  var GUEST_ATTACH_AUTHOR_MAX = 80;
  var GUEST_ATTACH_BRANCH_MAX = 200;
  var GUEST_ATTACH_DATA_MAX = 16e3;
  var GUEST_REQUEST_PATH_MAX = 2e3;
  var GUEST_REQUEST_TIMEOUT_MS = 2e4;
  var GUEST_FILE_PATH_MAX = 1024;
  var GUEST_FILE_CONTENT_MAX = 2e6;
  var GUEST_GENERATE_PROMPT_MAX = 64e3;
  var GUEST_GENERATE_SYSTEM_MAX = 8e3;
  var GUEST_GENERATE_OUTPUT_TOKENS_MAX = 4e3;
  var GUEST_GENERATE_TIMEOUT_MS = 96e4;
  var GUEST_GENERATE_LATE_KEEP_MS = 60 * 6e4;
  var GUEST_BADGE_MAX = 999;
  var GUEST_FRAME_HEIGHT_MAX = 1e4;
  var GUEST_RESOLVE_ERROR_MAX = 500;
  var HOST_REQUEST_ERROR_CODES = [
    "HOST_UNAVAILABLE",
    "HOST_TIMEOUT",
    "HOST_REJECTED",
    "DISCONNECTED",
    "DISABLED",
    "BAD_PATH",
    "NO_INTEGRATION",
    "NO_SERVICE",
    "SERVICE_FAILED",
    "REQUEST_FAILED",
    "RESPONSE_TOO_LARGE",
    "NO_SESSION",
    "SESSION_BUSY",
    "NOT_GRANTED",
    "NO_DIRECTORY",
    "NOT_FOUND",
    "FILE_TOO_LARGE",
    "DENIED",
    "NO_MODEL",
    "MODEL_FAILED",
    "UNSUPPORTED"
  ];
  var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
  var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
  var isHostRequestErrorCode = (value) => hostRequestErrorCodeSet.has(value);
  var resolveHostRequestErrorCode = (value) => value && isHostRequestErrorCode(value) ? value : "HOST_REJECTED";
  var isJsonValue = (value) => {
    if (value === void 0)
      return false;
    if (value === null || value === true || value === false)
      return true;
    if (String(value) === value)
      return true;
    if (Number(value) === value)
      return Number.isFinite(value);
    if (Array.isArray(value))
      return value.every(isJsonValue);
    if (Object(value) === value)
      return Object.values(value).every(isJsonValue);
    return false;
  };
  var isAttachData = (value) => isJsonValue(value) && JSON.stringify(value).length <= GUEST_ATTACH_DATA_MAX;
  var clampBranch = (value) => value?.trim().slice(0, GUEST_ATTACH_BRANCH_MAX) ?? "";
  var clampAttachRequest = (request) => {
    const id = request.id.trim().slice(0, GUEST_ATTACH_ID_MAX);
    const title = request.title.trim().slice(0, GUEST_ATTACH_TITLE_MAX);
    const url = request.url.trim().slice(0, GUEST_ATTACH_URL_MAX);
    const text = request.text?.trim().slice(0, GUEST_ATTACH_TEXT_MAX);
    const author = request.author?.trim().slice(0, GUEST_ATTACH_AUTHOR_MAX);
    const kind = request.kind === "pull" ? "pull" : "issue";
    const next = {
      providerId: request.providerId.trim(),
      id,
      title: title || id,
      url,
      kind
    };
    if (text) {
      next.text = text;
    }
    if (author) {
      next.author = author;
    }
    if (kind === "pull") {
      const head = clampBranch(request.branches?.head);
      const base = clampBranch(request.branches?.base);
      if (head && base) {
        next.branches = { head, base };
      }
    }
    if (isAttachData(request.data)) {
      next.data = request.data;
    }
    return next;
  };
  var clampStartSessionRequest = (request) => {
    const next = clampAttachRequest(request);
    if (request.projectId)
      next.projectId = request.projectId;
    if (request.navigation)
      next.navigation = request.navigation;
    if (request.worktree) {
      next.worktree = request.worktree;
    }
    return next;
  };
  var clampPromptRequest = (request) => {
    const next = {
      text: request.text.trim().slice(0, GUEST_COMPOSE_TEXT_MAX)
    };
    if (request.send) {
      next.send = true;
    }
    return next;
  };
  var clampBadgeCount = (count) => {
    if (count === null || !Number.isFinite(count))
      return null;
    return Math.min(GUEST_BADGE_MAX, Math.max(0, Math.round(count)));
  };
  var clampFrameHeight = (height) => {
    if (!Number.isFinite(height))
      return 0;
    return Math.min(GUEST_FRAME_HEIGHT_MAX, Math.max(0, Math.ceil(height)));
  };
  var isGuestFilePath = (value) => value.length > 0 && value.length <= GUEST_FILE_PATH_MAX && !value.includes("\0") && !value.includes("\\");
  var isGuestRequestPath = (value) => {
    if (!value.startsWith("/") || value.includes("\0") || value.includes("\\") || value.includes("://")) {
      return false;
    }
    if (value.length > GUEST_REQUEST_PATH_MAX) {
      return false;
    }
    const segments = value.split("/");
    return !segments.some((segment) => segment === "." || segment === "..");
  };
  var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
  var isServiceStatusResult = (value) => Boolean(value && "status" in value && serviceStatusSet.has(String(value.status)) && !("body" in value));
  var isGuestRequestResult = (value) => Boolean(value && "status" in value && "body" in value && Number.isInteger(value.status));
  var isFileReadResult = (value) => Boolean(value && "content" in value && String(value.content) === value.content);
  var isFileWriteResult = (value) => Boolean(value && "written" in value && value.written === true);
  var isFileListResult = (value) => Boolean(value && "entries" in value && Array.isArray(value.entries));
  var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);
  var isFileStatResult = (value) => Boolean(value && "kind" in value && "size" in value && fileStatKindSet.has(String(value.kind)) && Number.isFinite(value.size));
  var isGenerateResult = (value) => Boolean(value && "text" in value && String(value.text) === value.text && !("status" in value));
  var HOST_PUSH_TYPES = /* @__PURE__ */ new Set([
    "workspace",
    "shells",
    "ready",
    "directory",
    "session",
    "connection",
    "settings",
    "session-lifecycle",
    "item",
    "resolve",
    "action",
    "service-event",
    "status-control-event",
    "popover-closed",
    "file-open",
    "file-snapshot",
    "file-saved",
    "generate-late",
    "microphone-audio",
    "microphone-ended"
  ]);
  var asWireRecord = (data2) => Object(data2) === data2 ? data2 : null;
  var isNonEmptyString = (value) => String(value) === value && value.length > 0;
  var readResultMessage = (wire) => {
    if (!isNonEmptyString(wire.id))
      return null;
    if (wire.ok === true) {
      const message = {
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "result",
        id: wire.id,
        ok: true
      };
      if (Object(wire.payload) === wire.payload) {
        message.payload = wire.payload;
      }
      return message;
    }
    if (wire.ok === false && isNonEmptyString(wire.error)) {
      return {
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "result",
        id: wire.id,
        ok: false,
        error: wire.error,
        code: resolveHostRequestErrorCode(isNonEmptyString(wire.code) ? wire.code : void 0)
      };
    }
    return null;
  };
  var readHostMessage = (data2) => {
    const wire = asWireRecord(data2);
    if (!wire || wire.channel !== OPENCHAMBER_SDK_CHANNEL || wire.v !== OPENCHAMBER_SDK_API_VERSION)
      return null;
    if (wire.type === "result")
      return readResultMessage(wire);
    if (!HOST_PUSH_TYPES.has(String(wire.type)) || Object(wire.payload) !== wire.payload)
      return null;
    return wire;
  };

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/host.js
  var isKeyEvent = (event) => "key" in event && "metaKey" in event && "ctrlKey" in event;
  var isSaveShortcut = (event) => (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s";
  var HostRequestError = class extends Error {
    constructor(code, message) {
      super(message);
      __publicField(this, "code");
      this.name = "HostRequestError";
      this.code = code;
    }
  };
  var rejectBadPath = () => Promise.reject(new HostRequestError("BAD_PATH", 'Request path must start with "/" and stay on the declared origin.'));
  var rejectBadFilePath = () => Promise.reject(new HostRequestError("BAD_PATH", `File path must be 1 to ${GUEST_FILE_PATH_MAX} characters without NUL or backslash.`));
  var deviceStorageScope = (options) => {
    if (options === void 0)
      return void 0;
    if (Object(options) !== options || Array.isArray(options) || options.scope !== void 0 && options.scope !== "instance" && options.scope !== "device") {
      throw new HostRequestError("HOST_REJECTED", 'Storage scope must be "instance" or "device".');
    }
    return options.scope === "device" ? "device" : void 0;
  };
  var nextId = (n) => {
    n.value += 1;
    return `oc-${n.value}`;
  };
  var connectHost = (options = {}) => {
    const target = options.target ?? ("window" in globalThis ? window : null);
    if (!target) {
      throw new HostRequestError("HOST_UNAVAILABLE", "No window. connectHost runs in a browser frame.");
    }
    const acceptSource = options.acceptSource ?? ((source) => source === target.parent);
    const requestTimeoutMs = options.requestTimeoutMs ?? GUEST_REQUEST_TIMEOUT_MS;
    const readyListeners = /* @__PURE__ */ new Set();
    const directoryListeners = /* @__PURE__ */ new Set();
    const sessionListeners = /* @__PURE__ */ new Set();
    const lifecycleListeners = /* @__PURE__ */ new Set();
    const connectionListeners = /* @__PURE__ */ new Set();
    const settingsListeners = /* @__PURE__ */ new Set();
    const itemListeners = /* @__PURE__ */ new Set();
    const blockListeners = /* @__PURE__ */ new Set();
    const serviceEventListeners = /* @__PURE__ */ new Set();
    const statusControlListeners = /* @__PURE__ */ new Set();
    const popoverClosedListeners = /* @__PURE__ */ new Set();
    const lateGenerateListeners = /* @__PURE__ */ new Set();
    const unclaimedLateGenerate = [];
    let resolveHandler = null;
    let actionHandler = null;
    const fileOpenListeners = /* @__PURE__ */ new Set();
    const fileSavedListeners = /* @__PURE__ */ new Set();
    let fileSnapshotHandler = null;
    let lastFile = null;
    let saveShortcutInstalled = false;
    const pending = /* @__PURE__ */ new Map();
    const workspaceListeners = /* @__PURE__ */ new Map();
    const shellsListeners = /* @__PURE__ */ new Map();
    let disposed = false;
    const ids = { value: 0 };
    let lastReady = null;
    let lastLifecycle = null;
    let popoverPointerActive = false;
    let popoverFocusActive = false;
    let popoverActivityReported = null;
    let microphone = null;
    const lifecycleFromSession = (session) => {
      if (!session)
        return null;
      return {
        sessionId: session.id,
        phase: session.busy ? "started" : "completed"
      };
    };
    const post = (message) => {
      target.parent.postMessage(message, "*");
    };
    const listenForLateGenerate = () => {
      if (disposed || target.parent === target || lateGenerateListeners.size === 0 || lastReady?.features?.lateGenerateResults !== true)
        return;
      post({ channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION, type: "generate-late-listen" });
    };
    const emit = (listeners, value) => {
      for (const listener of listeners) {
        try {
          listener(value);
        } catch (error) {
          console.error(error);
        }
      }
    };
    const onMessage = (event) => {
      if (!(event instanceof MessageEvent))
        return;
      if (!acceptSource(event.source))
        return;
      const message = readHostMessage(event.data);
      if (!message)
        return;
      if (message.type === "workspace") {
        const listener = workspaceListeners.get(message.payload.subscriptionId);
        if (listener)
          emit([listener], message.payload.snapshot);
        return;
      }
      if (message.type === "shells") {
        const listener = shellsListeners.get(message.payload.subscriptionId);
        if (listener)
          emit([listener], message.payload.snapshot);
        return;
      }
      if (message.type === "microphone-audio") {
        microphone?.queue.push(message.payload.samples);
        return;
      }
      if (message.type === "microphone-ended") {
        const open = microphone;
        if (!open)
          return;
        microphone = null;
        open.release();
        emit(open.endedListeners, message.payload.reason);
        return;
      }
      if (message.type === "ready") {
        lastReady = message.payload;
        lastLifecycle = lifecycleFromSession(message.payload.session);
        emit(readyListeners, message.payload);
        emit(directoryListeners, message.payload.directory);
        emit(sessionListeners, message.payload.session);
        if (lastLifecycle) {
          emit(lifecycleListeners, lastLifecycle);
        }
        emit(connectionListeners, message.payload.connection);
        emit(settingsListeners, message.payload.settings);
        emit(itemListeners, message.payload.item);
        if (message.payload.block)
          emit(blockListeners, message.payload.block);
        listenForLateGenerate();
        return;
      }
      if (message.type === "service-event") {
        emit(serviceEventListeners, message.payload);
        return;
      }
      if (message.type === "generate-late") {
        if (lateGenerateListeners.size === 0)
          unclaimedLateGenerate.push(message.payload);
        else
          emit(lateGenerateListeners, message.payload);
        return;
      }
      if (message.type === "directory") {
        if (lastReady) {
          lastReady = { ...lastReady, directory: message.payload.directory };
        }
        emit(directoryListeners, message.payload.directory);
        return;
      }
      if (message.type === "session") {
        if (lastReady) {
          lastReady = { ...lastReady, session: message.payload.session };
        }
        if (!message.payload.session) {
          lastLifecycle = null;
        } else if (lastLifecycle?.sessionId !== message.payload.session.id) {
          lastLifecycle = lifecycleFromSession(message.payload.session);
        }
        emit(sessionListeners, message.payload.session);
        return;
      }
      if (message.type === "session-lifecycle") {
        lastLifecycle = message.payload;
        emit(lifecycleListeners, message.payload);
        return;
      }
      if (message.type === "connection") {
        if (lastReady) {
          lastReady = { ...lastReady, connection: message.payload.connection };
        }
        emit(connectionListeners, message.payload.connection);
        return;
      }
      if (message.type === "settings") {
        if (lastReady) {
          lastReady = { ...lastReady, settings: message.payload.settings };
        }
        emit(settingsListeners, message.payload.settings);
        return;
      }
      if (message.type === "item") {
        if (lastReady) {
          lastReady = { ...lastReady, item: message.payload.item };
        }
        emit(itemListeners, message.payload.item);
        return;
      }
      if (message.type === "status-control-event") {
        emit(statusControlListeners, message.payload);
        return;
      }
      if (message.type === "popover-closed") {
        emit(popoverClosedListeners, message.payload);
        return;
      }
      if (message.type === "action") {
        const answer = (payload) => {
          if (!disposed)
            post({
              channel: OPENCHAMBER_SDK_CHANNEL,
              v: OPENCHAMBER_SDK_API_VERSION,
              type: "action-result",
              id: message.id,
              payload
            });
        };
        const handler = actionHandler;
        if (!handler) {
          answer({ ok: false, error: "This extension does not handle background actions." });
          return;
        }
        Promise.resolve().then(() => handler(message.payload)).then(() => answer({ ok: true }), (error) => {
          const text = (error instanceof Error ? error.message : String(error)).trim();
          answer({ ok: false, error: (text || "Action failed.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
        });
        return;
      }
      if (message.type === "file-open") {
        const next = message.payload;
        if (lastFile && sameFileEditorDocument(lastFile, next))
          return;
        lastFile = next;
        emit(fileOpenListeners, message.payload);
        return;
      }
      if (message.type === "file-saved") {
        emit(fileSavedListeners, message.payload.version);
        return;
      }
      if (message.type === "file-snapshot") {
        const answer = (payload) => {
          if (!disposed)
            post({
              channel: OPENCHAMBER_SDK_CHANNEL,
              v: OPENCHAMBER_SDK_API_VERSION,
              type: "file-snapshot-result",
              id: message.id,
              payload
            });
        };
        const fail = (text) => answer({ error: (text.trim() || "Could not read the edited file.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
        const handler = fileSnapshotHandler;
        if (!handler) {
          fail("This extension does not edit files.");
          return;
        }
        Promise.resolve().then(() => handler(message.payload.purpose)).then((snapshot) => {
          if (fileEditorPayloadSize(snapshot) > GUEST_FILE_EDITOR_CONTENT_MAX) {
            fail(`The file is over ${GUEST_FILE_EDITOR_CONTENT_MAX} ${"bytes" in snapshot ? "bytes" : "characters"}.`);
            return;
          }
          if (snapshot.version.length > GUEST_FILE_EDITOR_VERSION_MAX) {
            fail(`The snapshot version is over ${GUEST_FILE_EDITOR_VERSION_MAX} characters.`);
            return;
          }
          answer({ snapshot: "bytes" in snapshot ? { bytes: snapshot.bytes, version: snapshot.version } : { content: snapshot.content, version: snapshot.version } });
        }, (error) => fail(error instanceof Error ? error.message : String(error)));
        return;
      }
      if (message.type === "resolve") {
        const answer = (payload) => {
          post({
            channel: OPENCHAMBER_SDK_CHANNEL,
            v: OPENCHAMBER_SDK_API_VERSION,
            type: "resolve-result",
            id: message.id,
            payload
          });
        };
        const handler = resolveHandler;
        if (!handler) {
          answer({ error: "This extension does not resolve commands." });
          return;
        }
        Promise.resolve().then(() => handler(message.payload)).then((item) => answer({ item: item ? clampAttachRequest(item) : null }), (error) => {
          const text = (error instanceof Error ? error.message : String(error)).trim();
          answer({ error: (text || "Command failed.").slice(0, GUEST_RESOLVE_ERROR_MAX) });
        });
        return;
      }
      const waiter = pending.get(message.id);
      if (!waiter)
        return;
      clearTimeout(waiter.timer);
      pending.delete(message.id);
      if (message.ok) {
        waiter.resolve(message.payload);
        return;
      }
      waiter.reject(new HostRequestError(message.code, message.error));
    };
    target.addEventListener("message", onMessage);
    post({
      channel: OPENCHAMBER_SDK_CHANNEL,
      v: OPENCHAMBER_SDK_API_VERSION,
      type: "hello"
    });
    const send = (message, timeoutMs = requestTimeoutMs) => {
      if (disposed || target.parent === target) {
        return Promise.reject(new HostRequestError("HOST_UNAVAILABLE", "No host frame. This page is not in an iframe."));
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(message.id);
          reject(new HostRequestError("HOST_TIMEOUT", "Host did not answer in time."));
        }, timeoutMs);
        pending.set(message.id, { resolve, reject, timer });
        post(message);
      });
    };
    const request = (message) => send(message).then(() => void 0);
    const envelope = { channel: OPENCHAMBER_SDK_CHANNEL, v: OPENCHAMBER_SDK_API_VERSION };
    const notify = (message) => {
      if (!disposed && target.parent !== target)
        post(message);
    };
    const requestFileSave = () => notify({ ...envelope, type: "file-save" });
    const postMicrophoneClose = () => {
      if (!disposed && target.parent !== target)
        post({ ...envelope, type: "microphone-close", id: nextId(ids) });
    };
    const openMicrophone = async () => {
      if (microphone)
        throw new HostRequestError("HOST_REJECTED", "The microphone is already open in this frame.");
      if (lastReady?.features?.microphone !== true) {
        throw new HostRequestError("UNSUPPORTED", "This OpenChamber cannot share the microphone with extensions.");
      }
      const AudioContextCtor = globalThis.AudioContext;
      if (typeof AudioContextCtor !== "function")
        throw new HostRequestError("UNSUPPORTED", "This frame has no Web Audio.");
      const context = new AudioContextCtor();
      if (context.sampleRate < GUEST_MICROPHONE_SAMPLE_RATE_MIN || context.sampleRate > GUEST_MICROPHONE_SAMPLE_RATE_MAX) {
        void context.close().catch(() => void 0);
        throw new HostRequestError("UNSUPPORTED", `Audio at ${context.sampleRate} Hz is not supported.`);
      }
      const resumed = context.state === "suspended" ? context.resume().catch(() => void 0) : void 0;
      const queue = createSampleQueue(Math.round(context.sampleRate / 4));
      const processor = context.createScriptProcessor(1024, 1, 1);
      processor.onaudioprocess = (event) => queue.pull(event.outputBuffer.getChannelData(0));
      const destination = context.createMediaStreamDestination();
      processor.connect(destination);
      const endedListeners = /* @__PURE__ */ new Set();
      const open = {
        queue,
        endedListeners,
        release: () => {
          processor.onaudioprocess = null;
          processor.disconnect();
          queue.clear();
          for (const track of destination.stream.getTracks())
            track.stop();
          void context.close().catch(() => void 0);
        }
      };
      microphone = open;
      try {
        const result = await send({ ...envelope, type: "microphone-open", id: nextId(ids), payload: { sampleRate: context.sampleRate } }, GUEST_MICROPHONE_OPEN_TIMEOUT_MS);
        if (!result || !("opened" in result) || result.opened !== true) {
          throw new HostRequestError("HOST_REJECTED", "Host did not open the microphone.");
        }
        await resumed;
        if (microphone !== open)
          throw new HostRequestError("DISCONNECTED", "The microphone closed while it was opening.");
      } catch (error) {
        if (microphone === open)
          microphone = null;
        open.release();
        postMicrophoneClose();
        throw error;
      }
      return {
        stream: destination.stream,
        close: () => {
          if (microphone !== open)
            return;
          microphone = null;
          open.release();
          postMicrophoneClose();
        },
        onEnded: (listener) => {
          endedListeners.add(listener);
          return () => {
            endedListeners.delete(listener);
          };
        }
      };
    };
    const onSaveShortcut = (event) => {
      if (!isKeyEvent(event) || !isSaveShortcut(event))
        return;
      event.preventDefault();
      requestFileSave();
    };
    const onPopoverEscape = (event) => {
      if (!isKeyEvent(event) || event.key !== "Escape" || lastReady?.surface !== "popover" || !lastReady.popover)
        return;
      event.preventDefault();
      void closePopover(lastReady.popover.id, "escape").catch(() => void 0);
    };
    const reportPopoverActivity = () => {
      const popover = lastReady?.surface === "popover" ? lastReady.popover : void 0;
      if (!popover)
        return;
      const active2 = popoverPointerActive || popoverFocusActive;
      if (popoverActivityReported === active2)
        return;
      popoverActivityReported = active2;
      void setPopoverAnchorActive(popover.id, active2).catch(() => void 0);
    };
    const onPopoverPointerOver = () => {
      if (lastReady?.surface !== "popover" || popoverPointerActive)
        return;
      popoverPointerActive = true;
      reportPopoverActivity();
    };
    const onPopoverPointerOut = (event) => {
      if (lastReady?.surface !== "popover" || event.relatedTarget !== null || !popoverPointerActive)
        return;
      popoverPointerActive = false;
      reportPopoverActivity();
    };
    const onPopoverFocus = () => {
      if (lastReady?.surface !== "popover" || popoverFocusActive)
        return;
      popoverFocusActive = true;
      reportPopoverActivity();
    };
    const onPopoverBlur = () => {
      if (lastReady?.surface !== "popover" || !popoverFocusActive)
        return;
      popoverFocusActive = false;
      reportPopoverActivity();
    };
    const requireIdentity = (value, maximum = 1024) => {
      if (!value.trim() || value.length > maximum)
        throw new HostRequestError("HOST_REJECTED", `Identity must contain 1 to ${maximum} characters.`);
    };
    const readWorkspace = async (query) => {
      if (query.kind !== "projects")
        requireIdentity(query.projectId);
      const result = await send({ ...envelope, type: "workspace-read", id: nextId(ids), payload: query });
      if (!result || !("kind" in result) || !("state" in result) || result.kind !== query.kind) {
        throw new HostRequestError("HOST_REJECTED", "Host did not return workspace data.");
      }
      return result;
    };
    const subscribeWorkspace = async (query, listener) => {
      if (query.kind !== "projects")
        requireIdentity(query.projectId);
      const subscriptionId = nextId(ids);
      workspaceListeners.set(subscriptionId, listener);
      try {
        await request({ ...envelope, type: "workspace-subscribe", id: nextId(ids), payload: { subscriptionId, query } });
      } catch (error) {
        workspaceListeners.delete(subscriptionId);
        if (!disposed)
          post({ ...envelope, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        throw error;
      }
      return () => {
        if (!workspaceListeners.delete(subscriptionId) || disposed)
          return;
        post({ ...envelope, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
      };
    };
    const subscribeShells = async (scope, listener) => {
      if (scope.kind === "session")
        requireIdentity(scope.sessionId);
      if (scope.kind === "project")
        requireIdentity(scope.projectId);
      const subscriptionId = nextId(ids);
      shellsListeners.set(subscriptionId, listener);
      try {
        await request({ ...envelope, type: "shells-subscribe", id: nextId(ids), payload: { subscriptionId, scope } });
      } catch (error) {
        shellsListeners.delete(subscriptionId);
        if (!disposed)
          post({ ...envelope, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        throw error;
      }
      return () => {
        if (!shellsListeners.delete(subscriptionId) || disposed)
          return;
        post({ ...envelope, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
      };
    };
    const storage = async (payload) => {
      if ("key" in payload && (payload.key.length === 0 || payload.key.length > GUEST_STORAGE_KEY_MAX)) {
        throw new HostRequestError("HOST_REJECTED", "Storage key must contain 1 to 128 characters.");
      }
      if (payload.op === "set" && !isJsonValue(payload.value)) {
        throw new HostRequestError("HOST_REJECTED", "Storage values must be JSON.");
      }
      if (payload.op === "set" && new TextEncoder().encode(JSON.stringify(payload.value)).length > GUEST_STORAGE_VALUE_BYTES) {
        throw new HostRequestError("HOST_REJECTED", "Storage value exceeds 64 KiB.");
      }
      if (payload.scope === "device" && lastReady?.features?.deviceStorage !== true) {
        throw new HostRequestError("UNSUPPORTED", "This host does not support device storage.");
      }
      const result = await send({ ...envelope, type: "storage", id: nextId(ids), payload });
      if (!result || !("storage" in result) || result.op !== payload.op)
        throw new HostRequestError("HOST_REJECTED", "Host did not return storage data.");
      return result;
    };
    const closePopover = (id, reason) => lastReady?.features?.popovers !== true && !(lastReady?.surface === "popover" && lastReady.popover?.id === id) ? Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers.")) : request({ ...envelope, type: "popover-close", id: nextId(ids), payload: reason ? { id, reason } : { id } });
    const setPopoverAnchorActive = (id, active2) => lastReady?.features?.popovers !== true && !(lastReady?.surface === "popover" && lastReady.popover?.id === id) ? Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers.")) : request({ ...envelope, type: "popover-anchor", id: nextId(ids), payload: { id, active: active2 } });
    target.addEventListener("keydown", onPopoverEscape, true);
    target.addEventListener("pointerover", onPopoverPointerOver);
    target.addEventListener("pointermove", onPopoverPointerOver);
    target.addEventListener("pointerout", onPopoverPointerOut);
    target.addEventListener("focus", onPopoverFocus);
    target.addEventListener("blur", onPopoverBlur);
    return {
      onAction: (handler) => {
        actionHandler = handler;
        return () => {
          if (actionHandler === handler)
            actionHandler = null;
        };
      },
      listProjects: async () => {
        const result = await readWorkspace({ kind: "projects" });
        if (result.kind !== "projects")
          throw new HostRequestError("HOST_REJECTED", "Expected projects.");
        return result;
      },
      listWorktrees: async (projectId) => {
        const result = await readWorkspace({ kind: "worktrees", projectId });
        if (result.kind !== "worktrees")
          throw new HostRequestError("HOST_REJECTED", "Expected worktrees.");
        return result;
      },
      listSessions: async (projectId) => {
        const result = await readWorkspace({ kind: "sessions", projectId });
        if (result.kind !== "sessions")
          throw new HostRequestError("HOST_REJECTED", "Expected sessions.");
        return result;
      },
      onProjects: (listener) => subscribeWorkspace({ kind: "projects" }, (snapshot) => {
        if (snapshot.kind === "projects")
          listener(snapshot);
      }),
      onWorktrees: (projectId, listener) => subscribeWorkspace({ kind: "worktrees", projectId }, (snapshot) => {
        if (snapshot.kind === "worktrees")
          listener(snapshot);
      }),
      onSessions: (projectId, listener) => subscribeWorkspace({ kind: "sessions", projectId }, (snapshot) => {
        if (snapshot.kind === "sessions")
          listener(snapshot);
      }),
      onRunningShells: (scope, listener) => subscribeShells(scope, listener),
      readShellOutput: async (shellId, options2) => {
        requireIdentity(shellId, GUEST_SHELL_ID_MAX);
        const cursor = options2?.cursor;
        if (cursor !== void 0 && (!Number.isInteger(cursor) || cursor < 0)) {
          throw new HostRequestError("HOST_REJECTED", "Shell output cursor must be a non-negative integer.");
        }
        const tailBytes = options2?.tailBytes;
        if (tailBytes !== void 0 && (!Number.isInteger(tailBytes) || tailBytes < 1 || tailBytes > GUEST_SHELL_OUTPUT_TAIL_MAX)) {
          throw new HostRequestError("HOST_REJECTED", `Shell output tailBytes must be an integer between 1 and ${GUEST_SHELL_OUTPUT_TAIL_MAX}.`);
        }
        const result = await send({ ...envelope, type: "shell-output", id: nextId(ids), payload: { shellId, cursor, tailBytes } });
        const output = result;
        if (!output || typeof output.output !== "string" || !Number.isFinite(output.cursor)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return shell output.");
        }
        return output;
      },
      stopShell: async (shellId) => {
        requireIdentity(shellId, GUEST_SHELL_ID_MAX);
        const result = await send({ ...envelope, type: "shell-stop", id: nextId(ids), payload: { shellId } });
        if (result?.stopped !== true)
          throw new HostRequestError("HOST_REJECTED", "Host did not stop the shell.");
        return { stopped: true };
      },
      openSession: async (sessionId2) => {
        requireIdentity(sessionId2);
        await request({ ...envelope, type: "open-session", id: nextId(ids), payload: { sessionId: sessionId2 } });
      },
      storage: {
        get: async (key, options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "get", key };
          if (scope)
            payload.scope = scope;
          const result = await storage(payload);
          return result.op === "get" && result.found ? result.value : void 0;
        },
        set: async (key, value, options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "set", key, value };
          if (scope)
            payload.scope = scope;
          await storage(payload);
        },
        delete: async (key, options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "delete", key };
          if (scope)
            payload.scope = scope;
          await storage(payload);
        },
        keys: async (options2) => {
          const scope = deviceStorageScope(options2);
          const payload = { op: "keys" };
          if (scope)
            payload.scope = scope;
          const result = await storage(payload);
          if (result.op !== "keys")
            throw new HostRequestError("HOST_REJECTED", "Expected storage keys.");
          return result.keys;
        }
      },
      onReady: (listener) => {
        readyListeners.add(listener);
        if (lastReady)
          listener(lastReady);
        return () => {
          readyListeners.delete(listener);
        };
      },
      onDirectory: (listener) => {
        directoryListeners.add(listener);
        if (lastReady)
          listener(lastReady.directory);
        return () => {
          directoryListeners.delete(listener);
        };
      },
      onSession: (listener) => {
        sessionListeners.add(listener);
        if (lastReady)
          listener(lastReady.session);
        return () => {
          sessionListeners.delete(listener);
        };
      },
      onSessionLifecycle: (listener) => {
        lifecycleListeners.add(listener);
        if (lastLifecycle)
          listener(lastLifecycle);
        return () => {
          lifecycleListeners.delete(listener);
        };
      },
      onConnection: (listener) => {
        connectionListeners.add(listener);
        if (lastReady)
          listener(lastReady.connection);
        return () => {
          connectionListeners.delete(listener);
        };
      },
      onSettings: (listener) => {
        settingsListeners.add(listener);
        if (lastReady)
          listener(lastReady.settings);
        return () => {
          settingsListeners.delete(listener);
        };
      },
      onItem: (listener) => {
        itemListeners.add(listener);
        if (lastReady)
          listener(lastReady.item);
        return () => {
          itemListeners.delete(listener);
        };
      },
      onBlock: (listener) => {
        blockListeners.add(listener);
        if (lastReady?.block)
          listener(lastReady.block);
        return () => {
          blockListeners.delete(listener);
        };
      },
      onServiceEvent: (listener) => {
        serviceEventListeners.add(listener);
        return () => {
          serviceEventListeners.delete(listener);
        };
      },
      onStatusControl: (listener) => {
        statusControlListeners.add(listener);
        return () => {
          statusControlListeners.delete(listener);
        };
      },
      onPopoverClosed: (listener) => {
        popoverClosedListeners.add(listener);
        return () => {
          popoverClosedListeners.delete(listener);
        };
      },
      setStatusControls: (controls) => {
        if (lastReady?.features?.statusControls !== true) {
          return Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support status controls."));
        }
        if (!isGuestStatusControls(controls)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", "Status controls must have unique bounded ids and valid selected options."));
        }
        return request({ ...envelope, type: "status-controls", id: nextId(ids), payload: { controls } });
      },
      openPopover: (payload) => {
        if (lastReady?.features?.popovers !== true) {
          return Promise.reject(new HostRequestError("UNSUPPORTED", "This host does not support popovers."));
        }
        if (!isGuestPopoverRequest(payload)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", "Popover requests need bounded geometry and JSON data."));
        }
        return request({ ...envelope, type: "popover-open", id: nextId(ids), payload });
      },
      closePopover,
      setPopoverAnchorActive,
      onResolve: (handler) => {
        resolveHandler = handler;
        return () => {
          if (resolveHandler === handler)
            resolveHandler = null;
        };
      },
      toast: (payload) => {
        const message = payload.message.trim();
        if (!message || message.length > GUEST_TOAST_MAX) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `Toast message must contain 1 to ${GUEST_TOAST_MAX} characters.`));
        }
        if (payload.copy && payload.copy !== true && (!payload.copy.text.length || payload.copy.text.length > GUEST_CLIPBOARD_TEXT_MAX)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `Toast copy text must contain 1 to ${GUEST_CLIPBOARD_TEXT_MAX} characters.`));
        }
        return request({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "toast",
          id: nextId(ids),
          payload: { ...payload, message }
        });
      },
      openUrl: (url) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "open-url",
        id: nextId(ids),
        payload: { url }
      }),
      ...guestNavigationCalls(request, () => nextId(ids), (message) => Promise.reject(new HostRequestError("HOST_REJECTED", message))),
      answerBlock: (text) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "block-answer",
        id: nextId(ids),
        payload: { text: text.trim().slice(0, GUEST_BLOCK_ANSWER_MAX) }
      }),
      openSurface: (surfaceId) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "open-surface",
        id: nextId(ids),
        payload: { surfaceId }
      }),
      writeClipboard: (text) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "clipboard-write",
        id: nextId(ids),
        payload: { text }
      }),
      compose: (payload) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "compose",
        id: nextId(ids),
        payload
      }),
      attach: (payload) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "attach",
        id: nextId(ids),
        payload: clampAttachRequest(payload)
      }),
      startSession: async (payload) => {
        if (payload.projectId !== void 0)
          requireIdentity(payload.projectId);
        const worktree = payload.worktree;
        if (worktree && worktree !== true) {
          if (worktree.kind === "existing")
            requireIdentity(worktree.directory);
          else {
            if (worktree.name !== void 0)
              requireIdentity(worktree.name, 200);
            if (worktree.baseBranch !== void 0)
              requireIdentity(worktree.baseBranch, 200);
          }
        }
        const result = await send({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "start-session",
          id: nextId(ids),
          payload: clampStartSessionRequest(payload)
        }, options.requestTimeoutMs ?? 18e4);
        if (!isStartSessionResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return a session.");
        }
        return result;
      },
      prompt: (payload) => send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "prompt",
        id: nextId(ids),
        payload: clampPromptRequest(payload)
      }).then((result) => {
        if (!isPromptResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return a prompt result.");
        }
        return result;
      }),
      sessionLink: (payload) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "session-link",
        id: nextId(ids),
        payload: clampAttachRequest(payload)
      }),
      close: () => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "close",
        id: nextId(ids)
      }),
      oauthStart: () => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "oauth-start",
        id: nextId(ids)
      }),
      oauthDisconnect: () => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "oauth-disconnect",
        id: nextId(ids)
      }),
      request: (payload) => (isGuestRequestPath(payload.path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "request",
        id: nextId(ids),
        payload
      }) : rejectBadPath()).then((result) => {
        if (!isGuestRequestResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host request result was empty.");
        }
        return result;
      }),
      serviceRequest: (payload) => (isGuestRequestPath(payload.path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "service-request",
        id: nextId(ids),
        payload
      }) : rejectBadPath()).then((result) => {
        if (!isGuestRequestResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host service request result was empty.");
        }
        return result;
      }),
      serviceStatus: () => send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "service-status",
        id: nextId(ids)
      }).then((result) => {
        if (!isServiceStatusResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return service status.");
        }
        return result;
      }),
      readFile: (path) => (isGuestFilePath(path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "file-read",
        id: nextId(ids),
        payload: { path }
      }) : rejectBadFilePath()).then((result) => {
        if (!isFileReadResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return file content.");
        }
        return result;
      }),
      writeFile: (path, content) => {
        if (!isGuestFilePath(path)) {
          return rejectBadFilePath();
        }
        if (content.length > GUEST_FILE_CONTENT_MAX) {
          return Promise.reject(new HostRequestError("FILE_TOO_LARGE", `Content is over ${GUEST_FILE_CONTENT_MAX} characters.`));
        }
        return send({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "file-write",
          id: nextId(ids),
          payload: { path, content }
        }).then((result) => {
          if (!isFileWriteResult(result)) {
            throw new HostRequestError("HOST_REJECTED", "Host did not confirm the write.");
          }
          return result;
        });
      },
      listDir: (path) => (isGuestFilePath(path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "file-list",
        id: nextId(ids),
        payload: { path }
      }) : rejectBadFilePath()).then((result) => {
        if (!isFileListResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return directory entries.");
        }
        return result;
      }),
      stat: (path) => (isGuestFilePath(path) ? send({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "file-stat",
        id: nextId(ids),
        payload: { path }
      }) : rejectBadFilePath()).then((result) => {
        if (!isFileStatResult(result)) {
          throw new HostRequestError("HOST_REJECTED", "Host did not return file status.");
        }
        return result;
      }),
      generate: (input) => {
        const prompt = input.prompt.trim();
        const system = input.system?.trim();
        if (prompt.length === 0 || prompt.length > GUEST_GENERATE_PROMPT_MAX) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `Prompt must be 1 to ${GUEST_GENERATE_PROMPT_MAX} characters.`));
        }
        if (system !== void 0 && (system.length === 0 || system.length > GUEST_GENERATE_SYSTEM_MAX)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", `System prompt must be 1 to ${GUEST_GENERATE_SYSTEM_MAX} characters.`));
        }
        const maxOutputTokens = input.maxOutputTokens === void 0 ? void 0 : Math.min(GUEST_GENERATE_OUTPUT_TOKENS_MAX, Math.max(1, Math.floor(input.maxOutputTokens)));
        if (maxOutputTokens !== void 0 && !Number.isFinite(maxOutputTokens)) {
          return Promise.reject(new HostRequestError("HOST_REJECTED", "maxOutputTokens must be a number."));
        }
        const payload = { prompt };
        if (system !== void 0)
          payload.system = system;
        if (maxOutputTokens !== void 0)
          payload.maxOutputTokens = maxOutputTokens;
        return send({
          channel: OPENCHAMBER_SDK_CHANNEL,
          v: OPENCHAMBER_SDK_API_VERSION,
          type: "generate",
          id: nextId(ids),
          payload
        }, options.requestTimeoutMs ?? GUEST_GENERATE_TIMEOUT_MS).then((result) => {
          if (!isGenerateResult(result)) {
            throw new HostRequestError("HOST_REJECTED", "Host did not return generated text.");
          }
          return result;
        });
      },
      onLateGenerateResult: (listener) => {
        lateGenerateListeners.add(listener);
        for (const result of unclaimedLateGenerate.splice(0))
          emit([listener], result);
        listenForLateGenerate();
        return () => {
          lateGenerateListeners.delete(listener);
        };
      },
      openMicrophone,
      setBadge: (count) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "badge",
        id: nextId(ids),
        payload: { count: clampBadgeCount(count) }
      }),
      setHeight: (height) => request({
        channel: OPENCHAMBER_SDK_CHANNEL,
        v: OPENCHAMBER_SDK_API_VERSION,
        type: "resize",
        id: nextId(ids),
        payload: { height: clampFrameHeight(height) }
      }),
      onFileOpen: (listener) => {
        fileOpenListeners.add(listener);
        if (!saveShortcutInstalled) {
          saveShortcutInstalled = true;
          target.addEventListener("keydown", onSaveShortcut, true);
        }
        if (lastFile)
          listener(lastFile);
        return () => {
          fileOpenListeners.delete(listener);
        };
      },
      onFileSnapshot: (handler) => {
        fileSnapshotHandler = handler;
        return () => {
          if (fileSnapshotHandler === handler)
            fileSnapshotHandler = null;
        };
      },
      onFileSaved: (listener) => {
        fileSavedListeners.add(listener);
        return () => {
          fileSavedListeners.delete(listener);
        };
      },
      reportFileChange: (change) => notify({ ...envelope, type: "file-change", payload: { dirty: change.dirty, edited: change.edited } }),
      requestFileSave,
      reportFileUnsupported: () => notify({ ...envelope, type: "file-unsupported" }),
      dispose: () => {
        for (const subscriptionId of workspaceListeners.keys()) {
          post({ ...envelope, type: "workspace-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        }
        workspaceListeners.clear();
        for (const subscriptionId of shellsListeners.keys()) {
          post({ ...envelope, type: "shells-unsubscribe", id: nextId(ids), payload: { subscriptionId } });
        }
        shellsListeners.clear();
        if (microphone) {
          postMicrophoneClose();
          microphone.release();
          microphone = null;
        }
        disposed = true;
        resolveHandler = null;
        actionHandler = null;
        fileSnapshotHandler = null;
        fileOpenListeners.clear();
        fileSavedListeners.clear();
        if (saveShortcutInstalled)
          target.removeEventListener("keydown", onSaveShortcut, true);
        target.removeEventListener("message", onMessage);
        target.removeEventListener("keydown", onPopoverEscape, true);
        target.removeEventListener("pointerover", onPopoverPointerOver);
        target.removeEventListener("pointermove", onPopoverPointerOver);
        target.removeEventListener("pointerout", onPopoverPointerOut);
        target.removeEventListener("focus", onPopoverFocus);
        target.removeEventListener("blur", onPopoverBlur);
        for (const waiter of pending.values()) {
          clearTimeout(waiter.timer);
          waiter.reject(new HostRequestError("HOST_UNAVAILABLE", "Host client was disposed."));
        }
        pending.clear();
        readyListeners.clear();
        directoryListeners.clear();
        sessionListeners.clear();
        lifecycleListeners.clear();
        connectionListeners.clear();
        settingsListeners.clear();
        itemListeners.clear();
        blockListeners.clear();
        serviceEventListeners.clear();
        statusControlListeners.clear();
        popoverClosedListeners.clear();
        lateGenerateListeners.clear();
        unclaimedLateGenerate.length = 0;
      }
    };
  };

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/service-providers.js
  var BROWSER_CONTROL_ACTIONS = [
    "browser.open",
    "browser.snapshot",
    "browser.click",
    "browser.type",
    "browser.select",
    "browser.scroll",
    "browser.back",
    "browser.forward",
    "browser.inspect",
    "browser.capture",
    "browser.resize",
    "browser.close"
  ];
  var BROWSER_PROVIDER_IDLE_MS = 10 * 6e4;
  var CONTROL_ACTIONS = new Set(BROWSER_CONTROL_ACTIONS);
  var SOURCE_CONTROL_PROVIDER_IDLE_MS = 10 * 6e4;
  var NOTIFICATIONS_PROVIDER_IDLE_MS = 10 * 6e4;
  var TRACKER_PROVIDER_IDLE_MS = 10 * 6e4;
  var QUOTA_PROVIDER_IDLE_MS = 10 * 6e4;

  // ../../../../home/sam/Documents/GitHub/design-chamber/node_modules/@openchamber/sdk/dist/service-surface.js
  var SURFACE_CONTROLLERS = ["none", "agent", "user"];
  var CONTROLLERS = new Set(SURFACE_CONTROLLERS);

  // src/shared/api.ts
  var API_ERROR_STATUS = {
    unauthorized: 401,
    "bad-request": 400,
    "bad-path": 400,
    "bad-slug": 400,
    "not-found": 404,
    conflict: 409,
    stale: 409,
    "too-large": 413,
    "no-html": 422,
    invalid: 422,
    "read-only": 422,
    internal: 500
  };
  var isApiErrorCode = (value) => typeof value === "string" && Object.hasOwn(API_ERROR_STATUS, value);
  var BOARD_EXPORT_KINDS = Object.freeze(["board-png", "board-pdf", "board-svg", "board-zip", "board-import"]);
  var DATA_EXPORT_KINDS = Object.freeze(["data-png", "data-pdf", "data-html", "data-csv"]);
  var ROUTE_OWNERS = {
    "GET /health": "WP0",
    "GET /settings": "WP1",
    "PUT /settings": "WP1",
    "GET /changes": "WP1",
    "GET /designs": "WP1",
    "POST /designs": "WP1",
    "GET /designs/:slug": "WP1",
    "PATCH /designs/:slug": "WP1",
    "DELETE /designs/:slug": "WP1",
    "POST /designs/:slug/comments": "WP1",
    "PATCH /designs/:slug/comments/:id": "WP1",
    "DELETE /designs/:slug/comments/:id": "WP1",
    "POST /designs/:slug/comments/mark-sent": "WP1",
    "POST /uploads": "WP1",
    "PUT /uploads/:id/:index": "WP1",
    "DELETE /uploads/:id": "WP1",
    "GET /outbox": "WP1",
    "PUT /outbox": "WP1",
    "DELETE /outbox": "WP1",
    "DELETE /agent/skill": "U2",
    "POST /loose/import": "WP1",
    "GET /designs/:slug/render": "WP2",
    "GET /designs/:slug/render/chunk": "WP2",
    "GET /designs/:slug/source": "WP2",
    "GET /designs/:slug/thumbnail": "WP2",
    "POST /designs/:slug/thumbnail/refresh": "WP2",
    "GET /designs/:slug/versions": "WP2",
    "POST /designs/:slug/versions": "WP2",
    "POST /versions/turn": "WP2",
    "GET /designs/:slug/versions/:vid/diff": "WP2",
    "POST /designs/:slug/versions/:vid/restore": "WP2",
    "POST /designs/:slug/export": "WP2",
    "POST /reveal": "WP2",
    "GET /designs/:slug/checks": "WP2",
    "POST /designs/:slug/checks/run": "WP2",
    "GET /presets": "WP3",
    "POST /chip": "WP3",
    "POST /designs/:slug/prompt": "WP3",
    "POST /pages/from-message": "WP3",
    "POST /pages/from-file": "WP3",
    "DELETE /open-request": "WP3",
    "POST /open-request": "WP3",
    "POST /session-events": "U4",
    "POST /mentions/search": "U6",
    "POST /mentions/resolve": "U6",
    "GET /status/designs": "U5",
    "POST /designs/:slug/edits": "P2",
    "POST /designs/:slug/edits/:id/undo": "P2",
    "GET /designs/:slug/tokens": "P2",
    "POST /designs/:slug/hand-edits/clear": "P2",
    "GET /designs/:slug/page-state": "P2",
    "PATCH /designs/:slug/page-state": "P2",
    "DELETE /designs/:slug/page-state": "P2",
    "GET /systems": "P25",
    "POST /systems": "P25",
    "GET /systems/:id": "P25",
    "PATCH /systems/:id": "P25",
    "DELETE /systems/:id": "P25",
    "POST /systems/:id/edits": "P25",
    "POST /systems/:id/edits/:eid/undo": "P25",
    "POST /systems/:id/hand-edits/clear": "P25",
    "POST /systems/:id/assets": "P25",
    "POST /systems/:id/assets/from-folder": "P25",
    "GET /systems/:id/board": "P25",
    "GET /systems/:id/board/chunk": "P25",
    "GET /systems/:id/versions": "P25",
    "GET /systems/:id/versions/:vid/diff": "P25",
    "POST /systems/:id/versions/:vid/restore": "P25",
    "POST /systems/:id/prompt": "P25",
    "GET /systems/:id/checks": "P25",
    "POST /system-scans": "P25",
    "GET /system-scans/:scanId": "P25",
    "DELETE /system-scans/:scanId": "P25",
    "POST /systems/:id/resync": "P25",
    "GET /designs/:slug/system": "P25",
    "GET /designs/:slug/system/preview": "P25",
    "POST /designs/:slug/system": "P25",
    "GET /folders": "P25",
    "POST /folders": "P25",
    "PATCH /folders/:folderId": "P25",
    "DELETE /folders/:folderId": "P25",
    "POST /folders/:folderId/undelete": "P25",
    "POST /folders/:folderId/designs": "P25",
    "POST /systems/chip": "P25",
    "GET /system-builds/:ticket": "P25",
    "GET /systems/:id/living-page": "P25",
    "GET /systems/:id/proposals/:proposalId": "P25",
    "GET /systems/:id/living-page/render": "P25",
    "GET /systems/:id/living-page/render/chunk": "P25",
    "POST /systems/:id/build/stop": "P25",
    "POST /system-stops/:undoId/undo": "P25",
    "POST /memberships": "P26",
    "POST /systems/register": "P26",
    "PUT /view": "UP",
    // system-builder-depth Phase 2 (§13 T12a)
    "GET /systems/:id/screens/render": "SBD",
    "GET /systems/:id/screens/render/chunk": "SBD",
    // system-builder-depth Phase 3 (§13 T19, T20)
    "GET /systems/:id/export": "SBD3",
    "POST /systems/:id/export": "SBD3",
    "GET /systems/:id/comments": "SBD3",
    "POST /systems/:id/comments": "SBD3",
    "PATCH /systems/:id/comments/:commentId": "SBD3",
    "DELETE /systems/:id/comments/:commentId": "SBD3",
    "POST /systems/:id/comments/mark-sent": "SBD3",
    // Phase 3: ways out (phase-3-technical.md §4); T0 stubs until WP-A2, WP-E, WP-H and WP-I build them.
    "POST /designs/:slug/export-plan": "P3",
    "POST /export-jobs": "P3",
    "GET /export-jobs": "P3",
    "GET /export-jobs/:jobId": "P3",
    "DELETE /export-jobs/:jobId": "P3",
    "GET /designs/:slug/handoff": "P3",
    "POST /designs/:slug/handoff/started": "P3",
    "GET /designs/:slug/references": "P3",
    "POST /designs/:slug/references": "P3",
    "PATCH /designs/:slug/references": "P3",
    "GET /designs/:slug/references/preview": "P3",
    "POST /designs/:slug/references/remove": "P3",
    "POST /designs/:slug/references/undo": "P3",
    "POST /designs/:slug/references/told": "P3",
    "POST /capture-check": "P3",
    // Watch the agent build (part 5); stubs until B3.
    "GET /designs/:slug/kept": "WATCH",
    "POST /designs/:slug/kept": "WATCH",
    "POST /artifacts": "P4L",
    "GET /designs/:slug/versions/:vid/layout": "P4L",
    "GET /systems/:id/review-updates": "P4L",
    "POST /systems/:id/review-updates": "P4L",
    "POST /systems/:id/review-updates/undo": "P4L",
    "GET /systems/:id/files": "P4L",
    "GET /systems/:id/code-changed": "P4L",
    // Phase 4 whiteboard (WB §5); W-T0 stubs until W1 (rows 1 to 3), W2 (4 to 14), W6 (15 to 21) and W8 (22 to 24).
    "GET /whiteboards/:slug/board": "P4W",
    "GET /whiteboards/:slug/board/chunk": "P4W",
    "POST /whiteboards/:slug/board/patch": "P4W",
    "POST /whiteboards/:slug/media-uploads": "P4W",
    "PUT /whiteboards/:slug/media-uploads/:uploadId/:index": "P4W",
    "POST /whiteboards/:slug/media-uploads/:uploadId/finish": "P4W",
    "DELETE /whiteboards/:slug/media-uploads/:uploadId": "P4W",
    "GET /whiteboards/:slug/media": "P4W",
    "GET /whiteboards/:slug/media/list": "P4W",
    "GET /whiteboards/:slug/media/preview": "P4W",
    "PUT /whiteboards/:slug/media/poster": "P4W",
    "POST /whiteboards/:slug/media/clean": "P4W",
    "POST /whiteboards/:slug/media/clean/undo": "P4W",
    "POST /whiteboards/:slug/media/copy": "P4W",
    "GET /board-templates": "P4W",
    "POST /board-templates": "P4W",
    "DELETE /board-templates/:templateId": "P4W",
    "POST /whiteboard-imports": "P4W",
    "PUT /whiteboard-imports/:uploadId/:index": "P4W",
    "POST /whiteboard-imports/:uploadId/finish": "P4W",
    "DELETE /whiteboard-imports/:uploadId": "P4W",
    "GET /whiteboards/:slug/embed": "P4W",
    "GET /whiteboards/:slug/embed/chunk": "P4W",
    "POST /whiteboards/:slug/embed/snapshot": "P4W",
    // Phase 4 Data (DATA §4); T0-D stubs until the work packages of DATA §18 build them (WP-D1d rows 1 to 10 and 19).
    "GET /data/:slug": "P4D",
    "POST /data/:slug/query": "P4D",
    "POST /data/:slug/trace": "P4D",
    "POST /data/:slug/rows": "P4D",
    "GET /data/:slug/parts/:part/picture": "P4D",
    "POST /data/:slug/sources/preview": "P4D",
    "POST /data/:slug/sources": "P4D",
    "POST /data/:slug/sources/:dataset/replace": "P4D",
    "POST /data/:slug/sources/:dataset/remove": "P4D",
    "POST /data/:slug/sources/undo": "P4D",
    "GET /data/:slug/approvals": "P4D",
    "POST /data/:slug/approvals": "P4D",
    "DELETE /data/:slug/approvals/:dataset": "P4D",
    "POST /data/:slug/held/:dataset": "P4D",
    "POST /data/:slug/refresh": "P4D",
    "GET /data/:slug/refresh": "P4D",
    "DELETE /data/:slug/refresh/:runId": "P4D",
    "POST /data/:slug/refresh/:runId/wait": "P4D",
    "PATCH /data/:slug/settings": "P4D",
    "POST /data/:slug/edits": "P4D",
    "PATCH /data/:slug/saved/:dataset": "P4D",
    "POST /data/:slug/saved/:dataset/undo": "P4D",
    "POST /data/:slug/duplicate": "P4D",
    "GET /designs/:slug/drawings": "DRAW",
    "GET /designs/:slug/drawings/chunk": "DRAW",
    "POST /designs/:slug/drawings/patch": "DRAW"
  };
  var ROUTE_KEYS = Object.keys(ROUTE_OWNERS);
  var RAW_TEXT_ROUTES = /* @__PURE__ */ new Set([
    "GET /designs/:slug/render/chunk",
    "GET /systems/:id/board/chunk",
    "GET /systems/:id/living-page/render/chunk",
    // system-builder-depth Phase 2 (§13 T12a)
    "GET /systems/:id/screens/render/chunk",
    // Phase 4 whiteboard (WB §5 rows 2 and 23): render-chunk answers, as the design render chunk.
    "GET /whiteboards/:slug/board/chunk",
    "GET /whiteboards/:slug/embed/chunk",
    "GET /designs/:slug/drawings/chunk"
  ]);
  var splitRouteKey = (key) => {
    const space = key.indexOf(" ");
    return { method: key.slice(0, space), pattern: key.slice(space + 1) };
  };
  var routePath = (key, params) => {
    const values = params;
    return splitRouteKey(key).pattern.replace(/:([A-Za-z]+)/g, (_match, name) => {
      const value = values[name];
      if (value === void 0 || value === "") throw new Error(`Missing path parameter "${name}" for ${key}.`);
      return encodeURIComponent(value);
    });
  };

  // src/guest/service-client.ts
  var ServiceError = class extends Error {
    constructor(code, message, status = null) {
      super(message);
      __publicField(this, "code");
      /** HTTP status from the service; null when the request never got an answer. */
      __publicField(this, "status");
      this.name = "ServiceError";
      this.code = code;
      this.status = status;
    }
  };
  var isServiceError = (error, code) => error instanceof ServiceError && (code === void 0 || error.code === code);
  var HOST_MESSAGES = {
    NO_SERVICE: "The Design Chamber service is not running. Allow the local service in Settings \u2192 Extensions, then try again.",
    SERVICE_FAILED: "The Design Chamber service stopped unexpectedly. Try again; if it keeps failing, re-enable the extension.",
    HOST_TIMEOUT: "The Design Chamber service took too long to answer. Try again.",
    REQUEST_FAILED: "The Design Chamber service did not answer. Try again.",
    RESPONSE_TOO_LARGE: "The answer from the Design Chamber service was too large to load.",
    DISABLED: "Design Chamber is paused. Turn it back on in Settings \u2192 Extensions.",
    HOST_UNAVAILABLE: "OpenChamber is not reachable from this view. Reopen the panel."
  };
  var toServiceError = (error) => {
    if (error instanceof ServiceError) return error;
    if (error instanceof HostRequestError) return new ServiceError(error.code, HOST_MESSAGES[error.code] ?? error.message);
    return new ServiceError("REQUEST_FAILED", error instanceof Error && error.message ? error.message : "The Design Chamber service did not answer. Try again.");
  };
  var errorFromAnswer = (answer) => {
    try {
      const body = JSON.parse(answer.body);
      if (typeof body === "object" && body !== null && "error" in body && "message" in body) {
        const { error, message } = body;
        if (isApiErrorCode(error) && typeof message === "string" && message !== "") return new ServiceError(error, message, answer.status);
      }
    } catch {
    }
    return new ServiceError(answer.status === 401 ? "unauthorized" : "internal", `The Design Chamber service answered with an error (${answer.status}). Try again.`, answer.status);
  };
  var queryOf = (query) => {
    if (!query) return void 0;
    const out = {};
    for (const [name, value] of Object.entries(query)) if (value !== void 0) out[name] = value;
    return Object.keys(out).length > 0 ? out : void 0;
  };
  var utf8Length = (text) => {
    let bytes = 0;
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      if (code < 128) bytes += 1;
      else if (code < 2048) bytes += 2;
      else if (code >= 55296 && code <= 56319 && index + 1 < text.length) {
        const next = text.charCodeAt(index + 1);
        if (next >= 56320 && next <= 57343) {
          bytes += 4;
          index += 1;
        } else bytes += 3;
      } else bytes += 3;
    }
    return bytes;
  };
  var BODY_OVERHEAD = '{"data":""}'.length;
  var escapedCost = (codePoint) => {
    const code = codePoint.charCodeAt(0);
    if (codePoint.length === 1 && code >= 32 && code < 127 && code !== 34 && code !== 92) return [1, 1];
    const escaped = JSON.stringify(codePoint).slice(1, -1);
    return [escaped.length, utf8Length(escaped)];
  };
  var splitUploadChunks = (text, maxChars = UPLOAD_CHUNK_MAX_CHARS, maxBytes = UPLOAD_CHUNK_MAX_BYTES) => {
    const chunks = [];
    let start = 0;
    let chars = 2;
    let bytes = BODY_OVERHEAD;
    let index = 0;
    while (index < text.length) {
      const code = text.charCodeAt(index);
      const width = code >= 55296 && code <= 56319 && index + 1 < text.length && (text.charCodeAt(index + 1) & 64512) === 56320 ? 2 : 1;
      const [costChars, costBytes] = escapedCost(text.slice(index, index + width));
      if (index > start && (chars + costChars > maxChars || bytes + costBytes > maxBytes)) {
        chunks.push(text.slice(start, index));
        start = index;
        chars = 2;
        bytes = BODY_OVERHEAD;
      }
      chars += costChars;
      bytes += costBytes;
      index += width;
    }
    if (index > start) chunks.push(text.slice(start));
    return chunks;
  };
  var BASE64_CHUNK_BYTES = 44997;
  var BASE64_PIECE_BYTES = 8190;
  var base64Of = (bytes) => {
    let text = "";
    for (let at = 0; at < bytes.length; at += BASE64_PIECE_BYTES) {
      text += btoa(String.fromCharCode(...bytes.subarray(at, at + BASE64_PIECE_BYTES)));
    }
    return text;
  };
  var encodeBase64Chunks = (bytes, chunkBytes = BASE64_CHUNK_BYTES) => {
    const chunks = [];
    for (let at = 0; at < bytes.length; at += chunkBytes) chunks.push(base64Of(bytes.subarray(at, at + chunkBytes)));
    return chunks;
  };
  var mapLimit = async (items, limit, run) => {
    const out = new Array(items.length);
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        out[index] = await run(items[index]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
  };
  var THUMB_CACHE_MAX = 200;
  var createServiceClient = (transport, options = {}) => {
    const renderCacheMax = options.renderCacheBytes ?? GUEST_RENDER_CACHE_MAX_BYTES;
    const renders = /* @__PURE__ */ new Map();
    let renderBytes = 0;
    const inflight = /* @__PURE__ */ new Map();
    const thumbs = /* @__PURE__ */ new Map();
    const call = async (key, ...args) => {
      const request = args[0] ?? {};
      const { method } = splitRouteKey(key);
      const path = routePath(key, request.params ?? {});
      const guestRequest = { method, path };
      const query = queryOf(request.query);
      if (query) guestRequest.query = query;
      if (request.body !== void 0) guestRequest.body = JSON.stringify(request.body);
      let answer;
      try {
        answer = await transport.serviceRequest(guestRequest);
      } catch (error) {
        throw toServiceError(error);
      }
      if (answer.status < 200 || answer.status >= 300) throw errorFromAnswer(answer);
      if (RAW_TEXT_ROUTES.has(key)) return answer.body;
      try {
        return JSON.parse(answer.body);
      } catch {
        throw new ServiceError("bad-response", "The Design Chamber service sent an answer that could not be read. Try again.", answer.status);
      }
    };
    const remember = (doc) => {
      if (renders.has(doc.meta.key)) return;
      renders.set(doc.meta.key, doc);
      renderBytes += doc.meta.bytes;
      for (const [key, old] of renders) {
        if (renderBytes <= renderCacheMax || renders.size <= 1) break;
        renders.delete(key);
        renderBytes -= old.meta.bytes;
      }
    };
    const fetchRender = async (slug, screen, version) => {
      const query = {};
      if (screen) query.screen = screen;
      if (version) query.version = version;
      const meta = await call("GET /designs/:slug/render", { params: { slug }, query });
      const cached = renders.get(meta.key);
      if (cached) {
        renders.delete(meta.key);
        renders.set(meta.key, cached);
        return cached;
      }
      const indexes = Array.from({ length: meta.chunks }, (_, n) => n);
      const parts = await mapLimit(
        indexes,
        RENDER_CHUNK_CONCURRENCY,
        (n) => call("GET /designs/:slug/render/chunk", { params: { slug }, query: { key: meta.key, n: String(n) } })
      );
      const doc = { meta, html: parts.join("") };
      remember(doc);
      return doc;
    };
    const loadRender = (slug, screen = null, version = null) => {
      const id = `${slug}\0${screen ?? ""}\0${version ?? ""}`;
      const running = inflight.get(id);
      if (running) return running;
      const task = (async () => {
        try {
          return await fetchRender(slug, screen, version);
        } catch (error) {
          if (isServiceError(error, "stale")) return fetchRender(slug, screen, version);
          throw error;
        }
      })().finally(() => inflight.delete(id));
      inflight.set(id, task);
      return task;
    };
    const fetchBoard = async (id, version, scheme) => {
      const query = { scheme };
      if (version) query.version = version;
      const meta = await call("GET /systems/:id/board", { params: { id }, query });
      const cached = renders.get(meta.key);
      if (cached) {
        renders.delete(meta.key);
        renders.set(meta.key, cached);
        return cached;
      }
      const indexes = Array.from({ length: meta.chunks }, (_, n) => n);
      const parts = await mapLimit(
        indexes,
        RENDER_CHUNK_CONCURRENCY,
        (n) => call("GET /systems/:id/board/chunk", { params: { id }, query: { key: meta.key, n: String(n) } })
      );
      const doc = { meta, html: parts.join("") };
      remember(doc);
      return doc;
    };
    const loadBoard = (id, version = null, scheme = "light") => {
      const key = `board\0${id}\0${version ?? ""}\0${scheme}`;
      const running = inflight.get(key);
      if (running) return running;
      const task = (async () => {
        try {
          return await fetchBoard(id, version, scheme);
        } catch (error) {
          if (isServiceError(error, "stale")) return fetchBoard(id, version, scheme);
          throw error;
        }
      })().finally(() => inflight.delete(key));
      inflight.set(key, task);
      return task;
    };
    const fetchSystemScreen = async (id, screen, options2) => {
      const query = { screen, scheme: options2.scheme ?? "light" };
      if (options2.version) query.version = options2.version;
      if (options2.proposal) query.proposal = options2.proposal;
      const meta = await call("GET /systems/:id/screens/render", { params: { id }, query });
      const cached = renders.get(meta.key);
      if (cached) {
        renders.delete(meta.key);
        renders.set(meta.key, cached);
        return cached;
      }
      const indexes = Array.from({ length: meta.chunks }, (_, n) => n);
      const parts = await mapLimit(
        indexes,
        RENDER_CHUNK_CONCURRENCY,
        (n) => call("GET /systems/:id/screens/render/chunk", { params: { id }, query: { key: meta.key, n: String(n) } })
      );
      const doc = { meta, html: parts.join("") };
      remember(doc);
      return doc;
    };
    const systemScreen = (id, screen, options2 = {}) => {
      const key = `screen\0${id}\0${screen}\0${options2.version ?? ""}\0${options2.proposal ?? ""}\0${options2.scheme ?? "light"}`;
      const running = inflight.get(key);
      if (running) return running;
      const task = (async () => {
        try {
          return await fetchSystemScreen(id, screen, options2);
        } catch (error) {
          if (isServiceError(error, "stale")) return fetchSystemScreen(id, screen, options2);
          throw error;
        }
      })().finally(() => inflight.delete(key));
      inflight.set(key, task);
      return task;
    };
    const upload = async (text) => {
      if (text.length > UPLOAD_TOTAL_MAX) {
        throw new ServiceError("too-large", `This text is too long to send to Design Chamber (over ${UPLOAD_TOTAL_MAX.toLocaleString("en-US")} characters).`);
      }
      const { uploadId } = await call("POST /uploads", { body: { total: text.length } });
      const chunks = splitUploadChunks(text);
      for (const [index, data2] of chunks.entries()) {
        await call("PUT /uploads/:id/:index", { params: { id: uploadId, index: String(index) }, body: { data: data2 } });
      }
      return uploadId;
    };
    const uploadBinary = async (file, onProgress) => {
      const chunks = encodeBase64Chunks(new Uint8Array(await file.arrayBuffer()));
      const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      if (total > BINARY_UPLOAD_TOTAL_MAX) {
        throw new ServiceError("too-large", "That file is larger than the 21 MB Design Chamber accepts.");
      }
      const { uploadId } = await call("POST /uploads", { body: { total, encoding: "base64" } });
      let sent = 0;
      try {
        for (const [index, data2] of chunks.entries()) {
          await call("PUT /uploads/:id/:index", { params: { id: uploadId, index: String(index) }, body: { data: data2 } });
          sent += data2.length;
          onProgress?.(total === 0 ? 1 : sent / total);
        }
      } catch (error) {
        await call("DELETE /uploads/:id", { params: { id: uploadId } }).catch(() => void 0);
        throw error;
      }
      return uploadId;
    };
    const thumbnail = async (slug, key = null) => {
      if (key) {
        const cached = thumbs.get(key);
        if (cached) return cached;
      }
      const answer = await call("GET /designs/:slug/thumbnail", { params: { slug } });
      if (answer.state === "ready" && answer.key && answer.png) {
        thumbs.set(answer.key, answer);
        const oldest = thumbs.keys().next();
        if (thumbs.size > THUMB_CACHE_MAX && !oldest.done) thumbs.delete(oldest.value);
      }
      return answer;
    };
    const getProposal = (systemId, proposalId) => call("GET /systems/:id/proposals/:proposalId", { params: { id: systemId, proposalId } });
    const stopBuild = (systemId, proposalId = null) => call("POST /systems/:id/build/stop", { params: { id: systemId }, body: { proposalId } });
    const undoStop = (undoId) => call("POST /system-stops/:undoId/undo", { params: { undoId }, body: {} });
    const loadLivingPage = (systemId) => call("GET /systems/:id/living-page", { params: { id: systemId } });
    const systemExportFormats = (systemId) => call("GET /systems/:id/export", { params: { id: systemId } });
    const exportSystemTokens = (systemId, formats) => call("POST /systems/:id/export", { params: { id: systemId }, body: formats === void 0 ? {} : { formats } });
    const systemComments = {
      list: (systemId) => call("GET /systems/:id/comments", { params: { id: systemId } }),
      add: (systemId, body) => call("POST /systems/:id/comments", { params: { id: systemId }, body }),
      update: (systemId, commentId, patch) => call("PATCH /systems/:id/comments/:commentId", { params: { id: systemId, commentId }, body: patch }),
      remove: (systemId, commentId) => call("DELETE /systems/:id/comments/:commentId", { params: { id: systemId, commentId } }),
      markSent: (systemId, ids) => call("POST /systems/:id/comments/mark-sent", { params: { id: systemId }, body: { ids } })
    };
    return { call, loadRender, loadBoard, systemScreen, upload, uploadBinary, thumbnail, getProposal, stopBuild, undoStop, loadLivingPage, systemExportFormats, exportSystemTokens, systemComments };
  };

  // src/guest/changes.ts
  var documentVisibility = () => {
    if (typeof document === "undefined") return null;
    return {
      hidden: () => document.hidden,
      onChange: (listener) => {
        document.addEventListener("visibilitychange", listener);
        return () => document.removeEventListener("visibilitychange", listener);
      }
    };
  };
  var defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  var nextBackoff = (current2) => Math.min(CHANGES_BACKOFF_MAX_MS, Math.max(CHANGES_BACKOFF_MIN_MS, current2 * 2));
  var createChangeFeed = (client2, options = {}) => {
    const wait = Math.min(options.waitMs ?? CHANGES_WAIT_MAX_MS, CHANGES_WAIT_MAX_MS);
    const sleep = options.sleep ?? defaultSleep;
    const visibility = options.visibility === void 0 ? documentVisibility() : options.visibility;
    const listeners = /* @__PURE__ */ new Set();
    const statusListeners = /* @__PURE__ */ new Set();
    let since = 0;
    let epoch = "";
    let generation = 0;
    let running = false;
    let status = { state: "stopped", error: null, retryInMs: null };
    let wakeVisible = null;
    let unwatchVisibility = null;
    const setStatus = (next) => {
      status = next;
      for (const listener of [...statusListeners]) listener(next);
    };
    const whenVisible = () => new Promise((resolve) => {
      if (!visibility || !visibility.hidden()) return resolve();
      wakeVisible = resolve;
    });
    const loop = async (mine) => {
      let backoff = CHANGES_BACKOFF_MIN_MS;
      while (running && mine === generation) {
        if (visibility?.hidden()) {
          setStatus({ state: "paused", error: null, retryInMs: null });
          await whenVisible();
          continue;
        }
        try {
          const answer = await client2.call("GET /changes", { query: { since: String(since), epoch, wait: String(wait) } });
          if (!running || mine !== generation) return;
          backoff = CHANGES_BACKOFF_MIN_MS;
          if (status.state !== "live") setStatus({ state: "live", error: null, retryInMs: null });
          const batch = { reset: answer.reset, events: answer.events, epoch: answer.epoch, seq: answer.seq };
          since = answer.seq;
          epoch = answer.epoch;
          if (batch.reset || batch.events.length > 0) for (const listener of [...listeners]) listener(batch);
        } catch (error) {
          if (!running || mine !== generation) return;
          setStatus({ state: "retrying", error: toServiceError(error), retryInMs: backoff });
          await sleep(backoff);
          backoff = nextBackoff(backoff);
        }
      }
    };
    return {
      start: () => {
        if (running) return;
        running = true;
        generation += 1;
        setStatus({ state: "connecting", error: null, retryInMs: null });
        unwatchVisibility = visibility?.onChange(() => {
          if (!visibility.hidden() && wakeVisible) {
            const wake = wakeVisible;
            wakeVisible = null;
            wake();
          }
        }) ?? null;
        void loop(generation);
      },
      stop: () => {
        if (!running) return;
        running = false;
        generation += 1;
        unwatchVisibility?.();
        unwatchVisibility = null;
        const wake = wakeVisible;
        wakeVisible = null;
        wake?.();
        setStatus({ state: "stopped", error: null, retryInMs: null });
      },
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      onStatus: (listener) => {
        statusListeners.add(listener);
        return () => statusListeners.delete(listener);
      },
      status: () => status
    };
  };

  // src/shared/agent/context.ts
  var VIEWPORT_TABLET = Object.freeze({ id: "tablet", label: "Tablet", width: 834, height: 1194 });
  var VIEWPORT_DESKTOP = Object.freeze({ id: "desktop", label: "Desktop", width: 1440, height: 900 });
  var clip = (text, max) => text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}\u2026`;
  var oneLine = (text) => text.replace(/[\s\u0085]+/g, " ").trim();

  // src/shared/agent/html-extract.ts
  var parseOpen = (line) => {
    const match = /^([ \t]*)(`{3,}|~{3,})(.*)$/.exec(line);
    if (!match) return null;
    const [, indent = "", marker = "", rest = ""] = match;
    if (marker.startsWith("`") && rest.includes("`")) return null;
    return { indent: indent.length, char: marker.charAt(0), length: marker.length, info: (rest.trim().split(/\s+/)[0] ?? "").toLowerCase() };
  };
  var closes = (line, fence) => {
    const trimmed = line.trim();
    return trimmed.length >= fence.length && [...trimmed].every((char) => char === fence.char);
  };
  var fencedBlocks = (text) => {
    const blocks = [];
    let open = null;
    let lines = [];
    for (const line of text.split(/\r?\n/)) {
      if (open === null) {
        open = parseOpen(line);
        lines = [];
      } else if (closes(line, open)) {
        blocks.push({ info: open.info, content: lines.join("\n") });
        open = null;
      } else {
        lines.push(line.replace(new RegExp(`^[ \\t]{0,${open.indent}}`), ""));
      }
    }
    if (open !== null) blocks.push({ info: open.info, content: lines.join("\n") });
    return blocks;
  };
  var looksLikeHtmlDocument = (content) => /^\s*<!doctype\s+html/i.test(content) || /<(html|body)[\s>]/i.test(content);
  var extractHtml = (text) => {
    let best = null;
    for (const block of fencedBlocks(text)) {
      const content = block.content.replace(/^\s*\n/, "").trimEnd();
      if (content.trim() === "") continue;
      if (block.info !== "html" && block.info !== "htm" && !looksLikeHtmlDocument(content)) continue;
      if (best === null || content.length > best.length) best = content;
    }
    return best;
  };

  // src/shared/display-text.ts
  var DISPLAY_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
  var stripDisplayControls = (text) => text.replace(DISPLAY_CONTROLS, "");
  var INVISIBLE_SOURCE = "[\\u00ad\\u034f\\u115f\\u1160\\u180e\\u200b-\\u200d\\u2060-\\u2064\\u206a-\\u206f\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff9-\\ufffb\\u{e0000}-\\u{e007f}\\u{e0100}-\\u{e01ef}\\p{Default_Ignorable_Code_Point}]";
  var INVISIBLE = new RegExp(INVISIBLE_SOURCE, "gu");
  var INVISIBLE_PATTERN = new RegExp(`${INVISIBLE_SOURCE}|${DISPLAY_CONTROLS.source}`, "u");

  // src/shared/types.ts
  var CHIP_PROVIDER_ID = "design-chamber";

  // src/shared/path-compare.ts
  var sameDirectory = (a, b) => {
    const norm = (value) => value.replace(/\\/g, "/").replace(/\/+$/, "");
    const left = norm(a);
    const right = norm(b);
    const windows = /^[A-Za-z]:\//.test(left) || /^[A-Za-z]:\//.test(right);
    return windows ? left.toLowerCase() === right.toLowerCase() : left === right;
  };

  // src/ui/model/device-model.ts
  var PX_MAX = 400;
  var NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
  var DESKTOP_DEVICE = { form: "desktop", coarse: false, insets: NO_INSETS, keyboard: 0 };
  var record = (value) => typeof value === "object" && value !== null ? value : {};
  var px = (value) => typeof value === "number" && Number.isFinite(value) ? Math.min(PX_MAX, Math.max(0, Math.round(value))) : 0;
  var deviceOf = (context) => {
    const raw = record(context.device);
    const { formFactor, pointer } = raw;
    if (formFactor !== "phone" && formFactor !== "tablet" && formFactor !== "desktop") return DESKTOP_DEVICE;
    if (pointer !== "coarse" && pointer !== "fine") return DESKTOP_DEVICE;
    const insets = record(raw.insets);
    return {
      form: formFactor,
      coarse: pointer === "coarse",
      insets: { top: px(insets.top), right: px(insets.right), bottom: px(insets.bottom), left: px(insets.left) },
      keyboard: px(raw.keyboard)
    };
  };
  var TIP_TITLE = "Open Design Chamber full screen";
  var openHelp = (device2, panelOnPhone) => {
    if (device2.form !== "phone") {
      return {
        notHere: "Open Design Chamber from the rail to see it.",
        serviceDown: "Design Chamber isn\u2019t responding.",
        fullScreenHint: "Full screen: sidebar \u2192 Extension pages \u2192 Design Chamber",
        firstRunTip: { title: TIP_TITLE, body: "In the sidebar, open Extension pages and pick Design Chamber. Canvases get the whole window there." }
      };
    }
    const serviceDown = "Design Chamber isn\u2019t responding on your computer. Try again in a moment.";
    if (!panelOnPhone) return { notHere: "Open Design Chamber from the More menu in your chats list.", serviceDown, fullScreenHint: null, firstRunTip: null };
    return {
      notHere: "Design Chamber can\u2019t open here yet. Open it from the More menu in your chats list.",
      serviceDown,
      fullScreenHint: "Full screen: chats list \u2192 More \u2192 Design Chamber",
      firstRunTip: { title: TIP_TITLE, body: "In your chats list, open More and pick Design Chamber." }
    };
  };

  // src/guest/flows.ts
  var PANEL_SURFACE_ID = `plugin:${CHIP_PROVIDER_ID}`;
  var OPEN_AS_PAGE_ACTION = "open-as-page";
  var OPEN_FILE_AS_PAGE_ACTION = "open-file-as-page";
  var CHIP_ID_PREFIX = "design:";
  var MESSAGES = {
    noProject: "Open a project first, then try again.",
    busy: "The agent is busy, so your revision is waiting in the composer.",
    busyAsk: "The agent is busy, so your message is waiting in the composer.",
    noHtml: "No HTML code block in this message",
    startFailed: "Couldn't start a chat for this design. It is in your Designs list; try Continue in chat.",
    sendFailed: "The revision didn't reach the chat. Your comments are still open; try again.",
    nothingToSend: "There are no open comments to send.",
    openingChat: "Opening the linked chat to send your message. If it doesn't show up there, open Design Chamber in that chat and it goes out.",
    notDelivered: "Your message from Design Chamber didn't reach this chat. Copy it and send it yourself.",
    replacedWaiting: "An earlier message from Design Chamber was still waiting to be sent, and your new one took its place. Copy the earlier one if you still need it.",
    waitedLong: "This message from Design Chamber waited more than 10 minutes, so it is in the composer for you to check and send.",
    unknownCommand: "Design Chamber knows /design, /page, /board, /data and /design-system only.",
    noSessionSelected: "Open a chat first, then try again.",
    markFailed: "Sent, but the comments could not be marked as sent. Resolve them by hand so they are not sent again.",
    savedPage: (title) => `Saved as page \u201C${title}\u201D.`,
    savedPageClosed: (title) => `Saved as page \u201C${title}\u201D. Open Design Chamber to see it.`,
    // The Files-row action (native-extras §3.3, §3.4). The service's own sentences are shown as they are.
    fileFolder: "Pick an .html file to open it as a page.",
    fileNotHtml: "Only .html and .htm files open as pages.",
    fileSaved: (title) => `Saved \u201C${title}\u201D as a page in Design Chamber.`,
    fileSavedClosed: (title) => `Saved \u201C${title}\u201D as a page.`,
    fileReused: (title) => `\u201C${title}\u201D is already in Design Chamber. Opening it.`,
    fileReusedClosed: (title) => `\u201C${title}\u201D is already in Design Chamber.`,
    openToSee: "Open Design Chamber to see it.",
    fileServiceDown: "Design Chamber isn\u2019t responding. Try again in a moment.",
    fileFailed: "Design Chamber couldn't open that file. Try again."
  };
  var TOAST_TITLE_MAX = 80;
  var NO_ANSWER = ["SERVICE_FAILED", "HOST_TIMEOUT", "REQUEST_FAILED", "HOST_UNAVAILABLE"];
  var leftOutSentences = ({ outside, missing, other }) => {
    const files = (n) => n === 1 ? "1 file it uses" : `${n} files it uses`;
    const sentences = [];
    if (outside > 0) sentences.push(`${files(outside)} ${outside === 1 ? "is outside its folder, so it wasn\u2019t" : "are outside its folder, so they weren\u2019t"} copied.`);
    if (missing > 0) sentences.push(`${files(missing)} ${missing === 1 ? "is" : "are"} missing.`);
    if (other > 0) sentences.push(`${files(other)} can\u2019t be copied into a page, so ${other === 1 ? "it was" : "they were"} left out.`);
    return sentences;
  };
  var FlowError = class extends Error {
    constructor(code, message) {
      super(message);
      __publicField(this, "code");
      this.name = "FlowError";
      this.code = code;
    }
  };
  var isHostError = (error, code) => error instanceof HostRequestError && error.code === code;
  var toAttachRequest = (chip) => ({
    providerId: chip.providerId,
    id: chip.id,
    title: chip.title,
    url: chip.url,
    text: chip.text,
    data: "build" in chip.data ? { build: chip.data.build } : { slug: chip.data.slug, kind: chip.data.kind }
  });
  var planReconciliation = (snapshot, designs) => {
    if (snapshot.state !== "ready") return [];
    const known = new Set(snapshot.sessions.map((session) => session.id));
    const newest = /* @__PURE__ */ new Map();
    for (const session of snapshot.sessions) {
      for (const item of session.items) {
        if (!item.id.startsWith(CHIP_ID_PREFIX)) continue;
        const slug = item.id.slice(CHIP_ID_PREFIX.length);
        const best = newest.get(slug);
        if (!best || session.updatedAt > best.updatedAt) newest.set(slug, { id: session.id, updatedAt: session.updatedAt, directory: session.directory });
      }
    }
    const patches = [];
    for (const design of designs) {
      const best = newest.get(design.slug);
      if (!best || best.id === design.sessionId) continue;
      const gone = design.sessionId !== null && !known.has(design.sessionId) && design.projectDirectory !== null && sameDirectory(best.directory, design.projectDirectory);
      if (design.sessionId === null || gone) patches.push({ slug: design.slug, sessionId: best.id });
    }
    return patches;
  };
  var finishedTurns = (previous, snapshot) => {
    if (snapshot.state !== "ready") return [];
    return snapshot.sessions.filter((session) => session.activity === "idle" && ["running", "retrying", "waiting-permission", "waiting-question"].includes(previous.get(session.id) ?? "")).map((session) => session.id);
  };
  var BUILD_SYSTEM_DEFAULT_TEXT = "Let's build a design system.";
  var takesOpenRequest = (batch) => batch.reset || batch.events.some((event) => event.kind === "added" || event.kind === "open");
  var openInRail = async (deps, slug, intent) => leaveAndOpen(deps, { slug, intent });
  var leaveAndOpen = async (deps, body) => {
    try {
      await deps.client.call("POST /open-request", { body });
    } catch (error) {
      if (isServiceError(error, "not-found")) return "gone";
      throw error;
    }
    try {
      await deps.host.openSurface(PANEL_SURFACE_ID);
      return "opened";
    } catch (error) {
      try {
        await deps.client.call("DELETE /open-request");
      } catch {
      }
      if (isHostError(error, "NO_DIRECTORY") || isHostError(error, "UNSUPPORTED")) return "not-here";
      throw error;
    }
  };
  var offerCopy = async (host, message, text) => {
    try {
      await host.toast({ kind: "error", message, persistent: true, copy: { text } });
    } catch (error) {
      console.warn("Design Chamber: toast failed", error);
    }
  };
  var sendThroughOutbox = async ({ host, client: client2 }, body) => {
    const waiting = (await client2.call("DELETE /outbox")).outbox;
    await client2.call("PUT /outbox", { body });
    if (waiting) await offerCopy(host, MESSAGES.replacedWaiting, waiting.text);
    try {
      await host.openSurface(PANEL_SURFACE_ID);
    } catch {
    }
    try {
      await host.toast({ kind: "info", message: MESSAGES.openingChat });
    } catch (error) {
      console.warn("Design Chamber: toast failed", error);
    }
    try {
      await host.openSession(body.sessionId);
      return true;
    } catch (error) {
      const { outbox } = await client2.call("DELETE /outbox");
      if (isHostError(error, "NO_SESSION")) return false;
      if (outbox === null) return true;
      throw error;
    }
  };
  var createFlows = ({ host, client: client2, now = Date.now, panelOnPhone = true }) => {
    const api = host.client;
    const lastTurn = /* @__PURE__ */ new Map();
    let deliveries = Promise.resolve();
    const toast2 = async (kind, message) => {
      try {
        await api.toast({ kind, message });
      } catch {
      }
    };
    const showRail = async () => {
      try {
        await api.openSurface(PANEL_SURFACE_ID);
        return true;
      } catch {
        return false;
      }
    };
    const openFileAsPage = async (item) => {
      if (item.isDirectory) return toast2("info", MESSAGES.fileFolder);
      if (!/\.html?$/i.test(item.path)) return toast2("info", MESSAGES.fileNotHtml);
      const ready2 = host.ready.get();
      const device2 = deviceOf(ready2 ?? {});
      const help2 = openHelp(device2, panelOnPhone);
      let answer;
      try {
        answer = await client2.call("POST /pages/from-file", { body: { path: item.path, directory: item.directory || null } });
      } catch (error) {
        if (!isServiceError(error)) return toast2("error", MESSAGES.fileFailed);
        if (NO_ANSWER.includes(error.code)) return toast2("error", device2.form === "phone" ? help2.serviceDown : MESSAGES.fileServiceDown);
        return toast2(error.code === "conflict" ? "info" : "error", error.message);
      }
      const opened = await showRail();
      const title = clip(stripDisplayControls(oneLine(answer.title)), TOAST_TITLE_MAX);
      const lead = answer.reused ? (opened ? MESSAGES.fileReused : MESSAGES.fileReusedClosed)(title) : (opened ? MESSAGES.fileSaved : MESSAGES.fileSavedClosed)(title);
      const where = opened ? [] : [device2.form === "phone" && !panelOnPhone ? help2.notHere : MESSAGES.openToSee];
      await toast2(answer.reused ? "info" : "success", [lead, ...where, ...leftOutSentences(answer.left)].join(" "));
    };
    const latestVersion = async (slug) => {
      try {
        const { versions } = await client2.call("GET /designs/:slug/versions", { params: { slug } });
        return versions.reduce((max, version) => max === null || version.n > max ? version.n : max, null);
      } catch {
        return null;
      }
    };
    const markSent = async (slug, ids, version) => {
      if (ids.length === 0) return true;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await client2.call("POST /designs/:slug/comments/mark-sent", { params: { slug }, body: { ids, version } });
          return true;
        } catch {
        }
      }
      return false;
    };
    const markSystemSent = async (system, ids) => {
      if (ids.length === 0) return true;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await client2.call("POST /systems/:id/comments/mark-sent", { params: { id: system }, body: { ids } });
          return true;
        } catch {
        }
      }
      return false;
    };
    const projectIdFor = async (directory2) => {
      if (!directory2) return void 0;
      try {
        const { projects } = await api.listProjects();
        return projects.find((project) => sameDirectory(project.directory, directory2))?.id;
      } catch {
        return void 0;
      }
    };
    const promptSelected = async (session, text, busyMessage) => {
      const composeBusy = async () => {
        await api.compose({ text, mode: "append" });
        await toast2("info", busyMessage);
        return "composed";
      };
      if (session.busy) return composeBusy();
      let result;
      try {
        result = await api.prompt({ text, send: true });
      } catch (error) {
        if (!isHostError(error, "SESSION_BUSY")) throw error;
        return composeBusy();
      }
      if (result.sent === "sent") return "sent";
      throw new FlowError("send-failed", MESSAGES.sendFailed);
    };
    const startLinkedSession = async (slug, chip, text, projectDirectory2) => {
      const projectId = await projectIdFor(projectDirectory2) ?? await projectIdFor(host.directory.get());
      if (!projectId && !host.directory.get()) throw new FlowError("no-project", MESSAGES.noProject);
      const request = { ...toAttachRequest(chip), text, navigation: "open", ...projectId ? { projectId } : {} };
      const result = await api.startSession(request);
      if (result.sessionId === null) throw new FlowError("start-failed", MESSAGES.startFailed);
      await client2.call("PATCH /designs/:slug", { params: { slug }, body: { sessionId: result.sessionId } });
      return result;
    };
    const linkOf = async (slug) => {
      try {
        return (await client2.call("GET /designs/:slug", { params: { slug } })).design;
      } catch (error) {
        if (!isServiceError(error, "conflict")) throw error;
        const item = (await client2.call("GET /designs")).artifacts?.find((one) => one.slug === slug);
        if (item === void 0 || item.type === "unknown") throw error;
        return { sessionId: item.sessionId, projectDirectory: item.projectDirectory };
      }
    };
    const deliverOnce = async (slug, prompt, design, version, busyMessage) => {
      const selected = host.session.get();
      if (design.sessionId && selected?.id === design.sessionId) {
        return { outcome: await promptSelected(selected, prompt.text, busyMessage), sessionId: selected.id };
      }
      if (design.sessionId) {
        const body = { sessionId: design.sessionId, slug, text: prompt.text, commentIds: prompt.commentIds, version };
        if (await sendThroughOutbox({ host: api, client: client2 }, body)) return { outcome: "outbox", sessionId: design.sessionId };
      }
      const result = await startLinkedSession(slug, prompt.chip, prompt.text, design.projectDirectory);
      if (result.sent !== "sent") throw new FlowError("send-failed", MESSAGES.sendFailed);
      return { outcome: "new-session", sessionId: result.sessionId };
    };
    const takeAndDeliver = async (session) => {
      const isHere = (sessionId2) => sessionId2 === session?.id && sessionId2 === host.session.get()?.id;
      if (!session) return "none";
      const { outbox } = await client2.call("GET /outbox");
      if (!outbox || !isHere(outbox.sessionId)) return "none";
      const taken = (await client2.call("DELETE /outbox")).outbox;
      if (!taken) return "none";
      if (!isHere(taken.sessionId)) {
        const { created: _created, ...rest } = taken;
        await client2.call("PUT /outbox", { body: rest });
        return "none";
      }
      let outcome;
      try {
        if (isFresh(taken, now())) {
          outcome = await promptSelected(host.session.get() ?? session, taken.text, taken.commentIds.length === 0 ? MESSAGES.busyAsk : MESSAGES.busy);
        } else {
          await api.compose({ text: taken.text, mode: "append" });
          await toast2("info", MESSAGES.waitedLong);
          outcome = "composed";
        }
      } catch (error) {
        console.warn("Design Chamber: a waiting message could not be delivered", error);
        await offerCopy(api, MESSAGES.notDelivered, taken.text);
        return "none";
      }
      const marked = taken.system === void 0 ? await markSent(taken.slug, taken.commentIds, taken.version) : await markSystemSent(taken.system, taken.commentIds);
      if (!marked) await toast2("info", MESSAGES.markFailed);
      return outcome === "sent" ? "delivered" : "composed";
    };
    const deliver = async (slug, prompt, design, version, busyMessage) => {
      const delivery = await deliverOnce(slug, prompt, design, version, busyMessage);
      if (prompt.handEdits) {
        const { upTo, drawingsUpTo } = prompt.handEdits;
        try {
          await client2.call("POST /designs/:slug/hand-edits/clear", { params: { slug }, body: { upTo, ...drawingsUpTo === void 0 ? {} : { drawingsUpTo } } });
        } catch (error) {
          console.warn("Design Chamber: the hand-edit ledger could not be cleared after the message was delivered", error);
        }
      }
      if (prompt.references) {
        try {
          await client2.call("POST /designs/:slug/references/told", { params: { slug }, body: { upTo: prompt.references.upTo } });
        } catch (error) {
          console.warn("Design Chamber: the references could not be marked as told after the message was delivered", error);
        }
      }
      return delivery;
    };
    const flows = {
      resolveSlashCommand: async ({ command, args }) => {
        const kind = command === "design" ? "canvas" : command === "page" ? "page" : command === "board" ? "whiteboard" : command === "data" ? "data" : null;
        if (!kind && command !== "design-system") throw new FlowError("unknown-command", MESSAGES.unknownCommand);
        const ready2 = host.ready.get();
        const projectDirectory2 = ready2?.directory ?? null;
        const sessionId2 = ready2?.session?.id ?? null;
        try {
          if (!kind) {
            const { chip: chip2 } = await client2.call("POST /systems/chip", { body: { brief: args.trim(), projectDirectory: projectDirectory2, sessionId: sessionId2 } });
            return toAttachRequest(chip2);
          }
          const { chip } = await client2.call("POST /chip", { body: { kind, brief: args.trim(), projectDirectory: projectDirectory2, sessionId: sessionId2 } });
          return toAttachRequest(chip);
        } catch (error) {
          throw new Error(error instanceof Error ? error.message : String(error));
        }
      },
      newDesign: async ({ kind, brief, preset = null, system, destination, filing }) => {
        const ready2 = host.ready.get();
        const directory2 = host.directory.get();
        const text = brief.trim();
        const extra = { ...kind === "whiteboard" ? {} : { preset }, ...system === void 0 ? {} : { system }, ...filing === void 0 ? {} : { filing } };
        const filed = (answer2) => answer2.filing === void 0 ? {} : { filing: answer2.filing };
        if (destination === "new-chat") {
          if (!directory2) throw new FlowError("no-project", MESSAGES.noProject);
          const answer2 = await client2.call("POST /chip", { body: { kind, brief: text, projectDirectory: directory2, sessionId: null, ...extra } });
          const { slug: slug2, chip: chip2 } = answer2;
          const result = await api.startSession({ ...toAttachRequest(chip2), text: text || (kind === "whiteboard" ? "Let's start this whiteboard." : "Let's start this design."), navigation: "open" });
          if (result.sessionId === null) throw new FlowError("start-failed", MESSAGES.startFailed);
          await client2.call("PATCH /designs/:slug", { params: { slug: slug2 }, body: { sessionId: result.sessionId } });
          return { slug: slug2, sessionId: result.sessionId, ...filed(answer2) };
        }
        const session = host.session.get();
        const answer = await client2.call("POST /chip", {
          body: { kind, brief: text, projectDirectory: directory2, sessionId: session?.id ?? null, ...extra }
        });
        const { slug, chip } = answer;
        await api.attach(toAttachRequest(chip));
        if (text) await api.compose({ text, mode: "append" });
        if (ready2?.surface === "page") await api.close();
        return { slug, sessionId: session?.id ?? null, ...filed(answer) };
      },
      newAnyType: async ({ brief, destination }) => {
        const ready2 = host.ready.get();
        const directory2 = host.directory.get();
        const text = brief.trim();
        if (destination === "new-chat") {
          if (!directory2) throw new FlowError("no-project", MESSAGES.noProject);
          const { chip: chip2 } = await client2.call("POST /chip", { body: { anyType: true, brief: text, projectDirectory: directory2, sessionId: null } });
          const result = await api.startSession({ ...toAttachRequest(chip2), text, navigation: "open" });
          if (result.sessionId === null) throw new FlowError("start-failed", MESSAGES.startFailed);
          return { sessionId: result.sessionId };
        }
        const session = host.session.get();
        const { chip } = await client2.call("POST /chip", { body: { anyType: true, brief: text, projectDirectory: directory2, sessionId: session?.id ?? null } });
        await api.attach(toAttachRequest(chip));
        if (text) await api.compose({ text, mode: "append" });
        if (ready2?.surface === "page") await api.close();
        return { sessionId: session?.id ?? null };
      },
      buildSystem: async ({ brief, destination }) => {
        const ready2 = host.ready.get();
        const directory2 = host.directory.get();
        const words = brief.trim();
        const text = words || BUILD_SYSTEM_DEFAULT_TEXT;
        if (destination === "new-chat") {
          if (!directory2) throw new FlowError("no-project", MESSAGES.noProject);
          const { ticket: ticket2, chip: chip2 } = await client2.call("POST /systems/chip", { body: { brief: words, projectDirectory: directory2, sessionId: null } });
          try {
            const result = await api.startSession({ ...toAttachRequest(chip2), text, navigation: "open" });
            if (result.sessionId === null) return { outcome: "not-sent", ticket: ticket2, text: chip2.text };
            return { outcome: "new-session", ticket: ticket2, sessionId: result.sessionId };
          } catch (error) {
            if (error instanceof HostRequestError) return { outcome: "not-sent", ticket: ticket2, text: chip2.text };
            throw error;
          }
        }
        const session = host.session.get();
        if (!session) throw new FlowError("no-session", MESSAGES.noSessionSelected);
        const { ticket, chip } = await client2.call("POST /systems/chip", { body: { brief: words, projectDirectory: directory2, sessionId: session.id } });
        try {
          await api.attach(toAttachRequest(chip));
          const outcome = await promptSelected(session, text, MESSAGES.busyAsk);
          if (ready2?.surface === "page") await api.close();
          return { outcome, ticket, sessionId: session.id };
        } catch (error) {
          if (error instanceof HostRequestError || error instanceof FlowError && error.code === "send-failed") return { outcome: "not-sent", ticket, text: chip.text };
          throw error;
        }
      },
      continueInChat: async (slug, link) => {
        const design = link ?? await linkOf(slug);
        if (design.sessionId) {
          try {
            await api.openSession(design.sessionId);
            return { outcome: "opened", sessionId: design.sessionId };
          } catch (error) {
            if (!isHostError(error, "NO_SESSION")) throw error;
          }
        }
        const { text, chip } = await client2.call("POST /designs/:slug/prompt", { params: { slug }, body: { purpose: "continue" } });
        const result = await startLinkedSession(slug, chip, text, design.projectDirectory);
        return { outcome: "new-session", sessionId: result.sessionId };
      },
      sendComments: async (slug, commentIds, anchorStates, link) => {
        const body = { purpose: "revision" };
        if (commentIds) body.commentIds = commentIds;
        if (anchorStates && Object.keys(anchorStates).length > 0) body.anchorStates = { ...anchorStates };
        const prompt = await client2.call("POST /designs/:slug/prompt", { params: { slug }, body });
        if (prompt.commentIds.length === 0) return { outcome: "nothing", sessionId: null, commentIds: [], omitted: prompt.omitted };
        const design = link ?? await linkOf(slug);
        const version = await latestVersion(slug);
        const delivery = await deliver(slug, prompt, design, version, MESSAGES.busy);
        const marked = delivery.outcome === "outbox" ? true : await markSent(slug, prompt.commentIds, version);
        return {
          outcome: delivery.outcome,
          sessionId: delivery.sessionId,
          commentIds: prompt.commentIds,
          omitted: prompt.omitted,
          ...marked ? {} : { markFailed: true }
        };
      },
      ask: async (slug, input) => {
        const body = { purpose: "ask", text: input.text };
        if (input.element) body.element = input.element;
        if (input.board) body.board = input.board;
        if (input.drawings !== void 0 && input.drawings.length > 0) body.drawings = [...input.drawings];
        const prompt = await client2.call("POST /designs/:slug/prompt", { params: { slug }, body });
        const design = input.link ?? await linkOf(slug);
        return deliver(slug, prompt, design, null, MESSAGES.busyAsk);
      },
      askAgent: async (slug, purpose, before) => {
        const prompt = await client2.call("POST /designs/:slug/prompt", { params: { slug }, body: before === void 0 ? { purpose } : { purpose, before } });
        const design = await linkOf(slug);
        return deliver(slug, prompt, design, null, MESSAGES.busyAsk);
      },
      // One look at a time, and a chat selected meanwhile gets its own look afterwards.
      deliverOutbox: (session = host.session.get()) => {
        const run = deliveries.then(() => takeAndDeliver(session));
        deliveries = run.catch(() => void 0);
        return run;
      },
      reconcile: async (snapshot, designs) => {
        const patches = planReconciliation(snapshot, designs);
        const done = [];
        for (const patch of patches) {
          try {
            await client2.call("PATCH /designs/:slug", { params: { slug: patch.slug }, body: { sessionId: patch.sessionId } });
            done.push(patch);
          } catch {
          }
        }
        return done;
      },
      snapshotTurn: async (sessionId2) => {
        const at = now();
        const last = lastTurn.get(sessionId2);
        if (last !== void 0 && at - last < TURN_SNAPSHOT_DEDUPE_MS) return;
        lastTurn.set(sessionId2, at);
        await client2.call("POST /versions/turn", { body: { sessionId: sessionId2 } });
      },
      openAsPage: async (item, options = {}) => {
        if (extractHtml(item.text) === null) {
          await toast2("info", MESSAGES.noHtml);
          return null;
        }
        try {
          const uploadId = await client2.upload(item.text);
          const body = { uploadId, sessionId: item.sessionId, sessionTitle: item.sessionTitle, messageId: item.messageId, directory: item.directory };
          return await client2.call("POST /pages/from-message", { body: options.open ? { ...body, open: true } : body });
        } catch (error) {
          if (isServiceError(error, "no-html")) {
            await toast2("info", MESSAGES.noHtml);
            return null;
          }
          throw error;
        }
      },
      runAction: async (item) => {
        if (item.kind === "file" && item.action === OPEN_FILE_AS_PAGE_ACTION) return openFileAsPage(item);
        if (!isGuestMessageItem(item) || item.action !== OPEN_AS_PAGE_ACTION) return;
        const created = await flows.openAsPage(item, { open: true });
        if (!created) return;
        const opened = await showRail();
        await toast2("success", opened ? MESSAGES.savedPage(created.title) : MESSAGES.savedPageClosed(created.title));
      },
      handleItem: async (item) => {
        if (isGuestAttachItem(item)) {
          if (item.providerId !== CHIP_PROVIDER_ID) return null;
          const data2 = item.data;
          if (typeof data2 !== "object" || data2 === null || Array.isArray(data2)) return null;
          const { slug, build, system } = data2;
          if (typeof build === "string") return SYSTEM_BUILD_TICKET_PATTERN.test(build) ? { kind: "open-build", ticket: build } : null;
          if (typeof system === "string") return SYSTEM_ID_PATTERN.test(system) ? { kind: "open-system", system, target: "page" } : null;
          return typeof slug === "string" && SLUG_PATTERN.test(slug) ? { kind: "open-design", slug } : null;
        }
        if (isGuestMessageItem(item) && item.action === OPEN_AS_PAGE_ACTION) {
          const created = await flows.openAsPage(item);
          return created ? { kind: "open-design", slug: created.slug } : null;
        }
        return null;
      },
      watchTurns: () => {
        const working = /* @__PURE__ */ new Set();
        return host.onLifecycle((event) => {
          if (event.phase === "started") {
            working.add(event.sessionId);
            return;
          }
          const ended = working.delete(event.sessionId);
          if (event.phase !== "completed" || !ended) return;
          flows.snapshotTurn(event.sessionId).catch(() => {
          });
        });
      },
      watchOutbox: () => host.session.subscribe((session) => {
        if (!session) return;
        flows.deliverOutbox(session).catch(async (error) => {
          await toast2("error", error instanceof Error && error.message ? error.message : MESSAGES.sendFailed);
        });
      }),
      watchSessions: (designs) => {
        let unsubscribe = null;
        let generation = 0;
        const subscribe = async (directory2) => {
          generation += 1;
          const mine = generation;
          unsubscribe?.();
          unsubscribe = null;
          const projectId = await projectIdFor(directory2);
          if (!projectId || mine !== generation) return;
          const activity = /* @__PURE__ */ new Map();
          const stop = await api.onSessions(projectId, (snapshot) => {
            void flows.reconcile(snapshot, designs());
            const linked = new Set(designs().map((design) => design.sessionId));
            for (const sessionId2 of finishedTurns(activity, snapshot)) {
              if (!linked.has(sessionId2)) continue;
              flows.snapshotTurn(sessionId2).catch(() => {
              });
            }
            if (snapshot.state === "ready") for (const session of snapshot.sessions) activity.set(session.id, session.activity);
          });
          if (mine !== generation) stop();
          else unsubscribe = stop;
        };
        const unwatch = host.directory.subscribe((directory2) => {
          subscribe(directory2).catch(() => {
          });
        });
        return () => {
          generation += 1;
          unwatch();
          unsubscribe?.();
        };
      },
      watchItems: (open, onError) => {
        const seenMessages = /* @__PURE__ */ new Set();
        let lastKey = null;
        return host.item.subscribe((item) => {
          if (!item) {
            lastKey = null;
            return;
          }
          const key = isGuestMessageItem(item) ? `message:${item.sessionId}:${item.messageId}` : isGuestAttachItem(item) ? `chip:${item.providerId}:${item.id}` : null;
          if (!key || key === lastKey || seenMessages.has(key)) return;
          lastKey = key;
          if (isGuestMessageItem(item)) seenMessages.add(key);
          flows.handleItem(item).then(
            (target) => {
              if (target) open(target);
            },
            (error) => onError?.(error)
          );
        });
      },
      watchOpenRequests: (subscribe, open, openSystem) => {
        let stopped = false;
        const take = () => {
          client2.call("DELETE /open-request").then(
            ({ request }) => {
              if (!request || stopped) return;
              if ("system" in request) {
                const target = request.target === "board" || request.target === "preview" ? request.target : "page";
                if (SYSTEM_ID_PATTERN.test(request.system)) openSystem?.({ kind: "open-system", system: request.system, target });
                return;
              }
              if (SLUG_PATTERN.test(request.slug)) {
                open({ kind: "open-design", slug: request.slug, intent: openIntentOf(request.intent) });
              }
            },
            () => {
            }
          );
        };
        take();
        const unsubscribe = subscribe((batch) => {
          if (takesOpenRequest(batch)) take();
        });
        return () => {
          stopped = true;
          unsubscribe();
        };
      }
    };
    return flows;
  };
  var openIntentOf = (intent) => intent === "comment" || intent === "present" ? intent : "view";
  var isFresh = (outbox, at) => {
    const created = Date.parse(outbox.created);
    return Number.isNaN(created) || at - created < OUTBOX_TTL_MS;
  };

  // src/guest/host.ts
  var createObservable = (initial, equals = Object.is) => {
    let value = initial;
    const listeners = /* @__PURE__ */ new Set();
    return {
      get: () => value,
      set: (next) => {
        if (equals(value, next)) return;
        value = next;
        for (const listener of [...listeners]) listener(next);
      },
      subscribe: (listener) => {
        listeners.add(listener);
        listener(value);
        return () => listeners.delete(listener);
      }
    };
  };
  var sameSession = (a, b) => a === b || a !== null && b !== null && a.id === b.id && a.busy === b.busy && a.title === b.title;
  var createGuestHost = (client2) => {
    const ready2 = createObservable(null);
    const session = createObservable(null, sameSession);
    const directory2 = createObservable(null);
    const item = createObservable(null);
    const lifecycle = /* @__PURE__ */ new Set();
    const readyWaiters = [];
    const unsubscribers = [
      client2.onReady((context) => {
        ready2.set(context);
        session.set(context.session);
        directory2.set(context.directory);
        if (context.item !== null) item.set(context.item);
        for (const resolve of readyWaiters.splice(0)) resolve(context);
      }),
      client2.onSession((next) => session.set(next)),
      client2.onDirectory((next) => directory2.set(next)),
      client2.onItem((next) => item.set(next)),
      client2.onSessionLifecycle((event) => {
        for (const listener of [...lifecycle]) listener(event);
      })
    ];
    return {
      client: client2,
      ready: ready2,
      session,
      directory: directory2,
      item,
      onLifecycle: (listener) => {
        lifecycle.add(listener);
        return () => lifecycle.delete(listener);
      },
      snapshot: () => {
        const context = ready2.get();
        return context === null ? null : { ...context, directory: directory2.get() };
      },
      whenReady: () => {
        const current2 = ready2.get();
        return current2 ? Promise.resolve(current2) : new Promise((resolve) => readyWaiters.push(resolve));
      },
      dispose: () => {
        for (const unsubscribe of unsubscribers) unsubscribe();
        lifecycle.clear();
      }
    };
  };
  var shared = null;
  var getGuestHost = () => {
    shared ?? (shared = createGuestHost(connectHost()));
    return shared;
  };

  // src/ui/model/format.ts
  var SECOND = 1e3;
  var MINUTE = 60 * SECOND;
  var HOUR = 60 * MINUTE;
  var DAY = 24 * HOUR;
  var curlyApostrophes = (text) => text.replace(/(?<=[A-Za-z])'(?=[a-z])/g, "\u2019");
  var plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  var middlePath = (path, max = 48) => {
    if (path.length <= max) return path;
    const sep = path.includes("\\") ? "\\" : "/";
    const parts = path.split(/[\\/]+/);
    if (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
    const head = parts[0] ?? "";
    const last = parts[parts.length - 1] ?? path;
    const build = (tail2) => `${head}${sep}\u2026${sep}${tail2.join(sep)}`;
    const tail = [last];
    for (let index = parts.length - 2; index > 0; index -= 1) {
      const next = [parts[index] ?? "", ...tail];
      if (build(next).length > max) break;
      tail.unshift(parts[index] ?? "");
    }
    const short = build(tail);
    if (parts.length > 2 && short.length <= max) return short;
    return last.length + 2 <= max ? `\u2026${sep}${last}` : `${last.slice(0, Math.max(1, max - 1))}\u2026`;
  };

  // src/shared/tokens-css.ts
  var isBalancedQuotes = (value) => {
    let single = 0;
    let double = 0;
    for (const char of value) {
      if (char === "'") single += 1;
      else if (char === '"') double += 1;
    }
    return single % 2 === 0 && double % 2 === 0;
  };

  // src/shared/source-edit.ts
  var NAMED_REFS = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: "\xA0",
    copy: "\xA9",
    reg: "\xAE",
    // The mdash value is decode data (the character &mdash; names), not copy; written as a code
    // point so the KI-7 copy guard, which reads every string literal, stays unbroken.
    trade: "\u2122",
    hellip: "\u2026",
    mdash: String.fromCharCode(8212),
    ndash: "\u2013",
    lsquo: "\u2018",
    rsquo: "\u2019",
    ldquo: "\u201C",
    rdquo: "\u201D",
    laquo: "\xAB",
    raquo: "\xBB",
    bull: "\u2022",
    middot: "\xB7",
    times: "\xD7",
    divide: "\xF7",
    deg: "\xB0",
    plusmn: "\xB1",
    euro: "\u20AC",
    pound: "\xA3",
    yen: "\xA5",
    cent: "\xA2",
    sect: "\xA7",
    para: "\xB6",
    shy: "\xAD"
  };

  // src/ui/components/device.ts
  var current = DESKTOP_DEVICE;
  var applyDevice = (device2, root2) => {
    current = device2;
    root2.dataset.dcForm = device2.form;
    root2.dataset.dcPointer = device2.coarse ? "coarse" : "fine";
    root2.dataset.dcKeyboard = device2.keyboard > 0 ? "up" : "down";
    for (const side of ["top", "right", "bottom", "left"]) root2.style.setProperty(`--dc-inset-${side}`, `${device2.insets[side]}px`);
    root2.style.setProperty("--dc-keyboard", `${device2.keyboard}px`);
  };

  // src/ui/components/dom.ts
  var h = (tag, attrs = null, ...children) => {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value === null || value === void 0 || value === false) continue;
        if (typeof value === "function") node.addEventListener(key.replace(/^on/, "").toLowerCase(), value);
        else if (key === "class") node.className = String(value);
        else node.setAttribute(key, value === true ? "" : String(value));
      }
    }
    append(node, ...children);
    return node;
  };
  var append = (node, ...children) => {
    for (const child of children) {
      if (child === null || child === void 0 || child === false) continue;
      node.append(typeof child === "string" ? document.createTextNode(child) : child);
    }
  };
  var errorText2 = (error) => error instanceof Error && error.message !== "" ? curlyApostrophes(error.message) : "Something unexpected happened. Try again.";
  var debounce = (fn, ms) => {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
  };

  // src/ui/components/icons.ts
  var SVG_NS = "http://www.w3.org/2000/svg";
  var ICONS = {
    back: ["M19 12H5", "m12 19-7-7 7-7"],
    plus: ["M5 12h14", "M12 5v14"],
    minus: ["M5 12h14"],
    more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
    repeat: ["m17 2 4 4-4 4", "M3 11v-1a4 4 0 0 1 4-4h14", "m7 22-4-4 4-4", "M21 13v1a4 4 0 0 1-4 4H3"],
    grip: ["M9 5h.01", "M9 12h.01", "M9 19h.01", "M15 5h.01", "M15 12h.01", "M15 19h.01"],
    chevron: ["m6 9 6 6 6-6"],
    close: ["M18 6 6 18", "m6 6 12 12"],
    check: ["M20 6 9 17l-5-5"],
    // A cog: the Settings control on both surfaces (Phase 2.6 L1a replaces the sliders glyph).
    gear: ["M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"],
    // The library's view toggle: four squares, and three lines with leading dots.
    tiles: ["M3 3h7v7H3z", "M14 3h7v7h-7z", "M3 14h7v7H3z", "M14 14h7v7h-7z"],
    list: ["M8 6h13", "M8 12h13", "M8 18h13", "M3 6h.01", "M3 12h.01", "M3 18h.01"],
    lock: ["M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z", "M8 11V8a4 4 0 0 1 8 0v3"],
    info: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 11v5", "M12 8h.01"],
    comment: ["M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"],
    history: ["M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5", "M12 7v5l3 2"],
    download: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m7 10 5 5 5-5", "M12 15V3"],
    copy: ["M9 9h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z", "M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"],
    external: ["M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", "m15 3 6 0 0 6", "M10 14 21 3"],
    cursor: ["M4 4l7.07 16.97 2.51-7.39 7.39-2.51L4 4z"],
    play: ["m7 4 13 8-13 8z"],
    // Read aloud (Phase 4 Data WP-D6): a speaker with sound waves (pause is shared with video, below).
    speaker: ["M11 5 6 9H3v6h3l5 4z", "M15.5 8.5a5 5 0 0 1 0 7", "M18.5 5.5a9 9 0 0 1 0 13"],
    pause: ["M8 5v14", "M16 5v14"],
    // A speaker, with sound waves or crossed out.
    sound: ["M4 9h4l5-4v14l-5-4H4z", "M16.5 8.5a5 5 0 0 1 0 7", "M19 6a8.5 8.5 0 0 1 0 12"],
    mute: ["M4 9h4l5-4v14l-5-4H4z", "m16 9 5 6", "m21 9-5 6"],
    // A grid of cells with a header row.
    table: ["M3 5h18v14H3z", "M3 10h18", "M3 15h18", "M10 5v14"],
    // Something going up into a tray.
    upload: ["M12 15V4", "m7 9 5-5 5 5", "M4 15v4h16v-4"],
    fit: ["M8 3H5a2 2 0 0 0-2 2v3", "M21 8V5a2 2 0 0 0-2-2h-3", "M3 16v3a2 2 0 0 0 2 2h3", "M16 21h3a2 2 0 0 0 2-2v-3"],
    sidebar: ["M4 5h16v14H4z", "M9 5v14"],
    folder: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
    canvas: ["M3 3h8v8H3z", "M13 3h8v5h-8z", "M13 10h8v11h-8z", "M3 13h8v8H3z"],
    page: ["M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z", "M14 3v5h5", "m10 13-2 2 2 2", "m14 13 2 2-2 2"],
    trash: ["M4 7h16", "M10 11v6", "M14 11v6", "M6 7l1 13h10l1-13", "M9 7V4h6v3"],
    pencil: ["M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z", "m14 6 4 4"],
    link: ["M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1", "M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"],
    chat: ["M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z"],
    compare: ["M6 3v12", "M18 9v12", "M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M13 6h-2a3 3 0 0 0-3 3", "M11 18h2a3 3 0 0 0 3-3"],
    restore: ["M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5"],
    hand: ["M8 13V5a1.5 1.5 0 0 1 3 0v6", "M11 11V4a1.5 1.5 0 0 1 3 0v7", "M14 11V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-1a6 6 0 0 1-5-3l-2-4a1.5 1.5 0 0 1 2.5-1.6L8 14"],
    eye: ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"],
    "eye-off": ["M3 3l18 18", "M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4", "M6.6 6.6C3.7 8.5 2 12 2 12s3.5 7 10 7a10 10 0 0 0 4.3-1", "M9.9 9.9a3 3 0 0 0 4.2 4.2"],
    unlock: ["M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z", "M8 11V8a4 4 0 0 1 7.5-2"],
    reset: ["M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5"],
    alert: ["M12 3 2 20h20z", "M12 10v5", "M12 18h.01"],
    image: ["M4 5h16v14H4z", "M4 16l5-5 4 4 3-3 4 4", "M9 9h.01"],
    warning: ["M12 3 2 20h20z", "M12 10v4", "M12 17h.01"],
    send: ["M22 2 11 13", "M22 2l-7 20-4-9-9-4z"],
    pin: ["M12 21s-7-5.2-7-11a7 7 0 1 1 14 0c0 5.8-7 11-7 11z", "M12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"],
    layers: ["m12 3 9 5-9 5-9-5z", "m3 13 9 5 9-5"],
    // A palette with its dabs: design systems.
    system: ["M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-8.1-9-8.1z", "M7.5 11.5h.01", "M10 7.5h.01", "M15 7.5h.01"],
    // A branch: a design system that lives in a project's repo.
    repo: ["M6 3v12", "M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z", "M18 9a9 9 0 0 1-9 9"],
    // A right chevron: a heading that opens a list.
    "chevron-right": ["m9 6 6 6-6 6"],
    // Present: back a screen, and a screen on a stand with a play mark (Phase 3 AD-10).
    "chevron-left": ["m15 6-6 6 6 6"],
    present: ["M3 4h18v12H3z", "M12 16v4", "M8 20h8", "m10 7.5 4.5 2.5-4.5 2.5z"],
    // A sheet of paper with lines of text: a file that is a document (a PDF, notes, a deck), not a web page.
    document: ["M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z", "M14 3v5h5", "M9 13h6", "M9 17h6"],
    // Three sliders with their knobs: the Tweaks button.
    tune: ["M4 21v-7", "M4 10V3", "M12 21v-9", "M12 8V3", "M20 21v-5", "M20 12V3", "M2 14h4", "M10 8h4", "M18 16h4"],
    // A paint brush: the Properties panel (hand styling, Phase 4 C-5a).
    brush: ["M18.4 2.6a2.1 2.1 0 0 1 3 3L14 13l-3-3z", "M11 10 9.5 11.5a2 2 0 0 0 0 2.8l.2.2a2 2 0 0 0 2.8 0L14 13", "M9.5 14.5c-1.7 0-3 1.3-3 3 0 1.2-.8 2.5-3.5 3 1 .6 2.3 1 3.5 1 2.8 0 5-2.2 5-5"],
    // Arrows for Move up and Move down in Arrange.
    "arrow-up": ["M12 19V5", "m5 12 7-7 7 7"],
    "arrow-down": ["M12 5v14", "m19 12-7 7-7-7"],
    // Type marks (Phase 4 library types): drawn to read at 16 px by shape alone, never by colour.
    // Data: three bars on a baseline.
    chart: ["M4 20h16", "M7 16v-5", "M12 16V6", "M17 16v-8"],
    // Whiteboard: a board on two legs with a loose line drawn on it.
    whiteboard: ["M3 4h18v12H3z", "M7 12c1.5-3 3-3 4.5 0s3 3 4.5 0", "m8 21 2-5", "m16 21-2-5"],
    // Whiteboard tools (WP-W1-E3): drawn to read at 16 px by shape alone. Text: a capital T.
    note: ["M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z", "M8 9h8", "M8 13h8", "M8 17h4"],
    text: ["M5 7V5h14v2", "M12 5v14", "M9 19h6"],
    // A square note with a folded corner.
    sticky: ["M4 4h16v11l-5 5H4z", "M15 20v-5h5"],
    // A frame with its title tab.
    section: ["M4 8h16v12H4z", "M4 8V4.5h6V8"],
    "shape-rect": ["M4 6h16v12H4z"],
    "shape-rounded": ["M7 6h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z"],
    "shape-ellipse": ["M12 5c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7z"],
    "shape-diamond": ["M12 3l9 9-9 9-9-9z"],
    // A right-angle connector with an arrow head, and a plain line.
    connector: ["M4 17h6a2 2 0 0 0 2-2V9a2 2 0 0 1 2-2h6", "m17 4 3 3-3 3"],
    line: ["M5 19 19 5"],
    // How a connector runs (W3): straight with a head, and one smooth curve with a head (the right-angle one is `connector`).
    "route-straight": ["M5 19 19 5", "M13 5h6v6"],
    "route-curved": ["M4 18c8 0 8-12 15-12", "m16 3 3 3-3 3"],
    // Draw (a pen nib), Eraser (a block at an angle) and Stickers (a face), the W3 tools.
    draw: ["M12 19l7-7 3 3-7 7-3-3z", "M18 13l-1.5-7.5L2 2l3.5 14.5L13 18z", "M2 2l7.6 7.6", "M11 11a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"],
    eraser: ["m7 21-4.3-4.3a2 2 0 0 1 0-2.8l9.6-9.6a2 2 0 0 1 2.8 0l5.6 5.6a2 2 0 0 1 0 2.8L13 21", "M22 21H7", "m5 11 9 9"],
    stickers: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M8 14s1.5 2 4 2 4-2 4-2", "M9 9h.01", "M15 9h.01"],
    // A shape that is not one of the first four: a hexagon.
    "shape-more": ["M8 4h8l5 8-5 8H8l-5-8z"],
    // Mind map (WP-W4-B): a central box with three branches curving out to the right.
    mindmap: ["M3 10h6v4H3z", "M9 12c3 0 3-6 6-6h1", "M9 12h7", "M9 12c3 0 3 6 6 6h1", "M18 5h3v2h-3z", "M18 11h3v2h-3z", "M18 17h3v2h-3z"],
    // A topic with a new one beside it (a child) or under it (a sibling).
    "topic-child": ["M2 9h8v6H2z", "M10 12h3", "M15 12h7", "M18.5 8.5v7"],
    "topic-sibling": ["M6 3h12v6H6z", "M12 13v8", "M8 17h8"],
    // Collapse and expand a branch: a circle with a minus or a plus, as the toggle on the board.
    collapse: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M8 12h8"],
    expand: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M8 12h8", "M12 8v8"],
    // Ask the agent: a sparkle.
    sparkle: ["M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z", "M19 15v4", "M17 17h4"],
    undo: ["M9 14 4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 0 11H11"],
    redo: ["m15 14 5-5-5-5", "M20 9H9.5a5.5 5.5 0 0 0 0 11H13"],
    "align-left": ["M4 6h16", "M4 10h10", "M4 14h16", "M4 18h10"],
    "align-center": ["M4 6h16", "M7 10h10", "M4 14h16", "M7 18h10"],
    "align-right": ["M4 6h16", "M10 10h10", "M4 14h16", "M10 18h10"],
    // Organising a board (WP-W5): find (a magnifier), the minimap (a small map with its view frame), nested pages (a
    // tree), arrange (three boxes on a shared line) and a broken link (the link with a slash).
    search: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", "m21 21-5-5"],
    minimap: ["M3 5h18v14H3z", "M13 9h5v6h-5z"],
    tree: ["M5 4h6v4H5z", "M13 10h6v4h-6z", "M13 17h6v3h-6z", "M8 8v10", "M8 12h5", "M8 18h5"],
    arrange: ["M4 4v16", "M8 6h10v4H8z", "M8 14h6v4H8z"],
    unlink: ["M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1", "M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1", "M4 4l16 16"],
    // A type this build does not know: a plain square with a question mark.
    unknown: ["M4 4h16v16H4z", "M9.75 9.5a2.25 2.25 0 1 1 3.2 2c-.6.3-.95.8-.95 1.4v.35", "M12 16.5h.01"],
    // Something else: open corners around a plus, a type still to be picked.
    something: ["M4 8V5a1 1 0 0 1 1-1h3", "M16 4h3a1 1 0 0 1 1 1v3", "M20 16v3a1 1 0 0 1-1 1h-3", "M8 20H5a1 1 0 0 1-1-1v-3", "M12 9v6", "M9 12h6"]
  };
  var icon2 = (name, size = 16) => {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.75");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.classList.add("dc-icon");
    for (const d of ICONS[name]) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  };

  // src/ui/components/kit.ts
  var btn = (options) => {
    const state = { ...options };
    const el2 = h("button", { type: "button", class: "oc-sdk oc-sdk-btn", "data-variant": options.variant ?? "outline", "data-size": options.size ?? "sm" });
    if (options.emphasis) el2.dataset.emphasis = options.emphasis;
    const label = h("span", { class: "dc-btn-label" });
    const ring = h("span", { class: "oc-sdk-spinner-ring", "aria-hidden": "true" });
    let glyph = options.icon ? icon2(options.icon, 14) : null;
    let glyphName = options.icon;
    let widthHeld = false;
    const paint2 = () => {
      if (state.loading && el2.dataset.loading !== "true" && el2.isConnected) {
        el2.style.minWidth = `${el2.offsetWidth}px`;
        widthHeld = true;
      } else if (!state.loading && widthHeld) {
        el2.style.minWidth = "";
        widthHeld = false;
      }
      if (state.icon !== glyphName) {
        const next = state.icon ? icon2(state.icon, 14) : null;
        if (glyph && next) glyph.replaceWith(next);
        else if (glyph) glyph.remove();
        else if (next) label.before(next);
        glyph = next;
        glyphName = state.icon;
      }
      label.textContent = state.label;
      el2.disabled = Boolean(state.disabled) || Boolean(state.loading);
      el2.dataset.loading = state.loading ? "true" : "false";
      el2.setAttribute("aria-busy", state.loading ? "true" : "false");
      if (state.pressed !== void 0) el2.setAttribute("aria-pressed", String(state.pressed));
      if (state.title) el2.title = state.title;
      else el2.removeAttribute("title");
      ring.hidden = !state.loading;
      glyph?.toggleAttribute("data-dc-busy-hidden", Boolean(state.loading));
      el2.toggleAttribute("data-ring-over", Boolean(state.loading) && glyph === null);
    };
    append(el2, ring, glyph, label, options.chevron ? icon2("chevron", 14) : null);
    el2.addEventListener("click", (event) => {
      if (!state.disabled && !state.loading) state.onClick(event);
    });
    paint2();
    return {
      el: el2,
      set: (next) => {
        Object.assign(state, next);
        paint2();
      }
    };
  };

  // src/guest/session-tool.ts
  var NAME_PATTERN = /^[A-Za-z0-9_.:-]+$/;
  var readTarget = (raw) => {
    if (typeof raw !== "string") return null;
    const target = stripDisplayControls(raw).trim();
    return target.length >= 1 && target.length <= SESSION_TOOL_TARGET_MAX ? target : null;
  };
  var readSessionTool = (raw) => {
    if (typeof raw !== "object" || raw === null || !("name" in raw) || typeof raw.name !== "string") return null;
    const name = raw.name.trim();
    if (name.length > SESSION_TOOL_NAME_MAX || !NAME_PATTERN.test(name)) return null;
    return { name, target: readTarget("target" in raw ? raw.target : null) };
  };

  // src/ui/model/tool-model.ts
  var FULL_PATH_MAX = 48;
  var NAME_MAX = 24;
  var basename = (path) => path.split(/[\\/]+/).filter((part) => part !== "").at(-1) ?? path;
  var KINDS = /* @__PURE__ */ new Map([
    ["edit", "edit"],
    ["multiedit", "edit"],
    ["patch", "edit"],
    ["apply_patch", "edit"],
    ["str_replace_based_edit_tool", "edit"],
    ["write", "write"],
    ["read", "read"],
    ["glob", "search"],
    ["grep", "search"],
    ["list", "search"],
    ["ls", "search"],
    ["codesearch", "search"],
    ["bash", "run"],
    ["shell", "run"],
    ["webfetch", "web"],
    ["websearch", "web"],
    ["todowrite", "plan"],
    ["todoread", "plan"],
    ["task", "helper"],
    ["design_check", "check"],
    ["design_look", "look"],
    ["design_list", "designs"],
    ["design_read", "designs"]
  ]);
  var WITH_PATH = {
    edit: { verb: "Editing", none: "Editing a file" },
    write: { verb: "Writing", none: "Writing a file" },
    read: { verb: "Reading", none: "Reading a file" },
    search: { verb: "Looking through", none: "Searching the files" }
  };
  var FIXED = {
    run: ["Running a command", "Running a command"],
    web: ["Looking something up online", "Looking something up online"],
    plan: ["Planning the next steps", "Planning"],
    helper: ["A helper agent is working", "Helper agent working"],
    check: ["Checking the design", "Checking"],
    look: ["Looking closely at the design", "Looking closely"],
    designs: ["Reading your designs", "Reading designs"]
  };
  var toolName = (name) => name.toLowerCase().replace(/^mcp__.+?__/, "").replace(/^(?:[^.]+\.)+(?=.)/, "");
  var toolPath = (target, design) => {
    const shown = stripDisplayControls(target ?? "").trim();
    if (shown === "" || shown === "." || shown === "./") return null;
    if (design === null) return shown;
    const files = [...new Set(design.entry === null ? design.files : [design.entry, ...design.files])];
    const slashed = shown.replaceAll("\\", "/");
    if (!slashed.includes("/")) {
      const named = files.filter((file) => basename(file) === slashed);
      return named.length === 1 ? named[0] ?? shown : shown;
    }
    return files.find((file) => slashed === file || slashed === `${design.slug}/${file}` || slashed.endsWith(`/${design.slug}/${file}`)) ?? shown;
  };
  var describeTool = (tool, design) => {
    const kind = KINDS.get(toolName(tool.name));
    if (kind === void 0) return null;
    const naming = WITH_PATH[kind];
    if (naming === void 0) {
      const [full, short] = FIXED[kind];
      return { kind, full, short, path: null };
    }
    const path = toolPath(tool.target, design);
    if (path === null) return { kind, full: naming.none, short: naming.none, path: null };
    return { kind, full: `${naming.verb} ${middlePath(path, FULL_PATH_MAX)}`, short: `${naming.verb} ${middlePath(basename(path), NAME_MAX)}`, path };
  };

  // src/ui/model/build-strip-model.ts
  var shownPath = (path) => stripDisplayControls(path ?? "") || null;
  var pillText = (phase, file) => {
    switch (phase) {
      case "writing": {
        const name = shownPath(file);
        return name ? `Writing ${middlePath(basename(name), NAME_MAX)}` : "Writing";
      }
      case "working":
        return "Agent is working";
      case "failed":
        return "Agent stopped";
      case "done":
        return "Done";
    }
  };

  // src/shared/design-json.ts
  var VIEWPORT_LAPTOP = Object.freeze({ id: "laptop", label: "Laptop", width: 1280, height: 800 });
  var VIEWPORT_PHONE = Object.freeze({ id: "phone", label: "Phone", width: 390, height: 844 });
  var CANONICAL_ORDER = [
    "version",
    "kind",
    "title",
    "created",
    "updated",
    "brief",
    "sessionId",
    "projectDirectory",
    "preset",
    "entry",
    "viewports",
    "screens",
    "designSystem",
    "tweaks",
    "systemChoice",
    "folderRequest",
    "walls",
    "notes",
    "comments"
  ];
  var KNOWN_FIELDS = new Set(CANONICAL_ORDER);
  var FLOW_WARNING_CODES = Object.freeze({
    invalid: "invalid-flow",
    "single-step": "flow-single-step",
    "too-long": "flow-too-long",
    "on-direction": "flow-on-direction",
    split: "flow-split",
    "no-shared-size": "flow-no-shared-size",
    paused: "flow-paused"
  });
  var FLOW_PROBLEM_BY_CODE = new Map(
    // Safe: the keys of FLOW_WARNING_CODES are exactly the FlowProblem union (its Record type).
    Object.entries(FLOW_WARNING_CODES).map(([problem, code]) => [code, problem])
  );
  var flowProblemSentence = (problem, facts) => {
    const screen = facts.screen ?? "?";
    const name = facts.name === void 0 ? "?" : facts.name.replace(/"/g, "'");
    const count = facts.count === void 0 ? "?" : String(facts.count);
    switch (problem) {
      case "invalid":
        return `Screen "${screen}" has a flow mark Design Chamber can't read, so it shows as a normal screen.`;
      case "single-step":
        return `Flow "${name}" has only one screen, so it shows as a normal screen. Add the other steps or remove the mark.`;
      case "too-long":
        return `Flow "${name}" has ${count} steps. Design Chamber shows the first ${FLOW_STEPS_MAX} as the flow and the rest as normal screens.`;
      case "on-direction":
        return `Screen "${screen}" is a direction, so its flow mark is ignored. Put the flow mark on the original screen only.`;
      case "split":
        return `The steps of flow "${name}" are not next to each other in screens. The wall draws them together where the first step is.`;
      case "no-shared-size":
        return `The steps of flow "${name}" have no device size in common, so they show as normal screens.`;
      case "paused":
        return `Flow "${name}" shows as separate rows while screen "${screen}" has directions. It comes back when the user keeps one.`;
    }
  };
  var ROW_WARNING_CODES = Object.freeze({
    invalid: "invalid-row",
    "single-screen": "row-single-screen",
    "too-long": "row-too-long",
    "on-direction": "row-on-direction",
    "on-flow": "row-on-flow",
    split: "row-split",
    "no-shared-size": "row-no-shared-size",
    paused: "row-paused",
    columns: "row-columns"
  });
  var ROW_PROBLEM_BY_CODE = new Map(
    // Safe: the keys of ROW_WARNING_CODES are exactly the RowProblem union (its Record type).
    Object.entries(ROW_WARNING_CODES).map(([problem, code]) => [code, problem])
  );
  var rowProblemSentence = (problem, facts) => {
    const screen = facts.screen ?? "?";
    const name = facts.name === void 0 ? "?" : facts.name.replace(/"/g, "'");
    const count = facts.count === void 0 ? "?" : String(facts.count);
    switch (problem) {
      case "invalid":
        return `Screen "${screen}" has a row mark Design Chamber can't read, so it shows as a normal screen.`;
      case "single-screen":
        return `Row "${name}" has only one screen, so it shows as a normal screen. Add the other screens or remove the mark.`;
      case "too-long":
        return `Row "${name}" has ${count} screens. Design Chamber shows the first ${ROW_SCREENS_MAX} as the row and the rest as normal screens.`;
      case "on-direction":
        return `Screen "${screen}" is a direction, so its row mark is ignored. Its directions already sit in one row with the original.`;
      case "on-flow":
        return `Screen "${screen}" is a step of a flow, so its row mark is ignored. A screen can be in a flow or a row, not both.`;
      case "split":
        return `The screens of row "${name}" are not next to each other in screens. The wall draws them together where the first one is.`;
      case "no-shared-size":
        return `The screens of row "${name}" have no device size in common, so they show as normal screens.`;
      case "paused":
        return `Row "${name}" shows as separate rows while screen "${screen}" has directions. It comes back when the user keeps one.`;
      case "columns":
        return `Row "${name}" asks for a number of screens per line Design Chamber can't use (a whole number from 1 to ${ROW_COLUMNS_MAX}), so it shows on one line.`;
    }
  };

  // src/shared/wall-place.ts
  var NOTE_DEFAULT_SIZE = Object.freeze({
    note: { width: 960, height: 200 },
    sticky: { width: 480, height: 480 },
    section: { width: 1600, height: 1e3 }
  });

  // src/shared/sizes.ts
  var PAPER_PX = Object.freeze({
    letter: Object.freeze({ width: 816, height: 1056 }),
    a4: Object.freeze({ width: 794, height: 1123 })
  });
  var PAPER_LABELS = Object.freeze({ letter: "Letter", a4: "A4" });
  var SIZE_PRESETS = Object.freeze([
    { id: "phone", label: "Phone", width: VIEWPORT_PHONE.width, height: VIEWPORT_PHONE.height, kind: "fixed" },
    { id: "tablet", label: "Tablet", width: VIEWPORT_TABLET.width, height: VIEWPORT_TABLET.height, kind: "fixed" },
    { id: "laptop", label: "Laptop", width: VIEWPORT_LAPTOP.width, height: VIEWPORT_LAPTOP.height, kind: "fixed" },
    { id: "desktop", label: "Desktop", width: 1440, height: 900, kind: "fixed" },
    { id: "social-post", label: "Social post", width: 1080, height: 1080, kind: "fixed" },
    { id: "story", label: "Story", width: 1080, height: 1920, kind: "fixed" },
    { id: "poster-a3", label: "Poster A3", width: 1123, height: 1587, kind: "fixed" },
    { id: "slide", label: "Slide", width: 1920, height: 1080, kind: "fixed" },
    { id: "letter", label: "Letter", ...PAPER_PX.letter, kind: "print", paper: "letter", orientation: "portrait" },
    { id: "a4", label: "A4", ...PAPER_PX.a4, kind: "print", paper: "a4", orientation: "portrait" }
  ]);
  var morePagesText = (more2) => more2 <= 0 ? "" : more2 === 1 ? "and 1 more page" : `and ${more2.toLocaleString("en-US")} more pages`;
  var SIZE_LABEL_MESSAGE = `A size name is 1 to ${VIEWPORT_LABEL_MAX} characters on one line.`;
  var SIZE_BOUNDS_MESSAGE = `A size is ${VIEWPORT_WIDTH_MIN} to ${VIEWPORT_WIDTH_MAX.toLocaleString("en-US")} px wide and ${VIEWPORT_HEIGHT_MIN} to ${VIEWPORT_HEIGHT_MAX.toLocaleString("en-US")} px tall, in whole pixels.`;
  var SIZES_CAP_MESSAGE = `A design holds up to ${VIEWPORTS_MAX} sizes, so no more can be added.`;

  // src/shared/agent/ownership.ts
  var OWNERSHIP_PLACEHOLDER = "0".repeat(64);
  var K = new Uint32Array([
    1116352408,
    1899447441,
    3049323471,
    3921009573,
    961987163,
    1508970993,
    2453635748,
    2870763221,
    3624381080,
    310598401,
    607225278,
    1426881987,
    1925078388,
    2162078206,
    2614888103,
    3248222580,
    3835390401,
    4022224774,
    264347078,
    604807628,
    770255983,
    1249150122,
    1555081692,
    1996064986,
    2554220882,
    2821834349,
    2952996808,
    3210313671,
    3336571891,
    3584528711,
    113926993,
    338241895,
    666307205,
    773529912,
    1294757372,
    1396182291,
    1695183700,
    1986661051,
    2177026350,
    2456956037,
    2730485921,
    2820302411,
    3259730800,
    3345764771,
    3516065817,
    3600352804,
    4094571909,
    275423344,
    430227734,
    506948616,
    659060556,
    883997877,
    958139571,
    1322822218,
    1537002063,
    1747873779,
    1955562222,
    2024104815,
    2227730452,
    2361852424,
    2428436474,
    2756734187,
    3204031479,
    3329325298
  ]);

  // src/shared/asset-groups.ts
  var ASSET_TILES = Object.freeze(["s", "m", "l"]);
  var ASSET_GROUP_NAME_SENTENCE = `A group name is 1 to ${SYSTEM_ASSET_GROUP_NAME_MAX} characters on one line, with no invisible characters.`;
  var ASSET_GROUPS_FULL = `A design system holds up to ${SYSTEM_ASSET_GROUPS_MAX} asset groups.`;
  var KIND_OF_EXTENSION = Object.freeze({
    svg: "picture",
    png: "picture",
    jpg: "picture",
    jpeg: "picture",
    webp: "picture",
    gif: "picture",
    mp4: "video",
    webm: "video",
    pdf: "pdf"
  });

  // src/shared/component-groups.ts
  var COMPONENT_GROUPS_FULL = `A design system holds up to ${SYSTEM_COMPONENT_GROUPS_MAX} component groups.`;

  // src/shared/token-edit.ts
  var PLAIN_SHAPE = "Use a plain CSS value of up to 100 characters, without ; { } < > \\ : or *, and without url().";
  var SECTION_SHAPES = {
    colours: "Use a colour, like #1a73e8, rgb(26 115 232) or a colour name.",
    spacing: "Use a length, like 16px or 1rem.",
    radius: "Use a length, like 8px or 0.5rem.",
    sizes: "Use a size, like 1200px or 40rem, or a plain number.",
    shadows: "Use a shadow, like 0 1px 2px rgb(0 0 0 / 0.2), or none.",
    layers: "Use a whole number, like 10, or auto.",
    typography: PLAIN_SHAPE,
    motion: "Use a time, like 200ms or 0.2s, or an easing, like ease-out, cubic-bezier(0.2, 0, 0, 1) or steps(4, end).",
    other: PLAIN_SHAPE
  };
  var FIELD_SHAPES = {
    family: 'Use font names separated by commas, like "Inter", sans-serif.',
    size: "Use a size, like 16px or 1rem, or normal.",
    weight: "Use a weight from 1 to 1000, or normal or bold.",
    lineHeight: "Use a number like 1.5, a length, or normal.",
    letterSpacing: "Use a length, like 0.02em, or normal."
  };
  var ALLOWED_FUNCTIONS = /* @__PURE__ */ new Set(["rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color", "color-mix", "var", "calc", "min", "max", "clamp"]);
  var FORMULA_PATTERN = /(?:^|[^A-Za-z0-9-])(?:var|calc|min|max|clamp|color-mix)\(/i;
  var MOTION_FUNCTIONS = /* @__PURE__ */ new Set(["cubic-bezier", "steps"]);
  var passesRuleOne = (text, extra) => {
    if (text.length < 1 || text.length > SYSTEM_TOKEN_VALUE_MAX || !TOKEN_PREVIEW_VALUE_PATTERN.test(text) || !isBalancedQuotes(text)) return false;
    let depth = 0;
    for (const char of text) {
      if (char === "(") depth += 1;
      else if (char === ")") {
        depth -= 1;
        if (depth < 0) return false;
      }
    }
    if (depth !== 0) return false;
    for (const match of text.matchAll(/([A-Za-z-][A-Za-z0-9-]*)?\(/g)) {
      const name = match[1];
      if (name !== void 0 && !ALLOWED_FUNCTIONS.has(name.toLowerCase()) && extra?.has(name.toLowerCase()) !== true) return false;
    }
    return true;
  };
  var NUMBER = "[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?";
  var NUMBER_PATTERN = new RegExp(`^${NUMBER}$`);
  var SPACING_UNITS = ["px", "rem", "em", "%", "vw", "vh", "vmin", "vmax", "svh", "dvh", "lvh", "ch", "ex"];
  var ALL_LENGTH_UNITS = [
    ...SPACING_UNITS,
    "cm",
    "mm",
    "q",
    "in",
    "pt",
    "pc",
    "lh",
    "rlh",
    "cap",
    "ic",
    "rex",
    "rch",
    "ric",
    "rcap",
    "vi",
    "vb",
    "svw",
    "svi",
    "svb",
    "lvw",
    "lvi",
    "lvb",
    "dvw",
    "dvi",
    "dvb",
    "cqw",
    "cqh",
    "cqi",
    "cqb",
    "cqmin",
    "cqmax"
  ];
  var lengthPattern = (units) => new RegExp(`^(?:[+-]?0|${NUMBER}(?:${units.join("|")}))$`, "i");
  var SPACING_LENGTH = lengthPattern(SPACING_UNITS);
  var ANY_LENGTH = lengthPattern(ALL_LENGTH_UNITS);
  var INTEGER = /^[+-]?\d+$/;
  var NAMED_COLOURS = new Set(
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent currentcolor".split(" ")
  );
  var HEX_COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  var COLOUR_FUNCTION = /^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(([^()]*)\)$/i;
  var COLOUR_SPACES = /* @__PURE__ */ new Set(["srgb", "srgb-linear", "display-p3", "a98-rgb", "prophoto-rgb", "rec2020", "xyz", "xyz-d50", "xyz-d65"]);
  var COLOUR_ARGUMENT = new RegExp(`^(?:${NUMBER}(?:%|deg|rad|grad|turn)?|none)$`, "i");
  var isColour = (text) => {
    if (HEX_COLOUR.test(text) || NAMED_COLOURS.has(text.toLowerCase())) return true;
    const match = COLOUR_FUNCTION.exec(text);
    if (match === null) return false;
    const name = (match[1] ?? "").toLowerCase();
    const args = (match[2] ?? "").trim().split(/[\s,/]+/).filter((part) => part !== "");
    if (name === "color") {
      const space = args.shift();
      if (space === void 0 || !COLOUR_SPACES.has(space.toLowerCase())) return false;
    }
    return args.length >= 3 && args.length <= 4 && args.every((arg) => COLOUR_ARGUMENT.test(arg));
  };
  var splitTop = (text, separator) => {
    const parts = [];
    let depth = 0;
    let quote = null;
    let current2 = "";
    for (const char of text) {
      if (quote !== null) {
        if (char === quote) quote = null;
        current2 += char;
      } else if (char === '"' || char === "'") {
        quote = char;
        current2 += char;
      } else if (char === "(") {
        depth += 1;
        current2 += char;
      } else if (char === ")") {
        depth -= 1;
        current2 += char;
      } else if (depth === 0 && separator.test(char)) {
        if (current2.trim() !== "") parts.push(current2.trim());
        current2 = "";
      } else current2 += char;
    }
    if (current2.trim() !== "") parts.push(current2.trim());
    return parts;
  };
  var isShadow = (text, needsPair) => {
    if (text.toLowerCase() === "none") return !needsPair;
    const layers = splitTop(text, /,/);
    if (layers.length === 0) return false;
    return layers.every((layer) => {
      let lengths = 0;
      let colours = 0;
      let insets = 0;
      for (const part of splitTop(layer, /\s/)) {
        if (part.toLowerCase() === "inset") insets += 1;
        else if (ANY_LENGTH.test(part)) lengths += 1;
        else if (isColour(part)) colours += 1;
        else return false;
      }
      return lengths >= 2 && lengths <= 4 && colours <= 1 && insets <= 1;
    });
  };
  var isLayer = (text) => {
    if (text.toLowerCase() === "auto") return true;
    if (!INTEGER.test(text)) return false;
    const value = Number(text);
    return value >= -2147483647 && value <= 2147483647;
  };
  var TIME = new RegExp(`^(${NUMBER})(ms|s)$`, "i");
  var EASING_KEYWORDS = /* @__PURE__ */ new Set(["linear", "ease", "ease-in", "ease-out", "ease-in-out"]);
  var CUBIC_BEZIER = new RegExp(`^cubic-bezier\\(\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*\\)$`, "i");
  var STEPS = /^steps\(\s*(\d{1,4})\s*(?:,\s*(start|end)\s*)?\)$/i;
  var isTime = (text) => {
    const match = TIME.exec(text);
    if (match === null) return false;
    const ms = Number(match[1]) * ((match[2] ?? "").toLowerCase() === "s" ? 1e3 : 1);
    return Number.isFinite(ms) && ms >= 0 && ms <= SYSTEM_MOTION_DURATION_MAX_MS;
  };
  var isEasing = (text) => {
    if (EASING_KEYWORDS.has(text.toLowerCase())) return true;
    const bezier = CUBIC_BEZIER.exec(text);
    if (bezier !== null) {
      const [x1, y1, x2, y2] = bezier.slice(1, 5).map(Number);
      if (x1 === void 0 || y1 === void 0 || x2 === void 0 || y2 === void 0) return false;
      return [x1, y1, x2, y2].every(Number.isFinite) && x1 >= 0 && x1 <= 1 && x2 >= 0 && x2 <= 1;
    }
    const steps = STEPS.exec(text);
    if (steps === null) return false;
    const count = Number(steps[1]);
    return count >= 1 && count <= SYSTEM_MOTION_STEPS_MAX;
  };
  var isMotionValue = (text) => isTime(text) || isEasing(text);
  var EASING_CURVES = Object.freeze({
    linear: [0, 0, 1, 1],
    ease: [0.25, 0.1, 0.25, 1],
    "ease-in": [0.42, 0, 1, 1],
    "ease-out": [0, 0, 0.58, 1],
    "ease-in-out": [0.42, 0, 0.58, 1]
  });
  var MOTION_NAME = /^--(?:duration|ease|motion)-/i;
  var FAMILY_NAME = /^(?:"[^"]+"|'[^']+'|[A-Za-z-][A-Za-z0-9-]*(?: +[A-Za-z-][A-Za-z0-9-]*)*)$/;
  var fieldValid = (field2, text) => {
    const lower = text.toLowerCase();
    switch (field2) {
      case "family": {
        const names = text.split(",").map((name) => name.trim());
        return names.length > 0 && names.every((name) => FAMILY_NAME.test(name));
      }
      case "size":
      case "letterSpacing":
        return lower === "normal" || ANY_LENGTH.test(text);
      case "weight": {
        if (lower === "normal" || lower === "bold" || lower === "lighter" || lower === "bolder") return true;
        if (!NUMBER_PATTERN.test(text)) return false;
        const weight = Number(text);
        return weight >= 1 && weight <= 1e3;
      }
      case "lineHeight":
        return lower === "normal" || NUMBER_PATTERN.test(text) && Number(text) >= 0 || ANY_LENGTH.test(text);
    }
  };
  var sectionValid = (section, text) => {
    switch (section) {
      case "colours":
        return isColour(text);
      case "spacing":
        return SPACING_LENGTH.test(text);
      case "radius":
        return ANY_LENGTH.test(text);
      case "sizes":
        return SPACING_LENGTH.test(text) || NUMBER_PATTERN.test(text);
      case "shadows":
        return isShadow(text, false);
      case "layers":
        return isLayer(text);
      case "motion":
        return isMotionValue(text);
      case "typography":
      case "other":
        return true;
    }
  };
  var validateTokenValue = (section, field2, text) => {
    const shape = field2 === null ? SECTION_SHAPES[section] : FIELD_SHAPES[field2];
    if (!passesRuleOne(text, field2 === null && section === "motion" ? MOTION_FUNCTIONS : void 0)) return { ok: false, sentence: shape };
    if (FORMULA_PATTERN.test(text)) return { ok: true, formula: true };
    const valid = field2 === null ? sectionValid(section, text) : fieldValid(field2, text);
    return valid ? { ok: true, formula: false } : { ok: false, sentence: shape };
  };
  var classifyToken = (name, value) => {
    const text = value.trim();
    const lower = name.toLowerCase();
    if (MOTION_NAME.test(name) && (text === "" || FORMULA_PATTERN.test(text) || isMotionValue(text))) return "motion";
    if (isColour(text)) return "colours";
    if (isShadow(text, true)) return "shadows";
    if (/radius|rounded/.test(lower)) return "radius";
    if (/(^--z-|z-?index|layer|stack)/.test(lower) && INTEGER.test(text)) return "layers";
    if (/space|spacing|gap|gutter|pad|margin|inset/.test(lower) && SPACING_LENGTH.test(text)) return "spacing";
    if (/font|family|text-|leading|line-height|tracking|letter|weight|^--fs-/.test(lower)) return "typography";
    if (/size|width|height|breakpoint|^--bp-|screen|container/.test(lower) && ANY_LENGTH.test(text)) return "sizes";
    return "other";
  };
  var DARK_MEDIA = /^\s*@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*$/i;
  var isRoot = (selector) => {
    const text = selector.trim();
    return text.length === ":root".length && text.toLowerCase() === ":root";
  };
  var normaliseAtRule = (prelude) => prelude.toLowerCase().replace(/\s*([():,])\s*/g, "$1").replace(/\s+/g, " ").trim();
  var normaliseSelector = (selector) => selector.toLowerCase().replace(/\s+/g, " ").replace(/\[\s*([a-z0-9_-]+)\s*=\s*(["']?)([a-z0-9_-]+)\2\s*\]/g, "[$1=$3]").trim();
  var selectorList = (prelude) => prelude.split(",").map(normaliseSelector);
  var LIGHT_EXTRACTION = /* @__PURE__ */ new Set([":root", "html", ":host", ".light", "[data-theme=light]"]);
  var DARK_TOP_EXTRACTION = /* @__PURE__ */ new Set([".dark", ":root.dark", "html.dark", "[data-theme=dark]", ":root[data-theme=dark]", "[data-mode=dark]"]);
  var partsOf = (ctx) => ctx.kind === "root" ? { atRules: [], selectors: [":root"] } : { atRules: ctx.atRules ?? [], selectors: ctx.selectors ?? [] };
  var isLightParts = (atRules, selectors, rules) => {
    const [selector] = selectors;
    if (atRules.length === 0 && selectors.length === 1 && selector !== void 0) {
      return rules === "system" ? isRoot(selector) : selectorList(selector).every((one) => LIGHT_EXTRACTION.has(one));
    }
    const [atRule] = atRules;
    return rules === "extraction" && atRules.length === 1 && selectors.length === 0 && atRule !== void 0 && normaliseAtRule(atRule) === "@theme";
  };
  var isDarkParts = (atRules, selectors, rules) => {
    const [selector] = selectors;
    const [atRule] = atRules;
    if (selectors.length !== 1 || selector === void 0) return false;
    if (atRules.length === 1 && atRule !== void 0 && DARK_MEDIA.test(atRule)) {
      return rules === "system" ? isRoot(selector) : selectorList(selector).every((one) => one === ":root" || one === "html");
    }
    return rules === "extraction" && atRules.length === 0 && selectorList(selector).every((one) => DARK_TOP_EXTRACTION.has(one));
  };
  var isLightContext = (ctx, rules) => {
    if (ctx.kind === "root") return true;
    const { atRules, selectors } = partsOf(ctx);
    return isLightParts(atRules, selectors, rules);
  };
  var isDarkContext = (ctx, rules) => {
    if (ctx.kind === "root") return false;
    const { atRules, selectors } = partsOf(ctx);
    return isDarkParts(atRules, selectors, rules);
  };
  var TOKEN_UNDO_REMOVED_MAX = TEXT_EDIT_MAX * 8;

  // src/shared/system-checklist.ts
  var SYSTEM_TOPIC_IDS = Object.freeze([
    "surface",
    "text",
    "border",
    "brand",
    "status",
    "type-styles",
    "spacing",
    "radius",
    "pairs",
    "dark-values",
    "state-colours",
    "data-colours",
    "control-sizes",
    "breakpoints",
    "elevation",
    "layers",
    "motion",
    "components",
    "examples",
    "focus-disabled",
    "voice",
    "navigation",
    "overlays",
    "forms",
    "feedback",
    "states",
    "data-display",
    "accessibility",
    "responsive",
    "logo",
    "brand-colour",
    "imagery",
    "marketing",
    // system-builder-depth Phase 2 (T11): a full system's foundations ask for at least one icon.
    "icons"
  ]);
  var TOPIC_SET = new Set(SYSTEM_TOPIC_IDS);
  var CHECKLIST_MIN = Object.freeze({ status: 3, typeStylesCore: 4, typeStylesFull: 6, spacing: 4 });
  var TOPICS = Object.freeze({
    foundations: {
      core: ["surface", "text", "border", "brand", "status", "type-styles", "spacing", "radius", "pairs", "dark-values"],
      full: ["state-colours", "data-colours", "control-sizes", "breakpoints", "elevation", "layers", "motion", "icons"]
    },
    components: { core: ["components", "examples"], full: ["focus-disabled"] },
    patterns: { core: ["voice"], full: ["navigation", "overlays", "forms", "feedback", "states", "data-display", "accessibility", "responsive", "motion"] },
    brand: { core: ["logo"], full: ["brand-colour", "imagery", "marketing"] }
  });
  var PATTERN_KIND_TOPIC = Object.freeze({
    voice: "voice",
    navigation: "navigation",
    overlays: "overlay",
    forms: "forms",
    feedback: "feedback",
    states: "states",
    "data-display": "data-display",
    accessibility: "accessibility",
    responsive: "responsive"
  });

  // src/shared/system-json.ts
  var AREA_OF_SECTION = Object.freeze({
    overview: "foundations",
    colours: "foundations",
    typography: "foundations",
    spacing: "foundations",
    radius: "foundations",
    shadows: "foundations",
    // system-builder-depth Phase 2 (§13 T10a): after shadows, in board order.
    motion: "foundations",
    layers: "foundations",
    sizes: "foundations",
    components: "components",
    patterns: "patterns",
    brand: "brand",
    assets: "brand"
  });
  var SYSTEM_AREAS = Object.freeze(["foundations", "components", "patterns", "brand"]);
  var SYSTEM_SECTIONS = Object.freeze(Object.keys(AREA_OF_SECTION));
  var RESERVED_SYSTEM_IDS = Object.freeze(["none", "ask"]);
  var SYSTEM_UNREADABLE_PREFIX = "Design Chamber can't read this design system.";
  var NOT_JSON = `${SYSTEM_UNREADABLE_PREFIX} system.json isn't valid JSON.`;
  var TOO_LARGE_JSON = `${SYSTEM_UNREADABLE_PREFIX} system.json is larger than 1 MB.`;
  var BOARD_LAYOUTS = Object.freeze(["card", "compact", "full", "table"]);
  var LAYOUTS_OF_SECTION = Object.freeze({
    components: BOARD_LAYOUTS,
    overview: BOARD_LAYOUTS,
    patterns: BOARD_LAYOUTS,
    brand: BOARD_LAYOUTS,
    colours: Object.freeze(["card", "compact", "table"]),
    spacing: Object.freeze(["card", "compact", "table"]),
    radius: Object.freeze(["card", "compact", "table"]),
    shadows: Object.freeze(["card", "compact", "table"]),
    // system-builder-depth Phase 2 (§13 T10a).
    motion: Object.freeze(["card", "compact", "table"]),
    sizes: Object.freeze(["card", "compact", "table"])
  });
  var SECTION_LAYOUT_ALIASES = Object.freeze({ notes: "overview" });
  var SYSTEM_TOKEN_RULES = Object.freeze({
    isLight: (ctx) => isLightContext(ctx, "system"),
    isDark: (ctx) => isDarkContext(ctx, "system"),
    classify: classifyToken,
    validate: validateTokenValue
  });
  var ENTRY_KINDS = Object.freeze({
    patterns: Object.freeze([
      "layout",
      "do-dont",
      "voice",
      "other",
      "navigation",
      "overlay",
      "forms",
      "data-display",
      "feedback",
      "states",
      "page",
      "responsive",
      "motion",
      "accessibility"
    ]),
    brand: Object.freeze(["marketing", "imagery", "logo-use", "other", "colour", "social", "email"])
  });
  var VIEWPORT_SENTENCE = `Each viewport needs an id (letters, digits, - or _), and a whole-number width from ${VIEWPORT_WIDTH_MIN} to ${VIEWPORT_WIDTH_MAX} and height from ${VIEWPORT_HEIGHT_MIN} to ${VIEWPORT_HEIGHT_MAX}.`;
  var BUILD_PLATFORMS = Object.freeze(["laptop-phone", "phone-first", "laptop", "custom"]);
  var PROPOSAL_TOO_MANY_FILES = `PROPOSAL.json lists more than ${SYSTEM_PROPOSAL_FILES_MAX} files. Ask the agent to split the change.`;

  // src/shared/checks.ts
  var num = (value, digits = 0) => value === void 0 ? "?" : digits === 0 ? String(Math.round(value)) : value.toFixed(digits);
  var fileOf = (f) => f.file ?? "This design";
  var DATA_WIDTH_WORDS = { full: "1,400 px", "beside-chat": "400 px", phone: "390 px" };
  var DATA_STEP_SCREEN = /^step-([1-9][0-9]?)$/;
  var dataAt = (f, article) => {
    const width = f.viewport !== null && Object.hasOwn(DATA_WIDTH_WORDS, f.viewport) ? DATA_WIDTH_WORDS[f.viewport] : void 0;
    const step = f.screen === null ? null : DATA_STEP_SCREEN.exec(f.screen);
    const lower = article.toLowerCase();
    if (step !== null) return `In story step ${step[1] ?? ""}${width === void 0 ? "" : ` at ${width}`}, ${lower}`;
    return width === void 0 ? article : `At ${width}, ${lower}`;
  };
  var skippedSentence = (f) => {
    const count = Math.round(f.params?.count ?? 0);
    if (f.file === "board.html") {
      const passes = count === 1 ? "1 board pass was" : `${count} board passes were`;
      if (f.params?.reason === "failures") return `${passes} not drawn (the browser failed three times in a row).`;
      return `${passes} not drawn (the check ran out of time). Check again with --area <area> or --scheme dark.`;
    }
    if (f.file !== null && f.file.startsWith("screens/")) {
      const screens = count === 1 ? "1 screen artboard was" : `${count} screen artboards were`;
      const why = f.params?.reason === "failures" ? "the browser failed three times in a row" : f.params?.reason === "budget" ? "the check ran out of time" : `the limit is ${num(f.params?.max)} per check`;
      return `${screens} not drawn (${why}). Use --screen <id> to check the rest.`;
    }
    const what = `${count} ${count === 1 ? "artboard was" : "artboards were"} not rendered`;
    if (f.params?.reason === "budget") return `${what} (the run took longer than ${Math.round(CHECK_RUN_BUDGET_MS / 1e3)} seconds).`;
    if (f.params?.reason === "failures") return `${what} (the browser failed three times in a row).`;
    return `${what} (the limit is ${num(f.params?.max)} per run). Use --screen <id> to check the rest.`;
  };
  var systemNameOf = (f) => f.params?.system ?? "the design system";
  var repoNameOf = (f) => f.params?.repo ?? "the repo";
  var DEPTH_LABELS = { tokens: "tokens only", core: "product core", full: "full" };
  var LISTED_SINGULAR = { variants: "variant", sizes: "size", states: "state" };
  var AREA_LABELS = {
    foundations: "Foundations",
    components: "Components",
    patterns: "Patterns & voice",
    brand: "Brand & marketing"
  };
  var SECRET_KIND_LABELS = {
    "aws-key": "an AWS key",
    "github-token": "a GitHub token",
    "openai-style-key": "an OpenAI-style key",
    "slack-token": "a Slack token",
    "google-key": "a Google key",
    "private-key": "a private key"
  };
  var LIVING_FAILED_REASONS = {
    "too-large": "it would be too large.",
    bundle: "a file couldn't be embedded.",
    unsafe: "it didn't pass the safety check.",
    "no-snapshot": "the repo hasn't been read yet.",
    secret: "it would show something shaped like a secret."
  };
  var WALL_FAILED_REASONS = {
    "too-large": "the wall is too large for one picture.",
    time: "it took too long.",
    write: "it couldn't be saved."
  };
  var BUILD_PROBLEM_SENTENCES = {
    unreadable: () => "BUILD.json isn't valid JSON.",
    "ticket-unknown": () => "This design system was started from a chat Design Chamber no longer knows. Start it again with /design-system.",
    "ticket-needed": () => "A system that lives in a repo needs a build ticket. Start it with /design-system in the project's chat.",
    "repo-outside-project": () => "The repo must be the project this chat is in, or a folder inside it. To use a folder above it, such as the root of a monorepo, open a chat in that folder and run /design-system there.",
    "repo-overlap": () => "Another design system already uses this repo folder or living-page path.",
    "living-page-exists": (f) => `The living-page path already exists in ${repoNameOf(f)} and isn't this system's living page. Pick another path.`,
    "code-outside-project": () => "The code folder must be the project this chat is in, or a folder inside it.",
    "home-changed": (f) => `${systemNameOf(f)} already has files in ${repoNameOf(f)}, so its home can't change. Make a new system to move it.`,
    "ticket-changed": () => "BUILD.json names another build. Keep the ticket this system started with.",
    "applied-unknown-proposal": (f) => `The agent says it applied a proposal you didn't approve here. Check ${repoNameOf(f)}'s history.`,
    "existing-outside-project": () => "The existing system folder is outside the project it was found in; it was ignored."
  };
  var PROPOSAL_PROBLEM_SENTENCES = {
    "not-adopted": "the system has not been adopted from a build yet.",
    round: "the interview is not finished; a proposal needs round two or done.",
    "path-outside": "a system file lies outside the system folder.",
    "living-page-path": "the living-page file is not the build's living-page path.",
    "create-exists": "a file the proposal creates already exists in the repo. The proposal must change it, not create it.",
    "from-missing": "a proposed file is missing from proposal/.",
    "describe-change": "Describe only never changes the app's code.",
    "internal-parts": "an internal system's proposal can only hold token fixes.",
    "none-fixes": "a build with no code to fix cannot hold token fixes.",
    rewritten: "this proposal changed after it was shown. Ask the agent for a new one.",
    unreadable: "PROPOSAL.json isn't valid JSON.",
    // §5.14 step 4: problems of the preview generated from proposal/.
    "preview-too-large": "the living page it proposes would be too large.",
    "preview-unsafe": "the living page it proposes didn't pass the safety check.",
    "preview-secret": "the living page it proposes shows something shaped like a secret. Remove it before you approve."
  };
  var driftScope = (f, core) => {
    const base = `In CSS variables and token JSON, ${core}`;
    const unread = f.params?.unread ?? 0;
    if (unread <= 0) return base;
    return `${base} Design Chamber can't read ${num(unread)} token ${unread === 1 ? "file" : "files"}, so differences there aren't counted.`;
  };
  var FINDING_NAME_MAX = 80;
  var clean = (text) => cleanDetail(text, FINDING_NAME_MAX).replace(/"/g, "'");
  var LAYOUT_FILE_SENTENCE = "layout.json is written by Design Chamber for the user; your change may be lost.";
  var wallOverruledSentence = (screen, agentWall, userWall) => `You put "${clean(screen)}" on ${clean(agentWall)}, but the user moved it to ${clean(userWall)}. Yours is ignored.`;
  var noteEditedSentence = (text) => `The user edited the note "${clean(text)}"; your change to it is ignored.`;
  var wallFullSentence = (wall, count, max, first) => count === 1 ? `${clean(wall)} shows up to ${num(max)} screens, so "${clean(first)}" isn't on it. Put it on another wall.` : `${clean(wall)} shows up to ${num(max)} screens, so ${num(count)} screens from "${clean(first)}" on aren't on it. Put them on another wall.`;
  var wallHiddenSentence = (grouped, name, shown, list2) => {
    if (grouped === "row")
      return `Row "${clean(name)}" is shown at ${clean(shown)}, and these boards can't be shown on the wall: ${list2}. Give its screens the same sizes, or take the "row" mark off to see every size.`;
    if (grouped === "flow") return `Flow "${clean(name)}" is shown at ${clean(shown)}, and these boards can't be shown on the wall: ${list2}. Give its steps the same sizes.`;
    return `The directions of "${clean(name)}" are shown at ${clean(shown)}, and these boards can't be shown on the wall: ${list2}. Give the directions the original's sizes.`;
  };
  var placedScreenGoneSentence = (screen) => `${clean(screen)} had a position the user set; the screen is gone.`;
  var systemFontSentence = (design, font2, system) => `${clean(design)} uses the font "${clean(font2)}", which the system ${clean(system)} doesn't have.`;
  var hardcodedColourSentence = (design, colour, token) => `${clean(design)} hardcodes ${clean(colour)}; use ${(typeof token === "string" ? [token] : token).map((name) => `var(${clean(name)})`).join(" or ")}.`;
  var SCALE_NOUNS = { spacing: "spacing", radius: "radius", "font-size": "font size" };
  var offScaleSentence = (design, kind, count, example) => `${clean(design)} has ${count} ${SCALE_NOUNS[kind]} value${count === 1 ? "" : "s"} off the system's scale, for example ${clean(example)}.`;
  var fitNameOf = (f) => f.params?.name ?? fileOf(f);
  var BOARD_MEDIA_NAME = "A picture or video in board.json names a file in assets/ whose name a check can't report. Rename it with letters, digits, dots, dashes and underscores.";
  var BOARD_MEDIA_SOME = "A picture or video board.json names";
  var boardMediaFile = (f) => f.file === null || f.file === "board.json" ? BOARD_MEDIA_SOME : f.file;
  var RULES = {
    "overflow-x": { severity: "error", sentence: (f, where) => `${where}: the content is ${num(f.params?.px)}px wide, wider than the ${num(f.params?.width)}px viewport.` },
    "text-clipped": { severity: "warning", sentence: (_f, where) => `${where}: some text is cut off.` },
    // Phase 4 sizes (WP-C4): a print artboard is pictured and exported one page at a time, cut at each page edge.
    "print-page-cut": { severity: "warning", sentence: (_f, where) => `${where}: a line of text runs across a page break, so it prints cut in half. Move it onto one page.` },
    "print-pages-over": {
      severity: "info",
      sentence: (f, where) => {
        const shown = Math.round(f.params?.max ?? 0);
        const more2 = Math.max(0, Math.round(f.params?.count ?? 0) - shown);
        return `${where}: the first ${num(shown)} pages are pictured, ${morePagesText(more2) || "and no more"}. Export a PDF to see the rest.`;
      }
    },
    "text-overlap": { severity: "warning", sentence: (_f, where) => `${where}: two pieces of text overlap.` },
    contrast: {
      severity: "error",
      sentence: (f, where) => `${where}: text contrast is ${num(f.params?.ratio, 1)}:1, below the ${num(f.params?.min, 1)}:1 that WCAG AA asks for.`
    },
    "img-alt": { severity: "error", sentence: (_f, where) => `${where}: an image has no alt text.` },
    "control-label": { severity: "error", sentence: (_f, where) => `${where}: a form field has no label.` },
    "button-name": { severity: "error", sentence: (_f, where) => `${where}: a button or link has no name.` },
    "screen-tall": { severity: "warning", sentence: (f, where) => `${where}: this screen is ${num(f.params?.ratio, 1)} viewports tall. Split it into several screens.` },
    "page-height": { severity: "info", sentence: (f, where) => `${where}: the page is ${num(f.params?.px)}px tall.` },
    "console-error": { severity: "error", sentence: (_f, where) => `${where}: a script error.` },
    "request-blocked": { severity: "error", sentence: (_f, where) => `${where}: a request to the internet was blocked.` },
    "dialog-opened": { severity: "info", sentence: (_f, where) => `${where}: the page opened an alert or confirm box.` },
    "render-failed": { severity: "error", sentence: (_f, where) => `${where} could not be rendered.` },
    "render-timeout": { severity: "warning", sentence: (_f, where) => `${where} took too long to render and was skipped.` },
    "render-skipped": { severity: "info", sentence: (f) => skippedSentence(f) },
    "browser-missing": { severity: "info", sentence: () => "No Chrome, Edge or Chromium was found, so nothing was rendered." },
    // Flow rows (§6.4): the wall picture is a bonus; when it cannot be made the run still succeeds
    // and this one note says why. A stored finding with no reason reads without guessing one.
    "wall-picture-failed": {
      severity: "info",
      sentence: (f) => f.params?.wall === void 0 ? "The wall picture couldn't be made." : `The wall picture couldn't be made: ${WALL_FAILED_REASONS[f.params.wall]}`
    },
    "design-json-missing": { severity: "error", sentence: () => "design.json is missing. Write it before the HTML." },
    "design-json-invalid": { severity: "error", sentence: () => "design.json is not valid JSON." },
    "design-json-field": { severity: "warning", sentence: (f) => `design.json: "${f.params?.field ?? "?"}" was ignored.` },
    // Flow rows (§6.6): the design.json flow warnings, in the same words the design-warnings band
    // uses (one shared sentence function). Without a valid `flow` param the mark reads as ignored.
    "design-json-flow": {
      severity: "warning",
      sentence: (f) => f.params?.flow === void 0 ? "design.json: a flow mark was ignored." : flowProblemSentence(f.params.flow, { screen: f.screen ?? void 0, name: f.params.flowName, count: f.params.count })
    },
    // Row marks (row-marks-technical §8): the same shared sentence the design-warnings band uses.
    // Its own code, so an older reader never prints a row problem in a flow sentence. Without a
    // valid `row` param the mark reads as ignored.
    "design-json-row": {
      severity: "warning",
      sentence: (f) => f.params?.row === void 0 ? "design.json: a row mark was ignored." : rowProblemSentence(f.params.row, { screen: f.screen ?? void 0, name: f.params.rowName, count: f.params.count })
    },
    "screen-file-missing": { severity: "error", sentence: (f) => `${fileOf(f)} is listed in design.json but does not exist.` },
    "screen-unlisted": { severity: "warning", sentence: (f) => `${fileOf(f)} is not in design.json screens, so the wall does not show it.` },
    "screen-per-viewport": {
      severity: "warning",
      sentence: (f) => `${fileOf(f)} looks like a device copy of "${f.params?.base ?? "?"}". Use one responsive file per screen.`
    },
    "entry-missing": { severity: "error", sentence: () => "index.html is missing." },
    "ref-missing": { severity: "error", sentence: (f) => `${fileOf(f)} links to a file that does not exist.` },
    "ref-outside": { severity: "error", sentence: (f) => `${fileOf(f)} links to a file outside the design folder.` },
    "remote-ref": { severity: "error", sentence: (f) => `${fileOf(f)} loads a file from the internet, which the viewer blocks.` },
    "module-import": { severity: "warning", sentence: (f) => `${fileOf(f)} imports another script file, which can't load here.` },
    "doc-doctype": { severity: "warning", sentence: (f) => `${fileOf(f)} does not start with <!doctype html>.` },
    "doc-lang": { severity: "warning", sentence: (f) => `${fileOf(f)} has no lang on <html>.` },
    "doc-viewport": { severity: "warning", sentence: (f) => `${fileOf(f)} has no viewport meta tag.` },
    "doc-title": { severity: "warning", sentence: (f) => `${fileOf(f)} has no <title>.` },
    "doc-charset": { severity: "info", sentence: (f) => `${fileOf(f)} does not declare its charset.` },
    "token-redefined": {
      severity: "warning",
      sentence: (f) => f.params?.system !== void 0 ? `${fileOf(f)} redefines ${num(f.params?.count)} tokens from the design system ${f.params.system}. Use the system's values, or ask the user to change the system.` : `${fileOf(f)} redefines ${num(f.params?.count)} tokens from tokens.css. Change them in tokens.css.`
    },
    "token-hardcoded": {
      severity: "info",
      sentence: (f) => f.params?.system !== void 0 ? `${fileOf(f)} has ${num(f.params?.count)} hardcoded colours although the design system ${f.params.system} defines colours. Use its tokens.` : `${fileOf(f)} has ${num(f.params?.count)} hardcoded colours although tokens.css defines colours.`
    },
    "tweak-broken": {
      severity: "warning",
      sentence: (f) => {
        const field2 = f.params?.field ?? "?";
        if (f.params?.tweak === "missing") return `design.json: the tweak for ${field2} names a variable tokens.css does not define.`;
        if (f.params?.tweak === "formula") return `design.json: the tweak for ${field2} points at a formula in tokens.css (calc() or var()), so it can't be tuned.`;
        if (f.params?.tweak === "unit") return `design.json: the tweak for ${field2} uses a different unit than tokens.css.`;
        return "design.json declares tweaks, but the design has no tokens.css.";
      }
    },
    "check-partial": { severity: "info", sentence: () => "Some files were not checked in time." },
    // Phase 2.5 §10.1: a design against its linked system.
    "system-drift": {
      severity: "warning",
      // `part: 'system-files'` when the tokens couldn't be compared (the system no longer holds the
      // copy's original tokens.css) or other copy files changed: the files are counted instead.
      sentence: (f) => f.params?.part === "system-files" ? `This design's copy of ${systemNameOf(f)} was changed: ${num(f.params?.count)} ${f.params?.count === 1 ? "file differs" : "files differ"} from revision ${num(f.params?.revision)}. Put them back, or keep the changes in this design's own tokens.css.` : `This design's copy of ${systemNameOf(f)} was changed: ${num(f.params?.count)} tokens differ from revision ${num(f.params?.revision)}. Put them back, or keep them as this design's own overrides.`
    },
    "system-copy-missing": {
      severity: "warning",
      sentence: (f) => `This design's copy of ${systemNameOf(f)} is missing ${num(f.params?.count)} files.`
    },
    "system-copy-invalid": {
      severity: "warning",
      sentence: () => "system/COPY.json can't be read, so Design Chamber can't tell which system this design uses."
    },
    "system-choice": {
      severity: "warning",
      sentence: (f) => f.params?.choice === "draft" ? `design.json asks for the design system "${f.params?.value ?? "?"}", which isn't ready yet.` : `design.json asks for the design system "${f.params?.value ?? "?"}", which isn't a Ready system in this Designs folder.`
    },
    // Phase 2.5 §10.3: checking a system.
    "system-unreadable": {
      severity: "error",
      sentence: () => "Design Chamber can't read this design system. system.json isn't valid JSON."
    },
    "system-entry-invalid": {
      severity: "warning",
      sentence: () => "system.json has entries Design Chamber can't read."
    },
    "system-value-invalid": {
      severity: "error",
      sentence: () => "tokens.css holds a value that isn't valid for its section."
    },
    "system-font-missing": {
      severity: "error",
      sentence: (f) => `${fileOf(f)} is listed as a font but is missing or can't be used.`
    },
    "system-overview-empty": { severity: "warning", sentence: () => "The system has no overview yet." },
    "system-overview-long": {
      severity: "warning",
      sentence: () => "Keep the overview under 4 000 characters. Move detail into a note."
    },
    "system-note-long": {
      severity: "warning",
      sentence: () => "A note is over 20 000 characters. Shorten it or split it."
    },
    "system-example-remote": {
      severity: "error",
      sentence: (f) => `${fileOf(f)} loads files from the internet, which the living page can't use.`
    },
    "system-token-undefined": {
      severity: "warning",
      sentence: () => "A component names a token the system doesn't define."
    },
    "system-token-cap": {
      severity: "warning",
      sentence: () => "Design systems hold up to 2 000 tokens. The rest weren't read."
    },
    // Phase 2.5 §10.4: the repo-backed system (S8, with the rev 3 wording).
    "system-living-missing": {
      severity: "warning",
      sentence: (f) => `${systemNameOf(f)} lives in ${repoNameOf(f)} but has no living page yet.`
    },
    "system-living-stale": {
      severity: "warning",
      sentence: (f) => `The living page was generated from revision ${num(f.params?.from)}; ${systemNameOf(f)} is at revision ${num(f.params?.revision)}.`
    },
    "system-living-changed": {
      severity: "warning",
      sentence: () => "The living page in the repo differs from the one Design Chamber generated."
    },
    "system-living-unsafe": {
      severity: "error",
      sentence: () => "The living page has markup Design Chamber didn't generate and can't check as safe."
    },
    "system-living-failed": {
      severity: "warning",
      sentence: (f) => `Design Chamber couldn't generate the living page: ${LIVING_FAILED_REASONS[f.params?.failed ?? "too-large"]}`
    },
    "system-repo-unreadable": {
      severity: "error",
      sentence: (f) => `Design Chamber can't read ${repoNameOf(f)}'s design system folder. Choose another folder on the system page.`
    },
    "system-snapshot-changed": {
      severity: "warning",
      sentence: (f) => `${systemNameOf(f)}'s snapshot was changed outside Design Chamber. Re-sync to read ${repoNameOf(f)} again.`
    },
    "system-code-drift": {
      severity: "warning",
      sentence: (f) => driftScope(f, `${num(f.params?.count)} tokens differ from ${systemNameOf(f)}. Ask the agent to reconcile.`)
    },
    "system-code-differs": {
      severity: "warning",
      sentence: (f) => driftScope(f, `${num(f.params?.count)} tokens still differ from what ${systemNameOf(f)} describes.`)
    },
    "system-build-invalid": {
      severity: "warning",
      sentence: (f) => {
        const reason = f.params?.build;
        const sentence = reason !== void 0 ? BUILD_PROBLEM_SENTENCES[reason](f) : "Ask the agent to fix it.";
        return `BUILD.json can't be used: ${sentence}`;
      }
    },
    "system-coverage-empty": {
      severity: "warning",
      sentence: (f) => `${systemNameOf(f)} covers ${AREA_LABELS[f.params?.area ?? "foundations"]} but has nothing there yet.`
    },
    // Phase 2.5 rev 3 (§10.4).
    "system-living-reformatted": {
      severity: "info",
      sentence: () => "The living page may have been reformatted since it was generated. Its values are current."
    },
    "system-living-secret": {
      // Error unless the page is dev-only; `severityOf` reads the validated `access` param.
      severity: "error",
      sentence: (f) => {
        const count = Math.max(1, Math.round(f.params?.count ?? 1));
        const label = SECRET_KIND_LABELS[f.params?.kind ?? "aws-key"];
        const what = count === 1 ? `something shaped like a secret (${label})` : `${num(count)} things shaped like secrets (${label})`;
        return `The living page shows ${what}. Remove ${count === 1 ? "it" : "them"} from the system.`;
      }
    },
    "system-landed-differs": {
      severity: "warning",
      sentence: (f) => f.params?.part !== void 0 ? `The agent says it applied ${f.params.part}, but Design Chamber found none in ${repoNameOf(f)}.` : `What landed in ${repoNameOf(f)} differs from the proposal you approved in ${num(f.params?.count)} files.`
    },
    "system-proposal-invalid": {
      severity: "warning",
      sentence: (f) => {
        const reason = f.params?.proposal;
        if (reason === void 0 || reason === "unreadable" && f.detail !== void 0) return "PROPOSAL.json can't be used. Ask the agent to fix it.";
        return `PROPOSAL.json can't be used: ${PROPOSAL_PROBLEM_SENTENCES[reason]}`;
      }
    },
    // Board layout hints and the visual system check (documentation/specs/system-board-layout-and-visual-check.md §B.6).
    "system-layout-invalid": {
      severity: "warning",
      sentence: (f) => {
        const count = Math.round(f.params?.count ?? 0);
        const misplaced = Math.min(count, Math.round(f.params?.misplaced ?? 0));
        const tail = "so those entries use the default. Each one listed says what its place takes.";
        if (misplaced === 0) return `system.json asks for ${num(count)} board layouts Design Chamber doesn't know, ${tail}`;
        if (misplaced === count) return `system.json asks for ${num(count)} board layouts in places that don't take them, ${tail}`;
        return `system.json asks for ${num(count)} board layouts it can't use (${num(count - misplaced)} Design Chamber doesn't know, ${num(misplaced)} in places that don't take them), ${tail}`;
      }
    },
    "system-board-overflow": {
      severity: "warning",
      sentence: (f, where) => `${where}: the board is ${num(f.params?.px)}px wide, wider than the ${num(f.params?.width)}px it has, so it scrolls sideways.`
    },
    "system-board-preview-wide": {
      severity: "warning",
      sentence: (f, where) => `${where}: this example is ${num(f.params?.px)}px wide but the board can give it ${num(f.params?.width)}px, so it scrolls sideways in its card.`
    },
    "system-board-preview-outside": {
      severity: "warning",
      sentence: (f, where) => `${where}: part of this example sits ${num(f.params?.px)}px outside its card, so it's cut off or covers other entries.`
    },
    "system-board-text-outside": {
      severity: "warning",
      sentence: (f, where) => `${where}: text runs ${num(f.params?.px)}px outside its card.`
    },
    "system-board-hint-small": {
      severity: "info",
      sentence: (f, where) => `${where}: this entry is set to ${f.params?.layout ?? "card"} but needed the full width. Set its layout to full.`
    },
    // system-builder-depth §4.5: what the files say about completeness, labels and contrast.
    "system-example-missing": {
      // Info for a core system, a warning for a full one: `severityOf` reads the validated `depth` param.
      severity: "info",
      sentence: (f) => {
        const count = Math.max(1, Math.round(f.params?.count ?? 1));
        return count === 1 ? "1 entry has no live example yet, so the board shows only its words." : `${num(count)} entries have no live example yet, so the board shows only their words.`;
      }
    },
    "system-states-missing": {
      severity: "warning",
      sentence: (f) => {
        const count = Math.max(1, Math.round(f.params?.count ?? 1));
        const listed = f.params?.listed ?? "states";
        const what = count === 1 ? `1 ${LISTED_SINGULAR[listed]} listed in system.json has` : `${num(count)} ${listed} listed in system.json have`;
        return `${what} no labelled instance in ${count === 1 ? "its" : "their"} example. Label each one with data-dc-${LISTED_SINGULAR[listed]}.`;
      }
    },
    "system-contrast-low": {
      severity: "warning",
      sentence: (f) => {
        const count = Math.max(1, Math.round(f.params?.count ?? 1));
        const scheme = f.params?.scheme === "dark" ? "dark" : "light";
        return count === 1 ? `1 colour pair is under its contrast level on the ${scheme} scheme.` : `${num(count)} colour pairs are under their contrast level on the ${scheme} scheme.`;
      }
    },
    "system-coverage-gap": {
      // Info for a core system, a warning for a full one, as `system-example-missing`.
      severity: "info",
      sentence: (f) => {
        const count = Math.max(1, Math.round(f.params?.count ?? 1));
        return `${AREA_LABELS[f.params?.area ?? "foundations"]} is missing ${count === 1 ? "1 thing" : `${num(count)} things`} a ${DEPTH_LABELS[f.params?.depth ?? "core"]} system covers.`;
      }
    },
    // ---- system-builder-depth Phase 2, Wave 0 (§13 T10a, T11): nothing raises these yet ----
    "system-motion-no-reduced": {
      severity: "warning",
      sentence: (f) => {
        const count = Math.max(1, Math.round(f.params?.count ?? 1));
        return count === 1 ? "1 example moves but has no prefers-reduced-motion rule." : `${num(count)} examples move but have no prefers-reduced-motion rule.`;
      }
    },
    "system-icons-mixed": {
      severity: "info",
      sentence: () => "The icons mix viewBox sizes or stroke widths, so they may not look like one set."
    },
    // ---- end system-builder-depth Phase 2 ----
    // ---- system-builder-depth Phase 3 (§13 T16): `count` is the states in this example that changed nothing ----
    "system-state-unstyled": {
      severity: "warning",
      sentence: (f) => {
        const count = Math.max(1, Math.round(f.params?.count ?? 1));
        const base = count === 1 ? "The example labels a state its CSS doesn't style: forced on the element, it changes nothing you can see. Style it, or remove the label." : `The example labels ${num(count)} states its CSS doesn't style: forced on the element, they change nothing you can see. Style them, or remove the labels.`;
        const hint = f.params?.hint;
        const rest = hint === "rest" || hint === "both" ? ' There is no resting copy beside the labelled one to force the state on: add one labelled data-dc-state="rest" with the same variant and size.' : "";
        const focus = hint === "focus-visible" || hint === "both" ? " It is labelled focus but its CSS styles :focus-visible: label it focus-visible, or style :focus too." : "";
        return `${base}${rest}${focus}`;
      }
    },
    // T18: `px` = the source's width when no viewport matches; `reason` limit or budget with `count` (and `max`); neither = unreadable.
    "system-compare-skipped": {
      severity: "info",
      sentence: (f) => {
        const count = Math.max(1, Math.round(f.params?.count ?? 1));
        const sheets = count === 1 ? "1 compare sheet was" : `${num(count)} compare sheets were`;
        if (f.params?.reason === "limit") return `${sheets} not made (the limit is ${num(f.params.max)} per check). Use --screen <id> to compare the rest.`;
        if (f.params?.reason === "budget" || f.params?.reason === "failures") return `${sheets} not made (the check ran out of time). Use --screen <id> to compare the rest.`;
        if (f.params?.px !== void 0) return `The source picture is ${num(f.params.px)} px wide; no viewport of this screen matches. Save a screenshot as wide as one of its viewports.`;
        return "The source picture can't be read as a PNG or JPEG, so no compare sheet was made.";
      }
    },
    // ---- end system-builder-depth Phase 3 ----
    // ---- Phase 4 A1 (library and canvas spec §L): a design against its linked system ----
    // A finding missing a param it needs reads as the general sentence, never as a guess.
    "system-font": {
      severity: "warning",
      sentence: (f) => f.params?.font !== void 0 && f.params.system !== void 0 ? systemFontSentence(fitNameOf(f), f.params.font, f.params.system) : `${clean(fitNameOf(f))} uses a font the design system doesn't have.`
    },
    "system-colour-token": {
      severity: "warning",
      sentence: (f) => f.params?.colour !== void 0 && f.params.tokens !== void 0 ? hardcodedColourSentence(fitNameOf(f), f.params.colour, f.params.tokens) : `${clean(fitNameOf(f))} hardcodes a colour the design system has a token for.`
    },
    "system-off-scale": {
      severity: "info",
      sentence: (f) => f.params?.scale !== void 0 && f.params.count !== void 0 && f.params.example !== void 0 ? offScaleSentence(fitNameOf(f), f.params.scale, Math.max(1, Math.round(f.params.count)), f.params.example) : `${clean(fitNameOf(f))} has values off the system's scale.`
    },
    // ---- Phase 4 layout (library and canvas spec §K): the user's arrangement wins over the agent's ----
    "layout-file-edited": { severity: "warning", sentence: () => LAYOUT_FILE_SENTENCE },
    "drawings-invalid": { severity: "error", sentence: () => "drawings.json can't be read, so the user's drawings don't show. Fix it, or leave it to them." },
    "drawings-type": {
      severity: "warning",
      sentence: (f) => `drawings.json has ${f.params?.count === void 0 ? "items" : `${num(f.params.count)} item(s)`} of a kind a canvas doesn't draw. It takes text, shape, table, stroke, connector and group.`
    },
    "drawings-case": { severity: "warning", sentence: () => "The drawings file has the wrong letter case. Rename it to drawings.json." },
    "drawings-not-drawn": { severity: "info", sentence: () => "The drawings couldn't be drawn into the wall picture." },
    "wall-overruled": {
      severity: "info",
      sentence: (f) => f.screen !== null && f.params?.wallFrom !== void 0 && f.params.wallTo !== void 0 ? wallOverruledSentence(f.screen, f.params.wallFrom, f.params.wallTo) : "The user moved a screen you placed to another wall. Yours is ignored."
    },
    "note-edited": {
      severity: "info",
      sentence: (f) => f.params?.text !== void 0 ? noteEditedSentence(f.params.text) : "The user edited a note; your change to it is ignored."
    },
    "wall-full": {
      severity: "warning",
      sentence: (f) => f.screen !== null && f.params?.wallTo !== void 0 && f.params.count !== void 0 && f.params.max !== void 0 ? wallFullSentence(f.params.wallTo, Math.max(1, Math.round(f.params.count)), Math.round(f.params.max), f.screen) : "A wall has more screens than it shows. Put some on another wall."
    },
    "wall-hidden": {
      severity: "warning",
      sentence: (f) => f.params?.grouped !== void 0 && f.params.rowName !== void 0 && f.params.value !== void 0 && f.params.list !== void 0 ? wallHiddenSentence(f.params.grouped, f.params.rowName, f.params.value, f.params.list) : "Some boards in a row can't be shown on the wall. Give its screens the same sizes."
    },
    "placed-screen-gone": {
      severity: "info",
      sentence: (f) => f.screen !== null ? placedScreenGoneSentence(f.screen) : "A screen had a position the user set; the screen is gone."
    },
    "system-board-partial": {
      severity: "info",
      sentence: (f) => {
        const count = Math.round(f.params?.count ?? 0);
        const areas = count === 1 ? "1 area" : `${num(count)} areas`;
        const its = count === 1 ? "its" : "their";
        switch (f.params?.pictured) {
          case "entries":
            return `Only the first ${num(f.params?.max)} entries were measured.`;
          case "motion":
            if (count === 0) return "No motion strip was taken: the check ran out of time for them.";
            return count === 1 ? "Only the first motion strip was taken; the other moving elements were not pictured." : `Only the first ${num(count)} motion strips were taken; the other moving elements were not pictured.`;
          case "states":
            if (count === 0) return "No labelled state was forced and pictured: the check ran out of time for them.";
            return count === 1 ? "Only the first labelled state was forced and pictured; the others were not checked." : `Only the first ${num(count)} labelled states were forced and pictured; the others were not checked.`;
          case "gap":
            return `${count === 1 ? "Part of 1 area is" : `Parts of ${areas} are`} in no picture (the picture limit for one check); the parts are listed. All of the board was measured, so the findings cover them.`;
          case "no-overview":
            return `${areas} ${count === 1 ? "has" : "have"} no overview picture (it couldn't be made); ${its} full-size pictures show all of ${count === 1 ? "it" : "them"}.`;
          case "overview":
            return `The overview of ${areas} stops early; ${its} full-size pictures show the rest, and all of the board was measured.`;
          default:
            return `${areas} ${count === 1 ? "has" : "have"} full-size pictures for only part of ${its} length (the picture limit for one check); ${its} overview shows the rest, and all of the board was measured.`;
        }
      }
    },
    // ---- Phase 4 whiteboard (AD-26), W-T0 ----
    // Severities are the spec's. These sentences are the fallback from code and params alone; WP-W1-C adds the
    // board page, item ids and line from `CheckFindingData.board` in report-text.ts.
    "board-invalid": { severity: "error", sentence: () => "board.json can't be read. Fix it; until then the user sees the last good version." },
    "board-problem": { severity: "warning", sentence: () => "Part of board.json was skipped: an unknown item type, or a link to an id that isn't there." },
    "board-design-files": { severity: "error", sentence: (f) => `A whiteboard folder can't hold ${f.file ?? "design.json, index.html or screens/"}. Remove it.` },
    "board-cap": {
      severity: "error",
      sentence: (f) => f.params?.count === void 0 || f.params.max === void 0 ? "board.json is over one of its limits." : `board.json has ${num(f.params.count)}, over the limit of ${num(f.params.max)}.`
    },
    "board-overlap": { severity: "warning", sentence: () => "Two items on the board overlap. Move one, or leave out x and y so Design Chamber places it." },
    "board-text-clipped": { severity: "warning", sentence: () => "The text of an item is cut off. Shorten it, or let the item grow." },
    "board-text-tiny": {
      severity: "warning",
      sentence: (f) => f.params?.px === void 0 ? "Some text is too small to read at 100%. Shorten it or make the item bigger." : `Some text is ${num(f.params.px)} units tall, too small to read at 100%. Shorten it or make the item bigger.`
    },
    "board-contrast": {
      severity: "warning",
      sentence: (f) => f.params?.ratio === void 0 || f.params.min === void 0 ? "Some text is hard to read against what is behind it. Use palette colours, which always pass." : `Some text has contrast ${num(f.params.ratio, 1)}${f.params.scheme === void 0 ? "" : ` in ${f.params.scheme}`} (needs ${num(f.params.min, 1)}). Use palette colours, which always pass.`
    },
    "board-connector-loose": { severity: "warning", sentence: () => `A connector doesn't connect to anything at one end. Attach it with "to": {"item": "<id>"}.` },
    "board-connector-crosses": { severity: "info", sentence: () => "A connector runs through an item it doesn't join." },
    "board-far": { severity: "warning", sentence: () => "An item is far away from everything else on its page. Move it near the rest or leave out x and y." },
    "board-outside-section": { severity: "warning", sentence: () => "An item sits outside the section that holds it. Leave out x and y so it is placed inside." },
    "board-section-small": {
      severity: "warning",
      sentence: (f) => `A section is too small for its ${f.params?.count === void 0 ? "" : `${num(f.params.count)} `}items. Remove its w and h so it grows.`
    },
    "board-section-empty": { severity: "info", sentence: () => "A section is empty." },
    "board-drawing": {
      severity: "warning",
      sentence: (f) => f.params?.field === "colour" ? "A drawing uses a colour the board doesn't have, so it is drawn in ink." : "A drawing has a path that can't be read, so it shows as a grey box."
    },
    "board-media-missing": {
      severity: "error",
      // `file` is board.json when the `src` itself can't be reported: not under assets/ (or a path that leaves the
      // folder), or under assets/ with a name check.json doesn't keep (`field: 'name'`).
      sentence: (f) => f.params?.field === "name" ? BOARD_MEDIA_NAME : f.file === "board.json" ? 'A picture or video in board.json names a file outside assets/. Put the file in assets/ and name it "assets/<name>".' : `${f.file ?? BOARD_MEDIA_SOME} is missing.`
    },
    "board-media-case": {
      severity: "error",
      sentence: (f) => f.params?.field === "name" ? BOARD_MEDIA_NAME : `${boardMediaFile(f)} matches a file only in another letter case. Use the exact name.`
    },
    "board-media-type": {
      severity: "error",
      sentence: (f) => f.params?.field === "name" ? BOARD_MEDIA_NAME : `${boardMediaFile(f)} is not the kind of file its name says.`
    },
    "board-media-cap": { severity: "warning", sentence: () => "The board's pictures and videos are over a limit, so new uploads are refused." },
    "board-part-missing": {
      severity: "warning",
      sentence: (f) => `A data part points at a ${f.params?.field === "page" ? "data page" : "part"} that isn't there. Use "ref": "<data page>#<part>" with a page and part that exist, or remove the item.`
    },
    "board-fonts-missing": { severity: "warning", sentence: () => "The board fonts couldn't be read, so text in the pictures may wrap differently from the board." },
    "board-pictures-partial": {
      severity: "info",
      sentence: (f) => f.params?.count === void 0 ? "Some parts of the board weren't pictured. Look at one with dc look." : `${num(f.params.count)} ${f.params.count === 1 ? "part of the board wasn't" : "parts of the board weren't"} pictured. Look at one with dc look.`
    },
    // ---- end Phase 4 whiteboard ----
    // ---- Phase 4 Data (AD-D20, AD-D24): from the code and params only; the part's title travels in `detail` ----
    "data-definition": {
      severity: "warning",
      sentence: (f) => f.params?.field === "step-filter" ? "A story step filters by a value the data doesn't take, so the step is drawn without it. Write the value exactly as the data has it, then check again." : f.params?.field === "filter-default" ? "A filter starts on a value the data doesn't take, so the page is drawn without it. Write the default exactly as the data has it, then check again." : "Part of data.json was skipped or can't be read. Fix data.json, then check again."
    },
    "data-missing-dataset": { severity: "error", sentence: () => "Something on the page uses a dataset that isn't in data.json. Add it, or point it at one that is." },
    "data-missing-column": { severity: "error", sentence: () => "A part uses a column its dataset doesn't have. Use a column the dataset lists." },
    "data-no-explain": { severity: "warning", sentence: () => "A formula has no plain words saying what it works out. Add them in its explain." },
    "data-stale": {
      severity: "warning",
      sentence: (f) => f.params?.field === "stale" ? "A dataset is older than its cache age, so the pictures show it as Stale." : f.params?.field === "unapproved" ? "A source isn't approved for refresh. Only the user can approve it, in Sources on the data page. Tell them." : f.params?.field === "outside" ? "A source's saved rows changed outside Design Chamber, so they aren't used. The user can refresh it in Sources." : "A dataset has no rows yet, so the parts that use it are empty. Fix its source, then check again."
    },
    "data-part-error": { severity: "warning", sentence: (f) => `${dataAt(f, "A")} part can't be drawn and shows a message instead. Fix what it says, then check again.` },
    "data-chart-empty": { severity: "warning", sentence: () => "A part draws nothing: no rows after the default filters, or every value is n/a. Check its dataset and the filters." },
    "data-axis-unreadable": {
      severity: "warning",
      sentence: (f) => `${dataAt(f, "A")} chart's axis labels overlap, are cut short or are under 10 px. Use a coarser bucket, shorter labels or fewer ticks.`
    },
    "data-table-clipped": {
      severity: "warning",
      sentence: (f) => f.params?.count !== void 0 && f.params.max !== void 0 ? `${dataAt(f, "A")} table shows ${num(f.params.count)} of ${num(f.params.max)} columns; the rest are behind a sideways scroll. Show fewer columns or give it a wider span.` : `${dataAt(f, "A")} table is wider than its card. Show fewer columns or give it a wider span.`
    },
    "data-number-clipped": { severity: "warning", sentence: (f) => `${dataAt(f, "A")} headline value doesn't fit its card. Use the compact format or a wider span.` },
    "data-legend-crowded": {
      severity: "info",
      sentence: (f) => `${dataAt(f, "A")} chart has ${num(f.params?.count)} series and its legend takes ${num(f.params?.max)} ${f.params?.max === 1 ? "line" : "lines"}. Group the smaller series.`
    },
    "data-label-cut": { severity: "info", sentence: (f) => `${dataAt(f, "A")} part's title is cut short. Shorten it.` },
    "data-text-clipped": { severity: "info", sentence: (f) => `${dataAt(f, "A")} text part has more words than its box shows. Shorten it or split it in two.` },
    "data-part-tall": {
      severity: "info",
      sentence: (f) => `${dataAt(f, "A")} row is ${num(f.params?.px)} px tall, taller than one picture, so only its top is pictured. Look at the part alone with dc look and part:<id>.`
    },
    "data-plan-mismatch": {
      severity: "error",
      sentence: (f) => `${dataAt(f, "The")} picture wasn't drawn from the layout the page uses, so it was not kept. The page may have changed during the check: run it again.`
    },
    "data-check-partial": {
      severity: "info",
      sentence: (f) => {
        const count = num(f.params?.count);
        const max = num(f.params?.max);
        if (f.params?.field === "steps") return `Pictured ${count} of ${max} views and sections. Run dc look with step:${num(f.params.min)} to see the rest of the story.`;
        if (f.params?.field === "sections") return `${dataAt(f, "The")} page is taller than ${max} pictures, so ${count} more ${f.params.count === 1 ? "section was" : "sections were"} not pictured. Look at one part at a time with dc look and part:<id>.`;
        return `The check ran out of time after ${count} of ${max} views. Run it again, or look at one view with dc look.`;
      }
    },
    "data-theme-stand-in": {
      severity: "info",
      sentence: (f) => {
        const scheme = f.params?.scheme === "dark" ? "dark" : "light";
        return `Drawn with a stand-in ${scheme} theme; open Design Chamber once in ${scheme} mode to use yours.`;
      }
    },
    "data-locale-stand-in": {
      severity: "info",
      sentence: (f) => f.params?.field === "unsupported" ? "Numbers and dates are written in en-US: this computer's Node has no data for the locale Design Chamber shows them in, so the window's may differ." : "Numbers and dates are written in en-US; open Design Chamber once so the check writes them the way the window does."
    }
    // ---- end Phase 4 Data ----
  };
  var CHECK_CODES = Object.freeze(Object.keys(RULES));
  var cleanDetail = (text, max) => {
    const flat = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/ {2,}/g, " ").trim();
    return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}\u2026`;
  };
  var PNGS_MAX = Math.max(CHECK_SLICES_MAX, PRINT_WALL_PAGES_MAX);

  // src/ui/model/checks-model.ts
  var issueCount = (summary) => summary.counts.errors + summary.counts.warnings;
  var verified = (summary) => {
    const { state } = summary.render;
    return state === "fresh" || state === "unavailable" || state === "none" && !summary.browser;
  };
  var badgeOf = (summary, error, running) => {
    if (summary === null) {
      if (error !== null) return { label: "Checks", tone: "neutral", ariaLabel: "Checks: didn\u2019t load", count: 0 };
      return { label: "Checking", tone: "neutral", ariaLabel: "Checks: Checking", count: 0 };
    }
    if (running || summary.render.state === "running") return { label: "Checking", tone: "neutral", ariaLabel: "Checks: Checking the rendering", count: 0 };
    const issues = issueCount(summary);
    if (issues > 0) {
      const label = plural(issues, "issue");
      return { label, tone: summary.counts.errors > 0 ? "error" : "warning", ariaLabel: `Checks: ${label}`, count: issues };
    }
    if (verified(summary)) return { label: "No issues", tone: "success", ariaLabel: "Checks: No issues", count: 0 };
    return { label: "No issues", tone: "neutral", ariaLabel: `Checks: No issues in the files. ${renderStatement(summary)}`, count: 0 };
  };
  var renderStatement = (summary) => summary.render.state === "stale" ? "Rendering was checked before your latest changes." : "Rendering hasn\u2019t been checked yet.";

  // src/ui/model/status-model.ts
  var STATUS_COPY = {
    loading: "Loading designs",
    emptyProject: "No designs for this project yet. Ask the agent for one, or type /design.",
    emptyAnywhere: "No designs in the last 7 days. Ask the agent for one, or type /design.",
    starting: "Design Chamber is starting.",
    unresponsive: "Design Chamber isn\u2019t responding.",
    paused: "Design Chamber is paused. Turn it on in Settings \u2192 Extensions.",
    loadFailed: "Couldn\u2019t load your designs.",
    waiting: "Waiting for agent",
    noBrowser: "Checks need Chrome, Edge or Chromium.",
    anotherCheck: "Another design is being checked. Try again when it finishes.",
    checkUnavailable: "Checks aren\u2019t available for this design yet.",
    checkNothingYet: "There is nothing to check until the agent writes the first file.",
    gone: "That design was deleted.",
    notHere: "Open Design Chamber from the rail to see it."
  };
  var CHECK_TONE = { success: "success", warning: "warning", error: "error", neutral: "muted" };
  var agentPart = (row, tools2) => {
    if (row.agent === "writing" || row.agent === "working") {
      const tool = row.sessionId === null ? void 0 : tools2?.get(row.sessionId);
      const words = tool ? describeTool(tool, null) : null;
      if (words) return { text: words.short, tone: "info" };
    }
    if (row.agent === "writing") return { text: pillText("writing", row.lastFile), tone: "info" };
    if (row.agent === "working") return { text: pillText("working", null), tone: "info" };
    if (row.agent === "failed") return { text: pillText("failed", null), tone: "error" };
    if (row.pending) return { text: STATUS_COPY.waiting, tone: "warning" };
    return null;
  };
  var checkButton = (row, context) => {
    const { checks } = row;
    if (context.checking || checks?.render.state === "running") return { state: "busy", reason: null };
    if (row.pending) return { state: "disabled", reason: STATUS_COPY.checkNothingYet };
    if (checks === null) return { state: "disabled", reason: STATUS_COPY.checkUnavailable };
    if (!checks.browser) return { state: "disabled", reason: STATUS_COPY.noBrowser };
    if (!checks.canRun) return { state: "disabled", reason: STATUS_COPY.anotherCheck };
    return { state: "ready", reason: null };
  };
  var statusRowView = (row, context) => {
    const agent = agentPart(row, context.tools);
    const badge = row.checks !== null && !row.pending ? badgeOf(row.checks, null, context.checking) : null;
    const parts = [];
    if (agent) parts.push({ kind: "agent", text: agent.text });
    if (badge) parts.push({ kind: "check", text: badge.label });
    if (row.openComments > 0) parts.push({ kind: "comments", text: plural(row.openComments, "open comment") });
    return {
      slug: row.slug,
      title: row.title,
      here: row.here,
      parts,
      meta: parts.map((part) => part.text).join(" \xB7 "),
      // What the agent is doing outranks how the checks stand.
      tone: agent?.tone ?? (badge ? CHECK_TONE[badge.tone] : "muted"),
      tooltip: badge?.ariaLabel ?? null,
      check: checkButton(row, context)
    };
  };
  var noticeOf = (error, failingMs, unresponsive) => {
    if (error.code === "NO_SERVICE" || error.code === "SERVICE_FAILED") {
      return failingMs >= STATUS_STARTING_GIVE_UP_MS ? { kind: "unresponsive", text: unresponsive, retry: true } : { kind: "starting", text: STATUS_COPY.starting, retry: false };
    }
    if (error.code === "DISABLED") return { kind: "paused", text: STATUS_COPY.paused, retry: false };
    return { kind: "error", text: `${STATUS_COPY.loadFailed} ${error.message}`, retry: true };
  };
  var statusSectionOf = (input) => {
    const notice2 = input.error ? noticeOf(input.error, input.failingMs, input.serviceDown ?? STATUS_COPY.unresponsive) : null;
    const base = { loadingLabel: STATUS_COPY.loading, emptyText: null, notice: notice2, rows: [], more: null };
    const { data: data2 } = input;
    if (data2 === null) return { ...base, kind: notice2 ? "problem" : "loading" };
    if (data2.rows.length === 0) {
      if (notice2) return { ...base, kind: "problem" };
      return { ...base, kind: "empty", emptyText: input.hasProject ? STATUS_COPY.emptyProject : STATUS_COPY.emptyAnywhere };
    }
    return {
      ...base,
      kind: "list",
      rows: data2.rows.map((row) => statusRowView(row, { checking: input.checking.has(row.slug), tools: input.tools })),
      more: data2.total > data2.rows.length ? `Show all ${data2.total} designs` : null
    };
  };
  var projectDirectoryOf = (directory2, projects) => {
    if (directory2 === null) return null;
    if (projects === null) return directory2;
    return projects.some((project) => sameDirectory(project.directory, directory2)) ? directory2 : null;
  };
  var projectOf = (directory2, projects) => directory2 === null ? null : projects?.find((project) => sameDirectory(project.directory, directory2)) ?? null;
  var toolsOf = (sessions) => {
    const tools2 = /* @__PURE__ */ new Map();
    for (const session of sessions) {
      const tool = session.activity === "running" ? readSessionTool(session.tool) : null;
      if (tool) tools2.set(session.id, tool);
    }
    return tools2;
  };
  var sameTools = (a, b) => a.size === b.size && [...a].every(([id, tool]) => b.get(id)?.name === tool.name && b.get(id)?.target === tool.target);
  var holdTools = (held, tools2, now) => {
    if (held && sameTools(held.tools, tools2)) return { held, wait: null };
    if (held && now >= held.since && now - held.since < TOOL_REPAINT_MS) return { held, wait: held.since + TOOL_REPAINT_MS - now };
    return { held: { tools: tools2, since: now }, wait: null };
  };
  var REFETCH_KINDS = /* @__PURE__ */ new Set(["added", "removed", "design", "files", "comments", "checks", "activity", "root"]);
  var shouldRefetchStatus = (batch) => batch.reset || batch.events.some((event) => REFETCH_KINDS.has(event.kind));

  // src/ui/status/main.ts
  var guestHost = getGuestHost();
  var client = createServiceClient(guestHost.client);
  var feed = createChangeFeed(client);
  var root = document.querySelector("#root");
  if (!root) throw new Error("Design Chamber: #root is missing from the Work Status frame.");
  var appRoot = root;
  mountSpinner(document.createElement("div")).dispose();
  var data = null;
  var failure = null;
  var failingSince = null;
  var giveUpTimer;
  var hasProject = true;
  var directory = null;
  var projectDirectory = null;
  var resolveSeq = 0;
  var sessionId = null;
  var ready = false;
  var latest = 0;
  var device = DESKTOP_DEVICE;
  var help = () => openHelp(device, true);
  var toolsProject = null;
  var stopSessions = null;
  var tools = /* @__PURE__ */ new Map();
  var heldTools = null;
  var toolTimer;
  var checking = /* @__PURE__ */ new Set();
  var queryOf2 = () => ({
    ...projectDirectory === null ? {} : { directory: projectDirectory },
    ...sessionId === null ? {} : { session: sessionId }
  });
  var toast = (kind, message) => {
    guestHost.client.toast({ kind, message, dismiss: kind === "error" }).catch((error) => {
      console.warn("Design Chamber: toast failed", error);
    });
  };
  var isRailUnavailable = (error) => isHostError(error, "NO_DIRECTORY") || isHostError(error, "UNSUPPORTED");
  var PROJECTS_WAIT_MS = 3e3;
  var readProjects = async () => {
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("The host did not answer listProjects in time.")), PROJECTS_WAIT_MS);
      });
      return (await Promise.race([guestHost.client.listProjects(), timeout])).projects;
    } catch (error) {
      console.warn("Design Chamber: listProjects failed, treating the folder as a project", error);
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  var watchSessions = async (projectId) => {
    if (projectId === toolsProject) return;
    toolsProject = projectId;
    stopSessions?.();
    stopSessions = null;
    tools = /* @__PURE__ */ new Map();
    heldTools = null;
    if (projectId === null) return;
    try {
      const stop = await guestHost.client.onSessions(projectId, (snapshot) => {
        if (projectId !== toolsProject || snapshot.state === "loading") return;
        if (snapshot.state === "error") console.warn("Design Chamber: the chats of this project can\u2019t be read");
        tools = toolsOf(snapshot.state === "error" ? [] : snapshot.sessions);
        paint();
      });
      if (projectId !== toolsProject) stop();
      else stopSessions = stop;
    } catch (error) {
      console.warn("Design Chamber: Work Status cannot read chat activity", error);
    }
  };
  var resolveProject = async () => {
    resolveSeq += 1;
    const mine = resolveSeq;
    const projects = directory === null ? [] : await readProjects();
    if (mine !== resolveSeq) return;
    projectDirectory = projectDirectoryOf(directory, projects);
    hasProject = projectDirectory !== null;
    void watchSessions(projectOf(directory, projects)?.id ?? null);
    paint();
    await load();
  };
  var load = async () => {
    latest += 1;
    const mine = latest;
    try {
      const answer = await client.call("GET /status/designs", { query: queryOf2() });
      if (mine !== latest) return;
      data = answer;
      failure = null;
      failingSince = null;
      clearTimeout(giveUpTimer);
    } catch (error) {
      if (mine !== latest) return;
      const problem = toServiceError(error);
      failure = { code: problem.code, message: problem.message };
      if (failingSince === null) {
        failingSince = Date.now();
        clearTimeout(giveUpTimer);
        giveUpTimer = setTimeout(paint, STATUS_STARTING_GIVE_UP_MS);
      }
    }
    paint();
  };
  var refetch = debounce(() => void load(), STATUS_REFETCH_DEBOUNCE_MS);
  var runCheck = async (slug) => {
    if (checking.has(slug)) return;
    checking.add(slug);
    paint();
    try {
      await client.call("POST /designs/:slug/checks/run", { params: { slug }, body: {} });
    } catch (error) {
      if (isServiceError(error, "conflict")) toast("info", STATUS_COPY.anotherCheck);
      else if (isServiceError(error, "not-found")) toast("error", STATUS_COPY.gone);
      else toast("error", `Couldn\u2019t start the check. ${errorText2(error)}`);
    }
    await load();
    checking.delete(slug);
    paint();
  };
  var openDesign = async (slug, intent = "view") => {
    try {
      const outcome = await openInRail({ client, host: guestHost.client }, slug, intent);
      if (outcome === "gone") {
        toast("error", STATUS_COPY.gone);
        void load();
      } else if (outcome === "not-here") toast("info", help().notHere);
    } catch (error) {
      toast("error", `Couldn\u2019t open that design. ${errorText2(error)}`);
    }
  };
  var openAll = async () => {
    try {
      await guestHost.client.openSurface(PANEL_SURFACE_ID);
    } catch (error) {
      if (isRailUnavailable(error)) toast("info", help().notHere);
      else toast("error", `Couldn\u2019t open Design Chamber. ${errorText2(error)}`);
    }
  };
  var rows = /* @__PURE__ */ new Map();
  var busyOpen = /* @__PURE__ */ new Set();
  var rowSeq = 0;
  var buildRow = (slug) => {
    rowSeq += 1;
    const reasonId = `ws-reason-${rowSeq}`;
    const dot = h("span", { class: "ws-dot", "aria-hidden": "true" });
    const title = h("span", { class: "ws-title" });
    const meta = h("span", { class: "ws-meta" });
    const reason = h("span", { class: "ws-reason", id: reasonId });
    const check = btn({ label: "Check", variant: "ghost", size: "xs", onClick: () => void runCheck(slug) });
    const open = btn({
      label: "Open",
      variant: "outline",
      size: "xs",
      onClick: () => {
        if (busyOpen.has(slug)) return;
        busyOpen.add(slug);
        open.set({ loading: true });
        void openDesign(slug).finally(() => {
          busyOpen.delete(slug);
          open.set({ loading: false });
        });
      }
    });
    const present = btn({
      label: "Present",
      variant: "ghost",
      size: "xs",
      onClick: () => {
        if (busyOpen.has(slug)) return;
        busyOpen.add(slug);
        present.set({ loading: true });
        void openDesign(slug, "present").finally(() => {
          busyOpen.delete(slug);
          present.set({ loading: false });
        });
      }
    });
    const el2 = h("li", { class: "ws-row", "data-slug": slug }, dot, title, meta, h("div", { class: "ws-actions" }, check.el, present.el, open.el), reason);
    return {
      el: el2,
      update: (view) => {
        el2.dataset.tone = view.tone;
        el2.dataset.here = view.here ? "true" : "false";
        title.textContent = view.title;
        title.title = view.tooltip ? `${view.title}
${view.tooltip}` : view.title;
        meta.textContent = view.meta;
        meta.hidden = view.meta === "";
        if (view.tooltip) el2.title = view.tooltip;
        else el2.removeAttribute("title");
        check.el.setAttribute("aria-label", `Check ${view.title}`);
        open.el.setAttribute("aria-label", `Open ${view.title}`);
        present.el.setAttribute("aria-label", `Present ${view.title}`);
        check.set({ loading: view.check.state === "busy", disabled: view.check.state === "disabled", title: view.check.reason ?? void 0 });
        reason.textContent = view.check.reason ?? "";
        if (view.check.state === "disabled") check.el.setAttribute("aria-describedby", reasonId);
        else check.el.removeAttribute("aria-describedby");
      }
    };
  };
  var syncChildren = (parent, wanted) => {
    wanted.forEach((node, index) => {
      if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] ?? null);
    });
    while (parent.children.length > wanted.length) parent.lastElementChild?.remove();
  };
  var list = h("ul", { class: "ws-list", "aria-label": "Designs" });
  var noticeText = h("span", { class: "ws-notice-text" });
  var retry = btn({ label: "Try again", variant: "ghost", size: "xs", onClick: () => void load() });
  var notice = h("div", { class: "ws-notice", role: "status" }, noticeText, retry.el);
  var emptyText = h("p", { class: "ws-empty" });
  var loading = h("div", { class: "ws-loading" });
  mountSpinner(loading, { size: "sm", label: STATUS_COPY.loading });
  var more = btn({ label: "", variant: "ghost", size: "xs", onClick: () => void openAll() });
  var moreWrap = h("div", { class: "ws-more" }, more.el);
  var frame = h("div", { class: "ws-frame" }, loading, notice, emptyText, list, moreWrap);
  appRoot.append(frame);
  var paintNotice = (value) => {
    notice.hidden = value === null;
    if (value === null) return;
    noticeText.textContent = value.text;
    notice.dataset.kind = value.kind;
    retry.el.hidden = !value.retry;
  };
  var draw = (view) => {
    loading.hidden = view.kind !== "loading";
    emptyText.hidden = view.kind !== "empty";
    emptyText.textContent = view.emptyText ?? "";
    paintNotice(view.notice);
    list.hidden = view.kind !== "list";
    const live = new Set(view.rows.map((row) => row.slug));
    for (const [slug, node] of rows) {
      if (!live.has(slug)) {
        node.el.remove();
        rows.delete(slug);
      }
    }
    const wanted = [];
    for (const row of view.rows) {
      let node = rows.get(row.slug);
      if (!node) {
        node = buildRow(row.slug);
        rows.set(row.slug, node);
      }
      node.update(row);
      wanted.push(node.el);
    }
    syncChildren(list, wanted);
    moreWrap.hidden = view.more === null;
    if (view.more !== null) more.set({ label: view.more });
  };
  var sizeObserver = null;
  var lastHeight = -1;
  var reportHeight = () => {
    const height = Math.ceil(frame.getBoundingClientRect().height);
    if (height === lastHeight || height <= 0) return;
    lastHeight = height;
    guestHost.client.setHeight(height).catch((error) => {
      console.warn("Design Chamber: setHeight failed", error);
    });
  };
  var paint = () => {
    if (!ready) return;
    const shown = holdTools(heldTools, tools, Date.now());
    heldTools = shown.held;
    clearTimeout(toolTimer);
    if (shown.wait !== null) toolTimer = setTimeout(paint, shown.wait);
    draw(
      statusSectionOf({
        data,
        error: failure,
        failingMs: failingSince === null ? 0 : Date.now() - failingSince,
        hasProject,
        checking,
        tools: shown.held.tools,
        serviceDown: help().serviceDown
      })
    );
  };
  guestHost.ready.subscribe((context) => {
    if (!context) return;
    applyHostReady(context, document.documentElement);
    device = deviceOf(context);
    applyDevice(device, document.documentElement);
    document.documentElement.lang = context.locale;
    if (ready) return;
    ready = true;
    directory = context.directory;
    sessionId = context.session?.id ?? null;
    sizeObserver = new ResizeObserver(reportHeight);
    sizeObserver.observe(frame);
    paint();
    void resolveProject();
  });
  guestHost.directory.subscribe((next) => {
    if (!ready || next === directory) return;
    directory = next;
    data = null;
    paint();
    void resolveProject();
  });
  guestHost.session.subscribe((next) => {
    const id = next?.id ?? null;
    if (!ready || id === sessionId) return;
    sessionId = id;
    void load();
  });
  feed.subscribe((batch) => {
    if (shouldRefetchStatus(batch)) refetch();
  });
  var feedWasDown = false;
  feed.onStatus((status) => {
    if (status.state === "retrying") feedWasDown = true;
    else if (status.state === "live" && feedWasDown) {
      feedWasDown = false;
      refetch();
    }
  });
  feed.start();
  createFlows({ host: guestHost, client }).watchOutbox();
  window.addEventListener("pagehide", () => {
    feed.stop();
    sizeObserver?.disconnect();
    clearTimeout(giveUpTimer);
    clearTimeout(toolTimer);
    void watchSessions(null);
  });
})();
