/**
 * @module
 * @notorious/plugin-layers/model: the layers plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The layers plugin's model entry.
 */
export const LAYERS_MODEL: ModelPart = Object.freeze({
  plugin: "layers",
  release: "0.35.14",
  version: 1,
  blockKinds: Object.freeze([]),
  commands: pluginCommands([
    "board.block.move_to_layer",
    "app.selection.move_to_layer",
  ], [
    "board.layer.",
    "app.layers.",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
