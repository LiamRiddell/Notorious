/**
 * @module
 * Gets the page ready for the kit's build (src/kit/bundle.js), which reads React from
 * `window.React` and puts its components on `window.Nui` when it loads. Where there is no
 * `window` (the tests, rendering on the server), one is lent for the load and taken back by
 * kitCleanup.ts.
 *
 * It also hands the kit the app's icon set as `window.NuiIconSet` (ADR-0420), which the kit's
 * Icon reads once as the build loads (the patch in tools/kitPatches.ts), so the kit's components
 * draw the same drawings as `iconSvg()` and the canvas.
 */
import * as React from "react";
import { iconSet } from "./icons.ts";

/**
 * Whether `window` was lent for the load.
 */
export const LENT_WINDOW: boolean = Reflect.get(globalThis, "window") === undefined;

if (LENT_WINDOW) Reflect.set(globalThis, "window", globalThis);
Reflect.set(globalThis, "React", React);
Reflect.set(globalThis, "NuiIconSet", iconSet());
