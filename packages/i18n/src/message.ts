/**
 * @module
 * The message syntax (ADR-0272): a small, safe subset of ICU MessageFormat. A message is text
 * with named arguments `{name}`, numbers `{count, number}`, plurals
 * `{count, plural, =0 {none} one {# note} other {# notes}}` and choices
 * `{kind, select, board {a board} other {something}}`. An apostrophe before `{` or `}` quotes
 * text up to the next apostrophe, and `''` is one apostrophe, as in ICU.
 *
 * A message is read once into a tree by `parseMessage`, which refuses what it cannot read with a
 * plain reason and never throws, and is written out by `formatMessage`, which never throws and
 * never reads an argument's value as message syntax: values are inserted as text only.
 */
import { FormatError } from "@notorious/validation/errors";

/**
 * The most characters one message may hold.
 */
export const MAX_MESSAGE = 4_000;

/**
 * How deeply plurals and choices may nest inside each other.
 */
export const MAX_DEPTH = 4;

/**
 * The most options one plural or choice may list.
 */
export const MAX_OPTIONS = 16;

/**
 * The longest argument name.
 */
export const MAX_ARGUMENT_NAME = 40;

/**
 * A part of a message.
 */
export type MessageNode =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "argument"; readonly name: string }
  | { readonly kind: "number"; readonly name: string }
  | { readonly kind: "pound" }
  | {
    readonly kind: "plural" | "select";
    readonly name: string;
    readonly options: ReadonlyMap<string, readonly MessageNode[]>;
  };

/**
 * A message read into its parts.
 */
export type ParsedMessage = readonly MessageNode[];

/**
 * What a message may be given for an argument.
 */
export type MessageValues = Readonly<Record<string, string | number>>;

/**
 * The kinds of value an argument takes: text, or a number (for `number` and `plural`).
 */
export type ArgumentKind = "text" | "number";

/**
 * A message read, or the reason it could not be.
 */
export type ParseResult =
  | { readonly ok: true; readonly message: ParsedMessage }
  | { readonly ok: false; readonly reason: string };

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SELECTOR = /^(?:=[0-9]{1,9}|[A-Za-z_][A-Za-z0-9_]*)$/;
const CATEGORIES: ReadonlySet<string> = new Set(["zero", "one", "two", "few", "many", "other"]);

/**
 * A reading that stopped for a reason; thrown inside this module only and always caught by
 * `parseMessage`, so it never reaches a caller.
 */
class Refusal extends FormatError {
  constructor(reason: string) {
    super({ message: reason, part: "page" });
    this.name = "Refusal";
  }
}

function refuse(reason: string): never {
  throw new Refusal(reason);
}

/**
 * Reads the text of a message into its parts. A message over `MAX_MESSAGE` characters, with an
 * unbalanced brace, an unknown argument form, a plural without `other`, or nesting deeper than
 * `MAX_DEPTH` is refused with a reason that never repeats the message.
 */
export function parseMessage(source: string): ParseResult {
  if (typeof source !== "string") return { ok: false, reason: "is not text" };
  if (source.length > MAX_MESSAGE) return { ok: false, reason: "is too long" };
  try {
    const reader = new Reader(source);
    const message = reader.nodes(0, false);
    if (!reader.done()) refuse("has a closing brace with no opening one");
    return { ok: true, message };
  } catch (failure) {
    // A Refusal says why; the reader throws nothing else, and anything that did is no message.
    return {
      ok: false,
      reason: failure instanceof Refusal ? failure.message : "could not be read",
    };
  }
}

/**
 * A cursor over the text of one message.
 */
class Reader {
  #at = 0;
  readonly #source: string;

  constructor(source: string) {
    this.#source = source;
  }

  done(): boolean {
    return this.#at >= this.#source.length;
  }

