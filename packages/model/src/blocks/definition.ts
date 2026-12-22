/**
 * @module
 * What the board's data knows about one kind of block: its nouns, sizes, resize rule, layer,
 * marquee rule, text fields, style, containment, Solve, default title and exports. Each
 * kind defines itself once (note.ts, sticky.ts, frame.ts) through `defineBlock`, which checks
 * the definition when the table is built, so a bad definition fails every test run and never
 * reaches a person (docs/architecture/block-modules.md).
 */
import { ArgumentError } from "@notorious/validation/errors";
import {
  BLOCK_KINDS,
  type BlockKind,
  type BlockStyle,
  type FramePreset,
  type ImageAsset,
  type LineFormat,
  type TableData,
  type TextMark,
} from "@notorious/protocol";
import type { Block, BlockInput } from "./block.ts";
import type { ExportLineResult, MarkdownFile } from "./exportParts.ts";
import type { ExportLinks } from "./links.ts";
import { declarationProblem, type StyleDeclarations } from "./style.ts";
import { interactionProblem, type InteractionRow } from "./interaction.ts";
import type { RichTextRule } from "./textMarks.ts";
import { CSV_STYLE_COLUMNS } from "./exportParts.ts";

/**
 * A width and a height in board units.
 */
export interface Size {
  readonly w: number;
  readonly h: number;
}

/**
 * How a block's handles change it: any size (eight handles); the same proportions (four
 * corners); the width only, the height following its text (the two sides); both of the last
 * two, a side setting the width and a corner scaling the block and its type size together (a
 * text block's six handles, ADR-0079); or any size whose height is a minimum, the block drawn
 * taller when its content needs it (a note's eight handles, ADR-0087).
 */
export type ResizeRule =
  | "free"
  | "keep-ratio"
  | "width-reflow"
  | "width-or-scale"
  | "grows-with-content";

/**
 * Where a block stacks and what its inside is: a container (a frame) sits under every card
 * and its inside is board; a card is hit wherever it is drawn.
 */
export type BlockLayer = "container" | "card";

/**
 * What a marquee needs to select the block: to touch it, or to contain all of it.
 */
export type MarqueeRule = "touch" | "contain";

/**
 * What a block's stored title is on screen: a heading row, a bold first line shown only when
 * set, a name in a band above the block, a caption under it shown only when set (an image), or
 * nothing.
 */
export type TitleRole = "heading" | "optional-line" | "name" | "caption" | "none";

/**
 * The text a block holds, which decides what can be edited where it sits and what the server
 * accepts for it.
 */
export interface BlockFields {
  readonly title: TitleRole;
  /**
   * Whether the block has body text (the stored `text`).
   */
  readonly body: boolean;
  /**
   * Whether the block folds down to its title row (docs/features/collapsible-cards.md).
   */
  readonly collapsible: boolean;
  /**
   * Whether the block points at another board of the vault by its document id, the stored
   * `target` (a board link, ADR-0072). Only such a kind takes a target, and it needs one.
   */
  readonly target: boolean;
  /**
   * The most characters its body holds, when that is fewer than every block's limit (`MAX_TEXT`):
   * a shape's 6,000, as the reference whiteboard's (ADR-0082). Left out for the block limit.
   */
  readonly maxText?: number;
  /**
   * Whether the block takes a preset, hidden content and clipping, the stored `preset`,
   * `contentHidden` and `clip` (a frame, ADR-0090). Left out for a kind that takes none.
   */
  readonly framing?: boolean;
  /**
   * Whether the block is drawn from points it holds, the stored `points` (a stroke, ADR-0106): such
   * a kind needs them, and every other kind refuses them. Left out for a kind that holds none.
   */
  readonly points?: boolean;
  /**
   * Whether the block shows a picture it holds, the stored `image` (an image, ADR-0117): such a
   * kind needs one, and every other kind refuses it. Left out for a kind that holds none.
   */
  readonly image?: boolean;
  /**
   * The content types the block may point at, the stored `content: { asset }` (a heavy kind,
   * ADR-0404 §2): a table's dataset, say. Left out for a kind that holds no content document.
   */
  readonly content?: readonly string[];
  /**
   * Whether the block is a link card (#181, ADR-0120): its stored `href`, which any block may hold,
   * is what it stands for, so such a kind needs one when it is added and refuses to lose it. Left
   * out for a kind whose link is optional.
   */
  readonly linkCard?: boolean;
  /**
   * The marks its body takes and whether its lines may be list items (ADR-0121): a sticky's, a
   * text block's and a shape's. Left out for a kind whose body is plain text, a note's above all,
   * which is a Solve document holding its emphasis and lists as Markdown.
   */
  readonly richText?: RichTextRule;
  /**
   * Whether the block carries the board's tags (a sticky, #231, ADR-0123); every other kind
   * refuses them. Left out for a kind that carries none.
   */
  readonly tags?: boolean;
  /**
   * Whether the block is a group (#188, ADR-0126): a box with no content of its own around the
   * blocks that name it as their `parent`, its members, which move, resize and stack as one. Left
   * out for every other kind.
   */
  readonly members?: boolean;
  /**
   * Whether the block records who last changed its text, the stored `author` (a sticky, #206,
   * ADR-0185). The server writes it from the writer of the change, never from an edit; every other
   * kind refuses to keep one. Left out for a kind that records none.
   */
  readonly author?: boolean;
  /**
   * Whether a vote counts dots on the block when the vote names no kinds (#1010, ADR-0243): the
   * note and the sticky, the cards a workshop votes on. Left out for a kind a vote ignores unless
   * it is named.
   */
  readonly votes?: boolean;
  /**
   * Whether the block is a stamp (#1310, ADR-0330): a mark from a fixed set, its stamp held in its
   * style, that the add tool places at every click while it stays in use, and that Select similar
   * matches by its stamp. Left out for every other kind.
   */
  readonly stamp?: boolean;
  /**
   * Whether the block is a table (#1250, ADR-0331), holding typed columns and rows, the stored
   * `table`; every other kind refuses one. Left out for a kind that holds none.
   */
  readonly table?: boolean;
  /**
   * Whether the block's body is the source of a diagram the page draws (a Mermaid diagram, #1263,
   * ADR-0334): plain text every writer edits, drawn through the diagram interface and exported as
   * its source, SVG and PNG. Left out for every other kind.
   */
  readonly diagram?: boolean;
}

