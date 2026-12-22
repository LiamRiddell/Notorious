/**
 * @module
 * What each kind of block the board draws on its canvas paints from (docs/architecture/dev-feedback.md,
 * Design mode on a canvas item). The canvas draws a sticky, a link card, a shape or a connector as
 * pixels, so no CSS rule reaches it: the scene reads its look from the kit's tokens (custom
 * properties on the page's root) and redraws when they change. A design variation of such a block is
 * therefore a set of token values, and a pick is written into the token's value or the kind's own
 * drawing code, never into a block's stored data.
 */

/**
 * What one block kind paints from, and where its look is written.
 */
export interface CanvasKindGuide {
  /**
   * The kit tokens the scene reads for this kind, each a custom property (`--radius-sticky`).
   */
  readonly tokens: readonly string[];
  /**
   * The files that draw the kind, relative to the repository root.
   */
  readonly files: readonly string[];
  /**
   * What to tell the agent about the tokens that the list alone does not say (which of them paint
   * only some blocks of the kind), or nothing.
   */
  readonly note?: string;
}

/**
 * The files every canvas kind's look passes through: the scene's reading of the tokens and the
 * tokens' own source (`tokens.json`, from which `deno task tokens:sync` writes `tokens.css`).
 */
const SHARED_FILES = [
  "packages/canvas/src/sceneTheme.ts",
  "packages/ui/tokens/tokens.json",
] as const;

/**
 * The tokens the selection handles around a picked block paint from.
 */
const HANDLE_TOKENS = [
  "--handle-size",
  "--handle-size-hover",
  "--handle-stroke",
  "--handle-shadow",
  "--selection",
  "--selection-handle",
  "--selection-fill",
  "--selection-halo-width",
  "--selection-offset-inset",
  "--selection-offset-outset",
] as const;

const GUIDES: ReadonlyMap<string, CanvasKindGuide> = new Map([
  ["sticky", {
    tokens: ["--radius-sticky", "--shadow-sticky", "--sticky-wash"],
    files: ["packages/plugin-stickies/src/stickyDrawing.ts", ...SHARED_FILES],
  }],
  ["stickyNote", {
    tokens: ["--radius-sticky", "--shadow-sticky", "--sticky-wash"],
    files: ["packages/plugin-stickies/src/stickyDrawing.ts", ...SHARED_FILES],
  }],
  ["linkCard", {
    tokens: [
      "--card-radius-board",
      "--tone-neutral-bg",
      "--tone-neutral-border",
      "--embed-ground",
      "--embed-foreground",
      "--embed-play",
    ],
    files: [
      "packages/canvas/src/linkTokens.ts",
      "packages/app/src/blocks/linkCard/card.tsx",
      ...SHARED_FILES,
    ],
    note:
      "A plain link card paints from the radius and tone tokens; the embed tokens paint only the " +
      "still of a VIDEO link card, so use them only with a token a plain card shows. Every value must " +
      "differ from the present one (--card-radius-board is 14px now, which is --radius-xl), or the " +
      "variation shows nothing.",
  }],
  ["shape", {
    tokens: ["--selection", "--connector", "--border-strong", "--canvas-frame"],
    files: ["packages/plugin-shapes/src", ...SHARED_FILES],
  }],
  ["canvas", {
    tokens: [...HANDLE_TOKENS, "--guide", "--canvas-frame"],
    files: ["packages/canvas/src/overlay", ...SHARED_FILES],
  }],
  ["connector", {
    tokens: ["--connector", "--connection-dot-size", "--connection-dot-hover-size", "--guide"],
    files: ["packages/canvas/src/connectorDrawing.ts", ...SHARED_FILES],
  }],
]);

/**
 * The kind a picked element is, when the board's canvas draws it: the item's own kind, or `canvas`
 * for the drawing surface itself (empty board, a selection's handles, the grid). Undefined for an
 * ordinary page element.
 */
export function canvasKindOf(
  capture: {
    readonly item?: { readonly type: string } | undefined;
    readonly element: { readonly tag: string };
  },
): string | undefined {
  if (capture.item !== undefined) return capture.item.type;
  return capture.element.tag.toLowerCase() === "canvas" ? "canvas" : undefined;
}

/**
 * The family of kit token each canvas token takes, where the name's head does not say it (a
 * `card-radius-board` is a radius, not a color). A canvas token not listed is read by its name's head
 * as every token is.
 */
const TOKEN_FAMILIES: ReadonlyMap<string, string> = new Map([
  ["--radius-sticky", "radius"],
  ["--shadow-sticky", "shadow"],
  ["--card-radius-board", "radius"],
  ["--link-title-size", "text"],
  ["--link-name-size", "text"],
  ["--link-label-size", "text"],
  ["--connection-dot-size", "space"],
  ["--connection-dot-hover-size", "space"],
  ["--handle-size", "space"],
  ["--handle-size-hover", "space"],
  ["--handle-shadow", "shadow"],
  ["--selection-halo-width", "stroke"],
  ["--selection-offset-inset", "space"],
  ["--selection-offset-outset", "space"],
]);

/**
 * The family a canvas token takes, or undefined when its name says it.
 */
export function canvasTokenFamily(token: string): string | undefined {
  return TOKEN_FAMILIES.get(token);
}

/**
 * What a block kind paints from. A kind with no entry gets the selection tokens and the shared
 * files, so a new kind is still told where the scene's look is read and written. The kind comes
 * from the board's answer, so it is looked up in a `Map`: a prototype word finds nothing.
 */
export function canvasKindGuide(kind: string): CanvasKindGuide {
  const known = GUIDES.get(kind);
  if (known !== undefined) return known;
  return { tokens: [...HANDLE_TOKENS], files: [...SHARED_FILES] };
}

/**
 * The tokens the selection handles of any picked block paint from.
 */
export function selectionHandleTokens(): readonly string[] {
  return HANDLE_TOKENS;
}
