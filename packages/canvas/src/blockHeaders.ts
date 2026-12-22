/**
 * @module
 * The one block header (design specification §3, ADR-0402): the title row a kind declares in its
 * row of the interaction model (`header`, ADR-0417), drawn above the block and outside it at one
 * size on screen at every zoom by the name label layer (`nameLabels.ts`). A kind never draws its
 * own header: it names its icon, and this module turns the row into the label the scene draws,
 * the band above the block that grabs it, and the icon's picture.
 *
 * The header is independent of the card layer and of the GPU's drawing, so the 35% level of
 * detail swap and the far tile never move, resize or restyle it (§3.8). It is placed in board
 * space and counter-scaled by one CSS variable, never snapped to device pixels, so it stays
 * aligned with the blocks the GPU draws.
 *
 * ```mermaid
 * flowchart LR
 *   ROW["Kind's interaction row: header { icon }"] --> LABEL["headerLabel: band, form, text"]
 *   ROW --> GRIP["headerGrip: the band above grabs the block"]
 *   APP["App: the kit's icon paths"] -->|"joinHeaderIcons, once"| ICON["headerIconMask"]
 *   LABEL --> LAYER["Name label layer: the name pill"]
 *   ICON --> LAYER
 * ```
 */
import type { BlockDefinition } from "@notorious/model/blocks";
import { canvasWords } from "./canvasWords.ts";
import type { Grip, HeaderActionKind, NameLabel, SceneBlock } from "./blocks/drawing.ts";

/**
 * The buttons of a header whose kind folds: the chevron, then More.
 */
export const FOLD_AND_MORE: readonly HeaderActionKind[] = Object.freeze(["fold", "more"]);

/**
 * The button of a header whose kind does not fold: More alone.
 */
export const MORE_ONLY: readonly HeaderActionKind[] = Object.freeze(["more"]);

/**
 * The name pill's height on screen, in pixels: the kit's `block-header-height`.
 */
export const HEADER_HEIGHT_PIXELS = 32;

/**
 * The gap between the pill's bottom and the block's top edge, in screen pixels: the kit's
 * `block-header-gap`.
 */
export const HEADER_GAP_PIXELS = 8;

/**
 * The band a header takes above its block, in screen pixels: the pill and the gap under it.
 */
export const HEADER_BAND = HEADER_HEIGHT_PIXELS + HEADER_GAP_PIXELS;

/**
 * The narrowest a block may be on screen for its header to show, in pixels: the kit's
 * `block-header-hide-width`. A narrower block shows no header (§3.2, Hidden).
 */
export const HEADER_HIDE_WIDTH = 32;

/**
 * The narrowest a block may be on screen for its header to show its title, in pixels: the start
 * padding, the icon, the gap, three characters of the title and the end padding. A narrower block
 * shows the chip, the pill with its icon alone (§3.2); a wider one shows the title, cut with an
 * ellipsis where the block is narrower than the whole name.
 */
export const HEADER_FULL_LEAST = 88;

/**
 * The most headers drawn at once (§3.8): past it, those of selected and hovered blocks are kept
 * and the rest are left out, so a board zoomed to fit never draws thousands of pills.
 */
export const MAXIMUM_HEADERS = 400;

/**
 * Which form a header takes on a block `width` screen pixels wide (§3.2): the full pill with its
 * title, the chip with its icon alone, or none. A width that is not a number shows none.
 */
export function headerForm(width: number): "full" | "chip" | null {
  if (!(width >= HEADER_HIDE_WIDTH)) return null;
  return width >= HEADER_FULL_LEAST ? "full" : "chip";
}

/**
 * The band above a block with a header that grabs it, as a frame's name band does: the pill's
 * height and the gap, in screen pixels, while the block is wide enough on screen to show it.
 */
export const HEADER_GRIP: Grip = Object.freeze({
  above: HEADER_BAND,
  below: 0,
  left: 0,
  right: 0,
  edge: 0,
  unit: "screen",
  minimumWidth: HEADER_HIDE_WIDTH,
});

