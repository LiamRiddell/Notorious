/**
 * Thinning a board's history in compaction (thinning.ts, compaction.ts, ADR-0064, #352): the
 * cut is the longest prefix older than the vault's retention setting that every writer builds
 * on, the dropped changes are archived as hourly checkpoints before the thinned snapshot is
 * written, devices agree byte for byte, a stopped run loses nothing, and a chunk built on
 * history thinned away is kept and named.
 */
import { newBoard } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  at,
  DAY,
  filesIn,
  HOUR,
  noteAt,
  oldBoard,
  REPLICA_A,
  REPLICA_B,
  REPLICA_C,
  START,
  syncFolder,
  withVaults,
} from "./historyKit.ts";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  present,
  PROTOTYPE_WORDS,
  removeWithRetry,
} from "#test-kit";
import { Board, CrdtDocument, type HistorySpan, historySpans } from "@notorious/model";
import {
  archivedChanges,
  archiveFilesTo,
  AWAY_GRACE_DAYS,
  AWAY_GRACE_MS,
  boardFolder,
  chooseCut,
  compactDocument,
  decodeArchivePiece,
  listSnapshots,
  newId,
  openBoard,
  retentionMs,
  THIN_AT_MOST_EVERY_MS,
  thinHistory,
  thinningFor,
  VaultService,
  writerLimits,
  writeSeen,
} from "../module.ts";

/**
 * A change span by peer 1 at `time`.
 */
function span(counter: number, time: number, length = 1): HistorySpan {
  return { peer: "1", counter, length, time };
}

Deno.test("thinning: a retention choice is kept for its days, forever never thinned", () => {
  assertEquals(retentionMs("7d"), 7 * DAY);
  assertEquals(retentionMs("30d"), 30 * DAY);
  assertEquals(retentionMs("90d"), 90 * DAY);
  assertEquals(retentionMs("forever"), null);
});

Deno.test("thinning: the cut is every change older than the latest less the setting, by the hour", () => {
  const latest = 40 * DAY;
  const threshold = latest - 7 * DAY;
  const order = [
    span(0, HOUR),
    span(1, threshold - HOUR),
    span(2, threshold - 1),
    span(3, threshold),
    span(4, latest),
  ];
  assertEquals(chooseCut(order, 0, 7 * DAY, []), 3);
  // The threshold is rounded down to the hour: a latest change mid-hour cuts at the hour.
  assertEquals(chooseCut([...order.slice(0, 4), span(4, latest + HOUR / 2)], 0, 7 * DAY, []), 3);
  // A change newer than the threshold ends the prefix, even with older ones after it.
  assertEquals(
    chooseCut([span(0, HOUR), span(1, latest), span(2, HOUR), span(3, latest)], 0, 7 * DAY, []),
    1,
  );
  // Forever, no changes, and nothing old enough: nothing.
  assertEquals(chooseCut(order, 0, null, []), 0);
  assertEquals(chooseCut([], 0, 7 * DAY, []), 0);
  assertEquals(chooseCut([span(0, latest), span(1, latest)], 0, 7 * DAY, []), 0);
});

Deno.test("thinning: a cut less than a day past the last one waits", () => {
  const latest = 40 * DAY;
  const threshold = latest - 7 * DAY;
  const order = [span(5, threshold - 2 * HOUR), span(6, latest)];
  // The board's start holds changes up to just under a day before the threshold.
  assertEquals(chooseCut(order, threshold - THIN_AT_MOST_EVERY_MS + 1, 7 * DAY, []), 0);
  assertEquals(chooseCut(order, threshold - THIN_AT_MOST_EVERY_MS, 7 * DAY, []), 1);
});

