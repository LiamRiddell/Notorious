/**
 * @module
 * The repository's tar writer (tools/tarArchive.ts), which makes the Linux download (#1578): each
 * header is a valid ustar header with its mode, size, fixed time and checksum; file bytes come
 * back whole and padded; the same entries make the same bytes; and a hostile name, a bad mode, a
 * file that gives the wrong number of bytes and a name used twice are each refused.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ArgumentError, FormatError } from "@notorious/validation/errors";
import {
  bytesEntry,
  FIXED_TAR_TIME,
  MAX_TAR_NAME_LENGTH,
  TAR_BLOCK,
  type TarEntry,
  tarEntryProblem,
  tarHeader,
  writeTarGz,
} from "../tarArchive.ts";

/**
 * One entry read back from a tar stream.
 */
interface ReadEntry {
  readonly name: string;
  readonly mode: number;
  readonly size: number;
  readonly time: number;
  readonly type: string;
  readonly content: Uint8Array;
}

/**
 * A header's text field: the bytes up to the first NUL.
 */
function field(header: Uint8Array, at: number, width: number): string {
  const bytes = header.subarray(at, at + width);
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(end === -1 ? bytes : bytes.subarray(0, end));
}

/**
 * Reads every entry of an uncompressed tar, checking each header's checksum and the closing
 * blocks.
 */
function readTar(tar: Uint8Array): ReadEntry[] {
  const entries: ReadEntry[] = [];
  let at = 0;
  while (tar.subarray(at, at + TAR_BLOCK).some((byte) => byte !== 0)) {
    const header = tar.subarray(at, at + TAR_BLOCK);
    const blank = new Uint8Array(header);
    blank.fill(0x20, 148, 156);
    assertEquals(parseInt(field(header, 148, 8), 8), blank.reduce((sum, byte) => sum + byte, 0));
    assertEquals(field(header, 257, 6), "ustar");
    const size = parseInt(field(header, 124, 12), 8);
    entries.push({
      name: field(header, 0, 100),
      mode: parseInt(field(header, 100, 8), 8),
      size,
      time: parseInt(field(header, 136, 12), 8),
      type: String.fromCharCode(header[156] ?? 0),
      content: tar.slice(at + TAR_BLOCK, at + TAR_BLOCK + size),
    });
    at += TAR_BLOCK + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
  }
  assertEquals(tar.length, at + TAR_BLOCK * 2, "two empty blocks end the archive");
  return entries;
}

/**
 * Writes entries into memory and gives back the gzip bytes and the tar inside them.
 */
async function written(
  entries: readonly TarEntry[],
): Promise<{ gzip: Uint8Array; tar: Uint8Array }> {
  const chunks: Uint8Array[] = [];
  await writeTarGz(entries, new WritableStream({ write: (chunk) => void chunks.push(chunk) }));
  const gzip = new Uint8Array(
    await new Blob(chunks.map((chunk) => new Uint8Array(chunk))).arrayBuffer(),
  );
  const stream = new Blob([gzip]).stream().pipeThrough(new DecompressionStream("gzip"));
  return { gzip, tar: new Uint8Array(await new Response(stream).arrayBuffer()) };
}

const encoder = new TextEncoder();

Deno.test("writeTarGz: a folder and files come back with their modes, sizes and bytes", async () => {
  const program = new Uint8Array(1_500).map((_, index) => index % 251);
  const { tar } = await written([
    { kind: "folder", name: "notorious", mode: 0o755 },
    bytesEntry("notorious/notorious", 0o755, program),
    bytesEntry("notorious/LICENSE", 0o644, encoder.encode("AGPL\n")),
    bytesEntry("notorious/empty", 0o644, new Uint8Array()),
  ]);
  const entries = readTar(tar);
  assertEquals(entries.map((entry) => [entry.name, entry.type, entry.mode, entry.size]), [
    ["notorious/", "5", 0o755, 0],
    ["notorious/notorious", "0", 0o755, 1_500],
    ["notorious/LICENSE", "0", 0o644, 5],
    ["notorious/empty", "0", 0o644, 0],
  ]);
  assertEquals(entries[1]?.content, program);
  assertEquals(new TextDecoder().decode(entries[2]?.content), "AGPL\n");
  for (const entry of entries) assertEquals(entry.time, FIXED_TAR_TIME);
});

Deno.test("writeTarGz: the same entries make the same bytes", async () => {
  const entries = () => [bytesEntry("a/b.txt", 0o644, encoder.encode("same"))];
  const first = await written(entries());
  const second = await written(entries());
  assertEquals(first.gzip, second.gzip);
  // A file of exactly one block needs no padding; one byte more needs a whole block.
  for (const size of [TAR_BLOCK, TAR_BLOCK + 1]) {
    const { tar } = await written([bytesEntry("block", 0o644, new Uint8Array(size).fill(7))]);
    assertEquals(readTar(tar)[0]?.content.length, size);
  }
});

