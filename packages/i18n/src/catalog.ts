/**
 * @module
 * Message catalogs (ADR-0272). A catalog is data: a JSON file of message ids and their text in
 * one language, read through a schema, checked entry by entry, and never evaluated. English, the
 * source language, is written in TypeScript so its ids are typed; every other language is a file
 * loaded on demand.
 *
 * ```json
 * { "format": 1, "language": "fr", "messages": { "titleBar.home": "Accueil" } }
 * ```
 *
 * A file that is too large, is not JSON, repeats a key, names a prototype word as a key, or is
 * for another language is refused whole. A single entry whose id is not an id, whose text holds a
 * control or bidirectional override character, or which does not parse as a message is left out
 * with its reason, and that message shows in English.
 */
import {
  check,
  checkJson,
  dictionary,
  literal,
  object,
  text,
  unknownValue,
} from "@notorious/validation";
import { type ArgumentKind, argumentsOf, MAX_MESSAGE, parseMessage } from "./message.ts";
import type { ParsedMessage } from "./message.ts";
import { isLanguageTag } from "./language.ts";

/**
 * The version of the catalog file format.
 */
export const CATALOG_FORMAT = 1;

/**
 * The most characters a catalog file may hold.
 */
export const MAX_CATALOG_CHARS = 1_000_000;

/**
 * The most messages one catalog may hold.
 */
export const MAX_MESSAGES = 20_000;

/**
 * The longest message id.
 */
export const MAX_ID = 100;

/**
 * A message id: two or more dot-separated words in camel case, starting with a lower-case
 * letter (`titleBar.home`). ASCII only, so no look-alike letter can make a second id that reads
 * as the first.
 */
export const MESSAGE_ID: RegExp = /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)+$/;

/**
 * Characters a message may not hold: C0 and C1 controls other than tab, line feed and carriage
 * return, line and paragraph separators, zero width space and joiner-like invisible operators,
 * the byte order mark, and the bidirectional embeddings, overrides and isolates that reorder
 * text on screen without showing. The marks LRM, RLM and ALM, and the joiners ZWJ and ZWNJ,
 * stay allowed because right-to-left and Indic writing needs them.
 */
const FORBIDDEN = new RegExp(
  "[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u200B\\u2028\\u2029" +
    "\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF]",
  "u",
);

/**
 * True when a message holds a character `FORBIDDEN` lists.
 */
export function hasForbiddenCharacter(message: string): boolean {
  return FORBIDDEN.test(message);
}

/**
 * The messages of one language, by id. Messages are read into their parts the first time they
 * are used, so a catalog of thousands costs nothing until a message is shown.
 */
export class Catalog {
  readonly language: string;
  readonly #texts: ReadonlyMap<string, string>;
  readonly #parsed = new Map<string, ParsedMessage | null>();

  constructor(language: string, texts: ReadonlyMap<string, string>) {
    this.language = language;
    this.#texts = texts;
  }

  /**
   * How many messages it holds.
   */
  get size(): number {
    return this.#texts.size;
  }

  /**
   * Every id, in the order they were written.
   */
  ids(): IterableIterator<string> {
    return this.#texts.keys();
  }

  /**
   * The text of a message as written, or undefined when there is none.
   */
  source(id: string): string | undefined {
    return this.#texts.get(id);
  }

  /**
   * The message read into its parts, or undefined when there is none or it cannot be read.
   */
  message(id: string): ParsedMessage | undefined {
    const kept = this.#parsed.get(id);
    if (kept !== undefined) return kept ?? undefined;
    const written = this.#texts.get(id);
    if (written === undefined) return undefined;
    const read = parseMessage(written);
    this.#parsed.set(id, read.ok ? read.message : null);
    return read.ok ? read.message : undefined;
  }
}

/**
 * One entry left out of a catalog, and why. The reason never repeats the entry's text.
 */
export interface RejectedEntry {
  readonly id: string;
  readonly reason: string;
}

/**
 * A catalog file read: the catalog of the entries that passed, and the entries that did not;
 * or the reason the whole file was refused.
 */
export type CatalogReading =
  | {
    readonly ok: true;
    readonly catalog: Catalog;
    readonly rejected: readonly RejectedEntry[];
  }
  | { readonly ok: false; readonly problem: string };

const FILE = object({
  format: literal(CATALOG_FORMAT),
  language: text({ max: 35 }),
  messages: dictionary(unknownValue(), { max: MAX_MESSAGES }),
});

/**
 * A key that appears twice inside one object of JSON text that is already known to be valid, or
 * undefined. `JSON.parse` keeps the last of two equal keys without a word, so a translation that
 * silently loses an entry is found here instead.
 */
