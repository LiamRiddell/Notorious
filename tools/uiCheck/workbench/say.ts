/**
 * @module
 * The words of a surface drawn on the workbench. A surface passes every string a person reads through
 * `say`, as the app passes them through its translator, so the workbench can draw the same surface in
 * English, in the accented and longer pseudo-language (`en-XA`, the vowels doubled and accented,
 * about 40 percent longer, as `@notorious/i18n` makes it) and in the mirrored one (`ar-XB`, English
 * written right to left).
 */
import { accent } from "@notorious/i18n";

/**
 * The language the workbench draws in, set by the workbench page before the surface renders.
 */
export function workbenchLanguage(): string {
  const chosen: unknown = Reflect.get(globalThis, "__workbenchLanguage");
  return typeof chosen === "string" ? chosen : "en";
}

/**
 * A string as the workbench's language shows it.
 */
export function say(english: string): string {
  return workbenchLanguage() === "en-XA" ? accent(english) : english;
}
