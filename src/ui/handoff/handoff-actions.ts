// What the Hand off sheet, its notice and the viewer's handoff line do on a click: open the coding chat, copy the
// prompt, show the bundle. Each one says how it went; none rejects.

import { HOST_CLIPBOARD_MAX } from '../../shared/limits.ts';
import { askAgent, guestHost, host } from '../guest.ts';
import { reveal, toast } from '../components/actions.ts';
import { errorText } from '../components/dom.ts';
import { askRequestToast } from '../model/ask-bar-model.ts';
import { HANDOFF_COPY } from '../model/handoff-model.ts';

/** Opens the coding chat. It closes the full-screen page (F12), so only ever from the user's click. */
export const openCodingChat = async (sessionId: string): Promise<void> => {
  try {
    await guestHost.client.openSession(sessionId);
  } catch (error) {
    toast('error', `Couldn’t open the coding chat. ${errorText(error)}`);
  }
};

/** Copies the prompt the user has now (edited or not). */
export const copyPrompt = async (text: string): Promise<void> => {
  const value = text.trim();
  if (value === '') return toast('info', HANDOFF_COPY.promptEmptyCopy);
  if (value.length > HOST_CLIPBOARD_MAX) return toast('error', HANDOFF_COPY.copyFailed);
  if (await host.writeClipboard(value)) toast('success', HANDOFF_COPY.copied);
  else toast('error', HANDOFF_COPY.copyFailed);
};

/** The bundle folder or the ZIP, in the computer's file manager. */
export const showBundle = (path: string): void => void reveal(path);

/** "Ask the agent to fix" for the checks warning: the same request the Checks badge sends. */
export const askToFixChecks = async (slug: string): Promise<void> => {
  try {
    const said = askRequestToast(await askAgent(slug, 'checks'));
    if (said !== null) toast('success', said);
  } catch (error) {
    toast('error', `Couldn’t ask the agent. ${errorText(error)}`);
  }
};
