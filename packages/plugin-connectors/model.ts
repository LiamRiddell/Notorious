/**
 * @module
 * @notorious/plugin-connectors/model: the connectors plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The connectors plugin's model entry.
 */
export const CONNECTORS_MODEL: ModelPart = Object.freeze({
  plugin: "connectors",
  release: "0.35.11",
  version: 1,
  blockKinds: Object.freeze([]),
  commands: pluginCommands([
    "board.block.add_connected",
    "board.block.connect_near",
    "app.view.connector_preview_style",
  ], [
    "board.connector.",
    "board.connectors.",
    "app.connector.",
    "app.line.",
    "board.mindmap.",
    "board.graph.",
    "board.flow.",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
