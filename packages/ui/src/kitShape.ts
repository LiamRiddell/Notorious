/**
 * @module
 * The kit as its build leaves it on the page: checked before the app takes it, so a build that
 * failed to load, or one from another kit, is refused by name rather than read as the kit.
 */
import { NotFoundError } from "@notorious/validation/errors";
import type { NuiUtils } from "./kit/index.d.ts";
import type * as Kit from "./kit/index.d.ts";

/**
 * The kit as its build sets it up: every component, and the helpers on `utils`.
 */
export type NuiKit = typeof Kit & { readonly utils: NuiUtils };

/**
 * An error saying the kit's build did not leave the kit where the app reads it.
 */
export class KitLoadError extends NotFoundError {
  /**
   * Says what was missing.
   */
  constructor(message: string) {
    super({ message, context: { what: "kit" } });
    this.name = "KitLoadError";
  }
}

/**
 * Whether `value` is the kit as its build leaves it: an object whose `utils` are the shared
 * helpers and whose `Icon`, the component every other one draws with, is a component.
 */
export function isNuiKit(value: unknown): value is NuiKit {
  if (typeof value !== "object" || value === null) return false;
  const helpers: unknown = Reflect.get(value, "utils");
  return typeof helpers === "object" && helpers !== null &&
    typeof Reflect.get(value, "Icon") === "function";
}

/**
 * The kit the build put on `scope` as `Nui`, refused with a KitLoadError when it is not there.
 */
export function loadedKit(scope: object): NuiKit {
  const kit: unknown = Reflect.get(scope, "Nui");
  if (!isNuiKit(kit)) {
    throw new KitLoadError("the kit's build did not set up Nui; run deno task kit:sync");
  }
  return kit;
}
