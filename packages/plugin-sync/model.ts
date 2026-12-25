/**
 * @module
 * @notorious/plugin-sync/model: the sync plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The sync plugin's model entry.
 */
export const SYNC_MODEL: ModelPart = Object.freeze({
  plugin: "sync",
  release: "0.35.60",
  version: 1,
  blockKinds: Object.freeze([]),
  commands: pluginCommands([], [
    "app.storage.",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
