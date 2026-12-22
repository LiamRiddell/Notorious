/**
 * @module
 * The link card (#181, ADR-0120): a card that stands for a web page or an email address, the
 * block's stored `href`, which it needs when it is added and never loses. Its title is the page's
 * name, blank until a person, an agent or a preview names it, and the card shows the page's site
 * under it. A lone address pasted onto the board makes one; Ctrl+Shift+V keeps it as a note.
 *
 * It is written to JSON Canvas as a `link` node, the way Obsidian writes a web page, with its kind,
 * style and title under `notorious`; to Markdown as a line `[Title](address)` in a "Links" file;
 * and to CSV as a row with its title and address.
 */
import {
  type Embed,
  EMBED_RATIO,
  hrefSite,
  LINK_VIEWS,
  type LinkView,
  MAX_TITLE,
  NO_STYLE,
  readEmbed,
  readHref,
} from "@notorious/protocol";
import { type CanvasStyle, defineBlock, type Size } from "./definition.ts";
import { canvasKind, canvasNodeStyle, exportedColor, linkedTitle } from "./exportParts.ts";
import type { Block } from "./block.ts";
import type { StyleDeclarations } from "./style.ts";

/**
 * The link card's nouns.
 */
export const LINK_CARD_NOUN = Object.freeze({
  bare: "link card",
  indefinite: "a link card",
  plural: "link cards",
});

/**
 * The link card's style: a fill from the frame's choices, the board palette, a custom color or
 * none, white unless chosen, as a board link's (ADR-0056).
 */
const LINK_CARD_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
  fill: {
    type: "color",
    group: "shape",
    palette: "board",
    custom: true,
    none: true,
    auto: false,
    default: "white",
  },
  // How a video link is shown (#182, ADR-0270): the plain card, or a 16:9 embed.
  linkView: { type: "choice", group: "block", choices: LINK_VIEWS, default: "card" },
});

/**
 * The Markdown section a board's link cards are written under.
 */
export const LINKS_SECTION = "Links";

/**
 * What a card holding no address it can go to says, as text: only a damaged file can make one.
 */
export const NO_ADDRESS_TEXT = "No address";

/**
 * The video a card's address plays as (#182, ADR-0259): a YouTube, Vimeo or Loom address on a
 * listed host, with the player's address built from checked parts; undefined for any other
 * address, which stays a card that opens in the browser. Whether the card shows it as an embed is
 * stored apart, as its view (`linkCardView`).
 */
export function linkCardEmbed(block: Pick<Block, "href">): Embed | undefined {
  return readEmbed(block.href);
}

/**
 * The size a link card starts at, and goes back to with Scale to original size (#78): the reference
 * whiteboard's link card with no picture, 322 by 258 (fiveStars parity/linkCard.md): its site row,
 * a title of up to two lines and a description of up to four.
 */
export const LINK_CARD_SIZE: Size = Object.freeze({ w: 322, h: 258 });

/**
 * A link card's height while it shows a page's picture: the reference whiteboard's 484, the picture
 * 300 by 225 at its top above the same text (fiveStars parity/linkCard.md).
 */
export const LINK_CARD_PICTURE_HEIGHT = 484;

/**
 * The picture a link card shows at its top, in board units: 4:3, as the reference whiteboard crops
 * a page's image.
 */
export const LINK_CARD_PICTURE: Size = Object.freeze({ w: 300, h: 225 });

/**
 * The size a new link card is made at for `href`: the reference whiteboard's card with room for the
 * picture at its top when the address is a listed video, whose thumbnail the core reads, else the
 * card with none. A card on a board keeps the size it was stored at, whatever it shows.
 */
export function newLinkCardSize(href: string | undefined): Size {
  return readEmbed(href) === undefined
    ? LINK_CARD_SIZE
    : { w: LINK_CARD_SIZE.w, h: LINK_CARD_PICTURE_HEIGHT };
}

/**
 * Whether a plain card `w` by `h` has room for a picture at its top: the 4:3 picture at its width
 * and the text under it, as a card made at the reference whiteboard's 484 does. A card stored
 * smaller, such as one saved before link cards had pictures, shows its text alone, so nothing
 * spills out of it.
 */
export function linkCardShowsPicture(w: number, h: number): boolean {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return false;
  const picture = w * (LINK_CARD_PICTURE.h / LINK_CARD_SIZE.w);
  return h >= picture + (LINK_CARD_PICTURE_HEIGHT - LINK_CARD_PICTURE.h) - 1;
}

/**
 * The play glyph's width on a card shown as an embed, in board units (#182, ADR-0270): the disc the
 * card draws at its middle.
 */
export const PLAY_GLYPH_SIZE = 64;

/**
 * How much of the play disc's width the `play` icon's box takes, in the card layer and the canvas
 * alike so the two draw one glyph (#2343).
 */
export const PLAY_GLYPH_SHARE = 0.55;

/**
 * How wide the disc is drawn on a card `w` by `h`: the glyph's size, but no more than half the
 * card's shorter side, so a small card keeps most of its picture. 0 for a size that is not a size.
 */
