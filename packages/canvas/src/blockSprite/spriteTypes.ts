/**
 * @module
 *
 * The shapes a block sprite is drawn from: the block, its chips, pictures, line windows and what was drawn last.
 */
import { Texture } from "pixi.js";
import type { Reaction } from "@notorious/model/blocks";
import {
  type BlockAuthor,
  type BlockStamp,
  type BlockStyle,
  type FramePreset,
  type ImageAsset,
  type LineFormat,
  type LockOwner,
  type TableData,
  type TextMark,
} from "@notorious/model/blocks";
import { type PicturePlace } from "../blocks/drawing.ts";
import type { TextStyle } from "../blocks/styleLook.ts";
import { type LinkPreview, type SceneLink } from "../linkLook.ts";
import { samePicture } from "../pictureCrop.ts";
import type { PictureBitmap, ScenePicture, TableCovers } from "../pictureLook.ts";
import { type LaidOutLine, type LineResult } from "../noteLayout.ts";
import type { SceneTheme } from "../sceneTheme.ts";
import { type RichLines } from "../textRuns.ts";

/**
 * A block as the scene draws it. Its kind is any text, because the page bridge carries data
 * from another process: a name this build does not know is drawn by the fallback drawing.
 */
export interface SceneBlock {
  readonly id: string;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly title: string;
  readonly text: string;
  readonly parent: string | null;
  readonly collapsed: boolean;
  /**
   * The style fields the block sets, frozen; a field left out reads as its kind's default.
   * Blocks the scene holds with equal styles share one style object (ADR-0056).
   */
  readonly style: BlockStyle;
  /**
   * Its stacking key within its band (#187), `""` for none: blocks draw and are hit by it.
   */
  readonly z: string;
  /**
   * Whether it is locked in place (#132, #136): it draws a padlock badge, offers no handles, and
   * is left out of a marquee and Select all.
   */
  readonly locked: boolean;
  /**
   * Who locked it, or null when it is not locked or the board does not say.
   */
  readonly lockedBy: LockOwner | null;
  /**
   * The id of the board layer it names (ADR-0134); absent for Default. A block in a frame or a
   * group is drawn on its outermost holder's layer whatever it names.
   */
  readonly layer?: string;
  /**
   * The board a board link points at, by its document id (ADR-0072); absent for every other kind.
   */
  readonly target?: string;
  /**
   * A frame's preset, whether it hides its content and whether it clips it (ADR-0090); absent for
   * every other kind.
   */
  readonly preset?: FramePreset;
  readonly contentHidden?: boolean;
  readonly clip?: boolean;
  /**
   * How far it is turned, in degrees clockwise about its middle (ADR-0104); absent when it is not.
   * Its place and size are its box unturned.
   */
  readonly rotation?: number;
  /**
   * True while it is mirrored left to right (`flipX`) or top to bottom (`flipY`) about its middle
   * (ADR-0218): a shape's outline and an image's picture are drawn mirrored, its text the right way
   * round; absent when it is not. Its place and size are its box either way.
   */
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  /**
   * A drawing's points (ADR-0106): x, y and pressure for each, from its top left corner; absent for
   * every other kind. One list per stroke for as long as it is unchanged, so it is drawn once.
   */
  readonly points?: readonly number[];
  /**
   * An image's picture (ADR-0117): the vault blob holding it and its size in pixels; absent for
   * every other kind.
   */
  readonly image?: ImageAsset;
  /**
   * A heavy block's pointer at its content document (ADR-0404 §2); absent for none.
   */
  readonly content?: { readonly asset: string };
  /**
   * A table's columns, rows and view (#1250, ADR-0331); absent for every other kind. A table is
   * drawn again whenever its data object changes.
   */
  readonly table?: TableData;
  /**
   * The marks over its text and the list format of its lines (ADR-0121); absent when it has none.
   */
  readonly marks?: readonly TextMark[];
  readonly lines?: readonly LineFormat[];
  /**
   * What the page knows of an image's picture (pictureLook.ts): one shared object per picture
   * while nothing about it changes, so an image is drawn again only when its picture is.
   */
  readonly picture?: ScenePicture;
  /**
   * What the page knows of the pictures a table's rows show as their covers in the cards layout
   * (#1411), by blob: one object while none of them changes, so a table is drawn again only
   * when a cover is. Absent for every other kind and a table shown as a grid or with no covers.
   */
  readonly covers?: TableCovers;
  /**
   * What it links to with Link to (#226, ADR-0119): a web page, an email address or a block
   * link, shown as a badge at its bottom right corner; left out when it links nowhere.
   */
  readonly href?: string;
  /**
   * True when it folds away the blocks only a flow from it reaches (#550, ADR-0139): they are not
   * drawn, and it shows how many at its foot. Left out when it is unfolded.
   */
  readonly folded?: true;
  /**
   * A frame's place in the board's order of frames (#139, ADR-0205), which the Frames panel and
   * next and previous frame follow; left out for a frame in reading order and every other kind.
   */
  readonly frameOrder?: string;
  /**
   * Who last changed a sticky's text (#206, ADR-0185), drawn at its foot while the sticky shows
   * its author; left out for every other kind and for a sticky with no author.
   */
  readonly author?: BlockAuthor;
  /**
   * Who made the block and when, and who last changed it and when (#227, ADR-0226), read by the
   * Info submenu; never drawn, so a change to either redraws nothing. Left out for a block
   * written before stamps.
   */
  readonly created?: BlockStamp;
  readonly edited?: BlockStamp;
  /**
   * The emoji people reacted with and who chose each (#232, ADR-0184), drawn as pills under its
   * bottom left corner; left out when nobody reacted.
   */
  readonly reactions?: readonly Reaction[];
  /**
   * How many dots a finished vote left on the block (#1010, ADR-0243); never drawn by the scene,
   * the page shows it as a badge. Left out when the block has none.
   */
  readonly votes?: number;
  /**
   * What the page knows of a board link's target (linkLook.ts): one shared object per target
   * while nothing about the board changes, so a card is drawn again only when its board is.
   */
  readonly link?: SceneLink;
  /**
   * The ids of the board's tags it carries (ADR-0123); absent when it carries none.
   */
  readonly tags?: readonly string[];
  /**
   * Its tags as the page names them (tagLook.ts), each a name and a palette color, in the board's
   * order: drawn as chips along its bottom edge. One shared list per set of tags while none of
   * them changes, so a card is drawn again only when its chips do; absent for none.
   */
  readonly chips?: readonly SceneChip[];
}

