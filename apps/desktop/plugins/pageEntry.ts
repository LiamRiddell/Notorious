/**
 * @module
 * The page's entry (ADR-0016, ADR-0364): starts the page with the plugin packages the app
 * composes. It joins their model parts first (`modelJoin.ts`, ADR-0368), before the canvas and
 * the app load, so every reader made as the page loads knows each kind a plugin owns. `deno task
 * bundle` bundles it with everything it imports into the page's first script; the page itself is
 * `@notorious/app`, which never imports a plugin package.
 */
// The start's guard comes first, so a module that fails as the page loads draws the crash screen.
import "@notorious/app/startGuard";
import "./modelJoin.ts";
import { startPage } from "@notorious/app/page";
import { PAGE_PLUGIN_PACKAGES } from "./page.ts";

startPage(PAGE_PLUGIN_PACKAGES);
