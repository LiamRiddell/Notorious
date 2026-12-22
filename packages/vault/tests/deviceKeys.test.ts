import { assert, assertEquals, assertFalse, assertRejects, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  DeviceKeyError,
  deviceKeyFrom,
  encodeLedgerRecord,
  newDeviceSeed,
  publicKeyText,
  readPublicKey,
  RecordError,
} from "../module.ts";
import { signWith, verifyWith } from "../src/deviceKeys.ts";
import { decodeLedgerRecord } from "../src/ledgerRecords.ts";

/**
 * Tests a device's key and the signed records of the ledger one at a time (#1750, ADR-0404 §4):
 * the same seed gives the same key, a signature verifies only over its own bytes and key, and a
 * record read back must name its own vault, device and number.
 */

const VAULT = "01JB8Q00000000000000000VVV";
const REPLICA = "01JB8Q00000000000000000AAA";

Deno.test("device keys: the same seed gives the same key, and signatures check only what was signed", async () => {
  const seed = newDeviceSeed();
  const one = await deviceKeyFrom(seed);
  const two = await deviceKeyFrom(seed);
  assertEquals(one.publicKey, two.publicKey);
  const bytes = new TextEncoder().encode("a chunk header");
  const signature = await signWith(one, bytes);
  assert(await verifyWith(two.publicKey, bytes, signature));
  assertFalse(await verifyWith(two.publicKey, new TextEncoder().encode("another"), signature));
  const other = await deviceKeyFrom(newDeviceSeed());
  assertFalse(await verifyWith(other.publicKey, bytes, signature));
  // Keys and signatures of the wrong size never verify.
  assertFalse(await verifyWith(one.publicKey.subarray(1), bytes, signature));
  assertFalse(await verifyWith(one.publicKey, bytes, signature.subarray(1)));
});

Deno.test("device keys: a seed that is not 32 bytes is refused by name", async () => {
  for (const size of [0, 31, 33, 64]) {
    await assertRejects(() => deviceKeyFrom(new Uint8Array(size)), DeviceKeyError);
  }
});

Deno.test("device keys: public key text reads back, and anything else reads as none", async () => {
  const key = await deviceKeyFrom(new Uint8Array(32).fill(9));
  assertEquals(readPublicKey(publicKeyText(key.publicKey)), key.publicKey);
  for (
    const text of [...PROTOTYPE_WORDS, "", "A".repeat(44), "A".repeat(43) + "=", "é".repeat(44)]
  ) {
    assertEquals(readPublicKey(text), null, text);
  }
});

Deno.test("ledger records: a record reads back only in its own place", async () => {
  const key = await deviceKeyFrom(new Uint8Array(32).fill(3));
  const body = {
    kind: "device" as const,
    vault: VAULT,
    replica: REPLICA,
    number: 1,
    follows: null,
    key: publicKeyText(key.publicKey),
    peers: "0123456789",
    role: "member" as const,
    name: "Laptop",
    plugins: { tables: 2 },
  };
  const bytes = await encodeLedgerRecord("devices", body, key);
  const place = { path: "devices/x/000001.dev", vault: VAULT, replica: REPLICA, number: 1 };
  const read = decodeLedgerRecord("devices", bytes, place);
  assertEquals(read.body, body);
  assert(await verifyWith(key.publicKey, read.signed, read.signature));
  // Another vault, another device's folder, another number: each is misplaced.
  for (const elsewhere of [{ vault: REPLICA }, { replica: VAULT }, { number: 2 }]) {
    const error = assertThrows(() =>
      decodeLedgerRecord("devices", bytes, { ...place, ...elsewhere })
    );
    assertEquals(Reflect.get(Object(error), "problem"), "wrong_place");
  }
  // A device record is no decision, and text that is no record is refused.
  assertThrows(() => decodeLedgerRecord("decisions", bytes, place), RecordError);
  for (const hostile of ["", "{}", "[]", "null", '{"__proto__":{"format":1}}', "\u{FFFD}"]) {
    assertThrows(
      () => decodeLedgerRecord("devices", new TextEncoder().encode(hostile), place),
      RecordError,
    );
  }
  assertThrows(
    () => decodeLedgerRecord("devices", new Uint8Array([0xff, 0xfe]), place),
    RecordError,
  );
  assertThrows(
    () => decodeLedgerRecord("devices", new Uint8Array(2 * 1024 * 1024), place),
    RecordError,
  );
});
