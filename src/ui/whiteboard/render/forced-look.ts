// Forced colours (Windows high contrast): the board's content in the system's colours. The scene's palette is a
// light or dark one; under forced colours the browser repaints the page in the user's colours but not the canvas, so
// the scene must draw in those colours itself: every fill becomes the board's colour (Canvas), every line and every
// word the text colour (CanvasText), links LinkText, and each sticky and filled shape gets an edge so it stays seen.

import type { Paint, SceneLook } from '../../../shared/board/scene/build.ts';

/** The system colours, resolved to colours the canvas can use (`rgb(...)`). */
export type SystemColours = { canvas: Paint; text: Paint; link: Paint; gray: Paint };

/** A look that draws everything in `colours`, with the sizes, fonts and spacing of `base`. */
export const forcedLook = (base: SceneLook, colours: SystemColours): SceneLook => ({
  ...base,
  background: colours.canvas,
  paint: (_color, role) => (role === 'sticky' || role === 'shape' || role === 'section' ? colours.canvas : colours.text),
  inkOn: () => colours.text,
  link: colours.link,
  placeholder: { fill: colours.canvas, ink: colours.text },
  shadows: false,
  edge: colours.text,
});

/** The system colours as the browser resolves them now (a probe element's computed colour). */
export const systemColours = (doc: Document): SystemColours => {
  const probe = doc.createElement('span');
  probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;forced-color-adjust:none';
  (doc.body ?? doc.documentElement).append(probe);
  const resolve = (keyword: string, fallback: string): string => {
    probe.style.color = fallback;
    probe.style.color = keyword;
    return doc.defaultView?.getComputedStyle(probe).color || fallback;
  };
  const colours = { canvas: resolve('Canvas', 'white'), text: resolve('CanvasText', 'black'), link: resolve('LinkText', 'blue'), gray: resolve('GrayText', 'gray') };
  probe.remove();
  return colours;
};