export function playGlyphDiameter(w: number, h: number): number {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 0;
  return Math.min(PLAY_GLYPH_SIZE, Math.min(w, h) / 2);
}

/**
 * How a card is shown (#182, ADR-0270): `embed` when it is stored as one and its address is a listed
 * provider's video, else `card`. A stored embed on an address that is no video (an edit of its
 * address, an older build, a hostile writer) is only a card; nothing is rewritten.
 */
export function linkCardView(
  block: Pick<Block, "style"> & { readonly href?: string | undefined },
): LinkView {
  return block.style.linkView === "embed" && readEmbed(block.href) !== undefined ? "embed" : "card";
}

/**
 * The height a card in embed view has for its width: 16:9, to a hundredth of a unit, and never a
 * number that is not a size.
 */
export function embedCardHeight(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return LINK_CARD_SIZE.h;
  return Math.round((width / EMBED_RATIO) * 100) / 100;
}

/**
 * The size Scale to original size gives a link card (#78): a plain card's, or an embed's at the
 * same width, 16:9 (#182, ADR-0270).
 */
export function linkCardOriginalSize(
  block: { readonly style?: Block["style"] | undefined; readonly href?: string | undefined },
): Size {
  return linkCardView({ href: block.href, style: block.style ?? NO_STYLE }) === "embed"
    ? { w: LINK_CARD_SIZE.w, h: embedCardHeight(LINK_CARD_SIZE.w) }
    : LINK_CARD_SIZE;
}

/**
 * The site a card's address is on, as its site row shows it: the host of a web address, or "" for
 * an email address, no address or one that does not read.
 */
export function linkCardSite(href: string | undefined): string {
  return href === undefined ? "" : hrefSite(href) ?? "";
}

/**
 * What a card shows as its name: its title, or else its site, or else its address, or else that it
 * has none, in the words `noAddress` gives (English for an export or a worker with no catalog; the
 * canvas and the card pass the catalog's).
 */
export function linkCardName(
  block: Pick<Block, "title" | "href">,
  noAddress: string = NO_ADDRESS_TEXT,
): string {
  const title = block.title.trim();
  if (title !== "") return title;
  if (block.href === undefined) return noAddress;
  return hrefSite(block.href) ?? block.href.replace(/^mailto:/, "");
}

/**
 * What a card carries under `notorious` in JSON Canvas, and its color: its kind, its style and its
 * title, so an import reads it back as a link card with its name.
 */
function canvasLook(block: Block): CanvasStyle {
  const color = exportedColor(block.style.fill);
  return {
    ...(color === undefined ? {} : { color }),
    notorious: {
      kind: "linkCard",
      style: block.style,
      ...(block.title === "" ? {} : { title: block.title }),
    },
  };
}

/**
 * A title a JSON Canvas node carries under `notorious`, or "" for none or one too long to hold.
 */
function canvasTitle(value: unknown): string {
  return typeof value === "string" && value.length <= MAX_TITLE && value.isWellFormed()
    ? value
    : "";
}

/**
 * The link card's definition.
 */
export const LINK_CARD = defineBlock({
  kind: "linkCard",
  noun: LINK_CARD_NOUN,
  defaultSize: LINK_CARD_SIZE,
  minimumSize: { w: 160, h: 64 },
  resize: "free",
  layer: "card",
  marquee: "touch",
  fields: { title: "heading", body: false, collapsible: false, target: false, linkCard: true },
  style: LINK_CARD_STYLE,
  canContain: false,
  rotatable: false,
  flips: false,
  originalSize: (block) => linkCardOriginalSize(block),
  solve: false,
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    // Its title renames in place on the header (F2, a double click on its name); a double click on
    // the card and Enter open its action, which zooms (link-card.md criterion 2).
    textInPlace: "title",
    typing: "none",
    activation: "open",
    onCreate: "select",
    drawToAdd: "none",
    dots: "hover",
    handles: "corners",
    kindRows: Object.freeze(["open-link", "play-video", "edit-address", "collapse"]),
    // Its header, the reference whiteboard's widget header: the site's mark, the card's name and
    // its actions.
    header: Object.freeze({ icon: "link" }),
  }),
  formats: {
    jsonCanvas: {
      // Every tool reads the address; Notorious reads its title and look back too.
      write: (block) =>
        block.href === undefined
          ? { type: "text", text: linkCardName(block), ...canvasLook(block) }
          : { type: "link", url: block.href, ...canvasLook(block) },
      read: (node, place) => {
        if (node.type !== "link") return null;
        const kind = canvasKind(node, "linkCard");
        const href = readHref(node.url);
        if (kind !== "linkCard" || href === undefined) return null;
        return {
          ...place,
          kind: "linkCard",
          href,
          title: canvasTitle(node.notorious?.title),
          ...canvasNodeStyle(node, { style: LINK_CARD_STYLE, noun: LINK_CARD_NOUN }),
        };
      },
    },
    markdown: {
      section: LINKS_SECTION,
      entry: (block) => `- ${linkedTitle(linkCardName(block), block.href)}`,
    },
    csv: {
      columns: ["title", "address"],
      row: (block) => [block.title, block.href ?? ""],
    },
  },
});
