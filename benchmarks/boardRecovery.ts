/**
 * @module
 * A board's recovery after its board worker fails, measured where its budget holds (#1445,
 * ADR-0032): a page follows a loaded 1,000-block board through the page bridge, the person's
 * last notes are told done and more are still on their way when the board worker hosting it
 * fails as its own failure would. The supervisor starts it again after its backoff and the board
 * reloads from the vault worker; the time is taken from the failure until the page, told
 * `board.reloaded`, has followed the board again, its view holds every note told done, and the
 * board has taken a new write and sent it to the page. Each sample is a first failure on a core
 * of its own, as a person meets it. `benchmarks/core.ts` runs it and holds the slowest sample to
 * `core.board-recovery.1k-blocks` in `benchmarks/budgets.json`.
 *
 * ```mermaid
 * flowchart LR
 *   FAIL["Board worker fails"] --> WAIT["Supervisor waits 100 ms"] --> START["A fresh worker starts"]
 *   START --> RELOADED["Page told board.reloaded"] --> FOLLOW["Page follows the board again"]
 *   FOLLOW --> HELD["Its snapshot holds every note told done"] --> WRITE["A new write reaches the page"]
 * ```
 */
import { join } from "@std/path";
import type { CommandCall, CoreEvent } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { ArgumentOutOfRangeError, InvalidOperationError } from "@notorious/validation/errors";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, PageBridge } from "@notorious/core";
import { boardOf, cursorNow, patchOf, scanEvents } from "@notorious/core/testing";
import { removeFolder } from "./coreRestart.ts";

/**
 * How many recoveries are measured, each on a core of its own.
 */
export const RECOVERIES = 5;

/**
 * The most recoveries one call measures: each starts a core and fills its board, a few seconds,
 * so a typo never runs the benchmark for hours.
 */
export const MAX_RECOVERIES = 20;

/**
 * The blocks on the board that fails: the size core.md's target names.
 */
export const BOARD_BLOCKS = 1_000;

/**
 * The most blocks a recovery's board is filled with.
 */
export const MAX_BOARD_BLOCKS = 10_000;

/**
 * How many notes are written and told done, one at a time, just before the failure: changes the
 * vault worker keeps in its crash journal and memory, not yet saved in a chunk.
 */
const TOLD_DONE = 20;

/**
 * How many notes are still on their way to the board when it fails: each is either told done,
 * and then must be on the board, or refused by name.
 */
const IN_FLIGHT = 10;

/**
 * The note `id`, placed after the board's other blocks.
 */
function noteCall(id: string, index: number): CommandCall {
  const block = {
    id,
    kind: "note",
    x: (index % 40) * 340,
    y: Math.floor(index / 40) * 200,
    w: 320,
    h: 180,
  };
  return { command: "board.block.add", input: { block } };
}

/**
 * Makes a vault in `root` with one board of `blocks` notes, `n0` onward, through the core;
 * answers the board's id.
 */
async function loadedBoard(core: AppCore, root: string, blocks: number): Promise<string> {
  await core.runCommand("app.vault.create", { name: "Benchmark", location: root });
  const project = ownField(
    await core.runCommand("vault.project.create", { name: "Plans" }),
    "created",
  );
  const made = await core.runCommand("vault.board.create", { name: "Large", parent: project });
  const board = ownField(made, "board");
  if (typeof board !== "string") {
    throw new InvalidOperationError({ message: "vault.board.create answered no board" });
  }
  // Runs of a hundred notes, each one change.
  for (let start = 0; start < blocks; start += 100) {
    const calls: CommandCall[] = [];
    for (let index = start; index < Math.min(blocks, start + 100); index++) {
      calls.push(noteCall(`n${index}`, index));
    }
    const result = await core.run(board, calls, null);
    if (!result.ok) {
      throw new InvalidOperationError({
        message: `filling the board was refused: ${result.message}`,
      });
    }
  }
  return board;
}

/**
 * Writes the note `id` through the page bridge as the page does; answers whether the board told
 * the writer it was done. A refusal is an answer too: a write the failed worker held is refused.
 */
async function write(
  bridge: PageBridge,
  board: string,
  id: string,
  index: number,
): Promise<boolean> {
  const reply = await bridge.call("board.run", {
    board,
    commands: [noteCall(id, index)],
    note: null,
  });
  return reply.ok && ownField(reply.value, "ok") === true;
}

/**
 * Follows `topic` on the page bridge, as the page does when it opens a board or is told to read
 * it again; refuses a follow the core refused.
 */
async function follow(bridge: PageBridge, topic: string, id: number): Promise<void> {
  const reply = await bridge.receive({ type: "subscribe", id, topic, after: null });
  if (!reply.ok) {
    throw new InvalidOperationError({
      message: `following ${topic} was refused: ${reply.error.message}`,
    });
  }
}

/**
 * The first event named `name` on `topic` after `cursor`; answers it with the cursor after it.
 */
