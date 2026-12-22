/**
 * @module
 * What a run is told when it asks for what a run cannot do: an undo, a lock or an edit
 * lease. Code Mode offers no tool outside its runs for these, so the words must not send the agent
 * to one, and a limit of the run must not be answered with advice about the key's scope.
 * Hostile: a refusal that only looks like a run limit, prototype words as message types.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createRegistry } from "@notorious/commands";
import type { BindingAnswer } from "@notorious/mcp-code-mode";
import { PROTOTYPE_WORDS } from "#test-kit";
import { forModel } from "../src/modelErrors.ts";
import { OUTSIDE_THE_RUN, OUTSIDE_THE_RUN_WORDS } from "../src/runTransaction.ts";

const registry = createRegistry();
const UNDO = registry.get("board.history.undo");

/**
 * The words of a refusal a script reads after the gateway wrote them for a model.
 */
function said(code: string, message: string): string {
  assert(UNDO !== undefined);
  const answer: BindingAnswer = { ok: false, error: { code, message } };
  const written = forModel(answer, "board.history.undo", UNDO, ["board.history.undo"]);
  assert(!written.ok);
  return written.error.message;
}

Deno.test("run limits: every message a run may not send has words of its own", () => {
  assertEquals([...OUTSIDE_THE_RUN].sort(), Object.keys(OUTSIDE_THE_RUN_WORDS).sort());
});

Deno.test("run limits: no word sends the agent to a tool Code Mode does not offer", () => {
  for (const [type, words] of Object.entries(OUTSIDE_THE_RUN_WORDS)) {
    assert(!words.includes("outside the run"), type);
    assert(!words.includes("board_history_undo"), type);
    assert(!words.includes("access_request"), type);
  }
});

Deno.test("run limits: an undo says what the person can do, which is Discard in Activity", () => {
  const words = OUTSIDE_THE_RUN_WORDS["history"] ?? "";
  assertStringIncludes(words, "cannot undo");
  assertStringIncludes(words, "Discard in Activity");
});

Deno.test("run limits: a limit of the run is not answered with a request for more access", () => {
  const limit = said("not_allowed", OUTSIDE_THE_RUN_WORDS["history"] ?? "");
  assert(!limit.includes("access_request"), limit);
  assertStringIncludes(limit, "Discard in Activity");
  for (const message of ["this run has ended", "a run writes one board, and b writes a already"]) {
    assert(!said("not_allowed", message).includes("access_request"), message);
  }
});

Deno.test("run limits: a refusal of the key's scope still says to ask for more access", () => {
  assertStringIncludes(said("not_allowed", "this agent may only read"), "access_request");
  // Words that only look like a run limit are no limit of the run.
  assertStringIncludes(said("not_allowed", "the board is not yours to run"), "access_request");
});

Deno.test("run limits: hostile: prototype words are no message type with words", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(Object.hasOwn(OUTSIDE_THE_RUN_WORDS, word), false, word);
  }
});
