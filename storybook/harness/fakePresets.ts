/**
 * @module
 * The harness's style presets (#223): the vault's list kept here in memory, as the core keeps it
 * in the vault's tree, so the board's menus offer Save style as preset and Apply preset as the
 * app's do. Each save makes a new list, by name, and tells whoever listens; a name the vault
 * would refuse is refused here too, with the vault's reason.
 */
import {
  byPresetName,
  MAX_STYLE_PRESETS,
  STYLE_PRESET,
  type StylePreset,
  stylePresetNamed,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import type { PresetPort } from "../../packages/app/src/stylePresets.ts";

/**
 * The harness vault's style presets, by name.
 */
let presets: readonly StylePreset[] = Object.freeze([]);

/**
 * Who hears the list change.
 */
const listeners = new Set<() => void>();

/**
 * The next id a preset saved here takes.
 */
let next = 0;

/**
 * Puts `list` in place, by name, and tells every listener.
 */
function keep(list: readonly StylePreset[]): void {
  presets = Object.freeze([...list].sort(byPresetName));
  for (const listener of listeners) listener();
}

/**
 * Sets the harness vault's style presets, as a story starts with them; none by default.
 */
export function seedStylePresets(list: readonly StylePreset[] = []): void {
  keep(list);
}

/**
 * The harness vault's style presets now.
 */
export function harnessStylePresets(): readonly StylePreset[] {
  return presets;
}

/**
 * The preset port the harness's menus and name dialog use.
 */
export const HARNESS_PRESET_PORT: PresetPort = {
  presets: () => presets,
  save: (name, kept) => {
    const preset = check(STYLE_PRESET, {
      id: `preset-${++next}`,
      name,
      ...kept,
    });
    if (!preset.ok) return Promise.resolve("Not a style preset");
    const same = stylePresetNamed(presets, name);
    if (same !== undefined) {
      return Promise.resolve(`A style preset named ${same.name} exists`);
    }
    if (presets.length >= MAX_STYLE_PRESETS) {
      return Promise.resolve(
        `A vault keeps at most ${MAX_STYLE_PRESETS} style presets`,
      );
    }
    keep([...presets, preset.value]);
    return Promise.resolve(null);
  },
  subscribe: (listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
