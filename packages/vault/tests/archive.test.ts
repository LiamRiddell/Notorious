/**
 * The history archive (archive.ts, ADR-0064, #352): changes grouped into one checkpoint an hour
 * with every change's time and message kept, pieces written as canonical JSON named by their
 * hash so two devices write the same file, read back only when whole and of a format this build
 * knows, and chained from the empty board to a cut.
 */
import "#sticky-kind";
import { assert, assertEquals, assertNotEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import {
  expectPrototypeUntouched,
  present,
  PROTOTYPE_WORDS,
  removeWithRetry,
  TEXT_EDGES,
} from "#test-kit";
import {
  Board,
  CrdtDocument,
  type HistoryBlock,
  type HistoryChange,
  readArchivedBlock,
} from "@notorious/model";
import {
  ARCHIVE_FORMAT,
  archiveChain,
  type ArchivePiece,
  boardFolder,
  buildArchivePiece,
  canonicalJson,
  CHECKPOINT_MS,
  checkpointsOf,
  createBoard,
  createVault,
  decodeArchivePiece,
  encodeArchivePiece,
  hourOf,
  listArchivePieces,
  type PieceOnDisk,
  sameVersion,
  sha256Hex,
  VaultFileError,
  versionAfter,
  writeArchivePiece,
} from "../module.ts";

const REPLICA = "01JB8Q00000000000000000AAA";

/**
 * A block as the history reader reports it, carrying no tags.
 */
function block(id: string, x = 0): Omit<HistoryBlock, "tags" | "reactions"> {
  return {
    id,
    kind: "note",
    x,
    y: 0,
    w: 320,
    h: 120,
    title: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "V",
    locked: false,
    lockedBy: null,
  };
}

/**
 * A change as the history reader reports it, made at `time` by peer 1.
 */
function change(
  time: number,
  counter: number,
  touched: { blocks?: [string, HistoryBlock | null][]; texts?: [string, string][] } = {},
  message: string | null = null,
): HistoryChange {
  return {
    peer: "1",
    counter,
    length: 1,
    time,
    message,
    blocks: new Map(touched.blocks ?? []),
    texts: new Map(touched.texts ?? []),
    connectors: new Map(),
  };
}

/**
 * A piece from `from` to `to` with no checkpoints, for chain tests.
 */
function piece(from: Record<string, number>, to: Record<string, number>): ArchivePiece {
  return { format: ARCHIVE_FORMAT, from, to, checkpoints: [] };
}

Deno.test("archive: an hour starts on the hour, and a time that is not one reads as hour 0", () => {
  assertEquals(hourOf(0), 0);
  assertEquals(hourOf(CHECKPOINT_MS - 1), 0);
  assertEquals(hourOf(CHECKPOINT_MS), CHECKPOINT_MS);
  assertEquals(hourOf(5 * CHECKPOINT_MS + 17), 5 * CHECKPOINT_MS);
  for (const time of [-1, -0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(hourOf(time), 0, String(time));
  }
  assertEquals(hourOf(Number.MAX_SAFE_INTEGER) % CHECKPOINT_MS, 0);
});

Deno.test("archive: changes group into one checkpoint an hour, the hour's end kept", () => {
  const hour = 10 * CHECKPOINT_MS;
  const checkpoints = checkpointsOf([
    change(hour + 1, 0, { blocks: [["a", block("a", 1)]], texts: [["a", "one"]] }, "agent: a"),
    change(hour + 2, 1, { blocks: [["a", block("a", 2)]] }, null),
    change(hour + CHECKPOINT_MS, 2, { blocks: [["b", block("b")], ["a", null]] }, "person"),
  ]);
  assertEquals(checkpoints.length, 2);
  assertEquals(checkpoints[0]?.hour, hour);
  assertEquals(checkpoints[0]?.blocks, [{ id: "a", block: block("a", 2) }]);
  assertEquals(checkpoints[0]?.texts, [{ id: "a", text: "one" }]);
  // Every change keeps its time and message, so who did what survives the thinning.
  assertEquals(checkpoints[0]?.changes, [
    { time: hour + 1, message: "agent: a" },
    { time: hour + 2, message: null },
  ]);
  // Entries are sorted by id; a block gone by the hour's end is null.
  assertEquals(checkpoints[1]?.blocks.map((entry) => entry.id), ["a", "b"]);
  assertEquals(checkpoints[1]?.blocks[0]?.block, null);
  assertEquals(checkpointsOf([]), []);
});

Deno.test("archive: a change stamped earlier than the hour before it joins that hour", () => {
  const hour = 3 * CHECKPOINT_MS;
  const checkpoints = checkpointsOf([
    change(hour + 5, 0),
    change(hour - 2 * CHECKPOINT_MS, 1),
    change(0, 2),
    change(Number.NaN, 3),
    change(hour + CHECKPOINT_MS, 4),
  ]);
  assertEquals(checkpoints.map((checkpoint) => checkpoint.changes.length), [4, 1]);
  // Times that are not real times are kept as 0, never as NaN.
  assertEquals(checkpoints[0]?.changes.map((entry) => entry.time), [
    hour + 5,
    hour - 2 * CHECKPOINT_MS,
    0,
    0,
  ]);
});

Deno.test("archive: the version after changes is each writer's highest operation", () => {
  const changes = [
    { peer: "2", counter: 0, length: 3 },
    { peer: "1", counter: 0, length: 5 },
    { peer: "2", counter: 3, length: 1 },
  ];
  assertEquals(versionAfter({}, changes), { "1": 5, "2": 4 });
  assertEquals(versionAfter({ "1": 9, "3": 2 }, changes), { "1": 9, "2": 4, "3": 2 });
  assertEquals(Object.keys(versionAfter({ "9": 1 }, changes)), ["1", "2", "9"]);
  assertEquals(versionAfter({}, []), {});
});

Deno.test("archive: canonical JSON sorts keys at every depth and writes plain data only", () => {
  assertEquals(
    canonicalJson({ b: 1, a: { d: [3, { f: 1, e: 2 }], c: null } }),
    '{"a":{"c":null,"d":[3,{"e":2,"f":1}]},"b":1}',
  );
  assertEquals(canonicalJson(-0), "0");
  assertEquals(canonicalJson({ a: undefined, b: "x" }), '{"b":"x"}');
  assertEquals(canonicalJson(" <script>"), JSON.stringify(" <script>"));
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, () => 1, 1n, Symbol("x")]) {
    assertThrows(() => canonicalJson(value));
  }
});

