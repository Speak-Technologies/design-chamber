// Mermaid flowcharts and mind maps read into a plain model (documentation/specs/phase-4-whiteboard-technical.md AD-24,
// W9). Our own scanner, no `mermaid` package: text labels only, hard caps, and anything it does not know is refused
// with one sentence that names the line. Pure; nothing from the input is run or kept as markup.
//
// The input is untrusted, so every step moves forward through the line (`indexOf`, one character at a time) and no
// regular expression here can backtrack badly.
//
// Flowchart: `flowchart` / `graph` with TD, TB, BT, LR, RL; shapes `[ ]` `( )` `([ ])` `{ }` `[( )]` `(( ))` `>]`;
// links `-->` `---` `-.->` `==>` (longer forms too) with `|label|` or `-- label -->`; chains and `&`; `subgraph ... end`
// (nesting up to the board's section depth); `direction` inside one is read and left alone; `%%` comments.
// Styling and clicks (`classDef`, `class`, `style`, `linkStyle`, `click`, `:::name`) are stepped over and counted, so one
// note can say so; nothing in them is read, kept or run.
// Mind map: indentation, with the `[ ]` `( )` `(( ))` `)) ((` `) (` `{{ }}` shape markers.

import { BOARD_MAP_DEPTH_MAX, BOARD_MAP_TOPICS_MAX, BOARD_MERMAID_CHARS_MAX, BOARD_MERMAID_EDGES_MAX, BOARD_MERMAID_NODES_MAX, BOARD_SECTION_DEPTH_MAX, BOARD_TITLE_MAX } from '../../limits.ts';
import { cleanText } from '../rich-text.ts';

/** Characters of a node's or topic's label, and of a link's label (the board draws a link label up to its title cap). */
export const IMPORT_LABEL_MAX = 500;
export const IMPORT_EDGE_LABEL_MAX = BOARD_TITLE_MAX;
/** Subgraphs in one diagram, and characters of an id. */
export const IMPORT_GROUPS_MAX = 200;
const ID_MAX = 200;

export const MERMAID_ONLY = 'Design Chamber can import Mermaid flowcharts and mind maps only.';

export type FlowDirection = 'TD' | 'BT' | 'LR' | 'RL';
export type FlowShape = 'rect' | 'rounded' | 'pill' | 'cylinder' | 'circle' | 'diamond' | 'chevron';
export type FlowNode = { key: string; label: string; shape: FlowShape; group: string | null; seq: number };
export type FlowEdge = { from: string; to: string; label: string; style: 'solid' | 'dashed' | 'thick'; arrow: boolean };
export type FlowGroup = { key: string; title: string; parent: string | null; seq: number };
export type FlowChart = { kind: 'flowchart'; direction: FlowDirection; nodes: FlowNode[]; edges: FlowEdge[]; groups: FlowGroup[] };
export type MindNode = { text: string; shape: 'rounded' | 'pill' | null; children: MindNode[] };
export type MindMap = { kind: 'mindmap'; root: MindNode };
/** `notes`: one sentence when anything was stepped over. */
export type MermaidResult = { ok: true; diagram: FlowChart | MindMap; notes: string[] } | { ok: false; message: string };

/** Thrown inside the parser only, and always turned into `{ ok: false }` before it leaves. */
class Refused extends Error {}
const refuse: (line: number, sentence: string) => never = (line, sentence) => {
  throw new Refused(`Line ${line}: ${sentence}`);
};

// ---- labels ----

