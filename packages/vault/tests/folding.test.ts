/**
 * Folding a board's archive after a year (folding.ts, ADR-0064, #352): checkpoints more than a
 * year before the board's latest change merge into one a day, the folded piece runs over the
 * same versions as the pieces it replaces, the chain takes it over them, the next run removes
 * them, and every change's time and message is still kept.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import {
  ARCHIVE_FORMAT,
  archiveChain,
  archivedChanges,
  archiveFilesTo,
  type ArchivePiece,
  boardFolder,
  type Checkpoint,
  chooseFold,
  compactDocument,
  type CompactionResult,
  coveredPieces,
  createBoard,
  dayOf,
  FOLD_AFTER_MS,
  foldCheckpoints,
  foldPieces,
  listArchivePieces,
  openBoard,
  type PieceOnDisk,
  piecesToFold,
  type VaultStorage,
  versionWithin,
} from "../module.ts";
import {
  at,
  DAY,
  filesIn,
  HOUR,
  noteAt,
  REPLICA_A,
  REPLICA_B,
  START,
  syncFolder,
  withVaults,
} from "./historyKit.ts";

/**
 * A checkpoint at `hour` touching block `id` (null for gone), with one change.
 */
function checkpoint(hour: number, id: string, x: number | null, message: string): Checkpoint {
  const block = x === null ? null : {
    id,
    kind: "note",
    x,
    y: 0,
    w: 1,
    h: 1,
    title: "",
    parent: null,
    collapsed: false,
    style: {},
  };
  return {
    hour,
    blocks: [{ id, block }],
    texts: [{ id, text: `${message} text` }],
    connectors: [],
    changes: [{ time: hour + 1, message }],
  };
}

/**
 * A piece from `from` to `to` holding `checkpoints`.
 */
function piece(
  from: Record<string, number>,
  to: Record<string, number>,
  checkpoints: Checkpoint[],
): ArchivePiece {
  return { format: ARCHIVE_FORMAT, from, to, checkpoints };
}

