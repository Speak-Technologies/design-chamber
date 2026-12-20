// The two small cards the wall floats next to an element: the composer (new comment) and the
// thread (edit, resolve, delete an existing one). Pure DOM; the wall places them and owns data.

import { mountBadge } from '@openchamber/sdk/ui';

import { COMMENT_BODY_MAX } from '../../shared/limits.ts';
import type { Comment, CommentStatus } from '../../shared/types.ts';
import { btn, iconBtn } from '../components/kit.ts';
import { errorText, h } from '../components/dom.ts';
import { unsavedText } from '../model/comment-drafts.ts';
import { statusLabel } from '../model/comments-model.ts';

const isMac = (): boolean => /Mac|iPhone|iPad/.test(navigator.platform);
const submitKey = (): string => (isMac() ? '⌘↵' : 'Ctrl+↵');

const validateBody = (body: string): string | null => {
  if (body.trim() === '') return 'Write what should change, then add the comment.';
  if (body.length > COMMENT_BODY_MAX) return `Keep a comment under ${COMMENT_BODY_MAX} characters.`;
  return null;
};

export type CardHandle = {
  el: HTMLElement;
  focus: () => void;
  /** Thread card: the comment's status changed under it (sent from the list, resolved, reopened). */
  setStatus?: (status: CommentStatus) => void;
  /** Text typed here and not saved, or null. A card holding some is not closed by moving the wall. */
  draft: () => string | null;
};

export type ComposerOptions = {
  tag: string;
  /** Words shown in place of `<tag>` (a board item: "Sticky"). */
  chip?: string;
  snippet: string;
  /** Enter adds the comment and Shift+Enter starts a new line (a board's cards); else Ctrl or Cmd+Enter adds it. */
  enterSubmits?: boolean;
  /** Unsaved text from the last time this element's card was open. */
  draft: string | null;
  onSubmit: (body: string) => Promise<void>;
  /** The Cancel button: the user throws the text away. */
  onCancel: () => void;
  /** Escape: the card closes, the text is kept. */
  onDismiss: () => void;
};

const textarea = (label: string, value: string, placeholder: string): HTMLTextAreaElement => {
  const area = h('textarea', { class: 'oc-sdk oc-sdk-input dc-textarea', rows: 3, 'aria-label': label, placeholder });
  area.value = value;
  return area;
};

export const createComposer = (options: ComposerOptions): CardHandle => {
  const area = textarea('Comment', options.draft ?? '', 'What should change here?');
  const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
  const cancel = btn({ label: 'Cancel', variant: 'ghost', size: 'sm', onClick: () => options.onCancel() });
  const submit = btn({
    label: 'Add comment',
    variant: 'default',
    size: 'sm',
    onClick: () => void send(),
  });

  const send = async (): Promise<void> => {
    const problem = validateBody(area.value);
    failure.hidden = problem === null;
    if (problem !== null) {
      failure.textContent = problem;
      area.focus();
      return;
    }
    submit.set({ loading: true });
    cancel.set({ disabled: true });
    area.disabled = true;
    try {
      await options.onSubmit(area.value.trim());
    } catch (error) {
      failure.textContent = errorText(error);
      failure.hidden = false;
      submit.set({ loading: false });
      cancel.set({ disabled: false });
      area.disabled = false;
      area.focus();
    }
  };

  const enterSends = (event: KeyboardEvent): boolean => {
    if (event.key !== 'Enter' || event.isComposing) return false;
    if (event.metaKey || event.ctrlKey) return true;
    return options.enterSubmits === true && !event.shiftKey && !event.altKey;
  };

  area.addEventListener('keydown', (event) => {
    if (enterSends(event)) {
      event.preventDefault();
      void send();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      options.onDismiss();
    }
  });

  const el = h(
    'div',
    { class: 'dc-pop dc-composer', role: 'dialog', 'aria-label': 'New comment' },
    // A tag reads as code; the words of a board item or area (`chip`) read as words, as in the thread.
    h('div', { class: 'dc-pop-head' }, h('span', { class: 'dc-pop-title' }, 'Comment on'), options.chip !== undefined ? h('span', { class: 'dc-pop-where' }, options.chip) : h('code', { class: 'dc-chip-code' }, `<${options.tag}>`)),
    options.snippet ? h('p', { class: 'dc-pop-snippet' }, `“${options.snippet}”`) : null,
    area,
    failure,
    h('div', { class: 'dc-pop-foot' }, h('span', { class: 'dc-pop-hint' }, options.enterSubmits ? 'Enter to add' : `${submitKey()} to add`), h('span', { class: 'dc-pop-actions' }, cancel.el, submit.el)),
  );
  return { el, focus: () => area.focus(), draft: () => unsavedText(area.value) };
};

export type ThreadOptions = {
  /** A wall comment, or another type's (a board's): only the words, the status and, when there is one, the selector are read. */
  comment: Pick<Comment, 'body' | 'status'> & { anchor?: { selector: string } };
  number: number;
  where: string;
  /** Words shown in place of the selector (a board item: "Sticky “Pricing”"). */
  chip?: string;
  /** A line in place of the anchor state's own (a board: the item is gone). */
  note?: string | null;
  /** Enter saves an edit and Shift+Enter starts a new line (a board's cards). */
  enterSubmits?: boolean;
  /** `exact` = matched by selector, `moved` = matched by text, `detached` = not found. */
  anchorState: 'exact' | 'moved' | 'detached' | 'unknown';
  readOnly: boolean;
  /** An edit of this comment that was never saved. */
  draft: string | null;
  onSave: (body: string) => Promise<void>;
  /** Seam S6: send this comment alone (saving an edited body first). Shown as "Send this" on an open comment when set. */
  onSend?: (body: string) => Promise<void>;
  onStatus: (status: 'open' | 'resolved') => Promise<void>;
  onDelete: () => Promise<void>;
  onClose: () => void;
};

