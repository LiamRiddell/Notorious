/**
 * @module
 * @notorious/plugin-frames/model: the frames plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The frames plugin's model entry.
 */
export const FRAMES_MODEL: ModelPart = Object.freeze({
  plugin: "frames",
  release: "0.35.60",
  version: 1,
  blockKinds: Object.freeze([
    "frame",
  ]),
  commands: pluginCommands([
    "app.selection.frame",
    "app.selection.unwrap",
    "app.selection.collapse_in_frame",
  ], [
    "board.frame.",
    "app.frame.",
    "app.frames.",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