Deno.test("folding: a day starts at midnight, a time that is not one reads as day 0", () => {
  assertEquals(dayOf(0), 0);
  assertEquals(dayOf(DAY - 1), 0);
  assertEquals(dayOf(DAY), DAY);
  assertEquals(dayOf(START + 13 * HOUR), START);
  for (const time of [-1, -0, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(dayOf(time), 0, String(time));
  }
  assertEquals(dayOf(Number.MAX_SAFE_INTEGER) % DAY, 0);
});

Deno.test("folding: a day's checkpoints merge into one, the day's end kept and every change", () => {
  const folded = foldCheckpoints([
    checkpoint(START + HOUR, "b", 1, "first"),
    checkpoint(START + 2 * HOUR, "a", 2, "second"),
    checkpoint(START + 3 * HOUR, "b", null, "third"),
    checkpoint(START + DAY, "a", 5, "next day"),
  ]);
  assertEquals(folded.map((day) => day.hour), [START, START + DAY]);
  const first = present(folded[0]);
  // Entries are sorted by id; the latest entry of the day wins, a block gone by then is null.
  assertEquals(first.blocks.map((entry) => [entry.id, entry.block?.x ?? null]), [
    ["a", 2],
    ["b", null],
  ]);
  assertEquals(first.texts.map((entry) => entry.text), ["second text", "third text"]);
  assertEquals(first.changes.map((change) => change.message), ["first", "second", "third"]);
  assertEquals(foldCheckpoints([]), []);
});

Deno.test("folding: only leading pieces wholly older than a year, and only when it changes something", () => {
  const latest = START + 500 * DAY;
  const old = piece({}, { "1": 2 }, [
    checkpoint(START, "a", 1, "a"),
    checkpoint(START + DAY, "a", 2, "b"),
  ]);
  const older = piece({ "1": 2 }, { "1": 3 }, [checkpoint(START + 2 * DAY, "a", 3, "c")]);
  const recent = piece({ "1": 3 }, { "1": 4 }, [checkpoint(latest - DAY, "a", 4, "d")]);
  assertEquals(chooseFold([old, older, recent], latest), 2);
  // A recent piece first stops the run; one piece already a checkpoint a day is left alone.
  assertEquals(chooseFold([recent, old], latest), 0);
  assertEquals(chooseFold([old], latest), 0);
  const twiceInADay = piece({}, { "1": 2 }, [
    checkpoint(START, "a", 1, "a"),
    checkpoint(START + HOUR, "a", 2, "b"),
  ]);
  assertEquals(chooseFold([twiceInADay], latest), 1);
  // A day that ends inside the last year is not folded.
  const boundary = piece({}, { "1": 1 }, [checkpoint(dayOf(latest - FOLD_AFTER_MS), "a", 1, "e")]);
  assertEquals(chooseFold([boundary, older], latest), 0);
  for (const time of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(chooseFold([old, older], time), 0, String(time));
  }
  assertEquals(chooseFold([], latest), 0);
});

Deno.test("folding: folded pieces run over the same versions, and cover what they replace", () => {
  const first = piece({}, { "1": 2 }, [checkpoint(START, "a", 1, "a")]);
  const second = piece({ "1": 2 }, { "1": 5 }, [checkpoint(START + DAY, "a", 2, "b")]);
  const third = piece({ "1": 5 }, { "1": 9 }, [checkpoint(START + 2 * DAY, "a", 3, "c")]);
  const folded = present(foldPieces([first, second]));
  assertEquals([folded.from, folded.to], [{}, { "1": 5 }]);
  assertEquals(foldPieces([]), null);
  const onDisk: PieceOnDisk[] = [
    { name: "b".repeat(64) + ".hist", piece: first },
    { name: "c".repeat(64) + ".hist", piece: second },
    { name: "d".repeat(64) + ".hist", piece: third },
    { name: "e".repeat(64) + ".hist", piece: folded },
  ];
  // The chain takes the folded piece over the two it replaces.
  const chain = present(archiveChain(onDisk, { "1": 9 }));
  assertEquals(chain.map((link) => link.name[0]), ["e", "d"]);
  assertEquals(coveredPieces(onDisk, chain).map((link) => link.name[0]), ["b", "c"]);
  // Two pieces over the same versions: the one the chain takes stays.
  const twin = { name: "a".repeat(64) + ".hist", piece: folded };
  const twins = [...onDisk, twin];
  const twinChain = present(archiveChain(twins, { "1": 9 }));
  assertEquals(twinChain.map((link) => link.name[0]), ["a", "d"]);
  assertEquals(coveredPieces(twins, twinChain).map((link) => link.name[0]), ["b", "c", "e"]);
});

Deno.test("folding: versions compare per writer, hostile names holding nothing", async () => {
  assert(versionWithin({}, {}));
  assert(versionWithin({ "1": 2 }, { "1": 2, "2": 1 }));
  assert(!versionWithin({ "1": 3 }, { "1": 2 }));
  assert(!versionWithin({ "2": 1 }, { "1": 9 }));
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const named = JSON.parse(`{"${word}": 1}`);
      assert(!versionWithin(named, {}), word);
      assert(versionWithin({}, named), word);
      const folded = foldCheckpoints([
        checkpoint(START, word, 1, word),
        checkpoint(START + 1, word, 2, word),
      ]);
      assertEquals(folded[0]?.blocks.map((entry) => entry.id), [word]);
    }
  });
});

/**
 * A board in `storage` with five notes on its first two days, thinned at forty and fifty
 * days, and then edited a year and more later, so its first pieces are due to be folded.
 */
async function yearOldBoard(storage: VaultStorage): Promise<{ id: string; board: Board }> {
  const made = await at(START, () => createBoard(storage, REPLICA_A));
  for (const hour of [1, 2, 3, 25, 26]) {
    await noteAt(made.store, made.board, `h${hour}`, START + hour * HOUR);
  }
  await noteAt(made.store, made.board, "d40", START + 40 * DAY);
  await compactDocument(made.store, 32, "7d");
  let opened = await openBoard(storage, made.id, REPLICA_A);
  await noteAt(opened.store, opened.board, "d50", START + 50 * DAY);
  await compactDocument(opened.store, 32, "7d");
  opened = await openBoard(storage, made.id, REPLICA_A);
  await noteAt(opened.store, opened.board, "d450", START + 450 * DAY);
  return { id: made.id, board: opened.board };
}

