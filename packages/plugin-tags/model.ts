/**
 * @module
 * @notorious/plugin-tags/model: the tags plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The tags plugin's model entry.
 */
export const TAGS_MODEL: ModelPart = Object.freeze({
  plugin: "tags",
  release: "0.35.42",
  version: 1,
  blockKinds: Object.freeze([]),
  commands: pluginCommands([
    "board.block.tag",
    "board.block.untag",
    "app.view.highlight_tags",
  ], [
    "board.tag.",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