const ANCHOR_NOTE: Record<ThreadOptions['anchorState'], string | null> = {
  exact: null,
  unknown: null,
  moved: 'The element moved; the pin follows it by its text.',
  detached: 'This element is not in the current file. The pin stays where it was.',
};

export const createThread = (options: ThreadOptions): CardHandle => {
  const { comment } = options;
  const draft = options.readOnly ? null : options.draft;
  const area = textarea('Comment text', draft ?? comment.body, '');
  area.disabled = options.readOnly;
  const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
  const badgeHost = h('span');
  // The card outlives status changes made elsewhere (the comments list), so everything that depends on it repaints from here.
  let status: CommentStatus = comment.status;
  const paintBadge = (): void => {
    badgeHost.replaceChildren();
    mountBadge(badgeHost, { label: statusLabel(status), tone: status === 'open' ? 'primary' : status === 'sent' ? 'info' : 'neutral' });
  };
  paintBadge();

  const guard = async (button: ReturnType<typeof btn>, action: () => Promise<void>): Promise<void> => {
    button.set({ loading: true });
    failure.hidden = true;
    try {
      await action();
    } catch (error) {
      failure.textContent = errorText(error);
      failure.hidden = false;
      button.set({ loading: false });
    }
  };

  const save = btn({
    label: 'Save',
    variant: 'default',
    size: 'sm',
    disabled: draft === null,
    onClick: () => {
      const problem = validateBody(area.value);
      if (problem !== null) {
        failure.textContent = problem;
        failure.hidden = false;
        return;
      }
      void guard(save, () => options.onSave(area.value.trim()));
    },
  });
  area.addEventListener('input', () => save.set({ disabled: area.value.trim() === comment.body.trim() }));
  area.addEventListener('keydown', (event) => {
    if (options.enterSubmits && event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.isComposing) {
      event.preventDefault();
      if (area.value.trim() !== comment.body.trim()) save.el.click();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      options.onClose();
    }
  });

  const sendOne = options.onSend;
  // Only an open comment can go to the chat on its own; the button is there to be shown or hidden as the status changes.
  let sendThis: ReturnType<typeof btn> | null = null;
  if (sendOne) {
    const button = btn({
      label: 'Send this',
      variant: 'outline',
      size: 'sm',
      icon: 'send',
      title: 'Send only this comment to the chat',
      onClick: () => {
        const problem = validateBody(area.value);
        if (problem !== null) {
          failure.textContent = problem;
          failure.hidden = false;
          return;
        }
        void guard(button, () => sendOne(area.value.trim()));
      },
    });
    button.el.hidden = status !== 'open';
    sendThis = button;
  }

  const toggle = btn({
    label: status === 'resolved' ? 'Reopen' : 'Resolve',
    variant: 'outline',
    size: 'sm',
    icon: status === 'resolved' ? 'restore' : 'check',
    onClick: () => void guard(toggle, () => options.onStatus(status === 'resolved' ? 'open' : 'resolved')),
  });

  let armed = false;
  let armTimer: ReturnType<typeof setTimeout> | undefined;
  const remove = btn({
    label: 'Delete',
    variant: 'ghost',
    size: 'sm',
    icon: 'trash',
    onClick: () => {
      if (!armed) {
        armed = true;
        remove.set({ label: 'Delete comment?' });
        remove.el.dataset.variant = 'destructive';
        armTimer = setTimeout(() => {
          armed = false;
          remove.set({ label: 'Delete' });
          remove.el.dataset.variant = 'ghost';
        }, 4000);
        return;
      }
      clearTimeout(armTimer);
      void guard(remove, () => options.onDelete());
    },
  });

  const close = iconBtn({ icon: 'close', label: 'Close comment', size: 'sm', onClick: () => options.onClose() });

  const note = options.note !== undefined ? options.note : ANCHOR_NOTE[options.anchorState];
  const selector = comment.anchor?.selector;
  // A selector reads as code; the words of a board item (`chip`) read as words.
  const where = options.chip !== undefined ? options.chip : selector === undefined ? null : h('code', { class: 'dc-chip-code' }, selector.split(' > ').slice(-1)[0] ?? selector);
  const el = h(
    'div',
    { class: 'dc-pop dc-thread', role: 'dialog', 'aria-label': `Comment ${options.number}` },
    h('div', { class: 'dc-pop-head' }, h('span', { class: 'dc-pin-badge', 'aria-hidden': 'true' }, String(options.number)), badgeHost, h('span', { class: 'dc-pop-where' }, options.where), close),
    where === null ? null : h('p', { class: 'dc-pop-snippet' }, where),
    note ? h('p', { class: 'dc-pop-note' }, note) : null,
    area,
    failure,
    options.readOnly ? null : h('div', { class: 'dc-pop-foot' }, remove.el, h('span', { class: 'dc-pop-actions' }, toggle.el, sendThis?.el, save.el)),
  );
  const setStatus = (next: CommentStatus): void => {
    status = next;
    paintBadge();
    toggle.set({ label: status === 'resolved' ? 'Reopen' : 'Resolve', icon: status === 'resolved' ? 'restore' : 'check' });
    if (sendThis) sendThis.el.hidden = status !== 'open';
  };
  return { el, focus: () => area.focus(), setStatus, draft: () => (options.readOnly ? null : unsavedText(area.value, comment.body)) };
};