const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['quot', '"'], ['amp', '&'], ['lt', '<'], ['gt', '>'], ['apos', "'"], ['nbsp', ' '], ['num', '#'],
  ['lbrace', '{'], ['rbrace', '}'], ['lpar', '('], ['rpar', ')'], ['lsqb', '['], ['rsqb', ']'],
  ['colon', ':'], ['semi', ';'], ['pipe', '|'],
]);
/** Mermaid's `#quot;` and `#35;` forms; every quantifier is bounded. */
const ENTITY = /#(?:(\d{1,7})|([A-Za-z]{2,8}));/g;
/** The one tag read, as a new line: `<br>`, `<br/>` and `<br />` in any case. So is a typed `\n`. */
const BREAK = /<br[ \t]*\/?>|\\n/gi;
/** Something with the form of a tag, or the start of a comment. It can't run past the next `<`, so it stays linear. */
const TAG = /<!--|<\/?([A-Za-z][A-Za-z0-9]*)(?:[\s/][^<>]*)?>/g;
/** The names that make it HTML. `a<b`, `List<String>` and `<order id>` are words. */
const TAGS: ReadonlySet<string> = new Set(
  ('a abbr address area article aside audio b base bdi bdo big blockquote body br button canvas caption center cite code col colgroup data datalist dd del details dfn dialog dir div dl dt em embed ' +
    'fieldset figcaption figure font footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html i iframe img input ins kbd label legend li link main map mark marquee math menu meta meter nav ' +
    'noscript object ol optgroup option output p param picture pre progress q rp rt ruby s samp script search section select slot small source span strike strong style sub summary sup svg table tbody ' +
    'td template textarea tfoot th thead time title tr track tt u ul var video wbr').split(' '),
);
/** `<Object>` and `<T>` are type names; HTML is written in one case. */
const hasHtml = (text: string): boolean => {
  for (const [whole, name] of text.matchAll(TAG)) {
    if (name === undefined) return whole === '<!--';
    const lower = name.toLowerCase();
    if (TAGS.has(lower) && (name === lower || (name.length > 1 && name === name.toUpperCase()))) return true;
  }
  return false;
};

const decode = (text: string): string =>
  text.replace(ENTITY, (whole, digits: string | undefined, name: string | undefined) => {
    if (name !== undefined) return NAMED_ENTITIES.get(name) ?? whole;
    const code = Number(digits);
    return code >= 32 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : whole;
  });

const unwrap = (text: string, mark: string): string => (text.length >= 2 && text.startsWith(mark) && text.endsWith(mark) ? text.slice(1, -1) : text);

/**
 * A label as plain text: quotes and markdown-string backticks off, `<br>` and `\n` turned into a new line, any other
 * HTML tag refused, entities decoded, controls gone. The length cap counts the text that results.
 */
export const cleanLabel = (raw: string, max: number, line: number): string => {
  const inner = unwrap(unwrap(raw.trim(), '"'), '`').replace(BREAK, '\n');
  if (hasHtml(inner)) refuse(line, "labels can't contain HTML, apart from <br> for a new line.");
  const text = cleanText(decode(inner)).replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
  if (text.length > max) refuse(line, `a label is longer than ${max} characters.`);
  return text;
};

// ---- what was stepped over ----

/** How often each thing was stepped over, by its keyword (`:::` for a class on a shape). */
type Skipped = Map<string, number>;
const CLASS_MARK = ':::';
const skip = (skipped: Skipped, word: string): void => void skipped.set(word, (skipped.get(word) ?? 0) + 1);
/** One plain sentence saying what was left out; it repeats nothing from the diagram. */
const skippedNotes = (skipped: Skipped): string[] => {
  const parts = [...skipped].map(([word, count]) => `${count} "${word}" ${word === CLASS_MARK ? (count === 1 ? 'class name' : 'class names') : count === 1 ? 'line' : 'lines'}`);
  const last = parts.pop();
  if (last === undefined) return [];
  return [`Left out ${parts.length === 0 ? last : `${parts.join(', ')} and ${last}`}: styles, classes and clicks aren't imported.`];
};

// ---- the lines ----

type Line = { n: number; text: string };

