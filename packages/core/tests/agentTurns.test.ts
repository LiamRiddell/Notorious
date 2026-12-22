/**
 * @module
 * What a turn changed and its way back (agent chat step 10, ADR-0542): the count of a run's changes,
 * the turns the core keeps for each window, and the undo and redo of a turn over a stand-in board
 * writer. The page names a turn and nothing else, so a turn of another window, a hostile id and a
 * Redo after the history moved on are each refused by name and touch nothing.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { InvalidOperationError } from "@notorious/validation/errors";
import { check } from "@notorious/validation";
import { COMMAND_ANSWER } from "@notorious/protocol";
import type { BoardAuthorUndoView, WriteResultView } from "@notorious/protocol";
import {
  addedBy,
  AgentTurns,
  MAX_COUNTED_BLOCKS,
  MAX_KEPT_TURNS,
  MAX_TURN_IDS,
  TurnChanges,
} from "../src/agentTurns.ts";
import { stepTurn, type TurnStepDeps } from "../src/agentTurnStep.ts";
import type { StepDetail } from "../src/stepDetail.ts";
import type { StepDepth } from "../src/personHistory.ts";

/**
 * What a call is about, with `ids` and a kind.
 */
function detail(ids: readonly string[], kind = ""): StepDetail {
  return { tool: "board_block_move", title: "Move", ids, total: ids.length, label: "", kind };
}

Deno.test("turn changes: steps and distinct blocks are counted; a block named twice is one", () => {
  const changes = new TurnChanges();
  assertEquals(changes.change, null);
  changes.record(detail(["a", "b"]));
  changes.record(detail(["b", "c"]));
  changes.record(detail([], "sticky"));
  assertEquals(changes.change, { steps: 3, blocks: 4, ids: ["a", "b", "c"] });
});

Deno.test("turn changes: a call that names nothing still counts as a step, and a flood is capped", () => {
  const changes = new TurnChanges();
  changes.record(detail([]));
  assertEquals(changes.change, { steps: 1, blocks: 0, ids: [] });
  const many = new TurnChanges();
  for (let place = 0; place < 3; place++) {
    many.record(detail(Array.from({ length: 1_000 }, (_, id) => `b${place}-${id}`)));
  }
  assertEquals(many.change?.blocks, 3_000);
  assert(MAX_COUNTED_BLOCKS >= 3_000);
});

Deno.test("turn changes: the ids of the blocks a call made are kept with the ones it named, each once, in order (#3844)", () => {
  const changes = new TurnChanges();
  changes.record(detail(["a"]), undefined, ["n1", "n2"]);
  changes.record(detail(["n1", "b"]), undefined, ["n3", "a"]);
  assertEquals(changes.change?.ids, ["a", "n1", "n2", "b", "n3"]);
  // A block made and named again by a later call is one block, and a made block is not counted twice.
  assertEquals(changes.change?.blocks, 5);
  const made = new TurnChanges();
  made.record(detail([], "frame"), { block: { kind: "frame" } }, ["f1"]);
  made.record(detail(["f1", "a"]));
  assertEquals(made.change?.blocks, 2);
});

Deno.test("turn changes: hostile: the ids kept are capped, while the count of named blocks goes on", () => {
  const changes = new TurnChanges();
  changes.record(detail(Array.from({ length: 5_000 }, (_, id) => `b${id}`)));
  changes.record(detail([]), undefined, Array.from({ length: 5_000 }, (_, id) => `n${id}`));
  assertEquals(changes.change?.ids.length, MAX_TURN_IDS);
  assertEquals(changes.change?.blocks, 10_000);
  assertEquals(changes.change?.ids[0], "b0");
});

/**
 * Keeps a turn for a window.
 */
function keep(turns: AgentTurns, window: string, turn: string): void {
  turns.keep(window, { turn, board: "B".repeat(26), author: "gpt (built-in agent)" });
}

Deno.test("agent turns: a turn is found in the window that ran it and nowhere else", () => {
  const turns = new AgentTurns();
  keep(turns, "main", "T1");
  assertEquals(turns.find("main", "T1").author, "gpt (built-in agent)");
  assertEquals(turns.find("main", "T1").undone, null);
  for (const [window, turn] of [["other", "T1"], ["main", "T2"], ["main", ""]] as const) {
    const refusal = assertThrows(() => turns.find(window, turn), InvalidOperationError);
    assertEquals(refusal.code, "agent.turn-unknown");
  }
});

