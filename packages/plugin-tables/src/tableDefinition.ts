/**
 * @module
 * The table (#1250, ADR-0331): a block of rows and typed columns (text, number, date, choice,
 * person, link), each row able to hold files, shown as a grid or as a card per row, sorted,
 * filtered and grouped the same way for everyone. Its title names it; its data is its `table`
 * (`@notorious/protocol`'s `TABLE_DATA`), kept in the board's CRDT part by part (the model's
 * tableStore.ts), and laid out by the model's `tableLayout.ts`.
 *
 * It is written to Markdown as a file of its own holding a table, to CSV as a file of its own
 * with a row per row and a column per column (and a line in `Tables.csv`), and to JSON Canvas as
 * a text node holding the Markdown table, with its whole data under `notorious` so an import
 * reads it back as a table. Every export writes every row in the table's own order: a view's
 * sort, filters and groups are how it is shown, never what it holds. A row's files leave with
 * the export beside the table (#1411): its pictures in `images/` and its other files in `files/`,
 * each under its blob's name, which its Markdown table links to and its CSV names.
 *
 * The definition is the tables plugin's (#1544, ADR-0368): data and pure functions with no I/O,
 * handed to the model in every process that reads a board through `TABLES_MODEL`
 * (`tablesModel.ts`), which the app joins before anything reads a block. A process composed
 * without it keeps a stored table byte for byte as a kind it does not know.
 */
import { MAX_TITLE, TABLE_DATA, type TableData } from "@notorious/protocol";
import { check } from "@notorious/validation";
import {
  type Block,
  canvasKind,
  canvasNodeStyle,
  type CanvasStyle,
  cellText,
  columnName,
  defineBlock,
  exportedColor,
  rowCell,
  rowFilePath,
  type StyleDeclarations,
  TABLE_MINIMUM,
  TABLE_SIZE,
  tableFit,
  tableOf,
} from "@notorious/model/blocks";

/**
 * The table's nouns.
 */
export const TABLE_NOUN = Object.freeze({
  bare: "table",
  indefinite: "a table",
  plural: "tables",
});

/**
 * The table's style: the fill of its card, white unless chosen, from the board palette, a custom
 * color or none, as a link card's.
 */
const TABLE_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
  fill: {
    type: "color",
    group: "shape",
    palette: "board",
    custom: true,
    none: true,
    auto: false,
    default: "white",
  },
});

/**
 * The name a table goes by in an export: its title, or `Table`.
 */
export function tableName(block: Pick<Block, "title">): string {
  const title = block.title.trim();
  return title === "" ? "Table" : title;
}

/**
 * Text as a cell of a Markdown table holds it: a backslash and a bar escaped, so neither ends the
 * cell, and each line break a `<br>`, which GitHub's tables read as one.
 */
export function markdownCell(text: string): string {
  return text.replaceAll("\\", "\\\\").replaceAll("|", "\\|").replace(
    /\r\n|[\r\n\u2028\u2029]/g,
    "<br>",
  );
}

/**
 * The names of a row's files, joined by commas, for the exports' `Files` column.
 */
function fileNames(row: TableData["rows"][number]): string {
  return (row.files ?? []).map((file) => file.name).join(", ");
}

/**
 * Where an export writes each of a row's files, joined by commas, for CSV's `File paths` column.
 */
function filePaths(row: TableData["rows"][number]): string {
  return (row.files ?? []).map((file) => rowFilePath(file.asset)).join(", ");
}

/**
 * A row's files as Markdown links to the copies the export writes, each named by its file's
 * name with the characters that would end the link or the cell escaped.
 */
function fileLinks(row: TableData["rows"][number]): string {
  return (row.files ?? []).map((file) => {
    const name = markdownCell(file.name).replaceAll("[", "\\[").replaceAll("]", "\\]");
    return `[${name}](${rowFilePath(file.asset)})`;
  }).join(", ");
}

/**
 * Whether any row of a table holds a file, which adds a `Files` column to its exports.
 */
function holdsFiles(table: TableData): boolean {
  return table.rows.some((row) => (row.files ?? []).length > 0);
}

