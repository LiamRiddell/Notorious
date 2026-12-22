/**
 * The residency's bookkeeping on its own (#257): a board unloads IDLE_UNLOAD_MS after its last
 * use, a hold keeps it, the budget lets the board idle longest go first and never one in use,
 * a failed unload keeps the board, and hostile ids, costs and releases change nothing else.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  BOARD_BASE_BYTES,
  BOARD_BUDGET_BYTES,
  boardCost,
  BoardResidency,
  BYTES_PER_STATE_BYTE,
  GROWTH_FACTOR,
  IDLE_UNLOAD_MS,
  MIN_GROWTH_PER_STATE_BYTE,
} from "../src/boardResidency.ts";
import { FakeClock } from "./fakeClock.ts";

const MB = 1024 * 1024;

/**
 * A residency on a fake clock whose unloads are recorded, and answer `answer` (true unless a
 * test says otherwise).
 */
function setUp(budgetBytes = BOARD_BUDGET_BYTES) {
  const clock = new FakeClock();
  const unloaded: string[] = [];
  const control = { answer: true, checkIdle: false };
  const residency = new BoardResidency({
    clock,
    budgetBytes,
    unload: (board, stillIdle) => {
      // A test may ask whether the board was still idle when its unload ran.
      if (control.checkIdle && !stillIdle()) return Promise.resolve(false);
      if (control.answer) unloaded.push(board);
      return Promise.resolve(control.answer);
    },
  });
  return { clock, residency, unloaded, control };
}

Deno.test("residency: the defaults are five minutes and 1 GB", () => {
  assertEquals(IDLE_UNLOAD_MS, 300_000);
  assertEquals(BOARD_BUDGET_BYTES, 1024 * MB);
});

Deno.test("boardCost: a base cost plus the state's size, never negative or NaN", () => {
  assertEquals(boardCost(0), BOARD_BASE_BYTES);
  assertEquals(boardCost(1000), BOARD_BASE_BYTES + 1000 * BYTES_PER_STATE_BYTE);
  for (const edge of NUMERIC_EDGES) {
    const cost = boardCost(edge);
    assert(Number.isFinite(cost) && cost >= BOARD_BASE_BYTES, `${edge} gave ${cost}`);
  }
});

Deno.test("boardCost: a growth that explains the state counts, any other leaves the state's size (#1667)", () => {
  const state = 100_000;
  const estimate = BOARD_BASE_BYTES + state * BYTES_PER_STATE_BYTE;
  // A board whose state decodes to far more than its size says counts by what it grew.
  const large = state * 400;
  assertEquals(boardCost(state, large), BOARD_BASE_BYTES + large * GROWTH_FACTOR);
  // One that decodes to less than the estimate counts less, as measured.
  const small = state * 20;
  assertEquals(boardCost(state, small), BOARD_BASE_BYTES + small * GROWTH_FACTOR);
  // Growth below the least believed (a board opened into room an earlier one freed) is not.
  assertEquals(boardCost(state, state * MIN_GROWTH_PER_STATE_BYTE - 1), estimate);
  assertEquals(boardCost(state, 0), estimate);
  assertEquals(boardCost(state, null), estimate);
  assertEquals(boardCost(state), estimate);
});

Deno.test("boardCost: a hostile growth is never negative, NaN, infinite or past the largest memory", () => {
  const state = 1_000;
  const estimate = BOARD_BASE_BYTES + state * BYTES_PER_STATE_BYTE;
  for (const hostile of [-1, Number.NaN, -Infinity, Number.MIN_VALUE, -(2 ** 40)]) {
    assertEquals(boardCost(state, hostile), estimate, `${hostile}`);
  }
  for (const huge of [Infinity, 2 ** 53, Number.MAX_VALUE]) {
    const cost = boardCost(state, huge);
    // Infinity is no reading at all; the rest are read as the largest memory there is.
    assertEquals(cost, huge === Infinity ? estimate : BOARD_BASE_BYTES + 2 ** 32 * GROWTH_FACTOR);
  }
  for (const edge of NUMERIC_EDGES) {
    for (const size of NUMERIC_EDGES) {
      const cost = boardCost(size, edge);
      assert(Number.isFinite(cost) && cost >= BOARD_BASE_BYTES, `${size} ${edge} gave ${cost}`);
    }
  }
});

