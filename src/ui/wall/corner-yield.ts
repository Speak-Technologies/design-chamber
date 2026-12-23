// In a short wall a selection's toolbar has nowhere to go but over the corner with the Map and Ask buttons: whichever it
// would cover steps aside while it is there. Call after placing or hiding a bar.

export const yieldCorner = (bar: HTMLElement): void => {
  const column = bar.closest('.dc-wall-col');
  if (column === null) return;
  const bars = [...column.querySelectorAll<HTMLElement>('.dc-arrange-bar:not([hidden])')].map((el) => el.getBoundingClientRect());
  for (const corner of column.querySelectorAll<HTMLElement>('.dc-minimap, .dc-ask-launch')) {
    const at = corner.getBoundingClientRect();
    corner.style.visibility = bars.some((one) => at.left < one.right && at.right > one.left && at.top < one.bottom && at.bottom > one.top) ? 'hidden' : '';
  }
};
