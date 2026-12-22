/**
 * @module
 * How the canvas draws a Mermaid diagram (#1263, ADR-0334). The page draws the diagram through the
 * diagram interface and hands the scene a copy of it, at most 512 pixels long, as the block's
 * picture (`ScenePicture`, as an image's is). Far out the block is a card tile; at the middle level
 * of detail it is a card with the drawing inside it, fitted whole and centered, never stretched;
 * until the drawing is made it is a card naming the type of diagram its source opens with, and
 * one whose source cannot be drawn says so. Close up the card layer shows the drawing itself.
 * A click selects it and never edits it. The diagrams plugin hands it to the page with the
 * diagram's view (`diagramsPage.ts`, ADR-0391).
 */
import { mermaidTitle } from "@notorious/model/blocks";
import {
  type BlockDrawing,
  CARD_PADDING,
  cardMapLook,
  drawCardShape,
  drawNodeBars,
  HEADER_GRIP,
  headerLabel,
  type MapLook,
  type NameLabel,
  type OwnLook,
  type PictureBitmap,
  type PicturePlace,
  type SceneBlock,
  type SceneTheme,
  shapeLook,
  type ShapePen,
  type TextLook,
  textStyle,
} from "@notorious/canvas/plugin";
import { MERMAID, MERMAID_INSET, SKELETON_NODES } from "./diagramDefinition.ts";
import { translate } from "./diagramsWords.ts";
import { diagramTypeName } from "./diagramTypes.ts";

/**
 * The room round a drawing inside its card, in board units: the model's, which the card keeps too.
 */
export const DIAGRAM_INSET = MERMAID_INSET;

/**
 * The radius of a diagram's card corners, in board units: the kit's `card-radius-board`, which is
 * `radius-xl` (14), as a note's card has it.
 */
export const DIAGRAM_RADIUS = 14;

/**
 * How far the caption of a diagram that has no drawing is drawn lighter, as a share of its color:
 * the kit's hint alpha, which is `opacity-disabled`.
 */
const CAPTION_ALPHA = 0.45;

/**
 * The size of the caption of a diagram that has no drawing, in board units: the kit's `text-small`.
 */
const CAPTION_SIZE = 13;

/**
 * The diagram's own look in a theme: the kit's card with a hairline, its words in the sans.
 */
function ownLook(theme: SceneTheme): OwnLook {
  return {
    fill: theme.card,
    border: theme.border,
    borderWidth: 1,
    radius: DIAGRAM_RADIUS,
    foreground: theme.cardForeground,
    font: "sans",
    textSize: CAPTION_SIZE,
  };
}

/**
 * The drawing a diagram shows, or null while it shows its words.
 */
function shownDrawing(block: Pick<SceneBlock, "picture" | "collapsed">): PictureBitmap | null {
  const picture = block.picture;
  // A folded diagram is its summary strip: the type of diagram, never the drawing.
  if (block.collapsed) return null;
  return picture?.state === "ready" && picture.bitmap !== null ? picture.bitmap : null;
}

/**
 * Whether a diagram is being drawn for the first time: it has no drawing and has not failed, so
 * its card shows the kit's skeleton, close up and on the canvas alike. A folded diagram is its
 * summary strip and shows none.
 */
export function drawsSkeleton(block: Pick<SceneBlock, "picture" | "collapsed">): boolean {
  if (block.collapsed) return false;
  const state = block.picture?.state;
  return state === undefined || state === "loading";
}

/**
 * The words a diagram shows on the canvas while it has no drawing: the type of diagram its source
 * opens with, and for a source that cannot be drawn that it cannot, said from the catalog. A
 * diagram being drawn has no words on the canvas (`drawsSkeleton`): its header names its type and
 * its card shows the skeleton.
 */
export function diagramCaption(block: Pick<SceneBlock, "text" | "picture" | "collapsed">): string {
  const type = diagramTypeName(block.text);
  if (block.collapsed) return type;
  if (block.picture?.state === "failed") return translate("mermaid.cannotDraw", { type });
  return type;
}

/**
 * The largest rectangle of `width` by `height`'s proportions inside a box `w` by `h`, centered in
 * it; a side that is no number above zero leaves the box as it is.
 */