Deno.test("residency: a board that grew far past its state unloads before a lighter one that is newer (#1667)", async () => {
  const budget = 300 * MB;
  const { clock, residency, unloaded } = setUp(budget);
  // The heavy board is older and idle; two lighter ones follow. Counted by its growth it is the
  // one over the budget, where counted by its small state it would never be.
  residency.loaded("heavy", boardCost(10_000, 200 * MB));
  clock.advance(10);
  residency.loaded("light1", boardCost(1_000, null));
  clock.advance(10);
  residency.loaded("light2", boardCost(1_000, 20 * MB));
  await residency.settled();
  assertEquals(unloaded, ["heavy"]);
  assert(residency.bytes <= budget);
});

Deno.test("residency: an idle board unloads five minutes after it loaded, not a moment before", async () => {
  const { clock, residency, unloaded } = setUp();
  residency.loaded("A", MB);
  clock.advance(IDLE_UNLOAD_MS - 1);
  await residency.settled();
  assertEquals(unloaded, []);
  clock.advance(1);
  await residency.settled();
  assertEquals(unloaded, ["A"]);
  assertEquals(residency.isLoaded("A"), false);
  assertEquals(residency.bytes, 0);
});

Deno.test("residency: a held board never unloads; five minutes after the last hold ends, it does", async () => {
  const { clock, residency, unloaded } = setUp();
  const window = residency.use("A");
  residency.loaded("A", MB);
  const agent = residency.use("A");
  clock.advance(IDLE_UNLOAD_MS * 10);
  await residency.settled();
  assertEquals(unloaded, [], "held by the window and an agent");
  window();
  clock.advance(IDLE_UNLOAD_MS * 10);
  await residency.settled();
  assertEquals(unloaded, [], "still held by the agent");
  agent();
  // Releasing twice does not take a hold that is someone else's.
  agent();
  assert(!residency.inUse("A"));
  clock.advance(IDLE_UNLOAD_MS - 1);
  await residency.settled();
  assertEquals(unloaded, []);
  clock.advance(1);
  await residency.settled();
  assertEquals(unloaded, ["A"]);
});

Deno.test("residency: a touch starts the idle wait again", async () => {
  const { clock, residency, unloaded } = setUp();
  residency.loaded("A", MB);
  clock.advance(IDLE_UNLOAD_MS - 10);
  residency.touch("A");
  clock.advance(IDLE_UNLOAD_MS - 10);
  await residency.settled();
  assertEquals(unloaded, []);
  clock.advance(10);
  await residency.settled();
  assertEquals(unloaded, ["A"]);
  // Touching a board the residency does not know does nothing.
  residency.touch("unknown");
  assertEquals(residency.loadedBoards, []);
});

Deno.test("residency: past the budget the board idle longest unloads first, never one in use", async () => {
  const { clock, residency, unloaded } = setUp(3 * MB);
  const held = residency.use("held");
  residency.loaded("held", MB);
  clock.advance(10);
  residency.loaded("old", MB);
  clock.advance(10);
  residency.loaded("newer", MB);
  assertEquals(residency.bytes, 3 * MB, "at the budget, nothing goes");
  clock.advance(10);
  residency.loaded("newest", MB);
  await residency.settled();
  assertEquals(unloaded, ["old"]);
  assertEquals(residency.loadedBoards, ["held", "newer", "newest"]);
  // A board larger than the whole budget loads anyway, and every idle board makes room for it.
  clock.advance(10);
  residency.loaded("huge", 10 * MB);
  await residency.settled();
  assertEquals(unloaded, ["old", "newer", "newest"]);
  assertEquals(residency.loadedBoards, ["held", "huge"]);
  held();
});

Deno.test("residency: a board whose unload fails stays loaded and tries again after another wait", async () => {
  const { clock, residency, unloaded, control } = setUp();
  residency.loaded("A", MB);
  control.answer = false;
  clock.advance(IDLE_UNLOAD_MS);
  await residency.settled();
  assertEquals(residency.isLoaded("A"), true);
  assertEquals(residency.bytes, MB);
  control.answer = true;
  clock.advance(IDLE_UNLOAD_MS);
  await residency.settled();
  assertEquals(unloaded, ["A"]);
});

