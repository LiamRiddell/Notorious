/**
 * @module
 * A preview picture is kept with the stamp of the board it was painted for (#160, ADR-0280): a
 * picture for another stamp is out of date, the change counter orders only pictures of one board
 * state, and a stamp in a file is read like everything else in it, never trusted.
 */
import { assert, assertEquals } from "@std/assert";
import { encodeBase64 } from "@std/encoding";
import type { BoardPreviewView } from "@notorious/protocol";
import {
  BoardPreviews,
  decodePreview,
  encodePreview,
  MemoryPreviewStore,
  type PreviewFile,
  STAMP_PATTERN,
} from "../src/boardPreview.ts";

const VAULT = "01JB8Q00000000000000000V1T";
const BOARD = "01JB8Q00000000000000000BRD";
const AREA = { x: 0, y: 0, w: 100, h: 50 };

function pngOf(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(49);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  new DataView(bytes.buffer).setUint32(8, 13);
  bytes.set(new TextEncoder().encode("IHDR"), 12);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

function view(seq: number): BoardPreviewView {
  return {
    look: "light",
    seq,
    area: AREA,
    width: 64,
    height: 32,
    data: encodeBase64(pngOf(64, 32)),
  };
}

Deno.test("a stamp is written into the file and read back", () => {
  const file: PreviewFile = {
    look: "light",
    seq: 3,
    area: AREA,
    width: 64,
    height: 32,
    png: pngOf(64, 32),
    stamp: "0123456789abcdef0123456789abcdef",
  };
  const read = decodePreview(BOARD, "light", encodePreview(BOARD, file));
  assertEquals(read?.stamp, file.stamp);
  const { stamp: _stamp, ...plain } = file;
  const without = decodePreview(BOARD, "light", encodePreview(BOARD, plain));
  assertEquals(without?.stamp, undefined);
});

Deno.test("a hostile stamp in a file header makes the file read as none", () => {
  const good = encodePreview(BOARD, {
    look: "light",
    seq: 1,
    area: AREA,
    width: 64,
    height: 32,
    png: pngOf(64, 32),
    stamp: "abc",
  });
  const text = new TextDecoder().decode(
    good.subarray(7, 7 + ((good[5] ?? 0) << 8 | (good[6] ?? 0))),
  );
  for (const stamp of ["../../x", "ABC", "<script>", "a".repeat(65), "", "__proto__"]) {
    const header = new TextEncoder().encode(text.replace('"abc"', JSON.stringify(stamp)));
    const bytes = new Uint8Array(7 + header.length + 49);
    bytes.set(good.subarray(0, 5), 0);
    bytes[5] = header.length >> 8;
    bytes[6] = header.length & 0xff;
    bytes.set(header, 7);
    bytes.set(pngOf(64, 32), 7 + header.length);
    assertEquals(decodePreview(BOARD, "light", bytes), null, stamp);
  }
});

Deno.test("save refuses a stamp that is not a stamp and keeps nothing", async () => {
  const previews = new BoardPreviews(new MemoryPreviewStore());
  for (const stamp of ["", "../x", "UPPER", "a".repeat(65), "g0"]) {
    assertEquals(await previews.save(VAULT, BOARD, view(1), stamp), false, stamp);
  }
  assertEquals(await previews.read(VAULT, BOARD, "light"), null);
  assert(STAMP_PATTERN.test("0f"));
});

Deno.test("a picture for another stamp replaces the kept one even with a lower counter", async () => {
  const previews = new BoardPreviews(new MemoryPreviewStore());
  assert(await previews.save(VAULT, BOARD, view(40), "aa"));
  // The same board state, an older counter: refused as before.
  assertEquals(await previews.save(VAULT, BOARD, view(2), "aa"), false);
  assertEquals((await previews.read(VAULT, BOARD, "light"))?.seq, 40);
  // The board was changed (another stamp) and opened again, so its counter began at zero.
  assert(await previews.save(VAULT, BOARD, view(2), "bb"));
  const kept = await previews.read(VAULT, BOARD, "light");
  assertEquals([kept?.seq, kept?.stamp], [2, "bb"]);
});

Deno.test("a picture with no stamp is ordered by the counter alone, as before", async () => {
  const previews = new BoardPreviews(new MemoryPreviewStore());
  assert(await previews.save(VAULT, BOARD, view(5)));
  assertEquals(await previews.save(VAULT, BOARD, view(4)), false);
  assert(await previews.save(VAULT, BOARD, view(6)));
});

Deno.test("needsPaint: none, another stamp and a damaged file need a picture; the same stamp and an unstamped one do not", async () => {
  const store = new MemoryPreviewStore();
  const previews = new BoardPreviews(store);
  assertEquals(await previews.needsPaint(VAULT, BOARD, "light", "aa"), true);
  await previews.save(VAULT, BOARD, view(1), "aa");
  assertEquals(await previews.needsPaint(VAULT, BOARD, "light", "aa"), false);
  assertEquals(await previews.needsPaint(VAULT, BOARD, "light", "bb"), true);
  assertEquals(await previews.needsPaint(VAULT, BOARD, "dark", "aa"), true, "the other look");
  await store.write(VAULT, BOARD, "light", new Uint8Array([1, 2, 3]));
  assertEquals(await previews.needsPaint(VAULT, BOARD, "light", "aa"), true, "damaged");
  const plain = new BoardPreviews(new MemoryPreviewStore());
  await plain.save(VAULT, BOARD, view(1));
  assertEquals(await plain.needsPaint(VAULT, BOARD, "light", "aa"), false, "cannot be judged");
});
