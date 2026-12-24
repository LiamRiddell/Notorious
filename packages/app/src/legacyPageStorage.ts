/**
 * @module
 * The page's own local storage, read once and only to bring old values across (ADR-0289). Before
 * ADR-0289 the chrome kept the rail's layout, the shortcuts run by key and the other device state
 * in `localStorage`, and the desktop app serves the page from a port picked at each start, so the
 * values were lost whenever the port changed. A page whose origin still holds some (a build run
 * on a fixed port, a browser tab) hands them to the core the first time it starts, and the old
 * value is taken out. Nothing else reads or writes page storage: `tools/pageStorageGate.ts` fails
 * the build when anything else does, other than the window's session storage for what a recovery
 * reload opens with (`pageKeepPart.ts`).
 */
import { ignoreExpected } from "@notorious/validation/errors";

/**
 * The part of local storage the migration uses.
 */
export interface LegacyStorage {
  getItem(key: string): string | null;
  removeItem(key: string): void;
}

/**
 * The key a device name was kept under in local storage.
 */
export function legacyKey(name: string): string {
  return name === "rail.rejected" ? "notorious.rail.layout.rejected" : `notorious.${name}`;
}

/**
 * Whether a value has the two methods the migration calls.
 */
function isLegacy(value: unknown): value is LegacyStorage {
  return typeof value === "object" && value !== null &&
    typeof Reflect.get(value, "getItem") === "function" &&
    typeof Reflect.get(value, "removeItem") === "function";
}

/**
 * The page's local storage, or null where there is none or it refuses to be read (a test, a page
 * with storage blocked).
 */
export function legacyPageStorage(): LegacyStorage | null {
  try {
    const storage: unknown = Reflect.get(globalThis, "localStorage");
    return isLegacy(storage) ? storage : null;
  } catch (error) {
    // A page with storage blocked throws a DOMException when localStorage is read.
    ignoreExpected(error, DOMException);
    return null;
  }
}