/**
 * One tag as a block shows it: its id, its name and its palette color's name.
 */
export interface SceneChip {
  readonly id: string;
  readonly name: string;
  readonly color: string;
}

/**
 * Where a block's pictures come from: a preview's texture, or null while it is still to be
 * painted, when the block asking is told again once it is (previewTextures.ts); and an image's
 * texture from its decoded picture, made once per picture (ADR-0117).
 */
export interface PictureSource {
  texture(preview: LinkPreview, waiter: string): Texture | null;
  bitmap(bitmap: PictureBitmap): Texture | null;
}

/**
 * No pictures: every preview waits for ever, for a sprite made without a source.
 */
export const NO_PICTURES: PictureSource = Object.freeze({
  texture: () => null,
  bitmap: () => null,
});

/**
 * No other pictures: what a kind that shows none, or a far drawing, gives the sprite.
 */
export const NO_PLACES: readonly PicturePlace[] = Object.freeze([]);

/**
 * How opaque a block's picture is while it fades in (pictureFades.ts): 1 for none fading.
 */
export type PictureOpacity = (id: string) => number;

/**
 * No picture fades.
 */
export const NO_FADES: PictureOpacity = (): number => 1;

/**
 * The height of one line of a note's text.
 */
export const LINE_HEIGHT = 22;

/**
 * The size of a note's text.
 */
export const TEXT_SIZE = 14;

/**
 * A text of up to this many lines keeps every line built; a longer one builds only the lines
 * in view (#469).
 */
export const ALL_LINES_UP_TO = 200;

/**
 * The rows of the board, in board y, whose lines a frame builds: the area the scene culled.
 */
