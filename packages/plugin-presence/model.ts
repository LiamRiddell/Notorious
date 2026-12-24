/**
 * @module
 * @notorious/plugin-presence/model: the presence plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The presence plugin's model entry.
 */
export const PRESENCE_MODEL: ModelPart = Object.freeze({
  plugin: "presence",
  release: "0.35.39",
  version: 1,
  blockKinds: Object.freeze([]),
  commands: pluginCommands([
    "board.block.react",
    "app.view.say",
    "app.view.summon",
    "app.view.follow",
    "app.view.follow_again",
    "app.view.unfollow",
    "app.view.release",
    "app.view.not_now",
    "app.view.stay_here",
    "app.view.float_emoji",
    "app.view.emoji_picker",
  ], [
    "board.presence.",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