/**
 * A table's rows as text, every row in its own order and every cell as it shows: a row of
 * column names first, then a row per row, and when a row holds a file, a `Files` column of their
 * names and a `File paths` column of where the export writes them.
 */
export function tableRows(table: TableData): string[][] {
  const files = holdsFiles(table);
  const header = [...table.columns.map(columnName), ...(files ? ["Files", "File paths"] : [])];
  const rows = table.rows.map((row) => [
    ...table.columns.map((column) => cellText(column, rowCell(row, column.id))),
    ...(files ? [fileNames(row), filePaths(row)] : []),
  ]);
  return [header, ...rows];
}

/**
 * A table as a Markdown table: each cell as it shows, escaped, and when a row holds a file, a
 * last `Files` column linking each to the copy the export writes beside the table. A table with
 * no columns is written as a line saying so.
 */
export function tableMarkdown(table: TableData): string {
  if (table.columns.length === 0) return "_This table has no columns._";
  const files = holdsFiles(table);
  const header = [...table.columns.map(columnName), ...(files ? ["Files"] : [])]
    .map(markdownCell);
  const rows = table.rows.map((row) => [
    ...table.columns.map((column) => markdownCell(cellText(column, rowCell(row, column.id)))),
    ...(files ? [fileLinks(row)] : []),
  ]);
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
}

/**
 * What a table carries under `notorious` in JSON Canvas, and its color: its kind, its style, its
 * title and its whole data, so an import reads it back as the same table.
 */
function canvasLook(block: Block): CanvasStyle {
  const color = exportedColor(block.style.fill);
  return {
    ...(color === undefined ? {} : { color }),
    notorious: {
      kind: "table",
      style: block.style,
      ...(block.title === "" ? {} : { title: block.title }),
      table: tableOf(block),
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
 * The table data a JSON Canvas node carries under `notorious`, or undefined for none that reads.
 */
function canvasTable(value: unknown): TableData | undefined {
  const read = check(TABLE_DATA, value);
  return read.ok ? read.value : undefined;
}

/**
 * The table's definition.
 */
export const TABLE = defineBlock({
  kind: "table",
  noun: TABLE_NOUN,
  defaultSize: TABLE_SIZE,
  minimumSize: TABLE_MINIMUM,
  resize: "grows-with-content",
  layer: "card",
  marquee: "touch",
  fields: {
    title: "heading",
    body: false,
    collapsible: true,
    target: false,
    table: true,
    // A table may point at its dataset document (ADR-0404 §2, ADR-0438).
    content: ["dataset"],
  },
  style: TABLE_STYLE,
  canContain: false,
  rotatable: false,
  flips: false,
  originalSize: (block) => tableFit(tableOf(block)),
  solve: false,
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    textInPlace: "name",
    typing: "none",
    activation: "edit",
    onCreate: "edit",
    drawToAdd: "none",
    dots: "hover",
    handles: "all",
    kindRows: Object.freeze(["edit", "collapse"]),
  }),
  formats: {
    jsonCanvas: {
      // Every tool reads the Markdown table; Notorious reads its whole data back.
      write: (block) => ({
        type: "text",
        text: tableMarkdown(tableOf(block)),
        ...canvasLook(block),
      }),
      read: (node, place) => {
        if (node.type !== "text" || canvasKind(node, undefined) !== "table") return null;
        const table = canvasTable(node.notorious?.table);
        if (table === undefined) return null;
        return {
          ...place,
          kind: "table",
          title: canvasTitle(node.notorious?.title),
          table,
          ...canvasNodeStyle(node, { style: TABLE_STYLE, noun: TABLE_NOUN }),
        };
      },
    },
    markdown: {
      file: (block) => ({
        title: tableName(block),
        text: `# ${tableName(block)}\n\n${tableMarkdown(tableOf(block))}\n`,
      }),
    },
    csv: {
      columns: ["title", "columns", "rows"],
      row: (block) => [
        block.title,
        String(tableOf(block).columns.length),
        String(tableOf(block).rows.length),
      ],
      file: (block) => ({ title: tableName(block), rows: tableRows(tableOf(block)) }),
    },
  },
});
