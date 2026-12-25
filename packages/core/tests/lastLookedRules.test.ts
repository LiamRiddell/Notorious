/**
 * The rules that move the mark of where a person last looked at a board (ADR-0719), on ports and a
 * clock the tests hold: when a person counts as away, how often the mark is saved, what a clearing
 * does, and that a failure never moves the mark past a change nobody saw.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { BoardPoint } from "@notorious/protocol";
import { IOError, isNotoriousError, LimitExceededError } from "@notorious/validation/errors";
import { MemoryAppState } from "@notorious/vault";
import {
  LastLooked,
  LOOK_AWAY_MS,
  LOOK_SAVE_MS,
  lookKey,
  type LookMark,
  MAX_LOOK_MARK_LENGTH,
  readLookMark,
  writeLookMark,
} from "../src/lastLooked.ts";
import { pointNotHeld } from "../src/appCoreTypes.ts";
import { LOOK_COMMANDS, runLookCommand } from "../src/lastLookedCommands.ts";

const VAULT = "01J000000000000000000VAULT";
const BOARD = "01J000000000000000000BOARD";
const KEY = lookKey(VAULT, BOARD);
const MINUTE = 60_000;

/**
 * A board that is a list of writes: Sam's and others'. Its point is how many it holds.
 */
class Desk {
  readonly state = new MemoryAppState();
  readonly writes: ("sam" | "other")[] = ["sam"];
  /**
   * What the ports were asked, in order.
   */
  readonly asked: string[] = [];
  wall = 1_700_000_000_000;
  steady = 0;
  held = true;
  loaded = true;
  /**
   * What each port throws, when it is set.
   */
  readonly fail: { get?: Error; set?: Error; heads?: Error; changed?: Error } = {};
  /**
   * Changes whose maker the board's thinned history no longer tells.
   */
  unplaced = 0;
  /**
   * Runs while the board is being compared.
   */
  whileComparing: () => void = () => {};
  marks = this.start();

  /**
   * The marks as a core that just started has them.
   */
  start(): LastLooked {
    return new LastLooked({
      // A real store underneath, with each call able to fail and each write noted in its order.
      appState: {
        getSetting: async (key) => {
          if (this.fail.get !== undefined) throw this.fail.get;
          return await this.state.getSetting(key);
        },
        setSetting: async (key, value) => {
          this.asked.push("set");
          if (this.fail.set !== undefined) throw this.fail.set;
          await this.state.setSetting(key, value);
        },
        dropSettings: (prefix) => this.state.dropSettings(prefix),
      },
      clock: { wall: () => this.wall, steady: () => this.steady },
      // The board's version is how many writes it had, so a comparison counts those after it.
      savedHeads: () => {
        if (this.fail.heads !== undefined) return Promise.reject(this.fail.heads);
        return Promise.resolve(this.loaded ? [`${this.writes.length}@1`] : null);
      },
      changedSince: (_vault, _board, point) => {
        this.asked.push("compare");
        this.whileComparing();
        if (this.fail.changed !== undefined) return Promise.reject(this.fail.changed);
        return Promise.resolve({ total: this.newsSince(point), unplaced: this.unplaced });
      },
      holds: () => this.held,
    });
  }

  newsSince(point: BoardPoint): number {
    const from = Number(point.heads[0]?.split("@")[0]);
    return this.writes.slice(from).filter((writer) => writer === "other").length;
  }

  /**
   * Moves both clocks on.
   */
  pass(ms: number): void {
    this.wall += ms;
    this.steady += ms;
  }

  point(): BoardPoint {
    return { heads: [`${this.writes.length}@1`], at: this.wall };
  }

  open(window = "main"): Promise<BoardPoint | null> {
    return this.marks.sign(VAULT, BOARD, window, "open");
  }

  input(window = "main"): Promise<BoardPoint | null> {
    return this.marks.sign(VAULT, BOARD, window, "input");
  }

  leave(window = "main"): Promise<BoardPoint | null> {
    return this.marks.sign(VAULT, BOARD, window, "leave");
  }

  async kept(): Promise<LookMark | null> {
    return readLookMark(await this.state.getSetting(KEY));
  }

