/**
 * @module
 * The pictures the link kinds show, painted into an image, a PDF page or a copied picture of
 * blocks (#1881, docs/product/blocks/README.md K14), so an export shows what the board shows:
 *
 * - **A link card** with room for a picture (`linkCardShowsPicture`) is painted with the page's
 *   picture this device keeps (ADR-0433) where the close card shows it: at its top, `space-2`
 *   inside its edge, 4:3, at `radius-xs`, cropped to cover and never stretched. Its title moves
 *   under the picture, as the close card sets it. The picture is handed in by the page; one with
 *   none is painted as the card with no picture, and a card shown as an embed is left as it is.
 * - **A board link** is painted with its board's preview (ADR-0072) where the middle drawing
 *   places it (`linkPicture`): the tiles the scene paints into its texture, cropped to the place
 *   the same way, grayed for a board in Recently deleted, and nothing for a board not found.
 *
 * Nothing here reads the network or the disk: a link card's picture is bytes the page already
 * holds, and a board link's preview is the tiles the page read from the vault.
 */
import {
  BOARD_LINK,
  LINK_CARD,
  LINK_CARD_PICTURE,
  linkCardShowsPicture,
  linkCardView,
} from "@notorious/model/blocks";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import { linkPicture } from "./blocks/boardLink.ts";
import { cropToFit, PREVIEW_FRAME } from "./linkLook.ts";
import { paintPreviewTiles, type TilesContext } from "./previewTiles.ts";
import { FALLBACK_LINK_TOKENS, linkGap, type LinkTokens, linkTokensOf } from "./linkTokens.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * How far inside a link card's edge its picture sits, in board units: the kit's `space-2`.
 */
export const LINK_CARD_PICTURE_INSET = linkGap(FALLBACK_LINK_TOKENS);

/**
 * The radius a link card's picture is rounded to, in board units: the kit's `radius-xs`.
 */
export const LINK_CARD_PICTURE_RADIUS = FALLBACK_LINK_TOKENS.radiusXs;

/**
 * The calls of a 2D context the link kinds' pictures are painted with; `drawImage` only where the
 * context draws images (a test's context need not).
 */
export type LinkPictureContext = TilesContext & {
  save(): void;
  restore(): void;
  clip(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  roundRect(x: number, y: number, w: number, h: number, radii?: number): void;
  readonly drawImage?: OffscreenCanvasRenderingContext2D["drawImage"];
};

/**
 * A picture handed in for a link card: anything a 2D canvas draws, with its size in pixels.
 */
export interface LinkCardPicture {
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
}

/**
 * Where a link card's picture goes, in board units from its top left corner: at its top inside
 * `space-2`, as wide as the card less that each side and 4:3 tall. Null for any other kind, a card
 * shown as an embed, and a card with no room for a picture (one stored at the size before link
 * cards had pictures).
 */
export function linkCardPicturePlace(
  block: Pick<SceneBlock, "kind" | "w" | "h" | "style" | "href">,
  tokens: LinkTokens = FALLBACK_LINK_TOKENS,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null {
  if (block.kind !== LINK_CARD.kind || linkCardView(block) !== "card") return null;
  if (!linkCardShowsPicture(block.w, block.h)) return null;
  const inset = linkGap(tokens);
  const w = block.w - inset * 2;
  if (!(w > 0)) return null;
  const h = w * (LINK_CARD_PICTURE.h / LINK_CARD_PICTURE.w);
  return { x: inset, y: inset, w, h };
}

/**
 * Paints `picture` where a link card shows its picture, cropped to cover the place, and answers
 * how far down the card the picture reaches (where its text then starts); 0 when nothing is
 * painted: no place, a picture with no size, or a context that cannot draw images.
 */
export function paintLinkCardPicture(
  context: LinkPictureContext,
  block: SceneBlock,
  picture: LinkCardPicture,
  theme?: SceneTheme,
): number {
  const tokens = theme === undefined ? FALLBACK_LINK_TOKENS : linkTokensOf(theme);
  const place = linkCardPicturePlace(block, tokens);
  const draw = context.drawImage;
  if (place === null || draw === undefined) return 0;
  if (!(picture.width > 0 && picture.height > 0)) return 0;
  // The middle of the picture at the place's shape, drawn inside the place's rounded corners.
  const crop = cropToFit(picture.width, picture.height, place.w, place.h);
  context.save();
  context.beginPath();
  context.roundRect(place.x, place.y, place.w, place.h, tokens.radiusXs);
  context.clip();
  context.globalAlpha = 1;
  draw.call(
    context,
    picture.image,
    crop.x,
    crop.y,
    crop.w,
    crop.h,
    place.x,
    place.y,
    place.w,
    place.h,
  );
  context.restore();
  // The card's text starts under the picture.
  return place.y + place.h;
}

/**
 * Paints a board link's preview where its middle drawing places it, the preview frame cropped to
 * the place as the scene crops its texture; nothing for any other kind, a card with no preview,
 * or one whose state shows none. Answers whether a preview was painted.
 */
export function paintBoardLinkPreview(
  context: LinkPictureContext,
  block: SceneBlock,
  theme: SceneTheme,
): boolean {
  if (block.kind !== BOARD_LINK.kind) return false;
  const place = linkPicture(block, block.h, theme);
  if (place === null || place.preview === undefined) return false;
  const { width, height } = PREVIEW_FRAME;
  const crop = cropToFit(width, height, place.w, place.h);
  context.save();
  context.beginPath();
  context.rect(place.x, place.y, place.w, place.h);
  context.clip();
  context.translate(place.x, place.y);
  context.scale(place.w / crop.w, place.h / crop.h);
  context.translate(-crop.x, -crop.y);
  paintPreviewTiles(context, place.preview, theme, place.alpha);
  context.restore();
  return true;
}