Deno.test("agent turns: hostile ids find nothing, and none reads through the prototype", () => {
  const turns = new AgentTurns();
  keep(turns, "main", "T1");
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "x".repeat(100_000)]) {
    assertThrows(() => turns.find("main", word), InvalidOperationError);
    assertThrows(() => turns.find(word, "T1"), InvalidOperationError);
  }
});

Deno.test("agent turns: the oldest turns go past the limit, and forgetting a window lets all of them go", () => {
  const turns = new AgentTurns();
  for (let place = 0; place < MAX_KEPT_TURNS + 5; place++) keep(turns, "main", `T${place}`);
  assertThrows(() => turns.find("main", "T0"), InvalidOperationError);
  assertEquals(turns.find("main", `T${MAX_KEPT_TURNS + 4}`).turn, `T${MAX_KEPT_TURNS + 4}`);
  turns.forget("main");
  assertThrows(() => turns.find("main", `T${MAX_KEPT_TURNS + 4}`), InvalidOperationError);
});

/**
 * A stand-in writer and history: the person's depth moves as the writer and the steps run.
 */
function writer(options: {
  readonly view?: Partial<BoardAuthorUndoView>;
  readonly pushes?: number;
  readonly refuseStep?: boolean;
} = {}) {
  // One kept turn, a record of what was asked of the writer, and a history whose depth moves with it.
  const turns = new AgentTurns();
  keep(turns, "main", "T1");
  const calls: string[] = [];
  const depth: { undo: number; redo: number; label: string | undefined } = {
    undo: 4,
    redo: 0,
    label: "Edited",
  };
  const view = {
    board: "B".repeat(26),
    author: { kind: "agent", name: "gpt (built-in agent)" },
    since: 0,
    point: -1,
    clamped: false,
    span: 9,
    changes: 3,
    blocks: 3,
    connectors: 1,
    kept: 0,
    note: "Undid",
    nothing: false,
    undone: true,
    refused: null,
    ...options.view,
  } satisfies BoardAuthorUndoView;
  const deps: Omit<TurnStepDeps, "undo" | "turn"> = {
    turns,
    window: "main",
    undoAuthor: (_board, author, thread, run) => {
      calls.push(`undoAuthor ${author} ${thread} run=${run}`);
      if (run && view.undone) {
        depth.undo += options.pushes ?? 1;
        depth.label = "Undid changes";
      }
      return Promise.resolve(view);
    },
    depth: (): Promise<StepDepth> =>
      Promise.resolve({
        undo: depth.undo,
        redo: depth.redo,
        ...(depth.label === undefined ? {} : { undoLabel: depth.label }),
      }),
    step: (_board, direction) => {
      calls.push(`step ${direction}`);
      if (options.refuseStep === true) {
        return Promise.resolve<WriteResultView>({
          ok: false,
          code: "not_allowed",
          message: "A block is locked",
        });
      }
      depth.undo -= 1;
      depth.redo += 1;
      return Promise.resolve<WriteResultView>({ ok: true, seq: 7 });
    },
  };
  return { deps, turns, calls, depth };
}

Deno.test("undo a turn: the author's changes of that thread are put back as one step and the history is noted", async () => {
  const { deps, turns, calls } = writer();
  const done = await stepTurn({ ...deps, turn: "T1", undo: true });
  assertEquals(done, { done: true, blocks: 4, kept: 0, nothing: false, refused: null });
  assertEquals(calls, ["undoAuthor gpt (built-in agent) T1 run=true"]);
  assertEquals(turns.find("main", "T1").undone?.steps, 1);
});

Deno.test("undo a turn: blocks someone else changed since are left and counted", async () => {
  const { deps } = writer({ view: { kept: 2 } });
  const done = await stepTurn({ ...deps, turn: "T1", undo: true });
  assertEquals(done.kept, 2);
  assertEquals(done.done, true);
});

Deno.test("undo a turn twice: the second finds nothing to do and the board is not touched", async () => {
  const { deps, calls } = writer();
  await stepTurn({ ...deps, turn: "T1", undo: true });
  const again = await stepTurn({ ...deps, turn: "T1", undo: true });
  assertEquals(again, { done: false, blocks: 0, kept: 0, nothing: true, refused: null });
  assertEquals(calls.length, 1);
});

