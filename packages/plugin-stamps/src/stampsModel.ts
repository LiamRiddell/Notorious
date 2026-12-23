/**
 * @module
 * The stamps plugin's model part (#1590, ADR-0368): the stamp's definition, with its schema, its
 * rules and its Markdown, CSV and JSON Canvas writers, and the plugin's own migration steps, as
 * every process that reads a board takes them. The stamps plugin's data is at version 1, so it has
 * no steps yet; the first that raises it adds its steps here, each also listed in its manifest.
 * Data and pure functions only: nothing here reads or writes anything but the blocks it is handed.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";
import { STAMP } from "./stampDefinition.ts";

/**
 * Everything the stamps plugin hands the model.
 */
export const STAMPS_MODEL: ModelPart = Object.freeze({
  plugin: "stamps",
  release: "0.35.36",
  version: 1,
  blockKinds: Object.freeze([
    "stamp",
  ]),
  commands: pluginCommands([]),
  kinds: Object.freeze([STAMP]),
  migrations: Object.freeze([]),
});
