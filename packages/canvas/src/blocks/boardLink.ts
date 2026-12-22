/**
 * @module
 * How the canvas draws a board link (ADR-0072, docs/features/sub-board-links.md, Rendering).
 * Far out it is the same colored tile as any card, in its fill. At the middle level of detail it
 * is a card in its fill with a hairline, the linked board's name at its top and the board's
 * preview under it, painted once into a texture every card showing that board shares and cropped
 * to the card's shape. A card whose board is in Recently deleted shows "This board was deleted"
 * over a grayed preview; one whose board is not in the vault shows "Board not found", and one
 * that links to the board it is on "Links to this board", neither with a preview. Close up the
 * card layer draws the card itself with its Open arrow and its states. The name is plain text
 * the page read from the vault tree (linkLook.ts), never markup. A click never edits it, and it
 * has no original size.
 */
import {
  BOARD_LINK,
  DELETED_BOARD_TEXT,
  HIDDEN_BOARD_TEXT,
  type LinkState,
  MISSING_BOARD_TEXT,
  SELF_LINK_TEXT,
} from "@notorious/model/blocks";
import {
  FALLBACK_LINK_TOKENS,
  type LinkTokens,
  linkTokensOf,
  type SceneTheme,
} from "../sceneTheme.ts";
import {
  type BlockDrawing,
  canvasWords,
  CARD_PADDING,
  cardMapLook,
  drawCardShape,
  HEADER_GRIP,
  type HeaderButton,
  headerLabel,
  type MapLook,
  type NameLabel,
  type OwnLook,
  type PicturePlace,
  plainName,
  type SceneBlock,
  shapeLook,
  type ShapePen,
  type TextLook,
  textStyle,
} from "./drawing.ts";

/**
 * The smallest a preview is drawn, in board units each way; a card too small for it shows the
 * name alone.
 */
export const LINK_PREVIEW_MINIMUM = FALLBACK_LINK_TOKENS.spaceUnit * 6;

/**
 * How opaque a preview is drawn for each state: whole for a board of the vault, at `opacity-dimmed`
 * for one in Recently deleted as the card draws it, and not at all for a board that is not there,
 * is this one or is hidden from the reader.
 */
function previewAlpha(state: LinkState, tokens: LinkTokens): number {
  if (state === "ok") return 1;
  return state === "deleted" ? tokens.dimmed : 0;
}

/**
 * The board link's own look in a theme: the kit's card with a hairline, its name in the sans.
 */
function ownLook(theme: SceneTheme): OwnLook {
  return {
    fill: theme.card,
    border: theme.border,
    borderWidth: linkTokensOf(theme).hairline,
    // The kit's `radius-md`, as the link card's (fiveStars parity/linkCard.md).
    radius: linkTokensOf(theme).radiusMd,
    foreground: theme.cardForeground,
    font: "sans",
    textSize: linkTokensOf(theme).labelSize,
  };
}

/**
 * The line a card shows at its top: the linked board's name as plain text, the placeholder for
 * a name with nothing to draw, or what its state says. Null for a card the page has not told the
 * scene about yet.
 */
export function linkCaption(
  block: SceneBlock,
): { readonly text: string; readonly muted: boolean } | null {
  const link = block.link;
  if (link === undefined) return null;
  // The page's words for the state, in its language, are plain text and cut like a name; the
  // model's English is what is drawn when the page gave none.
  const given = plainName(link.caption);
  const said = (english: string) => ({ text: given === "" ? english : given, muted: true });
  if (link.state === "deleted") return said(DELETED_BOARD_TEXT);
  if (link.state === "missing") return said(MISSING_BOARD_TEXT);
  if (link.state === "self") return said(SELF_LINK_TEXT);
  if (link.state === "hidden") return said(HIDDEN_BOARD_TEXT);
  const name = plainName(link.name);
  return name === "" ? said(canvasWords().untitled("board")) : { text: name, muted: false };
}

