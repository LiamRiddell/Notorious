/**
 * @module
 * A table block's data as it travels (#1250, ADR-0331): its typed columns, its rows with their
 * cells and attached files, and how it is shown (sorted, filtered, grouped, as a grid or as
 * cards). Every list is bounded, every id is a short plain word that can never be a prototype
 * name, and a cell is plain text the column's type reads (`@notorious/model` checks the type on
 * every write). The bytes of an attached file never travel with the board: a row names the vault
 * blob that holds it, as an image does (ADR-0117).
 */
import {
  dictionary,
  type Infer,
  type InferReadonly,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  refine,
  text,
  variant,
} from "@notorious/validation";
import { STACK_KEY } from "./stackKey.ts";
import { IMAGE_ASSET_PATTERN } from "./imageAsset.ts";

/**
 * The types a column holds: plain text, a number, a calendar date, one of the column's choices,
 * a person's name, or a web or email address.
 */
export const TABLE_COLUMN_TYPES = Object.freeze(
  ["text", "number", "date", "choice", "person", "link"] as const,
);

/**
 * One of the types a column holds.
 */
export type TableColumnType = (typeof TABLE_COLUMN_TYPES)[number];

/**
 * The most columns one table holds.
 */
export const MAX_TABLE_COLUMNS = 50;

/**
 * The most rows one table holds: a table sized for a board, as data-sources.md plans.
 */
export const MAX_TABLE_ROWS = 1_000;

/**
 * The longest one cell's text.
 */
export const MAX_CELL_TEXT = 1_000;

/**
 * The most text all of a table's cells hold together: what one edit carries
 * (`MAX_OPERATION_TEXT`), so a removed table always comes back whole with one undo and a copy of
 * it always pastes.
 */
export const MAX_TABLE_TEXT = 100_000;

/**
 * The longest column name.
 */
export const MAX_COLUMN_NAME = 120;

/**
 * The most choices one choice column offers.
 */
export const MAX_TABLE_CHOICES = 50;

/**
 * The longest name of a choice.
 */
export const MAX_CHOICE_NAME = 60;

/**
 * The longest person's name a person cell holds, as long as a writer's name.
 */
export const MAX_PERSON_NAME = 80;

/**
 * The most files one row holds.
 */
export const MAX_ROW_FILES = 20;

/**
 * The longest name of a row's file.
 */
export const MAX_FILE_NAME = 255;

/**
 * The largest file a row holds: 100 MB.
 */
export const MAX_ROW_FILE_BYTES = 100 * 1024 * 1024;

/**
 * The most filters one table's view applies at once, all of them together.
 */
export const MAX_TABLE_FILTERS = 8;

/**
 * The narrowest a column is, in board units.
 */
export const MIN_COLUMN_WIDTH = 60;

/**
 * The widest a column is, in board units.
 */
export const MAX_COLUMN_WIDTH = 800;

/**
 * The width a column has when it names none, in board units.
 */
export const DEFAULT_COLUMN_WIDTH = 160;

/**
 * A column, row or choice id: 1 to 32 letters, digits and `-`. No `_`, so no id is ever
 * `__proto__` or another name every object inherits, and no `.`, which separates the parts of
 * the keys a table is stored under.
 */
export const TABLE_PART_PATTERN = /^[A-Za-z0-9-]{1,32}$/;

/**
 * A column, row or choice id.
 */
export const TABLE_PART_ID = text({
  max: 32,
  pattern: TABLE_PART_PATTERN,
  description: "A column, row or choice id: 1 to 32 letters, digits and -",
});

/**
 * The colors a choice is drawn in, by the names the kit's tags use.
 */
export const TABLE_CHOICE_COLORS = Object.freeze(
  ["gray", "red", "orange", "yellow", "green", "blue", "purple", "pink"] as const,
);

/**
 * One of the colors a choice is drawn in.
 */
export type TableChoiceColor = (typeof TABLE_CHOICE_COLORS)[number];

/**
 * The file types a row holds, by the extension of the vault blob holding the file: the
 * extensions the vault stores blobs under (`BLOB_EXTENSIONS` in `@notorious/vault`), which its
 * tests hold to this list.
 */
