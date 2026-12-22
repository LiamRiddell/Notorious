/**
 * @module
 * How the vault tree keeps the vault's brand colors (#221, ADR-0182). They live in the tree
 * document's `brandColors` root map, one map per color id holding `name`, `hex` and `z`, a
 * stacking key that orders the colors as layers are ordered (ADR-0070). Each color is its own map,
 * so two devices adding colors at once both keep theirs, and a rename on one device and a move on
 * another both stay. Read item by item, an entry that is not a name, a hex and a key reads as
 * none, and an id such as `__proto__` stays an ordinary key. Two devices adding past the cap can
 * store more than MAX_BRAND_COLORS; every replica keeps the same lowest ones.
 *
 * ```mermaid
 * flowchart LR
 *   ROOT["brandColors root map: id to { name, hex, z }"] --> READ["readBrandColors: checked, by z then id"]
 *   READ --> CAP["the lowest 50"]
 *   PLACE["placeBrandColor: a key in the gap"] -->|"no room"| RENUMBER["every color keyed again, in order"]
 * ```
 */
import { LoroMap } from "loro-crdt";
import {
  BRAND_COLOR,
  type BrandColor,
  MAX_BRAND_COLORS,
  STACK_KEY_PATTERN,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { keyBetween, keysBetween } from "./blocks/stackKeys.ts";

/**
 * The name of the tree document's root map that holds the vault's brand colors.
 */
export const BRAND_COLORS_ROOT = "brandColors";

/**
 * One brand color as the tree stores it: the color and its stacking key among the others (`""`
 * for a key that is missing or malformed, which sorts first).
 */
export interface StoredBrandColor extends BrandColor {
  readonly z: string;
}

/**
 * One stored brand color, read leniently: an entry that is not a map holding a name, a hex and a
 * key reads as none, and a key that is malformed reads as `""`.
 */
export function readBrandColor(id: string, value: unknown): StoredBrandColor | undefined {
  if (!(value instanceof LoroMap)) return undefined;
  const read = check(BRAND_COLOR, { id, name: value.get("name"), hex: value.get("hex") });
  if (!read.ok) return undefined;
  const z: unknown = value.get("z");
  return { ...read.value, z: typeof z === "string" && STACK_KEY_PATTERN.test(z) ? z : "" };
}

/**
 * Orders brand colors by their stacking keys, then by id, so every replica lists them alike.
 */
export function byBrandOrder(first: StoredBrandColor, second: StoredBrandColor): number {
  if (first.z !== second.z) return first.z < second.z ? -1 : 1;
  return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}

/**
 * Every brand color a `brandColors` root map holds, checked, in order, the lowest
 * MAX_BRAND_COLORS of them.
 */
export function readBrandColors(root: LoroMap | null): StoredBrandColor[] {
  const colors: StoredBrandColor[] = [];
  for (const id of root?.keys() ?? []) {
    const color = readBrandColor(id, root?.get(id));
    if (color !== undefined) colors.push(color);
  }
  return colors.sort(byBrandOrder).slice(0, MAX_BRAND_COLORS);
}

/**
 * Where a color goes among the others: its key, and the other colors given new keys to make room,
 * each with its key.
 */
export interface BrandPlacement {
  readonly z: string;
  readonly renumbered: readonly { readonly id: string; readonly z: string }[];
}

/**
 * A key for a color placed among `others` (in order, without it) just before `others[gap]`, or
 * last when `gap` is their count. When no key fits in that gap (two equal keys, or keys too long),
 * every color is keyed again from the first key, in order, which always fits for 50 colors.
 */
export function placeBrandColor(others: readonly StoredBrandColor[], gap: number): BrandPlacement {
  const at = Math.min(Math.max(Math.floor(gap), 0), others.length);
  const low = others[at - 1]?.z ?? null;
  const high = others[at]?.z ?? null;
  const z = keyBetween(low, high);
  if (z !== null && z.length > 0) return { z, renumbered: [] };
  const keys = keysBetween(null, null, others.length + 1) ?? [];
  const renumbered = others.map((color, index) => ({
    id: color.id,
    z: keys[index < at ? index : index + 1] ?? color.z,
  }));
  return { z: keys[at] ?? "", renumbered };
}
