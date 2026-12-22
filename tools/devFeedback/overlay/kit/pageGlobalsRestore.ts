/// <reference lib="dom" />
/**
 * @module
 * The last of the three modules that load the kit for the overlay (ADR-0618): it puts back the
 * globals `pageGlobalsSave.ts` took aside, so the page's own React and kit are exactly as the page
 * left them. The overlay keeps its own copy of the kit as an import.
 */
import { restorePageGlobals } from "./pageGlobalsSave.ts";

restorePageGlobals();
