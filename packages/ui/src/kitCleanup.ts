/**
 * @module
 * Takes back the `window` lent for loading the kit's build (kitGlobals.ts), so nothing after
 * it takes the tests or the server for a browser.
 */
import { LENT_WINDOW } from "./kitGlobals.ts";

if (LENT_WINDOW) Reflect.deleteProperty(globalThis, "window");