export function fittedInside(
  width: number,
  height: number,
  box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  if (!(width > 0 && height > 0 && box.w > 0 && box.h > 0)) return box;
  const scale = Math.min(box.w / width, box.h / height);
  const w = width * scale;
  const h = height * scale;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/**
 * Where a diagram's drawing goes: inside its card, DIAGRAM_INSET in, fitted whole and centered,
 * or null while it has none or its box has no finite size.
 */
export function diagramPicture(block: SceneBlock, height: number): PicturePlace | null {
  const bitmap = shownDrawing(block);
  const sized = block.w > 0 && height > 0 && Number.isFinite(block.w) && Number.isFinite(height);
  if (bitmap === null || !sized) return null;
  const inset = Math.min(DIAGRAM_INSET, block.w / 4, height / 4);
  const box = { x: inset, y: inset, w: block.w - inset * 2, h: height - inset * 2 };
  return { ...fittedInside(bitmap.width, bitmap.height, box), alpha: 1, bitmap };
}

/**
 * The most names a diagram's header keeps read for reuse before it lets them go.
 */
const MOST_NAMES = 512;

/**
 * The longest source whose name is kept for reuse, in characters: a longer one is read again each
 * time, which costs a short scan, so the names kept never hold more than a few megabytes of text.
 */
const LONGEST_KEPT_SOURCE = 4_096;

/**
 * Makes the header label of a diagram from the shared one: the title its source gives, else its
 * type as the placeholder (drawn in the subtle color). The name of a short source is kept, so a
 * frame that draws 200 diagrams reads none of them again.
 */
function titledLabel(shared: NameLabel | null): NameLabel | null {
  if (shared === null) return null;
  const named = new Map<string, { readonly text: string; readonly placeholder: boolean }>();
  const read = (source: string) => {
    const title = mermaidTitle(source);
    return Object.freeze(
      title === undefined
        ? { text: diagramTypeName(source), placeholder: true }
        : { text: title, placeholder: false },
    );
  };
  return Object.freeze({
    ...shared,
    text(block: SceneBlock) {
      if (block.text.length > LONGEST_KEPT_SOURCE) return read(block.text);
      const known = named.get(block.text);
      if (known !== undefined) return known;
      if (named.size >= MOST_NAMES) named.clear();
      const made = read(block.text);
      named.set(block.text, made);
      return made;
    },
  });
}

/**
 * The Mermaid diagram's drawing.
 */
export const MERMAID_DRAWING: BlockDrawing = Object.freeze({
  kind: "mermaid",
  // Its selection line follows its rounded corners (ADR-0418).
  selectionRadius: DIAGRAM_RADIUS,
  grip: HEADER_GRIP,
  // Its header names it by the title its source gives (a `%% title:` line or its front matter),
  // else by its diagram's type ("Flowchart") in the subtle color, since a diagram has no title
  // field (#1904).
  nameLabel: titledLabel(headerLabel(MERMAID)),
  clickEdits: false,
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void {
    drawCardShape(card, block, height, shapeLook(MERMAID, block.style, theme, ownLook(theme)), far);
    // The first draw shows the kit's skeleton in the card's own box, as its close-up card does.
    if (drawsSkeleton(block)) drawNodeBars(card, block.w, height, theme, SKELETON_NODES);
  },
  mapLook: (block: Pick<SceneBlock, "style">, theme: SceneTheme): MapLook =>
    cardMapLook(shapeLook(MERMAID, block.style, theme, ownLook(theme)), theme),
  textLook(block: SceneBlock, theme: SceneTheme): TextLook {
    if (shownDrawing(block) !== null || drawsSkeleton(block)) return { title: null, body: null };
    const style = textStyle(MERMAID, block.style, theme, ownLook(theme));
    return {
      title: {
        text: diagramCaption(block),
        x: CARD_PADDING,
        y: CARD_PADDING - 2,
        fill: style.color,
        // Drawn lighter, as the kit draws a hint.
        alpha: style.alpha * CAPTION_ALPHA,
        fontFamily: style.titleFontFamily,
        fontSize: CAPTION_SIZE,
        align: "left",
      },
      body: null,
    };
  },
  originalSize: () => null,
  picture: diagramPicture,
});
