/**
 * @module
 * The style of the return pill part (`returnPill.tsx`), every value a kit token, in the kit
 * amendments sheet (ADR-0410, ADR-0686). The pill itself is the kit's `Banner`.
 */

/**
 * The pill (#4328) is as wide as its words, never wider than its place, and its count's digits keep
 * their width.
 */
export const RETURN_PILL_CSS = [
  ":root .nui-return-pill { width: fit-content; max-width: 100%; font-variant-numeric: tabular-nums; }",
].join("\n");
