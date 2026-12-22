/**
 * @module
 * How `board.clipboard.paste` plans against a board (#193, ADR-0095; #194, ADR-0096): what another
 * app put on the clipboard becomes blocks centered on a point, in a frame named or the frame under
 * that point, so an agent's paste and a person's Ctrl+V make the same blocks. Text, HTML or an
 * address becomes one note through `pastedNote`; spreadsheet cells become a grid of stickies, or
 * one note holding them as a Markdown table; lines of text `as` lines become a grid of stickies.
 * A lone web address becomes a link card (#181, ADR-0120), unless it is pasted as it is. Each
 * block is one add, text past one edit's length inserted after it, all in one change. The story
 * harness plans with `clipboardOperations` on its own board.
 */
import type { Board } from "@notorious/model";
import {
  type BlockDefinition,
  blockDefinition,
  type BlockStyle,
  BOARD_LINK,
  DEFAULT_STICKY_COLOR,
  embedCardHeight,
  LINK_CARD,
  MAX_MERMAID_PASTE,
  newLinkCardSize,
  NOTE,
  pastedMermaid,
  type StickyColor,
  stickySize,
  type StickySizeName,
  TEXT,
} from "@notorious/model/blocks";
import { addOperations, newCopyId } from "@notorious/model/fragment";
import { type BoardOperation, readEmbed, readHref } from "@notorious/protocol";
import { readBoardAddress } from "@notorious/protocol/blockLink";
import { cellSlots, lineSlots, markdownTable, PASTED_GAP, type PastedGrid } from "./pastedCells.ts";
import {
  normalizePasted,
  type PastedContent,
  pastedNote,
  pastedParagraph,
  singleUrl,
} from "./pastedText.ts";
import { CommandError } from "./registry.ts";

/**
 * How a paste lays out what it holds: cells as `stickies` or as a Markdown table in a note
 * (`text`), text as one sticky per line (`lines`), or text as the source of one Mermaid diagram
 * (`diagram`, #1905).
 */
export const PASTE_AS = Object.freeze(["stickies", "text", "lines", "diagram"] as const);

/**
 * One way of laying out a paste.
 */
export type PasteAs = (typeof PASTE_AS)[number];

/**
 * What `board.clipboard.paste` takes: exactly one of `text`, `html`, `url` and `table`, how to lay
 * it out, the board point it is centered on, and the frame it goes into (null for the board).
 */
export interface ClipboardPasteInput {
  readonly text?: string | undefined;
  readonly html?: string | undefined;
  readonly url?: string | undefined;
  readonly table?: readonly (readonly string[])[] | undefined;
  readonly as?: PasteAs | undefined;
  readonly asIs?: boolean | undefined;
  /**
   * Whether a lone address of a YouTube, Vimeo or Loom video becomes an embed (#182, ADR-0270)
   * rather than a plain link card. The page sets it from the Link previews setting.
   */
  readonly embed?: boolean | undefined;
  readonly at: { readonly x: number; readonly y: number };
  readonly parent?: string | null | undefined;
  /**
   * The color and size of the stickies a grid paste makes (#655): the sticky tool's choice in
   * Bulk mode. Left out, they are the sticky's own color at S.
   */
  readonly sticky?: PastedSticky | undefined;
}

/**
 * The color and size of pasted stickies, each the sticky's own when left out.
 */
export interface PastedSticky {
  readonly color?: StickyColor | undefined;
  readonly size?: StickySizeName | undefined;
}

/**
 * What a paste needs of the board it lands on: the innermost frame under a point, and a new id.
 */
export interface ClipboardPlace {
  frameAt(x: number, y: number): string | null;
  newId(): string;
  /**
   * The most text a sticky holds, past which a cell is pasted as a note in its slot; the
   * sticky's own limit when left out.
   */
  readonly stickyText?: number;
}

/**
 * The edits a paste makes and the blocks it adds, in order.
 */
