// The text outline of a mind map (documentation/specs/phase-4-whiteboard-technical.md AD-16 "Outline"): Markdown
// bullets, two spaces per level, for "Copy as outline", `dc board outline`, the screen reader's tree and Markdown import.
// Pure and bounded. Topic text is data throughout: control and bidi characters are removed, marks are dropped, and
// nothing in a topic's words is read as a command or as Markdown that changes the structure (`*`, `_`, backticks,
// `[`, `]` and `\` are escaped on the way out and taken literally on the way in).
//
// - `outlineLines` is the structured form: one entry per topic in reading order with its level, place among its
//   siblings and text capped to `maxChars`.
// - `toOutline` writes it as text. A topic with several lines of text continues on lines indented under its bullet; a
//   blank line inside a topic's text is not kept.
// - `fromOutline` reads text back: `-`, `*`, `+` or `1.` bullets, nested by indentation (a tab counts as four spaces),
//   or plain lines the same way. A first line `# Title` is the central topic; otherwise one top-level line is the
//   central topic, and several get a central topic of their own. Past 500 topics or 32 levels it keeps what fits and says so.

import { BOARD_MAP_DEPTH_MAX, BOARD_MAP_TOPICS_MAX, BOARD_TEXT_MAX } from '../../limits.ts';
import { freeId } from '../ops.ts';
import { cleanText, runsToPlain } from '../rich-text.ts';
import type { Topic } from '../schema.ts';
import { flattenTopics, type TreeProblem } from './tree.ts';

/** Lines `toOutline` writes at most (a topic can take several). */
export const OUTLINE_LINES_MAX = 5_000;

const clip = (text: string, max: number): { text: string; clipped: boolean } => {
  if (text.length <= max) return { text, clipped: false };
  // Never end on half of a surrogate pair.
  let end = max;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), clipped: true };
};

/** The plain words of a topic: marks gone, controls removed, each line trimmed, empty lines dropped, capped. */
export const topicWords = (text: unknown, maxChars: number = BOARD_TEXT_MAX): { text: string; clipped: boolean } => {
  const plain = cleanText(runsToPlain(text));
  const lines = plain.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  return clip(lines.join('\n'), maxChars);
};

// ---- structured ----

export type OutlineLine = {
  id: string;
  /** The central topic is 1: the screen reader's `aria-level`. */
  level: number;
  /** Place among its siblings, from 1, and how many siblings (the central topic is 1 of 1). */
  position: number;
  siblings: number;
  /** The topic's words, plain. */
  text: string;
  collapsed: boolean;
  /** Counted children (collapsed ones too). */
  children: number;
  /** Topics under it that a collapse hides (0 unless collapsed). */
  hidden: number;
};

export type OutlineOptions = {
  /** Words kept per topic (default `BOARD_TEXT_MAX`). */
  maxChars?: number;
  /** Leave out what a collapsed topic hides, as the screen reader's tree does. */
  skipHidden?: boolean;
  /** Topics listed at most (default `BOARD_MAP_TOPICS_MAX`). */
  maxTopics?: number;
};

export type OutlineResult = { lines: OutlineLine[]; problems: TreeProblem[]; truncated: boolean };

export const outlineLines = (root: unknown, options: OutlineOptions = {}): OutlineResult => {
  const maxChars = options.maxChars ?? BOARD_TEXT_MAX;
  const maxTopics = Math.min(options.maxTopics ?? BOARD_MAP_TOPICS_MAX, BOARD_MAP_TOPICS_MAX);
  const tree = flattenTopics(root);
  const lines: OutlineLine[] = [];
  let truncated = tree.truncated;
  const first = tree.list[0];
  if (first === undefined) return { lines, problems: tree.problems, truncated };
  const stack = [first.id];
  while (stack.length > 0) {
    const id = stack.pop();
    const flat = id === undefined ? undefined : tree.byId.get(id);
    if (flat === undefined) continue;
    if (lines.length >= maxTopics) {
      truncated = true;
      break;
    }
    const parent = flat.parent === null ? undefined : tree.byId.get(flat.parent);
    const words = topicWords(flat.topic.text, maxChars);
    if (words.clipped) truncated = true;
    const folded = flat.topic.collapsed === true && flat.childIds.length > 0;
    lines.push({
      id: flat.id,
      level: flat.depth,
      position: flat.index + 1,
      siblings: parent === undefined ? 1 : parent.childIds.length,
      text: words.text,
      collapsed: folded,
      children: flat.childIds.length,
      hidden: folded ? flat.size - 1 : 0,
    });
    if (folded && options.skipHidden === true) continue;
    for (let n = flat.childIds.length - 1; n >= 0; n -= 1) stack.push(flat.childIds[n] as string);
  }
  return { lines, problems: tree.problems, truncated };
};

