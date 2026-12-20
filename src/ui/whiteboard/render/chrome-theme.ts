// Board chrome colours from the host theme (WB §9 "Host tokens by surface"): the canvas cannot use CSS variables,
// so the `--oc-*` tokens the SDK sets on the root are read with getComputedStyle when the theme changes and passed
// to every draw. Board content colours come from the scene's palette instead (W-D5).

export type ChromeTheme = {
  mode: 'light' | 'dark';
  /** Board background. */
  background: string;
  /** Grid dots and lines. */
  grid: string;
  /** Selection outline, handles and the marquee edge. */
  accent: string;
  /** The halo under the selection outline (the host's focus ring). */
  focus: string;
  /** Marquee fill. */
  selection: string;
  /** Handle fill. */
  surface: string;
  /** Hover outline. */
  hover: string;
  /** Snap guides. */
  guide: string;
  /** Lock mark. */
  muted: string;
  /** Forced colours (Windows high contrast): outlines in system colours. */
  forced: boolean;
};

const read = (style: CSSStyleDeclaration, name: string, fallback: string): string => {
  const value = style.getPropertyValue(name).trim();
  return value.length > 0 ? value : fallback;
};

/** The chrome theme as the host set it on `root` now. Before the host's first theme push, system colours stand in. */
export const readChromeTheme = (root: HTMLElement, win: Window): ChromeTheme => {
  const style = win.getComputedStyle(root);
  const forced = typeof win.matchMedia === 'function' && win.matchMedia('(forced-colors: active)').matches;
  const scheme = style.colorScheme.includes('dark') ? 'dark' : style.colorScheme.includes('light') ? 'light' : typeof win.matchMedia === 'function' && win.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  if (forced) {
    return { mode: scheme, background: 'Canvas', grid: 'GrayText', accent: 'Highlight', focus: 'Highlight', selection: 'transparent', surface: 'Canvas', hover: 'CanvasText', guide: 'Highlight', muted: 'GrayText', forced };
  }
  return {
    mode: scheme,
    background: read(style, '--oc-bg', 'Canvas'),
    grid: read(style, '--oc-border', 'GrayText'),
    accent: read(style, '--oc-primary', 'Highlight'),
    focus: read(style, '--oc-focus', 'Highlight'),
    selection: read(style, '--oc-selection', 'transparent'),
    surface: read(style, '--oc-bg', 'Canvas'),
    hover: read(style, '--oc-muted', 'GrayText'),
    guide: read(style, '--oc-info', 'Highlight'),
    muted: read(style, '--oc-muted', 'GrayText'),
    forced,
  };
};

export const sameTheme = (a: ChromeTheme, b: ChromeTheme): boolean =>
  a.mode === b.mode && a.background === b.background && a.grid === b.grid && a.accent === b.accent && a.focus === b.focus && a.selection === b.selection && a.hover === b.hover && a.guide === b.guide && a.forced === b.forced;