export const TABLE_FILE_EXTENSIONS = Object.freeze(
  [
    "png",
    "jpg",
    "gif",
    "webp",
    "avif",
    "bmp",
    "svg",
    "pdf",
    "mp4",
    "webm",
    "mp3",
    "wav",
    "csv",
    "txt",
    "json",
    "bin",
  ] as const,
);

/**
 * What a row's file may name (#1985, ADR-0486): the registry asset that holds it, as its
 * 26-character id and one of the extensions above (`<id>.pdf`), or a blob name an older board
 * kept, 64 lowercase hex digits of the SHA-256 of its bytes and the extension. The extension is a
 * hint the core wrote from the bytes it sniffed and is never trusted; it can name nothing outside
 * `blobs/`.
 */
export const ROW_FILE_ASSET_PATTERN = new RegExp(
  `^(?:[0-9a-f]{64}|[0-9A-HJKMNP-TV-Z]{26})\\.(?:${TABLE_FILE_EXTENSIONS.join("|")})$`,
);

/**
 * Whether a row's file is a picture its card can show and its cover can be: a blob an image may
 * point at (`IMAGE_ASSET_PATTERN`), so it is read and drawn as an image's picture is.
 */
export function isPictureAsset(asset: string): boolean {
  return IMAGE_ASSET_PATTERN.test(asset);
}

/**
 * One of the file types a row holds, by its blob's extension.
 */
export type TableFileExtension = (typeof TABLE_FILE_EXTENSIONS)[number];

/**
 * The extension of the blob a row's file points at, or null for a name that is no row file's.
 */
export function rowFileExtension(asset: string): TableFileExtension | null {
  if (!ROW_FILE_ASSET_PATTERN.test(asset)) return null;
  const extension = asset.slice(asset.lastIndexOf(".") + 1);
  return TABLE_FILE_EXTENSIONS.find((each) => each === extension) ?? null;
}

/**
 * The longest a row file's bytes are as base64: four characters for every three bytes.
 */
export const MAX_ROW_FILE_BASE64 = Math.ceil(MAX_ROW_FILE_BYTES / 3) * 4;

/**
 * A row file's bytes as base64, as they cross from the page or an agent to the core (#1411): the
 * standard alphabet with its padding, at most `MAX_ROW_FILE_BASE64` characters. An empty file is
 * an empty text.
 */
export const ROW_FILE_DATA = refine(
  text({
    max: MAX_ROW_FILE_BASE64,
    pattern: /^(?:[A-Za-z0-9+/]+={0,2})?$/,
    description: "The file's bytes in base64, at most 100 MB",
  }),
  (data) => data.length % 4 === 0,
  "must be base64, padded to a multiple of four characters",
);

/**
 * The name a file came in under, as the page or an agent gives it before the core cleans it
 * (`rowFileName` in `@notorious/model`): any text up to a long path, never empty.
 */
export const ROW_FILE_GIVEN_NAME = text({
  max: 1_024,
  min: 1,
  description: "The file's name, as it was on the computer it came from",
});

/**
 * One choice a choice column offers: its id, which cells store, its name and its color.
 */
export const TABLE_CHOICE = object({
  id: TABLE_PART_ID,
  name: text({ max: MAX_CHOICE_NAME, min: 1, description: "The choice's name" }),
  color: optional(oneOf(TABLE_CHOICE_COLORS, "The choice's color")),
});

/**
 * One choice a choice column offers.
 */
export type TableChoice = InferReadonly<typeof TABLE_CHOICE>;

/**
 * Whether no two of a column's choices share an id or a name.
 */
function choicesDiffer(choices: readonly TableChoice[] | undefined): boolean {
  if (choices === undefined) return true;
  const ids = new Set(choices.map((choice) => choice.id));
  const names = new Set(choices.map((choice) => choice.name.trim().toLowerCase()));
  return ids.size === choices.length && names.size === choices.length;
}

/**
 * A column: its id, its name, the type its cells hold, its place among the columns (a stacking
 * key, so two people adding columns at once both keep theirs), the choices of a choice column and
 * its width.
 */