// ---- writing ----

const ESCAPED = /[\\*_`[\]]/g;

/** Text for a bullet: `\`, `*`, `_`, a backtick, `[` and `]` get a backslash so they read back as themselves. */
export const escapeOutline = (text: string): string => text.replace(ESCAPED, (char) => `\\${char}`);

const UNESCAPE = /\\([!-/:-@[-`{-~])/g;

/** Any ASCII punctuation after a backslash is that character (the CommonMark rule, so foreign Markdown reads right too). */
export const unescapeOutline = (text: string): string => text.replace(UNESCAPE, '$1');

/** `- text` lines, two spaces per level, the central topic first. Bounded by `OUTLINE_LINES_MAX` lines. */
export const toOutline = (root: unknown, options: OutlineOptions & { maxLines?: number } = {}): string => {
  const maxLines = Math.min(options.maxLines ?? OUTLINE_LINES_MAX, OUTLINE_LINES_MAX);
  const out: string[] = [];
  for (const line of outlineLines(root, options).lines) {
    const pad = '  '.repeat(line.level - 1);
    const parts = line.text === '' ? [''] : line.text.split('\n');
    parts.forEach((part, n) => {
      const escaped = escapeOutline(part);
      if (n === 0) out.push(escaped === '' ? `${pad}-` : `${pad}- ${escaped}`);
      else out.push(`${pad}  ${escaped}`);
    });
    if (out.length >= maxLines) {
      out.length = maxLines;
      break;
    }
  }
  return out.length === 0 ? '' : `${out.join('\n')}\n`;
};

// ---- reading ----

export type FromOutlineOptions = {
  /** The central topic's words when the outline has several top-level lines and no `# Title`. */
  rootText?: string;
  /** Ids start with this (default `t`): `t1`, `t2`, ... */
  idPrefix?: string;
  /** Ids already in use on the board; new ids avoid them. */
  taken?: (id: string) => boolean;
  maxTopics?: number;
};

export type FromOutlineResult = {
  root: Topic | null;
  /** Sentences for what was left out or cut; empty when the outline came in whole. */
  problems: string[];
  topics: number;
};

const BULLET = /^(\s*)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*))?$/;
const HEADING_START = /^\s{0,3}#{1,6}[ \t]+/;

// Blanks and closing hashes come off the end with loops: a pattern tied to the end (`[ \t]+$`) starts again at every
// blank of a long run, which takes seconds on 100 kB of spaces.
const isBlank = (char: string | undefined): boolean => char === ' ' || char === '\t';

const trimEndBlanks = (line: string): string => {
  let end = line.length;
  while (end > 0 && isBlank(line[end - 1])) end -= 1;
  return line.slice(0, end);
};

/** The words of a `# Title` line (a closing `##` after a blank dropped), or null. `line` ends without blanks. */
const headingWords = (line: string): string | null => {
  const start = HEADING_START.exec(line);
  if (start === null) return null;
  const words = line.slice(start[0].length);
  let end = words.length;
  while (end > 0 && words[end - 1] === '#') end -= 1;
  return (end < words.length && isBlank(words[end - 1]) ? words.slice(0, end) : words).trim();
};

type Item = { indent: number; depth: number; words: string[]; line: number; marked: boolean; contentColumn: number; parent: number };

