/**
 * @module
 * The schemas the workbench reads values from its page through: the list of state names the page
 * announces.
 */
import { list, text } from "../core/validation.ts";

/**
 * The state names a workbench page lists: at most 64 names of at most 80 characters.
 */
export const array = list(text({ max: 80, min: 1 }), { max: 64 });
