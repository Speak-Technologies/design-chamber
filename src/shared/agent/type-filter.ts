// The line filter for the agent's guidance text (documentation/specs/phase-4-agent-playbook.md B.4): a
// line in rules/CHOOSER.md or a rules/reference doc that is about a type this build does not ship is
// dropped, so the guide never offers a type the user cannot open. Pure, no Node imports; the skill
// build (scripts/build-skill.mjs through skill-doc.ts) runs it.
//
// A marker sits at the very start of a line, closed list only:
//   [whiteboard]  kept only when whiteboards ship        [!whiteboard]  kept only when they do not
//   [data]        kept only when data pages ship         [!data]        kept only when they do not
//   [data-web]    kept when data ships with web sources  [data-agent]   kept when data ships with agent sources
// A kept line loses its marker (and the one space after it, when there is one). A marker on a recipe
// heading ("**R16 Mind map**") or a "#" heading drops everything up to the next "**R" or "#" heading.
// Anything else that looks like a marker throws one sentence, so a typo never ships as visible text.

import { ARTIFACT_TYPES, type ArtifactTypeSpec } from '../artifact-types.ts';

/** What the build ships: the two types behind a flag and the two data source kinds that gate lines of data.md. */
export type ShippedTypes = { whiteboard: boolean; data: boolean; dataWeb: boolean; dataAgent: boolean };

/**
 * The shipped flags of `types` (this build's registry by default). `dataSources` is `DATA_SOURCE_KINDS_SHIPPED`;
 * that constant does not exist until the Data slice lands, so until then no source kind counts as shipped.
 */
export const shippedTypesOf = (types: readonly Readonly<ArtifactTypeSpec>[] = ARTIFACT_TYPES, dataSources: readonly string[] = []): ShippedTypes => {
  const shipped = (id: string): boolean => types.some((spec) => spec.id === id && spec.shipped);
  const data = shipped('data');
  return { whiteboard: shipped('whiteboard'), data, dataWeb: data && dataSources.includes('web'), dataAgent: data && dataSources.includes('agent') };
};

const MARKER_NAMES = ['whiteboard', 'data', '!whiteboard', '!data', 'data-web', 'data-agent'] as const;
type MarkerName = (typeof MARKER_NAMES)[number];

// A marker is "[name]" at the start of a line that is not a link ("[text](url)") or a reference
// definition ("[id]: url"), with a lower-case name that may start with "!".
const MARKER_SHAPE = /^\[(!?[a-z][a-z0-9-]*)\](?![(:])/;

const isMarkerName = (name: string): name is MarkerName => (MARKER_NAMES as readonly string[]).includes(name);

const keeps = (marker: MarkerName, shipped: ShippedTypes): boolean => {
  switch (marker) {
    case 'whiteboard':
      return shipped.whiteboard;
    case '!whiteboard':
      return !shipped.whiteboard;
    case 'data':
      return shipped.data;
    case '!data':
      return !shipped.data;
    case 'data-web':
      return shipped.dataWeb;
    case 'data-agent':
      return shipped.dataAgent;
  }
};

/** A recipe heading ("**R12 ...") or a markdown heading: where a dropped recipe or section stops. */
const isBoundary = (text: string): boolean => text.startsWith('**R') || text.startsWith('#');

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * `text` with the lines of types `shipped` does not ship removed and the markers of the lines it keeps
 * stripped. Text without a marker comes back unchanged (line endings made LF). Throws one sentence naming
 * `where` and the line for a marker outside the closed list. Lines inside a fenced code block are never
 * read as markers.
 */
export const filterTypeLines = (text: string, shipped: ShippedTypes, where: string): string => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let fenced = false;
  let skipping = false;
  // True after a line was dropped and until a line is kept: a blank line the drop left doubled is not copied.
  let dropped = false;
  for (const [index, line] of lines.entries()) {
    if (fenced) {
      if (!skipping) out.push(line);
      if (FENCE.test(line)) fenced = false;
      continue;
    }
    const found = MARKER_SHAPE.exec(line);
    let marker: MarkerName | null = null;
    if (found?.[1] !== undefined) {
      if (!isMarkerName(found[1])) {
        throw new Error(
          `${where} line ${index + 1}: "[${found[1]}]" is not a marker Design Chamber knows. Use [whiteboard], [data], [!whiteboard], [!data], [data-web] or [data-agent] at the start of a line.`,
        );
      }
      marker = found[1];
    }
    const rest = marker === null ? line : line.slice(marker.length + 2).replace(/^ /, '');
    const opensFence = marker === null && FENCE.test(line);
    fenced = opensFence;
    const boundary = isBoundary(rest);
    if (skipping) {
      if (!boundary) continue;
      skipping = false;
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
    }
    if (marker !== null && !keeps(marker, shipped)) {
      skipping = boundary;
      dropped = true;
      continue;
    }
    if (rest === '' && dropped && out[out.length - 1] === '') continue;
    out.push(rest);
    if (rest !== '') dropped = false;
  }
  const joined = out.join('\n');
  return text.endsWith('\n') && !joined.endsWith('\n') ? `${joined}\n` : joined;
};
