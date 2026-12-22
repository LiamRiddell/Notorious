/**
 * @module
 * Where the keyboard is when the find bar goes away. A bar taken out of the page with the keyboard
 * inside it leaves the keyboard on nothing, so the bar gives it back to the board first.
 */

/**
 * Whether `active`, the element that holds the keyboard, is inside `panel`.
 *
 * @param panel The bar's element, or null when it is not drawn.
 * @param active The element that holds the keyboard now, or null when none does.
 */
export function holdsKeyboard(
  panel: { readonly contains: (other: never) => boolean } | null,
  active: unknown,
): boolean {
  if (panel === null || typeof active !== "object" || active === null) return false;
  const contains: unknown = Reflect.get(panel, "contains");
  return typeof contains === "function" && Reflect.apply(contains, panel, [active]) === true;
}
