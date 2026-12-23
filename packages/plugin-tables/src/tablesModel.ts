/**
 * @module
 * The tables plugin's model part (#1544, ADR-0368): the table's definition, with its schema, its
 * rules and its Markdown, CSV and JSON Canvas writers, the dataset content type its tables keep
 * their data in (#1668), and the plugin's own migration steps, as
 * every process that reads a board takes them. The tables plugin's data is at version 1, so it has
 * no steps yet; the first that raises it adds its steps here, each also listed in its manifest.
 * Data and pure functions only: nothing here reads or writes anything but the blocks it is handed.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";
import { TABLE } from "./tableDefinition.ts";
import { DATASET } from "./datasetDocument.ts";

/**
 * Everything the tables plugin hands the model.
 */
export const TABLES_MODEL: ModelPart = Object.freeze({
  plugin: "tables",
  release: "0.35.20",
  version: 1,
  blockKinds: Object.freeze([
    "table",
  ]),
  // Storing a file is the core's (ADR-0404 §3, #1665), so it works with this plugin off.
  commands: pluginCommands([], [
    "board.table.",
    "app.table.",
  ]),
  kinds: Object.freeze([TABLE]),
  contentTypes: Object.freeze([DATASET]),
  migrations: Object.freeze([]),
});