  /**
   * How many of the board's writes the kept mark says Sam has seen.
   */
  async seen(): Promise<number> {
    return Number((await this.kept())?.point.heads[0]?.split("@")[0]);
  }

  /**
   * A list of `news` changes on an open board.
   */
  async listed(news: number): Promise<BoardPoint> {
    await this.open();
    await this.leave();
    for (let made = 0; made < news; made++) this.writes.push("other");
    const since = await this.open();
    assert(since !== null, "the changes are listed");
    return since;
  }
}

Deno.test("a board never opened here lists nothing and gets a mark from now", async () => {
  const desk = new Desk();
  desk.writes.push("other", "other");
  assertEquals(await desk.open(), null);
  assertEquals(await desk.kept(), { point: desk.point(), standing: false });
  assertEquals(desk.asked, ["set"]);
});

Deno.test("changes made while the board was closed are listed from the old mark", async () => {
  const desk = new Desk();
  await desk.open();
  const left = desk.point();
  await desk.leave();
  desk.writes.push("other");
  assertEquals(await desk.open(), left);
  assertEquals(await desk.kept(), { point: left, standing: true });
});

Deno.test("the person's own changes from another device move the mark and list nothing", async () => {
  const desk = new Desk();
  await desk.open();
  await desk.leave();
  desk.writes.push("sam");
  assertEquals(await desk.open(), null);
  assertEquals(await desk.seen(), 2);
});

Deno.test("the first input after ten minutes compares before it saves anything", async () => {
  const desk = new Desk();
  await desk.open();
  const left = desk.point();
  desk.writes.push("other");
  desk.pass(LOOK_AWAY_MS);
  desk.asked.length = 0;
  assertEquals(await desk.input(), left);
  assertEquals(desk.asked, ["compare", "set"]);
});

Deno.test("9:59 without a sign is still there, 10:00 is away", async () => {
  for (const [ms, listed] of [[LOOK_AWAY_MS - 1_000, false], [LOOK_AWAY_MS, true]] as const) {
    const desk = new Desk();
    await desk.open();
    desk.writes.push("other");
    desk.pass(ms);
    assertEquals(await desk.input() !== null, listed, `${ms} ms`);
  }
});

Deno.test("while a person works the mark is saved at 30 s and not at 29", async () => {
  const desk = new Desk();
  await desk.open();
  desk.writes.push("other");
  desk.pass(29_000);
  assertEquals(await desk.input(), null);
  assertEquals(await desk.seen(), 1);
  desk.pass(1_000);
  assertEquals(await desk.input(), null);
  assertEquals(await desk.seen(), 2);
  assertEquals(LOOK_SAVE_MS, 30_000);
});

Deno.test("a mark that would not change is not written again", async () => {
  const desk = new Desk();
  await desk.open();
  desk.asked.length = 0;
  for (let sign = 0; sign < 5; sign++) {
    desk.pass(LOOK_SAVE_MS);
    await desk.input();
  }
  await desk.leave();
  assertEquals(desk.asked, []);
});

Deno.test("two windows save once in 30 s between them, and either keeps the person there", async () => {
  const desk = new Desk();
  await desk.open("main");
  await desk.open("window-2");
  desk.writes.push("other");
  desk.pass(LOOK_SAVE_MS);
  desk.asked.length = 0;
  await Promise.all([desk.input("main"), desk.input("window-2")]);
  assertEquals(desk.asked, ["set"]);
  // Only the second window is touched for a quarter of an hour, then the first is again.
  for (let half = 0; half < 30; half++) {
    desk.pass(LOOK_SAVE_MS);
    await desk.input("window-2");
  }
  desk.writes.push("other");
  assertEquals(await desk.input("main"), null);
});

Deno.test("a board opened in a second window is a new look only when nobody is at the first", async () => {
  const desk = new Desk();
  await desk.open("main");
  desk.writes.push("other");
  desk.pass(MINUTE);
  assertEquals(await desk.open("window-2"), null);
  desk.writes.push("other");
  desk.pass(LOOK_AWAY_MS);
  assert(await desk.open("window-3") !== null);
});

