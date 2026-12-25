/**
 * @module
 * The style of the place mark part (`placeMark.tsx`), every value a kit token. It sits in the kit
 * amendments sheet (`KIT_AMENDMENTS_CSS`) with the other made parts' styles (ADR-0410, ADR-0686).
 */

/**
 * A dashed line on the edge of the place it fills, in `muted-foreground`: `border-strong` is too
 * faint on the board for a line that carries meaning. A border, so forced colors keep it. It fades
 * in and out over `duration-fast` and never moves, so reduced motion keeps the same fade.
 */
export const PLACE_MARK_CSS: string = [
  ":root .nui-place-mark { position: absolute; inset: 0; box-sizing: border-box; pointer-events: none; border: var(--stroke-emphasis) dashed var(--muted-foreground); border-radius: var(--radius-sm); animation: nui-flyout-fade var(--duration-fast) var(--ease-standard) both; }",
  "@keyframes nui-place-mark-leave { to { opacity: 0; } }",
  ":root .nui-place-mark[data-leaving] { animation: nui-place-mark-leave var(--duration-fast) var(--ease-exit) forwards; }",
].join("\n");