Deno.test("thinning: every writer holds the cut before what its last chunk does not build on", () => {
  const order = [span(0, HOUR, 2), span(2, 2 * HOUR, 3), span(5, 3 * HOUR), span(6, 40 * DAY)];
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ "1": 6 }]), 3);
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ "1": 5 }]), 2);
  // A change is held only when the writer builds on all of it.
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ "1": 4 }]), 1);
  // The writer that saw least decides; one that saw nothing holds it at nothing.
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ "1": 99 }, { "1": 2 }]), 1);
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ "1": 99 }, {}]), 0);
  // A writer that never saw this peer holds every one of its changes back.
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ "2": 99 }]), 0);
});

Deno.test("thinning: a hold lets go once its device is away past the retention and the grace", () => {
  assertEquals(AWAY_GRACE_DAYS, 90);
  assertEquals(AWAY_GRACE_MS, 90 * DAY);
  const latest = 200 * DAY;
  // A writer last built on the first change (made at hour one); the rest is far older than
  // the retention and the grace (97 days) before the latest change.
  const order = [span(0, HOUR), span(1, 2 * HOUR), span(2, 3 * HOUR), span(3, latest)];
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ "1": 1 }]), 3);
  // The same writer is held for ever when its hold does not expire (an unreadable chunk).
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ limit: { "1": 1 }, expires: false }]), 1);
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ limit: { "1": 1 }, expires: true }]), 3);
  // A version of nothing never lets go, as an unreadable chunk does not.
  assertEquals(chooseCut(order, 0, 7 * DAY, [{}]), 0);
});

Deno.test("thinning: a hold built on a change inside the grace still holds the cut", () => {
  const latest = 200 * DAY;
  // The writer's newest change is 95 days before the latest: past the retention, inside the grace.
  const inside = latest - 95 * DAY;
  const order = [span(0, HOUR), span(1, inside), span(2, inside + HOUR), span(3, latest)];
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ "1": 2 }]), 2);
  // One day further back, at 98 days, it is away past the retention and the grace and lets go.
  const past = latest - 98 * DAY;
  const older = [span(0, HOUR), span(1, past), span(2, past + HOUR), span(3, latest)];
  assertEquals(chooseCut(older, 0, 7 * DAY, [{ "1": 2 }]), 3);
  // One writer that lets go does not release another that is held.
  assertEquals(chooseCut(older, 0, 7 * DAY, [{ "1": 1 }, { "1": 3 }]), 3);
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ "1": 1 }, { "1": 2 }]), 2);
  // A grace of nothing lets go of every hold older than the retention, a longer one holds more.
  assertEquals(chooseCut(order, 0, 7 * DAY, [{ "1": 1 }], 0), 3);
  assertEquals(chooseCut(older, 0, 7 * DAY, [{ "1": 2 }], 120 * DAY), 2);
});

Deno.test("thinning: hostile times, settings and writer versions never cut more than they should", async () => {
  const order = [span(0, HOUR), span(1, 40 * DAY)];
  await expectPrototypeUntouched(() => {
    for (const retention of [Number.NaN, -DAY, 0, Number.NEGATIVE_INFINITY]) {
      assertEquals(chooseCut(order, 0, retention, []), 0, String(retention));
    }
    // A time that is not a real time is never older than the threshold.
    for (const time of [Number.NaN, Number.POSITIVE_INFINITY]) {
      assertEquals(chooseCut([span(0, time), ...order], 0, 7 * DAY, []), 0, String(time));
    }
    assertEquals(chooseCut(order, Number.NaN, 7 * DAY, []), 1);
    // A writer version naming prototype words holds nothing of a peer it does not name.
    for (const word of PROTOTYPE_WORDS) {
      const writer = JSON.parse(`{"${word}": 99}`);
      assertEquals(chooseCut(order, 0, 7 * DAY, [writer]), 0, word);
      const peer = { ...span(0, HOUR), peer: word };
      assertEquals(chooseCut([peer, span(1, 40 * DAY)], 0, 7 * DAY, [{ "1": 9 }]), 0, word);
    }
  });
  // A long history is cut in one pass.
  const long = Array.from({ length: 100_000 }, (_, index) => span(index, index * 60_000));
  const started = performance.now();
  assertEquals(chooseCut([...long, span(100_000, 400 * DAY)], 0, 7 * DAY, []), 100_000);
  assertFasterThan(performance.now() - started, 500, "the time limit");
});