/** The lines of a diagram: `%%` comments dropped, `%%{ ... }%%` directives refused. */
const meaningfulLines = (source: string): Line[] => {
  const out: Line[] = [];
  source.split('\n').forEach((raw, at) => {
    const trimmed = raw.trim();
    if (trimmed === '') return;
    if (trimmed.startsWith('%%{')) refuse(at + 1, "%%{ } settings can't be imported.");
    if (trimmed.startsWith('%%')) return;
    out.push({ n: at + 1, text: raw });
  });
  return out;
};

const isSpace = (c: string | undefined): boolean => c === ' ' || c === '\t';
const skipSpace = (s: string, i: number): number => {
  let at = i;
  while (isSpace(s[at])) at += 1;
  return at;
};
const run = (s: string, i: number, c: string): number => {
  let at = i;
  while (s[at] === c) at += 1;
  return at - i;
};

// ---- flowchart ----

const DIRECTIONS: Readonly<Record<string, FlowDirection>> = Object.freeze({ TB: 'TD', TD: 'TD', BT: 'BT', LR: 'LR', RL: 'RL' });
const REFUSED_WORDS: ReadonlySet<string> = new Set(['callback', 'accTitle', 'accDescr']);
/** Statements that only style the diagram or make it clickable: stepped over, never read. */
const SKIPPED_WORDS: ReadonlySet<string> = new Set(['classDef', 'class', 'style', 'linkStyle', 'click']);
/** Characters that end an id. */
const ID_STOP: ReadonlySet<string> = new Set([' ', '\t', '[', ']', '(', ')', '{', '}', '<', '>', '|', '&', ';', ':', '"', "'", '`', '@']);
/** Openers in the order they must be tried: longest first. */
const SHAPES: readonly (readonly [string, string, FlowShape])[] = [
  ['[(', ')]', 'cylinder'],
  ['([', '])', 'pill'],
  ['((', '))', 'circle'],
  ['[', ']', 'rect'],
  ['(', ')', 'rounded'],
  ['{', '}', 'diamond'],
  ['>', ']', 'chevron'],
];
const UNSUPPORTED_SHAPES = ['(((', '[[', '[/', '[\\', '{{', '@{'];

/** Where the id at `i` ends: a stop character or the start of a link. */
const idEnd = (s: string, i: number): number => {
  let j = i;
  while (j < s.length) {
    const c = s[j] as string;
    const next = s[j + 1];
    if (ID_STOP.has(c) || (c === '-' && (next === '-' || next === '.')) || (c === '=' && next === '=') || (c === '~' && next === '~')) break;
    j += 1;
  }
  return j;
};

type Link = { style: FlowEdge['style']; arrow: boolean; label: string; end: number };

class Flow {
  readonly nodes = new Map<string, FlowNode>();
  readonly groups = new Map<string, FlowGroup>();
  readonly edges: FlowEdge[] = [];
  readonly skipped: Skipped = new Map();
  private readonly open: string[] = [];
  private seq = 0;

  line(line: Line): void {
    const s = line.text;
    let i = 0;
    for (;;) {
      i = skipSpace(s, i);
      if (i >= s.length) return;
      if (s[i] === ';') {
        i += 1;
        continue;
      }
      i = this.statement(s, i, line.n);
      i = skipSpace(s, i);
      if (i < s.length && s[i] !== ';') refuse(line.n, "couldn't read this line.");
    }
  }

  private statement(s: string, i: number, n: number): number {
    let j = i;
    while (j < s.length && /[A-Za-z]/.test(s[j] as string)) j += 1;
    const word = s.slice(i, j);
    const after = skipSpace(s, j);
    // A keyword only when it stands alone: `style --> x` is a node called style.
    const alone = (j >= s.length || isSpace(s[j]) || s[j] === ';') && !(s[after] === '-' || s[after] === '=' || s[after] === '&');
    if (alone && word === 'end') {
      if (this.open.pop() === undefined) refuse(n, 'there is an "end" without a "subgraph".');
      return j;
    }
    if (alone && word === 'subgraph') return this.subgraph(s, after, n);
    if (alone && word === 'direction') {
      let k = after;
      while (k < s.length && /[A-Za-z]/.test(s[k] as string)) k += 1;
      if (!Object.hasOwn(DIRECTIONS, s.slice(after, k))) refuse(n, 'the direction must be TD, TB, BT, LR or RL.');
      return k;
    }
    if (alone && SKIPPED_WORDS.has(word)) {
      skip(this.skipped, word);
      return this.statementEnd(s, j);
    }
    if (alone && REFUSED_WORDS.has(word)) refuse(n, `"${word}" can't be imported.`);
    return this.chain(s, i, n);
  }

