/**
 * @module
 *
 * The safe text and fields an error carries (ADR-0321): its message cut to size with the
 * characters that could disguise it removed, its stack with the home folder shortened to `~`,
 * and its context, which holds only ids, counts, sizes and durations. A thrown value is read
 * here without trusting it: a getter that throws or a hostile proxy gives a plain description
 * instead of a second error.
 *
 * This is part of the slim errors module every layer carries (ADR-0326), so it holds no schema:
 * a context is read here field by field against the same limits the schemas of
 * `errorSchemas.ts` state for the wire, and nothing runs as the module loads.
 */

/**
 * The most characters an error's message keeps.
 */
export const MAX_ERROR_MESSAGE = 2_000;

/**
 * The most characters an error's stack keeps.
 */
export const MAX_ERROR_STACK = 8_000;

/**
 * The most fields an error's context, or the parameters of its words, may hold.
 */
export const MAX_ERROR_FIELDS = 16;

/**
 * The longest text a context field may hold.
 */
export const MAX_CONTEXT_TEXT = 128;

/**
 * The longest text a parameter of an error's words may hold.
 */
export const MAX_PARAMETER_TEXT = 256;

/**
 * A context field's name: a short camelCase word, starting with a lowercase letter, and never
 * one of the names every object inherits (`constructor`, `prototype`).
 */
export const CONTEXT_NAME = /^(?!(?:constructor|prototype)$)[a-z][A-Za-z0-9]{0,31}$/;

/**
 * A context field's text: an id, a role or a short name in plain ASCII, never free text from a
 * vault. Letters, digits, spaces and `_ . : ~ / -` only, so neither markup nor a look-alike
 * character can pass.
 */
export const CONTEXT_TEXT = /^[\w .:~/-]*$/;

/**
 * An error's context: safe facts about what failed, by name.
 */
export type ErrorContext = Readonly<Record<string, string | number | boolean>>;

/**
 * The parameters of an error's words: the names and counts the catalog's message puts in.
 */
export type ErrorParameters = Readonly<Record<string, string | number>>;

/**
 * Characters that could hide or disguise what a message says: control characters other than a
 * tab or a line break (Unicode's `Cc`, terminal escapes among them), the format characters
 * (`Cf`: zero-width characters, the marks that turn text around, the byte-order mark), and the
 * line and paragraph separators.
 */
const DISGUISING_CHARACTERS = /(?![\t\n])[\p{Cc}\p{Cf}\u2028\u2029]/gu;

/**
 * `value` as text of at most `max` characters, with every disguising character a space and no
 * character broken in two.
 */
export function cleanText(value: string, max: number): string {
  const cut = value.toWellFormed().replace(DISGUISING_CHARACTERS, " ").slice(0, max);
  return cut.isWellFormed() ? cut : cut.slice(0, -1);
}

/**
 * The home folder pattern, once built.
 */
let homeFolder: RegExp | undefined;

/**
 * The pattern that finds a home folder in a path, on Windows (`C:\Users\name`, any letter case
 * and either slash, or `/mnt/c/Users/name` from the Linux subsystem), Linux (`/home/name`) or
 * macOS (`/Users/name`), up to the folder's own name. It begins where a word does, so `/srv/home/x`
 * and `/usr/home/x` are not one.
 *
 * It is built the first time it is asked for, never as the module loads, so a script that makes an
 * error and never shortens a path carries none of it (ADR-0326).
 */
function homeFolderPattern(): RegExp {
  // One character of a person's account name: any but a space, a slash, the characters a Windows
  // account or file name cannot hold, and the quotes and brackets that end a path in a sentence.
  const character = "[^\\s\\\\/:*?\"<>|,;=+\\[\\]'\\x60()]";
  // One word of a name, which may hold an apostrophe between its letters (O'Brien).
  const word = `${character}+(?:'${character}+)*`;
  // A name with spaces (Sam Lee, up to six words) counts only when a slash follows it, so the words
  // after a path in a sentence ("C:\Users\sam does not exist") stay; one word counts wherever it ends.
  const name = `(?:${word}(?: ${word}){1,5}(?=[\\\\/])|${word})`;
  homeFolder ??= new RegExp(
    `(?<![A-Za-z0-9])(?:[A-Za-z]:|/mnt/[a-z])[\\\\/]+Users[\\\\/]+${name}` +
      `|(?<![\\w.~-])/(?:Users|home)/${name}`,
    "giu",
  );
  return homeFolder;
}

/**
 * A pattern for the folder `home`, written with either slash, and in any letter case when it is a
 * Windows path; null for a home too short to be one, which would shorten every path.
 */
function homePattern(home: string): RegExp | null {
  const trimmed = home.replace(/[\\/]+$/, "");
  if (trimmed.length < 3) return null;
  const leading = /^[\\/]*/.exec(trimmed)?.[0].length ?? 0;
  const parts = trimmed.slice(leading).split(/[\\/]+/).map((part) =>
    part.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
  );
  const windows = /^[A-Za-z]:|^[\\/]{2}/.test(trimmed);
  // What may follow the end of the folder: a slash, space, quote, bracket or other mark that ends
  // it, or nothing, so `/data/al` is never read as the start of `/data/alice`.
  const after = "(?=\\.*(?:$|[\\\\/\\s:;,\"'\\x60)\\]>}|]))";
  const start = leading === 0 ? "(?<![\\w.~-])" : `(?<![\\w.~-])[\\\\/]{${leading}}`;
  return new RegExp(`${start}${parts.join("[\\\\/]+")}${after}`, windows ? "giu" : "gu");
}

/**
 * `value` with the home folder written as `~`: any home folder the patterns know (so a path in a
 * stack never says who ran it, whoever's it is), then the folder named by `home` when given, on
 * its own words: `/home/al` never cuts into `/home/alice`.
 */
