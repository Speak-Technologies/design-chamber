// A data page with no project can't ask the agent to refresh it: the refresh chat runs in the page's project
// (documentation/specs/phase-5-data-plan.md §5.3). The service answers with this sentence, and the source's card
// knows it by the sentence and offers Link to a project… beside it.

export const NO_PROJECT_SENTENCE = "This data page isn't linked to a project, so the agent can't refresh it. Link it to a project, then try again.";
