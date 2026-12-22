/**
 * @module
 * What a chat holds of its conversation (chatSession.ts, agent chat step 6): one turn at a time,
 * exactly one line at the end of each, the draft untouched by a refused send, no step left open
 * when a turn ends, an old answer never landing in a newer turn, and a transcript that cannot grow
 * past its limit. Hostile: script-shaped and prototype-shaped text, a thousand turns, and answers
 * out of order.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  beginTurn,
  closeOpenSteps,
  EMPTY_SESSION,
  endTurn,
  findStep,
  historyOf,
  MAX_LINES,
  requestStop,
  stepKey,
  type StepLine,
} from "../src/chatSession.ts";
import { ChatStore } from "../src/chatStore.ts";

/**
 * The turn a begun session runs.
 */
function begun(text = "Hello") {
  const result = beginTurn(EMPTY_SESSION, text, [], "Sam");
  assert(result !== "busy");
  return result;
}

Deno.test("a turn begins with the person's line and runs until one line ends it", () => {
  const { session, turn } = begun();
  assertEquals(session.lines.map((line) => line.kind), ["person"]);
  assertEquals(session.turn, { id: turn, stopping: false, model: "Sam" });
  const ended = endTurn(session, turn, { ok: true, text: "Hi there", code: null });
  assertEquals(ended.turn, null);
  assertEquals(ended.lines.map((line) => line.kind), ["person", "agent"]);
  const reply = ended.lines[1];
  assertEquals(reply?.kind === "agent" ? reply.text : "", "Hi there");
});

Deno.test("a second turn does not begin while one runs, and the first is left as it was", () => {
  const { session } = begun();
  assertEquals(beginTurn(session, "Again", [], "Sam"), "busy");
});

Deno.test("Stop is taken once, and ends the turn with the stopped line unless a reply had already come", () => {
  const { session, turn } = begun();
  const stopping = requestStop(session);
  assert(stopping.taken);
  assertEquals(requestStop(stopping.session).taken, false, "a second press changes nothing");
  assertEquals(requestStop(EMPTY_SESSION).taken, false, "nothing runs, nothing to stop");
  const stopped = endTurn(stopping.session, turn, { ok: false, text: "Stopped.", code: null });
  const line = stopped.lines.at(-1);
  assertEquals(line?.kind === "system" ? [line.tone, line.code] : null, ["stopped", null]);
  // A model that failed because Stop dropped its request is still the stopped line.
  const dropped = endTurn(stopping.session, turn, {
    ok: false,
    text: "",
    code: "model.unreachable",
  });
  const dropLine = dropped.lines.at(-1);
  assertEquals(dropLine?.kind === "system" ? dropLine.tone : null, "stopped");
  // A reply that was already on its way is shown, since it is what the agent said.
  const answered = endTurn(stopping.session, turn, { ok: true, text: "Done.", code: null });
  assertEquals(answered.lines.at(-1)?.kind, "agent");
});

Deno.test("a failure is one system line with its code; a refusal of the core and an unknown code are lines too", () => {
  for (
    const code of ["model.unreachable", "agent.step-limit", "chat.core", "chat.refused", "zzz"]
  ) {
    const { session, turn } = begun();
    const failed = endTurn(session, turn, { ok: false, text: "x", code });
    const line = failed.lines.at(-1);
    assertEquals(line?.kind === "system" ? [line.tone, line.code] : null, ["error", code]);
    assertEquals(failed.lines.length, 2, "exactly one line ends a turn");
  }
  // A failure with no code and no stop in it is the core's refusal, never a silent end.
  const { session, turn } = begun();
  const bare = endTurn(session, turn, { ok: true, text: "", code: null });
  const line = bare.lines.at(-1);
  assertEquals(line?.kind === "system" ? [line.tone, line.code] : null, ["error", "chat.refused"]);
});

