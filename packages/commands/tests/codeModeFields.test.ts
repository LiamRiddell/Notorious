/**
 * A command's Code Mode fields (ADR-0413): its search words and its example are checked when it is
 * registered, so a bad one is a declaration mistake caught at once, never a broken search or
 * example.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  type Command,
  CommandDeclarationError,
  CommandRegistry,
  createRegistry,
  MAX_SEARCH_WORD,
  MAX_SEARCH_WORDS,
  number,
  object,
  SHARED_SEARCH_WORDS,
  withSearchWords,
} from "../module.ts";

/**
 * A small edit command with the Code Mode fields given.
 */
function command(fields: Partial<Pick<Command, "searchWords" | "example">>): Command {
  return {
    kind: "edit",
    name: "board.test.nudge",
    title: "Nudge",
    description: "Nudges.",
    effect: "write",
    input: object({ by: number({ min: 0, max: 10 }) }),
    plan: () => [],
    ...fields,
  };
}

Deno.test("code mode fields: good search words and a good example register", () => {
  const registry = new CommandRegistry().register(
    command({ searchWords: ["push", "shift"], example: { by: 2 } }),
  );
  assertEquals(registry.get("board.test.nudge")?.searchWords, ["push", "shift"]);
});

Deno.test("code mode fields: a bad search word or too many are refused by name", () => {
  const bad = [
    Array.from({ length: MAX_SEARCH_WORDS + 1 }, (_unused, index) => `word${index}`),
    ["Two Words"],
    ["x".repeat(MAX_SEARCH_WORD + 1)],
    ["<script>"],
    ["__proto__"],
  ];
  for (const searchWords of bad) {
    assertThrows(
      () => new CommandRegistry().register(command({ searchWords })),
      CommandDeclarationError,
      "board.test.nudge",
    );
  }
});

Deno.test("code mode fields: an example its own schema refuses is refused", () => {
  for (const example of [{ by: 11 }, { by: "2" }, { by: 1, extra: true }, {}]) {
    assertThrows(
      () => new CommandRegistry().register(command({ example })),
      CommandDeclarationError,
      "its example",
    );
  }
});

Deno.test("code mode fields: a bad example keeps the schema's refusal as its cause", () => {
  const error = assertThrows(
    () => new CommandRegistry().register(command({ example: { by: 11 } })),
    CommandDeclarationError,
  );
  assertEquals(error.code, "command.declaration-refused");
  assertEquals(error.cause instanceof Error, true);
});

Deno.test("code mode fields: a failure that is not the schema's refusal goes on up", () => {
  const failing: Command = {
    ...command({ example: { by: 1 } }),
    input: {
      ...object({ by: number({ min: 0, max: 10 }) }),
      read: () => {
        throw new RangeError("a fault");
      },
    },
  };
  assertThrows(() => new CommandRegistry().register(failing), RangeError, "a fault");
});

Deno.test("shared search words: given to the commands listed, never over a command's own", () => {
  const style = createRegistry().get("board.block.style");
  assertEquals(style?.searchWords, SHARED_SEARCH_WORDS["board.block.style"]);
  const own = withSearchWords({ ...command({}), name: "board.block.style", searchWords: ["mine"] });
  assertEquals(own.searchWords, ["mine"]);
  const unlisted = command({});
  assertEquals(withSearchWords(unlisted), unlisted);
  for (const name of Object.keys(SHARED_SEARCH_WORDS)) {
    assert(createRegistry().get(name) !== undefined, `${name} is a shared command`);
  }
});