export function findDuplicateKey(json: string): string | undefined {
  const stack: ({ readonly keys: Set<string>; expectKey: boolean } | null)[] = [];
  let at = 0;
  // Walk the text once: a string where an object expects a key is a key; brackets track nesting.
  while (at < json.length) {
    const char = json.charAt(at);
    if (char === '"') {
      let end = at + 1;
      while (end < json.length && json.charAt(end) !== '"') {
        end += json.charAt(end) === "\\" ? 2 : 1;
      }
      const top = stack[stack.length - 1];
      if (top !== undefined && top !== null && top.expectKey) {
        const key = String(JSON.parse(json.slice(at, end + 1)));
        if (top.keys.has(key)) return key;
        top.keys.add(key);
        top.expectKey = false;
      }
      at = end + 1;
      continue;
    }
    const top = stack[stack.length - 1];
    if (char === "{") stack.push({ keys: new Set(), expectKey: true });
    else if (char === "[") stack.push(null);
    else if (char === "}" || char === "]") stack.pop();
    else if (char === "," && top !== undefined && top !== null) top.expectKey = true;
    at += 1;
  }
  return undefined;
}

function shown(key: string): string {
  return JSON.stringify(key.slice(0, 40));
}

/**
 * Why one entry cannot be used, or undefined when it can.
 */
export function entryProblem(id: string, value: unknown): string | undefined {
  if (id.length > MAX_ID || !MESSAGE_ID.test(id)) return "the id is not a valid message id";
  if (typeof value !== "string") return "the message is not text";
  if (value.length > MAX_MESSAGE) return "the message is too long";
  if (!value.isWellFormed()) return "the message holds a broken character";
  if (hasForbiddenCharacter(value)) {
    return "the message holds a control or direction-changing character";
  }
  const read = parseMessage(value);
  return read.ok ? undefined : `the message ${read.reason}`;
}

/**
 * Reads the text of a catalog file. `expected` is the language the file must be for; a file
 * for another language is refused, so a mix-up cannot show one language as another. Never
 * throws.
 */
export function parseCatalogText(json: unknown, expected?: string): CatalogReading {
  if (typeof json !== "string") return { ok: false, problem: "is not text" };
  if (json.length > MAX_CATALOG_CHARS) return { ok: false, problem: "is too large" };
  const read = checkJson(unknownValue(), json);
  if (!read.ok) return { ok: false, problem: "is not valid JSON" };
  const parsed = read.value;
  const duplicate = findDuplicateKey(json);
  if (duplicate !== undefined) return { ok: false, problem: `repeats the key ${shown(duplicate)}` };
  const file = check(FILE, parsed, "catalog");
  if (!file.ok) return { ok: false, problem: `${file.problem.path} ${file.problem.message}` };
  const { language, messages } = file.value;
  if (!isLanguageTag(language)) return { ok: false, problem: "names no valid language" };
  if (expected !== undefined && language.toLowerCase() !== expected.toLowerCase()) {
    return { ok: false, problem: "is for another language" };
  }
  return readMessages(language, messages);
}

function readMessages(language: string, messages: Record<string, unknown>): CatalogReading {
  const kept = new Map<string, string>();
  const rejected: RejectedEntry[] = [];
  for (const [id, value] of Object.entries(messages)) {
    const problem = entryProblem(id, value);
    if (problem === undefined && typeof value === "string") kept.set(id, value);
    else rejected.push({ id: id.slice(0, 40), reason: problem ?? "the message is not text" });
  }
  return { ok: true, catalog: new Catalog(language, kept), rejected };
}

/**
 * Makes a catalog from messages written in code, as English is. Nothing is checked here;
 * `problemsInSource` checks them, and the tests run it over English.
 */
export function catalogOf(
  language: string,
  messages: Readonly<Record<string, string>>,
): Catalog {
  return new Catalog(language, new Map(Object.entries(messages)));
}

/**
 * Every entry of a catalog that `entryProblem` refuses.
 */
export function problemsInSource(catalog: Catalog): RejectedEntry[] {
  const out: RejectedEntry[] = [];
  for (const id of catalog.ids()) {
    const problem = entryProblem(id, catalog.source(id));
    if (problem !== undefined) out.push({ id, reason: problem });
  }
  return out;
}

/**
 * One way a translation does not agree with English.
 */
export interface CatalogProblem {
  readonly id: string;
  readonly problem: "not in English" | "arguments differ";
}

function describeArguments(args: ReadonlyMap<string, ArgumentKind>): string {
  return [...args].map(([name, kind]) => `${name}:${kind}`).sort().join(",");
}

/**
 * Where `other` does not agree with `source` (English): an id English does not have, or a message
 * that takes other arguments than English's does. A message `other` leaves out is not a
 * problem; it shows in English.
 */
export function compareCatalogs(source: Catalog, other: Catalog): CatalogProblem[] {
  const out: CatalogProblem[] = [];
  for (const id of other.ids()) {
    const english = source.message(id);
    const translated = other.message(id);
    if (english === undefined) out.push({ id, problem: "not in English" });
    else if (
      translated !== undefined &&
      describeArguments(argumentsOf(english)) !== describeArguments(argumentsOf(translated))
    ) out.push({ id, problem: "arguments differ" });
  }
  return out;
}
