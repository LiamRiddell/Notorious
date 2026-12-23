/**
 * @module
 * The diagrams plugin's model part (#1544, ADR-0368, ADR-0391): the Mermaid diagram's definition,
 * with its rules and its Markdown, CSV and JSON Canvas writers, as every process that reads a board
 * takes them. The diagrams plugin's data is at version 1, where vault format 3 starts every plugin,
 * so it has no migration steps of its own. Data and pure functions only: nothing here reads or writes anything
 * but the blocks it is handed.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";
import { MERMAID } from "./diagramDefinition.ts";

/**
 * Everything the diagrams plugin hands the model.
 */
export const DIAGRAMS_MODEL: ModelPart = Object.freeze({
  plugin: "diagrams",
  release: "0.35.24",
  version: 1,
  blockKinds: Object.freeze([
    "mermaid",
  ]),
  commands: pluginCommands(["app.mermaid.copy_source"], [
    "board.mermaid.",
  ]),
  kinds: Object.freeze([MERMAID]),
  migrations: Object.freeze([]),
});