Deno.test("thinning: a board's old changes go to a piece of hourly checkpoints, the board whole", async () => {
  await withVaults(1, async ([storage]) => {
    const { board, store } = await oldBoard(present(storage), 5);
    const state = store.document.exportSnapshot();
    const thinned = present(thinHistory(state, 7 * DAY, []));
    // The piece runs from the empty board to where the thinned snapshot starts.
    const reopened = CrdtDocument.create();
    reopened.import(thinned.state);
    assertEquals(thinned.piece.from, {});
    assertEquals(thinned.piece.to, reopened.historyStart());
    // One checkpoint an hour: the board's creation, then each hourly note, every message kept.
    assertEquals(thinned.piece.checkpoints.map((checkpoint) => checkpoint.hour), [
      START,
      ...[1, 2, 3, 4, 5].map((hour) => START + hour * HOUR),
    ]);
    const messages = thinned.piece.checkpoints.flatMap((checkpoint) =>
      checkpoint.changes.map((change) => change.message)
    );
    assertEquals(messages, ["board.created", "add h1", "add h2", "add h3", "add h4", "add h5"]);
    // The board itself is unchanged, and only the recent change is kept one by one.
    assertEquals(Board.open(reopened).blocks(), board.blocks());
    assertEquals(historySpans(reopened).order.length, 1);
    // Forever, or nothing old enough, thins nothing.
    assertEquals(thinHistory(state, null, []), null);
    assertEquals(thinHistory(state, 60 * DAY, []), null);
  });
});

Deno.test("thinning: a board thinned twice chains its pieces, the second from the first's end", async () => {
  await withVaults(1, async ([storage]) => {
    const { board, store } = await oldBoard(present(storage), 3);
    const first = present(thinHistory(store.document.exportSnapshot(), 7 * DAY, []));
    // Ten days on, the note that was recent is old too.
    const document = CrdtDocument.create();
    document.import(first.state);
    const later = Board.open(document);
    await at(START + 50 * DAY, () => {
      later.addBlock({ id: "later", kind: "note", x: 0, y: 0, w: 1, h: 1 });
      later.commit("add later");
    });
    const second = present(thinHistory(document.exportSnapshot(), 7 * DAY, []));
    assertEquals(second.piece.from, first.piece.to);
    assertEquals(second.piece.checkpoints.map((checkpoint) => checkpoint.hour), [START + 40 * DAY]);
    // Thinning again at once finds nothing new to thin.
    assertEquals(thinHistory(second.state, 7 * DAY, []), null);
    assert(board.blocks().size + 1 === later.blocks().size);
  });
});

Deno.test("thinning: compaction archives first, then writes the thinned snapshot, and replay reads both", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, board, store } = await oldBoard(present(storage), 4);
    const result = await compactDocument(store, 32, "7d");
    assert(result.written !== null);
    // One piece, and the snapshot is thinned and chosen first.
    const pieces = filesIn(present(root), `${boardFolder(id)}/history`);
    assertEquals(pieces.length, 1);
    const snapshots = await listSnapshots(present(storage), boardFolder(id));
    assertEquals(snapshots.map((snapshot) => snapshot.thinned), [true]);
    // Opened afresh, the board is whole and starts at the cut; replay reaches back through it.
    const opened = await openBoard(present(storage), id, REPLICA_A);
    assertEquals(opened.board.blocks(), board.blocks());
    const start = opened.store.document.historyStart();
    assert(Object.keys(start).length > 0);
    const archive = await archiveFilesTo(present(storage), boardFolder(id), start);
    assertEquals(archive.map((file) => file.name), pieces);
    assertEquals((await archivedChanges(archive, start))?.length, 5);
    // The next run removes the chunks the thinned snapshot holds; a third finds nothing to do.
    const second = await compactDocument(opened.store, 32, "7d");
    assertEquals([second.written, second.removedChunks], [null, 5]);
    const again = await openBoard(present(storage), id, REPLICA_A);
    assertEquals(await compactDocument(again.store, 32, "7d"), {
      written: null,
      removedChunks: 0,
      removedSnapshots: 0,
      folded: null,
      removedPieces: 0,
    });
    assertEquals(filesIn(present(root), `${boardFolder(id)}/history`), pieces);
  });
});