Deno.test("a page that comes back without having left is compared", async () => {
  const desk = new Desk();
  await desk.open();
  desk.writes.push("other");
  desk.pass(1_000);
  assert(await desk.open() !== null, "the page crashed and opened the board again");
});

Deno.test("a board left within ten minutes of a sign saves what was seen, later it does not", async () => {
  const desk = new Desk();
  await desk.open();
  desk.writes.push("other");
  desk.pass(LOOK_AWAY_MS - 1);
  await desk.leave();
  assertEquals(await desk.seen(), 2);
  await desk.open();
  desk.writes.push("other");
  desk.pass(LOOK_AWAY_MS);
  await desk.leave();
  assertEquals(await desk.seen(), 2);
  assert(await desk.open() !== null);
});

Deno.test("a board left and opened again at once keeps the save the leaving asked for", async () => {
  const desk = new Desk();
  await desk.open();
  desk.writes.push("other");
  const [, since] = await Promise.all([desk.leave(), desk.open()]);
  assertEquals(since, null);
  assertEquals(await desk.seen(), 2);
});

Deno.test("a sign to leave from a window that never opened the board does nothing", async () => {
  const desk = new Desk();
  assertEquals(await desk.leave(), null);
  await desk.open("main");
  desk.writes.push("other");
  await desk.leave("window-2");
  assertEquals(await desk.seen(), 1);
});

Deno.test("while a list stands no sign moves the mark", async () => {
  const desk = new Desk();
  const since = await desk.listed(3);
  desk.asked.length = 0;
  desk.pass(LOOK_SAVE_MS);
  assertEquals(await desk.input(), since);
  desk.pass(LOOK_AWAY_MS);
  assertEquals(await desk.input(), since);
  await desk.leave();
  desk.writes.push("other");
  desk.marks = desk.start();
  assertEquals(await desk.open(), since);
  assertEquals(desk.asked, []);
  assertEquals(desk.newsSince(since), 4);
});

Deno.test("clearing starts again from now and is one write", async () => {
  const desk = new Desk();
  await desk.listed(3);
  desk.asked.length = 0;
  assertEquals(await desk.marks.clear(VAULT, BOARD, desk.point()), null);
  assertEquals(desk.asked, ["set"]);
  desk.marks = desk.start();
  assertEquals(await desk.open(), null);
});

Deno.test("a change made after the list was read stays listed when it is cleared", async () => {
  const desk = new Desk();
  await desk.listed(3);
  const read = desk.point();
  desk.writes.push("other");
  assertEquals(await desk.marks.clear(VAULT, BOARD, read), read);
  assertEquals(await desk.kept(), { point: read, standing: true });
});

Deno.test("a change made while the board is compared comes after the mark", async () => {
  const desk = new Desk();
  await desk.open();
  await desk.leave();
  desk.writes.push("sam");
  // It lands once the count has been taken, so this look can't list it.
  desk.whileComparing = () => {
    desk.whileComparing = () => {};
    queueMicrotask(() => desk.writes.push("other"));
  };
  assertEquals(await desk.open(), null);
  assertEquals(desk.writes.length, 3);
  assertEquals(await desk.seen(), 2);
});

Deno.test("one clearing can be taken back until the board is closed", async () => {
  const desk = new Desk();
  const since = await desk.listed(2);
  await desk.marks.clear(VAULT, BOARD, desk.point());
  // A second window that clears the same list does not take the first clearing's place.
  await desk.marks.clear(VAULT, BOARD, desk.point());
  assertEquals(await desk.marks.restore(VAULT, BOARD), since);
  assertEquals(await desk.kept(), { point: since, standing: true });
  await desk.marks.clear(VAULT, BOARD, desk.point());
  await desk.leave();
  await desk.open();
  assertEquals(await desk.marks.restore(VAULT, BOARD), null);
});

Deno.test("with nothing cleared there is nothing to take back or to clear", async () => {
  const desk = new Desk();
  await desk.open();
  const mark = await desk.kept();
  assertEquals(await desk.marks.restore(VAULT, BOARD), null);
  assertEquals(await desk.marks.clear(VAULT, BOARD, desk.point()), null);
  assertEquals(await desk.kept(), mark);
});

