/**
 * @module
 * The kit amendments for Home's boards, chips and start row (design 4.2.1 and 4.2.4, #1722, #1732),
 * kept apart from `kitAmendments.ts` so that file stays under the size a file may hold. The sheet
 * in `kitAmendments.ts` lists each of these.
 */

/**
 * The motion of Home's boards when the list changes (design 4.2.1 and 4.2.4, #1722, #1732): a board
 * added scales in from `scale-menu-enter` and fades in over `duration-base` on `ease-out-strong`; a
 * board removed fades out over `duration-swap` on `ease-exit`, held in its place and taking no press
 * (`data-leaving`, the page marks it `inert`). Under reduced motion an added board fades in over
 * `duration-fast` and a removed one is gone at once (the page holds none). The marks sit on the
 * board's wrapper, which is not a kit part, so the kit's reduced forms leave them alone.
 */
export const HOME_MOTION_CSS: string = [
  "@keyframes nui-board-added { from { opacity: 0; transform: scale(var(--scale-menu-enter)); } }",
  "@keyframes nui-board-added-fade { from { opacity: 0; } }",
  "@keyframes nui-board-leave { to { opacity: 0; } }",
  ":root:not([data-reduced-motion]) [data-added] { animation: nui-board-added var(--duration-base) var(--ease-out-strong) backwards; }",
  ":root:not([data-reduced-motion]) [data-leaving] { animation: nui-board-leave var(--duration-swap) var(--ease-exit) forwards; pointer-events: none; }",
  ":root[data-reduced-motion] [data-added] { animation: nui-board-added-fade var(--duration-fast) var(--ease-standard) backwards; }",
  // Grid and List: the boards of the view changed to fade in over duration-swap (design 4.2.4), a
  // fade alone since the wrapper is as tall as the whole list; under reduced motion the swap is
  // plain. The page clears the mark when the fade ends (`onAnimationEnd`).
  "@keyframes nui-home-swap { from { opacity: 0; } }",
  ":root:not([data-reduced-motion]) [data-home-swap] { animation: nui-home-swap var(--duration-swap) var(--ease-standard) backwards; }",
].join("\n");

/**
 * Home's chips (design 4.2.4, #1732): the Sort Select and the Starred only toggle are chips, each
 * `control-md` tall with `radius-full`, `text-small` at weight 500 and a `border` edge, so the two
 * read as one family beside the Grid and List toggle. The Select keeps its own chevron.
 */
export const HOME_CHIPS_CSS: string = [
  ".nui-select.nui-home-chip { border-radius: var(--radius-full); box-shadow: none; font-size: var(--text-small-size); line-height: var(--text-small-line); font-weight: 500; }",
  ".nui-button.nui-home-chip { font-size: var(--text-small-size); line-height: var(--text-small-line); font-weight: 500; }",
  // The Sort list is as wide as its words need, never cut to the chip's width ("Last ope...").
  ".nui-select__root:has(> .nui-home-chip) > .nui-select__list { inset-inline-end: auto; min-inline-size: 100%; inline-size: max-content; }",
].join("\n");

/**
 * The start row fades at an end that has more cards past it (design 4.2.4, #1732): over `space-8`
 * at the end, at the start, or at both, by a mask on the row (only its alpha counts), so what lies under the fade is the
 * page itself in either theme. A row that fits has no mark and so no fade.
 */
export const HOME_START_CSS: string = [
  "[data-start-row] { scroll-behavior: smooth; scroll-padding-inline: var(--space-8); }",
  ":root[data-reduced-motion] [data-start-row] { scroll-behavior: auto; }",
  ":root[data-reduced-motion] [data-start-arrows] { transition: none; }",
  "[data-start-row][data-more-after]:not([data-more-before]) { mask-image: linear-gradient(to right, black calc(100% - var(--space-8)), transparent); }",
  "[data-start-row][data-more-before]:not([data-more-after]) { mask-image: linear-gradient(to right, transparent, black var(--space-8)); }",
  "[data-start-row][data-more-before][data-more-after] { mask-image: linear-gradient(to right, transparent, black var(--space-8), black calc(100% - var(--space-8)), transparent); }",
  // Under right-to-left writing the row starts at the right, so each fade is drawn the other way
  // (a gradient has no logical direction of its own).
  "[data-start-row]:dir(rtl)[data-more-after]:not([data-more-before]) { mask-image: linear-gradient(to left, black calc(100% - var(--space-8)), transparent); }",
  "[data-start-row]:dir(rtl)[data-more-before]:not([data-more-after]) { mask-image: linear-gradient(to left, transparent, black var(--space-8)); }",
  "[data-start-row]:dir(rtl)[data-more-before][data-more-after] { mask-image: linear-gradient(to left, transparent, black var(--space-8), black calc(100% - var(--space-8)), transparent); }",
].join("\n");

/**
 * Home's board and starter cards while held (design specification 2.1.12, #3503): the card dips to
 * `scale-pressed` and fills `accent-pressed`, so a press reads as one step past hover (a stronger
 * edge and a lift). The card is held while the pointer holds it or its title link, or while Enter
 * or Space holds that link (`data-key-press`). Reduced motion keeps the fill and drops the scale.
 * A starter's name wraps, even inside one long word, since a control's label is never cut short:
 * its full name stays the tooltip. The page's title button (the project's name, which renames it)
 * presses to `accent-on-ground-pressed`, one step past its hover.
 */
export const HOME_CARDS_CSS: string = [
  ':root .nui-board-card:is(:active, [data-key-press="true"], :has(.nui-board-card__link:is(:active, [data-key-press="true"]))) { background: var(--accent-pressed); scale: var(--scale-pressed); box-shadow: none; }',
  ':root[data-reduced-motion] .nui-board-card:is(:active, [data-key-press="true"], :has(.nui-board-card__link:is(:active, [data-key-press="true"]))) { scale: none; }',
  ':root .nui-page__title-button:is(:active, [data-key-press="true"]) { background: var(--accent-on-ground-pressed); box-shadow: 0 0 0 var(--space-1) var(--accent-on-ground-pressed); }',
  '.nui-board-card[data-variant="starter"] .nui-board-card__starter-name { overflow: visible; text-overflow: clip; white-space: normal; overflow-wrap: anywhere; }',
].join("\n");

/**
 * A board card or a start card held down gives under the press: it scales to `scale-pressed` over
 * `duration-fast` on `ease-standard` and takes the strong edge its hover has (design 4.2.4, #3461).
 * A held Enter or Space presses as the pointer does, through the `data-key-press` mark. Under
 * reduced motion the scale is dropped and the strong edge stays.
 */
export const HOME_CARD_PRESS_CSS: string = [
  ":root:not([data-reduced-motion]) .nui-board-card { transition: scale var(--duration-fast) var(--ease-standard); }",
  ':root:not([data-reduced-motion]) .nui-board-card:is(:has(.nui-board-card__link:is(:active, [data-key-press="true"])), :is(:active, [data-key-press="true"])) { scale: var(--scale-pressed); }',
  ':root .nui-board-card:is(:has(.nui-board-card__link:is(:active, [data-key-press="true"])), :is(:active, [data-key-press="true"])) { border-color: var(--border-strong); }',
].join("\n");