/**
 * A block's node in a JSON Canvas file, without its place, which every kind writes the same.
 */
export type JsonCanvasNode =
  | ({ readonly type: "text"; readonly text: string } & CanvasStyle)
  | ({ readonly type: "file"; readonly file: string } & CanvasStyle)
  | ({ readonly type: "link"; readonly url: string } & CanvasStyle)
  | ({ readonly type: "group"; readonly label: string } & CanvasStyle & CanvasFrame);

/**
 * What a frame's group node carries of its format (ADR-0090), only when it is not the default:
 * its preset, and whether it hides and clips its content. Other tools ignore it; an import reads
 * it back.
 */
export interface CanvasFrame {
  readonly notoriousFrame?: {
    readonly preset?: FramePreset;
    readonly contentHidden?: true;
    readonly clip?: true;
  };
}

/**
 * What a node carries of its block's look: `color`, as JSON Canvas and the tools that read it
 * draw it, and, for a styled block, the kind and the style under `notorious`, which only
 * Notorious reads, so a round trip keeps every field (ADR-0056). A board link also carries its
 * `target` there, the linked board's document id (ADR-0072).
 */
export interface CanvasStyle {
  readonly color?: string;
  readonly notorious?: {
    readonly kind: BlockKind;
    readonly style: BlockStyle;
    readonly target?: string;
    readonly points?: number[];
    /**
     * An image's picture, alt text and caption (ADR-0117).
     */
    readonly image?: ImageAsset;
    readonly alt?: string;
    readonly caption?: string;
    /**
     * A link card's title (ADR-0120), which a `link` node has nowhere else to keep.
     */
    readonly title?: string;
    /**
     * The plain text of a block with rich text, and its marks and lines (ADR-0121), beside the
     * Markdown the node's own text holds.
     */
    readonly text?: string;
    readonly marks?: readonly TextMark[];
    readonly lines?: readonly LineFormat[];
    /**
     * A table's whole data (ADR-0331), beside the Markdown table the node's own text holds.
     */
    readonly table?: TableData;
  };
}

/**
 * Where a block read from a file goes: its id and its place and size.
 */
export type BlockPlace = Pick<BlockInput, "id" | "x" | "y" | "w" | "h">;

/**
 * How a kind is written in, and read from, each format. Keyed by format, so adding a format
 * fails to compile until every kind says what it writes or why it writes nothing
 * (AGENTS.md, Export, never lock-in). Image export is drawn by the canvas from the kind's
 * drawing, so it is not here. `links` tells a board link what its target stands for in the
 * export (links.ts); every other kind leaves it unread, and without it every link is written as
 * not found.
 */
