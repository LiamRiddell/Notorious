/**
 * Replaying a thinned board (replayStart.ts, replayHost.ts; ADR-0064, #352): with an archive
 * that leads to the cut the replay reads every change, the steps before the cut moving the
 * board once an hour; without one, or with one that does not lead there, it starts with the
 * board at the cut. Every frame from the cut on draws the board as it was, as a replay of the
 * whole history does.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { BoardHistoryReader, CrdtDocument } from "@notorious/model";
import {
  ARCHIVE_FORMAT,
  buildArchivePiece,
  encodeArchivePiece,
  type HistoryVersion,
} from "@notorious/vault";
import type { ErrorReply, ReplayArchive, ReplayReply } from "@notorious/protocol";
import { ReplayHost, ReplayIndex, ReplaySession } from "../module.ts";
import { changesBeforeStart, isThinned } from "../src/replayStart.ts";
import { type RandomHistory, randomHistory, viewOf } from "./replayFixture.ts";

const BOARD = "01JB8Q00000000000000000BEN";

/**
 * A history thinned at its first `cut` changes, with the archive piece holding them.
 */
async function thinned(
  history: RandomHistory,
  cut: number,
): Promise<{ state: Uint8Array; archive: ReplayArchive; start: HistoryVersion }> {
  const piece = buildArchivePiece(history.bytes, cut);
  const document = CrdtDocument.create();
  document.import(history.bytes);
  const state = document.exportThinnedSnapshot(piece.to);
  return { state, archive: [await encodeArchivePiece(piece)], start: piece.to };
}

/**
 * A replay session over a thinned board's state and archive, as the history worker builds it.
 */
async function sessionOf(state: Uint8Array, archive: ReplayArchive): Promise<ReplaySession> {
  const reader = BoardHistoryReader.open(state);
  const index = new ReplayIndex();
  for (const change of await changesBeforeStart(reader, archive)) index.add(change);
  while (!reader.done) for (const change of reader.read(50)) index.add(change);
  reader.free();
  return new ReplaySession(BOARD, index);
}

/**
 * The board a full frame at `index` draws, sorted by id as `viewOf` sorts it.
 */
function drawn(session: ReplaySession, index: number) {
  const frame = session.seek({ index }, true);
  const byId = (left: { id: string }, right: { id: string }) => left.id < right.id ? -1 : 1;
  return {
    blocks: [...frame.blocks].sort(byId),
    connectors: [...frame.connectors].sort(byId),
  };
}

Deno.test("thinned replay: with its archive, every change is a step and the cut on reads exactly", async () => {
  const history = randomHistory(300);
  const cut = 220;
  const formatted = [...present(history.states[cut - 1], "the cut").blocks.values()]
    .filter((block) => block.marks !== undefined || block.lines !== undefined);
  assert(formatted.length > 1, "the archive holds formatted text to read back");
  const { state, archive } = await thinned(history, cut);
  const session = await sessionOf(state, archive);
  const whole = await sessionOf(history.bytes, []);
  // One step per change, as for the whole history, so the timeline still lists them all.
  assertEquals(session.index.length, history.states.length);
  assertEquals(
    session.index.entries(0, 1_000, null).map((entry) => [entry.author, entry.note]),
    whole.index.entries(0, 1_000, null).map((entry) => [entry.author, entry.note]),
  );
  for (let index = cut - 1; index < history.states.length; index++) {
    assertEquals(
      drawn(session, index),
      viewOf(present(history.states[index], "state")),
      `point ${index}`,
    );
  }
});

Deno.test("thinned replay: without an archive it starts with the board at the cut", async () => {
  const history = randomHistory(80);
  const cut = 50;
  const { state } = await thinned(history, cut);
  const session = await sessionOf(state, []);
  assertEquals(session.index.length, history.states.length - cut + 1);
  for (let index = 0; index < history.states.length - cut + 1; index++) {
    assertEquals(
      drawn(session, index),
      viewOf(present(history.states[cut - 1 + index], "state")),
      `point ${index}`,
    );
  }
});

