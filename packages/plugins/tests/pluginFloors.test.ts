/**
 * A vault's floor for a plugin (#1717, ADR-0408 §1 and §4): the highest floor an admitted,
 * unrevoked device signed and runs; a forged floor (an unknown key, a revoked device, a member
 * whose ledger record does not run that version, a floor of 999, a bad signature) is ignored and
 * named, and the plugin stays writable; the window stays open until every admitted device has
 * acknowledged, and a revoked device is no longer waited for.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  type FloorLedger,
  type FloorRecord,
  floorWindow,
  type LedgerDevice,
  mustUpdate,
  vaultFloor,
} from "../module.ts";

/**
 * A ledger of `devices`, each running the tables plugin at the version given.
 */
function ledgerOf(
  devices: readonly (Omit<LedgerDevice, "runs"> & { tables: number })[],
): FloorLedger {
  const all: LedgerDevice[] = devices.map((device) => ({
    replica: device.replica,
    admitted: device.admitted,
    revoked: device.revoked,
    runs: (plugin: string) => plugin === "tables" ? device.tables : 1,
  }));
  const byReplica = new Map(all.map((device) => [device.replica, device]));
  return { device: (replica) => byReplica.get(replica), devices: () => all };
}

const LEDGER = ledgerOf([
  { replica: "new", admitted: true, revoked: false, tables: 2 },
  { replica: "old", admitted: true, revoked: false, tables: 1 },
  { replica: "gone", admitted: true, revoked: true, tables: 9 },
  { replica: "asked", admitted: false, revoked: false, tables: 9 },
]);

/**
 * A verified floor of the tables plugin.
 */
const floor = (signer: string, version: number, verified = true): FloorRecord => ({
  plugin: "tables",
  version,
  signer,
  verified,
});

Deno.test("plugin floors: the floor is the highest valid one, and floors only rise", () => {
  assertEquals(vaultFloor("tables", [], LEDGER).floor, 0);
  assertEquals(vaultFloor("tables", [floor("new", 2)], LEDGER).floor, 2);
  assertEquals(vaultFloor("tables", [floor("new", 2), floor("new", 1)], LEDGER).floor, 2);
  assert(mustUpdate(1, 2));
  assert(!mustUpdate(2, 2));
  assert(!mustUpdate(1, 0));
});

Deno.test("plugin floors: a forged floor is ignored and named, and the plugin stays writable", () => {
  // Each forged floor fails one of the checks, in the order the reasons are listed.
  const forged = [
    floor("stranger", 2),
    floor("gone", 2),
    floor("asked", 2),
    floor("old", 2),
    floor("new", 999),
    floor("new", 2, false),
    floor("new", 0),
  ];
  const read = vaultFloor("tables", forged, LEDGER);
  assertEquals(read.floor, 0);
  assertEquals(read.ignored.map((each) => each.why), [
    "is signed by a key the ledger does not hold",
    "is signed by a device the ledger does not admit",
    "is signed by a device the ledger does not admit",
    "is signed by a device whose ledger record does not run version 2",
    "is signed by a device whose ledger record does not run version 999",
    "its signature does not verify",
    "names no version",
  ]);
  assert(!mustUpdate(1, read.floor));
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(vaultFloor("tables", [floor(word, 2)], LEDGER).floor, 0, word);
  }
  assertEquals(vaultFloor("comments", [floor("new", 2)], LEDGER).floor, 0, "another plugin's");
});

Deno.test("plugin floors: the window is open until every admitted device acknowledges", () => {
  const ack = (signer: string, version = 2, verified = true) => ({
    plugin: "tables",
    version,
    signer,
    verified,
  });
  assertEquals(floorWindow("tables", 2, [], LEDGER), { open: true, waiting: ["new", "old"] });
  assertEquals(floorWindow("tables", 2, [ack("new")], LEDGER).waiting, ["old"]);
  assertEquals(floorWindow("tables", 2, [ack("new"), ack("old", 2, false)], LEDGER).open, true);
  assertEquals(floorWindow("tables", 2, [ack("new"), ack("old", 1)], LEDGER).open, true);
  assertEquals(floorWindow("tables", 2, [ack("new"), ack("old")], LEDGER), {
    open: false,
    waiting: [],
  });
  // A revoked device, and one never admitted, are not waited for; no floor has no window.
  assertEquals(floorWindow("tables", 0, [], LEDGER).open, false);
});