Deno.test("undo a turn: a plan with nothing to do, and a board that refuses, are said and change no state", async () => {
  const nothing = writer({ view: { nothing: true, undone: false, kept: 3 } });
  assertEquals(await stepTurn({ ...nothing.deps, turn: "T1", undo: true }), {
    done: false,
    blocks: 0,
    kept: 3,
    nothing: true,
    refused: null,
  });
  assertEquals(nothing.turns.find("main", "T1").undone, null);
  const refused = writer({ view: { undone: false, refused: "x".repeat(2_000) } });
  const answer = await stepTurn({ ...refused.deps, turn: "T1", undo: true });
  assertEquals(answer.done, false);
  assertEquals(answer.refused?.length, 400, "a long reason is cut");
  assertEquals(refused.turns.find("main", "T1").undone, null);
});

Deno.test("a turn step's every answer is a Core API command answer, so a board's page reads it (#3846)", async () => {
  // The page reads the reply of `command.run` on a board against COMMAND_ANSWER; an answer the core
  // can give that is not in it would say "can no longer be undone" after a good Undo.
  const answers = [
    await stepTurn({ ...writer().deps, turn: "T1", undo: true }),
    await stepTurn({ ...writer({ view: { kept: 2 } }).deps, turn: "T1", undo: true }),
    await stepTurn({
      ...writer({ view: { nothing: true, undone: false } }).deps,
      turn: "T1",
      undo: true,
    }),
    await stepTurn({
      ...writer({ view: { undone: false, refused: "x".repeat(2_000) } }).deps,
      turn: "T1",
      undo: true,
    }),
  ];
  const redoing = writer();
  await stepTurn({ ...redoing.deps, turn: "T1", undo: true });
  answers.push(await stepTurn({ ...redoing.deps, turn: "T1", undo: false }));
  answers.push(await stepTurn({ ...redoing.deps, turn: "T1", undo: false }));
  for (const answer of answers) {
    assertEquals(check(COMMAND_ANSWER, answer).ok, true, JSON.stringify(answer));
  }
});

Deno.test("undo a turn: a turn the core did not run in this window is refused by name before any board is asked", async () => {
  const { deps, calls } = writer();
  for (const turn of ["T9", "", "__proto__", "x".repeat(10_000)]) {
    let refusal: unknown = null;
    await stepTurn({ ...deps, turn, undo: true }).catch((error: unknown) => refusal = error);
    assert(refusal instanceof InvalidOperationError, turn);
  }
  let other: unknown = null;
  await stepTurn({ ...deps, window: "elsewhere", turn: "T1", undo: true }).catch((error: unknown) =>
    other = error
  );
  assert(other instanceof InvalidOperationError);
  assertEquals(calls, []);
});

Deno.test("redo a turn: it takes the person's undo back once, while the undo is still the last step", async () => {
  const { deps, turns, calls } = writer();
  await stepTurn({ ...deps, turn: "T1", undo: true });
  const done = await stepTurn({ ...deps, turn: "T1", undo: false });
  assertEquals(done.done, true);
  assertEquals(calls.at(-1), "step undo");
  assertEquals(turns.find("main", "T1").undone, null);
  // Redone, so it can be undone again, and a second Redo has nothing to do.
  assertEquals((await stepTurn({ ...deps, turn: "T1", undo: false })).nothing, true);
});

Deno.test("redo a turn: an undo that took two steps (tags went back) is redone with two", async () => {
  const { deps, calls } = writer({ pushes: 2 });
  await stepTurn({ ...deps, turn: "T1", undo: true });
  await stepTurn({ ...deps, turn: "T1", undo: false });
  assertEquals(calls.filter((call) => call === "step undo").length, 2);
});

Deno.test("redo a turn: when the person changed the board since, it is refused and nothing is undone", async () => {
  const { deps, depth, calls } = writer();
  await stepTurn({ ...deps, turn: "T1", undo: true });
  // The person edited: their history has one more step and a label of its own.
  depth.undo += 1;
  depth.label = "Moved a block";
  let refusal: unknown = null;
  await stepTurn({ ...deps, turn: "T1", undo: false }).catch((error: unknown) => refusal = error);
  assert(refusal instanceof InvalidOperationError);
  assertEquals(refusal.code, "agent.turn-moved");
  assertEquals(calls.includes("step undo"), false);
});

