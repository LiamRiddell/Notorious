/**
 * @module
 * One short, correct usage example for each command. A command may give its own (`example`, an
 * input its schema reads); otherwise one is made from its schema: every required field with a
 * value its limits accept. Either way the example is a script line an agent can copy, and a test
 * reads every example's input through its command's schema.
 */
import type { Command } from "@notorious/commands";
import { callOf, scriptSchema } from "./apiPaths.ts";
import { isSchemaNode, type SchemaNode } from "./schemaTypes.ts";

/**
 * Text values tried, in order, for a text field: the first its pattern and length accept is
 * used. They cover block ids, board ids, agent ids, colors, names, addresses, tree ids, removal
 * ids and blob names.
 */
const TEXT_CANDIDATES: readonly string[] = [
  "block1",
  "01JD3Z8Q4M5N6P7R8S9T0V1W2X",
  "a1b2c3d4e5f60718",
  "light_yellow",
  "#3366ff",
  "Ideas",
  "https://example.com",
  "1@1",
  "123e4567-e89b-42d3-a456-426614174000",
  `${"ab".repeat(32)}.png`,
  "blue",
  "1",
];

/**
 * Text fields whose rule a pattern cannot carry, by name: an emoji and base64 bytes.
 */
const FIELD_TEXT: Readonly<Record<string, string>> = {
  emoji: "\u{1F44D}",
  data: "AAAA",
};

/**
 * The fields whose number is a size: given 1 where the range allows it, so a size is never 0.
 */
const SIZE_FIELDS: ReadonlySet<string> = new Set(["w", "h", "width", "height", "size"]);

/**
 * How deep an example's value is made before a nested field is left out.
 */
const MAX_DEPTH = 6;

/**
 * Whether `pattern` accepts `value`; a pattern that does not compile accepts nothing.
 */
function accepts(pattern: string, value: string): boolean {
  try {
    return new RegExp(pattern, "u").test(value);
  } catch (error) {
    // Only a pattern this engine cannot read throws, and it then accepts no candidate.
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

/**
 * A text value the node's pattern and length accept, for the field named `field`.
 */
function sampleText(node: SchemaNode, field: string): string {
  const pattern = node["pattern"];
  const fits = (value: string) =>
    (typeof node["maxLength"] !== "number" || value.length <= node["maxLength"]) &&
    (typeof node["minLength"] !== "number" || value.length >= node["minLength"]) &&
    (typeof pattern !== "string" || accepts(pattern, value));
  const named = FIELD_TEXT[field];
  if (named !== undefined && fits(named)) return named;
  return TEXT_CANDIDATES.find(fits) ?? "1";
}

/**
 * A number the node's range accepts: 0, or 1 for a size, raised to the minimum and kept under
 * the maximum.
 */
function sampleNumber(node: SchemaNode, field: string): number {
  const minimum = node["minimum"];
  const maximum = node["maximum"];
  const exclusive = node["exclusiveMinimum"];
  let value = SIZE_FIELDS.has(field) ? 1 : 0;
  if (typeof minimum === "number" && value < minimum) value = minimum;
  if (typeof exclusive === "number" && value <= exclusive) value = exclusive + 1;
  if (typeof maximum === "number" && value > maximum) value = maximum;
  return value;
}

/**
 * A list's items: as many as it needs, each different when the list takes no value twice.
 */
function sampleList(node: SchemaNode, field: string, depth: number): unknown[] {
  const least = typeof node["minItems"] === "number" ? Math.max(1, node["minItems"]) : 1;
  const item = sampleValue(node["items"], depth + 1, field);
  if (item === undefined) return [];
  return Array.from({ length: least }, (_unused, index) => {
    if (index === 0 || typeof item !== "string") return item;
    // A list that takes no value twice gets block1, block2, block3.
    return `${item.replace(/\d+$/, "")}${index + 1}`;
  });
}

/**
 * A value a schema node accepts for the field named `field`, made from its type and limits,
 * or undefined for none.
 */
export function sampleValue(node: unknown, depth = 0, field = ""): unknown {
  if (!isSchemaNode(node) || depth > MAX_DEPTH) return undefined;
  const choices = node["enum"];
  if (Array.isArray(choices)) return choices[0];
  if ("const" in node) return node["const"];
  const options = Array.isArray(node["anyOf"]) ? node["anyOf"] : node["oneOf"];
  if (Array.isArray(options)) return sampleValue(options[0], depth + 1, field);
  switch (node["type"]) {
    case "string":
      return sampleText(node, field);
    case "number":
    case "integer":
      return sampleNumber(node, field);
    case "boolean":
      return false;
    case "null":
      return null;
    case "array":
      return sampleList(node, field, depth);
    case "object":
      return sampleObject(node, depth);
    default:
      // A node with no type takes any value (a board fragment): an empty object stands in.
      return node["type"] === undefined ? {} : undefined;
  }
}

/**
 * An object with every required field of the node filled in.
 */
function sampleObject(node: SchemaNode, depth: number): Readonly<Record<string, unknown>> {
  const properties = isSchemaNode(node["properties"]) ? node["properties"] : {};
  const required = Array.isArray(node["required"]) ? node["required"] : [];
  const fields: Record<string, unknown> = {};
  for (const name of required) {
    if (typeof name !== "string") continue;
    const value = sampleValue(properties[name], depth + 1, name);
    if (value !== undefined) fields[name] = value;
  }
  return fields;
}

/**
 * The input a command's example calls it with: its own, or one made from its schema.
 */
export function exampleInput(command: Command): unknown {
  return command.example ?? sampleValue(scriptSchema(command)) ?? {};
}

/**
 * JSON text with every character outside printable ASCII written as a `\u{...}` escape, so an
 * example never carries an emoji, a look-alike letter or a hidden character as itself.
 */
function asciiJson(value: unknown): string {
  const json = JSON.stringify(value) ?? "undefined";
  return json.replaceAll(
    /[^\x20-\x7e]/gu,
    (character) => `\\u{${(character.codePointAt(0) ?? 0).toString(16)}}`,
  );
}

/**
 * A value as a script writes it: plain names unquoted, everything else as JSON in printable
 * ASCII.
 */
export function scriptLiteral(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(scriptLiteral).join(", ")}]`;
  if (!isSchemaNode(value)) return asciiJson(value);
  const entries = Object.entries(value);
  if (entries.length === 0) return "{}";
  const fields = entries.map(([name, field]) => {
    const key = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : asciiJson(name);
    return `${key}: ${scriptLiteral(field)}`;
  });
  return `{ ${fields.join(", ")} }`;
}

/**
 * The example as a script line: a read logs what it answers, or the part of it the command's
 * `exampleReads` takes, and a write awaits its result.
 */
export function exampleOf(command: Command): string {
  const input = exampleInput(command);
  const argument = isSchemaNode(input) && Object.keys(input).length === 0
    ? ""
    : scriptLiteral(input);
  const call = `await ${callOf(command)}(${argument})`;
  if (command.effect !== "read") return `${call};`;
  const logged = command.exampleReads === undefined ? call : `(${call})${command.exampleReads}`;
  return `console.log(${logged});`;
}