/**
 * The words an untitled block of a kind shows in its header: "Untitled note" for a note, as the
 * kit's card said, so the header always reads as the block's name and never as its kind.
 */
export function untitledName(definition: Pick<BlockDefinition, "noun">): string {
  return canvasWords().untitled(definition.noun.bare);
}

/**
 * The header a kind declares in its interaction row as the label the scene draws, or null for a
 * kind with none. Its title is the block's name: `nameOf` reads it (a note names itself from its
 * first heading or line when it has no title of its own), else the block's own title; a block
 * with no name to read shows the kind's noun as the placeholder. While the block is edited its
 * editor draws the pill in the same place, with the title as a field (`boardHeader.tsx` in the
 * app).
 */
export function headerLabel(
  definition: Pick<BlockDefinition, "noun" | "interaction" | "fields">,
  nameOf: (block: SceneBlock) => string = (block) => block.title,
  summaryOf?: (block: SceneBlock, total: string | undefined) => string,
): NameLabel | null {
  const header = definition.interaction.header;
  if (header === undefined) return null;
  const untitled = Object.freeze({ text: untitledName(definition), placeholder: true });
  // The names read so far, so a cull hands back the same answer for a name it read before.
  const named = new Map<string, { readonly text: string; readonly placeholder: boolean }>();
  return Object.freeze({
    band: HEADER_BAND,
    inset: 0,
    minimumWidth: HEADER_HIDE_WIDTH,
    icon: header.icon,
    // Hidden at rest only when the kind says so (ADR-0455).
    ...(header.atRest === false ? { atRest: false } : {}),
    ...(header.tone === undefined ? {} : { tone: header.tone }),
    // What follows its title, for a kind that has a summary (a note's Total).
    ...(summaryOf === undefined ? {} : { summary: summaryOf }),
    // Its action pill: the chevron for a kind that folds, then More.
    actions: definition.fields.collapsible ? FOLD_AND_MORE : MORE_ONLY,
    text(block: SceneBlock) {
      const name = nameOf(block);
      if (name.trim() === "") return untitled;
      const known = named.get(name);
      if (known !== undefined) return known;
      if (named.size >= MAX_KEPT_NAMES) named.clear();
      const read = Object.freeze({ text: name, placeholder: false });
      named.set(name, read);
      return read;
    },
  });
}

/**
 * The most names a header kind keeps read for reuse before it lets them go.
 */
const MAX_KEPT_NAMES = 4096;

/**
 * The kit's icon path data by name, handed in by the app (the canvas never imports the kit), or
 * null until it is.
 */
let iconPaths: ((name: string) => string | null) | null = null;

/**
 * The icons' pictures made so far, by name.
 */
const masks = new Map<string, string | null>();

/**
 * Hands in the kit's icon path data (`@notorious/ui` `iconPath`, the `0 -960 960 960` box), once,
 * when the page is composed. The pictures made before are made again from it.
 */
export function joinHeaderIcons(paths: (name: string) => string | null): void {
  iconPaths = paths;
  masks.clear();
}

/**
 * The longest path data turned into a picture, in characters; a longer one draws no icon.
 */
const MAX_PATH = 20_000;

/**
 * The picture of the icon `name` as a CSS `url()` of an SVG, which the pill uses as a mask over
 * the current color, so the icon takes the header's color in either theme; null for an icon the
 * kit does not have, or before the app handed in the icons. The path data is the kit's own and is
 * percent encoded whole, so nothing in it can end the address.
 */
export function headerIconMask(name: string): string | null {
  const known = masks.get(name);
  if (known !== undefined) return known;
  if (iconPaths === null) return null;
  const path = iconPaths(name);
  const usable = typeof path === "string" && path !== "" && path.length <= MAX_PATH &&
    /^[0-9MmLlHhVvCcSsQqTtAaZz.,\s+-]+$/.test(path);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960">` +
    `<path d="${usable ? path : ""}"/></svg>`;
  const mask = usable ? `url("data:image/svg+xml,${encodeURIComponent(svg)}")` : null;
  masks.set(name, mask);
  return mask;
}
