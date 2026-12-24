/**
 * @module
 * @notorious/plugin-arranging/model: the arranging plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The arranging plugin's model entry.
 */
export const ARRANGING_MODEL: ModelPart = Object.freeze({
  plugin: "arranging",
  release: "0.35.43",
  version: 1,
  blockKinds: Object.freeze([]),
  commands: pluginCommands([
    "board.block.align",
    "board.block.distribute",
    "board.block.arrange",
    "board.block.tidy",
    "board.block.match_size",
    "board.block.layout",
    "board.block.separate",
    "board.block.overlaps",
    "board.block.measure",
    "board.block.flip",
    "app.selection.align",
    "app.selection.distribute",
    "app.selection.arrange",
    "app.selection.flip",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