  /** Where the statement at `i` ends: its `;` (one inside quotes doesn't count) or the end of the line. */
  private statementEnd(s: string, i: number): number {
    let quoted = false;
    for (let at = i; at < s.length; at += 1) {
      if (s[at] === '"') quoted = !quoted;
      else if (s[at] === ';' && !quoted) return at;
    }
    return s.length;
  }

  /** Past any `:::name` at `i`. */
  private classes(s: string, i: number, n: number): number {
    let at = i;
    while (s.startsWith(CLASS_MARK, at)) {
      const end = idEnd(s, at + CLASS_MARK.length);
      if (end === at + CLASS_MARK.length) refuse(n, 'a class name is missing after ":::".');
      skip(this.skipped, CLASS_MARK);
      at = end;
    }
    return at;
  }

  /** `subgraph id [title]`, `subgraph "title"` or `subgraph title words`. Takes the rest of the line. */
  private subgraph(s: string, i: number, n: number): number {
    let rest = s.slice(i).trim();
    if (rest.endsWith(';')) rest = rest.slice(0, -1).trim();
    const mark = rest.lastIndexOf(CLASS_MARK);
    if (mark !== -1 && this.classes(rest, mark, n) === rest.length) rest = rest.slice(0, mark).trim();
    const bracket = rest.indexOf('[');
    let key = rest;
    let title = rest;
    if (bracket !== -1 && rest.endsWith(']')) {
      key = rest.slice(0, bracket).trim();
      title = rest.slice(bracket + 1, -1);
    }
    // A section's title is one line.
    title = cleanLabel(title, BOARD_TITLE_MAX, n).replace(/\n+/g, ' ');
    key = unwrap(key, '"') || title || `subgraph_${this.groups.size + 1}`;
    if (key.length > ID_MAX) refuse(n, 'a subgraph name is too long.');
    if (this.groups.has(key)) refuse(n, 'two subgraphs have the same name.');
    if (this.groups.size >= IMPORT_GROUPS_MAX) refuse(n, `the most subgraphs in one diagram is ${IMPORT_GROUPS_MAX}.`);
    if (this.open.length >= BOARD_SECTION_DEPTH_MAX) refuse(n, `subgraphs can sit at most ${BOARD_SECTION_DEPTH_MAX} inside each other.`);
    this.groups.set(key, { key, title, parent: this.open[this.open.length - 1] ?? null, seq: (this.seq += 1) });
    this.open.push(key);
    return s.length;
  }

  private chain(s: string, i: number, n: number): number {
    let left = this.nodeList(s, i, n);
    for (;;) {
      const at = skipSpace(s, left.end);
      const link = this.link(s, at, n);
      if (link === null) return left.end;
      const right = this.nodeList(s, skipSpace(s, link.end), n);
      if (this.edges.length + left.keys.length * right.keys.length > BOARD_MERMAID_EDGES_MAX) refuse(n, `the most links in one diagram is ${BOARD_MERMAID_EDGES_MAX}.`);
      for (const from of left.keys) for (const to of right.keys) this.edges.push({ from, to, label: link.label, style: link.style, arrow: link.arrow });
      left = right;
    }
  }

  private nodeList(s: string, i: number, n: number): { keys: string[]; end: number } {
    const keys: string[] = [];
    let at = i;
    for (;;) {
      const node = this.node(s, at, n);
      keys.push(node.key);
      at = node.end;
      const next = skipSpace(s, at);
      if (s[next] !== '&') return { keys, end: at };
      at = skipSpace(s, next + 1);
    }
  }