Deno.test("an answer for a turn that is not the running one changes nothing, so it never lands in a newer turn", () => {
  const first = begun("One");
  const done = endTurn(first.session, first.turn, { ok: true, text: "A", code: null });
  const second = beginTurn(done, "Two", [], "Sam");
  assert(second !== "busy");
  const late = endTurn(second.session, first.turn, { ok: true, text: "LATE", code: null });
  assertEquals(late, second.session);
  assertEquals(endTurn(EMPTY_SESSION, 1, { ok: true, text: "x", code: null }), EMPTY_SESSION);
  assertEquals(
    endTurn(second.session, Number.NaN, { ok: true, text: "x", code: null }),
    second.session,
  );
});

Deno.test("a turn that ends leaves no step open, and a transcript with none open is not rebuilt", () => {
  const steps: StepLine[] = [
    { id: "a", name: "board.block.move", state: "done" },
    { id: "b", name: "board.block.move", state: "running" },
    { id: "c", name: "board.block.move", state: "failed" },
  ];
  assertEquals(closeOpenSteps(steps).map((step) => step.state), ["done", "closed", "failed"]);
  const calm = [{ id: "a", name: "board.block.move", state: "done" as const }];
  assert(closeOpenSteps(calm) === calm);
  assertEquals(closeOpenSteps([]), []);
});

Deno.test("the transcript keeps its newest lines and never reuses a number", () => {
  let session = EMPTY_SESSION;
  const seen = new Set<number>();
  for (let index = 0; index < MAX_LINES; index++) {
    const turn = beginTurn(session, `q${index}`, [], "m");
    assert(turn !== "busy");
    session = endTurn(turn.session, turn.turn, { ok: true, text: `a${index}`, code: null });
  }
  assertEquals(session.lines.length, MAX_LINES);
  const last = session.lines.at(-1);
  assertEquals(last?.kind === "agent" ? last.text : "", `a${MAX_LINES - 1}`);
  for (const line of session.lines) {
    assert(!seen.has(line.id));
    seen.add(line.id);
  }
});

Deno.test("the history is the person's and the agent's words in order, and never the app's own lines", () => {
  const first = begun("Question");
  let session = endTurn(first.session, first.turn, { ok: true, text: "Answer", code: null });
  const second = beginTurn(session, "Again", [], "m");
  assert(second !== "busy");
  session = endTurn(second.session, second.turn, {
    ok: false,
    text: "x",
    code: "model.unreachable",
  });
  assertEquals(historyOf(session), [
    { role: "user", text: "Question" },
    { role: "assistant", text: "Answer" },
    { role: "user", text: "Again" },
  ]);
});

Deno.test("hostile: script-shaped, prototype-shaped and edge texts are kept as text and never change what is there", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const text of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "<script>alert(1)</script>", "{{7*7}}"]
    ) {
      const result = beginTurn(EMPTY_SESSION, text, [], text);
      assert(result !== "busy");
      const line = result.session.lines[0];
      assertEquals(line?.kind === "person" ? line.text : null, text);
      endTurn(result.session, result.turn, { ok: true, text, code: text });
    }
    return Promise.resolve();
  });
});

Deno.test("the store: a begun turn clears the draft, a refused one keeps it, and a note goes with the next change of the draft", () => {
  const store = new ChatStore();
  store.setDraft("my question");
  const turn = store.beginTurn("my question", [], "Sam");
  assert(typeof turn === "number");
  assertEquals(store.snapshot().draft, "");
  store.setDraft("the next one");
  assertEquals(store.beginTurn("the next one", [], "Sam"), "busy");
  assertEquals(store.snapshot().draft, "the next one", "a refused send keeps the draft");
  store.setNote("busy");
  assertEquals(store.snapshot().note, "busy");
  store.setDraft("the next one, longer");
  assertEquals(store.snapshot().note, null);
  assert(store.requestStop());
  store.endTurn(turn, { ok: false, text: "Stopped.", code: null });
  assertEquals(store.snapshot().session.turn, null);
  // Nothing from a window that was turned off comes back: reset forgets the conversation too.
  store.reset();
  assertEquals(store.snapshot().session.lines, []);
  store.endTurn(turn, { ok: true, text: "late", code: null });
  assertEquals(store.snapshot().session.lines, []);
});