Deno.test("thinning: forever, or a document that is not a board, is never thinned", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store } = await oldBoard(present(storage), 2);
    assertEquals(await thinningFor(store, "forever"), null);
    assertEquals(await thinningFor(store, null), null);
    assert((await compactDocument(store, 1, "forever")).written !== null);
    assertEquals(filesIn(present(root), `${boardFolder(id)}/history`), []);
    const snapshots = await listSnapshots(present(storage), boardFolder(id));
    assertEquals(snapshots.map((snapshot) => snapshot.thinned), [false]);
    // The vault's tree keeps its history whatever the setting.
    const treeVault = join(present(root), "..", "tree-vault");
    const vault = await VaultService.start(treeVault, REPLICA_A, true);
    await vault.close();
    assertEquals(filesIn(treeVault, "tree/history"), []);
  });
});

Deno.test("thinning: two devices with the same chunks write the same piece and snapshot", async () => {
  await withVaults(2, async ([deviceA, deviceB], [rootA, rootB]) => {
    const { id, store } = await oldBoard(present(deviceA), 3);
    await syncFolder(present(rootA), present(rootB), boardFolder(id));
    const onB = await openBoard(present(deviceB), id, REPLICA_B);
    const written = [
      present((await compactDocument(store, 32, "7d")).written),
      present((await compactDocument(onB.store, 32, "7d")).written),
    ];
    assertEquals(written[0], written[1]);
    const piecesA = filesIn(present(rootA), `${boardFolder(id)}/history`);
    assertEquals(piecesA, filesIn(present(rootB), `${boardFolder(id)}/history`));
    const name = present(piecesA[0]);
    assertEquals(
      await Deno.readFile(join(present(rootA), boardFolder(id), "history", name)),
      await Deno.readFile(join(present(rootB), boardFolder(id), "history", name)),
    );
  });
});

Deno.test("thinning: two devices that edit a thinned board write the same snapshot next time", async () => {
  await withVaults(2, async ([deviceA, deviceB], [rootA, rootB]) => {
    const { id, store } = await oldBoard(present(deviceA), 3);
    await compactDocument(store, 32, "7d");
    await syncFolder(present(rootA), present(rootB), boardFolder(id));
    // Both devices open the thinned board and edit it; each then sees the other's edit.
    const onA = await openBoard(present(deviceA), id, REPLICA_A);
    const onB = await openBoard(present(deviceB), id, REPLICA_B);
    await noteAt(onA.store, onA.board, "a1", START + 40 * DAY + HOUR);
    await noteAt(onB.store, onB.board, "b1", START + 40 * DAY + 2 * HOUR);
    await syncFolder(present(rootA), present(rootB), boardFolder(id));
    await syncFolder(present(rootB), present(rootA), boardFolder(id));
    const againA = await openBoard(present(deviceA), id, REPLICA_A);
    const againB = await openBoard(present(deviceB), id, REPLICA_B);
    const written = [
      present((await compactDocument(againA.store, 1, "7d")).written),
      present((await compactDocument(againB.store, 1, "7d")).written),
    ];
    assertEquals(written[0], written[1]);
    assertEquals(
      await Deno.readFile(join(present(rootA), present(written[0]))),
      await Deno.readFile(join(present(rootB), present(written[1]))),
    );
    const reopened = await openBoard(present(deviceB), id, REPLICA_B);
    assert(reopened.board.blocks().has("a1") && reopened.board.blocks().has("b1"));
  });
});

