/**
 * @module
 * What the page knows of the board a board link card points at (ADR-0072), as the scene and
 * the card layer draw it: where the target stands, the board's name as plain text, its project
 * when that is not the board shown's, and its preview laid out in one frame. The card stores only
 * the target's document id; the page reads the rest from the vault tree, Recently deleted and the
 * device's board summaries whenever any of them changes, and hands the scene a new look, so a
 * rename, a move, a deletion or a restore shows on every card at once.
 *
 * A preview is the linked board's tiles (its largest blocks as colored rectangles, the minimap
 * tiles the vault home draws until a preview image exists), laid out once in a 16 by 10 frame.
 * The scene paints that frame into a texture and the card draws it as SVG; both crop it to the
 * card's shape and never stretch it.
 *
 * ```mermaid
 * flowchart LR
 *   VAULT["Vault tree, Recently deleted, summaries"] --> LOOK["SceneLink per target"]
 *   LOOK --> SCENE["Scene: name and preview texture"]
 *   LOOK --> CARD["Card layer: name, project, preview, states"]
 * ```
 */
import { isHexColor, isStickyColor, type LinkState } from "@notorious/model/blocks";

/**
 * The frame a preview is laid out in: 16 by 10, the shape of the vault home's board cards.
 */
export const PREVIEW_FRAME = Object.freeze({ width: 160, height: 100, inset: 8 });

/**
 * The tones a preview's tiles take, as the board summaries name them.
 */
export const PREVIEW_TONES = Object.freeze(["neutral", "amber", "blue"] as const);

/**
 * A preview tile's tone.
 */
export type PreviewTone = (typeof PREVIEW_TONES)[number];

/**
 * One tile of a preview in the frame's units, its tone, and its own color when the block it stands
 * for has one: a sticky color's name or a custom color as `#rrggbb`, which the tile is painted in
 * instead of its tone (#4118).
 */
export interface PreviewRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly tone: PreviewTone;
  readonly color?: string;
}

/**
 * A board's preview laid out in PREVIEW_FRAME: a key that changes whenever the tiles do, so a
 * texture painted from one is never shown for another, and the tiles.
 */
export interface LinkPreview {
  readonly key: string;
  readonly tiles: readonly PreviewRect[];
}

/**
 * What a board link card shows of its target: where it stands, the board's name as plain text
 * ("" while the vault knows none), the project to show beside it (null when it is the board
 * shown's, or at the top of the vault), and its preview (null when the board has no tiles yet).
 */
export interface SceneLink {
  readonly state: LinkState;
  readonly name: string;
  readonly project: string | null;
  readonly preview: LinkPreview | null;
  /**
   * The words for the card's state, or for a board with no name, in the language the page shows
   * (ADR-0310), as plain text. The canvas draws them in place of its English when they are there.
   */
  readonly caption?: string;
}

/**
 * A tile as a board summary holds it: in percent of the board's blocks' bounds, with a tone and,
 * for a sticky, its own color (a summary an older core kept has none).
 */
export interface SummaryTileLike {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly tone: string;
  readonly color?: string | undefined;
}

/**
 * The most tiles a preview draws, as many as a summary keeps.
 */
export const MAX_PREVIEW_TILES = 40;

/**
 * A number in percent, kept between 0 and 100; anything that is not a finite number is 0.
 */
function percent(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}

/**
 * A tone a preview draws, or neutral for any other word.
 */
function toneOf(tone: string): PreviewTone {
  return PREVIEW_TONES.find((known) => known === tone) ?? "neutral";
}

/**
 * A tile's own color when it is one a card can paint: a sticky color's name or `#rrggbb`. Any
 * other word, `__proto__` and look-alike names included, is none, so the tile keeps its tone.
 */
function colorOf(color: string | undefined): string | undefined {
  return isStickyColor(color) || isHexColor(color) ? color : undefined;
}

/**
 * Lays a board summary's tiles out in PREVIEW_FRAME, inside its inset, keyed by `key` and the
 * tiles. A tile with no area left after its values are kept in range is dropped, and at most
 * MAX_PREVIEW_TILES are read. Null when no tile is left, so the card shows no preview.
 */
export function layoutPreview(
  key: string,
  tiles: readonly SummaryTileLike[],
): LinkPreview | null {
  const { width, height, inset } = PREVIEW_FRAME;
  const inner = { w: width - inset * 2, h: height - inset * 2 };
  const laid: PreviewRect[] = [];
  for (const tile of tiles.slice(0, MAX_PREVIEW_TILES)) {
    const x = percent(tile.x), y = percent(tile.y);
    const w = Math.min(percent(tile.w), 100 - x), h = Math.min(percent(tile.h), 100 - y);
    if (!(w > 0) || !(h > 0)) continue;
    const color = colorOf(tile.color);
    const placed = {
      x: inset + (x / 100) * inner.w,
      y: inset + (y / 100) * inner.h,
      w: (w / 100) * inner.w,
      h: (h / 100) * inner.h,
      tone: toneOf(tile.tone),
    };
    laid.push(color === undefined ? placed : { ...placed, color });
  }
  if (laid.length === 0) return null;
  const shape = laid.map((tile) =>
    `${tile.x},${tile.y},${tile.w},${tile.h},${tile.tone},${tile.color ?? ""}`
  );
  return Object.freeze({ key: `${key}|${shape.join(";")}`, tiles: Object.freeze(laid) });
}

/**
 * The part of a frame `width` by `height` that fills a place `placeWidth` by `placeHeight`
 * without stretching: as much of it as the place's shape allows, centered (SVG's `slice`), and
 * never less than one unit across. The whole frame for a place that is not a size.
 */
export function cropToFit(
  width: number,
  height: number,
  placeWidth: number,
  placeHeight: number,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const whole = { x: 0, y: 0, w: width, h: height };
  const usable = [width, height, placeWidth, placeHeight].every((side) =>
    Number.isFinite(side) && side > 0
  );
  if (!usable) return whole;
  const frameRatio = width / height, placeRatio = placeWidth / placeHeight;
  // At least one unit of the frame is shown, however thin the place, so the crop is a size.
  if (placeRatio > frameRatio) {
    const h = Math.min(height, Math.max(1, width / placeRatio));
    return { x: 0, y: (height - h) / 2, w: width, h };
  }
  const w = Math.min(width, Math.max(1, height * placeRatio));
  return { x: (width - w) / 2, y: 0, w, h: height };
}

/**
 * Whether a character is one a name never draws: a control, or a mark that reorders the text
 * around it (an embedding, an override or an isolate), so a name can never turn the card's
 * other text round.
 */
function undrawn(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x61c || code === 0x200e ||
    code === 0x200f || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
}

/**
 * Whether a character takes no room: a space, a zero width space or joiner, a word joiner or
 * the byte order mark.
 */
function invisible(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return character.trim() === "" || (code >= 0x200b && code <= 0x200d) || code === 0x2060 ||
    code === 0xfeff;
}

/**
 * The most characters of a name a card draws.
 */
export const MAX_SHOWN_NAME = 200;

/**
 * A board's name as a card draws it: as plain text, its control and direction marks taken out,
 * cut to MAX_SHOWN_NAME characters (never through a surrogate pair), and "" when nothing
 * visible is left, so the card shows its placeholder rather than an empty line.
 */
export function plainName(name: unknown): string {
  if (typeof name !== "string") return "";
  // A board's name is at most the tree's longest name, so reading it whole costs little.
  const kept = [...name]
    .filter((character) => !undrawn(character.codePointAt(0) ?? 0))
    .slice(0, MAX_SHOWN_NAME);
  return kept.every(invisible) ? "" : kept.join("");
}
