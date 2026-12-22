/**
 * @module
 * Tests for the ZIP reader (tools/zipReader.ts, ADR-0346): what the writer makes reads back byte
 * for byte, and archives from outside are refused with a typed error when they are cut short,
 * lie about a size or a checksum, hold a name that leaves the folder, repeat a name, use ZIP64 or
 * encryption, or inflate to more than they declare.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  ArgumentError,
  FormatError,
  LimitExceededError,
  NotSupportedError,
} from "@notorious/validation/errors";
import { PATH_ESCAPES, PROTOTYPE_WORDS } from "#test-kit";
import { crc32, zipArchive } from "../zipArchive.ts";
import { readZip, type ZipLimits } from "../zipReader.ts";

const LIMITS: ZipLimits = { maxEntries: 8, maxEntryBytes: 1 << 20, maxTotalBytes: 1 << 22 };

/**
 * One entry of a hand-built archive, with every number the reader checks settable.
 */
interface RawEntry {
  readonly name: string | Uint8Array;
  readonly stored: Uint8Array;
  readonly method?: number;
  readonly crc?: number;
  readonly size?: number;
  readonly compressedSize?: number;
  readonly flags?: number;
  readonly zip64?: boolean;
}

/**
 * Writes a little-endian number into a list of bytes.
 */
function number(value: number, bytes: number): number[] {
  return Array.from({ length: bytes }, (_, index) => Math.floor(value / 2 ** (8 * index)) & 0xff);
}

/**
 * Builds an archive by hand, so a test can make it lie.
 */
function rawZip(
  entries: readonly RawEntry[],
  tail: { count?: number; offset?: number } = {},
): Uint8Array {
  // Local records first, remembering each offset, then the central directory, then the end record.
  const local: number[] = [];
  const central: number[] = [];
  for (const entry of entries) {
    const name = typeof entry.name === "string" ? new TextEncoder().encode(entry.name) : entry.name;
    const offset = local.length;
    const crc = entry.crc ?? crc32(entry.stored);
    const size = entry.size ?? entry.stored.length;
    const compressed = entry.compressedSize ?? entry.stored.length;
    const method = entry.method ?? 0;
    const flags = entry.flags ?? 0;
    local.push(
      ...number(0x04034b50, 4),
      ...number(20, 2),
      ...number(flags, 2),
      ...number(method, 2),
    );
    local.push(...number(0, 4), ...number(crc, 4), ...number(compressed, 4), ...number(size, 4));
    local.push(...number(name.length, 2), ...number(0, 2), ...name, ...entry.stored);
    central.push(...number(0x02014b50, 4), ...number(20, 2), ...number(20, 2), ...number(flags, 2));
    central.push(...number(method, 2), ...number(0, 4), ...number(crc, 4));
    central.push(...number(entry.zip64 ? 0xffffffff : compressed, 4), ...number(size, 4));
    central.push(...number(name.length, 2), ...number(0, 2), ...number(0, 2), ...number(0, 2));
    central.push(...number(0, 2), ...number(0, 4), ...number(offset, 4), ...name);
  }
  const end = [
    ...number(0x06054b50, 4),
    ...number(0, 2),
    ...number(0, 2),
    ...number(tail.count ?? entries.length, 2),
    ...number(tail.count ?? entries.length, 2),
    ...number(central.length, 4),
    ...number(tail.offset ?? local.length, 4),
    ...number(0, 2),
  ];
  return new Uint8Array([...local, ...central, ...end]);
}

const HELLO = new TextEncoder().encode("hello, signed world");

Deno.test("readZip: what the writer makes reads back byte for byte, deflated or stored", async () => {
  const compressible = new TextEncoder().encode("abc".repeat(5000));
  const noise = crypto.getRandomValues(new Uint8Array(3000));
  const archive = await zipArchive([
    { name: "a.txt", content: compressible },
    { name: "folder/b.bin", content: noise },
    { name: "empty", content: new Uint8Array(0) },
  ]);
  const entries = await readZip(archive, LIMITS);
  assertEquals(entries.map((entry) => entry.name), ["a.txt", "folder/b.bin", "empty"]);
  assertEquals(entries[0]?.content, compressible);
  assertEquals(entries[1]?.content, noise);
  assertEquals(entries[2]?.content.length, 0);
});

Deno.test("readZip: an empty archive reads as no entries", async () => {
  assertEquals(await readZip(await zipArchive([]), LIMITS), []);
});

Deno.test("readZip: input that is not an archive, or is cut short, is a FormatError", async () => {
  const archive = await zipArchive([{ name: "a", content: HELLO }]);
  for (
    const bad of [
      new Uint8Array(0),
      new Uint8Array(10),
      HELLO,
      archive.subarray(0, archive.length - 5),
    ]
  ) {
    await assertRejects(() => readZip(bad, LIMITS), FormatError);
  }
  // Every shorter prefix of a real archive is refused, never read past its end.
  for (let length = 0; length < archive.length; length += 7) {
    await assertRejects(() => readZip(archive.subarray(0, length), LIMITS), Error);
  }
});

Deno.test("readZip: a flipped byte in an entry is a FormatError, not wrong bytes", async () => {
  const stored = crypto.getRandomValues(new Uint8Array(500));
  const archive = await zipArchive([{ name: "a.bin", content: stored }]);
  const damaged = archive.slice();
  damaged[30 + "a.bin".length + 200] = (damaged[30 + "a.bin".length + 200] ?? 0) ^ 0xff;
  await assertRejects(() => readZip(damaged, LIMITS), FormatError, "checksum");
});

