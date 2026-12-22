/**
 * @module
 * How the canvas draws a link card (#181, ADR-0120). Far out it is the same colored tile as any
 * card, in its fill. At the middle level of detail it is a card in its fill with a hairline and
 * its name at its top: its title, or else the site its address goes to. Close up the card layer
 * draws the card itself with its site and its link mark. The name is drawn as plain text, never
 * markup. A click never edits it; a double click or Enter opens its address.
 *
 * A card shown as an embed (#182, ADR-0270) is a 16:9 still in the dark with a play disc at its
 * middle, at every level of detail, and its name sits at its foot in white. The disc is what the
 * scene's `playAt` answers a press on.
 */
import {
  LINK_CARD,
  linkCardEmbed,
  linkCardName,
  linkCardOriginalSize,
  linkCardSite,
  linkCardView,
  PLAY_GLYPH_SHARE,
  playGlyphDiameter,
} from "@notorious/model/blocks";
import { glyphPolygons } from "../overlayGlyphs.ts";
import { fitLineToWidth } from "../fitLine.ts";
import { pixiFontBox } from "../lineBox.ts";
import { textDirection } from "../textLayout.ts";
import {
  FALLBACK_LINK_TOKENS,
  linkGap,
  type LinkTokens,
  linkTokensOf,
  plainTextInset,
  type SceneTheme,
  siteRowHeight,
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
  plainName,
  type SceneBlock,
  shapeLook,
  type ShapePen,
  type TextLook,
  textStyle,
} from "./drawing.ts";

/**
 * The link card's own look in a theme: the kit's card with a hairline, its name in the sans, as a
 * board link's.
 */
function ownLook(theme: SceneTheme): OwnLook {
  const tokens = linkTokensOf(theme);
  return {
    fill: theme.card,
    border: theme.border,
    borderWidth: tokens.hairline,
    // The kit's `radius-md`, as the close card and the reference whiteboard's card (fiveStars
    // parity/linkCard.md).
    radius: tokens.radiusMd,
    foreground: theme.cardForeground,
    font: "sans",
    textSize: tokens.labelSize,
  };
}

/**
 * What a card shows at its top as plain text, and whether it is its own title: the title, or else,
 * when it has none or nothing in it draws, the site or the address.
 */
export function linkCardCaption(
  block: Pick<SceneBlock, "title" | "href">,
): { readonly text: string; readonly titled: boolean } {
  const titled = plainName(block.title.trim());
  if (titled !== "") return { text: titled, titled: true };
  const untitled = block.href === undefined ? { title: "" } : { title: "", href: block.href };
  return { text: plainName(linkCardName(untitled, canvasWords().noAddress())), titled: false };
}

/**
 * Draws a card shown as an embed: its still in `embed-ground`, rounded when not far, and its play
 * disc in `embed-play` with the triangle in the ground's color.
 */
function drawEmbed(
  card: ShapePen,
  block: SceneBlock,
  height: number,
  far: boolean,
  theme: SceneTheme,
): void {
  const tokens = linkTokensOf(theme);
  const still = { color: tokens.embedGround, alpha: 1 };
  if (far) {
    card.rect(0, 0, block.w, height).fill(still);
    return;
  }
  card.roundRect(0, 0, block.w, height, tokens.cardRadius).fill(still);
  const radius = playGlyphDiameter(block.w, height) / 2;
  if (!(radius > 0)) return;
  const x = block.w / 2;
  const y = height / 2;
  card.circle(x, y, radius).fill({ color: tokens.embedPlay.color, alpha: tokens.embedPlay.alpha });
  // The triangle is the icon table's `play` in its fill form, in the ground's color, a share of
  // the disc across (`PLAY_GLYPH_SHARE`) and centered on it, as the card's own disc draws it.
  const side = radius * 2 * PLAY_GLYPH_SHARE;
  const parts = glyphPolygons("play", {
    x: x - side / 2,
    y: y - side / 2,
    size: side,
    filled: true,
  });
  for (const points of parts ?? []) card.poly([...points], true).fill(still);
}

/**
 * Where a plain card's title starts down, in board units: under the close card's site row (its
 * edge, its text inset, the `space-6` row and the `space-2` gap), so the look holds across 35%.
 */
function plainTitleStart(tokens: LinkTokens): number {
  return tokens.hairline + plainTextInset(tokens) + siteRowHeight(tokens) + linkGap(tokens);
}

/**
 * The weight of a plain card's title at the middle level: semibold, as the close card's `TITLE_TYPE`
 * sets it (a test reads both).
 */
export const LINK_TITLE_WEIGHT = "600";

/**
 * The link card's header on the board's one shared block header, as the reference whiteboard's
 * widget header: the site's initial as its mark, the card's name (its title, a video's title, or
 * its site), and its own buttons before More, each a registered command an agent reaches too: View
 * as for a video's card, Open link, and Zoom to the card.
 */