  private node(s: string, i: number, n: number): { key: string; end: number } {
    const j = idEnd(s, i);
    const key = s.slice(i, j);
    if (key === '') refuse(n, "couldn't read this line.");
    if (key.length > ID_MAX) refuse(n, 'a name is too long.');
    let label: string | null = null;
    let shape: FlowShape | null = null;
    let end = j;
    if (UNSUPPORTED_SHAPES.some((opener) => s.startsWith(opener, j))) refuse(n, "that shape can't be imported. Use [ ] ( ) ([ ]) { } [( )] (( )) or >].");
    const found = SHAPES.find(([opener]) => s.startsWith(opener, j));
    if (found !== undefined) {
      const [opener, closer, kind] = found;
      const from = skipSpace(s, j + opener.length);
      let stop: number;
      let raw: string;
      if (s[from] === '"') {
        const quote = s.indexOf('"', from + 1);
        stop = quote === -1 ? -1 : skipSpace(s, quote + 1);
        raw = s.slice(from + 1, Math.max(from + 1, quote));
        if (stop === -1 || !s.startsWith(closer, stop)) refuse(n, 'a quoted label is not closed.');
      } else {
        stop = s.indexOf(closer, from);
        if (stop === -1) refuse(n, 'a shape is not closed.');
        raw = s.slice(from, stop);
      }
      label = cleanLabel(raw, IMPORT_LABEL_MAX, n);
      shape = kind;
      end = stop + closer.length;
    }
    end = this.classes(s, end, n);
    this.ensure(key, label, shape, n);
    return { key, end };
  }

  private ensure(key: string, label: string | null, shape: FlowShape | null, n: number): void {
    let node = this.nodes.get(key);
    if (node === undefined) {
      if (this.nodes.size >= BOARD_MERMAID_NODES_MAX) refuse(n, `the most shapes in one diagram is ${BOARD_MERMAID_NODES_MAX}.`);
      node = { key, label: cleanLabel(key, IMPORT_LABEL_MAX, n), shape: 'rect', group: null, seq: (this.seq += 1) };
      this.nodes.set(key, node);
    }
    if (label !== null && shape !== null) {
      node.label = label;
      node.shape = shape;
    }
    // A node belongs to the deepest subgraph that mentions it; between two side by side, the first.
    const current = this.open[this.open.length - 1];
    if (current === undefined) return;
    if (node.group === null) node.group = current;
    else {
      for (let at = this.groups.get(current)?.parent ?? null; at !== null; at = this.groups.get(at)?.parent ?? null) {
        if (at === node.group) {
          node.group = current;
          break;
        }
      }
    }
  }