Deno.test("redo a turn: the person's own Undo of it first (Ctrl+Z) makes Redo refuse rather than undo something else", async () => {
  const { deps, depth, calls } = writer();
  await stepTurn({ ...deps, turn: "T1", undo: true });
  depth.undo -= 1;
  depth.redo += 1;
  let refusal: unknown = null;
  await stepTurn({ ...deps, turn: "T1", undo: false }).catch((error: unknown) => refusal = error);
  assert(refusal instanceof InvalidOperationError);
  assertEquals(calls.includes("step undo"), false);
});

Deno.test("redo a turn: a refusal by the history is said and the turn stays undone", async () => {
  const { deps, turns } = writer({ refuseStep: true });
  await stepTurn({ ...deps, turn: "T1", undo: true });
  const answer = await stepTurn({ ...deps, turn: "T1", undo: false });
  assertEquals(answer.refused, "A block is locked");
  assert(turns.find("main", "T1").undone !== null);
});

Deno.test("redo a turn that was never undone has nothing to do", async () => {
  const { deps, calls } = writer();
  assertEquals((await stepTurn({ ...deps, turn: "T1", undo: false })).nothing, true);
  assertEquals(calls, []);
});

Deno.test("added blocks: a block or a list of them inside the arguments counts, read as the arguments' own fields", () => {
  assertEquals(addedBy({ block: { id: "n1" } }), 1);
  assertEquals(addedBy({ blocks: [{}, {}, {}] }), 3);
  assertEquals(addedBy({ block: {}, blocks: [{}, {}] }), 2);
  for (const nothing of [null, undefined, [], "x", 3, { block: "n1" }, { blocks: "many" }, {}]) {
    assertEquals(addedBy(nothing), 0);
  }
  // A prototype word is no field of the arguments.
  assertEquals(addedBy(JSON.parse('{"__proto__":{"block":{}}}')), 0);
  assertEquals(addedBy(Object.create({ block: {} })), 0);
  const changes = new TurnChanges();
  changes.record(detail([]), { block: { id: "n1" } });
  changes.record(detail(["a"], "sticky"), { block: { id: "n2" } });
  assertEquals(changes.change, { steps: 2, blocks: 3, ids: ["a"] });
});

Deno.test("redo a turn: two presses at once step the history once, and the second is refused by name", async () => {
  const { deps, calls } = writer();
  await stepTurn({ ...deps, turn: "T1", undo: true });
  const first = stepTurn({ ...deps, turn: "T1", undo: false });
  let second: unknown = null;
  await stepTurn({ ...deps, turn: "T1", undo: false }).catch((error: unknown) => second = error);
  assert(second instanceof InvalidOperationError);
  assertEquals(second.code, "agent.turn-moved");
  assertEquals((await first).done, true);
  assertEquals(calls.filter((call) => call === "step undo").length, 1);
});

Deno.test("undo a turn: two presses at once ask the writer once", async () => {
  const { deps, calls } = writer();
  const first = stepTurn({ ...deps, turn: "T1", undo: true });
  let second: unknown = null;
  await stepTurn({ ...deps, turn: "T1", undo: true }).catch((error: unknown) => second = error);
  assert(second instanceof InvalidOperationError);
  await first;
  assertEquals(calls.filter((call) => call.startsWith("undoAuthor")).length, 1);
});

Deno.test("redo a turn: a Redo that fails part way says so, notes the history as it stands and takes only the steps left next time", async () => {
  const { deps, turns, calls, depth } = writer({ pushes: 2 });
  await stepTurn({ ...deps, turn: "T1", undo: true });
  // The first of the two steps goes through; the second is refused.
  let taken = 0;
  const flaky: TurnStepDeps = {
    ...deps,
    turn: "T1",
    undo: false,
    step: (board, direction) => {
      taken += 1;
      if (taken === 2) {
        return Promise.resolve<WriteResultView>({
          ok: false,
          code: "not_allowed",
          message: "A block is locked",
        });
      }
      return deps.step(board, direction);
    },
  };
  const partial = await stepTurn(flaky);
  assert(partial.refused?.includes("Part of it was done again"));
  assertEquals(turns.find("main", "T1").undone?.steps, 1, "one step is left");
  assertEquals(turns.find("main", "T1").undone?.undo, depth.undo, "noted as the history stands");
  // A second Redo takes the one step left, and the turn is then redone.
  const rest = await stepTurn({ ...deps, turn: "T1", undo: false });
  assertEquals(rest.done, true);
  assertEquals(calls.filter((call) => call === "step undo").length, 2);
  assertEquals(turns.find("main", "T1").undone, null);
});
