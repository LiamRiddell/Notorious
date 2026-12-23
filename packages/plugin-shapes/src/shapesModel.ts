/**
 * @module
 * The shapes plugin's model part (#1544, ADR-0368): the shape's definition, with its schema, its
 * rules and its Markdown, CSV and JSON Canvas writers, and the plugin's own migration steps, as
 * every process that reads a board takes them. The shapes plugin's data is at version 1, so it has
 * no steps yet; the first that raises it adds its steps here, each also listed in its manifest.
 * Data and pure functions only: nothing here reads or writes anything but the blocks it is handed.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";
import { SHAPE } from "./shapeDefinition.ts";

/**
 * Everything the shapes plugin hands the model.
 */
export const SHAPES_MODEL: ModelPart = Object.freeze({
  plugin: "shapes",
  release: "0.35.21",
  version: 1,
  blockKinds: Object.freeze([
    "shape",
  ]),
  commands: pluginCommands([], [
    "board.shape.",
  ]),
  kinds: Object.freeze([SHAPE]),
  migrations: Object.freeze([]),
});
