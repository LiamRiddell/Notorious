/**
 * @module
 * The timers plugin's words part (ADR-0401): its words said in the language shown, typed by the
 * ids of its own slice (`../words.ts`), which it imports as a type only, so the English stays out
 * of the page's first script. The page's composition brings the slice in while the plugin is on.
 */
import { pluginWords } from "@notorious/app/plugin";
import type { TIMERS_WORDS } from "../words.ts";

/**
 * The timers plugin's words part, handed to the page in `TIMERS_PAGE`.
 */
export const TIMER_WORDS = pluginWords<typeof TIMERS_WORDS>("timers");

/**
 * One of the timers plugin's messages in the language shown, and the hook a component says them
 * with.
 */
export const { translate, useTranslate } = TIMER_WORDS;
