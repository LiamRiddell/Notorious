import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  CHUNK_HEADER_BYTES,
  chunkName,
  decodeChunk,
  decodeSnapshot,
  encodeChunk,
  encodeSnapshot,
  MAX_CHUNK_NUMBER,
  readChunkName,
  sha256Hex,
  VaultFileError,
} from "../module.ts";
import { digestible, equalBytes } from "../src/files.ts";

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";
const payload = new TextEncoder().encode("edits");

async function problem(promise: Promise<unknown>): Promise<string> {
  const error = await assertRejects(() => promise, VaultFileError);
  return error.problem;
}

Deno.test("files: a chunk round-trips and says where it belongs", async () => {
  const bytes = await encodeChunk(REPLICA_A, 7, payload);
  assertEquals(bytes.byteLength, CHUNK_HEADER_BYTES + payload.byteLength);
  assertEquals(await decodeChunk(bytes, { replica: REPLICA_A, number: 7 }), payload);
  const empty = await encodeChunk(REPLICA_A, 1, new Uint8Array(0));
  assertEquals((await decodeChunk(empty, { replica: REPLICA_A, number: 1 })).byteLength, 0);
});

Deno.test("files: chunk names sort in number order, and odd names are not chunks", () => {
  assertEquals(chunkName(1), "000001.chg");
  assertEquals(chunkName(999_999), "999999.chg");
  assertEquals(chunkName(1_000_000), "1000000.chg");
  assertEquals(readChunkName("000042.chg"), 42);
  assertEquals(readChunkName(chunkName(MAX_CHUNK_NUMBER)), MAX_CHUNK_NUMBER);
  for (
    const name of [
      "42.chg",
      "000000.chg",
      "0000042.chg",
      "000042.chg.part",
      "000042.CHG",
      "x.chg",
      "99999999999.chg",
    ]
  ) {
    assertEquals(readChunkName(name), undefined, name);
  }
  for (const number of [0, -1, 1.5, MAX_CHUNK_NUMBER + 1, Number.NaN]) {
    assertThrows(() => chunkName(number), VaultFileError);
  }
});

Deno.test("files: a chunk cut short anywhere is truncated, never read", async () => {
  const bytes = await encodeChunk(REPLICA_A, 1, payload);
  for (let length = 0; length < bytes.byteLength; length++) {
    const cut = bytes.subarray(0, length);
    assertEquals(await problem(decodeChunk(cut, { replica: REPLICA_A, number: 1 })), "truncated");
  }
});

Deno.test("files: a chunk in the wrong folder, under the wrong number, or changed is refused", async () => {
  const bytes = await encodeChunk(REPLICA_A, 3, payload);
  // Each case changes one thing about a good chunk and expects that problem by name.
  assertEquals(
    await problem(decodeChunk(bytes, { replica: REPLICA_B, number: 3 })),
    "wrong_replica",
  );
  assertEquals(
    await problem(decodeChunk(bytes, { replica: REPLICA_A, number: 4 })),
    "wrong_number",
  );
  const flipped = bytes.slice();
  flipped[flipped.length - 1] = (flipped.at(-1) ?? 0) ^ 1;
  assertEquals(
    await problem(decodeChunk(flipped, { replica: REPLICA_A, number: 3 })),
    "hash_mismatch",
  );
  const longer = new Uint8Array(bytes.byteLength + 1);
  longer.set(bytes);
  assertEquals(
    await problem(decodeChunk(longer, { replica: REPLICA_A, number: 3 })),
    "hash_mismatch",
  );
  const magic = bytes.slice();
  magic[0] = 0;
  assertEquals(await problem(decodeChunk(magic, { replica: REPLICA_A, number: 3 })), "bad_magic");
  const newer = bytes.slice();
  newer[4] = 4;
  assertEquals(
    await problem(decodeChunk(newer, { replica: REPLICA_A, number: 3 })),
    "newer_format",
  );
  // A chunk written before vault format 3 (format 1) is refused by name; one of format 2, written
  // before chunks carried their signed inventory (ADR-0444), is read (olderChunks.test.ts).
  for (const format of [1]) {
    const older = bytes.slice();
    older[4] = format;
    assertEquals(
      await problem(decodeChunk(older, { replica: REPLICA_A, number: 3 })),
      "older_format",
      String(format),
    );
  }
  const huge = bytes.slice();
  new DataView(huge.buffer).setUint32(38, 0xffff_ffff);
  assertEquals(await problem(decodeChunk(huge, { replica: REPLICA_A, number: 3 })), "too_large");
});

Deno.test("files: refuses to write a chunk for a bad replica or number", async () => {
  for (
    const replica of [
      "",
      "a",
      REPLICA_A.toLowerCase(),
      "../" + REPLICA_A.slice(3),
      ...PROTOTYPE_WORDS,
    ]
  ) {
    await assertRejects(() => encodeChunk(replica, 1, payload), VaultFileError, "replica");
  }
  await assertRejects(() => encodeChunk(REPLICA_A, 0, payload), VaultFileError, "number");
});

