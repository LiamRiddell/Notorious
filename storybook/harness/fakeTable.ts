/**
 * @module
 * The fake board's table commands (#1250, ADR-0331): each `board.table.*` call is planned by the
 * real command, against a board holding only the table it names, and its edits are applied to the
 * draft as the core would apply them: an `add` makes the table, a `tableEdit` edit changes its data
 * through the model's own `withTableChange`, and a `resize` fits it. A refusal is the command's
 * own message, so a story sees what an agent would. A cell is set straight on the table the draft
 * holds, through the command's own reading of it (`cellChanges`), so typing into a table of a
 * thousand rows costs a story no more than it costs the page in the app, where the core runs it.
 * A change of the view (sort, filter, group, layout, #1410) is planned against the table's
 * columns and view alone, and the table fitted to the rows it then shows, so a story or the
 * performance probe sorting a thousand rows measures the page's part, not a board made afresh.
 */
import { Board } from "@notorious/model";
import { blockDefinition, tableHeight, tableOf, withTableChange } from "@notorious/model/blocks";
import { TABLE } from "@notorious/plugin-tables/model";
import { CommandError, createRegistry, type EditCommand } from "@notorious/commands";
import { cellChanges, TABLES_COMMANDS } from "@notorious/plugin-tables/commands";
import { type BoardOperation, type CommandCall, InputError } from "@notorious/protocol";
import type { SceneBlock } from "@notorious/canvas";
import type { CommandDraft } from "./fakeBoard/commandDraft.ts";
import { HARNESS_ASSET } from "./pointedDatasetHarness.ts";

/**
 * The registry the table commands are read from, made once, with the tables plugin's commands.
 */
const REGISTRY = createRegistry([TABLES_COMMANDS]);

/**
 * Adds a block to a draft from an `add` edit's block, or answers why not.
 */
export type DraftAdd = (draft: CommandDraft, block: unknown) => string | undefined;

/**
 * The commands that change only how a table is shown, planned without its rows.
 */
const VIEW_COMMANDS: ReadonlySet<string> = new Set([
  "board.table.sort",
  "board.table.filter",
  "board.table.group",
  "board.table.layout",
]);

/**
 * A board holding only the table `input` names, as the draft holds it, for the command to plan
 * against (with no rows when `rows` is false: a view change reads none); an empty board when it
 * names none.
 */
function boardFor(draft: CommandDraft, input: unknown, rows = true): Board {
  const board = Board.create();
  const id = typeof input === "object" && input !== null ? Reflect.get(input, "id") : undefined;
  const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
  if (block === undefined || blockDefinition(block.kind)?.fields.table !== true) return board;
  const view = block.table?.view;
  board.addBlock({
    id: block.id,
    kind: TABLE.kind,
    x: block.x,
    y: block.y,
    w: block.w,
    h: block.h,
    title: block.title,
    table: rows
      ? block.table ?? { columns: [], rows: [] }
      : { columns: block.table?.columns ?? [], rows: [], ...(view === undefined ? {} : { view }) },
  });
  return board;
}

/**
 * The draft's table `id` fitted to the rows it shows now, as a view change fits it.
 */
function fitShown(draft: CommandDraft, id: string): void {
  const block = draft.blocks.get(id);
  if (block?.table === undefined) return;
  const h = Math.max(TABLE.minimumSize.h, tableHeight(block.table, block.w));
  if (h === block.h) return;
  draft.blocks.set(id, { ...block, h });
  draft.changedBlocks.add(id);
}

/**
 * The command that sets cells, planned here on the table itself.
 */
const CELLS_SET = "board.table.cells.set";

/**
 * The edits `board.table.cells.set` makes to the table the draft holds, read as the command reads
 * them; refused with the command's own error for no such table.
 */