/**
 * Where the preview starts under the card's top, in board units: under the name's line.
 */
export const LINK_PREVIEW_TOP = FALLBACK_LINK_TOKENS.spaceUnit * 11;

/**
 * Where a card's preview goes in the middle drawing: under its name, inside its padding, since
 * the shared header is hidden while the card is that small; null when the card has no preview to
 * show, its state shows none, or it is too small for one. Close up the card is its preview alone,
 * its name on the shared header (#1745).
 */
export function linkPicture(
  block: SceneBlock,
  height: number,
  theme?: SceneTheme,
): PicturePlace | null {
  const tokens = theme === undefined ? FALLBACK_LINK_TOKENS : linkTokensOf(theme);
  const preview = block.link?.preview ?? null;
  const state = block.link?.state ?? "missing";
  const alpha = previewAlpha(state, tokens);
  const top = tokens.spaceUnit * 11;
  const minimum = tokens.spaceUnit * 6;
  const w = block.w - CARD_PADDING * 2;
  const h = height - top - CARD_PADDING;
  if (preview === null || !(alpha > 0) || !(w >= minimum)) return null;
  if (!(h >= minimum)) return null;
  return { x: CARD_PADDING, y: top, w, h, alpha, preview };
}

/**
 * The board link's header on the board's one shared block header, as the link card's: the linked
 * board's name, or what its state says, and its own buttons before More, each a registered
 * command an agent reaches too: Open board while the board can be opened, and Zoom to the card.
 */
export function boardLinkHeader(): NameLabel | null {
  const label = headerLabel(BOARD_LINK, (block) => linkCaption(block)?.text ?? "");
  if (label === null) return null;
  return Object.freeze({ ...label, buttons: boardLinkButtons });
}

/**
 * The board link's own header buttons for `block`.
 */
export function boardLinkButtons(block: SceneBlock): readonly HeaderButton[] {
  const zoom: HeaderButton = {
    id: "focus",
    icon: "maximize-2",
    label: canvasWords().zoomToCard(),
    command: "app.view.fit_selection",
    input: {},
  };
  if (block.link?.state !== "ok") return [zoom];
  return [
    {
      id: "open",
      icon: "arrow-up-right",
      label: canvasWords().openBoard(),
      command: "app.board.open_link",
      input: { block: block.id },
    },
    zoom,
  ];
}

/**
 * The board link's drawing.
 */
export const BOARD_LINK_DRAWING: BlockDrawing = Object.freeze({
  kind: "boardLink",
  // Its selection line follows its rounded corners (ADR-0418): the card's `radius-md` 8.
  selectionRadius: FALLBACK_LINK_TOKENS.radiusMd,
  grip: HEADER_GRIP,
  nameLabel: boardLinkHeader(),
  clickEdits: false,
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void {
    drawCardShape(
      card,
      block,
      height,
      shapeLook(BOARD_LINK, block.style, theme, ownLook(theme)),
      far,
    );
  },
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook =>
    cardMapLook(shapeLook(BOARD_LINK, block.style, theme, ownLook(theme)), theme),
  textLook(block: SceneBlock, theme: SceneTheme): TextLook {
    const caption = linkCaption(block);
    if (caption === null) return { title: null, body: null };
    const style = textStyle(BOARD_LINK, block.style, theme, ownLook(theme));
    const tokens = linkTokensOf(theme);
    return {
      title: {
        text: caption.text,
        x: CARD_PADDING,
        y: CARD_PADDING - tokens.spaceUnit / 2,
        fill: style.color,
        // A state or a placeholder is drawn lighter than a name, as the kit draws a hint.
        alpha: caption.muted ? style.alpha * tokens.secondary : style.alpha,
        fontFamily: style.titleFontFamily,
        fontSize: tokens.nameSize,
        align: "left",
      },
      body: null,
    };
  },
  originalSize: () => null,
  picture: linkPicture,
});