Deno.test("a stopped or failed turn keeps the words and the steps it had, under its notice, with none left open", () => {
  const steps: StepLine[] = [
    { id: "a", name: "call_tool", state: "done" },
    { id: "b", name: "call_tool", state: "running" },
  ];
  const first = begun("Go");
  const stopped = endTurn(requestStop(first.session).session, first.turn, {
    ok: false,
    text: "",
    code: null,
    streamed: "Moving the notes",
    steps,
  });
  const line = stopped.lines.at(-1);
  assert(line?.kind === "system");
  assertEquals(line.tone, "stopped");
  assertEquals(line.text, "Moving the notes");
  assertEquals(line.steps.map((step) => step.state), ["done", "closed"]);
  const second = beginTurn(EMPTY_SESSION, "Again", [], "Sam");
  assert(second !== "busy");
  const failed = endTurn(second.session, second.turn, {
    ok: false,
    text: "",
    code: "model.unreachable",
    steps,
  });
  const failure = failed.lines.at(-1);
  assert(failure?.kind === "system");
  assertEquals([failure.text, failure.steps.length], ["", 2]);
  // A turn that streamed nothing and took no step keeps nothing.
  const bare = begun("Nothing");
  const empty = endTurn(bare.session, bare.turn, { ok: false, text: "", code: "chat.core" });
  const bareLine = empty.lines.at(-1);
  assert(bareLine?.kind === "system");
  assertEquals([bareLine.text, bareLine.steps], ["", []]);
});

Deno.test("findStep: the newest step with the id, live first, then the lines from the end; none for a stranger", () => {
  const old: StepLine = { id: "c1", name: "call_tool", state: "done", sentence: "old" };
  const newer: StepLine = { id: "c1", name: "call_tool", state: "done", sentence: "newer" };
  const one = begun("One");
  const first = endTurn(one.session, one.turn, { ok: true, text: "A", code: null, steps: [old] });
  const two = beginTurn(first, "Two", [], "Sam");
  assert(two !== "busy");
  const second = endTurn(two.session, two.turn, {
    ok: true,
    text: "B",
    code: null,
    steps: [newer],
  });
  assertEquals(findStep(second, null, "c1")?.sentence, "newer");
  const live: StepLine = { id: "c1", name: "call_tool", state: "running", sentence: "live" };
  assertEquals(findStep(second, [live], "c1")?.sentence, "live");
  assertEquals(findStep(second, null, "nothing"), null);
  assertEquals(findStep(EMPTY_SESSION, null, "c1"), null);
  for (const word of PROTOTYPE_WORDS) assertEquals(findStep(second, [], word), null, word);
});

Deno.test("a call id every turn reuses names one step by its run, and Show finds the turn it was pressed on", () => {
  const first: StepLine = {
    id: "call_0",
    name: "call_tool",
    state: "done",
    run: "run-one",
    board: "B1",
  };
  const third: StepLine = {
    id: "call_0",
    name: "call_tool",
    state: "done",
    run: "run-three",
    board: "B2",
  };
  const one = begun("One");
  const afterOne = endTurn(one.session, one.turn, {
    ok: true,
    text: "A",
    code: null,
    steps: [first],
  });
  const two = beginTurn(afterOne, "Three", [], "Sam");
  assert(two !== "busy");
  const session = endTurn(two.session, two.turn, {
    ok: true,
    text: "B",
    code: null,
    steps: [third],
  });
  assertEquals(stepKey(first), "run-one/call_0");
  assertEquals(findStep(session, null, stepKey(first))?.board, "B1");
  assertEquals(findStep(session, null, stepKey(third))?.board, "B2");
  // The bare call id is no key of a step that has a run.
  assertEquals(findStep(session, null, "call_0"), null);
  // The running turn's step is found by its own run too.
  const live: StepLine = { id: "call_0", name: "call_tool", state: "running", run: "run-four" };
  assertEquals(findStep(session, [live], stepKey(live))?.state, "running");
  assertEquals(findStep(session, [live], stepKey(first))?.board, "B1");
});
