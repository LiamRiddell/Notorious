/**
 * @module
 * What the vault worker answers a start with, besides its manifest (vaultThread.ts): the tree,
 * the vault's settings, where it stands on being encrypted and whether a newer Notorious wrote it,
 * each read through its schema.
 */
import type { TreeEntry } from "@notorious/model";
import {
  BRAND_COLORS,
  type BrandColor,
  MAX_TREE_ENTRIES,
  RAIL_LAYOUT_ANSWER,
  railLayoutOfAnswer,
  type RailLayoutSetting,
  type Retention,
  RETENTION_CHOICES,
  STYLE_PRESETS,
  type StylePreset,
  type Template,
  TEMPLATES,
  TREE_ENTRY,
} from "@notorious/protocol";
import { list, oneOf, ownField } from "@notorious/validation";
import { type EncryptionState, readVaultAnswer } from "./vaultThread.ts";

/**
 * The vault's tree, as the vault worker answers it.
 */
const TREE = list(TREE_ENTRY, { max: MAX_TREE_ENTRIES });

/**
 * How long a vault keeps every change, as the vault worker answers it.
 */
const RETENTION = oneOf(RETENTION_CHOICES);

/**
 * The tree's settings the page shows, as the vault worker answers them.
 */
export interface VaultSettings {
  /**
   * The tree's entries, which a merge of another device's edits may change with the settings.
   */
  readonly entries: TreeEntry[];
  /**
   * How long the vault keeps every change.
   */
  readonly retention: Retention;
  /**
   * What the vault keeps for the rail's pinned tools and their order (ADR-0465).
   */
  readonly railLayout: RailLayoutSetting;
  readonly brandColors: readonly BrandColor[];
  readonly templates: readonly Template[];
  readonly stylePresets: readonly StylePreset[];
}

/**
 * What the vault worker answers a start with, besides its manifest: the tree and the vault's
 * settings.
 */
export interface VaultStart extends VaultSettings {
  /**
   * Whether the vault's files are plain, being sealed or all sealed (#1484).
   */
  readonly encryption: EncryptionState;
  /**
   * True when the vault was found half way through being encrypted, to be carried on.
   */
  readonly resumable: boolean;
  /**
   * True when a newer Notorious wrote the vault, which is open read-only (ADR-0408).
   */
  readonly newer: boolean;
  /**
   * The tree's signature at the start, so the first health check does not read it again.
   */
  readonly settingsSignature: string | null;
}

/**
 * The tree and the vault's settings a start answers with, each read through its schema.
 */
export function readStart(value: unknown): VaultStart {
  const signature = ownField(value, "settingsSignature");
  return {
    // A worker from before encrypted vaults answers none: the vault is plain.
    encryption: ownField(value, "encryption") === undefined ? "plain" : readVaultAnswer(
      oneOf(["plain", "converting", "encrypted"]),
      ownField(value, "encryption"),
      "encryption",
    ),
    resumable: ownField(value, "resumable") === true,
    newer: ownField(value, "newer") === true,
    settingsSignature: typeof signature === "string" ? signature.slice(0, 64) : null,
    ...readSettings(value),
  };
}

/**
 * The settings a start or a refresh answers with, each read through its schema (#2290).
 */
export function readSettings(value: unknown): VaultSettings {
  return {
    entries: readVaultAnswer(TREE, ownField(value, "entries"), "tree"),
    retention: readVaultAnswer(RETENTION, ownField(value, "retention"), "retention"),
    // A worker from before the rail layout answers none.
    railLayout: ownField(value, "railLayout") === undefined
      ? { state: "none" }
      : railLayoutOfAnswer(
        readVaultAnswer(RAIL_LAYOUT_ANSWER, ownField(value, "railLayout"), "rail layout"),
      ),
    brandColors: readVaultAnswer(BRAND_COLORS, ownField(value, "brandColors"), "brand colors"),
    // A worker from before templates or style presets answers none.
    templates: ownField(value, "templates") === undefined
      ? []
      : readVaultAnswer(TEMPLATES, ownField(value, "templates"), "templates"),
    stylePresets: ownField(value, "stylePresets") === undefined
      ? []
      : readVaultAnswer(STYLE_PRESETS, ownField(value, "stylePresets"), "style presets"),
  };
}
