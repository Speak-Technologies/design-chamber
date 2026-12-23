// Duplicate a data page (documentation/specs/phase-5-data-plan.md T19): a new name, and whether the approvals go along.
// They are left behind unless the user ticks Keep approvals.

import { mountCheckbox } from '@openchamber/sdk/ui';

import { TITLE_MAX } from '../../shared/limits.ts';
import { errorText, h } from '../components/dom.ts';
import { textField } from '../components/fields.ts';
import { btn, openSheet } from '../components/kit.ts';
import { client } from '../guest.ts';

export const openDuplicateSheet = (options: { host: HTMLElement; slug: string; title: string; live: boolean; onDone: (slug: string, title: string, open: boolean) => void; onFailed: (message: string) => void }): void => {
  let title = `${options.title.slice(0, TITLE_MAX - 5)} copy`;
  let keepApprovals = false;
  let busy = false;
  let closed = false;
  const sheet = openSheet(options.host, {
    title: 'Duplicate data page',
    variant: 'dialog',
    onClose: () => {
      closed = true;
      field.dispose();
      keep?.dispose();
    },
  });
  const fieldHost = h('div', null);
  const keepHost = h('div', null);
  const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
  const change = (value: string): void => {
    title = value;
    field.update({ value });
    confirm.set({ disabled: value.trim() === '' });
  };
  const field = textField(fieldHost, { label: 'Name of the copy', value: title, onChange: change });
  const keep = !options.live
    ? null
    : mountCheckbox(keepHost, {
        label: 'Keep approvals',
        description: 'Without this, the copy asks you to approve each live source again.',
        checked: false,
        onChange: (next) => {
          keepApprovals = next;
          keep?.update({ checked: next });
        },
      });
  const copy = async (): Promise<void> => {
    if (busy || title.trim() === '') return;
    busy = true;
    failure.hidden = true;
    confirm.set({ loading: true });
    try {
      const { slug } = await client.call('POST /data/:slug/duplicate', { params: { slug: options.slug }, body: { title: title.trim(), keepApprovals } });
      // Cancelled or left while it was being made: say it exists, and leave the user where they are.
      const open = !closed && options.host.isConnected;
      if (open) sheet.close();
      options.onDone(slug, title.trim(), open);
    } catch (error) {
      busy = false;
      confirm.set({ loading: false });
      const message = `Couldn’t duplicate this page. ${errorText(error)}`;
      if (closed) return options.onFailed(message);
      failure.textContent = message;
      failure.hidden = false;
    }
  };
  const confirm = btn({ label: 'Duplicate', variant: 'default', emphasis: 'primary', onClick: () => void copy() });
  sheet.body.append(fieldHost, keepHost, failure);
  sheet.foot.append(btn({ label: 'Cancel', variant: 'ghost', onClick: () => sheet.close() }).el, confirm.el);
};
