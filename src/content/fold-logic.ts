// Which designer cards to click for "Collapse all" / "Expand all" (pure, tested).
//
// The classic designer (new designer turned off) draws each step as a wide card whose
// header toggles it open and shut and reports that in aria-expanded. Other things on the
// page carry aria-expanded too (menus, dropdowns, the toolbar's "..."), but those are small.
// So a card is a wide element with aria-expanded outside any toolbar, menu or dialog.

export type FoldCandidate = {
  expanded: boolean;
  width: number;
  /** Height of the element itself: a card header is one row, an open input box or panel is not. */
  height?: number;
  /** The element's role attribute, and whether it is a <button>. */
  role?: string | null;
  button?: boolean;
  excluded: boolean;
  depth: number;
};

/** Narrower than this is a button or dropdown, not a step card (classic cards are ~600-750 px). */
export const MIN_CARD_WIDTH = 280;

/** A header is one row tall; taller is an open panel or a field, not something to click. */
export const MAX_HEADER_HEIGHT = 90;

/** Roles of things inside an open card that also say aria-expanded: fields, pickers, menus. */
const NOT_CARD_ROLES = new Set(["combobox", "textbox", "searchbox", "listbox", "option", "menuitem", "tab", "treeitem", "gridcell", "row"]);

export function isCard(c: FoldCandidate): boolean {
  if (c.excluded || c.width < MIN_CARD_WIDTH) return false;
  if (c.height !== undefined && (c.height < 20 || c.height > MAX_HEADER_HEIGHT)) return false;
  if (c.role && NOT_CARD_ROLES.has(c.role.toLowerCase())) return false;
  // Card headers are a button, an element acting as one, or a plain element with no role.
  return !c.role || c.role.toLowerCase() === "button" || !!c.button;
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
