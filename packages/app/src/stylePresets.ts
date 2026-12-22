/**
 * @module
 * The page's side of style presets (#223, ADR-0233): the vault's presets as the core last sent
 * them in the app's state, the same list until it changes. Save style as preset keeps the first
 * selected block's style, as Copy style does, and asks for a name; saving runs
 * `vault.style.preset.save`, answered with the app's state, which every window of the vault then
 * reads. Apply preset pastes a preset's style onto the selection as Paste style does: one
 * `board.style.paste`, each block taking only the fields its kind takes.
 *
 * ```mermaid
 * flowchart LR
 *   SAVE["Save style as preset"] -->|"name"| CORE["vault.style.preset.save: the vault's tree"]
 *   CORE -->|"the app's state"| STORE["useAppStore: app.vault.stylePresets"]
 *   STORE --> MENU["More: Apply preset"]
 *   MENU -->|"board.style.paste"| CHANGE["One change"]
 * ```
 */
import { copiedStyle } from "@notorious/commands";
import { APP_SNAPSHOT, type StylePreset } from "@notorious/protocol";
import type { CommandBridge } from "./myColors.ts";
import { type KeptStyle, pasteKept, type StyleClipboardHost } from "./styleClipboard.ts";
import { useAppStore } from "./store/appStore.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * The vault's style presets as the board reads them, saves one and hears them change.
 */
export interface PresetPort {
  /**
   * The presets by name, the same list until it changes.
   */
  presets(): readonly StylePreset[];
  /**
   * Saves `kept` as a preset named `name`; answers null once saved, or why it was refused.
   */
  save(name: string, kept: KeptStyle): Promise<string | null>;
  subscribe(listener: () => void): () => void;
}

/**
 * No presets, the same list each time.
 */
const NONE: readonly StylePreset[] = Object.freeze([]);

/**
 * The vault's style presets through the bridge `bridge` gives when one is saved.
 */
export function stylePresetsPort(bridge: () => CommandBridge): PresetPort {
  const current = () => useAppStore.getState().app?.vault?.stylePresets ?? NONE;
  return {
    presets: current,
    save: (name, kept) =>
      bridge().command(
        "vault.style.preset.save",
        { name, kind: kept.kind, style: kept.style },
        APP_SNAPSHOT,
      ).then(
        (snapshot) => {
          useAppStore.getState().setApp(snapshot);
          return null;
        },
        (error: unknown) => error instanceof Error ? error.message : String(error),
      ),
    subscribe: (listener) =>
      useAppStore.subscribe((state, before) => {
        const now = state.app?.vault?.stylePresets ?? NONE;
        if (now !== (before.app?.vault?.stylePresets ?? NONE)) listener();
      }),
  };
}

/**
 * Opens the name field for a preset of the first selected block's style; false, changing nothing,
 * with nothing selected.
 */
export function namePreset(host: Pick<StyleClipboardHost, "selection" | "block">): boolean {
  const first = host.selection[0];
  const block = first === undefined ? undefined : host.block(first);
  if (block === undefined) return false;
  useBoardStore.getState().setPresetNaming({
    kind: block.kind,
    style: copiedStyle(block.kind, block.style),
  });
  return true;
}

/**
 * What Apply preset says for a preset that is gone since the menu opened.
 */
export const PRESET_GONE = "That preset was removed";

/**
 * Pastes the preset `id` onto the selected blocks as one change, as Paste style does; false,
 * saying why, when it is gone, nothing is selected or every selected block is locked.
 */
export function applyPreset(host: StyleClipboardHost, port: PresetPort, id: string): boolean {
  const preset = port.presets().find((each) => each.id === id);
  if (preset === undefined) {
    host.notify(PRESET_GONE);
    return false;
  }
  return pasteKept(host, { kind: preset.kind, style: copiedPreset(preset.style) });
}

/**
 * A preset's style as a paste takes it: each field a name, a number or a hex.
 */
function copiedPreset(style: StylePreset["style"]): KeptStyle["style"] {
  const copied: Record<string, string | number> = {};
  for (const [field, value] of Object.entries(style)) {
    if (typeof value === "string" || typeof value === "number") copied[field] = value;
  }
  return Object.freeze(copied);
}