export interface ClipboardPlan {
  readonly operations: BoardOperation[];
  readonly created: string[];
}

/**
 * The sticky's definition in this process, read when a grid is pasted: the stickies plugin's
 * (ADR-0384), which the app joins in every process that plans a board. A process with none pastes
 * each cell as a note in its slot.
 */
function stickyDefinition(): BlockDefinition | undefined {
  return blockDefinition("sticky");
}

/**
 * Refuses an input that names other than exactly one content, or a layout its content has none
 * of: cells as stickies or text, text as lines, nothing else.
 */
function checkInput(input: ClipboardPasteInput): void {
  const named = [input.text, input.html, input.url, input.table].filter((value) =>
    value !== undefined
  );
  if (named.length !== 1) {
    throw new CommandError("invalid", "Give exactly one of text, html, url and table to paste");
  }
  const as = input.as;
  const grid = input.table !== undefined
    ? as !== "text"
    : input.text !== undefined && as === "lines";
  // A color and size are for stickies: a paste that makes one note has none to give them.
  if (input.sticky !== undefined && !grid) {
    throw new CommandError(
      "invalid",
      "sticky: only a paste that makes stickies takes a color and size",
    );
  }
  if (as === undefined) return;
  const fits = input.table !== undefined
    ? as === "stickies" || as === "text"
    : input.text !== undefined && (as === "lines" || as === "diagram");
  if (!fits) throw new CommandError("invalid", `as: ${as} does not lay out this paste`);
}

/**
 * The style pasted stickies start with: the color asked for, none for the sticky's own.
 */
function stickyStyle(sticky: PastedSticky | undefined): BlockStyle | undefined {
  const color = sticky?.color;
  return color === undefined || color === DEFAULT_STICKY_COLOR ? undefined : { fill: color };
}

/**
 * The content of an input that pastes one note.
 */
function contentOf(input: ClipboardPasteInput): PastedContent {
  if (input.html !== undefined) return { html: input.html };
  if (input.url !== undefined) return { url: input.url };
  return { text: input.text ?? "", asIs: input.asIs };
}

/**
 * The address a paste stands for when it is one web address and nothing else (#181, ADR-0120):
 * plain text or a dropped address, unless the text is pasted as it is or laid out as lines; null
 * for anything else, which pastes as a note.
 */
export function pastedAddress(input: ClipboardPasteInput): string | null {
  const plain = input.asIs === true || input.as !== undefined ? undefined : input.text;
  const address = input.url ?? plain;
  if (address === undefined) return null;
  const url = singleUrl(normalizePasted(address));
  return url === null ? null : readHref(url.href) ?? null;
}

/**
 * The board a paste names when it is one board's own address and nothing else (#1882): plain
 * text or a dropped address, unless pasted as it is or laid out as lines.
 */
export function pastedBoard(input: ClipboardPasteInput): string | undefined {
  const plain = input.asIs === true || input.as !== undefined ? undefined : input.text;
  return readBoardAddress(input.url ?? plain);
}

/**
 * The board link a pasted board address makes, centered on `at`, in the frame named or under that
 * point: the same block `board.block.add` makes with its `target`, so a person's paste and an
 * agent's are one command. A board this vault does not hold, or this board itself, is still a
 * card, which says so ("Board not found", "Links to this board").
 */
function boardLinkPlan(
  board: string,
  input: ClipboardPasteInput,
  place: ClipboardPlace,
): ClipboardPlan {
  const id = place.newId();
  const parent = input.parent === undefined ? place.frameAt(input.at.x, input.at.y) : input.parent;
  const block = pastedBlock(id, BOARD_LINK, input.at, parent, { title: "", text: "" });
  return { operations: addOperations({ ...block, target: board }), created: [id] };
}

/**
 * The block a paste adds, `size` centered on `center`, in `parent`.
 */
