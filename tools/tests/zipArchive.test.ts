/**
 * @module
 * The ZIP writer behind the Windows download (tools/zipArchive.ts): an archive it writes is
 * read back here, record by record, as any unzip tool reads it, and its entries come back
 * byte for byte; the same files always make the same bytes; and every unsafe or repeated
 * entry name is refused before anything is written.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { PATH_ESCAPES, present, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { crc32, entryNameProblem, MAX_ENTRY_NAME_LENGTH, zipArchive } from "../zipArchive.ts";

/**
 * One entry read back from an archive.
 */
interface ReadEntry {
  readonly name: string;
  readonly method: number;
  readonly crc: number;
  readonly content: Uint8Array<ArrayBuffer>;
}

/**
 * Inflates raw deflate bytes.
 */
async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Reads an archive the way an unzip tool does: from the end record to the central
 * directory, and from each directory record to its local header and bytes.
 */
async function readArchive(archive: Uint8Array<ArrayBuffer>): Promise<ReadEntry[]> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const end = archive.length - 22;
  assertEquals(view.getUint32(end, true), 0x0605_4b50, "the archive ends with its end record");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries: ReadEntry[] = [];
  for (let i = 0; i < count; i++) {
    assertEquals(view.getUint32(at, true), 0x0201_4b50, "a central directory record");
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const storedSize = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength));
    assertEquals(view.getUint32(offset, true), 0x0403_4b50, "a local header where it says");
    assertEquals(view.getUint16(offset + 6, true) & 0x0800, 0x0800, "the name is marked UTF-8");
    const start = offset + 30 + view.getUint16(offset + 26, true);
    const stored = archive.subarray(start, start + storedSize);
    const content = method === 8 ? await inflate(stored) : stored.slice();
    entries.push({ name, method, crc, content });
    at += 46 + nameLength;
  }
  return entries;
}

Deno.test("crc32 matches the published check values", () => {
  assertEquals(crc32(new Uint8Array()), 0);
  assertEquals(crc32(new TextEncoder().encode("123456789")), 0xcbf4_3926);
  assertEquals(
    crc32(new TextEncoder().encode("The quick brown fox jumps over the lazy dog")),
    0x414f_a339,
  );
});

Deno.test("zipArchive: every entry reads back byte for byte, deflated or stored", async () => {
  const repeated = new TextEncoder().encode("Notorious ".repeat(5_000));
  const random = crypto.getRandomValues(new Uint8Array(4_096));
  const archive = await zipArchive([
    { name: "notorious.exe", content: repeated },
    { name: "notorious.dll", content: random },
    { name: "empty.txt", content: new Uint8Array() },
    { name: "fonts/cjk/note.md", content: new TextEncoder().encode("folders are kept") },
  ]);
  const entries = await readArchive(archive);
  assertEquals(entries.map((entry) => entry.name), [
    "notorious.exe",
    "notorious.dll",
    "empty.txt",
    "fonts/cjk/note.md",
  ]);
  assertEquals(present(entries[0]).method, 8, "text that repeats is deflated");
  assertEquals(present(entries[1]).method, 0, "random bytes deflate larger, so they are stored");
  assertEquals(present(entries[0]).content, repeated);
  assertEquals(present(entries[1]).content, random);
  assertEquals(present(entries[2]).content.length, 0);
  for (const entry of entries) assertEquals(entry.crc, crc32(entry.content));
  assert(archive.length < repeated.length, "the archive is smaller than what it holds");
});

Deno.test("zipArchive: the same files always make the same bytes", async () => {
  const files = [
    { name: "LICENSE", content: new TextEncoder().encode("AGPL-3.0\n".repeat(100)) },
    { name: "AppIcon.ico", content: new Uint8Array([0, 0, 1, 0, 1, 0]) },
  ];
  const first = await zipArchive(files);
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  assertEquals(await zipArchive(files), first, "no clock time is written");
});

Deno.test("zipArchive: an empty list makes an empty archive an unzip tool still reads", async () => {
  const archive = await zipArchive([]);
  assertEquals(archive.length, 22);
  assertEquals(await readArchive(archive), []);
});

Deno.test("zipArchive: a name that matches another, ignoring case, is refused", async () => {
  const content = new Uint8Array([1]);
  await assertRejects(
    () => zipArchive([{ name: "LICENSE", content }, { name: "license", content }]),
    Error,
    "two entries have this name",
  );
});