Deno.test("archive: a piece is read back as written, and its name is its hash", async () => {
  const written: ArchivePiece = {
    format: ARCHIVE_FORMAT,
    from: {},
    to: { "1": 3 },
    checkpoints: checkpointsOf([change(CHECKPOINT_MS, 0, { blocks: [["a", block("a")]] }, "m")]),
  };
  const { name, bytes } = await encodeArchivePiece(written);
  assertEquals(name, `${await sha256Hex(bytes)}.hist`);
  assertEquals(await decodeArchivePiece(bytes, name), written);
  // Encoding again gives the same bytes.
  assertEquals((await encodeArchivePiece(written)).bytes, bytes);
});

Deno.test("archive: a damaged, renamed, newer or malformed piece is refused by name", async () => {
  const { name, bytes } = await encodeArchivePiece(piece({}, { "1": 1 }));
  const problem = async (data: Uint8Array, file: string) => {
    const error = await assertRejects(() => decodeArchivePiece(data, file), VaultFileError);
    return error.problem;
  };
  assertEquals(await problem(bytes, "piece.hist"), "bad_name");
  assertEquals(await problem(bytes.subarray(1), name), "hash_mismatch");
  const encode = (value: string) => new TextEncoder().encode(value);
  const named = async (data: Uint8Array) => [data, `${await sha256Hex(data)}.hist`] as const;
  const newer = encode(canonicalJson({ format: ARCHIVE_FORMAT + 1, anything: [1, 2] }));
  assertEquals(await problem(...(await named(newer))), "newer_format");
  for (const value of ["not json", "{}", "[]", "null", '{"format":1,"from":{},"to":{}}']) {
    assertEquals(await problem(...(await named(encode(value)))), "bad_archive", value);
  }
});

