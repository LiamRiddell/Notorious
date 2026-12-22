/**
 * @module
 * Turns a command's JSON Schema into TypeScript: primitive fields inline with their limits in a
 * doc comment, and a list of choices used more than once, or longer than eight, hoisted to a
 * named type. A list longer than `ABBREVIATE_OVER` is shown by its first twelve when the writer
 * abbreviates, with the rest one describe away.
 */

/**
 * A JSON Schema node, as the registry writes it.
 */
export type SchemaNode = Readonly<Record<string, unknown>>;

/**
 * Whether a value is a JSON Schema node: a plain object, not a list.
 */
export function isSchemaNode(value: unknown): value is SchemaNode {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Choices past this many are shown by their first twelve when the writer abbreviates.
 */
export const ABBREVIATE_OVER = 24;

/**
 * How many choices an abbreviated list shows.
 */
const SHOWN_CHOICES = 12;

/**
 * A name in PascalCase from words split on anything that is not a letter or a digit.
 */
export function pascalCase(words: string): string {
  return words.split(/[^A-Za-z0-9]+/).filter((part) => part.length > 0)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`).join("");
}

/**
 * Text safe inside a doc comment: a closing `*` and `/` pair is broken apart, so a description
 * can never end the comment early and write declarations of its own.
 */
export function commentSafe(text: string): string {
  return text.replaceAll("*/", "* /");
}

/**
 * The choices of a node, when it lists them.
 */
function choicesOf(node: SchemaNode): readonly unknown[] | undefined {
  const choices = node["enum"];
  return Array.isArray(choices) ? choices : undefined;
}

/**
 * The key two nodes share when they are the same type: choices by their values alone.
 */
function keyOf(node: SchemaNode): string {
  const choices = choicesOf(node);
  return choices === undefined ? JSON.stringify(node) : `enum:${JSON.stringify(choices)}`;
}

/**
 * Whether a node is worth a name of its own, given how often it appears.
 */
function hoistable(node: SchemaNode, count: number): boolean {
  const choices = choicesOf(node);
  if (choices !== undefined) return choices.length > 8 || (count > 1 && choices.length > 3);
  return node["type"] === "object" && count > 1 && JSON.stringify(node).length > 160;
}

/**
 * One range limit as words, or nothing when the node sets none.
 */
function rangeWords(low: unknown, high: unknown, unit: string): string | undefined {
  if (typeof low === "number" && typeof high === "number") return `${low} to ${high}${unit}`;
  if (typeof high === "number") return `at most ${high}${unit}`;
  if (typeof low === "number" && low > 0) return `at least ${low}${unit}`;
  return undefined;
}

/**
 * A node's description and limits as one sentence, ending in a space, or nothing.
 */
export function describeNode(node: SchemaNode): string {
  const parts: string[] = [];
  if (typeof node["description"] === "string") parts.push(node["description"]);
  const limits = [
    rangeWords(node["minimum"], node["maximum"], ""),
    rangeWords(node["minLength"], node["maxLength"], " characters"),
    rangeWords(node["minItems"], node["maxItems"], " items"),
    typeof node["pattern"] === "string" ? `matches /${node["pattern"]}/` : undefined,
  ].filter((limit) => limit !== undefined);
  if (limits.length > 0) parts.push(`(${limits.join(", ")})`);
  return parts.length === 0 ? "" : `${commentSafe(parts.join(" "))}. `;
}

/**
 * A one-line doc comment from a node's description and limits, or nothing.
 */
export function documentLine(node: unknown, indent: string): string {
  if (!isSchemaNode(node)) return "";
  const text = describeNode(node).trim();
  return text.length === 0 ? "" : `${indent}/** ${text} */\n`;
}

/**
 * The nodes directly inside a node: its fields, its items, its values and its options.
 */
function childrenOf(node: SchemaNode): unknown[] {
  const properties = node["properties"];
  const options = node["anyOf"];
  return [
    ...(isSchemaNode(properties) ? Object.values(properties) : []),
    node["items"],
    node["additionalProperties"],
    ...(Array.isArray(options) ? options : []),
  ];
}

/**
 * Writes JSON Schema nodes as TypeScript, hoisting what repeats into named types.
 */
export class TypeWriter {
  readonly #named = new Map<string, string>();
  readonly #aliases = new Map<string, string>();
  readonly #counts = new Map<string, number>();
  readonly #names = new Set<string>();
  readonly #references = new Map<string, ReadonlySet<string>>();
  readonly #abbreviate: boolean;
  #used: Set<string> | null = null;

  /**
   * A writer; `abbreviate` shows a long list of choices by its first twelve.
   */
  constructor(abbreviate: boolean) {
    this.#abbreviate = abbreviate;
  }

  /**
   * Counts a node and everything inside it, so the writing pass knows what repeats.
   */
  count(node: unknown): void {
    if (!isSchemaNode(node)) return;
    const key = keyOf(node);
    this.#counts.set(key, (this.#counts.get(key) ?? 0) + 1);
    for (const child of childrenOf(node)) this.count(child);
  }

  /**
   * The named types written so far, by name, in the order they were first written.
   */
  aliases(): ReadonlyMap<string, string> {
    return this.#aliases;
  }

  /**
   * The type of `node`, with `hint` naming it if it is hoisted.
   */
  type(node: unknown, hint: string, indent: string): string {
    if (!isSchemaNode(node)) return "unknown";
    const key = keyOf(node);
    if (!hoistable(node, this.#counts.get(key) ?? 0)) return this.#inline(node, hint, indent);
    const name = this.#hoist(node, key, hint);
    this.#used?.add(name);
    return name;
  }

  /**
   * Starts recording the named types written from now on: the set fills as types are written.
   */
  record(): ReadonlySet<string> {
    const used = new Set<string>();
    this.#used = used;
    return used;
  }

  /**
   * Stops recording.
   */
  stopRecording(): void {
    this.#used = null;
  }

  /**
   * The named types `names` and every named type they use, in the order they were first written.
   */
  aliasesOf(names: Iterable<string>): string[] {
    const wanted = new Set<string>();
    const visit = (name: string) => {
      if (wanted.has(name)) return;
      wanted.add(name);
      for (const inner of this.#references.get(name) ?? []) visit(inner);
    };
    for (const name of names) visit(name);
    return [...this.#aliases].filter(([name]) => wanted.has(name)).map(([, text]) => text);
  }

  /**
   * Keeps `names` from being given to a hoisted type: the names the declaration file already
   * holds (its own interfaces and TypeScript's globals), which a type made from a command's or a
   * field's name would otherwise shadow or clash with (security review L4).
   */
  reserve(names: Iterable<string>): void {
    for (const name of names) this.#names.add(name);
  }

  /**
   * A name for a hoisted type: the hint in PascalCase, numbered when it is taken.
   */
  #freshName(hint: string): string {
    const base = pascalCase(hint) || "Value";
    let name = base;
    for (let index = 2; this.#names.has(name); index += 1) name = `${base}${index}`;
    this.#names.add(name);
    return name;
  }

  #hoist(node: SchemaNode, key: string, hint: string): string {
    const existing = this.#named.get(key);
    if (existing !== undefined) return existing;
    const name = this.#freshName(hint);
    this.#named.set(key, name);
    // The named types this one's body uses are recorded with it, so describe can bring them too.
    const outer = this.#used;
    const inner = new Set<string>();
    this.#used = inner;
    try {
      this.#aliases.set(name, this.#aliasText(node, hint, name));
    } finally {
      this.#used = outer;
    }
    this.#references.set(name, inner);
    return name;
  }

  /**
   * A named type's declaration: a long list of choices abbreviated when the writer abbreviates,
   * its whole comment made safe, since a plugin's choice is text like any description.
   */
  #aliasText(node: SchemaNode, hint: string, name: string): string {
    const choices = choicesOf(node);
    if (choices !== undefined && this.#abbreviate && choices.length > ABBREVIATE_OVER) {
      const first = choices.slice(0, SHOWN_CHOICES).map((choice) => JSON.stringify(choice));
      const text = commentSafe(
        `${describeNode(node)}One of ${choices.length} names, such as ${first.join(", ")}. ` +
          `notorious_api_describe({ names: ["${name}"] }) lists them all.`,
      );
      return `/** ${text} */\ntype ${name} = string;\n`;
    }
    return `${documentLine(node, "")}type ${name} = ${this.#inline(node, hint, "")};\n`;
  }

  #inline(node: SchemaNode, hint: string, indent: string): string {
    const choices = choicesOf(node);
    if (choices !== undefined) return choices.map((choice) => JSON.stringify(choice)).join(" | ");
    if ("const" in node) return JSON.stringify(node["const"]);
    const options = node["anyOf"];
    if (Array.isArray(options)) {
      return options.map((option) => this.type(option, hint, indent)).join(" | ");
    }
    return this.#byKind(node, hint, indent);
  }

  #byKind(node: SchemaNode, hint: string, indent: string): string {
    switch (node["type"]) {
      case "string":
        return "string";
      case "number":
      case "integer":
        return "number";
      case "boolean":
        return "boolean";
      case "null":
        return "null";
      case "array": {
        const item = this.type(node["items"], hint.replace(/s$/, ""), indent);
        return /^[A-Za-z0-9_]+$/.test(item) ? `${item}[]` : `Array<${item}>`;
      }
      case "object":
        return this.#object(node, hint, indent);
      default:
        return "unknown";
    }
  }

  #object(node: SchemaNode, hint: string, indent: string): string {
    const properties = isSchemaNode(node["properties"]) ? node["properties"] : {};
    const entries = Object.entries(properties);
    if (entries.length === 0 && isSchemaNode(node["additionalProperties"])) {
      return `Record<string, ${this.type(node["additionalProperties"], hint, indent)}>`;
    }
    if (entries.length === 0) return "{}";
    const required = new Set(Array.isArray(node["required"]) ? node["required"] : []);
    const inner = `${indent}  `;
    const lines = entries.map(([name, field]) => {
      const optional = required.has(name) ? "" : "?";
      // A field whose name is not a plain identifier is written quoted, so it stays one name.
      const key = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name);
      return `${documentLine(field, inner)}${inner}${key}${optional}: ${
        this.type(field, name, inner)
      };`;
    });
    return `{\n${lines.join("\n")}\n${indent}}`;
  }
}
