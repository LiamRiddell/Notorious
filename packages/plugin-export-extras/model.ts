/**
 * @module
 * @notorious/plugin-export-extras/model: the exportExtras plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The exportExtras plugin's model entry.
 */
export const EXPORT_EXTRAS_MODEL: ModelPart = Object.freeze({
  plugin: "exportExtras",
  release: "0.35.28",
  version: 1,
  blockKinds: Object.freeze([]),
  commands: pluginCommands([
    "board.export.image",
    "board.export.pdf",
    "board.export.svg",
    "board.clipboard.copy_image",
    "app.selection.copy_image",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
