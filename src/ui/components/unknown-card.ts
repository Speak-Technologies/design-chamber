// Library items that are not canvases, pages or systems (Phase 4 §A.5). The unknown-type card is for a folder this
// build can't open: a type from a newer Design Chamber, a type file it can't read, or a design.json naming a kind
// that is not a design. It is calm, not an error: a neutral mark, the title when it can be read, one sentence with
// the way out, and a ⋯ with Show in folder and Copy path only. Nothing here writes, moves, imports or trashes it.
// A known type gets a plain card that opens through the registry, with Rename and Delete in its ⋯ where the
// type has them. Titles are text, never markup.

import type { KnownArtifactSummary, UnknownArtifactSummary } from '../../shared/api.ts';
import { artifactTypeOf } from '../../shared/artifact-types.ts';
import { client, host, store } from '../guest.ts';
import { relativeTime } from '../model/format.ts';
import { itemFolderPath, unknownAriaLabel, unknownSentence, unknownTypeName } from '../model/list-model.ts';
import { confirmDelete, renameDialog, toast, type ActionContext } from './actions.ts';
import { currentDevice } from './device.ts';
import { errorText, h } from './dom.ts';
import { markIcon } from './icons.ts';
import { attachMenu, iconBtn, type MenuEntry } from './kit.ts';

export type ItemVariant = 'card' | 'list' | 'rail' | 'titles';

const revealFolder = async (path: string): Promise<void> => {
  try {
    await store.reveal(path);
  } catch (error) {
    toast('error', `Couldn’t open the folder. ${errorText(error)}`);
  }
};

const copyFolderPath = async (path: string): Promise<void> => {
  if (await host.writeClipboard(path)) toast('success', 'Folder path copied.');
  else toast('error', 'Couldn’t reach the clipboard. The path is in this notification, so copy it from there.', path);
};

/** A known item's own actions: what its type allows, in the words of the type ("whiteboard"). */
type ItemActions = { type: string; rename: boolean; trash: boolean; context: ActionContext };

/**
 * The ⋯ menu: Show in folder and Copy path (they act on the computer, so not on a phone), then Rename and Delete for a
 * known item. No menu at all when nothing is left in it (an unknown item on a phone).
 */
const itemMenu = (slug: string, title: string, own?: ItemActions): HTMLElement | null => {
  const entries: MenuEntry[] = [
    ...(currentDevice().form === 'phone' ? [] : [{ id: 'reveal', label: 'Show in folder' }, { id: 'path', label: 'Copy path' }]),
    ...(own?.rename ? [{ id: 'rename', label: 'Rename' }] : []),
  ];
  if (own?.trash) {
    if (entries.length > 0) entries.push({ separator: true });
    entries.push({ id: 'delete', label: 'Delete…', destructive: true });
  }
  if (entries.length === 0) return null;
  const more = iconBtn({ icon: 'more', label: `Actions for ${title}`, size: 'sm', onClick: () => undefined });
  const path = (): string => itemFolderPath(store.getState().designs.data?.root ?? '', slug);
  attachMenu(
    more,
    () => entries,
    (id) => {
      if (id === 'reveal') void revealFolder(path());
      else if (id === 'path') void copyFolderPath(path());
      else if (own && id === 'rename') renameDialog(own.context.host, { slug, title }, own.type);
      else if (own && id === 'delete') confirmDelete(own.context, { slug, title }, own.type);
    },
  );
  return more;
};

/** The rail row's thumbnail slot for an item with no picture: the type's mark, so the rows keep one column. */
const railThumb = (mark: string): HTMLElement => h('span', { class: 'dc-thumb dc-rail-mark-thumb', 'aria-hidden': 'true' }, markIcon(mark, 18));

/** The mark on its tone plate, named for sighted users by the tooltip and for everyone by the item's accessible name. */
export const typePlate = (mark: string, typeName: string, size = 16): HTMLElement => h('span', { class: 'dc-type-plate', title: typeName, 'data-mark': mark }, markIcon(mark, size));

const timeOf = (iso: string): string => relativeTime(iso, Date.now(), host.snapshot()?.locale ?? 'en');

