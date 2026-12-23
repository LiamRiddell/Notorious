/**
 * @module
 * The drawings plugin's model part (#1544, ADR-0368, ADR-0390): the stroke's definition, with its
 * schema, its rules and its Markdown, CSV and JSON Canvas writers, and the plugin's own migration
 * steps, as every process that reads a board takes them. The drawings plugin's data is at version
 * 1, where vault format 3 starts every plugin, so it has no steps yet.
 * Data and pure functions only: nothing here reads or writes anything but the blocks it is handed.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";
import { STROKE } from "./strokeDefinition.ts";

/**
 * Everything the drawings plugin hands the model.
 */
export const DRAWINGS_MODEL: ModelPart = Object.freeze({
  plugin: "drawings",
  release: "0.35.11",
  version: 1,
  blockKinds: Object.freeze([
    "stroke",
  ]),
  commands: pluginCommands([
    "board.stroke.recognize",
  ], [
    "app.pen.",
  ]),
  kinds: Object.freeze([STROKE]),
  migrations: Object.freeze([]),
});
