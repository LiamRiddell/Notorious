/**
 * @module
 * How the vault tree keeps the vault's style presets (#223, ADR-0233). They live in the tree
 * document's `stylePresets` root map, one map per preset id holding `name`, `kind` and `style`,
 * the style a plain value of its fields. Each preset is its own map, so two devices saving presets
 * at once both keep theirs, and a rename on one device and a new style on another both stay.
 * Read item by item, an entry that is not a name and a kind reads as none, and a style field this
 * build does not know, or whose value it does not allow, reads as left out, so a preset saved by
 * a newer build still applies what this one can. An id such as `__proto__` stays an ordinary key.
 * Presets are listed by name; two devices saving past the cap can store more than
 * MAX_STYLE_PRESETS, and every replica keeps the same first ones.
 *
 * ```mermaid
 * flowchart LR
 *   ROOT["stylePresets root map: id to { name, kind, style }"] --> READ["readStylePresets: checked, by name then id"]
 *   READ --> CAP["the first 50"]
 * ```
 */
import { LoroMap } from "loro-crdt";
import {
  BLOCK_STYLE,
  byPresetName,
  MAX_STYLE_PRESETS,
  STYLE_FIELD_VALUES,
  STYLE_FIELDS,
  STYLE_PRESET_ID,
  STYLE_PRESET_KIND,
  STYLE_PRESET_NAME,
  type StylePreset,
} from "@notorious/protocol";
import { check, ownField } from "@notorious/validation";

/**
 * The name of the tree document's root map that holds the vault's style presets.
 */
export const STYLE_PRESETS_ROOT = "stylePresets";

/**
 * A stored style, read field by field: each field this build knows with a value of its shape, the
 * rest left out.
 */
export function readPresetStyle(value: unknown): StylePreset["style"] {
  const style: Record<string, unknown> = {};
  if (value === null || typeof value !== "object") return {};
  for (const field of STYLE_FIELDS) {
    const read = check(STYLE_FIELD_VALUES[field], ownField(value, field));
    if (read.ok) style[field] = read.value;
  }
  // Every field kept reads alone, so the whole reads too.
  const whole = check(BLOCK_STYLE, style);
  return whole.ok ? whole.value : {};
}

/**
 * One stored style preset, read leniently: an entry that is not a map holding an id, a name and a
 * kind reads as none, and its style keeps the fields this build can read.
 */
export function readStylePreset(id: string, value: unknown): StylePreset | undefined {
  if (!(value instanceof LoroMap)) return undefined;
  const name = check(STYLE_PRESET_NAME, value.get("name"));
  const kind = check(STYLE_PRESET_KIND, value.get("kind"));
  if (!check(STYLE_PRESET_ID, id).ok || !name.ok || !kind.ok) return undefined;
  return { id, name: name.value, kind: kind.value, style: readPresetStyle(value.get("style")) };
}

/**
 * Every style preset a `stylePresets` root map holds, checked, by name, the first
 * MAX_STYLE_PRESETS of them.
 */
export function readStylePresets(root: LoroMap | null): StylePreset[] {
  const presets: StylePreset[] = [];
  for (const id of root?.keys() ?? []) {
    const preset = readStylePreset(id, root?.get(id));
    if (preset !== undefined) presets.push(preset);
  }
  return presets.sort(byPresetName).slice(0, MAX_STYLE_PRESETS);
}
