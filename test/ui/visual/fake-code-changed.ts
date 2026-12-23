// Visual harness only: `GET /systems/:id/code-changed` (Phase 4 A6). Every system answers "no change" until a scenario
// says otherwise, so the other scenarios' rows keep the badges they were written for. The real compare (the recorded
// source files' hashes, inside the scan bounds) is the service's; this answers the same shape.

import type { CodeChangedResponse } from '../../../src/shared/api.ts';

export type FakeCodeChanged = {
  handlers: { 'GET /systems/:id/code-changed': (req: { params: Record<string, string> }) => CodeChangedResponse };
  hooks: {
    /** What a system answers from now on; `null` goes back to "no change". */
    set: (id: string, answer: CodeChangedResponse | null) => void;
    /** The systems that were asked about, in order, for a scenario that counts requests. */
    asked: () => string[];
  };
};

export const createFakeCodeChanged = (): FakeCodeChanged => {
  const answers = new Map<string, CodeChangedResponse>();
  const log: string[] = [];
  return {
    handlers: {
      'GET /systems/:id/code-changed': ({ params }) => {
        const id = params.id ?? '';
        log.push(id);
        return answers.get(id) ?? { changed: false, project: null, files: 0 };
      },
    },
    hooks: {
      set: (id, answer) => void (answer === null ? answers.delete(id) : answers.set(id, answer)),
      asked: () => [...log],
    },
  };
};
