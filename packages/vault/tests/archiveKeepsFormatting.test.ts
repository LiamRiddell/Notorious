/**
 * @module
 * The history archive keeps how a block's text was formatted (#3999, ADR-0121): the bold, the links,
 * the bullets and the ticks read back as the board held them, through a piece on disk and through a
 * year's folding. A piece with none of them is written as format 1, which an older build reads. A
 * mark that does not fit its text is left out of the replay, and one of the wrong shape is a damaged
 * piece.
 */
import "#sticky-kind";
import { assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import {
  ARCHIVE_FORMAT,
  archiveFormatOf,
  buildArchivePiece,
  canonicalJson,
  changesOfCheckpoint,
  type Checkpoint,
  CHECKPOINT_MS,
  checkpointsOf,
  decodeArchivePiece,
  encodeArchivePiece,
  foldPieces,
  sha256Hex,
  VaultFileError,
} from "../module.ts";

const SITE = "https://example.com/anna";
const TEXT = "Book the hotel\nCall the bank";

/**
 * A board with a bold sticky that holds a link, a checklist with a tick, and a plain sticky.
 */
function formattedBoard(): Board {
  const board = plainBoard();
  board.markText("s", 0, 9, "bold", true);
  board.markText("s", 5, 9, "link", SITE);
  board.setList("t", 0, 28, "check");
  board.setList("t", 0, 0, "checked");
  board.commit("formatted");
  return board;
}

/**
 * The same board before anything on it was formatted.
 */
function plainBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Ring Anna" });
  board.addBlock({ id: "p", kind: "sticky", x: 300, y: 0, w: 200, h: 200, text: "Plain" });
  board.addBlock({ id: "t", kind: "textBlock", x: 0, y: 300, w: 200, h: 80, text: TEXT });
  board.commit("words");
  return board;
}

/**
 * Each block's text and format as the checkpoints' changes leave them.
 */
function replayed(checkpoints: readonly Checkpoint[]): Record<string, unknown> {
  const words = new Map<string, unknown>();
  for (const change of checkpoints.flatMap(changesOfCheckpoint)) {
    for (const [id, text] of change.texts) words.set(id, { text, ...change.formats?.get(id) });
  }
  return Object.fromEntries(words);
}

/**
 * What the board holds of the same.
 */
function live(board: Board): Record<string, unknown> {
  return Object.fromEntries(
    [...board.blocks().values()].map(({ id, text, marks, lines }) => [id, {
      text,
      ...(marks === undefined ? {} : { marks }),
      ...(lines === undefined ? {} : { lines }),
    }]),
  );
}

/**
 * Bytes and a file name for any value written as a piece.
 */
async function named(value: unknown): Promise<readonly [Uint8Array, string]> {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  return [bytes, `${await sha256Hex(bytes)}.hist`];
}

/**
 * A piece whose one checkpoint holds the text block `t` with `format` beside its text.
 */
function pieceWith(format: Record<string, unknown>, kind = "textBlock") {
  const place = { x: 0, y: 0, w: 1, h: 1 };
  const block = { id: "t", kind, ...place, title: "", parent: null, collapsed: false, style: {} };
  return {
    format: ARCHIVE_FORMAT,
    from: {},
    to: { "1": 1 },
    checkpoints: [{
      hour: CHECKPOINT_MS,
      blocks: [{ id: "t", block }],
      texts: [{ id: "t", text: TEXT, ...format }],
      connectors: [],
      changes: [],
    }],
  };
}

Deno.test("archive formatting: a piece keeps bold, a link and ticks and reads them back", async () => {
  const board = formattedBoard();
  const piece = buildArchivePiece(board.document.exportSnapshot(), Number.POSITIVE_INFINITY);
  assertEquals(piece.format, ARCHIVE_FORMAT);
  const { name, bytes } = await encodeArchivePiece(piece);
  const read = await decodeArchivePiece(bytes, name);
  assertEquals(read, piece);
  assertEquals(replayed(read.checkpoints), live(board));
});

