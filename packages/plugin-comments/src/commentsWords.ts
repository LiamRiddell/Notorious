/**
 * @module
 * The comments plugin's words part (ADR-0401): its words said in the language shown, typed by the ids
 * of its own slice (`../words.ts`), which it imports as a type only, so the English stays out of the
 * page's first script. The page's composition brings the slice in while the plugin is on.
 */
import { pluginWords } from "@notorious/app/plugin";
import type { COMMENTS_WORDS } from "../words.ts";

/**
 * The comments plugin's words part, handed to the page in its `PagePlugin`.
 */
export const COMMENTS_WORDS_PART = pluginWords<typeof COMMENTS_WORDS>("comments");

/**
 * One of the comments plugin's message ids.
 */
export type CommentsWordId = keyof typeof COMMENTS_WORDS.english;

/**
 * One of the comments plugin's messages in the language shown, the hook a component says them with,
 * and a control, row or choice whose label is said each time it is read.
 */
export const { translate, useTranslate, worded } = COMMENTS_WORDS_PART;

/**
 * What a component that says the comments plugin's words calls.
 */
export type CommentsTranslate = ReturnType<typeof useTranslate>;