Deno.test("archive: stacking keys are kept, may be left out, and a malformed one is refused", async () => {
  const keyed = change(CHECKPOINT_MS, 0, { blocks: [["a", block("a")]] });
  const connected: HistoryChange = {
    ...keyed,
    connectors: new Map([["c", {
      from: "a",
      to: "a",
      label: "",
      z: "W1",
      fromAnchor: "auto",
      toAnchor: "auto",
    }]]),
  };
  const written: ArchivePiece = {
    format: ARCHIVE_FORMAT,
    from: {},
    to: { "1": 1 },
    checkpoints: checkpointsOf([connected]),
  };
  const { name, bytes } = await encodeArchivePiece(written);
  const read = await decodeArchivePiece(bytes, name);
  assertEquals(read.checkpoints[0]?.blocks[0]?.block?.z, "V");
  assertEquals(read.checkpoints[0]?.connectors[0]?.connector?.z, "W1");
  // A piece written before blocks and connectors had keys still reads, each key left out.
  const { z: _z, ...unkeyed } = block("a");
  const pieceWith = (connector: Record<string, unknown>) => ({
    format: ARCHIVE_FORMAT,
    from: {},
    to: { "1": 1 },
    checkpoints: [{
      hour: CHECKPOINT_MS,
      blocks: [{ id: "a", block: unkeyed }],
      texts: [],
      connectors: [{ id: "c", connector: { from: "a", to: "a", label: "", ...connector } }],
      changes: [],
    }],
  });
  const named = async (value: unknown) => {
    const data = new TextEncoder().encode(canonicalJson(value));
    return [data, `${await sha256Hex(data)}.hist`] as const;
  };
  const older = await decodeArchivePiece(...(await named(pieceWith({}))));
  assertEquals(older.checkpoints[0]?.blocks[0]?.block?.z, undefined);
  assertEquals(older.checkpoints[0]?.connectors[0]?.connector?.z, undefined);
  // A key that is no stacking key is a damaged piece, not an item read in the wrong place.
  for (const z of ["a b", "x".repeat(65), "__proto__", "V́", "<b>", 7, null]) {
    const error = await assertRejects(
      async () => await decodeArchivePiece(...(await named(pieceWith({ z })))),
      VaultFileError,
    );
    assertEquals(error.problem, "bad_archive", JSON.stringify(z));
  }
});

Deno.test("archive: a locked block keeps its lock, an older piece reads unlocked, a bad owner is refused", async () => {
  const owner = { kind: "person", name: "Ana" } as const;
  const locked = { ...block("a"), locked: true, lockedBy: owner };
  const written: ArchivePiece = {
    format: ARCHIVE_FORMAT,
    from: {},
    to: { "1": 1 },
    checkpoints: checkpointsOf([change(CHECKPOINT_MS, 0, { blocks: [["a", locked]] })]),
  };
  const { name, bytes } = await encodeArchivePiece(written);
  const read = present(
    (await decodeArchivePiece(bytes, name)).checkpoints[0]?.blocks[0]?.block,
    "the archived block",
  );
  assertEquals(readArchivedBlock("a", read), { ...locked, lockedBy: owner });
  // A piece written before blocks had a lock leaves both fields out and reads unlocked.
  const { locked: _locked, lockedBy: _lockedBy, ...older } = read;
  assertEquals(readArchivedBlock("a", older)?.locked, false);
  assertEquals(readArchivedBlock("a", older)?.lockedBy, null);
  // An owner that is no person or agent, or a lock that is no boolean, is a damaged piece.
  const named = async (value: unknown) => {
    const data = new TextEncoder().encode(canonicalJson({ ...written, checkpoints: [value] }));
    return [data, `${await sha256Hex(data)}.hist`] as const;
  };
  for (
    const bad of [{ locked: "yes" }, { lockedBy: { kind: "robot", name: "x" } }, {
      lockedBy: { kind: "person", name: "x".repeat(81) },
    }]
  ) {
    const checkpoint = {
      hour: CHECKPOINT_MS,
      blocks: [{ id: "a", block: { ...older, ...bad } }],
      texts: [],
      connectors: [],
      changes: [],
    };
    const error = await assertRejects(
      async () => await decodeArchivePiece(...(await named(checkpoint))),
      VaultFileError,
    );
    assertEquals(error.problem, "bad_archive", JSON.stringify(bad));
  }
});