Deno.test("thinned replay: an archive that does not lead to the cut is set aside", async () => {
  const history = randomHistory(60);
  const { state, archive } = await thinned(history, 40);
  const other = buildArchivePiece(history.bytes, 20);
  const good = present(archive[0]);
  const damaged = {
    name: good.name,
    bytes: good.bytes.with(3, good.bytes[3] === 0x20 ? 0x21 : 0x20),
  };
  const cases: [string, ReplayArchive][] = [
    ["a piece for another cut", [await encodeArchivePiece(other)]],
    ["damaged bytes", [damaged]],
    ["a newer format", [await encodeArchivePiece({ ...other, format: ARCHIVE_FORMAT + 1 })]],
    ["the right piece twice", [good, good]],
  ];
  for (const [name, files] of cases) {
    const session = await sessionOf(state, files);
    assertEquals(session.index.length, history.states.length - 40 + 1, name);
  }
});

Deno.test("thinned replay: a board that keeps its whole history ignores an archive", async () => {
  const history = randomHistory(30);
  const { archive } = await thinned(history, 10);
  const reader = BoardHistoryReader.open(history.bytes);
  assertEquals(isThinned(reader), false);
  assertEquals(await changesBeforeStart(reader, archive), []);
  reader.free();
});

Deno.test("thinned replay: hostile piece names and versions are refused without harm", async () => {
  const history = randomHistory(20);
  const { state } = await thinned(history, 10);
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const piece = { format: ARCHIVE_FORMAT, from: {}, to: { [word]: 1 }, checkpoints: [] };
      const session = await sessionOf(state, [await encodeArchivePiece(piece)]);
      assertEquals(session.index.length, history.states.length - 10 + 1, word);
    }
  });
});

/**
 * A host whose later work runs when the test drains it, with the archive's hashing let finish.
 */
function asyncHost() {
  const replies: (ReplayReply | ErrorReply)[] = [];
  const queue: (() => void)[] = [];
  const host = new ReplayHost((reply) => replies.push(reply), (work) => queue.push(work));
  const settle = async () => {
    for (let round = 0; round < 50; round++) {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) next();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  return { host, replies, settle };
}

Deno.test("thinned replay: the history worker opens a thinned board with its archive", async () => {
  const history = randomHistory(50);
  const { state, archive } = await thinned(history, 30);
  const { host, replies, settle } = asyncHost();
  host.receive({ type: "replay.open", id: 1, session: "r1", board: BOARD, state, archive }, 1);
  host.receive({ type: "replay.open", id: 2, session: "r2", board: BOARD, state }, 2);
  await settle();
  const opened = replies.filter((reply) => reply.type === "replay.opened");
  // The one without an archive starts at once, so it may open first.
  const counts = new Map(
    opened.map((reply) => reply.type === "replay.opened" ? [reply.id, reply.changes] : [0, 0]),
  );
  assertEquals(counts.get(1), history.states.length);
  assertEquals(counts.get(2), history.states.length - 30 + 1);
  assertEquals(counts.size, 2);
});

Deno.test("thinned replay: closing a thinned replay while its archive is checked answers both", async () => {
  const history = randomHistory(40);
  const { state, archive } = await thinned(history, 20);
  const { host, replies, settle } = asyncHost();
  host.receive({ type: "replay.open", id: 1, session: "r1", board: BOARD, state, archive }, 1);
  host.receive({ type: "replay.close", id: 2, session: "r1" }, 2);
  // Opened again under the same name at once: the first opening never disturbs the second.
  host.receive({ type: "replay.open", id: 3, session: "r1", board: BOARD, state, archive }, 3);
  await settle();
  const answers = replies.map((reply) => [reply.type, reply.id]);
  assertEquals(answers[0], ["replay.closed", 2]);
  // Both openings check their archive at once, so either may answer first.
  assertEquals(answers.slice(1).sort((left, right) => Number(left[1]) - Number(right[1])), [
    ["error", 1],
    ["replay.opened", 3],
  ]);
  assert(host.size === 1);
});

Deno.test("thinned replay: an archive of the wrong shape is refused by name", () => {
  const history = randomHistory(10);
  const { host, replies } = asyncHost();
  const bad: unknown[] = [
    [{ name: "not-a-hash.hist", bytes: new Uint8Array([1]) }],
    [{ name: `${"a".repeat(64)}.hist`, bytes: new Uint8Array(0) }],
    [{ name: `${"a".repeat(64)}.hist`, bytes: "text" }],
    "not a list",
  ];
  for (const [position, archive] of bad.entries()) {
    host.receive(
      {
        type: "replay.open",
        id: position + 1,
        session: "r1",
        board: BOARD,
        state: history.bytes,
        archive,
      },
      position + 1,
    );
  }
  assertEquals(replies.map((reply) => reply.type), ["error", "error", "error", "error"]);
  assertEquals(host.size, 0);
});