Deno.test("entryNameProblem: a path that leaves the folder is refused, never cleaned", () => {
  for (const name of PATH_ESCAPES) {
    const problem = entryNameProblem(name);
    if (problem !== undefined) continue;
    // A name that passes is one every unzip tool writes inside the folder, as it is.
    assert(!name.split("/").includes(".."), `${name} passed with a ".." part`);
    assert(!name.startsWith("/") && !name.includes("\\"), `${name} passed as a path`);
  }
  for (const name of ["../outside", "/etc/passwd", "C:\\Windows\\system.ini", "a/./b", "a//b"]) {
    assert(entryNameProblem(name) !== undefined, `${name} is refused`);
  }
});

Deno.test("entryNameProblem: hidden, broken, control and over-long names are refused", () => {
  for (
    const name of ["", "a\u200Bb", "\u202Eevil.txt", "\uFEFFbom", "\u0000nul", "\uD800", "a\tb"]
  ) {
    assert(entryNameProblem(name) !== undefined, `${JSON.stringify(name)} is refused`);
  }
  for (const name of ["<script>alert(1)</script>", "con:", "what?", "trailing.", "space "]) {
    assert(entryNameProblem(name) !== undefined, `${name} is refused`);
  }
  assertEquals(entryNameProblem("x".repeat(MAX_ENTRY_NAME_LENGTH)), undefined);
  assert(entryNameProblem("x".repeat(MAX_ENTRY_NAME_LENGTH + 1)) !== undefined);
  assert(entryNameProblem("\u00e9".repeat(128)) !== undefined, "the limit counts UTF-8 bytes");
  for (const name of TEXT_EDGES) {
    const problem = entryNameProblem(name);
    assert(problem === undefined || problem.length < 400, "a refusal names the entry briefly");
  }
});

Deno.test("entryNameProblem: prototype names are ordinary file names", async () => {
  for (const name of PROTOTYPE_WORDS) assertEquals(entryNameProblem(name), undefined);
  const archive = await zipArchive(
    PROTOTYPE_WORDS.map((name) => ({ name, content: new TextEncoder().encode(name) })),
  );
  const entries = await readArchive(archive);
  assertEquals(entries.map((entry) => entry.name), [...PROTOTYPE_WORDS]);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("zipArchive: an unsafe name stops the archive before anything is written", async () => {
  await assertRejects(
    () =>
      zipArchive([{ name: "ok.txt", content: new Uint8Array() }, {
        name: "../evil",
        content: new Uint8Array(),
      }]),
    Error,
    "..",
  );
  assertThrows(() => {
    const problem = entryNameProblem("..\\evil");
    if (problem !== undefined) throw new Error(problem);
  }, Error);
});

/**
 * Each central directory record's "version made by" host byte and Unix mode, as an unzip tool
 * reads them from the end of the archive.
 */
function readModes(
  archive: Uint8Array<ArrayBuffer>,
): Array<{ name: string; host: number; mode: number }> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const end = archive.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const modes: Array<{ name: string; host: number; mode: number }> = [];
  for (let i = 0; i < count; i++) {
    const nameLength = view.getUint16(at + 28, true);
    modes.push({
      name: new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength)),
      host: view.getUint16(at + 4, true) >> 8,
      mode: view.getUint32(at + 38, true) >>> 16,
    });
    at += 46 + nameLength;
  }
  return modes;
}

Deno.test("zipArchive: an entry with a mode is recorded as a Unix regular file with it", async () => {
  const content = new TextEncoder().encode("launcher");
  const archive = await zipArchive([
    { name: "app/launcher", content, mode: 0o755 },
    { name: "app/data.txt", content, mode: 0o644 },
    { name: "LICENSE", content },
  ]);
  assertEquals(readModes(archive), [
    { name: "app/launcher", host: 3, mode: 0o100755 },
    { name: "app/data.txt", host: 3, mode: 0o100644 },
    { name: "LICENSE", host: 0, mode: 0 },
  ]);
  assertEquals((await readArchive(archive)).map((entry) => entry.content), [
    content,
    content,
    content,
  ]);
});

Deno.test("zipArchive: an entry with no mode is written as it always was", async () => {
  const archive = await zipArchive([{ name: "a.txt", content: new Uint8Array([1, 2, 3]) }]);
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const directory = view.getUint32(archive.length - 22 + 16, true);
  assertEquals(view.getUint16(directory + 4, true), 20, "made by MS-DOS, version 2.0");
  assertEquals(view.getUint32(directory + 38, true), 0, "no external attributes");
});

Deno.test("zipArchive: a mode that is not Unix permission bits is refused", async () => {
  const content = new Uint8Array([1]);
  for (const mode of [-1, 0o10000, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assertRejects(
      () => zipArchive([{ name: "a", content, mode }]),
      Error,
      "not a Unix mode",
    );
  }
  assertEquals((await zipArchive([{ name: "a", content, mode: 0o7777 }])).length > 22, true);
});
