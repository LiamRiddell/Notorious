/**
 * @module
 * Where a step meets the board (stepBoard.ts, stepShow.ts, agent chat step 9): what the board draws
 * of the blocks a step names, the outline a hovered row puts on them, and Show. Real paths: Show on
 * a board that is open, on one that has to be opened, on blocks removed since, on a board no longer
 * in the vault, and on a board that never draws. Hostile paths: 10,000 ids, a board whose commands
 * throw, a host with no commands, ids that are prototype words, a step of another chat.
 */
import { messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { PageCommandError } from "@notorious/app/plugin";
import type { ChatBoard } from "../src/chatBoards.ts";
import { registerChatBoard } from "../src/chatBoards.ts";
import { ChatStore } from "../src/chatStore.ts";
import type { StepAbout, StepLine } from "../src/chatSession.ts";
import {
  boardResolver,
  idsStillThere,
  MAX_SHOWN,
  outlineStep,
  type ShowDeps,
  showStep,
} from "../src/stepBoard.ts";
import { showAndSay, stepToShow } from "../src/stepShow.ts";
import { showTurn } from "../src/turnCommands.ts";
import { runChatCommand } from "../src/chatRun.ts";

/**
 * A fake board: its blocks by kind, and what was asked of it.
 */
function fakeBoard(id: string, blocks: ReadonlyArray<readonly [string, string]>, fail = false) {
  // The fake board keeps what it was asked, in order, for the test to read.
  const calls: string[] = [];
  const said: string[] = [];
  const halos: Array<readonly string[]> = [];
  const host: ChatBoard = {
    board: () => id,
    reserveEnd: () => true,
    releaseEnd: () => true,
    halo: (ids) => {
      halos.push([...ids]);
      calls.push("halo");
      return true;
    },
    blocks: () => blocks.map(([blockId, kind]) => ({ id: blockId, kind, x: 0, y: 0, w: 1, h: 1 })),
    blockText: (blockId) => ({ title: `Title ${blockId}`, text: "" }),
    select: (ids) => {
      calls.push(`select:${JSON.stringify({ ids })}`);
      if (fail) throw new TypeError("the board broke");
    },
    command: (command) => void calls.push(command),
    say: (words) => void said.push(messageText(words)),
  };
  return { host, calls, said, halos };
}

/**
 * Show's deps over `hosts`, with `open` for a board that has to be opened.
 */
function deps(
  hosts: Map<string, ChatBoard>,
  open: (board: string) => boolean = () => false,
  waitMs = 20,
): ShowDeps {
  return {
    host: (board) => hosts.get(board) ?? null,
    open,
    changes: () => () => {},
    waitMs,
  };
}

/**
 * A step with `ids` on board `B1`.
 */
function step(ids: readonly string[], over: Partial<StepAbout> = {}): StepLine {
  return {
    id: "c1",
    name: "call_tool",
    state: "done",
    board: "B1",
    about: {
      tool: "board_block_move",
      title: "Move a block",
      ids,
      total: ids.length,
      label: "",
      kind: "",
      kinds: [],
      names: [],
      ...over,
    },
  };
}

Deno.test("the resolver counts the kinds of the named blocks, most first, and names the first two", () => {
  const { host } = fakeBoard("B1", [["a", "sticky"], ["b", "sticky"], ["c", "frame"], [
    "d",
    "note",
  ]]);
  const seen = boardResolver(host)?.(["a", "b", "c", "zzz"]);
  assertEquals(seen?.kinds, [["sticky", 2], ["frame", 1]]);
  assertEquals(seen?.names, ["Title a", "Title b"]);
  assertEquals(boardResolver(null), undefined);
  assertEquals(boardResolver({ blocks: undefined, blockText: undefined }), undefined);
});

Deno.test("the resolver reads a board of 10,000 blocks in one pass and keeps at most eight kinds", () => {
  const blocks = Array.from(
    { length: 10_000 },
    (_, place) => [`b${place}`, `kind${place % 12}`] as const,
  );
  const { host } = fakeBoard("B1", blocks);
  const started = performance.now();
  const seen = boardResolver(host)?.(blocks.map(([id]) => id).slice(0, 1_000));
  assertFasterThan(performance.now() - started, 200, "the time limit");
  assert((seen?.kinds.length ?? 99) <= 8);
});

Deno.test("hostile: ids that are prototype words find nothing on a board and are never read as fields", () => {
  const { host } = fakeBoard("B1", [["a", "sticky"]]);
  const seen = boardResolver(host)?.([...PROTOTYPE_WORDS]);
  assertEquals(seen?.kinds, []);
  assertEquals(idsStillThere(step([...PROTOTYPE_WORDS]), host), []);
});

Deno.test("the ids still there are the step's, in its order, without the removed ones", () => {
  const { host } = fakeBoard("B1", [["a", "sticky"], ["c", "sticky"]]);
  assertEquals(idsStillThere(step(["a", "b", "c"]), host), ["a", "c"]);
  assertEquals(idsStillThere(step([]), host), []);
  assertEquals(idsStillThere({ id: "x", name: "x", state: "done" }, host), []);
});

Deno.test("Show selects the blocks that are still there, frames them and rings them, in that order", async () => {
  const { host, calls } = fakeBoard("B1", [["a", "sticky"], ["b", "sticky"]]);
  const outcome = await showStep(step(["a", "gone", "b"]), deps(new Map([["B1", host]])));
  assertEquals(outcome, "shown");
  assertEquals(calls, [
    'select:{"ids":["a","b"]}',
    "app.view.fit_selection",
    "halo",
  ]);
});

Deno.test("Show on blocks all removed since says so and selects nothing", async () => {
  const { host, calls } = fakeBoard("B1", [["z", "sticky"]]);
  assertEquals(await showStep(step(["a", "b"]), deps(new Map([["B1", host]]))), "removed");
  assertEquals(calls, []);
});

Deno.test("Show opens a board that is not on screen, waits for it to draw, then shows", async () => {
  // The board opens a beat after it is asked for, as a real one does, and then tells the chat.
  const hosts = new Map<string, ChatBoard>();
  const { host, calls } = fakeBoard("B2", [["a", "sticky"]]);
  const opened: string[] = [];
  let listener = () => {};
  const waiting: ShowDeps = {
    host: (board) => hosts.get(board) ?? null,
    open: (board) => {
      opened.push(board);
      queueMicrotask(() => {
        hosts.set("B2", host);
        listener();
      });
      return true;
    },
    changes: (next) => {
      listener = next;
      return () => {};
    },
    waitMs: 500,
  };
  const other = { ...step(["a"]), board: "B2" };
  assertEquals(await showStep(other, waiting), "shown");
  assertEquals(opened, ["B2"]);
  assertEquals(calls.length, 3);
});

Deno.test("Show on a board that is not in this vault, or never draws, is refused by name and does nothing", async () => {
  assertEquals(await showStep(step(["a"]), deps(new Map(), () => false)), "boardGone");
  assertEquals(await showStep(step(["a"]), deps(new Map(), () => true, 10)), "boardGone");
  assertEquals(await showStep({ ...step(["a"]), board: null }, deps(new Map())), "boardGone");
});

Deno.test("Show on a board whose commands throw says the board is not available and never throws", async () => {
  const { host } = fakeBoard("B1", [["a", "sticky"]], true);
  const reported: unknown[] = [];
  const before = globalThis.reportError;
  globalThis.reportError = (error: unknown) => void reported.push(error);
  try {
    assertEquals(await showStep(step(["a"]), deps(new Map([["B1", host]]))), "boardGone");
  } finally {
    globalThis.reportError = before;
  }
  assertEquals(reported.length, 1);
});

Deno.test("Show on 10,000 ids selects at most the registered command's limit", async () => {
  const ids = Array.from({ length: 10_000 }, (_, place) => `b${place}`);
  const { host, calls } = fakeBoard("B1", ids.map((id) => [id, "sticky"] as const));
  const big = step(ids.slice(0, 1_000), { total: 10_000 });
  assertEquals(await showStep(big, deps(new Map([["B1", host]]))), "shown");
  assert(calls[0]?.startsWith("select:"));
  assert(MAX_SHOWN <= 1_000);
});

Deno.test("Show says what it could not do in the board's own status line", async () => {
  const { host, said } = fakeBoard("B1", []);
  const hosts = new Map([["B1", host]]);
  assertEquals(await showAndSay(step(["a"]), deps(hosts)), "removed");
  assertEquals(said, ["These blocks were removed"]);
});

Deno.test("outlining a step rings its blocks on its board and takes the ring away", () => {
  const { host, halos } = fakeBoard("B1", [["a", "sticky"]]);
  const leave = registerChatBoard(host);
  try {
    outlineStep(step(["a", "b"]), true);
    outlineStep(step(["a", "b"]), false);
    assertEquals(halos, [["a", "b"], []]);
    outlineStep({ ...step(["a"]), board: "elsewhere" }, true);
    outlineStep({ ...step(["a"]), board: null }, true);
    assertEquals(halos.length, 2);
  } finally {
    leave();
  }
});

Deno.test("the command refuses by name a step this chat does not have, one with no blocks and a chat outside a board", () => {
  const store = new ChatStore();
  assert(throwsPage(() => stepToShow("nothing", store)));
  assert(throwsPage(() => runChatCommand("app.chat.step.show", { step: "nothing" }, store)));
  for (const bad of [{}, { step: "" }, { step: 5 }, { step: "x".repeat(201) }, null, "c1"]) {
    assert(throwsAny(() => runChatCommand("app.chat.step.show", bad, store)), String(bad));
  }
  assertFalse(throwsAny(() => runChatCommand("app.chat.toggle", {}, store)));
});

/**
 * Whether `run` throws the page's named refusal.
 */
function throwsPage(run: () => unknown): boolean {
  try {
    run();
    return false;
  } catch (error) {
    return error instanceof PageCommandError;
  }
}

/**
 * Whether `run` throws anything.
 */
function throwsAny(run: () => unknown): boolean {
  try {
    run();
    return false;
  } catch {
    return true;
  }
}

Deno.test("a board that is open with no blocks left answers removed at once, not after the wait", async () => {
  const { host } = fakeBoard("B1", []);
  const started = performance.now();
  assertEquals(
    await showStep(step(["a"]), deps(new Map([["B1", host]]), () => false, 4_000)),
    "removed",
  );
  assertFasterThan(performance.now() - started, 500, "the time limit");
});

Deno.test("two Shows at once each answer for their own step and board", async () => {
  const one = fakeBoard("B1", [["a", "sticky"]]);
  const two = fakeBoard("B2", [["b", "sticky"]]);
  const hosts = new Map([["B1", one.host], ["B2", two.host]]);
  const [first, second] = await Promise.all([
    showStep(step(["a"]), deps(hosts)),
    showStep({ ...step(["b"]), board: "B2" }, deps(hosts)),
  ]);
  assertEquals([first, second], ["shown", "shown"]);
  assertEquals(one.calls[0], 'select:{"ids":["a"]}');
  assertEquals(two.calls[0], 'select:{"ids":["b"]}');
});

Deno.test("a board that closes while Show waits for it to draw answers that it is not available", async () => {
  const hosts = new Map<string, ChatBoard>();
  const waiting: ShowDeps = {
    host: (board) => hosts.get(board) ?? null,
    open: () => true,
    changes: () => () => {},
    waitMs: 30,
  };
  assertEquals(await showStep(step(["a"]), waiting), "boardGone");
});

Deno.test("hostile: a failure in opening the board is the watchdog's and reads as not available, and never rejects", async () => {
  const reported: unknown[] = [];
  const before = globalThis.reportError;
  globalThis.reportError = (error: unknown) => void reported.push(error);
  try {
    const broken: ShowDeps = {
      host: () => null,
      open: () => {
        throw new TypeError("the app store broke");
      },
      changes: () => () => {},
      waitMs: 10,
    };
    assertEquals(await showStep(step(["a"]), broken), "boardGone");
    assertEquals(reported.length, 1);
  } finally {
    globalThis.reportError = before;
  }
});

/**
 * A chat whose one turn on `B1` ended with `changes` and the steps `steps`.
 */
function chatWithTurn(
  changes: { readonly ids?: readonly string[]; readonly board?: string },
  steps: readonly StepLine[] = [],
): ChatStore {
  const store = new ChatStore();
  const turn = store.beginTurn("Group these", [], "gpt");
  assert(turn !== "busy");
  store.endTurn(turn, {
    ok: true,
    text: "Done",
    code: null,
    steps,
    changes: { turn: "T-1", board: "B1", blocks: 3, steps: 2, ...changes },
  });
  return store;
}

Deno.test("show turn: the blocks the core listed for the turn are selected, though no step named one (#3844)", async () => {
  // A call that adds a block names no id in its arguments: only the core's list of what it made has them.
  const store = chatWithTurn({ ids: ["n1", "n2", "n3"] });
  const { host, calls, halos } = fakeBoard("B1", [["n1", "frame"], ["n2", "frame"], [
    "n3",
    "frame",
  ]]);
  assertEquals(await showTurn(store, "T-1", deps(new Map([["B1", host]]))), "shown");
  assertEquals(calls[0], `select:${JSON.stringify({ ids: ["n1", "n2", "n3"] })}`);
  assertEquals(halos, [["n1", "n2", "n3"]]);
});

Deno.test("show turn: the core's ids and the steps' ids are joined, each block once, ids that are not plain left out", async () => {
  const store = chatWithTurn({ ids: ["n1", "n2", "bad id", "__proto__ x", "a"] }, [
    { ...step(["a", "b"]), state: "done" },
  ]);
  const { host, calls } = fakeBoard("B1", [["n1", "frame"], ["n2", "frame"], ["a", "sticky"], [
    "b",
    "sticky",
  ]]);
  await showTurn(store, "T-1", deps(new Map([["B1", host]])));
  assertEquals(calls[0], `select:${JSON.stringify({ ids: ["n1", "n2", "a", "b"] })}`);
});

Deno.test("show turn: a turn with nothing to point at says so in the board's status line and never does nothing", async () => {
  const store = chatWithTurn({ ids: [] });
  const { host, said, calls } = fakeBoard("B1", [["a", "sticky"]]);
  assertEquals(await showTurn(store, "T-1", deps(new Map([["B1", host]]))), "boardGone");
  assertEquals(said, ["This turn has no blocks to show"]);
  assertEquals(calls, []);
});

Deno.test("show turn: an older core that sent no ids falls back on the steps, and a turn nobody knows says it too", async () => {
  const older = chatWithTurn({}, [step(["a"])]);
  const { host, calls, said } = fakeBoard("B1", [["a", "sticky"]]);
  const all = deps(new Map([["B1", host]]));
  assertEquals(await showTurn(older, "T-1", all), "shown");
  assertEquals(calls[0], `select:${JSON.stringify({ ids: ["a"] })}`);
  // A turn this chat never had reads as not available, with no board to say it on.
  assertEquals(await showTurn(older, "T-404", all), "boardGone");
  assertEquals(said, []);
});

Deno.test("show turn: ten thousand ids from the core are cut to the limit and the blocks removed since are said", async () => {
  const many = Array.from({ length: 10_000 }, (_, place) => `b${place}`);
  const store = chatWithTurn({ ids: many });
  const { host, calls } = fakeBoard("B1", many.map((id) => [id, "sticky"] as const));
  assertEquals(await showTurn(store, "T-1", deps(new Map([["B1", host]]))), "shown");
  const asked = calls[0] ?? "";
  assert(asked.includes('"b0"') && !asked.includes(`"b${MAX_SHOWN}"`));
  const gone = fakeBoard("B1", []);
  assertEquals(await showTurn(store, "T-1", deps(new Map([["B1", gone.host]]))), "removed");
  assertEquals(gone.said, ["These blocks were removed"]);
});