  /**
   * Reads parts until the end of the text, or until the `}` that closes the option being read.
   */
  nodes(depth: number, inOption: boolean): MessageNode[] {
    const out: MessageNode[] = [];
    let run = "";
    const flush = () => {
      if (run !== "") out.push({ kind: "text", value: run });
      run = "";
    };
    while (!this.done()) {
      const char = this.#source.charAt(this.#at);
      // A closing brace ends the option being read; outside an option it has nothing to close.
      if (char === "}") {
        if (inOption) break;
        refuse("has a closing brace with no opening one");
      }
      if (char === "{") {
        flush();
        this.#at += 1;
        out.push(this.#argument(depth));
      } else if (char === "#" && inOption) {
        flush();
        out.push({ kind: "pound" });
        this.#at += 1;
      } else if (char === "'") {
        run += this.#quote();
      } else {
        run += char;
        this.#at += 1;
      }
    }
    flush();
    return out;
  }

  /**
   * An apostrophe: `''` is one, `'{` starts text up to the next apostrophe, and any other is
   * itself.
   */
  #quote(): string {
    const next = this.#source.charAt(this.#at + 1);
    if (next === "'") {
      this.#at += 2;
      return "'";
    }
    if (next !== "{" && next !== "}" && next !== "#") {
      this.#at += 1;
      return "'";
    }
    let out = "";
    this.#at += 1;
    // Quoted text runs to the next single apostrophe, or to the end of the message.
    while (!this.done()) {
      const char = this.#source.charAt(this.#at);
      if (char === "'") {
        if (this.#source.charAt(this.#at + 1) === "'") {
          out += "'";
          this.#at += 2;
          continue;
        }
        this.#at += 1;
        return out;
      }
      out += char;
      this.#at += 1;
    }
    return out;
  }

  #word(): string {
    this.#skipSpace();
    const start = this.#at;
    while (!this.done() && /[A-Za-z0-9_=]/.test(this.#source.charAt(this.#at))) this.#at += 1;
    return this.#source.slice(start, this.#at);
  }

  #skipSpace(): void {
    while (!this.done() && /\s/.test(this.#source.charAt(this.#at))) this.#at += 1;
  }

  #expect(char: string, reason: string): void {
    this.#skipSpace();
    if (this.#source.charAt(this.#at) !== char) refuse(reason);
    this.#at += 1;
  }

  #peek(): string {
    this.#skipSpace();
    return this.#source.charAt(this.#at);
  }

  /**
   * The part after an opening brace: a name, optionally a kind and its options, then `}`.
   */
  #argument(depth: number): MessageNode {
    const name = this.#word();
    if (!NAME.test(name) || name.length > MAX_ARGUMENT_NAME) {
      refuse("has an argument with no valid name");
    }
    if (this.#peek() === "}") {
      this.#at += 1;
      return { kind: "argument", name };
    }
    this.#expect(",", "has an argument that is not closed");
    const kind = this.#word();
    if (kind === "number") {
      this.#expect("}", "has a number argument that is not closed");
      return { kind: "number", name };
    }
    if (kind !== "plural" && kind !== "select") refuse("has an argument of an unknown kind");
    if (depth >= MAX_DEPTH) refuse("nests plurals and choices too deeply");
    this.#expect(",", "has a plural or choice with no options");
    const options = this.#options(depth + 1, kind === "plural");
    return { kind: kind === "plural" ? "plural" : "select", name, options };
  }

  #options(depth: number, plural: boolean): Map<string, readonly MessageNode[]> {
    const options = new Map<string, readonly MessageNode[]>();
    while (this.#peek() !== "}") {
      if (this.done()) refuse("has a plural or choice that is not closed");
      const selector = this.#word();
      if (!SELECTOR.test(selector)) refuse("has an option with no valid name");
      if (plural && !selector.startsWith("=") && !CATEGORIES.has(selector)) {
        refuse("has a plural option that is not a plural category");
      }
      if (!plural && selector.startsWith("=")) refuse("has a choice option that starts with =");
      if (options.has(selector)) refuse("lists an option twice");
      if (options.size >= MAX_OPTIONS) refuse("has too many options");
      this.#expect("{", "has an option with no braces");
      options.set(selector, this.nodes(depth, true));
      this.#expect("}", "has an option that is not closed");
    }
    this.#at += 1;
    if (!options.has("other")) refuse("has a plural or choice with no other option");
    return options;
  }
}

/**
 * The arguments a message takes, by name, with the kind of value each needs. A name used both as
 * text and as a number is a number.
 */
export function argumentsOf(message: ParsedMessage): Map<string, ArgumentKind> {
  const found = new Map<string, ArgumentKind>();
  const note = (name: string, kind: ArgumentKind) => {
    if (kind === "number" || !found.has(name)) found.set(name, kind);
  };
  const walk = (nodes: ParsedMessage) => {
    for (const node of nodes) {
      if (node.kind === "argument") note(node.name, "text");
      else if (node.kind === "number") note(node.name, "number");
      else if (node.kind === "plural" || node.kind === "select") {
        note(node.name, node.kind === "plural" ? "number" : "text");
        for (const option of node.options.values()) walk(option);
      }
    }
  };
  walk(message);
  return found;
}

/**
 * How a message is written out.
 */
