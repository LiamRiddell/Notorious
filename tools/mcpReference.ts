/**
 * @module
 * Writes the MCP tool reference, docs/reference/mcp-tools.md, from the command registry, so
 * the reference is never out of step with the tools agents are offered. Run with
 * `deno task mcp:reference`; a test fails when the checked-in page differs from what this
 * writes.
 */
// The plugin packages' model parts join first, as in the core worker, so the tools' descriptions
// name every kind the app knows (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { type Command, createRegistry, type JsonSchema, toolName } from "@notorious/commands";
import { featureOfCommand } from "@notorious/plugins";
import {
  GATEWAY_TOOLS,
  LIST_DESCRIPTION,
  RESOURCE_TEMPLATES,
  threadTools,
} from "@notorious/mcp-gateway";
import { check, dictionary, fieldsOf, list, text, unknownValue } from "@notorious/validation";
import { printLine } from "./terminal.ts";
import { CORE_PLUGIN_PACKAGES } from "../apps/desktop/plugins/core.ts";
import { IOError } from "@notorious/validation/errors";

/**
 * Where the reference is written, from the repository root.
 */
export const REFERENCE_PATH = "docs/reference/mcp-tools.md";

/**
 * A JSON Schema nested in another: an option, a list's items or an object's field.
 */
const NESTED = dictionary(unknownValue(), { max: 1_000 });

/**
 * The options of a value that may take several forms.
 */
const ANY_OF = fieldsOf({ anyOf: list(NESTED, { max: 100 }) });

/**
 * The fixed set of values a value takes.
 */
const CHOICES = fieldsOf({ enum: list(text({ max: 1_000 }), { max: 1_000 }) });

/**
 * A value that is exactly one thing, such as `"auto"`.
 */
const CONSTANT = fieldsOf({ const: unknownValue() });

/**
 * What each item of a list is.
 */
const ITEMS = fieldsOf({ items: NESTED });

/**
 * An object's fields.
 */
const PROPERTIES = fieldsOf({ properties: dictionary(NESTED, { max: 1_000 }) });

/**
 * The names of an object's fields that must be given.
 */
const REQUIRED = fieldsOf({ required: list(text({ max: 1_000 }), { max: 1_000 }) });

/**
 * A short description of a list: how many items it holds and what each one is.
 */
function describeList(schema: JsonSchema): string {
  const least = schema["minItems"] === undefined ? "" : `${schema["minItems"]} to `;
  const unique = schema["uniqueItems"] === true ? ", none twice" : "";
  const items = check(ITEMS, schema);
  const item = describeType(items.ok ? items.value.items : {});
  return `list of ${least}${schema["maxItems"]} (${item})${unique}`;
}

/**
 * A short description of one JSON Schema value's type and limits.
 */
export function describeType(schema: JsonSchema): string {
  const options = check(ANY_OF, schema);
  if (options.ok) return options.value.anyOf.map(describeType).join(" or ");
  // A fixed set of values is listed; anything else is described by its type and limits.
  const choices = check(CHOICES, schema);
  if (choices.ok) return choices.value.enum.map((value) => `"${value}"`).join(", ");
  const constant = check(CONSTANT, schema);
  if (constant.ok) return JSON.stringify(constant.value.const);
  switch (schema["type"]) {
    case "string": {
      const limits = [`up to ${schema["maxLength"]} characters`];
      // A pattern's bars are escaped, so they never end the table cell the pattern sits in.
      const pattern = schema["pattern"];
      if (typeof pattern === "string") {
        limits.push(`matching \`${pattern.replaceAll("|", "\\|")}\``);
      }
      return `text, ${limits.join(", ")}`;
    }
    case "number":
    case "integer": {
      const kind = schema["type"] === "integer" ? "whole number" : "number";
      return `${kind} from ${schema["minimum"]} to ${schema["maximum"]}`;
    }
    case "boolean":
      return "true or false";
    case "null":
      return "null";
    case "array":
      return describeList(schema);
    case "object":
      return "object, fields below";
    default:
      return "any value";
  }
}

/**
 * One row per field, nested objects flattened to dotted paths such as `block.id`.
 */
