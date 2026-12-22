/**
 * @module
 * The shapes of three of the vault worker's answers that `VaultThread` reads: how far sealing a
 * vault's files has got, and what a change of the templates or of the style presets answers.
 */
import { STYLE_PRESETS, TEMPLATES } from "@notorious/protocol";
import { boolean, number, object } from "@notorious/validation";

/**
 * How far sealing a vault's files has got, as the vault worker answers `vault.encrypt.begin` and
 * `vault.encrypt.step`.
 */
export const ENCRYPT_PROGRESS = object({
  done: number({ min: 0, max: 100_000_000, whole: true }),
  total: number({ min: 0, max: 100_000_000, whole: true }),
  finished: boolean(),
});

/**
 * The vault worker's answer to a change of the templates.
 */
export const TEMPLATES_ANSWER = object({ templates: TEMPLATES });

/**
 * The vault worker's answer to a change of the style presets.
 */
export const STYLE_PRESETS_ANSWER = object({ stylePresets: STYLE_PRESETS });