function pastedBlock(
  id: string,
  definition: BlockDefinition,
  center: { readonly x: number; readonly y: number },
  parent: string | null,
  fields: { readonly title?: string; readonly text: string; readonly style?: BlockStyle },
  size = definition.defaultSize,
) {
  // A kind's default size unless asked for another; a note grows with its text as it is drawn.
  return {
    id,
    kind: definition.kind,
    x: Math.round(center.x - size.w / 2),
    y: Math.round(center.y - size.h / 2),
    w: size.w,
    h: size.h,
    ...fields,
    ...(parent === null ? {} : { parent }),
  };
}

/**
 * The stickies of a grid, centered on `at` a sticky's size (the size asked for, else S) and 20
 * units apart, in the color asked for; a cell too long for a sticky is a note in its slot.
 */
function gridPlan(
  grid: PastedGrid,
  input: ClipboardPasteInput,
  place: ClipboardPlace,
): ClipboardPlan {
  if (grid.slots.length === 0) return { operations: [], created: [] };
  // The stickies' size and color, then the grid's step and its top left corner about `at`.
  const sticky = stickyDefinition();
  const size = input.sticky?.size === undefined
    ? sticky?.defaultSize ?? stickySize("square", "S")
    : stickySize("square", input.sticky.size);
  const style = stickyStyle(input.sticky);
  const step = { x: size.w + PASTED_GAP, y: size.h + PASTED_GAP };
  const width = grid.columns * step.x - PASTED_GAP;
  const height = grid.rows * step.y - PASTED_GAP;
  const left = input.at.x - width / 2;
  const top = input.at.y - height / 2;
  const parent = input.parent === undefined ? place.frameAt(input.at.x, input.at.y) : input.parent;
  const operations: BoardOperation[] = [];
  const created: string[] = [];
  // Each slot is a sticky in its place, or a note there when its text is too long for one.
  for (const slot of grid.slots) {
    const id = place.newId();
    const center = {
      x: left + slot.column * step.x + size.w / 2,
      y: top + slot.row * step.y + size.h / 2,
    };
    // The most text a sticky holds, past which a cell is pasted as a note in its slot.
    const room = place.stickyText ?? sticky?.fields.maxText ?? Number.POSITIVE_INFINITY;
    const block = sticky !== undefined && slot.text.length <= room
      ? pastedBlock(id, sticky, center, parent, {
        text: slot.text,
        ...(style === undefined ? {} : { style }),
      }, size)
      : pastedBlock(id, NOTE, center, parent, { text: slot.text });
    operations.push(...addOperations(block));
    created.push(id);
  }
  return { operations, created };
}

/**
 * The edits a paste makes and the blocks it adds, or none when it holds nothing but space.
 */
export function clipboardOperations(
  input: ClipboardPasteInput,
  place: ClipboardPlace,
): ClipboardPlan {
  checkInput(input);
  if (input.table !== undefined && input.as !== "text") {
    return gridPlan(cellSlots(input.table), input, place);
  }
  if (input.text !== undefined && input.as === "lines") {
    return gridPlan(lineSlots(input.text), input, place);
  }
  // A board's own address makes a card that opens it (#1882), as the reference whiteboard's pasted
  // board address does.
  const board = input.table === undefined ? pastedBoard(input) : undefined;
  if (board !== undefined) return boardLinkPlan(board, input, place);
  const address = input.table === undefined ? pastedAddress(input) : null;
  if (address !== null) return cardPlan(address, input, place);
  // Mermaid source, fenced or opening with a diagram's keyword, is a diagram (#1905).
  const diagram = diagramPlan(input, place);
  if (diagram !== null) return diagram;
  // One plain paragraph is a text block, as the reference whiteboard's paste makes a text item
  // (ADR-0417 C4).
  const paragraph = input.text === undefined || input.asIs === true
    ? null
    : pastedParagraph(input.text);
  if (paragraph !== null) {
    const id = place.newId();
    const parent = input.parent === undefined
      ? place.frameAt(input.at.x, input.at.y)
      : input.parent;
    const block = pastedBlock(id, TEXT, input.at, parent, { text: paragraph });
    return { operations: addOperations(block), created: [id] };
  }
  const note = input.table === undefined
    ? pastedNote(contentOf(input))
    : pastedNote({ text: markdownTable(input.table), asIs: true });
  if (note === null) return { operations: [], created: [] };
  const id = place.newId();
  const parent = input.parent === undefined ? place.frameAt(input.at.x, input.at.y) : input.parent;
  const block = pastedBlock(id, NOTE, input.at, parent, { title: note.title, text: note.text });
  return { operations: addOperations(block), created: [id] };
}

