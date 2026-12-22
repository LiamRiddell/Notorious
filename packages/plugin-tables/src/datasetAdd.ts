/**
 * @module
 * A new table made with its dataset (#1668, ADR-0477): `board.table.add` with `dataset` set plans
 * the table as it always does (its columns, its rows, its box sized to them) and then keeps only
 * the box on the board. The columns and rows become the dataset's first content, a plain value of
 * the dataset's roots the core's vault makes the document from, so the board holds the table's
 * place and its view and the rows are read in pages from the document.
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["board.table.add, dataset"] --> PLAN["planTableAdd: columns, rows, box"]
 *   PLAN --> BOX["the block's box: no table"]
 *   PLAN --> VALUE["the dataset's value: details, columns, rows, cells"]
 *   BOX --> CORE["core: vault makes the document, adds and points the block"]
 *   VALUE --> CORE
 * ```
 */
import { CommandError, type ContentCreation } from "@notorious/commands";
import { MAX_CHOICE_NAME, type TableSpecification } from "@notorious/protocol";
import { choiceId, DATASET_LIMITS, datasetRowId } from "./datasetDocument.ts";
import { planTableAdd } from "./tableAdd.ts";

/**
 * The input `board.table.add` plans from, which the dataset made from it reads the same.
 */
type TableAddInput = Parameters<typeof planTableAdd>[0];

/**
 * The color a choice takes when its column gave it none.
 */
const DEFAULT_CHOICE_COLOR = "gray";

/**
 * A random letters and digits part for a row's id, from the system's random source.
 */
function randomPart(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((byte) => (byte % 36).toString(36)).join("");
}

/**
 * The dataset's columns root for `table`: each column's name, type, place and width, and each
 * choice of a choice column as `<column>.choice.<id>`, under an id that keeps the choices in their
 * order. `ids` receives, for each choice column, the id each choice of the table's own took.
 */
function columnsValue(
  table: TableSpecification,
  ids: Map<string, Map<string, string>>,
): Record<string, unknown> {
  const columns: Record<string, unknown> = {};
  table.columns.forEach((column, at) => {
    const taken = new Map<string, string>();
    ids.set(column.id, taken);
    columns[`${column.id}.name`] = column.name;
    columns[`${column.id}.type`] = column.type;
    columns[`${column.id}.order`] = at + 1;
    if (column.width !== undefined) columns[`${column.id}.width`] = column.width;
    (column.choices ?? []).forEach((choice, place) => {
      const id = choiceId(place, randomPart().slice(0, 6));
      taken.set(choice.id, id);
      columns[`${column.id}.choice.${id}`] = {
        label: choice.name.slice(0, MAX_CHOICE_NAME),
        color: choice.color ?? DEFAULT_CHOICE_COLOR,
      };
    });
  });
  return columns;
}

/**
 * The dataset's rows root and cells root for `table`: a row id that names its bucket
 * (`datasetRowId`) in the table's order, and a cell for each non-empty text.
 */
function rowsValue(
  table: TableSpecification,
  ids: ReadonlyMap<string, ReadonlyMap<string, string>>,
): { readonly rows: unknown[]; readonly cells: Record<string, unknown> } {
  const rows: unknown[] = [];
  const cells: Record<string, unknown> = {};
  table.rows.forEach((row, at) => {
    const id = datasetRowId(at, randomPart());
    rows.push({ key: id, value: {} });
    for (const [column, text] of Object.entries(row.cells)) {
      // A choice cell stores its choice's id, which is the dataset's own.
      const stored = ids.get(column)?.get(text) ?? text;
      if (stored !== "") cells[`${id}.${column}`] = stored;
    }
  });
  return { rows, cells };
}

/**
 * The block and the first content of a new table made with its dataset, for the input
 * `board.table.add` took. A table past the dataset's limits is refused by name.
 */
export function planDatasetAdd(input: TableAddInput): ContentCreation {
  const [operation] = planTableAdd(input);
  if (operation?.action !== "add" || operation.block.table === undefined) {
    throw new CommandError("invalid", "the table could not be planned");
  }
  const { table, ...box } = operation.block;
  if (table.rows.length > DATASET_LIMITS.rows || table.columns.length > DATASET_LIMITS.columns) {
    throw new CommandError(
      "bad_block",
      `a table holds at most ${DATASET_LIMITS.rows} rows and ${DATASET_LIMITS.columns} columns`,
    );
  }
  // The columns first, which give each choice its id, then the cells that name the choices.
  const ids = new Map<string, Map<string, string>>();
  const columns = columnsValue(table, ids);
  const { rows, cells } = rowsValue(table, ids);
  return {
    block: box,
    name: (box.title ?? "Table").slice(0, 100),
    value: {
      details: input.title === undefined ? {} : { name: input.title },
      columns,
      rows,
      cells,
    },
  };
}
