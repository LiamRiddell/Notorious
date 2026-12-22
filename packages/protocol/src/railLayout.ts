/**
 * @module
 * The rail's pinned tools and their order, as a vault keeps them (ADR-0465). The vault tree's
 * `settings` map holds `railLayout`, one plain value `{ version, pinned }` set whole, so two
 * devices changing it at once settle on one list everywhere (the last change in the document's
 * order), never a mixture. A person's rail follows them into every device that opens the vault.
 * The value is read defensively: a value of a newer version is left alone and read as none, so
 * this build never overwrites what a later one wrote, and a damaged value reads as none and is
 * replaced by the next change.
 *
 * ```mermaid
 * flowchart LR
 *   STORED["settings.railLayout"] --> READ["readRailLayout"]
 *   READ -->|"version 1, a list of ids"| LAYOUT["layout: the pinned ids"]
 *   READ -->|"nothing stored"| NONE["none: the device's list seeds it"]
 *   READ -->|"a later version"| NEWER["newer: never written over"]
 *   READ -->|"damaged"| DAMAGED["damaged: the next change replaces it"]
 * ```
 */
import { check, list, number, object, oneOf, optional, text } from "@notorious/validation";

/**
 * The version of the stored layout.
 */
export const RAIL_LAYOUT_VERSION = 1;

/**
 * The most tools a layout may pin.
 */
export const MAX_PINNED_TOOLS = 50;

/**
 * A tool's slot id: a letter, then letters, digits, `_` and `-` (camel case such as `textBlock` included). A name such as `__proto__` is
 * refused here, before it can be used as a key.
 */
export const RAIL_SLOT_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/**
 * The pinned slot ids, at most MAX_PINNED_TOOLS.
 */
export const RAIL_PINNED = list(text({ max: 64, pattern: RAIL_SLOT_ID }), {
  max: MAX_PINNED_TOOLS,
});

/**
 * What the vault stores: the version and the pinned ids.
 */
export const RAIL_LAYOUT_VALUE = object({
  version: number({ min: 1, max: 1_000_000, whole: true }),
  pinned: RAIL_PINNED,
});

/**
 * What a vault holds for the rail: no layout yet, a layout, one of a later version, or one that
 * does not read.
 */
export type RailLayoutSetting =
  | { readonly state: "none" }
  | { readonly state: "layout"; readonly pinned: readonly string[] }
  | { readonly state: "newer" }
  | { readonly state: "damaged" };

/**
 * Reads what a vault stored under `railLayout`. Never throws, whatever it holds.
 */
export function readRailLayout(stored: unknown): RailLayoutSetting {
  if (stored === undefined || stored === null) return { state: "none" };
  if (typeof stored === "object" && !Array.isArray(stored)) {
    const version: unknown = Object.hasOwn(stored, "version")
      ? Object.getOwnPropertyDescriptor(stored, "version")?.value
      : undefined;
    if (typeof version === "number" && Number.isInteger(version) && version > RAIL_LAYOUT_VERSION) {
      return { state: "newer" };
    }
  }
  const read = check(RAIL_LAYOUT_VALUE, stored);
  if (!read.ok || read.value.version !== RAIL_LAYOUT_VERSION) return { state: "damaged" };
  return { state: "layout", pinned: read.value.pinned };
}

/**
 * What a vault worker answers for the rail's layout: the state, and the pinned ids when there is
 * a layout.
 */
export const RAIL_LAYOUT_ANSWER = object({
  state: oneOf(["none", "layout", "newer", "damaged"]),
  pinned: optional(RAIL_PINNED),
});

/**
 * The setting an answer describes; an answer that says `layout` without a list is damaged.
 */
export function railLayoutOfAnswer(
  answer: {
    readonly state: "none" | "layout" | "newer" | "damaged";
    readonly pinned?: readonly string[] | undefined;
  },
): RailLayoutSetting {
  if (answer.state !== "layout") return { state: answer.state };
  return answer.pinned === undefined
    ? { state: "damaged" }
    : { state: "layout", pinned: answer.pinned };
}

/**
 * The value to store for a list of pinned ids.
 */
export function railLayoutValue(pinned: readonly string[]): {
  readonly version: number;
  readonly pinned: readonly string[];
} {
  return { version: RAIL_LAYOUT_VERSION, pinned: [...pinned] };
}