export function shortenHome(value: string, home?: string): string {
  const shortened = value.replace(homeFolderPattern(), "~");
  const own = home === undefined ? null : homePattern(home);
  return own === null ? shortened : shortened.replace(own, "~");
}

/**
 * True for a number a field may hold: no larger than a safe whole number either way, which
 * leaves out `NaN` and both infinities.
 */
function isSafeNumber(value: unknown): value is number {
  return typeof value === "number" && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
}

/**
 * A context field's value as it is kept, or undefined for one that is not a safe fact.
 */
function contextValue(value: unknown): string | number | boolean | undefined {
  if (isSafeNumber(value)) return Object.is(value, -0) ? 0 : value;
  if (typeof value === "boolean") return value;
  const isText = typeof value === "string" && value.length <= MAX_CONTEXT_TEXT &&
    CONTEXT_TEXT.test(value);
  return isText ? value : undefined;
}

/**
 * A parameter's value as it is kept, or undefined for one that is neither a count nor a short
 * whole text.
 */
function parameterValue(value: unknown): string | number | undefined {
  if (isSafeNumber(value)) return Object.is(value, -0) ? 0 : value;
  const isText = typeof value === "string" && value.length <= MAX_PARAMETER_TEXT &&
    value.isWellFormed();
  return isText ? value : undefined;
}

/**
 * The fields of `given` whose names and values read, at most `MAX_ERROR_FIELDS` of them, frozen.
 * Only the first `MAX_ERROR_FIELDS * 4` own enumerable fields are looked at, a getter is never
 * run, and a field that does not read is left out rather than refusing the whole error, since an
 * error must always be made. A hostile object whose names or fields cannot be read gives none.
 */
function keptFields<Value>(
  given: unknown,
  read: (value: unknown) => Value | undefined,
): Readonly<Record<string, Value>> {
  const kept: Record<string, Value> = {};
  if (typeof given !== "object" || given === null) return Object.freeze(kept);
  let count = 0;
  for (const name of attempt(() => Object.keys(given), []).slice(0, MAX_ERROR_FIELDS * 4)) {
    const field = attempt(() => Object.getOwnPropertyDescriptor(given, name), undefined);
    const value = field !== undefined && "value" in field && CONTEXT_NAME.test(name)
      ? read(field.value)
      : undefined;
    if (value === undefined || count >= MAX_ERROR_FIELDS) continue;
    kept[name] = value;
    count += 1;
  }
  return Object.freeze(kept);
}

/**
 * The fields of `given` that are safe to keep as context: each a camelCase name with a finite
 * number, true or false, or a short ASCII id (`CONTEXT_TEXT`).
 */
export function safeContext(given: unknown): ErrorContext {
  return keptFields(given, contextValue);
}

/**
 * The parameters of `given` that are a count or a short text, the rest left out.
 */
export function safeParameters(given: unknown): ErrorParameters {
  return keptFields(given, parameterValue);
}

/**
 * What a read of a value that may be hostile gave: its value, or what it threw, handed back to
 * the caller as a value to handle.
 */
export type Settled<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly thrown: unknown };

/**
 * Runs `read` and answers what it gave or what it threw, as a value: how the error machinery
 * reads a value being described as an error, whose getters and proxy traps may throw anything.
 * Nothing it threw is read, described or logged here, which could throw again; the caller
 * decides what a failed read means.
 */
export function settle<Value>(read: () => Value): Settled<Value> {
  try {
    return { ok: true, value: read() };
  } catch (thrown) {
    return { ok: false, thrown };
  }
}

/**
 * The answer of `read`, or `fallback` when reading throws. Only the error machinery uses this,
 * for a value being described as an error, which may be hostile: what such a value throws when
 * read is as untrusted as the value, and the fallback is the description of a value that could
 * not be read.
 */
export function attempt<Value>(read: () => Value, fallback: Value): Value {
  const settled = settle(read);
  return settled.ok ? settled.value : fallback;
}

/**
 * What can be said of any thrown value: its name, its message, its stack and its cause, each
 * read without trusting the value.
 */
export interface ThrownDescription {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  readonly cause?: unknown;
}

/**
 * The name an error may be known by on the wire and in the log: a class name such as
 * `VaultRestarted` or `TypeError`. Anything else is called `Error`.
 */
export const ERROR_NAME = /^[A-Z][A-Za-z0-9]{0,63}$/;

/**
 * Describes a thrown value: an `Error` by its own fields, a text by itself, and anything else
 * by its kind, never by running its code.
 */
export function describeThrown(value: unknown): ThrownDescription {
  if (typeof value === "string") {
    return { name: "Error", message: cleanText(value, MAX_ERROR_MESSAGE) };
  }
  const isError = attempt(() => value instanceof Error, false);
  if (!isError || typeof value !== "object" || value === null) {
    return { name: "Error", message: `a ${value === null ? "null" : typeof value} was thrown` };
  }
  const name = attempt(() => Reflect.get(value, "name"), "Error");
  const message = attempt(() => Reflect.get(value, "message"), "");
  const stack = attempt(() => Reflect.get(value, "stack"), undefined);
  const hasCause = attempt(() => Object.hasOwn(value, "cause"), false);
  return {
    name: typeof name === "string" && ERROR_NAME.test(name) ? name : "Error",
    message: typeof message === "string" ? cleanText(message, MAX_ERROR_MESSAGE) : "",
    ...(typeof stack === "string" ? { stack: cleanText(stack, MAX_ERROR_STACK) } : {}),
    ...(hasCause ? { cause: attempt(() => Reflect.get(value, "cause"), undefined) } : {}),
  };
}
