// The two places a chat block touches the outside world, kept out of the DOM code so tests can count
// every call (documentation/specs/phase-1-5-sdk-2-7.md §U7.2, §U8.2):
// - `readCard`: the card's reads on mount. Reads only; nothing with a side effect runs before a click.
// - `createPicker`: the one answer a DirectionPick gives, only from a pick, only once.

import type { ChecksSummary, DesignDetailResponse, KnownArtifactSummary, UnknownArtifactSummary } from '../../shared/api.ts';
import type { SystemDetail } from '../../shared/types.ts';
import { isServiceError, type ServiceClient, type ServiceErrorCode } from '../../guest/service-client.ts';
import { errorText } from '../components/dom.ts';
import type { DirectionOption } from '../model/block-args.ts';
import { answeredOption, answerText, type CardError, type PickerState } from '../model/block-view-model.ts';

export type CardClient = Pick<ServiceClient, 'call'>;

export type CardRead =
  | { state: 'ready'; detail: DesignDetailResponse; checks: ChecksSummary | null }
  /** An item of another type (a whiteboard, a data page): its library entry. */
  | { state: 'item'; item: KnownArtifactSummary; checks: ChecksSummary | null }
  /** An item this build can't open: a newer type, or a type file it can't read. */
  | { state: 'unknown'; item: UnknownArtifactSummary }
  | { state: 'system'; system: Pick<SystemDetail, 'id' | 'name' | 'status' | 'revision' | 'components'> }
  /** The folder is no longer in the designs root. */
  | { state: 'gone' }
  | ({ state: 'error' } & CardError);

/** No answer came at all. Anything else the service said itself, and its sentence is the useful one. */
const NO_ANSWER: ReadonlySet<ServiceErrorCode> = new Set<ServiceErrorCode>(['NO_SERVICE', 'SERVICE_FAILED', 'HOST_TIMEOUT', 'REQUEST_FAILED', 'HOST_UNAVAILABLE']);

const errorRead = (error: unknown): CardRead => {
  if (isServiceError(error, 'DISABLED')) return { state: 'error', reason: 'paused', message: '' };
  if (isServiceError(error) && NO_ANSWER.has(error.code)) return { state: 'error', reason: 'down', message: '' };
  return { state: 'error', reason: 'problem', message: errorText(error) };
};

/**
 * What the agent's `slug` names, with its checks read in parallel (a checks read that fails only hides the badge).
 * The design route answers for a canvas or page and refuses any other item with `conflict`; such an item is read from
 * the library list, as the rail does. A name no design has may be a design system's id.
 */
export const readCard = async (client: CardClient, slug: string): Promise<CardRead> => {
  const checks = client.call('GET /designs/:slug/checks', { params: { slug } }).then(
    (answer): ChecksSummary => ({ counts: answer.counts, render: { state: answer.render.state }, canRun: answer.canRun, browser: answer.browser }),
    () => null,
  );
  try {
    const detail = await client.call('GET /designs/:slug', { params: { slug } });
    return { state: 'ready', detail, checks: await checks };
  } catch (error) {
    try {
      if (isServiceError(error, 'conflict')) return await readItem(client, slug, checks);
      if (isServiceError(error, 'not-found')) return await readSystem(client, slug);
      return errorRead(error);
    } catch (second) {
      return errorRead(second);
    }
  }
};

const readItem = async (client: CardClient, slug: string, checks: Promise<ChecksSummary | null>): Promise<CardRead> => {
  const item = (await client.call('GET /designs')).artifacts?.find((entry) => entry.slug === slug);
  if (item === undefined) return { state: 'gone' };
  return item.type === 'unknown' ? { state: 'unknown', item } : { state: 'item', item, checks: await checks };
};

const readSystem = async (client: CardClient, id: string): Promise<CardRead> => {
  try {
    return { state: 'system', system: await client.call('GET /systems/:id', { params: { id } }) };
  } catch (error) {
    // No system of that name, or a name a system can't have.
    if (isServiceError(error, 'not-found') || isServiceError(error, 'bad-slug')) return { state: 'gone' };
    throw error;
  }
};

export type PickOutcome = 'sent' | 'ignored' | { error: unknown };

export type Picker = {
  state(): PickerState;
  /**
   * Answers with tile `index`. Must be called from the click itself: the host refuses an answer
   * without a user activation, so nothing is awaited before `answer` is called.
   */
  pick(index: number): Promise<PickOutcome>;
  /** The answer the host replays (`onBlock`, also after a reload). */
  restore(answered: string | null): void;
};

export const createPicker = (answer: (text: string) => Promise<void>, options: readonly DirectionOption[], onChange: (state: PickerState) => void): Picker => {
  let current: PickerState = { phase: 'open', picked: null, sending: null };
  // Read through a function: `restore` can change the phase while an answer is on its way.
  const phase = (): PickerState['phase'] => current.phase;
  const set = (next: PickerState): void => {
    current = next;
    onChange(next);
  };
  return {
    state: () => current,
    pick: async (index) => {
      const option = options[index];
      if (current.phase !== 'open' || option === undefined) return 'ignored';
      const sent = answer(answerText(option));
      set({ phase: 'sending', picked: null, sending: index });
      try {
        await sent;
      } catch (error) {
        // A replay may already have marked the block answered (another window, a note); keep that.
        if (phase() === 'sending') set({ phase: 'open', picked: null, sending: null });
        return { error };
      }
      if (phase() === 'sending') set({ phase: 'answered', picked: index, sending: null });
      return 'sent';
    },
    restore: (answered) => {
      const marked = answeredOption(answered, options.length);
      if (marked === null) return;
      set({ phase: 'answered', picked: marked === 'note' ? null : marked, sending: null });
    },
  };
};
