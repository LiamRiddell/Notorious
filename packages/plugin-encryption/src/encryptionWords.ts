/**
 * @module
 * The encryption plugin's words part (ADR-0401): its words said in the language shown, typed by the ids
 * of its own slice (`../words.ts`), which it imports as a type only, so the English stays out of the
 * page's first script. The page's composition brings the slice in while the plugin is on.
 */
import { pluginWords } from "@notorious/app/plugin";
import type { ENCRYPTION_WORDS } from "../words.ts";

/**
 * The encryption plugin's words part, handed to the page in its `PagePlugin`.
 */
export const ENCRYPTION_WORDS_PART = pluginWords<typeof ENCRYPTION_WORDS>("encryption");

/**
 * One of the encryption plugin's message ids.
 */
export type EncryptionWordId = keyof typeof ENCRYPTION_WORDS.english;

/**
 * One of the encryption plugin's messages in the language shown, the hook a component says them with,
 * and a control, row or choice whose label is said each time it is read.
 */
export const { translate, useTranslate, worded } = ENCRYPTION_WORDS_PART;

/**
 * What a component that says the encryption plugin's words calls.
 */
export type EncryptionTranslate = ReturnType<typeof useTranslate>;
