// A note's text as DOM (documentation/specs/phase-4-library-and-canvas-technical.md AD-C6). The text comes from the agent as
// well as the user, so it is never parsed as HTML: `parseNoteText` turns it into a block tree (data), and this builds that tree
// with `createElement` and `textContent` only. A link is an address `noteLinkUrl` accepted (http or https); a press on it is
// handed to the caller, which asks the user before anything opens.

import { parseNoteText, type NoteRun } from '../../shared/note-text.ts';
import { h } from '../components/dom.ts';

export type NoteContentOptions = {
  /** A link was pressed: the caller confirms and opens it. */
  onLink: (url: string) => void;
};

const runNode = (run: NoteRun, options: NoteContentOptions): Node => {
  switch (run.kind) {
    case 'break':
      return document.createElement('br');
    case 'code':
      return h('code', { class: 'dc-note-code' }, run.text);
    case 'link': {
      const link = h('a', { class: 'dc-note-link', href: run.url, rel: 'noopener noreferrer', target: '_blank', title: run.url }, run.text);
      link.addEventListener('click', (event) => {
        // The wall never navigates: the caller asks first.
        event.preventDefault();
        event.stopPropagation();
        options.onLink(run.url);
      });
      // Only the confirmed click opens an address: a middle click and a drag of the link would skip the question.
      link.addEventListener('auxclick', (event) => event.preventDefault());
      link.addEventListener('dragstart', (event) => event.preventDefault());
      // A press on a link is a click on the link, not the start of a drag of the note.
      link.addEventListener('pointerdown', (event) => event.stopPropagation());
      return link;
    }
    case 'text': {
      const text = document.createTextNode(run.text);
      if (!run.bold && !run.italic) return text;
      let node: Node = text;
      if (run.italic) node = h('em', null, node);
      if (run.bold) node = h('strong', null, node);
      return node;
    }
  }
};

/** The note's text as paragraphs and lists. An empty tree gives no children. */
export const noteContent = (text: string, options: NoteContentOptions): HTMLElement => {
  const root = h('div', { class: 'dc-note-text' });
  for (const block of parseNoteText(text).blocks) {
    if (block.kind === 'paragraph') {
      root.append(h('p', null, ...block.runs.map((run) => runNode(run, options))));
    } else {
      const list = h(block.ordered ? 'ol' : 'ul', null);
      for (const item of block.items) list.append(h('li', null, ...item.map((run) => runNode(run, options))));
      root.append(list);
    }
  }
  return root;
};

/** One line of text with no layout of its own (a section's title, an arrow's label): the runs of its first paragraph, flattened. */
export const inlineContent = (text: string, options: NoteContentOptions): DocumentFragment => {
  const fragment = document.createDocumentFragment();
  const first = parseNoteText(text.replace(/\n+/g, ' ')).blocks[0];
  if (first?.kind === 'paragraph') for (const run of first.runs) fragment.append(runNode(run, options));
  else if (first?.kind === 'list') fragment.append(document.createTextNode(text));
  return fragment;
};
