/**
 * @module
 * The tables plugin's reads of a table's rows for an agent (#1677, ADR-0406 §7): a window of the
 * dataset the table points at, named by its board and block. `board.table.rows.read` pages the
 * rows in the table's order; `board.table.rows.query` also sorts and filters them. Both are
 * content reads (`contentReadCommand`), so the gateway reads the block as the agent, asks the
 * core for one window and answers it between data markers with its provenance; each is in the
 * `tables` group, so an agent without it is never offered them. Data only.
 */
import {
  CONTENT_READ_INPUT,
  CONTENT_ROWS_INPUT,
  contentReadCommand,
  type VaultCommand,
} from "@notorious/commands";

/**
 * The two row reads, in the order the tool list shows them.
 */
export const TABLE_READ_COMMANDS: readonly VaultCommand[] = Object.freeze([
  contentReadCommand(
    "board.table.rows.read",
    "Read a table's rows",
    "Reads `count` rows (at most 500) of a table from row `start`, in the table's order, with " +
      "the `fields` named (its columns' ids). Read the rest a page at a time.",
    CONTENT_ROWS_INPUT,
  ),
  contentReadCommand(
    "board.table.rows.query",
    "Query a table's rows",
    "Reads a window of a table's rows sorted by up to three `sort` fields and kept by up to " +
      "eight `filter` entries (equals, notEquals, contains, empty, notEmpty, greater, less), " +
      "then `start` and `count` (at most 500) of what is kept, with the `fields` named.",
    CONTENT_READ_INPUT,
  ),
]);