Deno.test("a clock set back counts as time away, a sleep the steady clock missed does too", async () => {
  const back = new Desk();
  await back.open();
  back.writes.push("other");
  back.wall -= 60 * MINUTE;
  back.steady += 1_000;
  assert(await back.input() !== null, "the clock went back an hour");
  const slept = new Desk();
  await slept.open();
  slept.writes.push("other");
  slept.wall += LOOK_AWAY_MS;
  assert(await slept.input() !== null, "only the wall clock ran");
  const stopped = new Desk();
  await stopped.open();
  stopped.writes.push("other");
  stopped.steady += LOOK_AWAY_MS;
  assert(await stopped.input() !== null, "only the steady clock ran");
});

Deno.test("a mark that can't be read from the disk is never replaced", async () => {
  const desk = new Desk();
  await desk.open();
  await desk.leave();
  const mark = await desk.kept();
  desk.writes.push("other");
  desk.fail.get = new IOError();
  assertEquals(await desk.open(), null);
  await desk.leave();
  assertEquals(await desk.kept(), mark);
  delete desk.fail.get;
  assert(await desk.open() !== null, "the next sign reads it");
});

Deno.test("a mark that can't be saved stays older, and the next sign tries again", async () => {
  const desk = new Desk();
  await desk.open();
  desk.writes.push("other");
  desk.fail.set = new IOError();
  desk.pass(LOOK_SAVE_MS);
  assertEquals(await desk.input(), null);
  assertEquals(await desk.seen(), 1);
  delete desk.fail.set;
  await desk.input();
  assertEquals(await desk.seen(), 2);
});

Deno.test("a comparison that fails leaves the person away until one succeeds", async () => {
  for (const port of ["heads", "changed", "set"] as const) {
    const desk = new Desk();
    await desk.open();
    const left = desk.point();
    await desk.leave();
    desk.writes.push("other");
    desk.fail[port] = new IOError();
    await desk.open();
    desk.pass(LOOK_SAVE_MS);
    await desk.input();
    await desk.leave();
    assertEquals(await desk.kept(), { point: left, standing: false }, port);
    delete desk.fail[port];
    assertEquals(await desk.open(), left, port);
  }
});

Deno.test("a clearing that fails says so and the list stays", async () => {
  const desk = new Desk();
  const since = await desk.listed(2);
  desk.fail.set = new IOError();
  await assertRejects(() => desk.marks.clear(VAULT, BOARD, desk.point()), IOError);
  delete desk.fail.set;
  assertEquals(await desk.kept(), { point: since, standing: true });
  assertEquals(await desk.marks.restore(VAULT, BOARD), since);
  assertEquals(await desk.input(), since);
});

Deno.test("a hidden window that draws pictures is nobody looking", async () => {
  const desk = new Desk();
  const inputs = { board: BOARD, sign: "open", point: desk.point() };
  for (const name of LOOK_COMMANDS) {
    assertEquals(await runLookCommand(desk.marks, name, inputs, VAULT, "render-1"), {
      since: null,
    });
  }
  assertEquals(desk.asked, []);
});

Deno.test("changes nobody can be named for keep a list standing, and clearing ends it", async () => {
  const desk = new Desk();
  await desk.open();
  const from = desk.point();
  await desk.leave();
  desk.writes.push("sam");
  desk.unplaced = 1;
  assertEquals(await desk.open(), from);
  assertEquals(await desk.marks.clear(VAULT, BOARD, desk.point()), null);
  assertEquals(await desk.input(), null);
});

Deno.test("clearing at a point the board doesn't hold is refused and the list stays", async () => {
  const desk = new Desk();
  const since = await desk.listed(2);
  desk.fail.changed = pointNotHeld("unknown");
  const stranger = { heads: ["9@9"], at: 0 };
  const refused = await assertRejects(() => desk.marks.clear(VAULT, BOARD, stranger));
  assert(isNotoriousError(refused, "core.point-not-held"), String(refused));
  assertEquals(await desk.kept(), { point: since, standing: true });
  assertEquals(await desk.input(), since);
});