Deno.test("readZip: a name that leaves the folder, or breaks the writer's rules, is refused", async () => {
  // "%2e%2e/outside" is an ordinary name: nothing here decodes percent signs.
  const names = [
    ...PATH_ESCAPES.filter((name) => !name.startsWith("%")),
    "/absolute",
    "a\\b",
    "x/../y",
    "con\u0000trol",
    "dir/",
    "a‮b",
  ];
  for (const name of names) {
    await assertRejects(
      () => readZip(rawZip([{ name, stored: HELLO }]), LIMITS),
      Error,
      "",
    );
  }
  await assertRejects(
    () => readZip(rawZip([{ name: "../notorious.exe", stored: HELLO }]), LIMITS),
    ArgumentError,
  );
  await assertRejects(
    () => readZip(rawZip([{ name: new Uint8Array([0xff, 0xfe, 0x41]), stored: HELLO }]), LIMITS),
    FormatError,
    "UTF-8",
  );
});

Deno.test("readZip: prototype names are ordinary names", async () => {
  const entries = await readZip(
    rawZip(PROTOTYPE_WORDS.map((name) => ({ name, stored: HELLO }))),
    { ...LIMITS, maxEntries: 64 },
  );
  assertEquals(entries.map((entry) => entry.name), [...PROTOTYPE_WORDS]);
});

Deno.test("readZip: a repeated name, ignoring case, is refused", async () => {
  await assertRejects(
    () =>
      readZip(rawZip([{ name: "a.exe", stored: HELLO }, { name: "A.EXE", stored: HELLO }]), LIMITS),
    FormatError,
    "twice",
  );
});

Deno.test("readZip: limits on the entries, an entry and the whole are enforced", async () => {
  const many = rawZip(
    Array.from({ length: 9 }, (_, index) => ({ name: `f${index}`, stored: HELLO })),
  );
  await assertRejects(() => readZip(many, LIMITS), LimitExceededError);
  const big = rawZip([{ name: "big", stored: new Uint8Array(2000) }]);
  await assertRejects(() => readZip(big, { ...LIMITS, maxEntryBytes: 1000 }), LimitExceededError);
  const two = rawZip([{ name: "a", stored: new Uint8Array(600) }, {
    name: "b",
    stored: new Uint8Array(600),
  }]);
  await assertRejects(() => readZip(two, { ...LIMITS, maxTotalBytes: 1000 }), LimitExceededError);
});

Deno.test("readZip: encrypted entries, ZIP64 records and unknown methods are refused, not guessed", async () => {
  await assertRejects(
    () => readZip(rawZip([{ name: "a", stored: HELLO, flags: 1 }]), LIMITS),
    NotSupportedError,
    "encrypted",
  );
  await assertRejects(
    () => readZip(rawZip([{ name: "a", stored: HELLO, zip64: true }]), LIMITS),
    NotSupportedError,
    "ZIP64",
  );
  await assertRejects(
    () => readZip(rawZip([{ name: "a", stored: HELLO }], { count: 0xffff }), LIMITS),
    NotSupportedError,
  );
  await assertRejects(
    () => readZip(rawZip([{ name: "a", stored: HELLO, method: 12 }]), LIMITS),
    NotSupportedError,
    "method 12",
  );
});

Deno.test("readZip: a stored entry whose two sizes differ, or whose data runs past the archive, is refused", async () => {
  await assertRejects(
    () => readZip(rawZip([{ name: "a", stored: HELLO, size: 3 }]), LIMITS),
    FormatError,
  );
  await assertRejects(
    () => readZip(rawZip([{ name: "a", stored: HELLO, compressedSize: 5000, size: 5000 }]), LIMITS),
    FormatError,
    "past the archive",
  );
});

Deno.test("readZip: a central directory pointing outside the archive is refused", async () => {
  await assertRejects(
    () => readZip(rawZip([{ name: "a", stored: HELLO }], { offset: 60000 }), LIMITS),
    FormatError,
  );
  await assertRejects(
    () => readZip(rawZip([{ name: "a", stored: HELLO }], { count: 5 }), LIMITS),
    FormatError,
  );
});

Deno.test("readZip: an entry that inflates to more than it declares stops at the declaration", async () => {
  // Five million zeros deflate to a few kilobytes, so a small declared size is a lie a reader must catch.
  const zeros = new Uint8Array(5_000_000);
  const stream = new Blob([zeros]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const deflated = new Uint8Array(await new Response(stream).arrayBuffer());
  assert(deflated.length < 10_000, "zeros compress to almost nothing");
  const bomb = rawZip([{
    name: "bomb",
    stored: deflated,
    method: 8,
    size: 1000,
    crc: crc32(new Uint8Array(1000)),
    compressedSize: deflated.length,
  }]);
  await assertRejects(() => readZip(bomb, LIMITS), FormatError, "more than its declared size");
  const short = rawZip([{
    name: "short",
    stored: deflated,
    method: 8,
    size: 6_000_000,
    crc: 0,
    compressedSize: deflated.length,
  }]);
  await assertRejects(
    () => readZip(short, { ...LIMITS, maxEntryBytes: 8_000_000, maxTotalBytes: 8_000_000 }),
    FormatError,
    "fewer",
  );
  const junk = rawZip([{
    name: "junk",
    stored: new Uint8Array([1, 2, 3, 4, 5]),
    method: 8,
    size: 100,
    crc: 0,
  }]);
  await assertRejects(() => readZip(junk, LIMITS), FormatError);
});
