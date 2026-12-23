/**
 * @module
 * @notorious/plugin-timers/model: the timers plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The timers plugin's model entry.
 */
export const TIMERS_MODEL: ModelPart = Object.freeze({
  plugin: "timers",
  release: "0.35.26",
  version: 1,
  blockKinds: Object.freeze([]),
  commands: pluginCommands([], [
    "app.timer.",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