Deno.test("residency: an unload that throws is a failed unload, never a crash", async () => {
  const clock = new FakeClock();
  let fail = true;
  const residency = new BoardResidency({
    clock,
    unload: () => fail ? Promise.reject(new TypeError("boom")) : Promise.resolve(true),
  });
  residency.loaded("A", MB);
  clock.advance(IDLE_UNLOAD_MS);
  await residency.settled();
  assert(residency.isLoaded("A"));
  fail = false;
  clock.advance(IDLE_UNLOAD_MS);
  await residency.settled();
  assert(!residency.isLoaded("A"));
});

Deno.test("residency: a use that arrives while the board unloads keeps it", async () => {
  const clock = new FakeClock();
  let finish: (unloaded: boolean) => void = () => {};
  let idle: () => boolean = () => true;
  const residency = new BoardResidency({
    clock,
    unload: (_board, stillIdle) => {
      idle = stillIdle;
      return new Promise((resolve) => (finish = resolve));
    },
  });
  residency.loaded("A", MB);
  clock.advance(IDLE_UNLOAD_MS);
  assert(residency.unloading("A") !== null);
  assertEquals(residency.bytes, 0, "a board unloading no longer counts");
  const release = residency.use("A");
  assertEquals(idle(), false, "the unload sees the board in use");
  finish(false);
  await residency.settled();
  assert(residency.isLoaded("A"));
  release();
  // A touch during the next unload is seen as well.
  clock.advance(IDLE_UNLOAD_MS);
  residency.touch("A");
  assertEquals(idle(), false);
  finish(false);
  await residency.settled();
});

Deno.test("residency: a board unloaded while a use waited is marked unloaded, and loads again", async () => {
  const clock = new FakeClock();
  let finish: (unloaded: boolean) => void = () => {};
  const residency = new BoardResidency({
    clock,
    unload: () => new Promise((resolve) => (finish = resolve)),
  });
  residency.loaded("A", MB);
  clock.advance(IDLE_UNLOAD_MS);
  const release = residency.use("A");
  finish(true);
  await residency.settled();
  assertEquals(residency.isLoaded("A"), false);
  assert(residency.inUse("A"));
  residency.loaded("A", MB);
  assertEquals(residency.isLoaded("A"), true);
  release();
});

Deno.test("residency: forget drops a board with no wait left behind", async () => {
  const { clock, residency, unloaded } = setUp();
  residency.loaded("A", MB);
  const release = residency.use("B");
  residency.loaded("B", MB);
  residency.forget("A");
  residency.forget("B");
  residency.forget("never known");
  release();
  assertEquals(clock.waiting, 0);
  clock.advance(IDLE_UNLOAD_MS);
  await residency.settled();
  assertEquals(unloaded, []);
  assertEquals(residency.loadedBoards, []);
});

Deno.test("residency: close stops every wait", async () => {
  const { clock, residency, unloaded } = setUp();
  residency.loaded("A", MB);
  residency.loaded("B", MB);
  residency.close();
  assertEquals(clock.waiting, 0);
  clock.advance(IDLE_UNLOAD_MS);
  await residency.settled();
  assertEquals(unloaded, []);
});

Deno.test("residency: hostile: prototype words are boards like any other", async () => {
  await expectPrototypeUntouched(async () => {
    const { clock, residency, unloaded } = setUp();
    for (const word of PROTOTYPE_WORDS) {
      residency.touch(word);
      assertEquals(residency.inUse(word), false);
      assertEquals(residency.unloading(word), null);
      residency.loaded(word, MB);
    }
    clock.advance(IDLE_UNLOAD_MS);
    await residency.settled();
    assertEquals([...unloaded].sort(), [...PROTOTYPE_WORDS].sort());
  });
});

Deno.test("residency: hostile: holds on ids that never load leave nothing behind", () => {
  const { clock, residency } = setUp();
  for (let index = 0; index < 10_000; index++) residency.use(`not a board ${index}`)();
  assertEquals(residency.loadedBoards, []);
  assertEquals(clock.waiting, 0);
  assertEquals(residency.inUse("not a board 0"), false);
});

Deno.test("residency: hostile: costs that are no number count as nothing, and a zero budget unloads every idle board", async () => {
  const { residency, unloaded } = setUp(0);
  const held = residency.use("held");
  residency.loaded("held", MB);
  for (const [index, edge] of NUMERIC_EDGES.entries()) residency.loaded(`edge ${index}`, edge);
  assert(Number.isFinite(residency.bytes));
  await residency.settled();
  assert(!unloaded.includes("held"), "a board in use never unloads");
  held();
});
