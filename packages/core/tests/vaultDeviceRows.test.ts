/**
 * @module
 * A vault's devices as the core reads them, and which of them signed a change by the tag its peers
 * carry (ADR-0404 §4, the security review's S3): a device waiting to be admitted signs nothing,
 * and a malformed answer is refused whole.
 */
import { assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { writerTagText } from "@notorious/model";
import { DEVICE_ROWS, signingDevicesOf } from "../src/vaultDeviceRows.ts";

const LAPTOP = "01JB8Q00000000000000000AAA";
const PHONE = "01JB8Q00000000000000000BBB";
const STRANGER = "01JB8Q00000000000000000CCC";
const UNNAMED = "01JB8Q00000000000000000DDD";

const ROWS = [
  { replica: LAPTOP, name: "Laptop", role: "owner", revoked: false, thisDevice: true },
  { replica: PHONE, name: "Phone", role: "member", revoked: true, thisDevice: false },
  { replica: STRANGER, name: "Stranger", role: "waiting", revoked: false, thisDevice: false },
  { replica: UNNAMED, name: null, role: "member", revoked: false, thisDevice: false },
] as const;

Deno.test("device rows: each admitted device is known by its peers' tag, a waiting one is not", () => {
  const devices = signingDevicesOf(ROWS);
  assertEquals(devices.get(writerTagText(LAPTOP)), { name: "Laptop", thisDevice: true });
  // A revoked device's earlier changes still say where they are from.
  assertEquals(devices.get(writerTagText(PHONE)), { name: "Phone", thisDevice: false });
  // A device that was given no name is still known, so its changes are not taken for this one's.
  assertEquals(devices.get(writerTagText(UNNAMED)), { name: null, thisDevice: false });
  assertEquals(devices.get(writerTagText(STRANGER)), undefined);
  assertEquals(devices.size, 3);
  assertEquals(devices.get("constructor"), undefined);
  assertEquals(signingDevicesOf([]).size, 0);
});

Deno.test("device rows: an answer that does not read is refused whole", () => {
  assertEquals(check(DEVICE_ROWS, ROWS, "devices").ok, true);
  for (
    const bad of [
      [{ ...ROWS[0], replica: "../../etc" }],
      [{ ...ROWS[0], name: "x".repeat(101) }],
      [{ ...ROWS[0], name: undefined }],
      [{ ...ROWS[0], name: 7 }],
      [{ ...ROWS[0], thisDevice: null }],
      [{ ...ROWS[0], role: "admin" }],
      [{ ...ROWS[0], revoked: "no" }],
      Array.from({ length: 1_001 }, () => ROWS[0]),
      { rows: ROWS },
    ]
  ) {
    assertEquals(check(DEVICE_ROWS, bad, "devices").ok, false, JSON.stringify(bad).slice(0, 80));
  }
});