export const TABLE_COLUMN = refine(
  object({
    id: TABLE_PART_ID,
    name: text({ max: MAX_COLUMN_NAME, description: "The column's name" }),
    type: oneOf(TABLE_COLUMN_TYPES, "The type its cells hold"),
    order: STACK_KEY,
    choices: optional(list(TABLE_CHOICE, { max: MAX_TABLE_CHOICES })),
    width: optional(number({
      min: MIN_COLUMN_WIDTH,
      max: MAX_COLUMN_WIDTH,
      whole: true,
      description: "The column's width in board units",
    })),
  }),
  (column) => choicesDiffer(column.choices),
  "must not name a choice twice",
);

/**
 * A column.
 */
export type TableColumn = InferReadonly<typeof TABLE_COLUMN>;

/**
 * One cell's text, which the column's type reads.
 */
export const CELL_VALUE = text({ max: MAX_CELL_TEXT, description: "The cell's text" });

/**
 * A row's cells by column id; a column left out is empty.
 */
export const TABLE_CELLS = dictionary(CELL_VALUE, {
  max: MAX_TABLE_COLUMNS,
  names: TABLE_PART_PATTERN,
  description: "The row's cells, by column id",
});

/**
 * The fields of a row's file: the vault blob holding it, its name, its size in bytes, a picture's
 * size in pixels and whether it is the row's cover.
 */
export const ROW_FILE_FIELDS = Object.freeze({
  asset: text({
    max: 69,
    pattern: ROW_FILE_ASSET_PATTERN,
    description: "The registry asset holding the file: its id and its extension",
  }),
  name: text({ max: MAX_FILE_NAME, min: 1, description: "The file's name" }),
  bytes: number({ min: 0, max: MAX_ROW_FILE_BYTES, whole: true, description: "Its size" }),
  width: optional(number({ min: 1, max: 65_535, whole: true })),
  height: optional(number({ min: 1, max: 65_535, whole: true })),
  cover: optional(literal(true)),
});

/**
 * A row's file: the vault blob holding it, its name, its size in bytes, a picture's size in
 * pixels and whether it is the row's cover.
 */
export const ROW_FILE = object(ROW_FILE_FIELDS);

/**
 * A row's file.
 */
export type RowFile = InferReadonly<typeof ROW_FILE>;

/**
 * Whether at most one of a row's files is its cover, and that one a picture.
 */
function oneCover(files: readonly RowFile[]): boolean {
  const covers = files.filter((file) => file.cover === true);
  return covers.length <= 1 && covers.every((file) => isPictureAsset(file.asset));
}

/**
 * A row's files in their order, at most one of them its cover.
 */
export const ROW_FILES = refine(
  list(ROW_FILE, { max: MAX_ROW_FILES, description: "The row's files, in order" }),
  oneCover,
  "must have at most one cover, and that one a picture",
);

/**
 * A row: its id, its place among the rows, its cells and its files.
 */
export const TABLE_ROW = object({
  id: TABLE_PART_ID,
  order: STACK_KEY,
  cells: TABLE_CELLS,
  files: optional(ROW_FILES),
});

/**
 * A row.
 */
export type TableRow = InferReadonly<typeof TABLE_ROW>;

/**
 * Which way a sort goes.
 */
export const TABLE_SORT_DIRECTIONS = Object.freeze(["ascending", "descending"] as const);

/**
 * Which way a sort goes.
 */
export type TableSortDirection = (typeof TABLE_SORT_DIRECTIONS)[number];

/**
 * What a filter asks of a cell: that it contains, is or is not some text, is empty or not, or
 * is above or below a number or a date.
 */
export const TABLE_FILTER_TESTS = Object.freeze(
  ["contains", "is", "isNot", "empty", "notEmpty", "above", "below"] as const,
);

/**
 * What a filter asks of a cell.
 */
export type TableFilterTest = (typeof TABLE_FILTER_TESTS)[number];

/**
 * How the rows are laid out: a grid, or a card for each row with its cover on top.
 */
export const TABLE_LAYOUTS = Object.freeze(["grid", "cards"] as const);

/**
 * How the rows are laid out.
 */
export type TableLayout = (typeof TABLE_LAYOUTS)[number];

