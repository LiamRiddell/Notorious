/**
 * What the clearing of a cut-off vault create may take, as exactly as a create writes it
 * (ADR-0502, found by review): one device record, the tree's `doc.json` and the tree's first
 * chunk, each numbered 000001, with one replica in both places and nothing else. A synced copy of a
 * real vault whose manifest has not arrived looks like a create's leftover path by path and is not
 * one as a whole, so it is refused untouched. The shape is pinned to the real writer: every state a
 * create can be stopped in is accepted, the manifest's file being written included.
 */
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { LocalFolderStorage } from "@notorious/storage-local";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { type DeviceIdentity, VaultError } from "../module.ts";
import { MANIFEST_FILE } from "../src/vault.ts";
import { NEW_TREE_DOCUMENT, newVaultShape } from "../src/newVaultFiles.ts";
import { createVaultWithTree } from "../src/vaultStarts.ts";
import { removeWithRetry } from "#test-kit";

const DEVICE: DeviceIdentity = {
  replica: "01JB8Q00000000000000000DEV",
  seed: new Uint8Array(32).fill(9),
  name: "Laptop",
};
const KEY = Uint8Array.from({ length: 32 }, (_, index) => index + 1);
const OTHER = "01JB8Q00000000000000000OTH";
const FULL_DISK = "There is not enough space on the disk. (os error 112)";

async function withTemporaryFolder(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-whole-" }));
  try {
    await run(root);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Lays `files` (path to text) under `folder`.
 */
async function lay(folder: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    const target = join(folder, ...path.split("/"));
    await Deno.mkdir(join(target, ".."), { recursive: true });
    await Deno.writeTextFile(target, text);
  }
}

/**
 * Every file under `folder`, by path from it, sorted.
 */
async function filesUnder(folder: string, shown = ""): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(join(folder, shown))) {
    const path = shown === "" ? entry.name : `${shown}/${entry.name}`;
    if (entry.isDirectory) found.push(...await filesUnder(folder, path));
    else found.push(path);
  }
  return found.sort();
}

const REPLICA = DEVICE.replica;
const OWN = {
  [`devices/${REPLICA}/000001.dev`]: "record",
  "tree/doc.json": NEW_TREE_DOCUMENT,
  [`tree/changes/${REPLICA}/000001.chg`]: "chunk",
};

Deno.test("new vault files: a create's own three files, with its replica in both places, are cleared", async () => {
  await withTemporaryFolder(async (root) => {
    const folder = join(root, "Vault");
    await lay(folder, { ...OWN, [`devices/${REPLICA}/000001.dev.0123456789ab.part`]: "" });
    assertEquals(
      await LocalFolderStorage.clearInterruptedCreate(folder, newVaultShape(false)),
      true,
    );
    assertEquals(await filesUnder(folder), []);
  });
});

Deno.test("new vault files: hostile: a synced copy of a real vault that has no manifest yet is refused untouched", async () => {
  // Each of these has every path looking like a create's, or nearly, and is more than one create wrote.
  const copies: Readonly<Record<string, Readonly<Record<string, string>>>> = {
    "a second device": { ...OWN, [`devices/${OTHER}/000001.dev`]: "record" },
    "a later record": { ...OWN, [`devices/${REPLICA}/000002.dev`]: "record" },
    "a later chunk": { ...OWN, [`tree/changes/${REPLICA}/000002.chg`]: "chunk" },
    "the replicas differ": {
      [`devices/${REPLICA}/000001.dev`]: "record",
      "tree/doc.json": NEW_TREE_DOCUMENT,
      [`tree/changes/${OTHER}/000001.chg`]: "chunk",
    },
    "a second replica's chunk": { ...OWN, [`tree/changes/${OTHER}/000001.chg`]: "chunk" },
    "another document": { ...OWN, "tree/doc.json": '{"kind":"board","format":1}\n' },
    "a newer document format": { ...OWN, "tree/doc.json": '{"kind":"tree","format":2}\n' },
    "an empty document": { ...OWN, "tree/doc.json": "" },
    "a document with more": { ...OWN, "tree/doc.json": `${NEW_TREE_DOCUMENT}{"more":1}\n` },
    "two files being written beside one name": {
      ...OWN,
      [`tree/changes/${REPLICA}/000001.chg.0123456789ab.part`]: "",
      [`tree/changes/${REPLICA}/000001.chg.ba9876543210.part`]: "",
    },
    "a larger real vault without its manifest": {
      [`devices/${REPLICA}/000001.dev`]: "record",
      [`devices/${OTHER}/000001.dev`]: "record",
      "tree/doc.json": NEW_TREE_DOCUMENT,
      ...Object.fromEntries(
        Array.from({ length: 300 }, (_, index) => [
          `tree/changes/${REPLICA}/${String(index + 1).padStart(6, "0")}.chg`,
          "chunk",
        ]),
      ),
    },
  };
  for (const [name, files] of Object.entries(copies)) {
    await withTemporaryFolder(async (root) => {
      const folder = join(root, "Copy");
      await lay(folder, files);
      const before = await filesUnder(folder);
      assertEquals(
        await LocalFolderStorage.clearInterruptedCreate(folder, newVaultShape(false)),
        false,
        name,
      );
      assertEquals(await filesUnder(folder), before, name);
      // And a create into it is refused the same way, with nothing taken from the folder.
      const error = await assertRejects(
        () => createVaultWithTree(folder, null, null, DEVICE, DEVICE.replica),
        VaultError,
        "",
        name,
      );
      assertEquals(error.problem, "folder_not_empty", name);
      assertEquals(await filesUnder(folder), before, name);
    });
  }
});