export function fieldRows(schema: JsonSchema, prefix = ""): string[] {
  const properties = check(PROPERTIES, schema);
  const required = check(REQUIRED, schema);
  const needed = new Set(required.ok ? required.value.required : []);
  const rows: string[] = [];
  for (const [name, field] of Object.entries(properties.ok ? properties.value.properties : {})) {
    const path = `${prefix}${name}`;
    const need = needed.has(name) ? "yes" : "no";
    const notes = typeof field["description"] === "string" ? ` ${field["description"]}.` : "";
    rows.push(`| \`${path}\` | ${need} | ${describeType(field)}.${notes} |`);
    if (field["type"] === "object") rows.push(...fieldRows(field, `${path}.`));
  }
  return rows;
}

/**
 * Who is offered each kind of command that not every agent gets.
 */
const WHERE: ReadonlyMap<string, string> = new Map([
  ["window", " Offered only by the desktop app."],
  ["render", " Offered only by the desktop app, and answered only while a window shows the board."],
  ["vault", " Offered to agents whose scope is the whole vault."],
  ["app", " Never offered to agents: the app, its vaults and its preferences are the person's."],
  [
    "view",
    " Never offered to agents: the window runs it for the person (ADR-0051).",
  ],
]);

/**
 * Who is offered a command, in words: the kind's line, except for a vault command that is offered
 * to agents of any scope (a stored picture, a search the gateway narrows to the scope) or to the
 * boards of a scope (a restore, whose board outside the scope is refused).
 */
function whereWords(command: Command): string {
  if (command.kind === "vault" && command.peopleOnly !== undefined) {
    return ` Never offered to agents, and refused to them whatever their key reaches: only a person runs it. ${command.peopleOnly}`;
  }
  if (command.kind === "vault" && command.anyScope === true) {
    return " Offered to every agent that may run it, whatever boards its scope reaches.";
  }
  if (command.kind === "vault" && command.boardScoped === true) {
    return " Offered to every agent that may run it; a board outside its scope is refused.";
  }
  return WHERE.get(command.kind) ?? "";
}

/**
 * What a command changes, in words: a selection command only the caller's selection, a view
 * command only the person's screen.
 */
function effectWords(command: Command): string {
  if (command.kind === "selection") return "changes only your own selection, never the board";
  if (command.effect === "read") return "reads only";
  return command.kind === "view" ? "runs in the person's window" : "changes the board";
}

/**
 * The row of the `editSession` argument every edit tool and the batch take.
 */
const EDIT_SESSION_ROW =
  "| `editSession` | no | An id you choose for one editing session: 1 to 64 letters, digits or hyphens. Consecutive text edits of one session to the same blocks are undone as one change. |";

/**
 * The line under a command the shipped build holds back until a later release.
 */
const HELD_NOTE = "Held back until a later release: the shipped build does not offer this tool, " +
  "and calling it is answered `feature.unreleased`. A development run opens it.";

/**
 * The section for one command's tool.
 */
function commandSection(command: Command): string[] {
  const onBoard = command.kind === "edit" || command.kind === "request" ||
    command.kind === "selection" || command.kind === "render";
  const board = onBoard ? ["| `board` | yes | The board's id, as `board_list` gives it. |"] : [];
  const note = command.kind === "edit"
    ? ["| `note` | no | Why you are making this change, for the activity log. |", EDIT_SESSION_ROW]
    : [];
  const rows = [...board, ...fieldRows(command.input.json), ...note];
  const where = whereWords(command);
  return [
    `### \`${toolName(command.name)}\``,
    "",
    `${command.title}: ${command.description}${where}`,
    "",
    `Command \`${command.name}\`, ${effectWords(command)}.`,
    "",
    // A command whose feature the shipped build holds back (ADR-0421) is listed with that said.
    ...(featureOfCommand(command.name) === undefined ? [] : [HELD_NOTE, ""]),
    ...(rows.length === 0
      ? ["Takes no input."]
      : ["| Field | Required | Value |", "| --- | --- | --- |", ...rows]),
    "",
  ];
}

/**
 * The page's opening: what the tools are and how a refusal reads.
 */
