/**
 * @module
 * @notorious/plugin-history/model: the history plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The history plugin's model entry.
 */
export const HISTORY_MODEL: ModelPart = Object.freeze({
  plugin: "history",
  release: "0.35.58",
  version: 1,
  blockKinds: Object.freeze([]),
  commands: pluginCommands([
    "vault.board.changed.list",
    "vault.board.restore",
    "vault.board.restore.plan",
    "vault.board.writer.undo",
    "vault.board.writer.undo.plan",
  ], [
    "app.history.",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
