/**
 * @module
 * Held edits rebased after the update (ADR-0449 §4, ADR-0408 §3). A phone on an older plugin
 * edits a content document offline, its chunk is held, the plugin's data version is raised by the
 * laptop and the phone updates: the phone rebases what it held onto the vault's state under a fresh
 * peer of its replica, writes one chunk whose signed header withdraws the held number, removes the
 * held file and releases the list. Quitting between the write and the release resumes without a
 * second chunk. Until the update, nothing is touched. Hostile: a held path of a document that is
 * gone, which must not stop the others.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import {
  applyContentEdits,
  contentPlainValue,
  type ContentTypePart,
  createContentDocument,
  joinContentType,
  markContentVersion,
} from "@notorious/model";
import type { VaultStorage } from "@notorious/storage";
import { text } from "@notorious/validation";
import { createVault, type DeviceIdentity, DocumentStore, openVault, trustOf } from "../module.ts";
import { chunkName } from "../src/files.ts";
import { heldAmong } from "../src/heldPolicy.ts";
import { HeldChunks } from "../src/heldChunks.ts";
import { vaultFloors } from "../src/vaultDevices.ts";

/**
 * A type whose cells move from `cells` (data version 1) to `cells2` (version 2).
 */
const PART: ContentTypePart = {
  type: "heldRebased",
  roots: {
    cells: { kind: "map", value: text({ max: 200 }), maxKeys: 1_000 },
    cells2: { kind: "map", value: text({ max: 200 }), maxKeys: 1_000 },
    body: { kind: "text", maxLength: 1_000 },
  },
  limits: { maxEdits: 100, maxValueLength: 400 },
  create: () => [],
  summary: () => "",
  searchText: () => "",
  writers: { markdown: () => "" },
  steps: [{
    from: 1,
    describe: "copies each cell to cells2; the contract moves the merged cells and drops cells",
    migrate: (document) =>
      document.page("cells", 0, document.size("cells")).map((entry) => ({
        operation: "set" as const,
        root: "cells2",
        key: entry.key,
        value: entry.value,
      })),
    contract: (document) =>
      document.page("cells", 0, document.size("cells")).flatMap((entry) => [
        { operation: "set" as const, root: "cells2", key: entry.key, value: entry.value },
        { operation: "set" as const, root: "cells", key: entry.key, value: null },
      ]),
  }],
};

joinContentType("timers", PART);

function device(replica: string, fill: number, version: number): DeviceIdentity {
  return {
    replica,
    seed: new Uint8Array(32).fill(fill),
    name: `Device ${fill}`,
    plugins: { timers: version },
  };
}

const LAPTOP = device("01JB8Q00000000000000000AAA", 1, 2);
const PHONE_OLD = device("01JB8Q00000000000000000BBB", 2, 1);
const PHONE_UPDATED = device("01JB8Q00000000000000000BBB", 2, 2);

/**
 * What a test works with: the phone before and after its update, the laptop, the document and the
 * phone's held list.
 */
interface Scene {
  readonly oldPhone: VaultStorage;
  readonly updatedPhone: () => Promise<VaultStorage>;
  readonly laptop: VaultStorage;
  readonly held: HeldChunks;
  readonly folder: string;
  readonly heldPath: string;
}

/**
 * A vault the laptop made with the floor for `timers` at 2 and the phone joined; the phone made a
 * document at version 1 and sent it; the laptop moved it to version 2 and the phone, offline,
 * edited it in the old shape: that chunk is held. `run` gets the scene before the phone updates.
 */
