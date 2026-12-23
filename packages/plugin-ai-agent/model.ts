/**
 * @module
 * @notorious/plugin-ai-agent/model: the aiAgent plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The aiAgent plugin's model entry.
 */
export const AI_AGENT_MODEL: ModelPart = Object.freeze({
  plugin: "aiAgent",
  release: "0.35.10",
  version: 1,
  blockKinds: Object.freeze([]),
  commands: pluginCommands([
    "app.agent.run",
    "app.agent.run.stop",
    "app.agent.run.answer",
    "app.agent.turn.undo",
    "app.agent.turn.redo",
  ], [
    "app.provider.",
    "app.model.",
    "app.agent.model.",
    "app.keys.",
    "app.chat.",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