Deno.test("archive: hostile pieces are refused and leave Object.prototype as it was", async () => {
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  await expectPrototypeUntouched(async () => {
    const hostile: unknown[] = [
      // Versions keyed by names every object inherits.
      ...PROTOTYPE_WORDS.map((word) => ({ ...piece({}, {}), to: JSON.parse(`{"${word}":1}`) })),
      { ...piece({}, {}), to: { "1": -1 } },
      { ...piece({}, {}), to: { "1": 1.5 } },
      {
        ...piece({}, {}),
        checkpoints: [{
          hour: 0,
          blocks: [{ id: "../x", block: null }],
          texts: [],
          connectors: [],
          changes: [],
        }],
      },
      {
        ...piece({}, {}),
        checkpoints: [{ hour: -1, blocks: [], texts: [], connectors: [], changes: [] }],
      },
      {
        ...piece({}, {}),
        checkpoints: [{
          hour: 0,
          blocks: [{ id: "a", block: { ...block("a"), x: "1" } }],
          texts: [],
          connectors: [],
          changes: [],
        }],
      },
      { ...piece({}, {}), extra: true },
    ];
    for (const value of hostile) {
      const bytes = encode(value);
      const error = await assertRejects(
        async () => decodeArchivePiece(bytes, `${await sha256Hex(bytes)}.hist`),
        VaultFileError,
      );
      assertEquals(error.problem, "bad_archive", JSON.stringify(value).slice(0, 80));
    }
  });
});

Deno.test("archive: text edges and markup in messages are kept as text a reader takes", async () => {
  // A lone surrogate (half a character) is kept as the replacement character, never as a piece
  // the reader would refuse; messages are cut where a commit cuts them.
  const changes = [...TEXT_EDGES, "\ud800 lone", "x".repeat(5_000)].map((text, index) =>
    change(CHECKPOINT_MS, index, { texts: [["a", text]] }, text)
  );
  const written: ArchivePiece = {
    ...piece({}, { "1": TEXT_EDGES.length }),
    checkpoints: checkpointsOf(changes),
  };
  const { name, bytes } = await encodeArchivePiece(written);
  assertEquals(await decodeArchivePiece(bytes, name), written);
  const messages = written.checkpoints[0]?.changes.map((entry) => entry.message) ?? [];
  assertEquals(messages.at(-2), "\ufffd lone");
  assertEquals(messages.at(-1)?.length, 1_000);
  assertEquals(written.checkpoints[0]?.texts, [{ id: "a", text: "x".repeat(5_000) }]);
});

Deno.test("archive: a piece built from a board's history holds every change up to its end", () => {
  const document = CrdtDocument.create();
  const board = Board.create(document);
  for (let index = 0; index < 5; index++) {
    board.addBlock({
      id: `n${index}`,
      kind: "note",
      x: index,
      y: 0,
      w: 1,
      h: 1,
      text: `t${index}`,
    });
    board.commit(`add n${index}`);
  }
  board.moveBlock("n0", 50, 50);
  board.commit("move n0");
  const history = document.exportSnapshot();
  const whole = buildArchivePiece(history, Number.POSITIVE_INFINITY);
  const changes = whole.checkpoints.flatMap((checkpoint) => checkpoint.changes);
  assert(changes.some((entry) => entry.message === "move n0"));
  // The last state of each block across the checkpoints is the board's.
  const last = new Map<string, unknown>();
  for (const checkpoint of whole.checkpoints) {
    for (const entry of checkpoint.blocks) last.set(entry.id, entry.block);
  }
  assertEquals(Reflect.get(Object(last.get("n0")), "x"), 50);
  assertEquals(whole.from, {});
  // A piece with no formatted text is written in the lowest format, which every build reads.
  assertEquals(buildArchivePiece(history, 0), {
    format: 1,
    from: {},
    to: {},
    checkpoints: [],
  });
  assertEquals(buildArchivePiece(history, Number.NaN).checkpoints, []);
  assertEquals(buildArchivePiece(history, -3).to, {});
  const part = buildArchivePiece(history, 2);
  assertEquals(part.checkpoints.flatMap((checkpoint) => checkpoint.changes).length, 2);
  assertNotEquals(part.to, whole.to);
});

