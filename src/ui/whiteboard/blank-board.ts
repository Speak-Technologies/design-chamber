// New ▾ → Blank whiteboard: one press makes an empty board and opens it, with no dialog and no chat. The service makes
// the folder (`POST /artifacts`, the same scaffold an agent's board starts from); no `sessionId` goes with it, so the
// board links to a chat only when something is sent from it.

import { toast } from '../components/actions.ts';
import { errorText } from '../components/dom.ts';
import { client, host, store } from '../guest.ts';
import { blankBoardTitle } from '../model/new-model.ts';

/** One at a time: a double click makes one board. */
let making = false;

/** `onMade` gets the new board's slug. A refusal says why in a toast and changes nothing. */
export const makeBlankBoard = async (onMade: (slug: string) => void): Promise<void> => {
  if (making) return;
  making = true;
  try {
    const title = blankBoardTitle((store.getState().designs.data?.artifacts ?? []).map((item) => item.title));
    const { slug } = await client.call('POST /artifacts', { body: { type: 'whiteboard', title, brief: '', projectDirectory: host.snapshot()?.directory ?? null } });
    onMade(slug);
  } catch (error) {
    toast('error', `Couldn’t make the whiteboard. ${errorText(error)}`);
  } finally {
    making = false;
  }
};
