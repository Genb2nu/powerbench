// Which designer cards to click for "Collapse all" / "Expand all" (pure, tested).
//
// The classic designer (new designer turned off) draws each step as a wide card whose
// header toggles it open and shut and reports that in aria-expanded. Other things on the
// page carry aria-expanded too (menus, dropdowns, the toolbar's "..."), but those are small.
// So a card is a wide element with aria-expanded outside any toolbar, menu or dialog.

export type FoldCandidate = { expanded: boolean; width: number; excluded: boolean; depth: number };

/** Narrower than this is a button or dropdown, not a step card (classic cards are ~600-750 px). */
export const MIN_CARD_WIDTH = 280;

export function isCard(c: FoldCandidate): boolean {
  return !c.excluded && c.width >= MIN_CARD_WIDTH;
}

/**
 * The cards to click to reach `open` (true: expand all). Collapsing goes innermost first,
 * so a scope isn't shut before the steps inside it; expanding goes outermost first.
 */
export function toClick<T extends FoldCandidate>(items: T[], open: boolean): T[] {
  const cards = items.filter((c) => isCard(c) && c.expanded !== open);
  return cards.sort((a, b) => (open ? a.depth - b.depth : b.depth - a.depth));
}

/** What the button should offer next: collapse if any card is open, else expand. */
export function nextAction(items: FoldCandidate[]): "collapse" | "expand" | null {
  const cards = items.filter(isCard);
  if (!cards.length) return null;
  return cards.some((c) => c.expanded) ? "collapse" : "expand";
}
