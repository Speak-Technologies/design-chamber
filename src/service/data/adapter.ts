// The data page's service adapter (documentation/specs/phase-4-data-technical.md AD-D1, AD-D3, AD-D20; the type
// contract §A.4): what a new data page's folder starts with, the facts its card shows, which files are the agent's
// drop box, and the check (`check-adapter.ts`: the offline check, the trusted render and the views `dc look` names).
//
// Data pages ship from Phase 4 PR 4: `productionAdapters()` in `../artifacts/registry.ts` holds this adapter. A build
// from before that release lists `data` with `shipped: false`, so its folders are the newer-type card there.
//
// Every read here is bounded and follows no link; nothing here throws for a bad file.

import { ARTIFACT_TYPES, artifactTypeOf, type ArtifactFacts, type ArtifactTypeSpec } from '../../shared/artifact-types.ts';
import { parseDataAnchor, parseDataAnchorInput } from '../../shared/data/anchor.ts';
import { parseDataJson } from '../../shared/data/data-json.ts';
import { DATA_JSON_SCHEMA, type DataJson } from '../../shared/data/types.ts';
import { designFileClass, INCOMING_DIR, type DesignFileClass } from '../../shared/design-files.ts';
import { ARTIFACT_SUMMARY_READ_BYTES } from '../../shared/limits.ts';
import type { ArtifactAdapter } from '../artifacts/registry.ts';
import { createDataCheckAdapter, type DataCheckDeps } from './check-adapter.ts';
import { readPlainBytes } from './files.ts';
import { DATA_JSON_FILE, dataJsonText } from './page.ts';

export type DataAdapterDeps = {
  /** The registry's types; default this build's. A test passes a copy with `data` flipped to shipped. */
  types?: readonly Readonly<ArtifactTypeSpec>[];
  /** The check's view.json, engine and clock (WP-D1g); tests point view.json at a scratch file or null. */
  check?: DataCheckDeps;
};

/** data.json of a new page: no datasets and no parts yet, the agent's first turn fills them. */
export const scaffoldDataText = (): string => {
  const definition: DataJson = { schema: DATA_JSON_SCHEMA, datasets: [], parts: [] };
  return `${JSON.stringify(definition, null, 2)}\n`;
};

/** `incoming/**` is the agent's drop box (AD-D3): never versioned, exported, thumbnailed or checked. */
export const dataFileClass = (rel: string, foldsCase: boolean): DesignFileClass => {
  const first = rel.split('/')[0] ?? '';
  if ((foldsCase ? first.toLowerCase() : first) === INCOMING_DIR) return 'incoming';
  return designFileClass(rel, foldsCase);
};

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/**
 * The card's facts: how many sources and parts. `pending` = no data.json yet, or one with no part: the agent has not
 * laid the page out. A data.json past the summary cap, a link or one that can't be parsed says so as a warning.
 */
export const summarizeData = async (dir: string): Promise<ArtifactFacts> => {
  const read = await readPlainBytes(dir, [DATA_JSON_FILE], ARTIFACT_SUMMARY_READ_BYTES);
  if (read.kind === 'missing') return { pending: true, counts: [], warnings: [] };
  if (read.kind === 'too-large') return { pending: false, counts: [], warnings: [{ code: 'data-too-big', message: "This page's data.json is too large to summarise here. Open the page to see it." }] };
  if (read.kind !== 'ok') {
    const message = read.kind === 'link' ? "This page's data.json is a link, so Design Chamber can't open it here." : "This page's data.json can't be read.";
    return { pending: false, counts: [], warnings: [{ code: read.kind === 'link' ? 'data-link' : 'data-unreadable', message }] };
  }
  const text = dataJsonText(read.bytes);
  if (text.trim() === '') return { pending: true, counts: [], warnings: [] };
  const parsed = parseDataJson(text);
  if (parsed.definition === null) return { pending: false, counts: [], warnings: parsed.warnings.slice(0, 1) };
  const sources = parsed.definition.datasets.length;
  const parts = parsed.definition.parts.length;
  return {
    pending: parts === 0,
    counts: [
      { label: plural(sources, 'source', 'sources'), n: sources },
      { label: plural(parts, 'part', 'parts'), n: parts },
    ],
    warnings: [],
  };
};

/** The data adapter. Throws when `types` does not list `data`. */
export const createDataAdapter = (deps: DataAdapterDeps = {}): ArtifactAdapter => {
  const spec = artifactTypeOf('data', deps.types ?? ARTIFACT_TYPES);
  if (spec === undefined) throw new Error('The type registry has no data type.');
  const data = createDataCheckAdapter(deps.check);
  return {
    spec,
    fileClass: dataFileClass,
    contentFile: DATA_JSON_FILE,
    summarize: (dir) => summarizeData(dir),
    // artifact.json and the service state are written by the create itself (contract A.4); data.json follows.
    scaffold: () => [{ rel: DATA_JSON_FILE, bytes: new TextEncoder().encode(scaffoldDataText()) }],
    // Data AD-D17: a comment points at a part or one of its points, by data (src/shared/data/anchor.ts).
    parseAnchor: parseDataAnchor,
    parseAnchorInput: parseDataAnchorInput,
    check: data.check,
    renderTrusted: data.renderTrusted,
    lookParts: data.lookParts,
  };
};