Deno.test("files: a snapshot is named by its hash and carries its coverage", async () => {
  const coverage = new Map([[REPLICA_B, 2], [REPLICA_A, 5]]);
  const snapshot = await encodeSnapshot(coverage, payload);
  assertEquals(snapshot.name, `${await sha256Hex(snapshot.bytes)}.snap`);
  const read = await decodeSnapshot(snapshot.bytes, snapshot.name);
  assertEquals(read.coverage, new Map([[REPLICA_A, 5], [REPLICA_B, 2]]));
  assertEquals(read.state, payload);
  // The coverage is written in one order, so the same snapshot always has the same name.
  const again = await encodeSnapshot(new Map([[REPLICA_A, 5], [REPLICA_B, 2]]), payload);
  assertEquals(again.name, snapshot.name);
  const empty = await encodeSnapshot(new Map(), new Uint8Array(0));
  assertEquals((await decodeSnapshot(empty.bytes, empty.name)).coverage.size, 0);
});

Deno.test("files: a snapshot that does not match its name, or is cut short, is refused", async () => {
  const snapshot = await encodeSnapshot(new Map([[REPLICA_A, 1]]), payload);
  const flipped = snapshot.bytes.slice();
  flipped[20] = (flipped[20] ?? 0) ^ 1;
  assertEquals(await problem(decodeSnapshot(flipped, snapshot.name)), "hash_mismatch");
  assertEquals(
    await problem(decodeSnapshot(snapshot.bytes.subarray(0, 30), snapshot.name)),
    "hash_mismatch",
  );
  for (const name of ["x.snap", `${"0".repeat(64)}.SNAP`, `${"g".repeat(64)}.snap`, "__proto__"]) {
    assertEquals(await problem(decodeSnapshot(snapshot.bytes, name)), "bad_name");
  }
});

/**
 * Builds a snapshot file around raw coverage bytes, named correctly, to test the reader.
 */
async function rawSnapshot(cover: string): Promise<{ name: string; bytes: Uint8Array }> {
  const text = new TextEncoder().encode(cover);
  const bytes = new Uint8Array(12 + text.byteLength);
  bytes.set([0x4e, 0x54, 0x53, 0x4e, 1], 0);
  new DataView(bytes.buffer).setUint32(8, text.byteLength);
  bytes.set(text, 12);
  return { name: `${await sha256Hex(bytes)}.snap`, bytes };
}

Deno.test("files: hostile: coverage with prototype words or bad numbers is refused", async () => {
  await expectPrototypeUntouched(async () => {
    const cases = [
      "{}",
      "not json",
      `[["__proto__", 1]]`,
      `[["${REPLICA_A}", -1]]`,
      `[["${REPLICA_A}", 1.5]]`,
      `[["${REPLICA_A}"]]`,
      `{"__proto__": {"polluted": true}}`,
      ...PROTOTYPE_WORDS.map((w) => `[["${w}", 1]]`),
      ...TEXT_EDGES.slice(0, 13).map((text) => JSON.stringify([[text, 1]])),
    ];
    for (const cover of cases) {
      const file = await rawSnapshot(cover);
      assertEquals(await problem(decodeSnapshot(file.bytes, file.name)), "bad_coverage", cover);
    }
    const header = await rawSnapshot("[]");
    new DataView(header.bytes.buffer).setUint32(8, 1000);
    const renamed = `${await sha256Hex(header.bytes)}.snap`;
    assertEquals(await problem(decodeSnapshot(header.bytes, renamed)), "truncated");
  });
});

Deno.test("files: digestible views ordinary bytes without copying and copies shared ones", async () => {
  const whole = new Uint8Array([1, 2, 3, 4, 5]);
  const middle = whole.subarray(1, 4);
  const view = digestible(middle);
  assertEquals([...view], [2, 3, 4]);
  // The view shares the buffer, so nothing was copied.
  whole[2] = 9;
  assertEquals(view[1], 9);
  const shared = new Uint8Array(new SharedArrayBuffer(3));
  shared.set([7, 8, 9]);
  const copy = digestible(shared);
  assertEquals([...copy], [7, 8, 9]);
  assertEquals(copy.buffer instanceof ArrayBuffer, true);
  // Hashing a slice, a shared copy and the plain bytes agree.
  assertEquals(await sha256Hex(middle), await sha256Hex(new Uint8Array([2, 9, 4])));
  assertEquals(await sha256Hex(shared), await sha256Hex(new Uint8Array([7, 8, 9])));
  assertEquals(digestible(new Uint8Array(0)).byteLength, 0);
});

Deno.test("files: equalBytes compares every byte and the length", () => {
  assertEquals(equalBytes(new Uint8Array(0), new Uint8Array(0)), true);
  assertEquals(equalBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2])), true);
  assertEquals(equalBytes(new Uint8Array([1, 2]), new Uint8Array([1, 3])), false);
  assertEquals(equalBytes(new Uint8Array([0]), new Uint8Array([0, 0])), false);
  assertEquals(equalBytes(new Uint8Array([255]), new Uint8Array([254])), false);
});
