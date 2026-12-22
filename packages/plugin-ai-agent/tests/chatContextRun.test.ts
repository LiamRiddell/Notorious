/**
 * @module
 * The context commands as a person's keys and an agent's tool calls run them (agent chat step 5):
 * their inputs are read through schemas, a refusal is a PageCommandError that names why and changes
 * nothing, the draft is never touched, and an agent that names blocks outside the board on screen
 * adds nothing. Also the failures of the window's read: a board part that throws.
 */
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { InputError } from "@notorious/protocol";
import { PageCommandError } from "@notorious/app/plugin";
import { CONTEXT_REFUSALS, type ContextSource } from "../src/chatContextRun.ts";
import { runChatCommand } from "../src/chatRun.ts";
import { ChatStore } from "../src/chatStore.ts";
import { blocksOf, sameInput } from "../src/chatContextSource.ts";
import { MAX_PINNED } from "../src/chatContextState.ts";
import type { ChatBoard } from "../src/chatBoards.ts";
import { board, derive, input, stickies } from "./contextFixtures.ts";
import type { ContextBoard } from "../src/chatContext.ts";

/**
 * A source that reads `open`, with `view` as the blocks in the camera.
 */
function source(open: ContextBoard | null, view: readonly string[] = []): ContextSource {
  return { input: () => input(open), viewIds: () => view };
}

const SELECTED = board(stickies(5), ["s0", "s1"]);

Deno.test("pin and remove run through the registered commands and change the store once each", () => {
  const store = new ChatStore();
  let heard = 0;
  store.subscribe(() => heard++);
  runChatCommand("app.chat.context.pin", { chip: "selection" }, store, source(SELECTED));
  assertEquals(heard, 1);
  assertEquals(store.snapshot().context.pinned[0]?.ids, ["s0", "s1"]);
  assertEquals(store.snapshot().contextSaid?.said, { kind: "pinned", chip: "pin-1" });
  runChatCommand("app.chat.context.pin", { chip: "pin-1", pinned: false }, store, source(SELECTED));
  assertEquals(store.snapshot().context.pinned, []);
  runChatCommand("app.chat.context.remove", { chip: "board" }, store, source(SELECTED));
  assertEquals(store.snapshot().context.hidden, ["board"]);
  runChatCommand("app.chat.context.follow", { on: false }, store, source(SELECTED));
  assertFalse(store.snapshot().context.follow);
  assertEquals(heard, 4);
});

Deno.test("a refusal throws a PageCommandError that names why, and leaves the store as it was", () => {
  const store = new ChatStore();
  const before = store.snapshot();
  const cases: [string, unknown, string][] = [
    ["app.chat.context.remove", { chip: "pin-3" }, CONTEXT_REFUSALS.noSuchChip],
    ["app.chat.context.pin", { chip: "frame" }, CONTEXT_REFUSALS.nothingToPin],
    ["app.chat.context.pin", { chip: "view" }, CONTEXT_REFUSALS.noSuchChip],
    [
      "app.chat.context.add",
      { kind: "board", board: "01JB8Q0000000000000000NNNN" },
      CONTEXT_REFUSALS.noSuchBoard,
    ],
  ];
  for (const [name, fields, why] of cases) {
    assertThrows(
      () => runChatCommand(name, fields, store, source(SELECTED)),
      PageCommandError,
      why,
    );
    assert(store.snapshot() === before, "the same snapshot, so nothing was published");
  }
});

Deno.test("an agent that names blocks off the board on screen adds nothing, and the refusal is by name", () => {
  // Each input is hostile in a different way; every one must be refused by name.
  const store = new ChatStore();
  const error = assertThrows(
    () =>
      runChatCommand(
        "app.chat.context.add",
        { kind: "selection", ids: ["s0", "elsewhere"] },
        store,
        source(SELECTED),
      ),
    PageCommandError,
  );
  assert(error.message.includes(CONTEXT_REFUSALS.notOnBoard));
  assertEquals(store.snapshot().context.pinned, []);
  assertThrows(
    () =>
      runChatCommand(
        "app.chat.context.add",
        { kind: "selection", ids: ["s0"] },
        store,
        source(null),
      ),
    PageCommandError,
    CONTEXT_REFUSALS.noBoard,
  );
});

Deno.test("hostile inputs are refused by their schema before any state is read", () => {
  const store = new ChatStore();
  // A source that fails if it is read: a refused input must be refused before any state is.
  const never: ContextSource = {
    input: () => {
      throw new Error("read");
    },
    viewIds: () => [],
  };
  const bad: [string, unknown][] = [
    ["app.chat.context.pin", { chip: "constructor" }],
    ["app.chat.context.pin", { chip: "__proto__" }],
    ["app.chat.context.pin", { chip: "ѕelection" }],
    ["app.chat.context.pin", { chip: "pin-9999999" }],
    ["app.chat.context.pin", { chip: "selection", pinned: "yes" }],
    ["app.chat.context.remove", {}],
    ["app.chat.context.remove", { chip: "x".repeat(10_000) }],
    ["app.chat.context.follow", { on: "true" }],
    ["app.chat.context.follow", {}],
    ["app.chat.context.add", { kind: "everything" }],
    ["app.chat.context.add", {
      kind: "selection",
      ids: Array.from({ length: 101 }, (_, at) => `b${at}`),
    }],
    ["app.chat.context.add", { kind: "selection", ids: ["a b"] }],
    ["app.chat.context.add", { kind: "selection", ids: [3] }],
    ["app.chat.context.add", { kind: "board", board: "not-a-board-id" }],
    ["app.chat.context.add", { kind: "selection", extra: true }],
    ["app.chat.context.add", null],
  ];
  for (const [name, fields] of bad) {
    assertThrows(
      () => runChatCommand(name, fields, store, never),
      InputError,
      undefined,
      `${name} ${JSON.stringify(fields)}`,
    );
  }
  assertEquals(store.snapshot().context.pinned, []);
});

