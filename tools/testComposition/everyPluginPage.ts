/**
 * @module
 * Every plugin package the app composes, composed into a test process of the app as the shipped
 * page composes them (`apps/desktop/plugins/page.ts`, ADR-0364), for the guard of the public build
 * (#1546, ADR-0357): a test that turns plugins on and off sees every row, tool, panel and view the
 * app would show, not a stand-in's. Every plugin's words are handed in first. Tests import it first
 * as `#every-plugin-page`, only from a `tests/` folder; it sits in this folder because its
 * `deno.json` takes the app's compiler options.
 */
import "./everyPluginModel.ts";
import "./pluginWords.ts";
import { composePage } from "@notorious/app/page";
import { PAGE_PLUGIN_PACKAGES } from "../../apps/desktop/plugins/page.ts";

/**
 * What the composition refused: nothing, for the app's own list.
 */
export const EVERY_PLUGIN_REFUSALS = composePage(PAGE_PLUGIN_PACKAGES);

export { PAGE_PLUGIN_PACKAGES };
