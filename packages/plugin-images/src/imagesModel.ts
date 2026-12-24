/**
 * @module
 * The images plugin's model part (#1544, ADR-0368, ADR-0388): the image's definition, with its
 * schema, its rules and its Markdown, CSV and JSON Canvas writers, as every process that reads a
 * board takes them. The images plugin's data is at version 1, so it has no migration steps yet;
 * the first that raises it adds its steps here, each also listed in its manifest. Data and pure
 * functions only: nothing here reads or writes anything but the blocks it is handed.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";
import { IMAGE } from "./imageDefinition.ts";

/**
 * Everything the images plugin hands the model.
 */
export const IMAGES_MODEL: ModelPart = Object.freeze({
  plugin: "images",
  release: "0.35.47",
  version: 1,
  blockKinds: Object.freeze([
    "image",
  ]),
  // Storing a picture is the core's (ADR-0404 §3, #1665), so it works with this plugin off.
  commands: pluginCommands([], [
    "board.image.",
    "app.image.",
  ]),
  kinds: Object.freeze([IMAGE]),
  migrations: Object.freeze([]),
});