export interface BlockFormats {
  readonly jsonCanvas: {
    write(
      block: Block,
      results: readonly ExportLineResult[],
      links?: ExportLinks,
    ): JsonCanvasNode;
    /**
     * The block a JSON Canvas node at `place` imports as, or null when the node is not this
     * kind's.
     */
    read(node: JsonCanvasNode, place: BlockPlace): BlockInput | null;
  };
  /**
   * A file of its own, named by its title; an entry in one file per section; or nothing, with
   * the reason.
   */
  readonly markdown:
    | { readonly file: (block: Block, results: readonly ExportLineResult[]) => MarkdownFile }
    | {
      readonly section: string;
      entry(block: Block, results: readonly ExportLineResult[], links?: ExportLinks): string;
    }
    | { readonly none: string };
  /**
   * A row of the kind's table, one cell for each of its `columns`, or nothing, with the reason.
   * The board's CSV export writes a table per kind, each row led by the block's id and place
   * (`CSV_PLACE_COLUMNS`), so a kind names only the columns that are its own.
   */
  readonly csv:
    | {
      readonly columns: readonly string[];
      row(
        block: Block,
        links?: ExportLinks,
        results?: readonly ExportLineResult[],
      ): readonly string[];
      /**
       * A CSV file of the block's own, named by its title, beside the kind's table: a table's
       * rows and columns (ADR-0331). Left out for a kind whose row says everything.
       */
      file?(block: Block): {
        readonly title: string;
        readonly rows: readonly (readonly string[])[];
      };
    }
    | { readonly none: string };
}

/**
 * The columns every row of a CSV export starts with, before the kind's own: the block's id, its
 * place and size, unturned and rounded, and whether it is locked in place.
 */
export const CSV_PLACE_COLUMNS = ["id", "x", "y", "width", "height", "locked"] as const;

/**
 * Everything the board's data knows about one kind of block.
 */
export interface BlockDefinition<K extends BlockKind = BlockKind> {
  readonly kind: K;
  /**
   * The bare word and the word with its article, for messages and descriptions:
   * "sticky" and "a sticky", "image" and "an image", and the plural for counts, "stickies".
   */
  readonly noun: { readonly bare: string; readonly indefinite: string; readonly plural: string };
  /**
   * The size a new block of the kind starts at.
   */
  readonly defaultSize: Size;
  /**
   * The smallest a handle may make the block.
   */
  readonly minimumSize: Size;
  readonly resize: ResizeRule;
  readonly layer: BlockLayer;
  readonly marquee: MarqueeRule;
  readonly fields: BlockFields;
  /**
   * The style fields the kind takes, each with its default, the values it allows and its
   * toolbar group (style.ts). A field left out is one the kind refuses.
   */
  readonly style: StyleDeclarations;
  /**
   * Whether other blocks can sit inside it.
   */
  readonly canContain: boolean;
  /**
   * The marks a block of the kind is written between in the relationship text agents read
   * (ADR-0320), so its kind reads from its shape: `[` `]` for a sticky, `[[` `]]` for a note,
   * `([` `])` for a shape. A kind without them is written in `[` `]` with its kind named before
   * its label (`image: Plan`).
   */
  readonly relationshipMarks?: readonly [string, string];
  /**
   * Whether Solve works out its body, line by line.
   */
  readonly solve: boolean;
  /**
   * Whether the block turns, holding a `rotation` in degrees about its center (ADR-0104): shapes
   * and text do, as in the reference whiteboard; notes, stickies, board links and frames do not,
   * and a rotation sent for one is refused by name. A container never turns.
   */
  readonly rotatable: boolean;
  /**
   * Whether the block flips, holding `flipX` and `flipY` while it is mirrored about its center
   * (#163, ADR-0218): shapes and images do, as in a design tool; stickies, notes, frames, text
   * blocks, board links, drawings and groups do not, since a mirror of their text reads backwards,
   * and a flip sent for one is refused by name. A container never flips.
   */
  readonly flips: boolean;
  /**
   * The size "Scale to original size" sets the block back to (#78), or null for a kind that has
   * none, whose row is hidden: a frame, which reference whiteboard does not scale, and a text
   * block, whose size is its text's. An image answers its picture's own size (ADR-0117).
   */
  originalSize(
    block: Readonly<
      Pick<Block, "w" | "h" | "image"> & {
        style?: Block["style"] | undefined;
        href?: string | undefined;
        table?: Block["table"] | undefined;
      }
    >,
  ): Size | null;
  /**
   * The title a new block of this kind starts with, given the titles already on the board.
   */
  defaultTitle(existing: readonly string[]): string;
  /**
   * The style a block of this kind is added with, where its declared default is stored rather than
   * drawn from the kit's own look (a frame's white fill, V8, #3492). A kind that sets none is
   * added with no style.
   */
  readonly newStyle?: Block["style"];
  readonly formats: BlockFormats;
  /**
   * The kind's row of the one interaction model (design specification §4.23.21, ADR-0417): its
   * text in place, typing, double click and Enter, what a new block does, what its add tool's drag
   * draws, its connection dots and its own menu rows. The shared gestures and menus read it; the
   * kind handles no press, double click, Enter or menu itself.
   */
  readonly interaction: InteractionRow;
}