Deno.test("the ninth pinned item is refused by name", () => {
  const store = new ChatStore();
  for (let at = 0; at < MAX_PINNED; at++) {
    runChatCommand("app.chat.context.add", { kind: "block", ids: ["s0"] }, store, source(SELECTED));
  }
  assertThrows(
    () => runChatCommand("app.chat.context.pin", { chip: "board" }, store, source(SELECTED)),
    PageCommandError,
    CONTEXT_REFUSALS.pinLimit,
  );
  assertEquals(store.snapshot().context.pinned.length, MAX_PINNED);
});

Deno.test("undo mid-edit: context changes never touch the draft, and the draft's cut never touches the context", () => {
  const store = new ChatStore();
  store.setDraft("Summarize ");
  runChatCommand("app.chat.context.pin", { chip: "selection" }, store, source(SELECTED));
  runChatCommand("app.chat.context.remove", { chip: "pin-1" }, store, source(SELECTED));
  assertEquals(store.snapshot().draft, "Summarize ");
  store.setDraft("");
  store.setDraft("again");
  assertEquals(store.snapshot().context.pinned, []);
  store.reset();
  assertEquals(store.snapshot().context.follow, true);
});

Deno.test("the message keeps the context it was sent with while the selection moves on", () => {
  const store = new ChatStore();
  const sent = derive(SELECTED, store.snapshot().context).send;
  runChatCommand("app.chat.context.follow", { on: false }, store, source(SELECTED));
  const next = derive(board(stickies(5), ["s4"]), store.snapshot().context).send;
  assertEquals(sent.ids, ["s0", "s1"]);
  assertEquals(next.ids, []);
});

Deno.test("an agent disconnecting leaves nothing half done: a change is one publish, a refusal none", () => {
  const store = new ChatStore();
  let heard = 0;
  store.subscribe(() => heard++);
  assertThrows(
    () =>
      runChatCommand(
        "app.chat.context.add",
        { kind: "frame", ids: ["s0"] },
        store,
        source(SELECTED),
      ),
    PageCommandError,
  );
  assertEquals(heard, 0);
});

Deno.test("a board part that throws while asked for its blocks hands the error to the watchdog and the chips carry on", () => {
  // The watchdog hears errors on the window; a test hears them too and keeps the page quiet.
  const caught: unknown[] = [];
  const listen = (event: Event) => {
    event.preventDefault();
    caught.push(event instanceof ErrorEvent ? event.error : event);
  };
  globalThis.addEventListener("error", listen);
  try {
    const failing: ChatBoard = {
      board: () => "b",
      blocks: () => {
        throw new Error("the board part broke");
      },
    };
    assertEquals(blocksOf(failing), []);
    assertEquals(blocksOf(null), []);
    assertEquals(blocksOf({ board: () => "b" }), []);
  } finally {
    globalThis.removeEventListener("error", listen);
  }
  assertEquals(caught.length, 1);
});

Deno.test("two reads that say the same to a chip are the same, so the row is not drawn again", () => {
  assert(sameInput(input(SELECTED), input(SELECTED)));
  assert(sameInput(input(null), input(null)));
  assertFalse(sameInput(input(SELECTED), input(board(stickies(5), ["s0"]))));
  assertFalse(sameInput(input(SELECTED), input(null)));
  assertFalse(sameInput(input(SELECTED), input({ ...SELECTED, name: "Other" })));
  assertFalse(sameInput(input(SELECTED), { ...input(SELECTED), vault: null }));
  assertFalse(sameInput(input(SELECTED), { ...input(SELECTED), boards: new Map() }));
  assertFalse(sameInput(input(SELECTED), input({ ...SELECTED, blocks: stickies(6) })));
});

Deno.test("a block deleted while another is added in the same beat is a different read, so its chip is not left standing (#3100)", () => {
  const before = board(stickies(5), ["s0"]);
  const swapped = board(
    stickies(5).map((each, index) => (index === 4 ? { ...each, id: "fresh" } : each)),
    ["s0"],
  );
  assertEquals(swapped.blocks.length, before.blocks.length);
  assertFalse(sameInput(input(before), input(swapped)));
  // The same blocks in another order, or moved, still say the same to a chip.
  const moved = board(stickies(5).map((each) => ({ ...each, x: each.x + 40 })), ["s0"]);
  assert(sameInput(input(before), input(moved)));
  const reordered = board([...stickies(5)].reverse(), ["s0"]);
  assert(sameInput(input(before), input(reordered)));
});

Deno.test("comparing the blocks of two reads is right at 10,000 blocks", () => {
  const many = (suffix: string) =>
    board(Array.from({ length: 10_000 }, (_, index) => ({
      id: `b${index}${suffix}`,
      kind: "sticky",
      x: index,
      y: 0,
      w: 100,
      h: 100,
    })));
  const left = input(many(""));
  const right = input(many(""));
  assert(sameInput(left, right));
  assertFalse(sameInput(left, input(many("x"))));
});