/** An outline as a topic tree. Never throws; an empty outline answers `root: null` with a sentence. */
export const fromOutline = (input: string, options: FromOutlineOptions = {}): FromOutlineResult => {
  const maxTopics = Math.min(options.maxTopics ?? BOARD_MAP_TOPICS_MAX, BOARD_MAP_TOPICS_MAX);
  const problems: string[] = [];
  const text = cleanText(input.replace(/^﻿/, '')).replace(/\r\n?/g, '\n');
  const raw = text.split('\n');
  let title: string | null = null;
  const items: Item[] = [];
  const stack: number[] = [];
  let last: Item | null = null;
  for (let n = 0; n < raw.length; n += 1) {
    const line = trimEndBlanks((raw[n] ?? '').replace(/^[ \t]+/, (lead) => lead.replace(/\t/g, '    ')));
    if (line.trim() === '') continue;
    const heading: string | null = title === null && items.length === 0 ? headingWords(line) : null;
    if (heading !== null) {
      title = heading;
      continue;
    }
    const bullet = BULLET.exec(line);
    const indent = (bullet === null ? line.length - line.trimStart().length : (bullet[1] ?? '').length);
    // A line indented under a bullet, with no bullet of its own, goes on that bullet's words.
    if (bullet === null && last !== null && last.marked && indent >= last.contentColumn) {
      last.words.push(line.trim());
      continue;
    }
    const words = bullet === null ? line.trim() : (bullet[3] ?? '').trim();
    while (stack.length > 0 && (items[stack[stack.length - 1] as number] as Item).indent >= indent) stack.pop();
    const parent = stack.length === 0 ? -1 : (stack[stack.length - 1] as number);
    const depth = parent === -1 ? 1 : (items[parent] as Item).depth + 1;
    const marker = bullet === null ? 0 : (bullet[2] ?? '').length + 1;
    const item: Item = { indent, depth, words: [words], line: n + 1, marked: bullet !== null, contentColumn: indent + marker, parent };
    items.push(item);
    stack.push(items.length - 1);
    last = item;
  }
  if (items.length === 0 && title === null) return { root: null, problems: ['The outline has no lines to turn into topics.'], topics: 0 };

  // Where the central topic comes from decides how deep everything sits.
  const tops = items.filter((item) => item.parent === -1);
  const lift = title !== null || tops.length > 1 ? 1 : 0;
  const rootWords = title ?? (tops.length > 1 ? (options.rootText ?? 'Mind map') : null);

  const used = new Set<string>();
  const taken = (id: string): boolean => used.has(id) || options.taken?.(id) === true;
  const prefix = (options.idPrefix ?? 't').replace(/[^A-Za-z0-9_-]/g, '') || 't';
  let counter = 0;
  const mint = (): string => {
    counter += 1;
    const id = freeId(`${prefix}${counter}`, taken);
    used.add(id);
    return id;
  };
  const wordsOf = (parts: readonly string[]): string => {
    const joined = parts.map((part) => unescapeOutline(part)).filter((part) => part !== '').join('\n');
    const clipped = clip(joined, BOARD_TEXT_MAX);
    if (clipped.clipped && !problems.some((sentence) => sentence.startsWith('Some topic text'))) problems.push(`Some topic text was longer than ${BOARD_TEXT_MAX.toLocaleString('en-US')} characters and was cut.`);
    return clipped.text;
  };

  type Node = { topic: Topic; children: Node[] };
  let rootNode: Node;
  const nodes = new Map<number, Node>();
  if (rootWords !== null) rootNode = { topic: { id: mint(), text: wordsOf([rootWords]) }, children: [] };
  else {
    const only = items[0] as Item;
    rootNode = { topic: { id: mint(), text: wordsOf(only.words) }, children: [] };
    nodes.set(0, rootNode);
  }
  let count = 1;
  let skippedDeep = 0;
  let skippedMany = 0;
  /** Lines left out, and why; a line under one that was left out goes with it for the same reason. */
  const skipped = new Map<number, 'deep' | 'many'>();
  items.forEach((item, at) => {
    if (nodes.has(at)) return;
    const parentNode = item.parent === -1 ? rootNode : nodes.get(item.parent);
    const inherited = skipped.get(item.parent);
    const why = inherited ?? (item.depth + lift > BOARD_MAP_DEPTH_MAX ? 'deep' : count >= maxTopics ? 'many' : null);
    if (parentNode === undefined || why !== null) {
      skipped.set(at, why ?? 'many');
      if (why === 'deep') skippedDeep += 1;
      else skippedMany += 1;
      return;
    }
    count += 1;
    const node: Node = { topic: { id: mint(), text: wordsOf(item.words) }, children: [] };
    parentNode.children.push(node);
    nodes.set(at, node);
  });
  if (skippedDeep > 0) problems.push(`This outline goes deeper than ${BOARD_MAP_DEPTH_MAX} levels, so ${skippedDeep === 1 ? 'one line was' : `${skippedDeep.toLocaleString('en-US')} lines were`} left out.`);
  if (skippedMany > 0) problems.push(`This outline has more than ${maxTopics} topics, so ${skippedMany === 1 ? 'one line was' : `${skippedMany.toLocaleString('en-US')} lines were`} left out.`);

  // Build the topics bottom-up without recursion: nodes were created parents first, so walk them backwards.
  const order: Node[] = [rootNode, ...items.flatMap((_, at) => (nodes.has(at) && nodes.get(at) !== rootNode ? [nodes.get(at) as Node] : []))];
  for (let n = order.length - 1; n >= 0; n -= 1) {
    const node = order[n] as Node;
    if (node.children.length > 0) node.topic = { ...node.topic, children: node.children.map((child) => child.topic) };
  }
  return { root: rootNode.topic, problems, topics: count };
};