/**
 * Compacts a board afresh `times` times, as letting it go repeatedly would.
 */
async function compactTimes(
  storage: VaultStorage,
  id: string,
  times: number,
): Promise<CompactionResult[]> {
  const results: CompactionResult[] = [];
  for (let run = 0; run < times; run++) {
    const opened = await openBoard(storage, id, REPLICA_A);
    results.push(await compactDocument(opened.store, 32, "7d"));
  }
  return results;
}

Deno.test("folding: compaction folds a year-old archive into one piece, every change kept", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, board } = await yearOldBoard(present(storage));
    const history = `${boardFolder(id)}/history`;
    assertEquals(filesIn(present(root), history).length, 2);
    // The first run folds and the next ones remove what it replaced, until one piece is left.
    const results = await compactTimes(present(storage), id, 4);
    assert(results[0]?.folded !== null);
    assert(results.some((result) => result.removedPieces > 0));
    const pieces = await listArchivePieces(present(storage), boardFolder(id));
    assertEquals(pieces.length, 1);
    // One checkpoint a day, and every change since the board was made, in order.
    const only = present(pieces[0]).piece;
    assertEquals(only.from, {});
    assertEquals(only.checkpoints.map((day) => day.hour), [
      START,
      START + DAY,
      START + 40 * DAY,
      START + 50 * DAY,
    ]);
    const opened = await openBoard(present(storage), id, REPLICA_A);
    const start = opened.store.document.historyStart();
    const archive = await archiveFilesTo(present(storage), boardFolder(id), start);
    const changes = present(await archivedChanges(archive, start));
    assertEquals(changes.map((change) => change.message), [
      "board.created",
      "add h1",
      "add h2",
      "add h3",
      "add h25",
      "add h26",
      "add d40",
      "add d50",
    ]);
    assertEquals(opened.board.blocks(), board.blocks());
  });
});

Deno.test("folding: between the fold and the removal, replay takes the folded piece", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id } = await yearOldBoard(present(storage));
    const before = filesIn(present(root), `${boardFolder(id)}/history`);
    const [first] = await compactTimes(present(storage), id, 1);
    const folded = present(present(first).folded).split("/").at(-1);
    // All three pieces are on disk; the chain goes through the folded one alone.
    const now = filesIn(present(root), `${boardFolder(id)}/history`);
    assert(before.every((name) => now.includes(name)));
    const opened = await openBoard(present(storage), id, REPLICA_A);
    const archive = await archiveFilesTo(
      present(storage),
      boardFolder(id),
      opened.store.document.historyStart(),
    );
    assertEquals(archive[0]?.name, folded);
  });
});

Deno.test("folding: two devices fold the same archive into the same file", async () => {
  await withVaults(2, async ([deviceA, deviceB], [rootA, rootB]) => {
    const { id } = await yearOldBoard(present(deviceA));
    await syncFolder(present(rootA), present(rootB), boardFolder(id));
    const onA = await openBoard(present(deviceA), id, REPLICA_A);
    const onB = await openBoard(present(deviceB), id, REPLICA_B);
    const foldedA = (await compactDocument(onA.store, 32, "7d")).folded;
    const foldedB = (await compactDocument(onB.store, 32, "7d")).folded;
    assertEquals(present(foldedA), present(foldedB));
  });
});

Deno.test("folding: forever, or a document that is not a board, is never folded", async () => {
  await withVaults(1, async ([storage]) => {
    const { id } = await yearOldBoard(present(storage));
    const folder = boardFolder(id);
    assertEquals(await piecesToFold(present(storage), folder, "board", "forever"), null);
    assertEquals(await piecesToFold(present(storage), folder, "board", null), null);
    assertEquals(await piecesToFold(present(storage), folder, "tree", "7d"), null);
    const opened = await openBoard(present(storage), id, REPLICA_A);
    const result = await compactDocument(opened.store, 32, "forever");
    assertEquals([result.folded, result.removedPieces], [null, 0]);
  });
});