/**
 * Why a definition was refused, naming its kind.
 */
function refuse(kind: unknown, problem: string): never {
  throw new ArgumentError({ message: `the ${String(kind)} block definition ${problem}` });
}

/**
 * Checks a size: both sides finite and above zero.
 */
function checkSize(kind: string, size: Size, name: string): void {
  const usable = (side: unknown) => typeof side === "number" && Number.isFinite(side) && side > 0;
  if (!usable(size?.w) || !usable(size?.h)) refuse(kind, `has a ${name} that is not a size`);
}

/**
 * Freezes a value and every object and array inside it, so no caller can change a definition
 * after it is checked.
 */
function freezeDeep<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  for (const key of Reflect.ownKeys(value)) {
    freezeDeep(Reflect.get(value, key));
  }
  return Object.freeze(value);
}

/**
 * Checks and freezes a definition: a kind the protocol lists, nouns, sizes finite and
 * positive, a text limit that is a count, the smallest no larger than the default, a container that contains and a card
 * that does not, and style defaults inside their own declarations. Throws when the
 * table is built, never later.
 */
export function defineBlock<K extends BlockKind>(
  definition: BlockDefinition<K>,
): BlockDefinition<K> {
  const kind = definition.kind;
  // Its name and nouns, then its sizes, layer and style, then its exports.
  if (!BLOCK_KINDS.some((listed) => listed === kind)) refuse(kind, "names no kind");
  const { bare, indefinite, plural } = definition.noun;
  if ([bare, indefinite, plural].includes("")) refuse(kind, "has no noun");
  checkSize(kind, definition.defaultSize, "default size");
  checkSize(kind, definition.minimumSize, "smallest size");
  const maxText = definition.fields.maxText;
  if (maxText !== undefined && !(Number.isInteger(maxText) && maxText > 0)) {
    refuse(kind, "has a text limit that is not a whole number above zero");
  }
  const { defaultSize, minimumSize } = definition;
  if (minimumSize.w > defaultSize.w || minimumSize.h > defaultSize.h) {
    refuse(kind, "has a smallest size above its default size");
  }
  if (definition.canContain !== (definition.layer === "container")) {
    refuse(kind, "contains blocks only if it is a container");
  }
  if (definition.rotatable && definition.layer === "container") {
    refuse(kind, "turns, which a container never does");
  }
  if (definition.flips && definition.layer === "container") {
    refuse(kind, "flips, which a container never does");
  }
  // A group stacks among the cards it gathers and turns only through them (ADR-0126).
  if (definition.fields.members === true && (definition.layer !== "card" || definition.rotatable)) {
    refuse(kind, "gathers members, which only a card that does not turn does");
  }
  const problem = declarationProblem(definition.style);
  if (problem !== null) refuse(kind, problem);
  const interaction = interactionProblem(definition.interaction);
  if (interaction !== null) refuse(kind, interaction);
  // The exports a kind writes: a CSV table needs columns it can write under.
  const csvProblem = csvColumnsProblem(definition.formats.csv);
  if (csvProblem !== null) refuse(kind, csvProblem);
  return freezeDeep({ ...definition });
}

/**
 * What is wrong with a kind's CSV columns, or null: a table needs at least one column, each named,
 * none twice and none taken by the place and style columns every row starts with.
 */
function csvColumnsProblem(csv: BlockFormats["csv"]): string | null {
  if ("none" in csv) return csv.none.trim() === "" ? "writes no CSV and gives no reason" : null;
  const columns = csv.columns;
  if (!Array.isArray(columns) || columns.length === 0) return "has a CSV table with no columns";
  const names = new Set<string>([...CSV_PLACE_COLUMNS, ...CSV_STYLE_COLUMNS]);
  for (const column of columns) {
    if (typeof column !== "string" || column.trim() === "") return "has an unnamed CSV column";
    if (names.has(column)) return `names the CSV column ${column} twice`;
    names.add(column);
  }
  return null;
}
