// A data page with no project can't ask the agent to refresh it: the refresh chat runs in the page's project
// (documentation/specs/phase-5-data-plan.md §5.3). The service answers with this sentence, and the source's card
// knows it by the sentence and offers Link to a project… beside it.
//
// An approval of a query names the project it runs in. The card knows by these sentences too that it is the project
// that needs a new approval, not the words of the query.

export const NO_PROJECT_SENTENCE = "This data page isn't linked to a project, so the agent can't refresh it. Link it to a project, then try again.";

export const PROJECT_CHANGED_SENTENCE = "This page's project changed since you approved this query. Approve it again to refresh.";
export const PROJECT_UNSIGNED_SENTENCE = "This query was approved before approvals named the page's project. Approve it again to refresh.";
/** A decision that was made for another project than the page has now. */
export const PROJECT_MOVED = "This page's project changed while you were reviewing it. Review it again.";
