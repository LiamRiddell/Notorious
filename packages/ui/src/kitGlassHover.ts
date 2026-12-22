/**
 * @module
 * The hover of a glass button (#3687).
 */

/**
 * A glass button shows its hover (#3687). The kit's `glass-strong` is an alias of `glass`, so its
 * own hover rule changed nothing and a glass button looked the same under the pointer as at rest
 * (the Home start row's arrows). The pointer mixes the accent into the glass, as the avatar stack's
 * glass does, so it shows in both themes. A held button is left to the kit's pressed fill, which this
 * rule would otherwise out-rank by specificity.
 */
export const GLASS_HOVER_CSS: string = [
  ':root .nui-button[data-variant="glass"]:hover:not(:disabled, [aria-disabled="true"], :active, [data-key-press="true"]) { --nui-button-bg: color-mix(in srgb, var(--accent) 70%, var(--glass-strong)); }',
].join("\n");
