// New dialog → Create blank: makes an empty board with no chat. The service makes the folder (`POST /artifacts`, the
// same scaffold an agent's board starts from); no `sessionId` goes with it, so the board links to a chat only when
// something is sent from it.

import { client, host, store } from '../guest.ts';
import { blankBoardTitle } from '../model/new-model.ts';
import { noteMadeType } from '../types/made-types.ts';

/** Answers the new board's slug. A refusal throws the service's sentence and changes nothing. */
export const makeBlankBoard = async (): Promise<string> => {
  const title = blankBoardTitle((store.getState().designs.data?.artifacts ?? []).map((item) => item.title));
  const { slug } = await client.call('POST /artifacts', { body: { type: 'whiteboard', title, brief: '', projectDirectory: host.snapshot()?.directory ?? null } });
  noteMadeType(slug, 'whiteboard');
  return slug;
};