Deno.test("thinning: a run stopped after the piece loses nothing, and the next one finishes", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, board, store } = await oldBoard(present(storage), 3);
    // The piece is written and the run stops before the snapshot.
    const thin = present(await thinningFor(store, "7d"));
    assert((await thin(store.document.exportSnapshot())) !== null);
    const piece = filesIn(present(root), `${boardFolder(id)}/history`);
    assertEquals(piece.length, 1);
    assertEquals(filesIn(present(root), `${boardFolder(id)}/snapshots`), []);
    const opened = await openBoard(present(storage), id, REPLICA_A);
    assertEquals(opened.board.blocks(), board.blocks());
    assertEquals(opened.store.document.historyStart(), {});
    // The next run writes the same piece, so one file, and the thinned snapshot.
    assert((await compactDocument(opened.store, 32, "7d")).written !== null);
    assertEquals(filesIn(present(root), `${boardFolder(id)}/history`), piece);
  });
});

Deno.test("thinning: a device that wrote holds the cut back, so its next edits still merge", async () => {
  await withVaults(2, async ([deviceA, deviceB], [rootA, rootB]) => {
    // Device B copies the board after two hours of notes and adds one of its own.
    const { id, board, store } = await oldBoard(present(deviceA), 2, false);
    await syncFolder(present(rootA), present(rootB), boardFolder(id));
    const onB = await openBoard(present(deviceB), id, REPLICA_B);
    await noteAt(onB.store, onB.board, "b1", START + 3 * HOUR);
    await syncFolder(present(rootB), present(rootA), boardFolder(id));
    // Device A, not having seen B's note, adds more and compacts weeks later.
    for (let hour = 4; hour <= 6; hour++) {
      await noteAt(store, board, `a${hour}`, START + hour * DAY);
    }
    await noteAt(store, board, "recent", START + 40 * DAY);
    const opened = await openBoard(present(deviceA), id, REPLICA_A);
    const limits = await writerLimits(opened.store);
    assertEquals(limits.length, 2);
    await compactDocument(opened.store, 32, "7d");
    // The cut stops at what B's chunk built on: the board and its first two notes.
    const names = filesIn(present(rootA), `${boardFolder(id)}/history`);
    const bytes = await Deno.readFile(
      join(present(rootA), boardFolder(id), "history", present(names[0])),
    );
    const piece = await decodeArchivePiece(bytes, present(names[0]));
    assertEquals(piece.checkpoints.length, 3);
    // B's next edit, made on what it saw, merges on A.
    await noteAt(onB.store, onB.board, "b2", START + 41 * DAY);
    await syncFolder(present(rootB), present(rootA), boardFolder(id));
    const merged = await openBoard(present(deviceA), id, REPLICA_A);
    assert(merged.board.blocks().has("b2"));
    assert(merged.board.blocks().has("a6"));
    assertEquals(merged.store.skipped, []);
  });
});

Deno.test("thinning: a chunk built on history thinned away is kept and named, never dropped", async () => {
  await withVaults(2, async ([deviceA, deviceC], [rootA, rootC]) => {
    // Device C copies the board early and never writes until long after the thinning.
    const { id, board, store } = await oldBoard(present(deviceA), 1, false);
    await syncFolder(present(rootA), present(rootC), boardFolder(id));
    await noteAt(store, board, "h2", START + 2 * HOUR);
    await noteAt(store, board, "recent", START + 40 * DAY);
    const opened = await openBoard(present(deviceA), id, REPLICA_A);
    await compactDocument(opened.store, 32, "7d");
    const onC = await openBoard(present(deviceC), id, REPLICA_C);
    await noteAt(onC.store, onC.board, "late", START + 41 * DAY);
    await syncFolder(present(rootC), present(rootA), boardFolder(id));
    // A opens the board whole, without C's note, and names C's chunk in its health.
    const reopened = await openBoard(present(deviceA), id, REPLICA_A);
    assert(!reopened.board.blocks().has("late"));
    assert(reopened.board.blocks().has("recent"));
    const chunk = `${boardFolder(id)}/changes/${REPLICA_C}/000001.chg`;
    assertEquals(reopened.store.skipped, [{ path: chunk, problem: "history_trimmed" }]);
    assertEquals(filesIn(present(rootA), `${boardFolder(id)}/changes/${REPLICA_C}`), [
      "000001.chg",
    ]);
  });
});