Deno.test("a mark older than the kept history lists, one the board lost starts again", async () => {
  const desk = new Desk();
  await desk.open();
  const left = desk.point();
  await desk.leave();
  desk.writes.push("other");
  desk.fail.changed = pointNotHeld("older");
  assertEquals(await desk.open(), left);
  // The board's present point clears it, since no page of rows can be read from an older one.
  assertEquals(await desk.marks.clear(VAULT, BOARD, desk.point()), null);
  await desk.leave();
  desk.writes.push("other");
  desk.fail.changed = pointNotHeld("unknown");
  assertEquals(await desk.open(), null);
  assertEquals(await desk.seen(), 3);
});

Deno.test("a board that is not loaded keeps its mark and is compared once it is", async () => {
  const desk = new Desk();
  await desk.open();
  await desk.leave();
  desk.writes.push("other");
  desk.loaded = false;
  assertEquals(await desk.open(), null);
  assertEquals(await desk.seen(), 1);
  desk.loaded = true;
  assert(await desk.input() !== null);
});

Deno.test("a deleted board loses its mark, and nothing under way writes it back", async () => {
  const desk = new Desk();
  await desk.open();
  desk.writes.push("sam");
  desk.pass(LOOK_SAVE_MS);
  const saving = desk.input();
  desk.held = false;
  await desk.marks.forgetBoards(VAULT, [BOARD]);
  await saving;
  await desk.leave();
  assertEquals(await desk.input(), null);
  assertEquals(await desk.state.getSetting(KEY), null);
  // Put back, it is a board never opened here.
  desk.held = true;
  desk.writes.push("other");
  assertEquals(await desk.open(), null);
});

Deno.test("a forgotten vault loses its marks and no other vault does", async () => {
  const desk = new Desk();
  const other = lookKey(`${VAULT}2`, BOARD);
  await desk.open();
  await desk.state.setSetting(other, "kept");
  await desk.marks.forgetVault(VAULT);
  assertEquals(await desk.state.getSetting(KEY) ?? null, null);
  assertEquals(await desk.state.getSetting(other), "kept");
});

Deno.test("letting a vault go waits for what was asked of its marks", async () => {
  const desk = new Desk();
  await desk.open();
  desk.writes.push("other");
  void desk.leave();
  await desk.marks.settle(VAULT);
  assertEquals(await desk.seen(), 2);
});

Deno.test("a damaged mark reads as none", () => {
  const point = { heads: ["1@1"], at: 1 };
  const good = JSON.stringify({ point, standing: false });
  assertEquals(readLookMark(good), { point, standing: false });
  const damaged: unknown[] = [
    // Nothing kept, another type, or text that is not the JSON of a mark.
    undefined,
    null,
    7,
    true,
    "",
    "{",
    "null",
    "[]",
    `[${good}]`,
    good.slice(0, -1),
    good + " ".repeat(MAX_LOOK_MARK_LENGTH),
    // A mark with a part missing, or a part no board could have given.
    JSON.stringify({ point }),
    JSON.stringify({ point, standing: "yes" }),
    JSON.stringify({ point: { heads: [], at: 1 }, standing: false }),
    JSON.stringify({ point: { heads: ["1@1", "2@1"], at: 1 }, standing: false }),
    JSON.stringify({ point: { heads: ["01@1"], at: 1 }, standing: false }),
    JSON.stringify({ point: { heads: ["1@1"], at: -1 }, standing: false }),
    ...PROTOTYPE_WORDS,
    ...PROTOTYPE_WORDS.map((word) => JSON.stringify({ [word]: { point, standing: true } })),
  ];
  for (const value of damaged) assertEquals(readLookMark(value), null, String(value).slice(0, 80));
});

Deno.test("a mark of many devices is kept whole, and one too long is refused, not cut", () => {
  const heads = (count: number) =>
    Array.from({ length: count }, (_, writer) => `2147483647@${(2n ** 64n - 1n) - BigInt(writer)}`);
  const mark = { point: { heads: heads(1_700), at: Number.MAX_SAFE_INTEGER }, standing: false };
  assertEquals(readLookMark(writeLookMark(mark)), mark);
  assertThrows(
    () => writeLookMark({ ...mark, point: { heads: heads(2_000), at: 1 } }),
    LimitExceededError,
  );
});
