/**
 * @module
 * Joins the plugin packages' model parts (`model.ts`) into the model of the process that imports
 * this module, as it loads (#1590, ADR-0368). Every entry the app composes imports it first, before
 * any module that reads a block or a kind's definition, so a kind a plugin owns is known to every
 * reader made as its process starts: the core worker, the page's entry and the five board-reading
 * workers' entries. A part, a kind or a step that is refused joins nothing and is left to the
 * placeholder path; the process keeps running. The core and the workers log what was refused
 * (`../workers/composedModel.ts`), the page's composition refuses the kind by name, and the
 * composition test proves the app's own list has no refusal.
 */
import { joinModelParts, type ModelRefusal } from "@notorious/model/plugin";
import { MODEL_PLUGIN_PACKAGES } from "./model.ts";

/**
 * What the join of this process refused, none for the app's own list.
 */
export const MODEL_REFUSALS: readonly ModelRefusal[] = joinModelParts(MODEL_PLUGIN_PACKAGES);