async function inScene(
  run: (scene: Scene) => Promise<void>,
  options: { readonly vaultEditsTextLater?: boolean } = {},
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-rebase-" }));
  try {
    const vault = join(root, "vault");
    const { storage: laptop } = await createVault(vault, new Date(), null, null, LAPTOP);
    await vaultFloors(laptop);
    const { storage: oldPhone } = await openVault(vault, null, PHONE_OLD);
    const owner = present(trustOf(laptop));
    await owner.refresh();
    const joined = present(owner.ledger.device(PHONE_OLD.replica));
    await owner.admit(PHONE_OLD.replica, joined.key, "member");
    await present(trustOf(oldPhone)).refresh();
    const folder = "docs/01JB8Q00000000000000000DAC";
    await DocumentStore.create(oldPhone, folder, "content", PART.type);
    const made = await DocumentStore.open(oldPhone, folder, PHONE_OLD.replica);
    made.document.import(createContentDocument(PART, 1, PHONE_OLD.replica).exportSince(null));
    applyContentEdits(made.document, PART, [
      { operation: "set", root: "cells", key: "k1", value: "x" },
      { operation: "text", root: "body", changes: [{ insert: "plan" }] },
    ], 100);
    made.document.commit("first");
    await made.save();
    // The laptop moves the document to version 2: the cell under the new root, the old one gone.
    const moved = await DocumentStore.open(laptop, folder, LAPTOP.replica);
    applyContentEdits(moved.document, PART, [
      { operation: "set", root: "cells2", key: "k1", value: "x" },
      { operation: "set", root: "cells", key: "k1", value: null },
    ], 100);
    markContentVersion(moved.document, 2);
    moved.document.commit("moved");
    await moved.save();
    // The phone, offline, edits in the old shape before it hears of the floor: held.
    const offline = await DocumentStore.open(oldPhone, folder, PHONE_OLD.replica);
    const before = offline.nextChunk;
    applyContentEdits(offline.document, PART, [{
      operation: "set",
      root: "cells",
      key: "k2",
      value: "held",
    }], 100);
    offline.document.commit("offline");
    if (options.vaultEditsTextLater === true) {
      // The held edit also changes the body's text, and the laptop, which has not seen it, edits
      // the same text after the base: the text cannot take the held change at its old places.
      applyContentEdits(offline.document, PART, [
        { operation: "text", root: "body", changes: [{ retain: 4 }, { insert: " held" }] },
      ], 100);
      offline.document.commit("offline text");
      applyContentEdits(moved.document, PART, [
        { operation: "text", root: "body", changes: [{ insert: "vault: " }] },
      ], 100);
      moved.document.commit("laptop text");
      await moved.save();
    }
    await offline.save();
    const heldPath = `${folder}/changes/${PHONE_OLD.replica}/${chunkName(before)}`;
    const held = new HeldChunks(PHONE_OLD.replica);
    assertEquals(await heldAmong({ storage: oldPhone, held }, [heldPath]), [heldPath]);
    await run({
      oldPhone,
      updatedPhone: async () => {
        const { storage } = await openVault(vault, null, PHONE_UPDATED);
        await present(trustOf(storage)).refresh();
        return storage;
      },
      laptop,
      held,
      folder,
      heldPath,
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The plain value of the document as `storage` reads it, and what it skipped.
 */
async function stateIn(storage: VaultStorage, replica: string, folder: string) {
  const store = await DocumentStore.open(storage, folder, replica);
  return {
    value: contentPlainValue(store.document, PART),
    skipped: store.skipped.length,
  };
}

async function ownChunks(storage: VaultStorage, folder: string, replica: string) {
  return (await storage.list(`${folder}/changes/${replica}`)).map((entry) => entry.name).sort();
}

Deno.test("held rebase: after the update the held edit joins the vault's state in one chunk that withdraws it", async () => {
  await inScene(async ({ updatedPhone, laptop, held, folder, heldPath }) => {
    const phone = await updatedPhone();
    await vaultFloors(phone, held);
    // The held file is gone and released, one chunk takes its place, and no sync question holds it.
    assertEquals(await held.paths(), []);
    assertEquals(await ownChunks(phone, folder, PHONE_OLD.replica), [
      chunkName(1),
      chunkName(3),
    ]);
    assert(
      !(await ownChunks(phone, folder, PHONE_OLD.replica)).includes(
        heldPath.split("/").at(-1) ?? "",
      ),
    );
    // Every device reads one state with both cells in the new shape, and no file skipped.
    const seen = await stateIn(laptop, LAPTOP.replica, folder);
    assertEquals(seen.skipped, 0);
    assertEquals(seen.value["cells2"], { k1: "x", k2: "held" });
    assertEquals(seen.value["cells"], {});
    assertEquals(await stateIn(phone, PHONE_OLD.replica, folder), seen);
  });
});

Deno.test("held rebase: a second pass writes nothing more", async () => {
  await inScene(async ({ updatedPhone, held, folder }) => {
    const phone = await updatedPhone();
    await vaultFloors(phone, held);
    const once = await ownChunks(phone, folder, PHONE_OLD.replica);
    await vaultFloors(phone, held);
    assertEquals(await ownChunks(phone, folder, PHONE_OLD.replica), once);
  });
});

Deno.test("held rebase: quitting after the chunk is written resumes the release and writes no second chunk", async () => {
  await inScene(async ({ oldPhone, updatedPhone, held, folder, heldPath }) => {
    const bytes = await oldPhone.read(heldPath);
    const phone = await updatedPhone();
    await vaultFloors(phone, held);
    const written = await ownChunks(phone, folder, PHONE_OLD.replica);
    // The state a quit between the write and the release leaves: the held file and its list entry.
    await phone.create(heldPath, bytes);
    await held.hold([heldPath]);
    await vaultFloors(phone, held);
    assertEquals(await held.paths(), []);
    assertEquals(await ownChunks(phone, folder, PHONE_OLD.replica), written);
  });
});

Deno.test("held rebase: before the update nothing is touched", async () => {
  await inScene(async ({ oldPhone, held, folder, heldPath }) => {
    const before = await ownChunks(oldPhone, folder, PHONE_OLD.replica);
    await vaultFloors(oldPhone, held);
    assertEquals(await held.paths(), [heldPath]);
    assertEquals(await ownChunks(oldPhone, folder, PHONE_OLD.replica), before);
  });
});

Deno.test("held rebase: a held path of a document that is gone is logged and the others still rebase", async () => {
  await inScene(async ({ updatedPhone, held, folder }) => {
    const gone = `docs/01JB8Q00000000000000000GXN/changes/${PHONE_OLD.replica}/${chunkName(1)}`;
    await held.hold([gone]);
    const phone = await updatedPhone();
    await vaultFloors(phone, held);
    assertEquals(await held.paths(), [gone]);
    assertEquals((await stateIn(phone, PHONE_OLD.replica, folder)).value["cells2"], {
      k1: "x",
      k2: "held",
    });
  });
});

Deno.test("held rebase: a text the vault changed since the base is never merged silently, so it stays held and writes nothing", async () => {
  await inScene(async ({ updatedPhone, held, folder, heldPath }) => {
    const phone = await updatedPhone();
    const before = await ownChunks(phone, folder, PHONE_OLD.replica);
    await vaultFloors(phone, held);
    // No place for a conflict copy exists yet: the edit stays on the device, held, with its file.
    assertEquals(await held.paths(), [heldPath]);
    assertEquals(await ownChunks(phone, folder, PHONE_OLD.replica), before);
  }, { vaultEditsTextLater: true });
});
