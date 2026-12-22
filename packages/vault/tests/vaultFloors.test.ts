/**
 * @module
 * The plugin floors a vault's worker tells the core (ADR-0408 §1 and §4, and its addendum): asked
 * before a board or a content document opens, the device first raises the floor of every plugin
 * its own ledger record runs above the vault's, then acknowledges every floor it has not, naming
 * its last chunk in each document, and answers each floor with its window, open while an admitted,
 * unrevoked device has not acknowledged it. Hostile: a floor above what its signer runs, a revoked
 * device, a member's floor, a plugin at version 1, a plugin named like a prototype field and a
 * vault opened without this device's key.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import {
  createVault,
  type DeviceIdentity,
  openVault,
  trustOf,
  type VaultStorage,
} from "../module.ts";
import { vaultFloors } from "../src/vaultDevices.ts";
import { acknowledgedVersion, floorsToRaise, ownLastChunks } from "../src/floorDecisions.ts";

/**
 * A device of `replica`, its key from `fill`, running `plugins`.
 */
function device(replica: string, fill: number, plugins: Record<string, number>): DeviceIdentity {
  return { replica, seed: new Uint8Array(32).fill(fill), name: `Device ${fill}`, plugins };
}

/**
 * The laptop runs tables 3 and stamps 1; the phone runs tables 1, an older build.
 */
const LAPTOP = device("01JB8Q00000000000000000AAA", 1, { tables: 3, stamps: 1 });
const PHONE = device("01JB8Q00000000000000000BBB", 2, { tables: 1 });

/**
 * Runs `run` over a new vault in a folder of its own, made by `owner`.
 */
async function withVault(
  run: (folder: string, storage: VaultStorage) => Promise<void>,
  owner: DeviceIdentity = LAPTOP,
): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-floors-" });
  try {
    const folder = join(base, "vault");
    const { storage } = await createVault(folder, new Date(), null, null, owner);
    await run(folder, storage);
  } finally {
    await Deno.remove(base, { recursive: true });
  }
}

/**
 * Opens the vault in `folder` as `who` and has the owner in `owner` admit it with `role`.
 */
async function admittedAs(
  folder: string,
  owner: VaultStorage,
  who: DeviceIdentity,
  role: "owner" | "member" = "member",
): Promise<VaultStorage> {
  const { storage } = await openVault(folder, null, who);
  const trust = present(trustOf(owner));
  await trust.refresh();
  const joined = present(trust.ledger.device(who.replica));
  await trust.admit(who.replica, joined.key, role);
  await present(trustOf(storage)).refresh();
  return storage;
}

Deno.test("vault floors: the first ask raises the floor this device runs, and acknowledges it", async () => {
  await withVault(async (_folder, storage) => {
    // The laptop alone: its tables 3 is raised, stamps 1 has no step to guard and raises none.
    assertEquals(await vaultFloors(storage), [{ plugin: "tables", version: 3, window: false }]);
    const ledger = present(trustOf(storage)).ledger;
    assertEquals(ledger.floorOf("tables"), 3);
    assertEquals(ledger.floorOf("stamps"), 0);
    assertEquals(acknowledgedVersion(ledger, LAPTOP.replica, "tables"), 3);
    // Asking again writes nothing new.
    const decisions = ledger.decisions.length;
    await vaultFloors(storage);
    assertEquals(present(trustOf(storage)).ledger.decisions.length, decisions);
  });
});

Deno.test("vault floors: the window is open until every admitted device acknowledges", async () => {
  await withVault(async (folder, storage) => {
    await vaultFloors(storage);
    // The phone, an older build, is admitted: the window opens until it has read the floor.
    const phone = await admittedAs(folder, storage, PHONE);
    assertEquals(await vaultFloors(storage), [{ plugin: "tables", version: 3, window: true }]);
    // The phone raises nothing (it runs tables 1), and acknowledges the floor it reads.
    assertEquals(await vaultFloors(phone), [{ plugin: "tables", version: 3, window: false }]);
    assertEquals(floorsToRaise(present(trustOf(phone)).ledger, PHONE.replica), []);
    assertEquals(await vaultFloors(storage), [{ plugin: "tables", version: 3, window: false }]);
  });
});

Deno.test("vault floors: a revoked device holds no window open", async () => {
  await withVault(async (folder, storage) => {
    await vaultFloors(storage);
    await admittedAs(folder, storage, PHONE);
    assertEquals((await vaultFloors(storage))[0]?.window, true);
    await present(trustOf(storage)).revoke(PHONE.replica, {});
    assertEquals((await vaultFloors(storage))[0]?.window, false);
  });
});

Deno.test("vault floors: a newer member raises the floor, and a forged floor does not count", async () => {
  await withVault(async (folder, storage) => {
    // The owner runs tables 1; a member running tables 4 raises it on its first ask.
    const member = await admittedAs(
      folder,
      storage,
      device("01JB8Q00000000000000000CCC", 3, {
        tables: 4,
      }),
    );
    assertEquals(await vaultFloors(storage), []);
    assertEquals(await vaultFloors(member), [{ plugin: "tables", version: 4, window: true }]);
    // The owner's floor above what its own record runs is named and ignored.
    await present(trustOf(storage)).decide({
      kind: "floor",
      plugin: "tables",
      version: 9,
      document: "tree",
      at: [],
    });
    const rows = await vaultFloors(storage);
    assertEquals(rows, [{ plugin: "tables", version: 4, window: false }]);
    assertEquals(Object.getPrototypeOf(rows[0]), Object.prototype);
  }, PHONE);
});

Deno.test("vault floors: an acknowledgment names this device's last chunk in each document", async () => {
  await withVault(async (_folder, storage) => {
    const board = "01JB8Q00000000000000000DCC";
    // A folder that is no document's is never named.
    await storage.create(
      `docs/not-a-document/changes/${LAPTOP.replica}/000002.chg`,
      new Uint8Array(1),
    );
    await storage.create(`docs/${board}/changes/${LAPTOP.replica}/000001.chg`, new Uint8Array(1));
    await storage.create(`docs/${board}/changes/${LAPTOP.replica}/000004.chg`, new Uint8Array(1));
    await storage.create(`docs/${board}/changes/${PHONE.replica}/000009.chg`, new Uint8Array(1));
    // A file that is no chunk's name counts for nothing.
    await storage.create(`docs/${board}/changes/${LAPTOP.replica}/notes.txt`, new Uint8Array(1));
    const last = await ownLastChunks(storage, LAPTOP.replica);
    assertEquals(last[`docs/${board}`], 4);
    assert(!Object.hasOwn(last, "threads"), "a document it never wrote is not named");
    assert(!Object.hasOwn(last, "docs/not-a-document"));
    await vaultFloors(storage);
    const acknowledged = present(trustOf(storage)).ledger.decisions.find((decision) =>
      decision.kind === "acknowledge"
    );
    assert(acknowledged?.kind === "acknowledge");
    assertEquals(acknowledged.lastChunks[`docs/${board}`], 4);
  });
});

Deno.test("vault floors: a vault opened without this device's key has none, and writes none", async () => {
  await withVault(async (folder) => {
    const { storage } = await openVault(folder);
    assertEquals(await vaultFloors(storage), []);
  });
});
