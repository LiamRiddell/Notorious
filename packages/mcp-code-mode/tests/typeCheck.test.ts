/**
 * The type check (ADR-0413 decision 5): `ScriptChecker` checks a script against the session's
 * declarations, each mistake answered with its line and a "did you mean". A run is checked in a child
 * process (ADR-0626, semanticChecker.test.ts); these tests hold the checker's own answers.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createRegistry } from "@notorious/commands";
import { PROTOTYPE_WORDS } from "#test-kit";
import { agentCommands, ApiCatalog, IsolateLoader } from "../module.ts";
import { editDistance, nearestName } from "../src/checker/nearestName.ts";
import { ScriptChecker } from "../src/checker/typeCheck.ts";
import { FakeBoard } from "./fakeBindings.ts";

const commands = agentCommands(createRegistry().list());
const declarations = new ApiCatalog(commands).declarations();

/**
 * Runs `source` with `against` as its declarations, in a loader made for this test.
 */
async function checked(source: string, against = declarations) {
  const loader = new IsolateLoader({ spare: false });
  try {
    const board = new FakeBoard();
    return { result: await loader.run(source, board.bindings(), { declarations: against }), board };
  } finally {
    await loader.close();
  }
}

/**
 * The script's type errors from a checker made for this test.
 */
function typeErrors(source: string, against = declarations) {
  return new ScriptChecker().check(source, against);
}

Deno.test("type check: a misnamed field or method is refused with its line and a did you mean", () => {
  const errors = typeErrors(
    'const b = notorious.board("01JD3Z8Q4M5N6P7R8S9T0V1W2X");\nawait b.block.mvoe({ id: "a", x: 1, y: 2 });\nawait b.block.add({ block: { id: "s", kind: "stcky", x: 0, y: 0, w: 1, h: 1 } });',
  );
  assertEquals(errors.map((error) => error.line), [2, 3]);
  const messages = errors.map((error) => error.message).join("\n");
  assertStringIncludes(messages, "Did you mean 'move'?");
  assertStringIncludes(messages, "Did you mean '\"sticky\"'?");
});

Deno.test("type check: a run is type-checked, and a misnamed method is refused by its line before anything runs", async () => {
  const { result, board } = await checked(
    'const b = notorious.board("01JD3Z8Q4M5N6P7R8S9T0V1W2X");\nawait b.block.mvoe({ id: "a", x: 1, y: 2 });',
  );
  assert(!result.ok);
  assertEquals(result.error?.code, "codemode.types", JSON.stringify(result.error));
  assertEquals(result.error?.line, 2);
  // Nothing ran: no call reached the bindings.
  assertEquals(board.calls.filter((call) => call.name === "board.block.move").length, 0);
});

Deno.test("type check: a well-typed script runs as written", async () => {
  const { result } = await checked(
    'const b = notorious.board("01JD3Z8Q4M5N6P7R8S9T0V1W2X");\nconst moved = await b.block.move({ id: "a", x: 1, y: 2 });\nreturn moved.seq;',
  );
  assert(result.ok, JSON.stringify(result.error));
});

Deno.test("type check: a command outside the key's declarations is a type error", () => {
  const narrowed = new ApiCatalog(commands.filter((command) => !command.name.startsWith("vault.")))
    .declarations();
  assert(typeErrors("await notorious.vault.search({ query: 'x' });", narrowed).length > 0);
});

Deno.test("type check: at most ten errors come back, each a line of the script", () => {
  const source = Array.from({ length: 30 }, (_unused, index) => `const v${index}: number = "text";`)
    .join("\n");
  const errors = typeErrors(source);
  assertEquals(errors.length, 10);
  for (const error of errors) assert(error.line >= 1 && error.line <= 30);
});

Deno.test("type check: hostile scripts are answered calmly", async () => {
  for (
    const source of [
      "*/",
      "}\n}\nexport const x = 1;",
      "x".repeat(60_000),
      "‮​",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const { result } = await checked(source);
    assert(typeof result.ok === "boolean", source.slice(0, 20));
    if (!result.ok) {
      assert(
        ["codemode.types", "codemode.parse", "codemode.script"].includes(
          result.error?.code ?? "",
        ),
      );
    }
  }
});

Deno.test("nearest name: typos and common synonyms, never a far word", () => {
  assertEquals(editDistance("mvoe", "move"), 1);
  assertEquals(editDistance("", "abc"), 3);
  assertEquals(nearestName("mvoe", ["move", "remove", "add"]), "move");
  assertEquals(nearestName("titel", ["ids", "title"]), "title");
  assertEquals(nearestName("name", ["ids", "id", "title", "padding"]), "title");
  assertEquals(nearestName("width", ["x", "y", "w", "h"]), "w");
  assertEquals(nearestName("zebra", ["move", "add"]), undefined);
  assertEquals(nearestName("", ["a"]), undefined);
  assertEquals(nearestName("x".repeat(1000), ["x"]), undefined);
  for (const word of PROTOTYPE_WORDS) nearestName(word, ["title", "constructor"]);
});

Deno.test("type check: a message cut at its limit never ends in half of a character a script wrote", () => {
  // A name of astral-plane letters, which are two UTF-16 units each, after one plain letter, so the
  // cut at 500 units falls between the halves of a letter unless the cut is on a boundary.
  const name = "a" + "𝒜".repeat(300);
  const errors = typeErrors(`${name};`);
  assert(errors.length > 0, "the unknown name is an error");
  for (const error of errors) {
    assert(error.message.length <= 500);
    assert(error.message.isWellFormed(), JSON.stringify(error.message.slice(-6)));
  }
  assert(errors[0]?.message.length === 499, "the cut took one unit less than the limit");
});
