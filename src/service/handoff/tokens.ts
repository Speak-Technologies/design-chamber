// tokens.json, tokens.css and components.md for the handoff bundle (documentation/specs/phase-3-technical.md
// AD-13 "Tokens" and "components.md"; requirement spec item 16).
//
// A design with a copy of a design system (`system/`, COPY.json valid): the copy's system.json and
// tokens.css with the design's own tokens.css read after it, so a design override wins exactly as it does
// on screen, through the one detail reader every system surface uses (`buildSystemDetail`), then the
// system export's writers (`toDesignTokensJson`, `toTokensCss`). No copy: the design's tokens.css alone,
// through the same reader and writers. A damaged copy (COPY.json unreadable): the design's tokens.css,
// and the caller warns. Every file is read through `readTokensFile` (contained, links refused, capped).

import { mdText } from '../../shared/agent/handoff-prompt.ts';
import { SYSTEM_JSON_MAX_BYTES } from '../../shared/limits.ts';
import { COPY_DIR } from '../../shared/system-copy.ts';
import { buildSystemDetail, parseSystemState } from '../../shared/system-json.ts';
import { toDesignTokensJson, toTokensCss } from '../../shared/token-export.ts';
import type { IsoDate, SystemComponent, SystemToken } from '../../shared/types.ts';
import { readTokensFile } from '../edits/ops-tokens.ts';
import { readCopyRecord } from '../store.ts';

const COMPONENTS_MAX = 500;
const LIST_MAX = 20;

export type HandoffTokens = {
  tokens: SystemToken[];
  /** The copy's component inventory; null when no system is linked or its copy can't be read. */
  components: SystemComponent[] | null;
  system: { name: string; damaged: boolean } | null;
  /** The id of the system the design's copy came from (COPY.json), or null without a readable copy. */
  systemId: string | null;
};

const textOf = async (designDir: string, segments: readonly string[], max?: number): Promise<string | null> => {
  const read = await readTokensFile(designDir, segments, max);
  return read.kind === 'read' ? read.text : null;
};

/** The tokens and components the bundle carries, read from the design folder only (never the system's own folder). */
export const readHandoffTokens = async (designDir: string, now: IsoDate): Promise<HandoffTokens> => {
  const designCss = await textOf(designDir, ['tokens.css']);
  const copy = await readCopyRecord(designDir).catch(() => ({ kind: 'invalid' as const }));
  if (copy.kind === 'ok') {
    const copyCss = await textOf(designDir, [COPY_DIR, 'tokens.css']);
    const systemJson = await textOf(designDir, [COPY_DIR, 'system.json'], SYSTEM_JSON_MAX_BYTES);
    const css = [copyCss, designCss].filter((one): one is string => one !== null).join('\n');
    const detail = buildSystemDetail({
      id: copy.record.id,
      dir: COPY_DIR,
      state: parseSystemState({}, copy.record.id, now),
      systemJson,
      tokensCss: css === '' ? null : css,
      texts: {},
      files: [],
      build: null,
    });
    return { tokens: detail.tokens, components: detail.components, system: { name: copy.record.name, damaged: false }, systemId: copy.record.id };
  }
  const detail = buildSystemDetail({ id: 'design', dir: '.', state: parseSystemState({}, 'design', now), systemJson: null, tokensCss: designCss, texts: {}, files: [], build: null });
  return { tokens: detail.tokens, components: null, system: copy.kind === 'invalid' ? { name: 'its design system', damaged: true } : null, systemId: null };
};

/** tokens.json (W3C design tokens) and tokens.css, from the system export's writers. */
export const tokenFiles = (tokens: readonly SystemToken[]): { json: string; css: string } => ({
  json: toDesignTokensJson({ tokens }).text,
  css: toTokensCss({ tokens }),
});

const list = (values: readonly string[]): string => values.slice(0, LIST_MAX).map((value) => mdText(value, 60)).join(', ');

/** components.md: the inventory, or the line that sends the coder to the project's own components. */
export const componentsMd = (components: readonly SystemComponent[] | null, systemName: string | null): string => {
  const lines: string[] = ['# Components', ''];
  if (components === null || systemName === null) {
    lines.push("No design system is linked to this design, so there is no component inventory. Look for the project's own components first and build from them.");
    return `${lines.join('\n')}\n`;
  }
  lines.push(`From the design system ${mdText(systemName, 120)}. Use the project's matching components where they exist.`, '');
  if (components.length === 0) lines.push('The design system lists no components.');
  for (const component of components.slice(0, COMPONENTS_MAX)) {
    lines.push(`## ${mdText(component.name, 120)}`, '');
    if (component.purpose.trim() !== '') lines.push(mdText(component.purpose, 500), '');
    if (component.note.trim() !== '') lines.push(`Usage: ${mdText(component.note, 500)}`, '');
    if (component.variants.length > 0) lines.push(`- Variants: ${list(component.variants)}`);
    if (component.states.length > 0) lines.push(`- States: ${list(component.states)}`);
    if (component.sizes.length > 0) lines.push(`- Sizes: ${list(component.sizes)}`);
    if (component.tokens.length > 0) lines.push(`- Tokens: ${list(component.tokens)}`);
    if (component.source !== null) lines.push(`- In the code: ${mdText(component.source, 200)}`);
    lines.push('');
  }
  if (components.length > COMPONENTS_MAX) lines.push(`${components.length - COMPONENTS_MAX} more components are not listed.`);
  return `${lines.join('\n').trimEnd()}\n`;
};
