/**
 * Replaying a thinned board (archive.ts `archivedChanges`, `archiveFilesTo` and
 * `changesOfCheckpoint`; ADR-0064, #352): the vault hands a replay the archive pieces that lead
 * to where the board's kept history starts, the history worker checks them again and turns
 * each checkpoint into replay steps, and anything that does not lead there is answered with
 * null, so the replay starts at the cut instead.
 */
import { newBoard } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardHistoryReader,
  CrdtDocument,
  type HistoryBlock,
  type HistoryChange,
  type HistoryConnector,
} from "@notorious/model";
import {
  ARCHIVE_FORMAT,
  archivedChanges,
  archiveFilesTo,
  type ArchivePiece,
  boardFolder,
  buildArchivePiece,
  changesOfCheckpoint,
  type Checkpoint,
  checkpointsOf,
  createBoard,
  createVault,
  DocumentStore,
  encodeArchivePiece,
  encodeSnapshot,
  newId,
  openVault,
  VaultService,
  versionAfter,
  writeArchivePiece,
} from "../module.ts";

const REPLICA = "01JB8Q00000000000000000AAA";

/**
 * A board with eight changes after its creation, each its own.
 */
function busyHistory(): Uint8Array {
  const document = CrdtDocument.create();
  const board = Board.create(document);
  for (let index = 0; index < 4; index++) {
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
  board.addConnector("c1", "n0", "n1", "then");
  board.commit("join");
  board.moveBlock("n0", 50, 50);
  board.commit("move n0");
  board.setStyle("n2", { fill: "pink" });
  board.commit("style n2");
  board.removeBlock("n3");
  board.commit("remove n3");
  return document.exportSnapshot();
}

/**
 * Every change of a history, in the reader's order.
 */
function readAll(history: Uint8Array): HistoryChange[] {
  const reader = BoardHistoryReader.open(history);
  const changes: HistoryChange[] = [];
  while (!reader.done) changes.push(...reader.read(100));
  reader.free();
  return changes;
}

/**
 * The board a run of changes leaves: each block, text and connector as last reported.
 */
function fold(changes: readonly HistoryChange[]): {
  blocks: Map<string, HistoryBlock | null>;
  texts: Map<string, string>;
  connectors: Map<string, HistoryConnector | null>;
} {
  const blocks = new Map<string, HistoryBlock | null>();
  const texts = new Map<string, string>();
  const connectors = new Map<string, HistoryConnector | null>();
  for (const change of changes) {
    for (const [id, block] of change.blocks) blocks.set(id, block);
    for (const [id, body] of change.texts) texts.set(id, body);
    for (const [id, connector] of change.connectors) connectors.set(id, connector);
  }
  return { blocks, texts, connectors };
}

/**
 * The piece after `earlier`, holding `changes`.
 */
function laterPiece(earlier: ArchivePiece, changes: readonly HistoryChange[]): ArchivePiece {
  return {
    format: ARCHIVE_FORMAT,
    from: earlier.to,
    to: versionAfter(earlier.to, changes),
    checkpoints: checkpointsOf(changes),
  };
}

/**
 * A piece as the replay is handed it: its file name and bytes.
 */
async function file(piece: ArchivePiece): Promise<{ name: string; bytes: Uint8Array }> {
  return await encodeArchivePiece(piece);
}

const NOTE_FIELDS = {
  id: "a",
  kind: "note",
  x: 1,
  y: 2,
  w: 30,
  h: 40,
  title: "",
  parent: null,
  collapsed: false,
  style: {},
};

Deno.test("archive replay: a checkpoint is one step per change, the last moving the board", () => {
  const checkpoint: Checkpoint = {
    hour: 7_200_000,
    blocks: [
      { id: "a", block: NOTE_FIELDS },
      { id: "gone", block: null },
      { id: "k", block: { ...NOTE_FIELDS, id: "k", z: "W" } },
    ],
    texts: [{ id: "a", text: "hello" }],
    connectors: [
      { id: "c", connector: { from: "a", to: "b", label: "" } },
      { id: "d", connector: { from: "b", to: "a", label: "", z: "V" } },
    ],
    changes: [
      { time: 7_200_001, message: "agent: first" },
      { time: 7_200_002, message: null },
      { time: 7_200_003, message: "person" },
    ],
  };
  const steps = changesOfCheckpoint(checkpoint);
  assertEquals(steps.map((step) => [step.time, step.message]), [
    [7_200_001, "agent: first"],
    [7_200_002, null],
    [7_200_003, "person"],
  ]);
  assertEquals(steps.slice(0, 2).map((step) => step.blocks.size + step.texts.size), [0, 0]);
  const last = steps[2];
  assertEquals(last?.blocks.get("a")?.x, 1);
  assertEquals(last?.blocks.get("gone"), null);
  assertEquals(last?.texts.get("a"), "hello");
  // A piece written before stacking keys reads each item's key as empty (#187).
  assertEquals(last?.connectors.get("c"), {
    from: "a",
    to: "b",
    label: "",
    z: "",
    fromAnchor: "auto",
    toAnchor: "auto",
  });
  assertEquals(last?.connectors.get("d")?.z, "V");
  assertEquals(last?.blocks.get("a")?.z, "");
  assertEquals(last?.blocks.get("k")?.z, "W");
  // Archived steps name no operations: the version after them is the piece's end.
  assert(steps.every((step) => step.length === 0));
});

Deno.test("archive replay: a checkpoint with no change listed still moves the board once", () => {
  const steps = changesOfCheckpoint({
    hour: 3_600_000,
    blocks: [{ id: "a", block: NOTE_FIELDS }],
    texts: [],
    connectors: [],
    changes: [],
  });
  assertEquals(steps.length, 1);
  assertEquals(steps[0]?.time, 3_600_000);
  assertEquals(steps[0]?.message, null);
  assert(steps[0]?.blocks.has("a"));
});

Deno.test("archive replay: unknown kinds read as no block, and hostile style keys are left out", async () => {
  await expectPrototypeUntouched(() => {
    const style: Record<string, unknown> = { fill: "pink" };
    for (const word of PROTOTYPE_WORDS) style[word] = "red";
    const steps = changesOfCheckpoint({
      hour: 0,
      blocks: [
        { id: "a", block: { ...NOTE_FIELDS, kind: "hologram" } },
        { id: "b", block: { ...NOTE_FIELDS, id: "b", style } },
      ],
      texts: [],
      connectors: [],
      changes: [{ time: 0, message: null }],
    });
    assertEquals(steps[0]?.blocks.get("a"), null);
    assertEquals(steps[0]?.blocks.get("b")?.style, { fill: "pink" });
  });
});

Deno.test("archive replay: pieces read back as the changes they hold, chained in order", async () => {
  const history = busyHistory();
  const whole = readAll(history);
  const first = buildArchivePiece(history, 3);
  const later = laterPiece(first, whole.slice(3, 7));
  const changes = present(await archivedChanges([await file(first), await file(later)], later.to));
  // Every change keeps its message, in order, so who did what reads as before.
  assertEquals(
    changes.map((change) => change.message),
    whole.slice(0, 7).map((change) => change.message),
  );
  // The board at the cut is the board the changes before it leave.
  const folded = fold(changes);
  const expected = fold(whole.slice(0, 7));
  assertEquals(folded.blocks, expected.blocks);
  assertEquals(folded.texts, expected.texts);
  assertEquals(folded.connectors, expected.connectors);
});

Deno.test("archive replay: a piece that does not lead to the start is answered with null", async () => {
  const history = busyHistory();
  const first = buildArchivePiece(history, 3);
  const later = laterPiece(first, readAll(history).slice(3, 7));
  // A good piece, and the same piece spoiled each way a file can be.
  const good = await file(first);
  const damaged = {
    name: good.name,
    bytes: good.bytes.with(5, good.bytes[5] === 0x20 ? 0x21 : 0x20),
  };
  const renamed = { name: `${"c".repeat(64)}.hist`, bytes: good.bytes };
  const newer = await file({ ...first, format: ARCHIVE_FORMAT + 1 });
  const unrelated = await file({ ...first, from: { "9": 1 }, to: { "9": 2 } });
  // Each case: what it is, the pieces handed over, and where the board's kept history starts.
  const cases: [string, { name: string; bytes: Uint8Array }[], Record<string, number>][] = [
    ["no pieces", [], first.to],
    ["a gap before the start", [await file(later)], later.to],
    ["a start the pieces do not reach", [good], later.to],
    ["damaged bytes", [damaged], first.to],
    ["a name that is not the hash", [renamed], first.to],
    ["a newer format", [newer], first.to],
    ["a piece off the chain", [good, unrelated], first.to],
  ];
  for (const [name, files, start] of cases) {
    assertEquals(await archivedChanges(files, start), null, name);
  }
});

Deno.test("archive replay: hostile versions and prototype words never reach a lookup", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const to = { [word]: 1 };
      const hostile = await file({ format: ARCHIVE_FORMAT, from: {}, to, checkpoints: [] });
      assertEquals(await archivedChanges([hostile], to), null, word);
    }
  });
});