export function linkCardHeader(): NameLabel | null {
  const label = headerLabel(LINK_CARD, (block) => linkCardCaption(block).text);
  if (label === null) return null;
  return Object.freeze({
    ...label,
    text: label.text,
    mark: (block: SceneBlock) => linkCardSite(block.href),
    buttons: linkCardButtons,
  });
}

/**
 * The link card's own header buttons for `block`: View as (Card or Embed) for a listed video's
 * card, Open link, and Zoom to the card.
 */
export function linkCardButtons(block: SceneBlock): readonly HeaderButton[] {
  const video: HeaderButton[] = linkCardEmbed(block) === undefined ? [] : [{
    id: "view",
    icon: "layout-dashboard",
    label: canvasWords().viewAs(),
    command: "board.link.convert",
    input: { ids: [block.id], view: linkCardView(block) === "embed" ? "card" : "embed" },
  }];
  // Open and Zoom on every card, after View as; the header adds its own More after them.
  return [
    ...video,
    {
      id: "open",
      icon: "external-link",
      label: canvasWords().openLink(),
      command: "app.link.follow",
      input: { block: block.id },
    },
    {
      id: "focus",
      icon: "maximize-2",
      label: canvasWords().zoomToCard(),
      command: "app.view.fit_selection",
      input: {},
    },
  ];
}

/**
 * Where a plain card's title starts down on a card `height` tall: under its site row, as the close
 * card draws it, or higher on a card stored shorter than that (one saved before the reference
 * whiteboard's card, or resized down to the smallest), so the line always ends inside the card
 * (#1880).
 */
export function plainTitleTop(height: number, tokens: LinkTokens = FALLBACK_LINK_TOKENS): number {
  const start = plainTitleStart(tokens);
  if (!Number.isFinite(height)) return start;
  return Math.max(0, Math.min(start, height - tokens.titleSize - linkGap(tokens)));
}

/**
 * The link card's drawing.
 */
export const LINK_CARD_DRAWING: BlockDrawing = Object.freeze({
  kind: "linkCard",
  // Its selection line follows its rounded corners (ADR-0418): the card's `radius-md` 8.
  selectionRadius: FALLBACK_LINK_TOKENS.radiusMd,
  grip: HEADER_GRIP,
  nameLabel: linkCardHeader(),
  clickEdits: false,
  // An embed keeps 16:9 when resized and draws a play glyph (#182, ADR-0270).
  keepsRatio: (block: SceneBlock): boolean => linkCardView(block) === "embed",
  playGlyph: (block: SceneBlock): boolean => linkCardView(block) === "embed",
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void {
    if (linkCardView(block) === "embed") {
      drawEmbed(card, block, height, far, theme);
      return;
    }
    drawCardShape(
      card,
      block,
      height,
      shapeLook(LINK_CARD, block.style, theme, ownLook(theme)),
      far,
    );
  },
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook =>
    cardMapLook(shapeLook(LINK_CARD, block.style, theme, ownLook(theme)), theme),
  textLook(block: SceneBlock, theme: SceneTheme): TextLook {
    const style = textStyle(LINK_CARD, block.style, theme, ownLook(theme));
    const caption = linkCardCaption(block);
    const tokens = linkTokensOf(theme);
    if (linkCardView(block) === "embed") {
      return {
        title: {
          text: caption.text,
          x: CARD_PADDING,
          y: Math.max(CARD_PADDING, block.h - CARD_PADDING - tokens.spaceUnit * 5),
          fill: tokens.embedForeground,
          alpha: caption.titled ? 1 : tokens.secondary,
          fontFamily: style.titleFontFamily,
          fontSize: tokens.nameSize,
          align: "left",
        },
        body: null,
      };
    }
    const inset = tokens.hairline + plainTextInset(tokens);
    return {
      title: {
        // Cut to the card's text width, as the close card clips its title to its text box, so a
        // long title never runs out past the card at the middle level.
        text: fitLineToWidth(caption.text, block.w, inset, tokens.titleSize),
        // Where the close card's title starts: under its site row, its text 28 in past its edge.
        x: inset,
        // Pixi's texture top lies `above` over the font box the card's words start at, so the
        // baselines meet (#1838); no box measured (a test, a worker) leaves it at the card's top.
        y: plainTitleTop(block.h, tokens) +
          (pixiFontBox(style.titleFontFamily, tokens.titleSize)?.above ?? 0),
        fill: style.color,
        // A card with no title of its own shows its site lighter, as the kit draws a hint.
        alpha: caption.titled ? style.alpha : style.alpha * tokens.secondary,
        fontFamily: style.titleFontFamily,
        fontSize: tokens.titleSize,
        fontWeight: LINK_TITLE_WEIGHT,
        // The card's `dir="auto"` starts a right to left title at its right edge.
        align: textDirection(caption.text) === "rtl" ? "right" : "left",
      },
      body: null,
    };
  },
  originalSize: (block: SceneBlock) => ({ ...linkCardOriginalSize(block) }),
});
