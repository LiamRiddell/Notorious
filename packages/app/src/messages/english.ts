/**
 * @module
 * English, the source language of every word the core shows (ADR-0272), whole: the messages the
 * first script carries (`core.ts`) and the slices of the screens that are rarely open
 * (`lazy/`, ADR-0275). A plugin package's words are its own (`words.ts`, ADR-0401), typed by its
 * words part, and are not here. It is complete by construction: every other language is a catalog file
 * checked against it, and a message a language lacks shows from here. The id's type is the `keyof`
 * of this object, so a misspelt id does not compile. `tests/messages.test.ts` reads every message
 * here through the same checks a catalog file passes. The syntax is in
 * `packages/i18n/src/message.ts`.
 *
 * The page does not import this file for its values: it holds the slices too, and they belong in
 * the second script. Code imports `MessageId` from here as a type; tests and tools import
 * `ENGLISH`.
 *
 * Screens move to the catalog a few at a time; `tools/i18nBaseline.json` lists the strings still
 * written in the code, and `deno task i18n` refuses a new one.
 */
import { CORE_MESSAGES } from "./core.ts";
import { AGENTS_MESSAGES } from "./lazy/agents.ts";
import { BLOCK_VIEWS_MESSAGES } from "./lazy/blockViews.ts";
import { BLOCK_TOOLBARS_MESSAGES } from "./lazy/blockToolbars.ts";
import { BOARD_DETAILS_MESSAGES } from "./lazy/boardDetails.ts";
import { BOARD_PANELS_MESSAGES } from "./lazy/boardPanels.ts";
import { BOARD_PROMPT_MESSAGES } from "./lazy/boardPrompt.ts";
import { EXPORT_DIALOG_MESSAGES } from "./lazy/exportDialog.ts";
import { FIELDS_MESSAGES } from "./lazy/fields.ts";
import { PALETTE_MESSAGES } from "./lazy/palette.ts";
import { SETTINGS_MESSAGES } from "./lazy/settings.ts";
import { SHORTCUTS_MESSAGES } from "./lazy/shortcuts.ts";
import { TEMPLATES_MESSAGES } from "./lazy/templates.ts";
import { VAULT_MESSAGES } from "./lazy/vault.ts";

/**
 * Every English message, by id.
 */
export const ENGLISH = {
  ...CORE_MESSAGES,
  ...AGENTS_MESSAGES,
  ...BLOCK_VIEWS_MESSAGES,
  ...BLOCK_TOOLBARS_MESSAGES,
  ...BOARD_DETAILS_MESSAGES,
  ...BOARD_PANELS_MESSAGES,
  ...BOARD_PROMPT_MESSAGES,
  ...EXPORT_DIALOG_MESSAGES,
  ...FIELDS_MESSAGES,
  ...PALETTE_MESSAGES,
  ...SETTINGS_MESSAGES,
  ...SHORTCUTS_MESSAGES,
  ...TEMPLATES_MESSAGES,
  ...VAULT_MESSAGES,
} as const;

/**
 * A message id.
 */
export type MessageId = keyof typeof ENGLISH;
