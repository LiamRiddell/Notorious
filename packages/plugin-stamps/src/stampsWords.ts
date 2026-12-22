/**
 * @module
 * The stamps plugin's words part (ADR-0401): its words said in the language shown, typed by the ids
 * of its own slice (`../words.ts`), which it imports as a type only, so the English stays out of the
 * page's first script. The page's composition brings the slice in while the plugin is on.
 */
import { pluginWords } from "@notorious/app/plugin";
import type { STAMPS_WORDS } from "../words.ts";

/**
 * The stamps plugin's words part, handed to the page in its `PagePlugin`.
 */
export const STAMPS_WORDS_PART = pluginWords<typeof STAMPS_WORDS>("stamps");

/**
 * One of the stamps plugin's message ids.
 */
export type StampsWordId = keyof typeof STAMPS_WORDS.english;

/**
 * One of the stamps plugin's messages in the language shown, the hook a component says them with,
 * and a control, row or choice whose label is said each time it is read.
 */
export const { translate, useTranslate, worded } = STAMPS_WORDS_PART;

/**
 * What a component that says the stamps plugin's words calls.
 */
export type StampsTranslate = ReturnType<typeof useTranslate>;
