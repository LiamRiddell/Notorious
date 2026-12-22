/**
 * @module
 * Composes the Storybook page with the plugin packages the app composes (ADR-0364), from the app's
 * own list (`apps/desktop/plugins/page.ts`), so a story's registry, board menu, board parts and
 * board views are the app's. Every harness module that draws a board imports it first; composing
 * again changes nothing. The plugins' model parts join first (`modelJoin.ts`, ADR-0368), as the
 * page's entry joins them, so a reader made as a module loads knows each kind a plugin owns.
 */
import "../../apps/desktop/plugins/modelJoin.ts";
import { composePage } from "../../packages/app/src/plugins/pageComposition.ts";
import { PAGE_PLUGIN_PACKAGES } from "../../apps/desktop/plugins/page.ts";

composePage(PAGE_PLUGIN_PACKAGES);