export const mountUnknownItem = (artifact: UnknownArtifactSummary, variant: ItemVariant): HTMLElement => {
  const title = artifact.title ?? artifact.slug;
  const typeName = unknownTypeName(artifact);
  const sentence = unknownSentence(artifact.reason);
  const aria = unknownAriaLabel(artifact);
  const more = itemMenu(artifact.slug, title);
  const plate = typePlate('unknown', typeName);
  const updated = timeOf(artifact.updated);
  if (variant === 'card') {
    more?.classList.add('dc-card-more');
    const main = h(
      'div',
      { class: 'dc-card-main', 'data-static': 'true', role: 'group', 'aria-label': aria },
      h('span', { class: 'dc-card-thumb dc-unknown-thumb' }, h('span', { class: 'dc-unknown-mark' }, markIcon('unknown', 28)), plate),
      h(
        'span',
        { class: 'dc-card-body' },
        h('span', { class: 'dc-card-title', title }, title),
        h('span', { class: 'dc-unknown-line' }, sentence),
        h('span', { class: 'dc-card-meta' }, h('span', { class: 'dc-muted' }, updated === '' ? typeName : `${typeName} · Updated ${updated}`)),
      ),
    );
    return h('li', { class: 'dc-card dc-unknown-card', 'data-slug': artifact.slug, 'data-kind': 'unknown' }, main, more);
  }
  if (variant === 'list') {
    return h(
      'li',
      { class: 'dc-row dc-list-row dc-unknown-row', 'data-slug': artifact.slug, 'data-kind': 'unknown', role: 'group', 'aria-label': aria },
      h('span', { class: 'dc-row-thumb' }, h('span', { class: 'dc-unknown-thumb dc-unknown-thumb-row' }, markIcon('unknown', 20))),
      h('span', { class: 'dc-row-name' }, h('span', { class: 'dc-row-title', title }, title), h('span', { class: 'dc-row-sub' }, sentence)),
      h('span', { class: 'dc-row-type' }, plate, h('span', { class: 'dc-row-type-name' }, typeName)),
      h('span', { class: 'dc-row-system' }),
      h('span', { class: 'dc-row-in' }),
      h('span', { class: 'dc-row-when' }, updated),
      more ?? h('span'),
    );
  }
  // The rail: the mark before the title, the sentence as the second line (none in Titles, where it is the tooltip).
  const text = h('span', { class: 'dc-row-text' }, h('span', { class: 'dc-row-title' }, plate, h('span', { class: 'dc-row-title-text' }, title)), variant === 'titles' ? null : h('span', { class: 'dc-row-meta dc-unknown-line' }, sentence));
  const main = h('div', { class: variant === 'titles' ? 'dc-row-main dc-row-main-title' : 'dc-row-main', 'data-static': 'true', role: 'group', 'aria-label': aria, title: `${title}\n${sentence}` }, variant === 'titles' ? null : railThumb('unknown'), text);
  return h('li', { class: `dc-row dc-unknown-row${variant === 'titles' ? ' dc-row-titles' : ''}`, 'data-slug': artifact.slug, 'data-kind': 'unknown' }, main, more);
};

const asksForPicture = ({ type, thumb }: KnownArtifactSummary): boolean =>
  thumb.state === 'ready' ? thumb.key !== null : thumb.state === 'pending' && artifactTypeOf(type)?.capabilities.thumbnail === 'render-trusted';

/**
 * A known type's picture (a whiteboard's `.chamber/thumb.png`, through the thumbnail route) over its mark, once the
 * service has one. Until then, and when it fails, the mark stays: a library row never waits on a picture. A picture
 * still `pending` is asked for too, because asking is what has a board nothing has changed yet drawn.
 */
const withPicture = (holder: HTMLElement, artifact: KnownArtifactSummary): HTMLElement => {
  if (artifact.pending || !asksForPicture(artifact)) return holder;
  holder.dataset.picture = 'loading';
  client.thumbnail(artifact.slug, artifact.thumb.key).then(
    (answer) => {
      if (answer.state !== 'ready' || !answer.png) {
        delete holder.dataset.picture;
        return;
      }
      const img = h('img', { class: 'dc-item-picture', alt: '', draggable: 'false', src: `data:image/png;base64,${answer.png}` });
      img.addEventListener('load', () => void (holder.dataset.picture = 'ready'), { once: true });
      img.addEventListener('error', () => {
        img.remove();
        delete holder.dataset.picture;
      }, { once: true });
      holder.append(img);
    },
    () => void delete holder.dataset.picture,
  );
  return holder;
};

