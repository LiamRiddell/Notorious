/**
 * @module
 * Which board an agent's collaboration message edits: a command, a run or a history step names
 * its board, and anything else names none. Hostile: prototype names, inherited fields and values
 * that are not text name no board.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { agentEdit } from "../src/agentEdits.ts";

const BOARD = "01JB8Q00000000000000000BRD";

Deno.test("agent edits: a command, a run and a history step name the board they edit", () => {
  for (const type of ["command", "run", "history"]) {
    assertEquals(agentEdit({ type, board: BOARD }), BOARD, type);
  }
});

Deno.test("agent edits: a read, a subscribe or a message with no board names none", () => {
  for (const type of ["read", "subscribe", "hello", "", "Command"]) {
    assertEquals(agentEdit({ type, board: BOARD }), null, type);
  }
  assertEquals(agentEdit({ type: "command" }), null, "no board");
  assertEquals(agentEdit({ type: "command", board: 7 }), null, "a board that is no text");
});

Deno.test("agent edits: hostile: what is no message, or holds its fields by inheritance, names none", () => {
  for (const message of [null, undefined, 3, "command", [], [BOARD]]) {
    assertEquals(agentEdit(message), null, JSON.stringify(message));
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(agentEdit({ type: word, board: BOARD }), null, word);
  }
  const inherited = Object.create({ type: "command", board: BOARD });
  assertEquals(agentEdit(inherited), null, "inherited fields");
});
