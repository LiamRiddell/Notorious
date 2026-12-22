/**
 * @module
 * Where a flag's value comes from besides its default: the choices the person made in Labs, kept
 * on the device as one JSON text, and the value a developer sets in the environment
 * (`NOTORIOUS_PLUGINS`). Both are read through a `@notorious/validation` schema and never
 * trusted: a name that is no flag, a value that is not true or false and a text that is too long
 * are left out, and what is left out is counted, never echoed (ADR-0357).
 *
 * The environment value is a list of words separated by commas or spaces: `all` turns every
 * plugin on, `none` turns every plugin off, `defaults` clears what came before it, and a flag's
 * name turns it on, with `+` before it the same and with `-` before it off.
 */
import { check, checkJson, dictionary, text, unknownValue } from "@notorious/validation";
import { type PluginId, pluginOf, PLUGINS } from "./pluginTable.ts";

/**
 * The flags a source sets, by name; a plugin it leaves out is not mentioned.
 */
export type PluginOverrides = ReadonlyMap<PluginId, boolean>;

/**
 * What reading a source found: the flags it set, and how many words or fields it left out because
 * they named no plugin or held no true or false.
 */
export interface ReadOverrides {
  readonly overrides: PluginOverrides;
  readonly ignored: number;
}

/**
 * The most characters the stored text and the environment value may hold: the table's names and a
 * word of room each.
 */
export const MAX_PLUGIN_TEXT = 2_000;

/**
 * The most fields the stored object may hold.
 */
export const MAX_PLUGIN_FIELDS = 200;

/**
 * Nothing set.
 */
const NONE: ReadOverrides = Object.freeze({ overrides: new Map(), ignored: 0 });

/**
 * The stored choices as the device keeps them: an object of any values, each read on its own.
 */
const STORED = dictionary(unknownValue(), { max: MAX_PLUGIN_FIELDS });

/**
 * The environment value: text of a limited size.
 */
const ENVIRONMENT = text({ max: MAX_PLUGIN_TEXT });

/**
 * The choices kept on the device, from the JSON text the app state holds, or nothing set for a
 * missing value, text that is not JSON, one with a field named `__proto__` and anything else the
 * schema refuses. Each field is read on its own: a plugin that holds anything but true or false, and
 * a name that is no flag, is left out and counted.
 */
export function readStoredOverrides(stored: unknown): ReadOverrides {
  if (typeof stored !== "string" || stored.length > MAX_PLUGIN_TEXT) return NONE;
  const read = checkJson(STORED, stored, "plugins");
  if (!read.ok) return NONE;
  const overrides = new Map<PluginId, boolean>();
  let ignored = 0;
  for (const name of Object.keys(read.value)) {
    const plugin = pluginOf(name);
    const value = Object.getOwnPropertyDescriptor(read.value, name)?.value;
    if (plugin === undefined || typeof value !== "boolean") ignored += 1;
    else overrides.set(plugin.id, value);
  }
  return { overrides, ignored };
}

/**
 * The JSON text the device keeps for a set of choices: the flags, by name, in the table's order.
 */
export function writeStoredOverrides(overrides: PluginOverrides): string {
  const fields: Record<string, boolean> = {};
  for (const plugin of PLUGINS) {
    const value = overrides.get(plugin.id);
    if (value !== undefined) fields[plugin.id] = value;
  }
  return JSON.stringify(fields);
}

/**
 * Applies one word of the environment value to the choices so far; true when it was understood.
 */
function applyWord(word: string, choices: Map<PluginId, boolean>): boolean {
  if (word === "defaults") {
    choices.clear();
    return true;
  }
  if (word === "all" || word === "none") {
    for (const plugin of PLUGINS) choices.set(plugin.id, word === "all");
    return true;
  }
  const sign = word.startsWith("-") ? false : true;
  const name = word.startsWith("-") || word.startsWith("+") ? word.slice(1) : word;
  const plugin = pluginOf(name);
  if (plugin === undefined) return false;
  choices.set(plugin.id, sign);
  return true;
}

/**
 * The flags a developer's environment value sets (`NOTORIOUS_PLUGINS`), read word by word in the
 * order written, so a later word wins. A missing value sets nothing; a value that is not text or
 * is over the limit is refused whole; a word that names no plugin is left out and counted.
 */
export function readEnvironmentOverrides(value: unknown): ReadOverrides {
  if (value === undefined || value === null) return NONE;
  const read = check(ENVIRONMENT, value, "NOTORIOUS_PLUGINS");
  if (!read.ok) return { overrides: new Map(), ignored: 1 };
  const choices = new Map<PluginId, boolean>();
  let ignored = 0;
  for (const word of read.value.split(/[\s,]+/)) {
    if (word !== "" && !applyWord(word, choices)) ignored += 1;
  }
  return { overrides: choices, ignored };
}
