/**
 * @module
 * The pace of a Code Mode run's binding calls (runPace.ts, security review M1): a burst, then a
 * steady rate, a call over the budget waits rather than being refused, a hostile budget is made
 * sane, and a run is refused the render and window commands, which paint or act on the person's
 * screen and answer a script nothing it can use. Through the gateway's own run transaction.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  AgentSession,
  CallPace,
  McpGateway,
  RUN_CALL_BURST,
  RUN_CALLS_PER_SECOND,
} from "../module.ts";
import type { RenderOutcome, RenderRunner } from "../module.ts";
import { renderRegistry } from "./renderStandIns.ts";

const MINE = "01JB8Q00000000000000000BRD";
const BLOCK = "01JB8Q00000000000000000BLK";

/**
 * A clock the test moves by hand, and a sleep that moves it.
 */
function fakeClock() {
  let now = 0;
  const slept: number[] = [];
  return {
    now: () => now,
    advance: (ms: number) => void (now += ms),
    sleep: (ms: number) => {
      slept.push(ms);
      now += ms;
      return Promise.resolve();
    },
    slept,
  };
}

Deno.test("call pace: a burst goes at once, then one call is due every 1000 / rate milliseconds", () => {
  const clock = fakeClock();
  const pace = new CallPace(3, 10, clock.now, clock.sleep);
  for (let index = 0; index < 3; index++) assertEquals(pace.spend(), null);
  // Spent: the next call is due in 100 ms, and asking again does not make it sooner or later.
  assertEquals(pace.spend(), 100);
  clock.advance(60);
  assertEquals(pace.spend(), 40);
  clock.advance(40);
  assertEquals(pace.spend(), null);
  // A long rest refills the burst and no more.
  clock.advance(60_000);
  for (let index = 0; index < 3; index++) assertEquals(pace.spend(), null);
  assertEquals(pace.spend(), 100);
});

Deno.test("call pace: a call over the budget waits for its turn, never refused, and calls take turns", async () => {
  const clock = fakeClock();
  const pace = new CallPace(2, 100, clock.now, clock.sleep);
  for (let index = 0; index < 52; index++) await pace.take();
  // 50 calls past the burst of 2 at 100 a second take half a second.
  assert(clock.now() >= 490 && clock.now() <= 510, `${clock.now()}`);
  assert(clock.slept.every((ms) => ms > 0 && ms <= 1_000));
  // Many at once each get a token, one after another.
  const together = Promise.all(Array.from({ length: 10 }, () => pace.take()));
  await together;
  assert(clock.now() >= 590, `${clock.now()}`);
});

Deno.test("call pace: a hostile budget is made sane and the clock going backwards costs nothing", async () => {
  for (const burst of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    for (const rate of [0, -1, Number.NaN, Number.NEGATIVE_INFINITY]) {
      const clock = fakeClock();
      const pace = new CallPace(burst, rate, clock.now, clock.sleep);
      await pace.take();
      await pace.take();
      assert(clock.now() >= 0);
    }
  }
  const clock = fakeClock();
  const pace = new CallPace(1, 1, clock.now, clock.sleep);
  clock.advance(5_000);
  pace.spend();
  clock.advance(-4_000);
  assertEquals(typeof pace.spend(), "number");
  assertEquals(RUN_CALL_BURST, 200);
  assertEquals(RUN_CALLS_PER_SECOND, 200);
});

/**
 * A recording render runner answering a picture.
 */
function recordingRunner() {
  const calls: unknown[][] = [];
  const outcome: RenderOutcome = {
    ok: true,
    image: { data: "iVBORw0KGgo=", width: 2, height: 2, scale: 1, scaledDown: false },
  };
  const runner: RenderRunner = (...asked) => {
    calls.push(asked);
    return Promise.resolve(outcome);
  };
  return { runner, calls };
}

Deno.test("run pace: a render command is refused inside a run, and the window is never asked", async () => {
  const { runner, calls } = recordingRunner();
  const gateway = new McpGateway({
    registry: renderRegistry(),
    boards: { list: () => [{ id: MINE, name: "Trip" }] },
    connect: () => {
      throw new Error("no board connections in these tests");
    },
    render: runner,
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  const transaction = gateway.runTransaction(session);
  for (
    const name of ["board.clipboard.copy_image", "board.export.image", "board.export.pdf"]
  ) {
    const answer = await transaction.bindings(name, { board: MINE, blocks: [BLOCK] });
    assert(!answer.ok, name);
    assertEquals(answer.error.code, "not_allowed", name);
  }
  // Names that are not commands read as missing, whatever they spell.
  for (const word of PROTOTYPE_WORDS) {
    const answer = await transaction.bindings(`board.${word}`, { board: MINE });
    assert(!answer.ok, word);
  }
  assertEquals(calls, [], "no window was asked to paint");
  await transaction.drop();
  await gateway.closeAll();
});
