/**
 * @module
 * The vault tree's settings as the core reads them again while the vault is open, and the short
 * signature of the tree that tells the core when another device changed it (#2290).
 */
import type { TreeEntry } from "@notorious/model";
import type {
  BrandColor,
  RailLayoutSetting,
  Retention,
  StylePreset,
  Template,
} from "@notorious/protocol";
import type { VaultHealth } from "./vaultHealth.ts";

/**
 * The settings the vault tree holds that the page shows, as the start and a later read answer
 * them (#2290).
 */
export interface VaultSettings {
  readonly entries: readonly TreeEntry[];
  readonly retention: Retention;
  readonly railLayout: RailLayoutSetting;
  readonly brandColors: readonly BrandColor[];
  readonly templates: readonly Template[];
  readonly stylePresets: readonly StylePreset[];
}

/**
 * Every setting `vault` holds that the page shows.
 */
export function settingsOf(vault: {
  entries(): TreeEntry[];
  retention(): Retention;
  railLayout(): RailLayoutSetting;
  brandColors(): BrandColor[];
  templates(): Template[];
  stylePresets(): StylePreset[];
}): VaultSettings {
  return {
    entries: vault.entries(),
    retention: vault.retention(),
    railLayout: vault.railLayout(),
    brandColors: vault.brandColors(),
    templates: vault.templates(),
    stylePresets: vault.stylePresets(),
  };
}

/**
 * The signature of the tree as the core holds it: how many times what other devices wrote was
 * taken in and changed the tree. It moves for another device's changes only, never for this
 * device's own edits, and it costs nothing however many entries the tree holds, so the health
 * check can name it every few seconds (#2290).
 */
export function settingsSignature(
  vault: { readonly treeLook: { readonly taken: number } },
): string {
  return String(vault.treeLook.taken);
}

/**
 * Looks at the vault again and answers its health with the tree's signature, which the core
 * compares with the one it holds.
 */
export async function healthWithSettings(
  vault: Parameters<typeof settingsSignature>[0] & { check(): Promise<VaultHealth> },
): Promise<VaultHealth> {
  return { ...await vault.check(), settingsSignature: settingsSignature(vault) };
}
