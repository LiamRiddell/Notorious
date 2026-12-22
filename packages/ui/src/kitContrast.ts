/**
 * @module
 * The kit's colors under More contrast (design specification 4.20.1, #2964). While the page's
 * root carries `data-more-contrast` (the contrast policy sets it for the setting and for the
 * system's own request), the borders, the secondary and subtle text and the focus rings take their
 * `-more` tokens in both themes, which hold at least 3.2:1 for an edge, 6.5:1 for text and 4.4:1 for a
 * ring against every ground the app draws on (tokens.md). The kit and the page read `--border`,
 * `--input`, `--border-strong`, `--muted-foreground`, `--subtle-foreground` and `--ring`, so one rule
 * on the root steps up every surface at once. Where the kit pairs two of those tokens to mark two
 * states, or paints a ground with an edge token for text or a knob, the pair is kept apart by the
 * rules below and the pairs are held by `kitContrast.test.ts`. The rules stand aside under Windows
 * high contrast (`forced-colors: active`), where the system's own colors draw every edge, text and
 * ring and nothing here overrides them.
 */

/**
 * What More contrast takes in place of each token, as `[token, replacement]`.
 */
export const MORE_CONTRAST_TOKENS: readonly (readonly [string, string])[] = Object.freeze([
  ["--muted-foreground", "var(--muted-foreground-more)"],
  ["--subtle-foreground", "var(--muted-foreground-more)"],
  ["--border", "var(--border-more)"],
  ["--input", "var(--border-more)"],
  ["--border-strong", "var(--border-strong-more)"],
  ["--ring", "var(--ring-more)"],
  ["--sidebar-ring", "var(--ring-more)"],
]);

/**
 * The fills that took `--input` or `--border-strong` as a ground for text or a glyph (the active
 * pill of a segmented control and of tabs, the thumb under it, a title bar tab's hovered close)
 * keep a quiet ground, since the stepped up tokens are edges: light text on `border-more` in the
 * dark theme is 3.9:1, not the 4.5:1 text holds. They take `accent-pressed`, one step above the
 * ground they were on.
 */
export const MORE_CONTRAST_FILLS: readonly string[] = Object.freeze([
  '.nui-segmented-control__item[data-variant="pill"][data-state="active"]',
  '.nui-segmented-control__thumb[data-variant="pill"]',
  '.nui-tabs__tab[data-variant="pill"][data-state="active"]',
  ".nui-title-bar__tab-close:hover",
]);

/**
 * One rule that gives a part a color of its own while the root is marked: the selector, and the
 * declarations as `[property, value]`.
 */
export interface MoreContrastState {
  readonly selector: string;
  readonly declarations: readonly (readonly [string, string])[];
}

/**
 * The disabled parts whose only cue is the subtle text, which More contrast steps to the secondary
 * text's color: each is dimmed to `opacity-disabled` too (WCAG 1.4.1, #3071). Exported so the
 * kit's story and test read the same list.
 */
export const DISABLED_PARTS: string = `:is(${
  [
    ".nui-checkbox__label[data-disabled]",
    ".nui-radio-group__label[data-disabled]",
    ".nui-slider-field__captions[data-disabled]",
    ".nui-tool-flyout__tile:disabled",
    ".nui-tool-flyout__row:disabled",
    ".nui-context-toolbar__step:disabled",
  ].join(", ")
})`;

/**
 * The style popover slider's step dots, cut by a mask from the track's two colors, with the rest in
 * `border-more` as the slider's own track is (the kit writes `border-strong` there).
 */
function POPOVER_DOTS(direction: "right" | "left"): string {
  const at = "calc(var(--nui-dot) / 2 + (100% - var(--nui-dot)) * var(--nui-at, 0))";
  return `linear-gradient(to ${direction}, var(--primary) ${at}, var(--border-more) ${at})`;
}

/**
 * The parts that mark two states with two of the stepped tokens, each rule giving one state a
 * color that keeps the pair at least 3:1 apart (`kitContrast.test.ts` reads the colors out of these
 * rules and holds each pair, in both themes): a switch's off track is `border-more` with its knob
 * `card` in light and `foreground` in dark, against the on track `primary`; a slider's rest is
 * `border-more` against its fill `primary`; a step dot not yet done is a hollow ring in
 * `border-more`, beside the done dot filled in the secondary text; the style popover slider's
 * step dots take `border-more` for their rest too. A disabled menu row, whose text the kit draws in
 * the subtle text (the secondary text now), is also dimmed to `opacity-disabled`, so a disabled row
 * is never told from an enabled one by color alone. So are the parts the kit marks disabled only
 * with the subtle text (#3071): a checkbox's and a radio's label, a slider's captions, and a tool
 * flyout's or a context toolbar's tile, row and step.
 */
export const MORE_CONTRAST_STATES: readonly MoreContrastState[] = Object.freeze([
  {
    selector: '.nui-switch:not([data-state="checked"])',
    declarations: [["background", "var(--border-more)"]],
  },
  {
    selector: '.nui-switch__thumb[data-state="unchecked"]',
    declarations: [["background", "light-dark(var(--card), var(--foreground))"]],
  },
  { selector: ".nui-slider", declarations: [["--nui-slider-rest", "var(--border-more)"]] },
  {
    selector: ".nui-style-popover__slider-row .nui-slider-field__body::before",
    declarations: [["background", POPOVER_DOTS("right")]],
  },
  {
    selector: ".nui-style-popover__slider-row:dir(rtl) .nui-slider-field__body::before",
    declarations: [["background", POPOVER_DOTS("left")]],
  },
  {
    selector:
      '.nui-menu__item[data-disabled="true"] :is(.nui-menu__text, .nui-menu__lead, .nui-menu__hint, .nui-menu__shortcut, .nui-menu__description)',
    declarations: [["opacity", "var(--opacity-disabled)"]],
  },
  {
    selector: DISABLED_PARTS,
    declarations: [["opacity", "var(--opacity-disabled)"]],
  },
  {
    selector: '.nui-step-dots__dot:not([data-state="done"]):not([data-state="current"])',
    declarations: [
      ["background", "transparent"],
      ["box-shadow", "inset 0 0 0 var(--stroke-emphasis) var(--border-more)"],
    ],
  },
]);

/**
 * The rules, on the root so every alias of the tokens follows, absent under forced colors.
 */
export const MORE_CONTRAST_CSS: string = `@media not (forced-colors: active) { ${
  [
    `:root[data-more-contrast] { ${
      MORE_CONTRAST_TOKENS.map(([token, replacement]) => `${token}: ${replacement};`).join(" ")
    } }`,
    `:root[data-more-contrast] :is(${
      MORE_CONTRAST_FILLS.join(", ")
    }) { background: light-dark(var(--card), var(--accent-pressed)); }`,
    ...MORE_CONTRAST_STATES.map(({ selector, declarations }) =>
      `:root[data-more-contrast] ${selector} { ${
        declarations.map(([property, value]) => `${property}: ${value};`).join(" ")
      } }`
    ),
  ].join(" ")
} }`;