Deno.test("archive formatting: a piece with none is format 1, which an older build reads", () => {
  const plain = buildArchivePiece(
    plainBoard().document.exportSnapshot(),
    Number.POSITIVE_INFINITY,
  );
  assertEquals(plain.format, 1);
  assertEquals(Object.keys(present(plain.checkpoints[0]?.texts[0], "a text")), ["id", "text"]);
  assertEquals(archiveFormatOf([]), 1);
});

Deno.test("archive formatting: a year's folding keeps the day's end, and the format it needs", () => {
  const board = formattedBoard();
  const bytes = board.document.exportSnapshot();
  const whole = buildArchivePiece(bytes, Number.POSITIVE_INFINITY);
  const folded = present(foldPieces([whole, { ...whole, checkpoints: [] }]), "folded");
  assertEquals(folded.format, ARCHIVE_FORMAT);
  assertEquals(replayed(folded.checkpoints), live(board));
  const plain = buildArchivePiece(plainBoard().document.exportSnapshot(), 9);
  assertEquals(present(foldPieces([plain, plain]), "folded").format, 1);
});

Deno.test("archive formatting: the hour's end is kept, bold that came and went leaving none", () => {
  const texts = new Map([["s", "Ring Anna"]]);
  const change = { peer: "1", counter: 0, length: 1, time: CHECKPOINT_MS, message: null };
  const empty = { blocks: new Map(), connectors: new Map() };
  const bold = new Map([["s", { marks: [{ from: 0, to: 9, mark: "bold" }] as const }]]);
  const [hour] = checkpointsOf([
    { ...change, ...empty, texts, formats: bold },
    { ...change, ...empty, texts },
  ]);
  assertEquals(hour?.texts, [{ id: "s", text: "Ring Anna" }]);
});

Deno.test("archive formatting: a mark that does not fit its text or kind reads as none", async () => {
  await expectPrototypeUntouched(async () => {
    const odd: readonly (readonly [Record<string, unknown>, string])[] = [
      [{ marks: [{ from: 0, to: 9_999, mark: "bold" }] }, "textBlock"],
      [{ marks: [{ from: 0, to: 4, mark: "link", value: "javascript:alert(1)" }] }, "textBlock"],
      [{ lines: [{ line: 7, list: "check" }] }, "textBlock"],
      [{ lines: [{ line: 0, list: "check" }] }, "sticky"],
      [{ marks: [{ from: 0, to: 4, mark: "bold" }] }, "note"],
      [{ marks: [{ from: 0, to: 4, mark: "bold" }] }, "hologram"],
    ];
    for (const [format, kind] of odd) {
      const read = await decodeArchivePiece(...(await named(pieceWith(format, kind))));
      assertEquals(replayed(read.checkpoints), { t: { text: TEXT } }, JSON.stringify(format));
    }
  });
});

Deno.test("archive formatting: a mark of the wrong shape is a damaged piece", async () => {
  await expectPrototypeUntouched(async () => {
    const hostile: unknown[] = [
      "bold",
      [{ from: 0, to: 4 }],
      [{ from: 4, to: 0, mark: "bold" }],
      [{ from: -1, to: 4, mark: "bold" }],
      ...PROTOTYPE_WORDS.map((mark) => [{ from: 0, to: 4, mark }]),
    ];
    for (const marks of hostile) {
      const error = await assertRejects(
        async () => await decodeArchivePiece(...(await named(pieceWith({ marks })))),
        VaultFileError,
      );
      assertEquals(error.problem, "bad_archive", JSON.stringify(marks));
    }
  });
});

Deno.test("archive formatting: a newer format is refused by name", async () => {
  const newer = { ...pieceWith({}), format: ARCHIVE_FORMAT + 1 };
  const error = await assertRejects(
    async () => await decodeArchivePiece(...(await named(newer))),
    VaultFileError,
  );
  assertEquals(error.problem, "newer_format");
});
