/**
 * @module
 * A stand-in for the table's definition, which is the tables plugin's model part (#1544,
 * ADR-0368), for the app's own table parts: the cell editor, a row's files and folding. It has the
 * table's sizes and fields (a heading for a title, folding, and a table to hold) over a note's
 * rules, and joins this test process's model as the plugin's part joins the app's, so a block of
 * the kind holds its table. The app's tests import no plugin package; the plugin's own definition
 * is proved in `packages/plugin-tables/tests/` and with the app's composition in
 * `apps/desktop/plugins/tests/`.
 */
import { declarationOf } from "@notorious/plugins";
import { assertEquals } from "@std/assert";
import { BLOCK_DEFINITIONS, defineBlock, TABLE_MINIMUM, TABLE_SIZE } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";

/**
 * The stand-in: a note's rules under the table's name, sizes and fields.
 */
export const STAND_IN_TABLE = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "table",
  noun: { bare: "table", indefinite: "a table", plural: "tables" },
  defaultSize: TABLE_SIZE,
  minimumSize: TABLE_MINIMUM,
  resize: "grows-with-content",
  fields: { title: "heading", body: false, collapsible: true, target: false, table: true },
});

// A test that joined every package's own entry already keeps the real one (#1717).
if (declarationOf("tables") === undefined) {
  assertEquals(
    joinModelParts([{
      plugin: "tables",
      release: "0.15.0",
      version: 1,
      blockKinds: ["table"],
      commands: { names: [], prefixes: [] },
      kinds: [STAND_IN_TABLE],
      migrations: [],
    }]),
    [],
  );
}
