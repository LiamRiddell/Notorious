/**
 * @module
 * The stickies plugin's model part (#1544, ADR-0384): the sticky's definition, with its schema,
 * its rules and its Markdown, CSV and JSON Canvas writers, and the plugin's own migration steps, as
 * every process that reads a board takes them. The stickies plugin's data is at version 1, where
 * vault format 3 starts every plugin, so it has no steps of its own. Data and pure functions only: nothing here reads or writes anything but the blocks it is handed.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";
import { STICKY } from "./stickyDefinition.ts";

/**
 * Everything the stickies plugin hands the model.
 */
export const STICKIES_MODEL: ModelPart = Object.freeze({
  plugin: "stickies",
  release: "0.35.26",
  version: 1,
  blockKinds: Object.freeze([
    "sticky",
  ]),
  commands: pluginCommands([
    "app.sticky.bulk",
  ], [
    "board.sticky.",
  ]),
  kinds: Object.freeze([STICKY]),
  migrations: Object.freeze([]),
});
