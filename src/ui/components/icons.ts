// Line icons (24×24 grid, stroke = currentColor) for the glyphs the SDK kit does not ship.
// Shapes follow the common outline-icon vocabulary so they sit next to the app's own icons.

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICONS = {
  back: ['M19 12H5', 'm12 19-7-7 7-7'],
  plus: ['M5 12h14', 'M12 5v14'],
  minus: ['M5 12h14'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  repeat: ['m17 2 4 4-4 4', 'M3 11v-1a4 4 0 0 1 4-4h14', 'm7 22-4-4 4-4', 'M21 13v1a4 4 0 0 1-4 4H3'],
  grip: ['M9 5h.01', 'M9 12h.01', 'M9 19h.01', 'M15 5h.01', 'M15 12h.01', 'M15 19h.01'],
  chevron: ['m6 9 6 6 6-6'],
  close: ['M18 6 6 18', 'm6 6 12 12'],
  check: ['M20 6 9 17l-5-5'],
  // A cog: the Settings control on both surfaces (Phase 2.6 L1a replaces the sliders glyph).
  gear: ['M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  // The library's view toggle: four squares, and three lines with leading dots.
  tiles: ['M3 3h7v7H3z', 'M14 3h7v7h-7z', 'M3 14h7v7H3z', 'M14 14h7v7h-7z'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
  lock: ['M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 11v5', 'M12 8h.01'],
  comment: ['M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
  history: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5', 'M12 7v5l3 2'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
  copy: ['M9 9h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z', 'M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1'],
  external: ['M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6', 'm15 3 6 0 0 6', 'M10 14 21 3'],
  cursor: ['M4 4l7.07 16.97 2.51-7.39 7.39-2.51L4 4z'],
  play: ['m7 4 13 8-13 8z'],
  // Read aloud (Phase 4 Data WP-D6): a speaker with sound waves (pause is shared with video, below).
  speaker: ['M11 5 6 9H3v6h3l5 4z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M18.5 5.5a9 9 0 0 1 0 13'],
  pause: ['M8 5v14', 'M16 5v14'],
  // A speaker, with sound waves or crossed out.
  sound: ['M4 9h4l5-4v14l-5-4H4z', 'M16.5 8.5a5 5 0 0 1 0 7', 'M19 6a8.5 8.5 0 0 1 0 12'],
  mute: ['M4 9h4l5-4v14l-5-4H4z', 'm16 9 5 6', 'm21 9-5 6'],
  // A grid of cells with a header row.
  table: ['M3 5h18v14H3z', 'M3 10h18', 'M3 15h18', 'M10 5v14'],
  // Something going up into a tray.
  upload: ['M12 15V4', 'm7 9 5-5 5 5', 'M4 15v4h16v-4'],
  fit: ['M8 3H5a2 2 0 0 0-2 2v3', 'M21 8V5a2 2 0 0 0-2-2h-3', 'M3 16v3a2 2 0 0 0 2 2h3', 'M16 21h3a2 2 0 0 0 2-2v-3'],
  sidebar: ['M4 5h16v14H4z', 'M9 5v14'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  canvas: ['M3 3h8v8H3z', 'M13 3h8v5h-8z', 'M13 10h8v11h-8z', 'M3 13h8v8H3z'],
  page: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'm10 13-2 2 2 2', 'm14 13 2 2-2 2'],
  trash: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
  pencil: ['M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z', 'm14 6 4 4'],
  link: ['M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1', 'M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1'],
  chat: ['M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z'],
  compare: ['M6 3v12', 'M18 9v12', 'M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M13 6h-2a3 3 0 0 0-3 3', 'M11 18h2a3 3 0 0 0 3-3'],
  restore: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'],
  hand: ['M8 13V5a1.5 1.5 0 0 1 3 0v6', 'M11 11V4a1.5 1.5 0 0 1 3 0v7', 'M14 11V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-1a6 6 0 0 1-5-3l-2-4a1.5 1.5 0 0 1 2.5-1.6L8 14'],
  eye: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  'eye-off': ['M3 3l18 18', 'M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4', 'M6.6 6.6C3.7 8.5 2 12 2 12s3.5 7 10 7a10 10 0 0 0 4.3-1', 'M9.9 9.9a3 3 0 0 0 4.2 4.2'],
  unlock: ['M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z', 'M8 11V8a4 4 0 0 1 7.5-2'],
  reset: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'],
  alert: ['M12 3 2 20h20z', 'M12 10v5', 'M12 18h.01'],
  image: ['M4 5h16v14H4z', 'M4 16l5-5 4 4 3-3 4 4', 'M9 9h.01'],
  warning: ['M12 3 2 20h20z', 'M12 10v4', 'M12 17h.01'],
  send: ['M22 2 11 13', 'M22 2l-7 20-4-9-9-4z'],
  pin: ['M12 21s-7-5.2-7-11a7 7 0 1 1 14 0c0 5.8-7 11-7 11z', 'M12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'],
  layers: ['m12 3 9 5-9 5-9-5z', 'm3 13 9 5 9-5'],
  // A palette with its dabs: design systems.
  system: ['M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-8.1-9-8.1z', 'M7.5 11.5h.01', 'M10 7.5h.01', 'M15 7.5h.01'],
  // A branch: a design system that lives in a project's repo.
  repo: ['M6 3v12', 'M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M18 9a9 9 0 0 1-9 9'],
  // A right chevron: a heading that opens a list.
  'chevron-right': ['m9 6 6 6-6 6'],
  // Present: back a screen, and a screen on a stand with a play mark (Phase 3 AD-10).
  'chevron-left': ['m15 6-6 6 6 6'],
  present: ['M3 4h18v12H3z', 'M12 16v4', 'M8 20h8', 'm10 7.5 4.5 2.5-4.5 2.5z'],
  // A sheet of paper with lines of text: a file that is a document (a PDF, notes, a deck), not a web page.
  document: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M9 13h6', 'M9 17h6'],
  // Three sliders with their knobs: the Tweaks button.
  tune: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M2 14h4', 'M10 8h4', 'M18 16h4'],
  // A paint brush: the Properties panel (hand styling, Phase 4 C-5a).
  brush: ['M18.4 2.6a2.1 2.1 0 0 1 3 3L14 13l-3-3z', 'M11 10 9.5 11.5a2 2 0 0 0 0 2.8l.2.2a2 2 0 0 0 2.8 0L14 13', 'M9.5 14.5c-1.7 0-3 1.3-3 3 0 1.2-.8 2.5-3.5 3 1 .6 2.3 1 3.5 1 2.8 0 5-2.2 5-5'],
  // Arrows for Move up and Move down in Arrange.
  'arrow-up': ['M12 19V5', 'm5 12 7-7 7 7'],
  'arrow-down': ['M12 5v14', 'm19 12-7 7-7-7'],
  // Type marks (Phase 4 library types): drawn to read at 16 px by shape alone, never by colour.
  // Data: three bars on a baseline.
  chart: ['M4 20h16', 'M7 16v-5', 'M12 16V6', 'M17 16v-8'],
  // Whiteboard: a board on two legs with a loose line drawn on it.
  whiteboard: ['M3 4h18v12H3z', 'M7 12c1.5-3 3-3 4.5 0s3 3 4.5 0', 'm8 21 2-5', 'm16 21-2-5'],
  // Whiteboard tools (WP-W1-E3): drawn to read at 16 px by shape alone. Text: a capital T.
  note: ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M8 9h8', 'M8 13h8', 'M8 17h4'],
  text: ['M5 7V5h14v2', 'M12 5v14', 'M9 19h6'],
  // A square note with a folded corner.
  sticky: ['M4 4h16v11l-5 5H4z', 'M15 20v-5h5'],
  // A frame with its title tab.
  section: ['M4 8h16v12H4z', 'M4 8V4.5h6V8'],
  'shape-rect': ['M4 6h16v12H4z'],
  'shape-rounded': ['M7 6h10a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z'],
  'shape-ellipse': ['M12 5c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7z'],
  'shape-diamond': ['M12 3l9 9-9 9-9-9z'],
  // A right-angle connector with an arrow head, and a plain line.
  connector: ['M4 17h6a2 2 0 0 0 2-2V9a2 2 0 0 1 2-2h6', 'm17 4 3 3-3 3'],
  line: ['M5 19 19 5'],
  // How a connector runs (W3): straight with a head, and one smooth curve with a head (the right-angle one is `connector`).
  'route-straight': ['M5 19 19 5', 'M13 5h6v6'],
  'route-curved': ['M4 18c8 0 8-12 15-12', 'm16 3 3 3-3 3'],
  // Draw (a pen nib), Eraser (a block at an angle) and Stickers (a face), the W3 tools.
  draw: ['M12 19l7-7 3 3-7 7-3-3z', 'M18 13l-1.5-7.5L2 2l3.5 14.5L13 18z', 'M2 2l7.6 7.6', 'M11 11a2 2 0 1 0 0 4 2 2 0 0 0 0-4z'],
  eraser: ['m7 21-4.3-4.3a2 2 0 0 1 0-2.8l9.6-9.6a2 2 0 0 1 2.8 0l5.6 5.6a2 2 0 0 1 0 2.8L13 21', 'M22 21H7', 'm5 11 9 9'],
  stickers: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M8 14s1.5 2 4 2 4-2 4-2', 'M9 9h.01', 'M15 9h.01'],
  // A shape that is not one of the first four: a hexagon.
  'shape-more': ['M8 4h8l5 8-5 8H8l-5-8z'],
  // Mind map (WP-W4-B): a central box with three branches curving out to the right.
  mindmap: ['M3 10h6v4H3z', 'M9 12c3 0 3-6 6-6h1', 'M9 12h7', 'M9 12c3 0 3 6 6 6h1', 'M18 5h3v2h-3z', 'M18 11h3v2h-3z', 'M18 17h3v2h-3z'],
  // A topic with a new one beside it (a child) or under it (a sibling).
  'topic-child': ['M2 9h8v6H2z', 'M10 12h3', 'M15 12h7', 'M18.5 8.5v7'],
  'topic-sibling': ['M6 3h12v6H6z', 'M12 13v8', 'M8 17h8'],
  // Collapse and expand a branch: a circle with a minus or a plus, as the toggle on the board.
  collapse: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M8 12h8'],
  expand: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M8 12h8', 'M12 8v8'],
  // Ask the agent: a sparkle.
  sparkle: ['M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z', 'M19 15v4', 'M17 17h4'],
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  redo: ['m15 14 5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
  'align-left': ['M4 6h16', 'M4 10h10', 'M4 14h16', 'M4 18h10'],
  'align-center': ['M4 6h16', 'M7 10h10', 'M4 14h16', 'M7 18h10'],
  'align-right': ['M4 6h16', 'M10 10h10', 'M4 14h16', 'M10 18h10'],
  // Organising a board (WP-W5): find (a magnifier), the minimap (a small map with its view frame), nested pages (a
  // tree), arrange (three boxes on a shared line) and a broken link (the link with a slash).
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'm21 21-5-5'],
  minimap: ['M3 5h18v14H3z', 'M13 9h5v6h-5z'],
  tree: ['M5 4h6v4H5z', 'M13 10h6v4h-6z', 'M13 17h6v3h-6z', 'M8 8v10', 'M8 12h5', 'M8 18h5'],
  arrange: ['M4 4v16', 'M8 6h10v4H8z', 'M8 14h6v4H8z'],
  unlink: ['M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1', 'M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1', 'M4 4l16 16'],
  // A type this build does not know: a plain square with a question mark.
  unknown: ['M4 4h16v16H4z', 'M9.75 9.5a2.25 2.25 0 1 1 3.2 2c-.6.3-.95.8-.95 1.4v.35', 'M12 16.5h.01'],
  // Something else: open corners around a plus, a type still to be picked.
  something: ['M4 8V5a1 1 0 0 1 1-1h3', 'M16 4h3a1 1 0 0 1 1 1v3', 'M20 16v3a1 1 0 0 1-1 1h-3', 'M8 20H5a1 1 0 0 1-1-1v-3', 'M12 9v6', 'M9 12h6'],
} as const satisfies Record<string, readonly string[]>;

export type IconName = keyof typeof ICONS;

/** A type's mark by the registry's name (`ArtifactTypeSpec.mark`); a name this build has no drawing for gets the neutral one. */
export const markIcon = (mark: string, size = 16): SVGSVGElement => icon(Object.hasOwn(ICONS, mark) ? (mark as IconName) : 'unknown', size);

export const icon = (name: IconName, size = 16): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('dc-icon');
  for (const d of ICONS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
};
