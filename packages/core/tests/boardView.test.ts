/**
 * @module
 * Tests for naming who removed a block in a board patch (../core/boardView.ts, `removersOf`):
 * the last commit that touched a block names it, a writer who left has no name, the person's
 * own session is marked as theirs, and hostile ids and sessions name nothing they should not.
 * Also tests waiting for a board's change to arrive (`changeArrived`), and naming the blocks
 * someone else changed (`changedByOthers`, ADR-0166).
 */
import { assertEquals } from "@std/assert";
import type { ServerMessage } from "@notorious/protocol";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { changeArrived, inArea, untypedPriority, waitingInArea } from "../src/boardView.ts";
import { changedByOthers, removersOf } from "../src/patchWriters.ts";

/**
 * Two writers on the board: the person and an agent.
 */
const PRESENCE = [
  { session: "s-me", name: "Sam" },
  { session: "s-agent", name: "Research agent" },
];

Deno.test("board view: each removed block is named by the last commit that touched it", () => {
  const commits = [
    { session: "s-me", blocks: ["n1", "n2"] },
    { session: "s-agent", blocks: ["n2"] },
  ];
  assertEquals(removersOf(["n1", "n2"], commits, PRESENCE, "s-me"), [
    { block: "n1", name: "Sam", yours: true },
    { block: "n2", name: "Research agent", yours: false },
  ]);
});

Deno.test("board view: a remover who left, or a block no commit names, has no name", () => {
  const commits = [{ session: "s-gone", blocks: ["n1"] }];
  assertEquals(removersOf(["n1", "n9"], commits, PRESENCE, "s-me"), [
    { block: "n1", name: null, yours: false },
    { block: "n9", name: null, yours: false },
  ]);
  assertEquals(removersOf([], commits, PRESENCE, "s-me"), []);
  assertEquals(removersOf(["n1"], commits, [], null), [{ block: "n1", name: null, yours: false }]);
});

Deno.test("board view: with no session of its own, nothing removed is the person's", () => {
  const commits = [{ session: "", blocks: ["n1"] }];
  assertEquals(removersOf(["n1"], commits, [{ session: "", name: "" }], null), [
    { block: "n1", name: "", yours: false },
  ]);
});

Deno.test("board view: prototype words as ids and sessions name only what is there", async () => {
  await expectPrototypeUntouched(() => {
    const commits = PROTOTYPE_WORDS.map((word) => ({ session: word, blocks: [word] }));
    const removers = removersOf(PROTOTYPE_WORDS, commits, PRESENCE, "s-me");
    assertEquals(removers.map((remover) => remover.name), PROTOTYPE_WORDS.map(() => null));
    assertEquals(removers.map((remover) => remover.block), [...PROTOTYPE_WORDS]);
  });
});

/**
 * A client stand-in at change `seq` on board "b", whose messages a test sends with `send`;
 * `listening` counts the listeners still attached.
 */
function client(seq: number) {
  const listeners = new Set<(message: ServerMessage) => void>();
  return {
    seq: (board: string) => (board === "b" ? seq : -1),
    listen(listener: (message: ServerMessage) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send(message: ServerMessage) {
      for (const listener of [...listeners]) listener(message);
    },
    get listening() {
      return listeners.size;
    },
  };
}

/**
 * The board's batch numbered `seq` on `board`, with nothing in it.
 */
function changes(board: string, seq: number): ServerMessage {
  return { type: "changes", board, seq, update: new Uint8Array(), commits: [] };
}

Deno.test("change arrived: a change already held resolves at once", async () => {
  const held = client(7);
  assertEquals(await changeArrived(held, "b", 7), true);
  assertEquals(await changeArrived(held, "b", 0), true);
  assertEquals(held.listening, 0);
});

Deno.test("change arrived: waits for the batch that holds the change, on that board only", async () => {
  const waiting = client(3);
  const arrived = changeArrived(waiting, "b", 5, 1_000);
  // Another board's batch, a lock message and an earlier batch do not count.
  waiting.send(changes("other", 9));
  waiting.send({ type: "locks", board: "b", set: [], released: [] });
  waiting.send(changes("b", 4));
  assertEquals(waiting.listening, 1);
  // A batch can hold several changes, so one numbered past the change counts too.
  waiting.send(changes("b", 6));
  assertEquals(await arrived, true);
  assertEquals(waiting.listening, 0, "the listener is let go");
});

Deno.test("change arrived: a change that never comes gives up after the timeout", async () => {
  const silent = client(0);
  assertEquals(await changeArrived(silent, "b", 1, 5), false);
  assertEquals(silent.listening, 0);
  // A hostile timeout waits no time at all rather than forever.
  assertEquals(await changeArrived(silent, "b", 1, -1), false);
  assertEquals(await changeArrived(silent, "b", Number.MAX_SAFE_INTEGER, Number.NaN), false);
});

Deno.test("change arrived: prototype words as boards wait only for their own board", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const watched = client(0);
      const arrived = changeArrived(watched, word, 1, 1_000);
      watched.send(changes(word, 1));
      assertEquals(await arrived, true, word);
    }
  });
});

/**
 * The person's screen in these tests: 800 by 600 board units from the origin.
 */