Deno.test("archive replay: the vault reads the pieces leading to a start, in order", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-archive-replay-" }));
  try {
    const { storage } = await createVault(join(root, "vault"));
    const { id } = await createBoard(storage, REPLICA);
    const folder = boardFolder(id);
    const history = busyHistory();
    const first = buildArchivePiece(history, 3);
    const later = laterPiece(first, readAll(history).slice(3, 7));
    // Written out of order, with one piece of another cut beside them.
    await writeArchivePiece(storage, folder, later);
    await writeArchivePiece(storage, folder, first);
    await writeArchivePiece(storage, folder, buildArchivePiece(history, 5));
    const files = await archiveFilesTo(storage, folder, later.to);
    assertEquals(files.map((entry) => entry.name), [
      (await file(first)).name,
      (await file(later)).name,
    ]);
    assertEquals(await archiveFilesTo(storage, folder, {}), [], "a whole history needs none");
    assertEquals(await archiveFilesTo(storage, folder, { "1": 999 }), [], "none reach it");
    assertEquals(await archiveFilesTo(storage, boardFolder(REPLICA), first.to), []);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("archive replay: a thinned board's history comes with its archive", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-archive-replay-" }));
  const folder = join(root, "vault");
  const replica = newId();
  try {
    const vault = await VaultService.start(folder, replica, true);
    const board = present((await newBoard(vault, "Budget")).board);
    const document = CrdtDocument.create();
    document.import(await vault.loadBoard(board));
    const before = document.version();
    const edited = Board.open(document);
    for (let index = 0; index < 3; index++) {
      edited.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 1, h: 1 });
      edited.commit(`add n${index}`);
    }
    vault.append(board, document.exportSince(before));
    await vault.close();
    // Thin the board as compaction will: the archive first, then a thinned snapshot covering
    // every chunk.
    const { storage } = await openVault(folder);
    const store = await DocumentStore.open(storage, boardFolder(board), replica);
    const history = store.document.exportSnapshot();
    const piece = buildArchivePiece(history, 2);
    await writeArchivePiece(storage, store.folder, piece);
    const snapshot = await encodeSnapshot(
      store.coverage(),
      store.document.exportThinnedSnapshot(piece.to),
    );
    await storage.create(`${store.folder}/snapshots/${snapshot.name}`, snapshot.bytes);
    const again = await VaultService.start(folder, replica, false);
    try {
      const copy = await again.boardHistory(board);
      assertEquals(copy.archive.map((entry) => entry.name), [(await file(piece)).name]);
      const reader = BoardHistoryReader.open(copy.state);
      assertEquals(reader.start, piece.to);
      reader.free();
      const archived = present(await archivedChanges(copy.archive, piece.to));
      assertEquals(
        [...archived, ...readAll(copy.state)].map((change) => change.message),
        readAll(history).map((change) => change.message),
      );
    } finally {
      await again.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
