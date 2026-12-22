/**
 * @module
 * A comment on a line (#1901): `app.comment.add` takes a `connector` beside `block` and `at`, a
 * view command that writes nothing until the first message is sent, so the line's bar has no undo
 * step to take; a line id that is no id, too long or named like a prototype word is refused by
 * name, nothing started.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry } from "@notorious/commands";
import { COMMENT_ADD_INPUT, COMMENTS_COMMANDS } from "../commands.ts";

Deno.test("app.comment.add takes a line, a block or a point, and is a view command", () => {
  const command = createRegistry([COMMENTS_COMMANDS]).get("app.comment.add");
  assert(command !== undefined && command.kind === "view", "a view command writes nothing");
  assertEquals(COMMENT_ADD_INPUT.read({ connector: "c1" }, "input"), { connector: "c1" });
  assertEquals(COMMENT_ADD_INPUT.read({ block: "b1" }, "input"), { block: "b1" });
  assertEquals(COMMENT_ADD_INPUT.read({}, "input"), {});
  assert(command.description.includes("connector"), "the tool's words name the line");
});

Deno.test("hostile: a line id that is no id is refused by name", () => {
  const bad: unknown[] = [
    5,
    null,
    {},
    [],
    "",
    "has a space",
    "x".repeat(10_000),
    "\u0430bc ",
    ...PROTOTYPE_WORDS.map((word) => `${word} `),
  ];
  for (const connector of bad) {
    let message = "";
    try {
      COMMENT_ADD_INPUT.read({ connector }, "input");
    } catch (failure) {
      message = failure instanceof Error ? failure.message : "";
    }
    assert(
      message.includes("connector"),
      `${String(connector).slice(0, 20)} is refused: ${message}`,
    );
  }
});