const SCREEN = { x: 0, y: 0, w: 800, h: 600 };

Deno.test("board view: a block is on screen when any of it is, its edges included", () => {
  assertEquals(inArea({ x: 10, y: 10, w: 100, h: 100 }, SCREEN), true);
  assertEquals(inArea({ x: -50, y: -50, w: 100, h: 100 }, SCREEN), true, "partly on screen");
  assertEquals(inArea({ x: 800, y: 600, w: 10, h: 10 }, SCREEN), true, "boundary: the corner");
  assertEquals(inArea({ x: -10, y: 0, w: 10, h: 10 }, SCREEN), true, "boundary: the left edge");
  assertEquals(inArea({ x: 801, y: 0, w: 10, h: 10 }, SCREEN), false);
  assertEquals(inArea({ x: 0, y: -11, w: 10, h: 10 }, SCREEN), false);
  // Boundary: a block of no size, and a screen of none.
  assertEquals(inArea({ x: 5, y: 5, w: 0, h: 0 }, SCREEN), true);
  assertEquals(inArea({ x: 5, y: 5, w: 1, h: 1 }, { x: 5, y: 5, w: 0, h: 0 }), true);
  assertEquals(inArea({ x: -1_000_000, y: 0, w: 2_000_000, h: 1 }, SCREEN), true, "spans it");
});

Deno.test("board view: hostile: a size that is not a number is never on screen", () => {
  assertEquals(inArea({ x: Number.NaN, y: 0, w: 10, h: 10 }, SCREEN), false);
  assertEquals(inArea({ x: 0, y: 0, w: 10, h: 10 }, { ...SCREEN, w: Number.NaN }), false);
  assertEquals(inArea({ x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 10 }, SCREEN), true);
  assertEquals(inArea({ x: -0, y: -0, w: 0, h: 0 }, SCREEN), true, "negative zero is zero");
});

Deno.test("board view: a note nobody types in is soon on screen, later off it or unknown", () => {
  assertEquals(untypedPriority({ x: 10, y: 10, w: 100, h: 100 }, SCREEN), "visible");
  assertEquals(untypedPriority({ x: 5_000, y: 10, w: 100, h: 100 }, SCREEN), "background");
  assertEquals(untypedPriority({ x: 10, y: 10, w: 100, h: 100 }, null), "background");
});

Deno.test("board view: the waiting notes on screen move up; one the board lost does not", () => {
  const blocks = new Map([
    ["on", { x: 0, y: 0, w: 10, h: 10 }],
    ["off", { x: 9_000, y: 0, w: 10, h: 10 }],
  ]);
  const blockOf = (id: string) => blocks.get(id);
  assertEquals(waitingInArea(["on", "off", "gone"], blockOf, SCREEN), ["on"]);
  assertEquals(waitingInArea([], blockOf, SCREEN), []);
  assertEquals(waitingInArea(new Set(["off"]), blockOf, SCREEN), []);
});

Deno.test("board view: hostile: prototype words as waiting notes are only what the board has", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = new Map([["constructor", { x: 0, y: 0, w: 10, h: 10 }]]);
    const blockOf = (id: string) => blocks.get(id);
    assertEquals(waitingInArea(PROTOTYPE_WORDS, blockOf, SCREEN), ["constructor"]);
  });
});

/**
 * The person's sessions: this view's and one held before.
 */
const OWN = (session: string) => session === "s-me" || session === "s-me-before";

Deno.test("board view: a block whose last change came from someone else is named (ADR-0166)", () => {
  const commits = [
    { session: "s-agent", blocks: ["n1", "n2"] },
    { session: "s-me", blocks: ["n2"] },
    { session: "s-other", blocks: ["n3"] },
    { session: "s-me-before", blocks: ["n4"] },
  ];
  // n2 was last changed by the person, so they have seen it; n4 came from their older session.
  assertEquals(changedByOthers(["n1", "n2", "n3", "n4", "n9"], commits, OWN), ["n1", "n3"]);
  assertEquals(changedByOthers([], commits, OWN), []);
  assertEquals(changedByOthers(["n1"], [], OWN), [], "a block no commit names");
});

Deno.test("board view: with no session of its own, no change is taken for someone else's", () => {
  const commits = [{ session: "s-agent", blocks: ["n1"] }];
  assertEquals(changedByOthers(["n1"], commits, null), []);
  // An empty session is a session like any other, never the person's by default.
  assertEquals(changedByOthers(["n1"], [{ session: "", blocks: ["n1"] }], OWN), ["n1"]);
});

Deno.test("board view: prototype words and a long batch name only the blocks changed", async () => {
  await expectPrototypeUntouched(() => {
    const commits = PROTOTYPE_WORDS.map((word) => ({ session: word, blocks: [word] }));
    assertEquals(changedByOthers(PROTOTYPE_WORDS, commits, OWN), [...PROTOTYPE_WORDS]);
  });
  const ids = Array.from({ length: 20_000 }, (_, index) => `n${index}`);
  const started = performance.now();
  const named = changedByOthers(ids, [{ session: "s-agent", blocks: ids }], OWN);
  assertEquals(named.length, 20_000);
  assertFasterThan(performance.now() - started, 200, "linear in the batch");
});