/**
 * The sort a table is shown in: a column and a direction.
 */
export const TABLE_SORT = object({
  column: TABLE_PART_ID,
  direction: oneOf(TABLE_SORT_DIRECTIONS, "ascending or descending"),
});

/**
 * One filter: a column, a test and the text the test compares with.
 */
export const TABLE_FILTER = object({
  column: TABLE_PART_ID,
  test: oneOf(TABLE_FILTER_TESTS, "What the cell must be"),
  value: optional(CELL_VALUE),
});

/**
 * One filter.
 */
export type TableFilter = InferReadonly<typeof TABLE_FILTER>;

/**
 * How a table is shown, the same for everyone: its sort, its filters, the column its rows are
 * grouped by and its layout. Each left out is none, and the grid. It never changes what the
 * table holds or what an export writes.
 */
export const TABLE_VIEW = object({
  sort: optional(TABLE_SORT),
  filters: optional(list(TABLE_FILTER, { max: MAX_TABLE_FILTERS })),
  group: optional(TABLE_PART_ID),
  layout: optional(oneOf(TABLE_LAYOUTS, "grid or cards")),
});

/**
 * How a table is shown.
 */
export type TableView = InferReadonly<typeof TABLE_VIEW>;

/**
 * Whether no two items share an id.
 */
function idsDiffer(items: readonly { readonly id: string }[]): boolean {
  return new Set(items.map((item) => item.id)).size === items.length;
}

/**
 * A table's whole data, as a new block, a copy and a read carry it: its columns and its rows,
 * each in order, and its view.
 */
export const TABLE_DATA = refine(
  object({
    columns: list(TABLE_COLUMN, { max: MAX_TABLE_COLUMNS }),
    rows: list(TABLE_ROW, { max: MAX_TABLE_ROWS }),
    view: optional(TABLE_VIEW),
  }),
  (table) => idsDiffer(table.columns) && idsDiffer(table.rows),
  "must not name a column or a row twice",
);

/**
 * A table's whole data.
 */
export type TableData = InferReadonly<typeof TABLE_DATA>;

/**
 * A table's whole data as an edit is built from it, its lists its own to fill.
 */
export type TableSpecification = Infer<typeof TABLE_DATA>;

/**
 * One change to a table, the `edit` a `tableEdit` edit carries:
 *
 * - `column` adds a column or sets one whole (its name, type, place, choices and width), with
 *   `cells` writing its cells by row id, which an undo of its removal puts back;
 * - `columnRemove` takes a column and its cells away;
 * - `row` adds a row or moves one to `order`, with `cells` and `files` writing those of it;
 * - `rowRemove` takes a row with its cells and files away;
 * - `cell` sets one cell, or empties it with null;
 * - `view` sets how the table is shown, whole;
 * - `files` sets a row's files, whole and in order.
 */
export const TABLE_EDIT = variant("change", [
  object({
    change: literal("column"),
    column: TABLE_COLUMN,
    cells: optional(dictionary(CELL_VALUE, { max: MAX_TABLE_ROWS, names: TABLE_PART_PATTERN })),
  }),
  object({ change: literal("columnRemove"), column: TABLE_PART_ID }),
  object({
    change: literal("row"),
    row: TABLE_PART_ID,
    order: STACK_KEY,
    cells: optional(TABLE_CELLS),
    files: optional(ROW_FILES),
  }),
  object({ change: literal("rowRemove"), row: TABLE_PART_ID }),
  object({
    change: literal("cell"),
    row: TABLE_PART_ID,
    column: TABLE_PART_ID,
    value: nullable(CELL_VALUE),
  }),
  object({ change: literal("view"), view: TABLE_VIEW }),
  object({ change: literal("files"), row: TABLE_PART_ID, files: ROW_FILES }),
]);

/**
 * One change to a table.
 */
export type TableEdit = InferReadonly<typeof TABLE_EDIT>;

/**
 * The names of the changes a `tableEdit` edit carries.
 */
export const TABLE_CHANGES = Object.freeze(
  ["column", "columnRemove", "row", "rowRemove", "cell", "view", "files"] as const,
);
