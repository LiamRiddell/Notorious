/**
 * @module
 * The history plugin's words part (ADR-0401): its words said in the language shown, typed by the ids
 * of its own slice (`../words.ts`), which it imports as a type only, so the English stays out of the
 * page's first script. The page's composition brings the slice in while the plugin is on.
 */
import { pluginWords } from "@notorious/app/plugin";
import type { HISTORY_WORDS } from "../words.ts";

/**
 * The history plugin's words part, handed to the page in its `PagePlugin`.
 */
export const HISTORY_WORDS_PART = pluginWords<typeof HISTORY_WORDS>("history");

/**
 * One of the history plugin's message ids.
 */
export type HistoryWordId = keyof typeof HISTORY_WORDS.english;

/**
 * One of the history plugin's messages in the language shown, the hook a component says them with,
 * and a control, row or choice whose label is said each time it is read.
 */
export const { translate, useTranslate, worded } = HISTORY_WORDS_PART;

/**
 * What a component that says the history plugin's words calls.
 */
export type HistoryTranslate = ReturnType<typeof useTranslate>;
