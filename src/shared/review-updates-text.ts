// Review updates sentences (documentation/specs/phase-4-library-and-canvas-technical.md §L A5, §M, §N): what the
// service answers and the fake service mirrors, so the sheet shows one wording whichever answers it. Pure text.

/** How long the batch Undo lasts (the Undo toast's tooltip, §N). */
export const REVIEW_UNDO_TOOLTIP = 'Undo lasts 30 minutes or until Design Chamber restarts.';

/** A draft design system cannot be linked, updated to or picked (link, drift and Review updates all say it). */
export const linkDraftMessage = (name: string): string => `${name} is a draft, so it can't be used for designs yet.`;

// Whole-request answers (an `ApiErrorBody` message).
export const REVIEW_PLAN_STALE_MESSAGE = 'This list is out of date. Open Review updates again.';
export const REVIEW_ROOT_CHANGED_MESSAGE = 'Your Designs folder changed. Nothing was changed.';
export const REVIEW_UNDO_GONE_MESSAGE = `This update can't be undone any more. ${REVIEW_UNDO_TOOLTIP}`;
export const reviewSystemMovedMessage = (name: string): string => `${name} changed since you opened this list. Nothing was changed.`;

// Per design (`ReviewUpdateResult.reason` of a skipped design).
export const REVIEW_ROOT_CHANGED_REASON = 'Your Designs folder changed.';
export const reviewChangedReason = (title: string): string => `${title} changed while you were reviewing.`;
export const reviewUpToDateReason = (title: string): string => `${title} is already up to date.`;
export const reviewNotListedReason = (slug: string): string => `${slug} wasn't in the list you reviewed.`;
export const reviewFailedReason = (title: string): string => `Design Chamber couldn't update ${title}. Nothing in it was changed.`;
export const reviewDesignGoneReason = (title: string): string => `${title} is no longer in your Designs folder.`;
export const reviewUndoChangedReason = (title: string): string => `${title} changed after the update, so it was left as it is.`;
export const reviewUndoFailedReason = (title: string): string => `Design Chamber couldn't undo the update of ${title}.`;
