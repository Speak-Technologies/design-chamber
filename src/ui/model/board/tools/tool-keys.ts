// The tool letters (requirement spec "Keyboard shortcuts", WB AD-18): V Select, H Hand, T Text, S Sticky note,
// F Section, R the last shape (Shift+R rounded, O ellipse, D diamond), L line, Shift+L connector, M Mind map,
// Shift+T Table, C Comment and A Ask the agent. The letters are read from the toolbar's own table (`TOOLS`, `SHAPES`, `CONNECTORS` in
// chrome/toolbar-model.ts), so a tooltip and the key that works never disagree. Draw (P) and Eraser (E) are in
// `TOOLS`, so they are here too. Pure.

import { BOARD_TOOL_SET, type ToolSet } from '../../../whiteboard/chrome/toolbar-model.ts';
import type { ConnectorChoice, ShapeChoice, ToolId } from '../../../whiteboard/chrome/port.ts';

export type ToolKeyAction = { kind: 'tool'; tool: ToolId; option?: ShapeChoice | ConnectorChoice } | { kind: 'ask' };

export type ToolKeyInput = {
  key: string;
  code: string;
  shift: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  /** Focus is in a text field or the text editor. */
  typing: boolean;
  /** An IME composition is open. */
  composing: boolean;
  repeat: boolean;
};

/** "Shift+L" as the table writes it, to a letter and whether Shift is part of it. */
export const parseKeyHint = (hint: string): { letter: string; shift: boolean } | null => {
  const match = /^(Shift\+)?([A-Za-z])$/.exec(hint.trim());
  if (match === null || match[2] === undefined) return null;
  return { letter: match[2].toLowerCase(), shift: match[1] !== undefined };
};

const keyName = (letter: string, shift: boolean): string => `${shift ? 'shift+' : ''}${letter}`;

/**
 * The letter table of a tool list. Tools come first ("R" is the last shape used); a shape keeps its own letter only where
 * no tool has it; the two connector choices always name themselves (Shift+L connector, L line).
 */
export const toolKeys = (set: ToolSet): ReadonlyMap<string, ToolKeyAction> => {
  const table = new Map<string, ToolKeyAction>();
  for (const tool of set.tools) {
    const parsed = parseKeyHint(tool.key);
    if (parsed !== null) table.set(keyName(parsed.letter, parsed.shift), { kind: 'tool', tool: tool.id });
  }
  for (const shape of set.shapes) {
    const parsed = parseKeyHint(shape.key);
    if (parsed === null) continue;
    const name = keyName(parsed.letter, parsed.shift);
    if (!table.has(name)) table.set(name, { kind: 'tool', tool: 'shape', option: shape.id });
  }
  for (const connector of set.connectors) {
    const parsed = parseKeyHint(connector.key);
    if (parsed !== null) table.set(keyName(parsed.letter, parsed.shift), { kind: 'tool', tool: 'connector', option: connector.id });
  }
  const ask = parseKeyHint(set.ask.key);
  if (ask !== null) table.set(keyName(ask.letter, ask.shift), { kind: 'ask' });
  return table;
};

const TABLE = toolKeys(BOARD_TOOL_SET);

/** The letter of a key: `event.key` when it is a Latin letter, else the key's place (`event.code`) on a US layout. */
export const shortcutLetter = (key: string, code: string): string => (/^[a-z]$/i.test(key) ? key.toLowerCase() : /^Key[A-Z]$/.test(code) ? code.slice(3).toLowerCase() : '');

/** The tool a key picks, or null. Never while typing or composing, never with Ctrl, Cmd or Alt, never on a held key's repeats. `table`: another tool list's letters (`toolKeys`). */
export const toolKeyAction = (input: ToolKeyInput, table: ReadonlyMap<string, ToolKeyAction> = TABLE): ToolKeyAction | null => {
  if (input.typing || input.composing || input.repeat || input.ctrl || input.meta || input.alt) return null;
  const letter = shortcutLetter(input.key, input.code);
  if (letter === '') return null;
  return table.get(keyName(letter, input.shift)) ?? null;
};

/** Every letter the table knows, for the shortcut sheet and the tests. */
export const toolKeyTable = (): ReadonlyMap<string, ToolKeyAction> => TABLE;
