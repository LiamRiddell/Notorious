/**
 * @module
 * The history archive keeps a block's reactions (#894, ADR-0184): the reactions read back as the
 * board held them; a piece with none reads with none; a newer format is refused; and a malformed
 * reaction is a damaged piece.
 */
import "#sticky-kind";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, type HistoryBlock, type HistoryChange } from "@notorious/model";
import { MAX_BLOCK_REACTIONS, MAX_REACTORS, type Reactor } from "@notorious/protocol";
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

const THUMBS_UP = "\u{1F44D}";
const ANA: Reactor = { kind: "person", name: "Ana" };

/**
 * A board with a sticky that Ana and an agent reacted to.
 */
function reactedBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.setReaction("a", THUMBS_UP, { kind: "person", name: "Ana" }, true);
  board.setReaction("a", THUMBS_UP, { kind: "agent", name: "Scribe" }, true);
  board.commit("reacted");
  return board;
}

/**
 * Every block the checkpoints' changes leave, as a replay reads them.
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
function archived(extra: Record<string, unknown> = {}) {
  return {
    id: "a",
    kind: "sticky",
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
 * A piece of `format` with one checkpoint holding `block`, from `from` to `to`.
 */
function pieceWith(
  block: Record<string, unknown>,
  format = ARCHIVE_FORMAT,
  from: Record<string, number> = {},
  to: Record<string, number> = { "1": 1 },
) {
  return {
    format,
    from,
    to,
    checkpoints: [{
      hour: CHECKPOINT_MS,
      blocks: [{ id: "a", block }],
      texts: [],
      connectors: [],
      changes: [],
    }],
  };
}

Deno.test("archive reactions: a piece keeps them and reads them back", async () => {
  const board = reactedBoard();
  const piece = buildArchivePiece(board.document.exportSnapshot(), Number.POSITIVE_INFINITY);
  assertEquals(piece.format, 1, "no text on it is formatted");
  const { name, bytes } = await encodeArchivePiece(piece);
  assertEquals(await decodeArchivePiece(bytes, name), piece);
  const held = replayed(piece.checkpoints).get("a");
  assertEquals(held?.reactions, [{
    emoji: THUMBS_UP,
    by: [{ kind: "agent", name: "Scribe" }, ANA],
  }]);
});

Deno.test("archive reactions: a piece whose blocks hold none reads with none", async () => {
  const read = await decodeArchivePiece(...(await named(pieceWith(archived(), ARCHIVE_FORMAT))));
  assertEquals(replayed(read.checkpoints).get("a")?.reactions, undefined);
});

Deno.test("archive reactions: a newer format is refused by name", async () => {
  const newer = pieceWith(archived({ reactions: [] }), ARCHIVE_FORMAT + 1);
  const error = await assertRejects(
    async () => await decodeArchivePiece(...(await named(newer))),
    VaultFileError,
  );
  assertEquals(error.problem, "newer_format");
});

Deno.test("archive reactions: a malformed reaction is a damaged piece", async () => {
  const hostile: unknown[] = [
    "x",
    [{ emoji: "no", by: [ANA] }],
    [{ emoji: THUMBS_UP, by: [] }],
    [{ emoji: THUMBS_UP, by: [{ kind: "robot", name: "x" }] }],
    [{
      emoji: THUMBS_UP,
      by: Array.from({ length: MAX_REACTORS + 1 }, (_, at) => ({ kind: "person", name: `p${at}` })),
    }],
    Array.from({ length: MAX_BLOCK_REACTIONS + 1 }, () => ({ emoji: THUMBS_UP, by: [ANA] })),
  ];
  await expectPrototypeUntouched(async () => {
    for (const reactions of hostile) {
      const error = await assertRejects(
        async () => await decodeArchivePiece(...(await named(pieceWith(archived({ reactions }))))),
        VaultFileError,
      );
      assertEquals(error.problem, "bad_archive", JSON.stringify(reactions).slice(0, 80));
    }
  });
});

Deno.test("archive reactions: reactor names like inherited properties are data", async () => {
  await expectPrototypeUntouched(async () => {
    const by = PROTOTYPE_WORDS.slice(0, MAX_REACTORS).map((name) => ({ kind: "person", name }));
    const read = await decodeArchivePiece(
      ...(await named(pieceWith(archived({ reactions: [{ emoji: THUMBS_UP, by }] })))),
    );
    const names = replayed(read.checkpoints).get("a")?.reactions?.[0]?.by.map((who) => who.name);
    assert(names !== undefined && names.length === by.length);
  });
});