Deno.test("new vault files: an encrypted create's sealed document is told by its seal, and a plain one never passes for it", async () => {
  await withTemporaryFolder(async (root) => {
    // A cut-off encrypted create is cleared; its tree document is sealed, not the plain text.
    const folder = join(root, "Sealed");
    const { write } = stopAfter(folder, Number.POSITIVE_INFINITY);
    await createVaultWithTree(folder, KEY, null, DEVICE, DEVICE.replica, { write });
    await Deno.remove(join(folder, MANIFEST_FILE));
    assertEquals(
      await LocalFolderStorage.clearInterruptedCreate(folder, newVaultShape(true)),
      true,
    );
    // The plain text is no sealed document, and sealed bytes are no plain one.
    const plain = join(root, "Plain");
    await lay(plain, OWN);
    assertEquals(
      await LocalFolderStorage.clearInterruptedCreate(plain, newVaultShape(true)),
      false,
    );
    const forged = join(root, "Forged");
    await lay(forged, { ...OWN, "tree/doc.json": "NSEAL not a seal" });
    assertEquals(
      await LocalFolderStorage.clearInterruptedCreate(forged, newVaultShape(true)),
      false,
    );
    assertEquals(
      await LocalFolderStorage.clearInterruptedCreate(forged, newVaultShape(false)),
      false,
    );
  });
});

/**
 * A writer that copies the folder as it stands, with the bytes of every file, at the start of each
 * write (the file about to be written is there, empty, under its name still being written), and
 * stops taking snapshots after `limit` of them.
 */
function stopAfter(folder: string, limit: number) {
  const snapshots: string[] = [];
  const write = async (file: Deno.FsFile, bytes: Uint8Array): Promise<number> => {
    if (snapshots.length < limit) {
      const copy = `${folder}.snapshot-${snapshots.length}`;
      await copyTree(folder, copy);
      snapshots.push(copy);
    }
    return await file.write(bytes);
  };
  return { snapshots, write };
}

/**
 * Copies a folder and everything under it.
 */
async function copyTree(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    if (entry.isDirectory) await copyTree(join(from, entry.name), join(to, entry.name));
    else {
      try {
        await Deno.copyFile(join(from, entry.name), join(to, entry.name));
      } catch (error) {
        // A file still open for writing cannot be copied on Windows; the state has it, empty.
        if (entry.name.endsWith(".part")) {
          await Deno.writeFile(join(to, entry.name), new Uint8Array());
        } else throw error;
      }
    }
  }
}

for (const sealed of [false, true]) {
  Deno.test(`new vault files: every state a real ${sealed ? "encrypted " : ""}create can be stopped in is cleared by the shape`, async () => {
    await withTemporaryFolder(async (root) => {
      const folder = join(root, "Mine");
      const { snapshots, write } = stopAfter(folder, 99);
      await createVaultWithTree(folder, sealed ? KEY : null, null, DEVICE, DEVICE.replica, {
        write,
      });
      // Four writes: the three first files, side by side, and the manifest. A snapshot is taken as
      // each begins, so the last holds the three files and the manifest being written.
      assertEquals(snapshots.length, 4);
      const manifestPartial = snapshots[3] ?? "";
      assert(
        (await filesUnder(manifestPartial)).some((path) =>
          /^notorious\.json\.[0-9a-f]{12}\.part$/.test(path)
        ),
        "the last state holds the manifest's file being written",
      );
      for (const snapshot of snapshots) {
        const files = await filesUnder(snapshot);
        assertEquals(
          await LocalFolderStorage.clearInterruptedCreate(snapshot, newVaultShape(sealed)),
          true,
          files.join(", "),
        );
        assertEquals(await filesUnder(snapshot), []);
      }
    });
  });
}

Deno.test("new vault files: a create that fails beside a file that is not its own says what it left and where", async () => {
  await withTemporaryFolder(async (root) => {
    const folder = join(root, "Mine");
    let calls = 0;
    const write = async (file: Deno.FsFile, bytes: Uint8Array): Promise<number> => {
      calls++;
      if (calls === 2) {
        // Something of the person's lands in the folder while the create is under way, and the disk fills.
        await Deno.writeTextFile(join(folder, "notes.txt"), "mine");
        throw new Error(FULL_DISK);
      }
      return await file.write(bytes);
    };
    const lines: string[] = [];
    routeErrorLog(() => {})();
    const restore = routeErrorLog((line) => lines.push(line));
    try {
      const error = await assertRejects(
        () => createVaultWithTree(folder, null, null, DEVICE, DEVICE.replica, { write }),
        VaultError,
      );
      assertEquals(error.problem, "folder_not_empty");
      // The person is told, plainly, where the leftovers are.
      assertStringIncludes(error.message, folder);
      assertStringIncludes(error.message, "left in");
      assert(error.cause !== undefined, "what failed is kept as the cause");
    } finally {
      restore();
    }
    // The person's file is untouched, and so is what the create had begun.
    assertEquals(await Deno.readTextFile(join(folder, "notes.txt")), "mine");
    // The log has it, with no file name from the folder.
    const joined = lines.join("\n");
    assertStringIncludes(joined, "storage.failed");
    assert(!joined.includes("notes.txt"), "the log names none of the person's files");
  });
});