function cellEdits(draft: CommandDraft, input: unknown): BoardOperation[] {
  const field = (name: string): unknown =>
    typeof input === "object" && input !== null ? Reflect.get(input, name) : undefined;
  const id = field("id");
  const block = typeof id === "string" ? draft.blocks.get(id) : undefined;
  if (block === undefined || block.table === undefined) {
    throw new CommandError("missing", `id: no table ${String(id)}`);
  }
  const cells = field("cells");
  const read = Array.isArray(cells)
    ? cells.map((cell: unknown) => ({
      row: String(Reflect.get(Object(cell), "row")),
      column: String(Reflect.get(Object(cell), "column")),
      value: String(Reflect.get(Object(cell), "value")),
    }))
    : [];
  return cellChanges(block.table, read).map((edit) => ({
    action: "tableEdit",
    id: block.id,
    edit,
  }));
}

/**
 * Applies one planned edit to the draft, or answers why not.
 */
function applyPlanned(
  draft: CommandDraft,
  edit: BoardOperation,
  add: DraftAdd,
): string | undefined {
  const change = (id: string, next: (block: SceneBlock) => SceneBlock): string | undefined => {
    const block = draft.blocks.get(id);
    if (block === undefined) return "no such block";
    draft.blocks.set(id, next(block));
    draft.changedBlocks.add(id);
    return undefined;
  };
  // An add makes the table, a table edit changes its data and a resize fits it.
  switch (edit.action) {
    case "add": {
      const refused = add(draft, edit.block);
      if (refused !== undefined || edit.block.table === undefined) return refused;
      const table = edit.block.table;
      return change(edit.block.id, (block) => ({ ...block, table }));
    }
    case "tableEdit":
      return change(edit.id, (block) => ({
        ...block,
        table: withTableChange(tableOf(block), edit.edit),
      }));
    case "resize":
      return change(edit.id, (block) => ({ ...block, w: edit.w, h: edit.h }));
    default:
      return "not an edit a table command plans";
  }
}

/**
 * Makes a table with its dataset when `call` asks for one, as the core's run does for a person
 * (#1668, ADR-0477): the command's own `contentCreate` makes the block's box and the dataset's
 * first content, the board holds the box pointing at the document, and the draft's `datasetMade`
 * is told the content so the page's holder of pointed content can serve its rows. Answers null
 * when the call does not ask for a dataset, undefined when the table was made and why when it is
 * refused.
 */
function datasetAdd(
  draft: CommandDraft,
  command: EditCommand,
  call: CommandCall,
  add: DraftAdd,
): string | undefined | null {
  const route = command.contentCreate;
  if (route === undefined) return null;
  try {
    const input = command.input.read(call.input, "input");
    if (!route.when(input)) return null;
    const creation = route.make(input);
    const refused = add(draft, { ...creation.block, content: { asset: HARNESS_ASSET } });
    if (refused === undefined) draft.datasetMade?.(creation.block.id, creation.value);
    return refused;
  } catch (error) {
    // Only a refusal the command itself gives is an answer; anything else is a fault.
    if (error instanceof CommandError || error instanceof InputError) return error.message;
    throw error;
  }
}

/**
 * Runs a `board.table.*` call on the draft, all of its edits or none, or answers why it is
 * refused: the command's own words for an input it does not take or a table it cannot change.
 */
export function tableInDraft(
  draft: CommandDraft,
  call: CommandCall,
  add: DraftAdd,
): string | undefined {
  const command: EditCommand | undefined = REGISTRY.edit(call.command);
  if (command === undefined) return "not a table command";
  const made = datasetAdd(draft, command, call, add);
  if (made !== null) return made;
  let edits: readonly BoardOperation[];
  const view = VIEW_COMMANDS.has(call.command);
  try {
    const input = command.input.read(call.input, "input");
    edits = call.command === CELLS_SET
      ? cellEdits(draft, input)
      : command.plan(input, boardFor(draft, call.input, !view), { board: null });
  } catch (error) {
    // Only a refusal the command itself gives is an answer; anything else is a fault.
    if (error instanceof CommandError || error instanceof InputError) return error.message;
    throw error;
  }
  for (const edit of edits) {
    // A view change planned without its rows fits the table to the rows it shows here instead.
    if (view && edit.action === "resize") continue;
    const refused = applyPlanned(draft, edit, add);
    if (refused !== undefined) return refused;
    if (view && edit.action === "tableEdit") fitShown(draft, edit.id);
  }
  return undefined;
}
