/**
 * @module
 * The images plugin's words part (ADR-0401): its words said in the language shown, typed by the ids
 * of its own slice (`../words.ts`), which it imports as a type only, so the English stays out of the
 * page's first script. The page's composition brings the slice in while the plugin is on.
 */
import { pluginWords } from "@notorious/app/plugin";
import type { IMAGES_WORDS } from "../words.ts";

/**
 * The images plugin's words part, handed to the page in its `PagePlugin`.
 */
export const IMAGES_WORDS_PART = pluginWords<typeof IMAGES_WORDS>("images");

/**
 * One of the images plugin's message ids.
 */
export type ImagesWordId = keyof typeof IMAGES_WORDS.english;

/**
 * One of the images plugin's messages in the language shown, the hook a component says them with,
 * and a control, row or choice whose label is said each time it is read.
 */
export const { translate, useTranslate, worded } = IMAGES_WORDS_PART;

/**
 * What a component that says the images plugin's words calls.
 */
export type ImagesTranslate = ReturnType<typeof useTranslate>;