/**
 * A known type's item (Data, Whiteboard once they ship): its mark, title, type and time, and a press that opens it
 * through the registry. A type this build does not ship reads as an unknown card.
 */
export const mountArtifactItem = (artifact: KnownArtifactSummary, variant: ItemVariant, onOpen: (slug: string) => void, actions: ActionContext): HTMLElement => {
  const spec = artifactTypeOf(artifact.type);
  if (spec === undefined || !spec.shipped) return mountUnknownItem({ slug: artifact.slug, type: 'unknown', declared: artifact.type, title: artifact.title, reason: 'newer', updated: artifact.updated }, variant);
  const updated = timeOf(artifact.updated);
  const aria = `${artifact.title}, ${spec.name.one.toLowerCase()}${updated === '' ? '' : `, updated ${updated}`}`;
  const plate = typePlate(spec.mark, spec.name.one);
  const more = itemMenu(artifact.slug, artifact.title, { type: spec.name.one.toLowerCase(), rename: spec.capabilities.rename, trash: spec.capabilities.trash, context: actions });
  if (variant === 'card') {
    more?.classList.add('dc-card-more');
    const main = h(
      'button',
      { type: 'button', class: 'dc-card-main', 'aria-label': aria },
      withPicture(h('span', { class: 'dc-card-thumb dc-unknown-thumb' }, h('span', { class: 'dc-unknown-mark' }, markIcon(spec.mark, 28)), plate), artifact),
      h('span', { class: 'dc-card-body' }, h('span', { class: 'dc-card-title' }, artifact.title), h('span', { class: 'dc-card-meta' }, h('span', { class: 'dc-muted' }, updated === '' ? spec.name.one : `${spec.name.one} · Updated ${updated}`))),
    );
    main.addEventListener('click', () => onOpen(artifact.slug));
    return h('li', { class: 'dc-card', 'data-slug': artifact.slug, 'data-kind': artifact.type }, main, more);
  }
  if (variant === 'list') {
    const hit = h('button', { type: 'button', class: 'dc-row-hit', 'aria-label': aria });
    hit.addEventListener('click', () => onOpen(artifact.slug));
    return h(
      'li',
      { class: 'dc-row dc-list-row', 'data-slug': artifact.slug, 'data-kind': artifact.type },
      hit,
      h('span', { class: 'dc-row-thumb' }, withPicture(h('span', { class: 'dc-unknown-thumb dc-unknown-thumb-row' }, markIcon(spec.mark, 20)), artifact)),
      h('span', { class: 'dc-row-name' }, h('span', { class: 'dc-row-title' }, artifact.title)),
      h('span', { class: 'dc-row-type' }, plate, h('span', { class: 'dc-row-type-name' }, spec.name.one)),
      h('span', { class: 'dc-row-system' }),
      h('span', { class: 'dc-row-in' }),
      h('span', { class: 'dc-row-when' }, updated),
      more ?? h('span'),
    );
  }
  const main = h(
    'button',
    { type: 'button', class: variant === 'titles' ? 'dc-row-main dc-row-main-title' : 'dc-row-main', 'aria-label': aria, title: `${artifact.title}\n${spec.name.one}` },
    variant === 'titles' ? null : withPicture(railThumb(spec.mark), artifact),
    h('span', { class: 'dc-row-text' }, h('span', { class: 'dc-row-title' }, plate, h('span', { class: 'dc-row-title-text' }, artifact.title)), variant === 'titles' ? null : h('span', { class: 'dc-row-meta' }, updated === '' ? spec.name.one : `${spec.name.one} · Updated ${updated}`)),
  );
  main.addEventListener('click', () => onOpen(artifact.slug));
  return h('li', { class: `dc-row${variant === 'titles' ? ' dc-row-titles' : ''}`, 'data-slug': artifact.slug, 'data-kind': artifact.type }, main, more);
};
