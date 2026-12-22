// Stacking order: the Order button in the selected items' toolbar, its menu and the bracket keys. The rules are in
// `model/board/order.ts`. One move is one `host.commit`, so one Undo step.

import type { BoardItem } from '../../shared/board/schema.ts';
import { openMenu, type MenuEntry } from '../components/kit.ts';
import { isMacPlatform } from '../model/board/keys.ts';
import { frameAabb, type Box } from '../model/board/geometry.ts';
import { ORDER_ENTRIES, lockedSentence, orderKey, orderPlan, orderedSentence, type OrderMove } from '../model/board/order.ts';
import type { ExtraControl } from './chrome/port.ts';
import { isTyping } from './input/pointer-input.ts';
import type { OrganiseHost, OrganisePart } from './organise-host.ts';

/** How long the editor leaves a sentence of its parts in the notices band. */
const SENTENCE_STAYS_MS = 8000;

export const mountOrder = (host: OrganiseHost): OrganisePart => {
  const { view } = host;
  const nav = host.stage.ownerDocument.defaultView?.navigator;
  const mac = isMacPlatform(nav?.platform ?? '', nav?.userAgent ?? '');
  /** The key as this machine names it. */
  const keyName = (key: string): string => (mac ? key.replace('Ctrl+', 'Cmd+') : key);

  /** Until then a sentence of ours may still be in the notices band. */
  let showingUntil = 0;
  const show = (sentence: string): void => {
    showingUntil = Date.now() + SENTENCE_STAYS_MS;
    host.say(sentence, 'info', 'editor-organise');
  };
  const say = (sentence: string): void => {
    show(sentence);
    host.announce(sentence);
  };

  const run = (move: OrderMove): void => {
    const page = view.page();
    if (page === null) return;
    const boxes = new Map<string, Box>();
    for (const item of page.items) {
      const frame = view.itemFrame(item.id);
      if (frame !== undefined) boxes.set(item.id, frameAabb(frame));
    }
    const plan = orderPlan(page, host.selection(), move, boxes);
    if (!plan.ok) {
      say(plan.message);
      return;
    }
    if (!host.commit(plan.ops, ORDER_ENTRIES.find((entry) => entry.move === move)?.label ?? 'Order')) return;
    const done = orderedSentence(move, plan.moved);
    // A move that works takes the place of an older sentence, so the band never contradicts the board.
    if (Date.now() < showingUntil) show(done);
    host.announce(done);
  };

  const controls = (items: readonly BoardItem[]): ExtraControl[] => {
    if (host.readOnly() || items.length === 0) return [];
    const locked = items.every((item) => item.lock === true) ? lockedSentence(items.length) : null;
    return [
      {
        key: 'order',
        text: 'Order',
        aria: 'Order: bring to front or send to back',
        title: `Order (${ORDER_ENTRIES.map((entry) => keyName(entry.key)).join(', ')})`,
        icon: 'layers',
        popup: 'menu',
        run: (anchor) => {
          const entries: MenuEntry[] = ORDER_ENTRIES.map((entry) => ({ id: entry.move, label: entry.label, hint: keyName(entry.key), ...(locked === null ? {} : { disabled: true, explainedBy: 'foot' as const }) }));
          openMenu(
            anchor,
            entries,
            (id) => {
              run(id as OrderMove);
              host.focusBoard();
            },
            locked === null ? {} : { foot: locked },
          );
        },
      },
    ];
  };

  const key = (event: KeyboardEvent): boolean => {
    if (host.readOnly() || event.target !== view.element || host.selection().length === 0) return false;
    const move = orderKey({ key: event.key, code: event.code, ctrl: event.ctrlKey, meta: event.metaKey, alt: event.altKey, shift: event.shiftKey, mac, typing: isTyping(event.target), composing: event.isComposing });
    if (move === null) return false;
    run(move);
    return true;
  };

  return { update: () => {}, controls, key, dispose: () => {} };
};
