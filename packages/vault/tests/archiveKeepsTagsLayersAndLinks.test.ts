/**
 * The history archive keeps a block's tags, its layer and a board link's target (#833,
 * ADR-0175): they read back as the board held them, `boardLink` and `textBlock` included; a piece
 * without them reads with none; a newer format is refused by name; and a malformed field is a
 * damaged piece, never a block read wrong.
 */
import "#sticky-kind";
import { assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, type HistoryBlock, type HistoryChange } from "@notorious/model";
import { MAX_BLOCK_TAGS } from "@notorious/protocol";
import {
  ARCHIVE_FORMAT,
  buildArchivePiece,
  canonicalJson,
  changesOfCheckpoint,
  type Checkpoint,
  CHECKPOINT_MS,
  decodeArchivePiece,
  encodeArchivePiece,
  sha256Hex,
  VaultFileError,
} from "../module.ts";

const TARGET = "01JB8Q00000000000000000TGT";

/**
 * A board with a tagged sticky on a layer, a board link card and a text block.
 */
function taggedBoard(): Board {
  const board = Board.create();
  board.setTag({ id: "risk", name: "Risk", color: "red" });
  board.setLayer({ id: "notes", name: "Notes", z: "V1", hidden: false, locked: false });
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.setBlockTag("a", "risk", true);
  board.setBlockLayer("a", "notes");
  board.addBlock({ id: "l", kind: "boardLink", x: 400, y: 0, w: 320, h: 220, target: TARGET });
  board.addBlock({ id: "t", kind: "textBlock", x: 0, y: 400, w: 200, h: 80, text: "Hi" });
  board.commit("all of it");
  return board;
}

/**
 * Every block the piece's changes leave, as a replay reads them.
 */
function replayed(checkpoints: readonly Checkpoint[]): Map<string, HistoryBlock | null> {
  const blocks = new Map<string, HistoryBlock | null>();
  const changes: HistoryChange[] = checkpoints.flatMap(changesOfCheckpoint);
  for (const change of changes) for (const [id, block] of change.blocks) blocks.set(id, block);
  return blocks;
}

/**
 * Bytes and a file name for any value written as a piece.
 */
async function named(value: unknown): Promise<readonly [Uint8Array, string]> {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  return [bytes, `${await sha256Hex(bytes)}.hist`];
}

/**
 * A sticky as a checkpoint holds one, with `extra` fields.
 */
function archived(extra: Record<string, unknown> = {}, kind = "sticky") {
  return {
    id: "a",
    kind,
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    title: "",
    parent: null,
    collapsed: false,
    style: {},
    ...extra,
  };
}

/**
 * The fields ADR-0175 added, as a typed checkpoint takes them.
 */
interface Added {
  readonly kind?: string;
  readonly tags?: string[];
  readonly layer?: string;
  readonly target?: string;
}

/**
 * A piece of `format` with one checkpoint holding `block`.
 */
function pieceWith(block: Record<string, unknown>, format = ARCHIVE_FORMAT) {
  return {
    format,
    from: {},
    to: { "1": 1 },
    checkpoints: [{
      hour: CHECKPOINT_MS,
      blocks: [{ id: "a", block }],
      texts: [],
      connectors: [],
      changes: [],
    }],
  };
}

Deno.test("archive fields: a piece keeps tags, layer and target, and reads them back", async () => {
  const board = taggedBoard();
  const piece = buildArchivePiece(board.document.exportSnapshot(), Number.POSITIVE_INFINITY);
  assertEquals(piece.format, 1, "no text on it is formatted");
  const { name, bytes } = await encodeArchivePiece(piece);
  const read = await decodeArchivePiece(bytes, name);
  assertEquals(read, piece);
  const blocks = replayed(read.checkpoints);
  for (const id of ["a", "l", "t"]) {
    const { text: _text, ...fields } = present(board.block(id), id);
    assertEquals(blocks.get(id), fields, id);
  }
});

Deno.test("archive fields: a piece without them reads with no target, Default and no tags", async () => {
  const read = await decodeArchivePiece(...(await named(pieceWith(archived(), 1))));
  const block = replayed(read.checkpoints).get("a");
  assertEquals([block?.tags, block?.layer, block?.target], [undefined, undefined, undefined]);
  assertEquals(block?.kind, "sticky");
});

Deno.test("archive fields: a newer format is refused by name, whatever it holds", async () => {
  const newer = pieceWith(archived({ tags: ["risk"], hologram: true }), ARCHIVE_FORMAT + 1);
  const error = await assertRejects(
    async () => await decodeArchivePiece(...(await named(newer))),
    VaultFileError,
  );
  assertEquals(error.problem, "newer_format");
  assertEquals(error.message.includes(`archive format ${ARCHIVE_FORMAT + 1}`), true);
});

Deno.test("archive fields: a malformed tag list, layer or target is a damaged piece", async () => {
  const hostile: Record<string, unknown>[] = [
    { tags: ["risk", "risk"] },
    { tags: Array.from({ length: MAX_BLOCK_TAGS + 1 }, (_, i) => `t${i}`) },
    { tags: ["not an id"] },
    { tags: "risk" },
    { layer: "a b" },
    { layer: "x".repeat(65) },
    { target: "../../etc/passwd" },
    { target: TARGET.toLowerCase() },
    { kind: "Sticky" },
  ];
  await expectPrototypeUntouched(async () => {
    for (const extra of hostile) {
      const error = await assertRejects(
        async () => await decodeArchivePiece(...(await named(pieceWith(archived(extra))))),
        VaultFileError,
      );
      assertEquals(error.problem, "bad_archive", JSON.stringify(extra));
    }
  });
});

Deno.test("archive fields: tag and layer ids named like inherited properties are data", async () => {
  const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]+$/.test(word));
  await expectPrototypeUntouched(async () => {
    const block = archived({ tags: words.slice(0, MAX_BLOCK_TAGS), layer: "__proto__" });
    const read = await decodeArchivePiece(...(await named(pieceWith(block))));
    const replayedBlock = replayed(read.checkpoints).get("a");
    assertEquals(replayedBlock?.tags, words.slice(0, MAX_BLOCK_TAGS));
    assertEquals(replayedBlock?.layer, "__proto__");
  });
});