  /** The link at `i`, with its label; null when there is none. */
  private link(s: string, i: number, n: number): Link | null {
    const c = s[i];
    if (c === '<') refuse(n, 'links with two arrow heads can\'t be imported. Draw two links.');
    if (s.startsWith('~~~', i)) refuse(n, "invisible links can't be imported.");
    if ((c === 'o' || c === 'x') && s.startsWith('--', i + 1)) refuse(n, 'only arrow heads and plain lines can be imported.');
    let style: FlowEdge['style'];
    let arrow: boolean;
    let label: string | null = null;
    let end: number;
    if (s.startsWith('-.', i)) {
      style = 'dashed';
      let k = i + 1 + run(s, i + 1, '.');
      if (s[k] === '-') {
        k += run(s, k, '-');
        arrow = s[k] === '>';
        end = arrow ? k + 1 : k;
      } else {
        const close = s.indexOf('.-', k);
        if (close === -1) refuse(n, 'a dotted link is not finished.');
        label = s.slice(k, close);
        let m = close + 1;
        m += run(s, m, '-');
        arrow = s[m] === '>';
        end = arrow ? m + 1 : m;
      }
    } else if (s.startsWith('--', i) || s.startsWith('==', i)) {
      const mark = c as '-' | '=';
      style = mark === '=' ? 'thick' : 'solid';
      let k = i + run(s, i, mark);
      const dashes = k - i;
      if (s[k] === '>') {
        arrow = true;
        end = k + 1;
      } else if (dashes >= 3) {
        arrow = false;
        end = k;
      } else {
        if (mark === '-' && (s[k] === 'o' || s[k] === 'x')) refuse(n, 'only arrow heads and plain lines can be imported.');
        // `-- label -->`: the next run of two or more marks that ends in `>`, or three or more without one.
        let from = k;
        for (;;) {
          const close = s.indexOf(mark + mark, from);
          if (close === -1) refuse(n, 'a link is not finished.');
          const length = run(s, close, mark);
          if (s[close + length] === '>' || length >= 3) {
            label = s.slice(k, close);
            arrow = s[close + length] === '>';
            end = close + length + (arrow ? 1 : 0);
            break;
          }
          from = close + length;
        }
      }
    } else return null;
    const pipe = skipSpace(s, end);
    if (s[pipe] === '|') {
      if (label !== null) refuse(n, 'a link has two labels.');
      const from = skipSpace(s, pipe + 1);
      let close: number;
      if (s[from] === '"') {
        const quote = s.indexOf('"', from + 1);
        close = quote === -1 ? -1 : skipSpace(s, quote + 1);
        if (close !== -1 && s[close] !== '|') close = -1;
      } else close = s.indexOf('|', from);
      if (close === -1) refuse(n, 'a link label is not closed with |.');
      label = s.slice(pipe + 1, close);
      end = close + 1;
    }
    return { style, arrow, label: label === null ? '' : cleanLabel(label, IMPORT_EDGE_LABEL_MAX, n), end };
  }

  finish(direction: FlowDirection): FlowChart {
    const last = this.open[this.open.length - 1];
    if (last !== undefined) throw new Refused('A subgraph is missing its "end".');
    // A name used for a subgraph means the subgraph, wherever it appears in a link.
    for (const key of this.groups.keys()) this.nodes.delete(key);
    if (this.nodes.size === 0 && this.groups.size === 0) throw new Refused('The diagram has no shapes to import.');
    return { kind: 'flowchart', direction, nodes: [...this.nodes.values()], edges: this.edges, groups: [...this.groups.values()] };
  }
}

// ---- mind map ----

const indentOf = (line: string): number => {
  let columns = 0;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === ' ') columns += 1;
    else if (line[i] === '\t') columns += 4;
    else break;
  }
  return columns;
};

/** `id[text]` and friends. A marker counts only straight after an id with no spaces, so `Costs (monthly)` is plain text. */
const MIND_SHAPES: readonly (readonly [string, string, MindNode['shape']])[] = [
  ['((', '))', 'pill'],
  ['))', '((', 'pill'],
  ['{{', '}}', 'pill'],
  [')', '(', 'pill'],
  ['(', ')', 'rounded'],
  ['[', ']', 'rounded'],
];

const mindNode = (content: string, n: number): MindNode => {
  let open = 0;
  while (open < content.length && !'([){'.includes(content[open] as string)) open += 1;
  if (open < content.length && !content.slice(0, open).includes(' ')) {
    const rest = content.slice(open);
    const found = MIND_SHAPES.find(([opener, closer]) => rest.startsWith(opener) && rest.endsWith(closer) && rest.length >= opener.length + closer.length);
    if (found !== undefined) {
      const [opener, closer, shape] = found;
      return { text: cleanLabel(rest.slice(opener.length, rest.length - closer.length), IMPORT_LABEL_MAX, n), shape, children: [] };
    }
  }
  return { text: cleanLabel(content, IMPORT_LABEL_MAX, n), shape: null, children: [] };
};