function eventOn(
  bridge: PageBridge,
  cursor: number,
  topic: string,
  name: string,
  matches: (event: CoreEvent) => boolean = () => true,
): Promise<{ readonly value: CoreEvent; readonly cursor: number }> {
  return scanEvents(
    bridge,
    cursor,
    (event) => event.topic === topic && event.name === name && matches(event) ? event : undefined,
    `${name} on ${topic}`,
  );
}

/**
 * The board after its worker failed, as the page meets it: told it reloaded, followed again,
 * its snapshot holding the board's `blocks` notes and every note in `done` once each, and a new
 * write taken and sent to the page. Refuses a board that lost or doubled a note.
 */
async function usableAgain(
  bridge: PageBridge,
  board: string,
  cursor: number,
  blocks: number,
  done: Promise<readonly string[]>,
): Promise<void> {
  const topic = `board/${board}`;
  const reloaded = await eventOn(bridge, cursor, topic, "board.reloaded");
  await follow(bridge, topic, 2);
  const snapshotEvent = await eventOn(bridge, reloaded.cursor, topic, "board.snapshot");
  const ids = boardOf(snapshotEvent.value.data).blocks.map((block) => block.id);
  const held = new Set(ids);
  const told = await done;
  const lost = told.filter((id) => !held.has(id));
  const expected = blocks + told.length;
  if (lost.length > 0 || held.size !== ids.length || ids.length < expected) {
    throw new InvalidOperationError({
      message: `the board came back with ${ids.length} blocks (${held.size} different), ` +
        `${expected} or more expected, without ${lost.slice(0, 5).join(", ") || "none"}`,
    });
  }
  // A write after the recovery: the board takes it and the page is sent it.
  const before = await cursorNow(bridge);
  if (!(await write(bridge, board, "after", blocks + TOLD_DONE + IN_FLIGHT))) {
    throw new InvalidOperationError({ message: "the board refused a write after it recovered" });
  }
  await eventOn(
    bridge,
    before,
    topic,
    "board.patch",
    (event) => patchOf(event).blocks.some((block) => block.id === "after"),
  );
}

/**
 * The notes of `writes` the board told done, once every one of them has answered.
 */
async function toldDone(writes: readonly { id: string; answer: Promise<boolean> }[]) {
  const answers = await Promise.all(writes.map((entry) => entry.answer));
  return writes.filter((_, index) => answers[index] === true).map((entry) => entry.id);
}

/**
 * One recovery: a fresh core whose board of `blocks` notes the page follows, the board worker
 * hosting it failed with notes told done and notes on their way; answers how many milliseconds
 * passed until the board was usable again with nothing told done lost.
 */
export async function measureRecovery(blocks: number = BOARD_BLOCKS): Promise<number> {
  const root = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "notorious-benchmark-recovery-" }),
  );
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Benchmark",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "app data", "journal"),
  }, () => newId());
  const bridge = new PageBridge(core);
  try {
    const board = await loadedBoard(core, root, blocks);
    await follow(bridge, `board/${board}`, 1);
    const writes: { id: string; answer: Promise<boolean> }[] = [];
    for (let index = 0; index < TOLD_DONE; index++) {
      const id = `d${index}`;
      writes.push({ id, answer: Promise.resolve(await write(bridge, board, id, blocks + index)) });
    }
    // The last notes are sent and not waited for: the worker fails while they are on their way.
    for (let index = 0; index < IN_FLIGHT; index++) {
      const id = `f${index}`;
      writes.push({ id, answer: write(bridge, board, id, blocks + TOLD_DONE + index) });
    }
    const cursor = await cursorNow(bridge);
    const failedAt = performance.now();
    core.failBoardWorkerOf(board);
    await usableAgain(bridge, board, cursor, blocks, toldDone(writes));
    return performance.now() - failedAt;
  } finally {
    bridge.close();
    await core.close();
    await removeFolder(root);
  }
}

/**
 * Measures `times` recoveries of a board of `blocks` notes, one after another; answers each in
 * milliseconds. Refuses a count that is not a whole number from 0 to MAX_RECOVERIES, and a board
 * that is not a whole number of blocks from 0 to MAX_BOARD_BLOCKS.
 */
export async function measureRecoveries(
  times: number = RECOVERIES,
  blocks: number = BOARD_BLOCKS,
): Promise<number[]> {
  if (!Number.isSafeInteger(times) || times < 0 || times > MAX_RECOVERIES) {
    throw new ArgumentOutOfRangeError({
      message: `the recoveries to measure must be a whole number from 0 to ${MAX_RECOVERIES}, ` +
        `not ${times}`,
      context: { argument: "times" },
    });
  }
  if (!Number.isSafeInteger(blocks) || blocks < 0 || blocks > MAX_BOARD_BLOCKS) {
    throw new ArgumentOutOfRangeError({
      message: `the board must hold a whole number of blocks from 0 to ${MAX_BOARD_BLOCKS}, ` +
        `not ${blocks}`,
      context: { argument: "blocks" },
    });
  }
  const samples: number[] = [];
  for (let index = 0; index < times; index++) samples.push(await measureRecovery(blocks));
  return samples;
}
