/**
 * @module
 * @notorious/plugin-templates/model: the templates plugin's model entry (ADR-0406 §4, #1717): its
 * release, which is this package's `deno.json` version, its data version and the commands it owns,
 * joined in every process the app composes (`apps/desktop/plugins/model.ts`). Data only, so a worker
 * that reads it loads no React and no page code.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { pluginCommands } from "@notorious/plugins";

/**
 * The templates plugin's model entry.
 */
export const TEMPLATES_MODEL: ModelPart = Object.freeze({
  plugin: "templates",
  release: "0.35.55",
  version: 1,
  blockKinds: Object.freeze([]),
  commands: pluginCommands([
    "app.save_template.open",
    "app.selection.save_style_preset",
    "app.selection.apply_style_preset",
  ], [
    "app.template.",
    "app.templates.",
    "vault.template.",
    "vault.style.preset.",
    "vault.brand.color.",
  ]),
  kinds: Object.freeze([]),
  migrations: Object.freeze([]),
});