/**
 * A board made on device A with one note, copied to device C, which reads it, leaves a seen mark
 * and never writes. A then adds more notes, the last one `lastNoteAt` after the start, and
 * compacts under a retention of seven days. `run` is handed the board's id, both vault folders and
 * the number of checkpoints in the first archive piece.
 */
async function compactWithAReader(
  lastNoteAt: number,
  run: (
    parts: { id: string; rootA: string; rootC: string; checkpoints: number },
  ) => void | Promise<void>,
): Promise<void> {
  await withVaults(2, async ([deviceA, deviceC], [rootA, rootC]) => {
    const { id, board, store } = await oldBoard(present(deviceA), 1, false);
    await syncFolder(present(rootA), present(rootC), boardFolder(id));
    const onC = await openBoard(present(deviceC), id, REPLICA_C);
    assert(await onC.store.markSeen());
    await syncFolder(present(rootC), present(rootA), boardFolder(id));
    await noteAt(store, board, "h2", START + 2 * HOUR);
    await noteAt(store, board, "h3", START + 3 * HOUR);
    await noteAt(store, board, "recent", START + lastNoteAt);
    const opened = await openBoard(present(deviceA), id, REPLICA_A);
    await compactDocument(opened.store, 32, "7d");
    const names = filesIn(present(rootA), `${boardFolder(id)}/history`);
    const piece = await decodeArchivePiece(
      await Deno.readFile(join(present(rootA), boardFolder(id), "history", present(names[0]))),
      present(names[0]),
    );
    await run({
      id,
      rootA: present(rootA),
      rootC: present(rootC),
      checkpoints: piece.checkpoints.length,
    });
  });
}

Deno.test("thinning: a device that only reads holds the cut with its seen mark", async () => {
  await compactWithAReader(40 * DAY, ({ checkpoints }) => {
    // The cut stops at what the reader saw: the board and its first note.
    assertEquals(checkpoints, 2);
  });
});

Deno.test("thinning: a reader's edit made within the grace still merges after the thinning", async () => {
  await withVaults(2, async ([deviceA, deviceC], [rootA, rootC]) => {
    const { id, board, store } = await oldBoard(present(deviceA), 1, false);
    await syncFolder(present(rootA), present(rootC), boardFolder(id));
    const onC = await openBoard(present(deviceC), id, REPLICA_C);
    assert(await onC.store.markSeen());
    await syncFolder(present(rootC), present(rootA), boardFolder(id));
    await noteAt(store, board, "h2", START + 2 * HOUR);
    await noteAt(store, board, "recent", START + 40 * DAY);
    await compactDocument((await openBoard(present(deviceA), id, REPLICA_A)).store, 32, "7d");
    // C was away 40 days, inside the retention and the grace: its edit builds on kept history.
    await noteAt(onC.store, onC.board, "late", START + 41 * DAY);
    await syncFolder(present(rootC), present(rootA), boardFolder(id));
    const merged = await openBoard(present(deviceA), id, REPLICA_A);
    assert(merged.board.blocks().has("late"));
    assertEquals(merged.store.skipped, []);
  });
});

Deno.test("thinning: a reader away past the retention and the grace stops holding the cut", async () => {
  await compactWithAReader(200 * DAY, async ({ id, rootA, rootC }) => {
    // The board and all three notes went to the piece; the reader no longer holds anything.
    const names = filesIn(rootA, `${boardFolder(id)}/history`);
    assertEquals(names.length, 1);
    const piece = await decodeArchivePiece(
      await Deno.readFile(join(rootA, boardFolder(id), "history", present(names[0]))),
      present(names[0]),
    );
    assertEquals(piece.checkpoints.length, 4);
    // Its seen mark is untouched on disk: a mark is written once and never changed.
    assertEquals(filesIn(rootC, `${boardFolder(id)}/seen/${REPLICA_C}`).length, 1);
  });
});

