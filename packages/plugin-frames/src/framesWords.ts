/**
 * @module
 * The frames plugin's words part (ADR-0401): its words said in the language shown, typed by the ids
 * of its own slice (`../words.ts`), which it imports as a type only, so the English stays out of the
 * page's first script. The page's composition brings the slice in while the plugin is on.
 */
import { pluginWords } from "@notorious/app/plugin";
import type { FRAMES_WORDS } from "../words.ts";

/**
 * The frames plugin's words part, handed to the page in its `PagePlugin`.
 */
export const FRAMES_WORDS_PART = pluginWords<typeof FRAMES_WORDS>("frames");

/**
 * One of the frames plugin's message ids.
 */
export type FramesWordId = keyof typeof FRAMES_WORDS.english;

/**
 * One of the frames plugin's messages in the language shown, the hook a component says them with,
 * and a control, row or choice whose label is said each time it is read.
 */
export const { translate, useTranslate, worded } = FRAMES_WORDS_PART;

/**
 * What a component that says the frames plugin's words calls.
 */
export type FramesTranslate = ReturnType<typeof useTranslate>;