export interface LineWindow {
  readonly top: number;
  readonly bottom: number;
}

/**
 * A block's lines as laid out for building: where they go and how they are drawn.
 */
export interface LineLayout {
  readonly lines: DrawnLines;
  readonly lineHeight: number;
  readonly top: number;
  readonly body: TextStyle;
  readonly theme: SceneTheme;
  readonly width: number;
  /**
   * How far in from the block's sides the lines sit.
   */
  readonly inset: number;
  /**
   * The first line drawn faded, the last of text clipped in its box (#106); past the last line
   * when nothing is clipped.
   */
  readonly fadeFrom: number;
  /**
   * Where the box the lines are laid out in starts across the block: 0 for the block itself, the
   * text box's left for a shape (#53).
   */
  readonly left: number;
  /**
   * The text's marks and list lines (#170), drawn on the lines they reach; left out for a text
   * with neither.
   */
  readonly rich?: RichLines;
  /**
   * True for lines fitted in their box (a sticky's, a shape's, #1419): each line's glyphs sit in
   * the middle of its height, half its leading above them, as the kit's card sets them with
   * `line-height` (lineBox.ts). Left out, the glyphs start at the line's top.
   */
  readonly halfLeading?: boolean;
}

/**
 * How opaque the faded last line of clipped text is drawn, as a share of the text's opacity.
 */
export const CLIPPED_LINE_ALPHA = 0.35;

/**
 * How opaque a bar standing in for a line of text is, as a share of the text's opacity.
 */
export const BAR_ALPHA = 0.3;

/**
 * The share of a character's size a character's width is taken to be, for a bar's length.
 */
export const BAR_CHARACTER = 0.55;

/**
 * The lines a block draws, found once and cut one at a time as they are built: a card's
 * (NoteLines) or a text block's, wrapped as its width says (TextLines).
 */
export interface DrawnLines {
  readonly count: number;
  line(index: number): LaidOutLine | undefined;
}

/**
 * What a block's drawing depends on.
 */
export interface DrawnFrom {
  readonly block: SceneBlock;
  readonly results: readonly LineResult[];
  readonly theme: SceneTheme;
  readonly showText: boolean;
  readonly far?: boolean;
  readonly bars?: boolean;
}

/**
 * What `sameDrawing` compares: the block, its results and theme, and its form.
 */
interface DrawnLook {
  readonly block: SceneBlock;
  readonly results: unknown;
  readonly theme: unknown;
  readonly showText: boolean;
  readonly far?: boolean;
  readonly bars?: boolean;
}

/**
 * Whether two blocks draw the same, wherever they are: everything but the position matches, the
 * style by identity, since the scene gives equal styles one shared object.
 */
export function sameDrawing(first: DrawnLook, second: DrawnLook): boolean {
  const one = first.block, other = second.block;
  return first.results === second.results && first.theme === second.theme &&
    (first.far === true) === (second.far === true) &&
    (first.bars === true) === (second.bars === true) &&
    first.showText === second.showText && one.kind === other.kind && one.w === other.w &&
    one.h === other.h && one.title === other.title && one.text === other.text &&
    one.collapsed === other.collapsed && one.style === other.style && one.link === other.link &&
    one.href === other.href &&
    one.flipX === other.flipX && one.flipY === other.flipY &&
    one.contentHidden === other.contentHidden && one.points === other.points &&
    samePicture(one, other) &&
    one.table === other.table && one.covers === other.covers &&
    one.author?.kind === other.author?.kind && one.author?.name === other.author?.name;
}

/**
 * Whether a block's width and the height it is drawn at are a size: finite and above zero. A
 * block that is not is drawn as nothing, never as a broken shape.
 */
export function drawable(block: SceneBlock, height: number): boolean {
  return Number.isFinite(block.w) && block.w > 0 && Number.isFinite(height) && height > 0;
}

/**
 * The radius a picture's place rounds its corners to: an image's, or 0 for a square picture.
 */
export function cornerRadius(place: PicturePlace): number {
  const radius = place.bitmap === undefined ? 0 : place.radius ?? 0;
  return Number.isFinite(radius) && radius > 0 ? radius : 0;
}