Deno.test("thinning: seen marks that name no version, or that sit in folders named like prototypes, hold nothing", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store } = await oldBoard(present(storage), 2);
    const held = (await writerLimits(store)).length;
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        await Deno.mkdir(join(present(root), boardFolder(id), "seen", word), { recursive: true });
      }
      // A mark whose version is no version vector holds nothing, and breaks nothing.
      await writeSeen(
        present(storage),
        boardFolder(id),
        REPLICA_B,
        new Map([[REPLICA_A, 1]]),
        new Uint8Array([9, 9, 9]),
      );
      assertEquals((await writerLimits(store)).length, held);
      assertEquals(CrdtDocument.recordOfVersion(new Uint8Array([9, 9, 9])), null);
      assertEquals(CrdtDocument.recordOfVersion(new Uint8Array()), null);
    });
  });
});

Deno.test("thinning: a thinned snapshot is chosen over a whole one covering the same chunks", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store } = await oldBoard(present(storage), 3);
    const whole = present(await store.compact()).split("/").at(-1);
    const thinned = present(await store.compact(await thinningFor(store, "7d") ?? undefined))
      .split("/").at(-1);
    const listed = await listSnapshots(present(storage), boardFolder(id));
    assertEquals(listed.map((snapshot) => snapshot.name), [thinned, whole]);
    const opened = await openBoard(present(storage), id, REPLICA_A);
    assert(Object.keys(opened.store.document.historyStart()).length > 0);
    // The next run removes the whole one beside it.
    assertEquals((await compactDocument(opened.store, 32, "7d")).removedSnapshots, 1);
    assertEquals(filesIn(present(root), `${boardFolder(id)}/snapshots`), [present(thinned)]);
  });
});

Deno.test("thinning: a writer's unreadable last chunk, and folders named like prototypes, thin nothing wrongly", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store } = await oldBoard(present(storage), 2);
    const changes = join(present(root), boardFolder(id), "changes");
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        await Deno.mkdir(join(changes, word), { recursive: true });
      }
      // Folders that are not replica ids hold no chunk and no writer.
      assertEquals((await writerLimits(store)).length, 1);
      // A replica whose last chunk is damaged holds the cut at nothing.
      await Deno.mkdir(join(changes, REPLICA_B));
      await Deno.writeFile(join(changes, REPLICA_B, "000001.chg"), new Uint8Array(48).fill(9));
      const limits = await writerLimits(store);
      assertEquals(limits.length, 2);
      assert(limits.some((limit) => Object.keys(limit).length === 0));
      assertEquals(await thinningFor(store, "7d"), null);
    });
  });
});

Deno.test("thinning: the vault worker thins a board it lets go, under the vault's setting", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-thin-" }));
  const folder = join(root, "vault");
  const replica = newId();
  try {
    const vault = await at(START, () => VaultService.start(folder, replica, true));
    const board = present((await at(START, () => newBoard(vault, "Budget"))).board);
    // Hourly notes, then one forty days later, each a batch of its own.
    for (const [index, time] of [START + HOUR, START + 2 * HOUR, START + 40 * DAY].entries()) {
      vault.append(board, await at(time, () => noteChange(vault, board, `n${index}`)));
      await vault.flush(board);
    }
    await vault.unload(board);
    await vault.compactions();
    // The default setting (30 days) thinned the first hours into one piece.
    const history = await vault.boardHistory(board);
    assertEquals(history.archive.length, 1);
    await vault.close();
  } finally {
    await removeWithRetry(root);
  }
});

/**
 * A batch adding a note to a board loaded in the vault worker.
 */
async function noteChange(vault: VaultService, board: string, id: string): Promise<Uint8Array> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  const before = document.version();
  const edited = Board.open(document);
  edited.addBlock({ id, kind: "note", x: 0, y: 0, w: 1, h: 1 });
  edited.commit(`add ${id}`);
  return document.exportSince(before);
}
