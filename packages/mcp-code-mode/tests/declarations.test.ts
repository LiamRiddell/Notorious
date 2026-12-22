/**
 * The declarations: every command one method with its doc comment, its tool name and one example,
 * written the same way whatever order the commands come in, and safe whatever a description says.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  type Command,
  CONTENT_ROWS_INPUT,
  contentReadCommand,
  createRegistry,
  object,
  oneOf,
  text,
  toolName,
} from "@notorious/commands";
import {
  agentCommands,
  bindingName,
  callOf,
  commentSafe,
  declarationsFor,
  describeCommands,
  describeWriters,
  PACKAGE_NAME,
  pathOf,
  safeName,
  scriptSchema,
  TypeWriter,
} from "../module.ts";

const commands = agentCommands(createRegistry().list());

Deno.test("mcp-code-mode: names itself", () => {
  assertEquals(PACKAGE_NAME, "@notorious/mcp-code-mode");
});

Deno.test("declarations: no app or view command is offered to an agent", () => {
  const all = createRegistry().list();
  assert(all.some((command) => command.kind === "app" || command.kind === "view"));
  assert(commands.every((command) => command.kind !== "app" && command.kind !== "view"));
});

Deno.test("declarations: every command has exactly one method, its tool name and an example", () => {
  const text = declarationsFor(commands);
  const named = [...text.matchAll(/Tool: ([a-z_]+)\./g)].map((match) => match[1]);
  assertEquals(named.length, commands.length);
  assertEquals(new Set(named).size, commands.length);
  for (const command of commands) assert(named.includes(toolName(command.name)), command.name);
  assertEquals([...text.matchAll(/@example /g)].length, commands.length);
});

Deno.test("declarations: the same commands in any order give the same bytes", () => {
  const reversed = [...commands].reverse();
  assertEquals(declarationsFor(reversed), declarationsFor(commands));
});

Deno.test("declarations: a board command is a method of notorious.board(id), a vault one is not", () => {
  const move = commands.find((command) => command.name === "board.block.move");
  const search = commands.find((command) => command.name === "vault.search");
  assert(move !== undefined && search !== undefined);
  assertEquals(callOf(move), "notorious.board(boardId).block.move");
  assertEquals(pathOf(move).onBoard, true);
  assertEquals(callOf(search), "notorious.vault.search");
  assertEquals(pathOf(search).onBoard, false);
});

/**
 * A command whose description and field description try to end the doc comment and declare
 * something of their own.
 */
function hostileCommand(): Command {
  return {
    kind: "request",
    name: "board.hostile.read",
    title: "Hostile */ declare const leaked: 1; /*",
    description: "Ends early */ export {}; /* and starts again",
    effect: "read",
    input: object({ "a b": text({ max: 10, description: "*/ declare const field: 2; /*" }) }),
    request: () => ({ type: "read", blocks: null }),
  };
}

Deno.test("declarations: a description can never close a doc comment early", () => {
  const text = declarationsFor([hostileCommand()]);
  for (const comment of text.split("/**").slice(1)) {
    const closes = comment.split("*/").length - 1;
    assertEquals(closes, 1, comment.slice(0, 120));
  }
  assert(!text.includes("*/ declare const leaked"), "a title declared nothing");
  // A field name that is not an identifier is quoted, so it stays one name.
  assertStringIncludes(text, '"a b": string;');
});

Deno.test("declarations: commentSafe breaks every closing pair", () => {
  assertEquals(commentSafe("a */ b */"), "a * / b * /");
  assertEquals(commentSafe(""), "");
});

Deno.test("declarations: describe names unknown types calmly, in safe characters only", () => {
  const answer = describeCommands(
    [],
    ["<script>alert(1)</script>", "__proto__"],
    describeWriters(commands),
  );
  assertStringIncludes(answer, "// ?script?alert?1???script?: no such type");
  assertStringIncludes(answer, "// __proto__: no such type");
  assertEquals(safeName("x".repeat(10_000)).length, 100);
  assertEquals(safeName("board.block.add​"), "board.block.add?");
});

Deno.test("declarations: a long list of choices is abbreviated in describe, whole in the file", () => {
  const choices = Array.from({ length: 30 }, (_unused, index) => `shape${index}`);
  const node = { type: "string", enum: choices };
  const short = new TypeWriter(true);
  short.count(node);
  assertEquals(short.type(node, "shape", ""), "Shape");
  assertStringIncludes([...short.aliases().values()].join(""), "One of 30 names");
  const whole = new TypeWriter(false);
  whole.count(node);
  whole.type(node, "shape", "");
  assertStringIncludes([...whole.aliases().values()].join(""), '"shape29"');
});

Deno.test("declarations: schema types read hostile nodes as unknown, never throwing", () => {
  const writer = new TypeWriter(false);
  for (const node of [null, 1, "x", [], { type: "weird" }, { anyOf: "x" }, { properties: 1 }]) {
    writer.count(node);
    const written = writer.type(node, "value", "");
    assert(typeof written === "string");
  }
  assertEquals(writer.type({ type: "array", items: { type: "number" } }, "values", ""), "number[]");
  assertEquals(
    writer.type({ anyOf: [{ type: "string" }, { type: "null" }] }, "a", ""),
    "string | null",
  );
});

Deno.test("declarations: an abbreviated list whose choice holds a comment closer injects nothing", () => {
  const choices = Array.from({ length: 30 }, (_unused, index) => `shape${index}`);
  choices[3] = "*/ declare const injected: 1; /*";
  const node = { type: "string", enum: choices, description: "A shape */ declare const too: 2;" };
  const writer = new TypeWriter(true);
  writer.count(node);
  writer.type(node, "shape", "");
  const text = [...writer.aliases().values()].join("");
  assertEquals(text.split("*/").length - 1, 1, text);
  assert(!text.includes("*/ declare"), text);
});