const mindMap = (lines: readonly Line[], skipped: Skipped): MindMap => {
  const stack: { indent: number; node: MindNode }[] = [];
  let root: MindNode | null = null;
  let count = 0;
  for (const line of lines) {
    const content = line.text.trim();
    // A class for the topic above has a line of its own.
    if (content.startsWith(CLASS_MARK)) {
      skip(skipped, CLASS_MARK);
      continue;
    }
    if (content.startsWith('::')) refuse(line.n, "icons can't be imported.");
    const indent = indentOf(line.text);
    while (stack.length > 0 && (stack[stack.length - 1] as { indent: number }).indent >= indent) stack.pop();
    const node = mindNode(content, line.n);
    const parent = stack[stack.length - 1];
    if (parent === undefined) {
      if (root !== null) refuse(line.n, 'a mind map has one central topic, and this line is not under it.');
      root = node;
    } else {
      parent.node.children.push(node);
    }
    count += 1;
    if (count > BOARD_MAP_TOPICS_MAX) refuse(line.n, `a mind map holds up to ${BOARD_MAP_TOPICS_MAX} topics.`);
    stack.push({ indent, node });
    if (stack.length > BOARD_MAP_DEPTH_MAX) refuse(line.n, `a mind map goes up to ${BOARD_MAP_DEPTH_MAX} levels.`);
  }
  if (root === null) throw new Refused('The mind map has no topics.');
  return { kind: 'mindmap', root };
};

// ---- the entry ----

/** The diagram's first word: `graph`, `flowchart`, `mindmap`, another kind, or '' for a blank text. */
export const mermaidWord = (source: string): string => {
  let at = 0;
  while (at < source.length) {
    let end = source.indexOf('\n', at);
    if (end === -1) end = source.length;
    const line = source.slice(at, end).trim();
    at = end + 1;
    if (line === '' || (line.startsWith('%%') && !line.startsWith('%%{'))) continue;
    let k = 0;
    while (k < line.length && !isSpace(line[k]) && line[k] !== ';') k += 1;
    return line.slice(0, k);
  }
  return '';
};

/** A Mermaid flowchart or mind map as a model, or one sentence saying why not. */
export const parseMermaid = (input: string): MermaidResult => {
  if (input.length > BOARD_MERMAID_CHARS_MAX) return { ok: false, message: `That is too long to import. The most is ${BOARD_MERMAID_CHARS_MAX.toLocaleString('en-US')} characters.` };
  const source = input.replace(/\r\n?/g, '\n');
  try {
    const lines = meaningfulLines(source);
    const header = lines[0];
    if (header === undefined) return { ok: false, message: MERMAID_ONLY };
    const word = mermaidWord(header.text);
    if (word === 'mindmap') {
      if (header.text.trim() !== 'mindmap') refuse(header.n, 'put the first topic on the line after "mindmap".');
      const skipped: Skipped = new Map();
      const diagram = mindMap(lines.slice(1), skipped);
      return { ok: true, diagram, notes: skippedNotes(skipped) };
    }
    if (word !== 'graph' && word !== 'flowchart') return { ok: false, message: MERMAID_ONLY };
    // The header line: `graph TD`, `flowchart LR; a --> b`.
    const s = header.text.trim();
    let i = skipSpace(s, word.length);
    let k = i;
    while (k < s.length && !isSpace(s[k]) && s[k] !== ';') k += 1;
    const token = s.slice(i, k);
    let direction: FlowDirection = 'TD';
    if (token !== '') {
      if (!Object.hasOwn(DIRECTIONS, token)) refuse(header.n, 'the direction must be TD, TB, BT, LR or RL.');
      direction = DIRECTIONS[token] as FlowDirection;
      i = k;
    }
    const flow = new Flow();
    flow.line({ n: header.n, text: s.slice(i) });
    for (const line of lines.slice(1)) flow.line(line);
    return { ok: true, diagram: flow.finish(direction), notes: skippedNotes(flow.skipped) };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, message: error.message };
    throw error;
  }
};
