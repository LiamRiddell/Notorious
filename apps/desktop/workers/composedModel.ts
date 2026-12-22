/**
 * @module
 * The model as the core and the board-reading workers are composed (#1590, ADR-0368): the plugin
 * packages' model parts joined (`../plugins/modelJoin.ts`), and each refusal of the join logged
 * as a typed error that names the plugin, what was refused and why, and no text of any board. The
 * thread keeps running: a refused kind is one it does not know, kept byte for byte. Each entry
 * that imports this module imports it first.
 */
import type { ModelRefusal } from "@notorious/model/plugin";
import { ArgumentError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { MODEL_REFUSALS } from "../plugins/modelJoin.ts";

/**
 * Logs one refusal of a composition.
 */
export function logModelRefusal(refusal: ModelRefusal): void {
  logError(
    new ArgumentError({
      code: "plugin.model-refused",
      message: `The ${refusal.plugin} plugin's ${refusal.what} ${refusal.name} was refused: ` +
        refusal.reason,
      context: { plugin: refusal.plugin, what: refusal.what, name: refusal.name },
    }),
  );
}

for (const refusal of MODEL_REFUSALS) logModelRefusal(refusal);