export interface FormatOptions {
  /**
   * The language numbers and plural categories follow.
   */
  readonly language: string;
  /**
   * When true, each argument's text is wrapped in Unicode isolates, so text of the other
   * direction cannot reorder the words around it (for right-to-left languages).
   */
  readonly isolate?: boolean;
  /**
   * Changes each piece of the message's own text (never an argument's value): the pseudo
   * languages use it.
   */
  readonly decorate?: ((text: string) => string) | undefined;
}

const FIRST_STRONG_ISOLATE: string = String.fromCodePoint(0x2068);
const POP_ISOLATE: string = String.fromCodePoint(0x2069);

const PLURALS = new Map<string, Intl.PluralRules>();
const NUMBERS = new Map<string, Intl.NumberFormat>();

/**
 * Keeps one Intl object per language so writing a message allocates none; the cache is cleared
 * when it grows past a bound, so a hostile run of language names cannot fill memory.
 */
function remember<Value>(cache: Map<string, Value>, language: string, make: () => Value): Value {
  const kept = cache.get(language);
  if (kept !== undefined) return kept;
  const made = make();
  if (cache.size >= 64) cache.clear();
  cache.set(language, made);
  return made;
}

/**
 * Rethrows anything but the RangeError Intl throws for a language, a time zone, a unit or a
 * value it cannot take, the one failure a formatter's caller answers with a fallback. The
 * formatters are the platform's, so nothing else is expected from them.
 */
export function intlRefused(error: unknown): void {
  if (!(error instanceof RangeError)) throw error;
}

/**
 * A language Intl can use, or English for a tag that is not one: the one tag every formatter is
 * made with, so none of them throws for the language.
 */
export function supported(language: string): string {
  try {
    return Intl.getCanonicalLocales(language)[0] ?? "en";
  } catch (error) {
    intlRefused(error);
    return "en";
  }
}

function pluralsFor(language: string): Intl.PluralRules {
  return remember(PLURALS, language, () => new Intl.PluralRules(supported(language)));
}

function numbersFor(language: string): Intl.NumberFormat {
  return remember(NUMBERS, language, () => new Intl.NumberFormat(supported(language)));
}

/**
 * Writes a message out with its arguments. An argument that is missing is written as its own
 * `{name}` so the gap is plain; a value is only ever inserted as text.
 */
export function formatMessage(
  message: ParsedMessage,
  values: MessageValues | undefined,
  options: FormatOptions,
): string {
  const parts: string[] = [];
  write(message, values ?? {}, options, undefined, parts);
  return parts.join("");
}

function valueOf(values: MessageValues, name: string): string | number | undefined {
  return Object.hasOwn(values, name) ? values[name] : undefined;
}

function numberOf(value: string | number | undefined): number {
  const asNumber = typeof value === "number" ? value : Number(value);
  return Number.isFinite(asNumber) ? asNumber : 0;
}

function isolated(text: string, options: FormatOptions): string {
  return options.isolate === true ? `${FIRST_STRONG_ISOLATE}${text}${POP_ISOLATE}` : text;
}

function write(
  nodes: ParsedMessage,
  values: MessageValues,
  options: FormatOptions,
  pound: number | undefined,
  out: string[],
): void {
  // Each part writes itself; a value is only ever pushed as text, never read again as a message.
  for (const node of nodes) {
    switch (node.kind) {
      case "text":
        out.push(options.decorate === undefined ? node.value : options.decorate(node.value));
        break;
      case "argument": {
        const value = valueOf(values, node.name);
        out.push(value === undefined ? `{${node.name}}` : isolated(String(value), options));
        break;
      }
      case "number": {
        const value = valueOf(values, node.name);
        out.push(
          value === undefined
            ? `{${node.name}}`
            : isolated(numbersFor(options.language).format(numberOf(value)), options),
        );
        break;
      }
      case "pound":
        out.push(numbersFor(options.language).format(pound ?? 0));
        break;
      case "plural":
      case "select":
        writeChoice(node, values, options, out);
        break;
    }
  }
}

function writeChoice(
  node: Extract<MessageNode, { kind: "plural" | "select" }>,
  values: MessageValues,
  options: FormatOptions,
  out: string[],
): void {
  const value = valueOf(values, node.name);
  if (node.kind === "select") {
    const chosen = node.options.get(String(value)) ?? node.options.get("other") ?? [];
    write(chosen, values, options, undefined, out);
    return;
  }
  const count = numberOf(value);
  const chosen = node.options.get(`=${count}`) ??
    node.options.get(pluralsFor(options.language).select(count)) ?? node.options.get("other") ??
    [];
  write(chosen, values, options, count, out);
}