const INTRODUCTION = [
  "# MCP tools",
  "",
  "> Written by `deno task mcp:reference` from the command registry. Do not edit by hand.",
  "",
  "Every command in Notorious is an MCP tool, named after the command with its dots as",
  "underscores. A refusal comes back as a tool result with `isError` set and a",
  "`structuredContent` of `code`, `message`, `locks` (for a lock in the way, who holds it and",
  "until when) and `retryAfter` (for a busy agent, how long to wait in milliseconds).",
  "",
  "A feature held back until a later release has no tool in the shipped build, for agents as for",
  "people (ADR-0421), and is listed here with a note saying so. Calling its tool by name, or its",
  "command in `board_batch`, is answered that it is held back until a later release",
  "(`feature.unreleased`), never as an unknown tool.",
  "",
];

/**
 * The sections for the gateway's own tools, which are not commands.
 */
function gatewaySection(): string[] {
  return [
    "## The gateway's own tools",
    "",
    `### \`${GATEWAY_TOOLS.list}\``,
    "",
    `${LIST_DESCRIPTION} Takes no input.`,
    "",
    `### \`${GATEWAY_TOOLS.batch}\``,
    "",
    "Runs several edit commands, in order, as one change: all of them or none.",
    "",
    "| Field | Required | Value |",
    "| --- | --- | --- |",
    "| `board` | yes | The board's id. |",
    "| `commands` | yes | A list of 1 to 500 entries, each `{ command, input }`: an edit command's name and its input. |",
    "| `note` | no | Why you are making this change, for the activity log. |",
    EDIT_SESSION_ROW,
    "",
    // The thread tools, offered where the host gives a thread runner (ADR-0056).
    ...threadTools().flatMap((tool) => [
      `### \`${tool.name}\``,
      "",
      `${tool.title}: ${tool.description}`,
      "",
      "| Field | Required | Value |",
      "| --- | --- | --- |",
      ...fieldRows(tool.inputSchema),
      "",
    ]),
  ];
}

/**
 * The section for the resources and their subscriptions.
 */
function resourcesSection(): string[] {
  const templates = RESOURCE_TEMPLATES.map((template) =>
    `| \`${template.uriTemplate}\` | ${template.description} |`
  );
  return [
    "## Resources",
    "",
    "| Address | What it holds |",
    "| --- | --- |",
    "| `notorious://boards` | The boards you may use. |",
    ...templates,
    "",
    "Subscribing to a board's resource sends `notifications/resources/updated` for each batch",
    "of changes, with `_meta` holding `notorious/seq` (the board's change counter) and",
    "`notorious/blocks` (the blocks the batch touched), so an agent rereads only those blocks.",
    "",
  ];
}

/**
 * The whole reference page: the commands by kind, the plugin packages' with them (ADR-0364), then
 * the gateway's own tools and the resources.
 */
export function renderReference(): string {
  const commands = createRegistry(CORE_PLUGIN_PACKAGES).list();
  const groups: [string, (command: Command) => boolean][] = [
    ["Board edits", (command) => command.kind === "edit"],
    ["Reads, locks and history", (command) => command.kind === "request"],
    ["The vault", (command) => command.kind === "vault"],
    ["The app", (command) => command.kind === "app"],
    ["The window", (command) => command.kind === "window"],
    ["Your selection", (command) => command.kind === "selection"],
    ["Pictures from the window", (command) => command.kind === "render"],
    ["The person's screen", (command) => command.kind === "view"],
  ];
  const lines = [...INTRODUCTION];
  for (const [title, keep] of groups) {
    lines.push(`## ${title}`, "", ...commands.filter(keep).flatMap(commandSection));
  }
  lines.push(...gatewaySection(), ...resourcesSection());
  return lines.join("\n");
}

/**
 * Formats Markdown the way `deno fmt` does, so the written page passes the format check.
 */
export async function formatMarkdown(text: string): Promise<string> {
  const child = new Deno.Command(Deno.execPath(), {
    args: ["fmt", "--ext=md", "-"],
    stdin: "piped",
    stdout: "piped",
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(text));
  await writer.close();
  const output = await child.output();
  if (!output.success) throw new IOError({ message: "deno fmt failed on the reference" });
  return new TextDecoder().decode(output.stdout);
}

if (import.meta.main) {
  await Deno.writeTextFile(REFERENCE_PATH, await formatMarkdown(renderReference()));
  printLine(`wrote ${REFERENCE_PATH}`);
}