/**
 * The Mermaid source a paste stands for: `as: "diagram"` takes any text as the source, refusing
 * one past the limit by name; plain text is a diagram when it opens as one (`pastedMermaid`);
 * text pasted as it is, laid out another way or from HTML is none.
 */
function mermaidSourceOf(input: ClipboardPasteInput): string | undefined {
  if (input.text === undefined) return undefined;
  if (input.as === "diagram") {
    const source = normalizePasted(input.text).trim();
    if (source.length > MAX_MERMAID_PASTE) {
      throw new CommandError(
        "invalid",
        `The diagram source is longer than ${MAX_MERMAID_PASTE.toLocaleString("en-US")} characters`,
      );
    }
    return source === "" ? undefined : source;
  }
  return input.as === undefined && input.asIs !== true ? pastedMermaid(input.text) : undefined;
}

/**
 * The diagram a paste of Mermaid source makes, centered on `at`, in the frame named or under that
 * point (#1905); null for a paste that is no diagram, or while the diagrams plugin is off, when
 * the paste is a note as it was.
 */
function diagramPlan(input: ClipboardPasteInput, place: ClipboardPlace): ClipboardPlan | null {
  const source = mermaidSourceOf(input);
  const definition = blockDefinition("mermaid");
  if (source === undefined) return null;
  if (definition === undefined) {
    if (input.as === "diagram") {
      throw new CommandError("invalid", "Mermaid diagrams are turned off");
    }
    return null;
  }
  const id = place.newId();
  const parent = input.parent === undefined ? place.frameAt(input.at.x, input.at.y) : input.parent;
  const block = pastedBlock(id, definition, input.at, parent, { text: source });
  return { operations: addOperations(block), created: [id] };
}

/**
 * The link card a lone address makes, centered on `at`, in the frame named or under that point.
 */
function cardPlan(
  address: string,
  input: ClipboardPasteInput,
  place: ClipboardPlace,
): ClipboardPlan {
  const id = place.newId();
  const parent = input.parent === undefined ? place.frameAt(input.at.x, input.at.y) : input.parent;
  // A video is an embed when asked, 16:9 at the card's width.
  const embed = input.embed === true && readEmbed(address) !== undefined;
  // A card is the reference whiteboard's, with room for a video's thumbnail at its top (fiveStars
  // parity/linkCard.md).
  const size = embed
    ? { w: LINK_CARD.defaultSize.w, h: embedCardHeight(LINK_CARD.defaultSize.w) }
    : newLinkCardSize(address);
  const style: BlockStyle = embed ? { linkView: "embed" } : {};
  const fields = { title: "", text: "", ...(embed ? { style } : {}) };
  const block = pastedBlock(id, LINK_CARD, input.at, parent, fields, size);
  return { operations: addOperations({ ...block, href: address }), created: [id] };
}

/**
 * The edits `board.clipboard.paste` makes on `board`.
 */
export function planClipboardPaste(input: ClipboardPasteInput, board: Board): BoardOperation[] {
  const made = new Set<string>();
  return clipboardOperations(input, {
    frameAt: (x, y) => board.frameAt(x, y),
    newId: () => {
      const id = newCopyId(
        "b",
        (taken) => made.has(taken) || board.hasBlock(taken) || board.hasConnector(taken),
      );
      made.add(id);
      return id;
    },
  }).operations;
}