Deno.test("declarations: describe names every type exactly as the declaration file does", () => {
  const file = declarationsFor(commands);
  const declared = new Map(
    [...file.matchAll(/^type (\w+) = (.*);$/gm)].map((match) => [match[1], match[2]]),
  );
  const writers = describeWriters(commands);
  for (const command of commands) {
    const answer = describeCommands([command], [], writers);
    for (const match of answer.matchAll(/^type (\w+) = (.*);$/gm)) {
      const [, name = "", body = ""] = match;
      assert(declared.has(name), `${command.name}: ${name} is not in the declaration file`);
      // An abbreviated list is declared as text in describe and in full in the file.
      if (body !== "string") assertEquals(body, declared.get(name), `${command.name}: ${name}`);
    }
  }
});

Deno.test("declarations: describe brings every named type the described types use", () => {
  const inner = { type: "string", enum: ["a", "b", "c", "d", "e", "f", "g", "h", "i"] };
  const outer = {
    type: "object",
    properties: { first: inner, second: inner, third: { type: "string" } },
    required: ["first"],
  };
  const writer = new TypeWriter(false);
  for (let index = 0; index < 2; index += 1) writer.count(outer);
  const used = writer.record();
  writer.type(outer, "pair", "");
  writer.stopRecording();
  assertEquals(writer.aliasesOf(used).length, 2);
});

Deno.test("api paths: a binding name is the command's own name put back together", () => {
  for (const command of commands) assertEquals(bindingName(pathOf(command)), command.name);
  assertEquals(bindingName({ root: "vault", onBoard: false, path: ["search"] }), "vault.search");
});

Deno.test("api paths: a boardScoped vault command named board.* sits on one board, without its board field", () => {
  const read = contentReadCommand(
    "board.table.rows.read",
    "Read rows",
    "Reads.",
    CONTENT_ROWS_INPUT,
  );
  const path = pathOf(read);
  assertEquals(path.onBoard, true);
  assertEquals(callOf(read), "notorious.board(boardId).table.rows.read");
  // The board is filled in by `notorious.board(id)`, so a script is neither typed with it nor given it.
  const properties = scriptSchema(read)["properties"];
  assert(typeof properties === "object" && properties !== null && !("board" in properties));
  assertEquals(scriptSchema(read)["required"], ["block", "start", "count", "fields"]);
  // A vault command that is not boardScoped stays under its root, and a board-kind one is untouched.
  const search = contentReadCommand("vault.content.read", "Read", "Reads.", CONTENT_ROWS_INPUT);
  assertEquals(pathOf(search).onBoard, false);
  assertEquals(scriptSchema(search), search.input.json);
  // No `board` namespace is left behind in the declarations.
  assertEquals(declarationsFor([read]).includes("readonly board: BoardApi"), false);
});

/**
 * An edit command named `name` whose input has one field `field` with nine choices, so a type is
 * hoisted and named from the field.
 */
function choiceCommand(name: string, field: string): Command {
  const choices = Array.from({ length: 9 }, (_, index) => `choice${index}`);
  return {
    kind: "edit",
    name,
    title: "Choose",
    description: "Chooses.",
    effect: "write",
    input: object({ [field]: oneOf(choices, "One of nine") }),
    plan: () => [],
  };
}

/**
 * The names of every `type` and `interface` a declaration file declares.
 */
function declaredNames(text: string): string[] {
  return [...text.matchAll(/^(?:type|interface) (\w+)/gm)].map((match) => match[1] ?? "");
}

Deno.test("declarations: a plugin field named for the API's own types never hides or repeats one", () => {
  const hostile = [
    choiceCommand("board.demo.set", "boardApi"),
    choiceCommand("board.demo.other", "editResult"),
    choiceCommand("board.demo.third", "notoriousError"),
    choiceCommand("vault.demo.fourth", "vaultApi"),
    choiceCommand("vault.demo.fifth", "date"),
    choiceCommand("vault.demo.sixth", "record"),
  ];
  const text = declarationsFor(hostile);
  const names = declaredNames(text);
  // Every name is declared once: no `type BoardApi` beside `interface BoardApi`, and none named
  // for a global the declarations use.
  assertEquals(new Set(names).size, names.length, names.join());
  for (const name of ["Date", "Record", "Error", "Promise"]) {
    assertEquals(names.includes(name), false, name);
  }
  assertEquals(names.filter((name) => name === "BoardApi").length, 1);
  assertEquals(names.filter((name) => name === "EditResult").length, 1);
  assertEquals(names.filter((name) => name === "VaultApi").length, 1);
});

Deno.test("declarations: a plugin root named boards, or board without being a board's command, is left out of the API", () => {
  const search = commands.find((command) => command.name === "vault.search");
  assert(search !== undefined);
  const stray: Command[] = [
    choiceCommand("boards.list.all", "choice"),
    { ...search, name: "board.things.find" },
  ];
  const kept = agentCommands([...commands, ...stray]);
  assertEquals(kept.some((command) => command.name.startsWith("boards.")), false);
  assertEquals(kept.some((command) => command.name === "board.things.find"), false);
  // The API still holds every command that has its place.
  assertEquals(kept.length, commands.length);
  assertEquals(declarationsFor(kept).includes("readonly boards:"), false);
  // A `vault.board` namespace is a real `readonly board:`, so the stray one is found by its name.
  assertEquals(declarationsFor(kept).includes("things"), false);
});
