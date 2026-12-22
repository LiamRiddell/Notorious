/**
 * @module
 * The kit as the overlay draws with it (ADR-0618): the same build of the Notorious UI kit the app
 * is made of, loaded once for the overlay between a save and a restore of the page's globals, so it
 * never touches the app's own copy. Every part of the overlay's interface is a component of this
 * `Nui`, drawn with the page's own tokens and styles.
 */
import "./pageGlobalsSave.ts";
import { Nui as loadedKit } from "@notorious/ui/kit";
import "./pageGlobalsRestore.ts";

/**
 * The kit's components.
 */
export const Nui: typeof loadedKit = loadedKit;
