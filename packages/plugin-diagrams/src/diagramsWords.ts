/**
 * @module
 * The diagrams plugin's words part (ADR-0401): its words said in the language shown, typed by the ids
 * of its own slice (`../words.ts`), which it imports as a type only, so the English stays out of the
 * page's first script. The page's composition brings the slice in while the plugin is on.
 */
import { pluginWords } from "@notorious/app/plugin";
import type { DIAGRAMS_WORDS } from "../words.ts";

/**
 * The diagrams plugin's words part, handed to the page in its `PagePlugin`.
 */
export const DIAGRAMS_WORDS_PART = pluginWords<typeof DIAGRAMS_WORDS>("diagrams");

/**
 * One of the diagrams plugin's message ids.
 */
export type DiagramsWordId = keyof typeof DIAGRAMS_WORDS.english;

/**
 * One of the diagrams plugin's messages in the language shown, the hook a component says them with,
 * and a control, row or choice whose label is said each time it is read.
 */
export const { translate, useTranslate, worded } = DIAGRAMS_WORDS_PART;

/**
 * What a component that says the diagrams plugin's words calls.
 */
export type DiagramsTranslate = ReturnType<typeof useTranslate>;