Deno.test("archive: two devices holding the same changes build byte-identical pieces", async () => {
  const first = CrdtDocument.create();
  const board = Board.create(first);
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 1, h: 1, text: "from one" });
  board.commit("one");
  const second = CrdtDocument.create();
  second.import(first.exportSince(null));
  const other = Board.open(second);
  other.addBlock({ id: "b", kind: "sticky", x: 9, y: 9, w: 1, h: 1, text: "from two" });
  other.commit("two");
  first.import(second.exportSince(null));
  board.moveBlock("a", 3, 3);
  board.commit("three");
  second.import(first.exportSince(null));
  // The two documents took the changes in different orders, and read them the same.
  const left = await encodeArchivePiece(buildArchivePiece(first.exportSnapshot(), 99));
  const right = await encodeArchivePiece(buildArchivePiece(second.exportSnapshot(), 99));
  assertEquals(left.name, right.name);
  assertEquals(left.bytes, right.bytes);
});

Deno.test("archive: pieces are written once and listed when whole", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-archive-" }));
  try {
    const { storage } = await createVault(join(root, "vault"));
    const { id } = await createBoard(storage, REPLICA);
    const folder = boardFolder(id);
    const written = piece({}, { "1": 4 });
    const path = await writeArchivePiece(storage, folder, written);
    // The same piece again, from this device or another, leaves the file as it is.
    assertEquals(await writeArchivePiece(storage, folder, written), path);
    const history = join(root, "vault", folder, "history");
    await Deno.writeTextFile(join(history, `${"a".repeat(64)}.hist`), "damaged");
    await Deno.writeTextFile(join(history, `${"b".repeat(64)}.hist.0011aabbccdd.tmp`), "half");
    await Deno.writeTextFile(join(history, "notes.txt"), "not a piece");
    const skipped: { path: string; problem: string }[] = [];
    const listed = await listArchivePieces(storage, folder, skipped);
    assertEquals(listed.map((entry) => `${folder}/history/${entry.name}`), [path]);
    assertEquals(listed[0]?.piece, written);
    assertEquals(skipped.map((entry) => entry.problem), ["hash_mismatch"]);
    assertEquals(await listArchivePieces(storage, boardFolder(REPLICA)), []);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("archive: versions compare by what they hold, writers with none ignored", () => {
  assert(sameVersion({}, {}));
  assert(sameVersion({ "1": 2 }, { "1": 2 }));
  assert(sameVersion({ "1": 2, "2": 0 }, { "1": 2 }));
  assert(!sameVersion({ "1": 2 }, { "1": 3 }));
  assert(!sameVersion({ "1": 2 }, { "2": 2 }));
  assert(!sameVersion({ "1": 2 }, { "1": 2, "2": 1 }));
});

Deno.test("archive: the chain runs from the empty board to the cut, the same on every device", () => {
  const named = (name: string, value: ArchivePiece): PieceOnDisk => ({ name, piece: value });
  const first = named("c", piece({}, { "1": 5 }));
  const second = named("d", piece({ "1": 5 }, { "1": 9 }));
  const third = named("e", piece({ "1": 9 }, { "1": 9, "2": 3 }));
  assertEquals(archiveChain([third, first, second], { "1": 9, "2": 3 }), [first, second, third]);
  assertEquals(archiveChain([first, second], { "1": 5 }), [first]);
  assertEquals(archiveChain([], {}), []);
  // Two devices thinned to the same cut from different starts: the smaller name is followed.
  const other = named("a", piece({}, { "1": 9 }));
  assertEquals(
    archiveChain([first, second, other], { "1": 9 }),
    [other],
  );
  // A missing link, a piece that goes nowhere, or a loop reaches no chain.
  assertEquals(archiveChain([second], { "1": 9 }), null);
  assertEquals(archiveChain([named("x", piece({ "1": 9 }, { "1": 9 }))], { "1": 9 }), null);
  const loopA = named("p", piece({ "1": 2 }, { "1": 3 }));
  const loopB = named("q", piece({ "1": 3 }, { "1": 2 }));
  assertEquals(archiveChain([loopA, loopB], { "1": 3 }), null);
  assertEquals(archiveChain([first], present({ "1": 7 })), null);
});