Deno.test("writeTarGz streams a file of many chunks and refuses one whose size changed", async () => {
  const chunk = new Uint8Array(1_000).fill(1);
  const chunked = (count: number, size: number): TarEntry => ({
    kind: "file",
    name: "big",
    mode: 0o644,
    size,
    open: () => Promise.resolve(ReadableStream.from(Array.from({ length: count }, () => chunk))),
  });
  const { tar } = await written([chunked(5, 5_000)]);
  assertEquals(readTar(tar)[0]?.size, 5_000);
  await assertRejects(() => written([chunked(4, 5_000)]), FormatError);
  await assertRejects(() => written([chunked(6, 5_000)]), FormatError);
});

Deno.test("tarEntryProblem refuses hostile, oversized and look-alike names", () => {
  const refused = [
    // A percent-encoded escape is an ordinary name in a tar, which decodes nothing.
    ...PATH_ESCAPES.filter((path) => !path.includes("%")),
    // Script-shaped plain ASCII is a harmless name; every other edge (empty, oversized, control,
    // spaces, other scripts, broken surrogates) is refused.
    ...TEXT_EDGES.filter((text) => !/^[\x21-\x7e]{1,100}$/.test(text)),
    "<script>",
    "/etc/passwd",
    "a/../b",
    "a\\b",
    "with space",
    `caf${String.fromCodePoint(0xe9)}`,
    `a${String.fromCodePoint(0x200b)}b`, // a zero-width space
    `${String.fromCodePoint(0x430)}pp`, // a Cyrillic a
    "x".repeat(MAX_TAR_NAME_LENGTH + 1),
  ];
  assertEquals(tarEntryProblem(bytesEntry("%2e%2e", 0o644, new Uint8Array())), undefined);
  for (const name of refused) {
    const problem = tarEntryProblem({
      kind: "file",
      name,
      mode: 0o644,
      size: 0,
      open: () => Promise.resolve(new Blob([]).stream()),
    });
    assert(problem !== undefined, JSON.stringify(name).slice(0, 60));
  }
  // A folder's trailing slash counts against the field.
  assert(tarEntryProblem({ kind: "folder", name: "x".repeat(MAX_TAR_NAME_LENGTH), mode: 0o755 }));
  assertEquals(tarEntryProblem({ kind: "folder", name: "x".repeat(99), mode: 0o755 }), undefined);
  // Prototype words are ordinary file names in an archive: judged by shape, never special.
  for (const word of PROTOTYPE_WORDS.filter((word) => /^[A-Za-z_]+$/.test(word))) {
    assertEquals(tarEntryProblem(bytesEntry(word, 0o644, new Uint8Array())), undefined, word);
  }
});

Deno.test("tarEntryProblem refuses a mode past the permission bits and an impossible size", () => {
  for (const mode of [-1, 0o1000, 0o4755, 1.5, Number.NaN]) {
    assert(tarEntryProblem({ kind: "folder", name: "a", mode }), String(mode));
  }
  for (const size of [-1, 1.5, 0o100000000000, Number.MAX_SAFE_INTEGER + 2]) {
    const entry: TarEntry = {
      kind: "file",
      name: "a",
      mode: 0o644,
      size,
      open: () => Promise.resolve(new Blob([]).stream()),
    };
    assert(tarEntryProblem(entry), String(size));
  }
});

Deno.test("writeTarGz refuses a bad entry or a repeated name before writing anything", async () => {
  let wrote = false;
  const output = () => new WritableStream<Uint8Array>({ write: () => void (wrote = true) });
  await assertRejects(
    () => writeTarGz([bytesEntry("../escape", 0o644, new Uint8Array())], output()),
    ArgumentError,
  );
  await assertRejects(
    () =>
      writeTarGz([
        bytesEntry("same", 0o644, new Uint8Array()),
        bytesEntry("same", 0o755, new Uint8Array()),
      ], output()),
    ArgumentError,
  );
  assertEquals(wrote, false);
});

Deno.test("tarHeader writes the type, the magic and a closing NUL in each number", () => {
  const header = tarHeader(bytesEntry("n", 0o755, new Uint8Array(9)));
  assertEquals(header.length, TAR_BLOCK);
  assertEquals(field(header, 100, 8), "0000755");
  assertEquals(field(header, 124, 12), "00000000011");
  assertEquals(header[156], 0x30);
  assertEquals(field(header, 263, 2), "00");
  assertEquals(field(tarHeader({ kind: "folder", name: "d", mode: 0o755 }), 0, 100), "d/");
});
