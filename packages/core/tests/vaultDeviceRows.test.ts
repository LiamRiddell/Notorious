/**
 * @module
 * A vault's devices as the core reads them, and the name the ledger gives each by the tag its
 * peers carry (ADR-0404 §4, the security review's S3): a device waiting to be admitted names
 * nothing, and a malformed answer is refused whole.
 */
import { assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { writerTagText } from "@notorious/model";
import { DEVICE_ROWS, deviceNamesOf } from "../src/vaultDeviceRows.ts";

const LAPTOP = "01JB8Q00000000000000000AAA";
const PHONE = "01JB8Q00000000000000000BBB";
const STRANGER = "01JB8Q00000000000000000CCC";

const ROWS = [
  { replica: LAPTOP, name: "Laptop", role: "owner", revoked: false, thisDevice: true },
  { replica: PHONE, name: "Phone", role: "member", revoked: true, thisDevice: false },
  { replica: STRANGER, name: "Stranger", role: "waiting", revoked: false, thisDevice: false },
] as const;

Deno.test("device rows: each admitted device is named by its peers' tag, a waiting one by none", () => {
  const names = deviceNamesOf(ROWS);
  assertEquals(names.get(writerTagText(LAPTOP)), "Laptop");
  // A revoked device's earlier changes still say where they were added.
  assertEquals(names.get(writerTagText(PHONE)), "Phone");
  assertEquals(names.get(writerTagText(STRANGER)), undefined);
  assertEquals(names.size, 2);
  assertEquals(names.get("constructor"), undefined);
});

Deno.test("device rows: an answer that does not read is refused whole", () => {
  assertEquals(check(DEVICE_ROWS, ROWS, "devices").ok, true);
  for (
    const bad of [
      [{ ...ROWS[0], replica: "../../etc" }],
      [{ ...ROWS[0], name: "x".repeat(101) }],
      [{ ...ROWS[0], role: "admin" }],
      [{ ...ROWS[0], revoked: "no" }],
      Array.from({ length: 1_001 }, () => ROWS[0]),
      { rows: ROWS },
    ]
  ) {
    assertEquals(check(DEVICE_ROWS, bad, "devices").ok, false, JSON.stringify(bad).slice(0, 80));
  }
});
