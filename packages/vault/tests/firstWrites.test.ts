/**
 * The first files of a new vault (ADR-0502): this device's record, the tree's `doc.json` and the
 * tree's first chunk are written together, and the manifest last. A folder without a manifest is no
 * vault, so a failure or a crash before it leaves nothing that opens, the clearing a failure does
 * and the clearing a retry does touch only what a create makes, and the files are the ones the
 * order before it wrote.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { StorageFailedError, VaultFenceError } from "@notorious/storage";
import {
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  removeWithRetry,
  renameWithRetry,
} from "#test-kit";
import { createTree, openTree } from "../src/boards.ts";
import { type DeviceIdentity, MANIFEST_FILE, openVault, VaultError } from "../module.ts";
import { createVault, createVaultAlongside, isNewVaultFile } from "../src/vault.ts";
import { createVaultWithTree, openVaultWithTree } from "../src/vaultStarts.ts";

const DEVICE: DeviceIdentity = {
  replica: "01JB8Q00000000000000000DEV",
  seed: new Uint8Array(32).fill(9),
  name: "Laptop",
};
const KEY = Uint8Array.from({ length: 32 }, (_, index) => index + 1);
const RECORD = `devices/${DEVICE.replica}/000001.dev`;
const TREE_DOCUMENT = "tree/doc.json";
const FIRST_CHUNK = `tree/changes/${DEVICE.replica}/000001.chg`;
const FIRST_FILES = [RECORD, TREE_DOCUMENT, FIRST_CHUNK];
const FULL_DISK = "There is not enough space on the disk. (os error 112)";

async function withTemporaryFolder(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-first-" }));
  try {
    await run(root);
  } finally {
    await removeWithRetry(root);
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

/**
 * Every file under `folder`, by path from it with forward slashes, sorted.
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

/**
 * What the writer a test hands the storage saw: each call in the order it came, with what was on
 * disk when it began, and how many of the first files were being written at once.
 */
interface Seen {
  readonly calls: {
    readonly manifest: boolean;
    manifestThere: boolean;
    there: string[];
  }[];
  inFlight: number;
  mostInFlight: number;
}

/**
 * A writer for `folder` that records each call. With `failAt`, the call of that number writes half
 * of its bytes and then fails as a full disk does. Without `failAt`, the calls for the first files
 * wait for each other for up to a second, so the most that were in flight at once shows whether
 * they were written together.
 */
function recorder(folder: string, failAt: number | null = null) {
  const seen: Seen = { calls: [], inFlight: 0, mostInFlight: 0 };
  const write = async (file: Deno.FsFile, bytes: Uint8Array): Promise<number> => {
    // The call takes its number before anything is awaited, so two writes at once never share one.
    const manifest = new TextDecoder().decode(bytes.subarray(0, 14)).startsWith('{\n  "format"');
    const there: string[] = [];
    const call = { manifest, manifestThere: false, there };
    const number = seen.calls.push(call) - 1;
    for (const path of FIRST_FILES) if (await exists(join(folder, path))) there.push(path);
    call.manifestThere = await exists(join(folder, MANIFEST_FILE));
    if (number === failAt) {
      await file.write(bytes.subarray(0, Math.floor(bytes.byteLength / 2)));
      throw new Error(FULL_DISK);
    }
    if (!manifest && failAt === null) {
      seen.inFlight++;
      seen.mostInFlight = Math.max(seen.mostInFlight, seen.inFlight);
      for (let waited = 0; waited < 1_000 && seen.inFlight < 3; waited += 10) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      seen.inFlight--;
    }
    return await file.write(bytes);
  };
  return { seen, write };
}

const WAYS: readonly { name: string; key: Uint8Array | null }[] = [
  { name: "a plain vault", key: null },
  { name: "an encrypted vault", key: KEY },
];

for (const way of WAYS) {
  Deno.test(`first writes: ${way.name}'s record, tree document and first chunk are written together and its manifest last`, async () => {
    await withTemporaryFolder(async (root) => {
      const folder = join(root, "Mine");
      const { seen, write } = recorder(folder);
      const started = await createVaultWithTree(folder, way.key, null, DEVICE, DEVICE.replica, {
        write,
      });
      assert(started.opened.manifest.id.length === 26);
      assertEquals(seen.calls.length, 4);
      const last = seen.calls[3];
      assert(last?.manifest, "the manifest is the last write");
      for (const call of seen.calls.slice(0, 3)) {
        assert(!call.manifest, "no other write is the manifest");
        assert(!call.manifestThere, "no file is written once the manifest is down");
      }
      assertEquals(last?.there, FIRST_FILES, "every first file is down before the manifest");
      assertEquals(seen.mostInFlight, 3, "the three first files were written at the same time");
      assertEquals(await filesUnder(folder), [...FIRST_FILES, MANIFEST_FILE].sort());
      // The vault opens and its tree is the tree a new vault has.
      const again = await openVaultWithTree(folder, way.key, DEVICE, DEVICE.replica);
      assertEquals(again.opened.manifest, started.opened.manifest);
      assertEquals(again.tree.tree.entries(), started.tree.tree.entries());
    });
  });

  Deno.test(`first writes: ${way.name} that fails at any one write leaves no vault and no file, and the same name is made again`, async () => {
    for (let failAt = 0; failAt < 4; failAt++) {
      await withTemporaryFolder(async (root) => {
        const folder = join(root, "Mine");
        const { write } = recorder(folder, failAt);
        const error = await assertRejects(
          () => createVaultWithTree(folder, way.key, null, DEVICE, DEVICE.replica, { write }),
          StorageFailedError,
          "",
          `write ${failAt}`,
        );
        assertEquals(error.problem, "full", `write ${failAt}`);
        // The folder this create made is gone with everything in it, the manifest never down.
        assert(!await exists(folder), `write ${failAt} left the folder`);
        // The same name makes a vault.
        const retried = await createVaultWithTree(folder, way.key, null, DEVICE, DEVICE.replica);
        assertEquals(await filesUnder(folder), [...FIRST_FILES, MANIFEST_FILE].sort());
        const opened = await openVault(folder, way.key, DEVICE);
        assertEquals(opened.manifest.id, retried.opened.manifest.id);
      });
    }
  });

  Deno.test(`first writes: a folder the person chose that is empty stays, empty, after ${way.name} fails`, async () => {
    for (let failAt = 0; failAt < 4; failAt++) {
      await withTemporaryFolder(async (root) => {
        const folder = join(root, "Chosen");
        await Deno.mkdir(folder);
        const { write } = recorder(folder, failAt);
        await assertRejects(() =>
          createVaultWithTree(folder, way.key, null, DEVICE, DEVICE.replica, { write })
        );
        assertEquals(await filesUnder(folder), [], `write ${failAt}`);
        assertEquals([...Deno.readDirSync(folder)].length, 0, `write ${failAt}`);
        await createVaultWithTree(folder, way.key, null, DEVICE, DEVICE.replica);
        assert(await exists(join(folder, MANIFEST_FILE)));
      });
    }
  });
}

Deno.test("first writes: a create cut short at any point leaves files that no vault opens from, and a retry clears them", async () => {
  // Every state a crash can leave: some of the three first files down, never the manifest.
  const subsets = [
    [],
    [RECORD],
    [TREE_DOCUMENT],
    [FIRST_CHUNK],
    [RECORD, TREE_DOCUMENT],
    [
      RECORD,
      FIRST_CHUNK,
    ],
    [TREE_DOCUMENT, FIRST_CHUNK],
    FIRST_FILES,
  ];
  for (const kept of subsets) {
    await withTemporaryFolder(async (root) => {
      const folder = join(root, "Cut");
      await createVaultWithTree(folder, null, null, DEVICE, DEVICE.replica);
      await Deno.remove(join(folder, MANIFEST_FILE));
      for (const path of FIRST_FILES) {
        if (!kept.includes(path)) await Deno.remove(join(folder, path));
      }
      // A file still being written when the process died is no vault file either.
      await Deno.writeTextFile(join(folder, "tree", "doc.json.0123456789ab.part"), "{");
      await assertRejects(() => openVault(folder, null, DEVICE), VaultError);
      const retried = await createVaultWithTree(folder, null, null, DEVICE, DEVICE.replica);
      assertEquals(await filesUnder(folder), [...FIRST_FILES, MANIFEST_FILE].sort(), kept.join());
      assertEquals((await openVault(folder, null, DEVICE)).manifest, retried.opened.manifest);
    });
  }
});

Deno.test("first writes: hostile: a folder holding anything but a create's own files is refused whole and nothing in it is touched", async () => {
  // Each of these, laid among a create's leftovers, is something a create never makes: a person's
  // file, a look-alike name in a folder of ours, another vault's folders, or a real manifest.
  const strangers = [
    "notes.txt",
    "tree/notes.txt",
    "devices/notes.txt",
    "devices/other.dev",
    `devices/${DEVICE.replica}/000001.txt`,
    `devices/${DEVICE.replica}/000001.dev.bak`,
    "tree/changes/not-an-id/000001.chg",
    `tree/changes/${DEVICE.replica}/1.chg`,
    "docs/board.json",
    "blobs/photo.png",
    "movie.mp4.part",
    "tree/movie.mp4.part",
    MANIFEST_FILE,
  ];
  for (const stranger of strangers) {
    await withTemporaryFolder(async (root) => {
      const folder = join(root, "Busy");
      await createVaultWithTree(folder, null, null, DEVICE, DEVICE.replica);
      if (stranger !== MANIFEST_FILE) await Deno.remove(join(folder, MANIFEST_FILE));
      await Deno.mkdir(join(folder, ...stranger.split("/").slice(0, -1)), { recursive: true });
      if (stranger !== MANIFEST_FILE) await Deno.writeTextFile(join(folder, stranger), "mine");
      const before = await filesUnder(folder);
      const error = await assertRejects(
        () => createVaultWithTree(folder, null, null, DEVICE, DEVICE.replica),
        VaultError,
        "",
        stranger,
      );
      assertEquals(error.problem, "folder_not_empty", stranger);
      assertEquals(await filesUnder(folder), before, `${stranger} was touched`);
    });
  }
});

Deno.test("first writes: a file is a create's own only when its whole path says so", () => {
  for (const own of FIRST_FILES) assert(isNewVaultFile(own), own);
  // Paths that look a little like a create's file and are not: other names, other depths, other
  // cases, a number of the wrong width, a path that climbs, the manifest.
  for (
    const not of [
      "",
      MANIFEST_FILE,
      "tree",
      "tree/",
      "tree/changes",
      "tree/doc.json/",
      "tree/DOC.json",
      "../tree/doc.json",
      "tree/changes/../doc.json",
      `devices/${DEVICE.replica}`,
      `devices/${DEVICE.replica}/000001.dev/extra`,
      `devices/${DEVICE.replica.toLowerCase()}/000001.dev`,
      `devices/${DEVICE.replica}/00001.dev`,
      `devices/${DEVICE.replica}/0000001.dev`,
      `tree/changes/${DEVICE.replica}/000001.dev`,
      "docs/board.json",
      // A fifth segment under a name made like a chunk file, or a fourth under a record's, is a
      // whole subtree of somebody's, never one file of a create's.
      `${FIRST_CHUNK}/anything/deep.txt`,
      `${FIRST_CHUNK}/anything`,
      `${FIRST_CHUNK}/`,
      `${RECORD}/anything/deep.txt`,
      `${TREE_DOCUMENT}/anything`,
      `tree/${DEVICE.replica}/changes/000001.chg`,
      `tree/changes/${DEVICE.replica}/sub/000001.chg`,
      `tree/changes/${DEVICE.replica}`,
      "tree/changes/000001.chg",
      "devices/000001.dev",
    ]
  ) assert(!isNewVaultFile(not), JSON.stringify(not));
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) assertEquals(isNewVaultFile(word), false);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(isNewVaultFile(`devices/${word}/000001.dev`), false);
    }
  });
});

Deno.test("first writes: a vault moved while it is made is left where it went and the old place is free", async () => {
  await withTemporaryFolder(async (root) => {
    const folder = join(root, "Mine");
    const moved = join(root, "Moved");
    const error = await assertRejects(
      () =>
        createVaultAlongside(folder, new Date(), null, null, DEVICE, async (storage) => {
          const made = await createTree(storage, DEVICE.replica);
          // Wait for the record, written beside the tree, to be whole, then move the folder.
          for (let waited = 0; waited < 5_000; waited += 20) {
            const found: string[] = await filesUnder(folder).catch(() => []);
            if (found.includes(RECORD) && found.every((path) => !path.endsWith(".part"))) break;
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          // Windows refuses a rename while a file in the folder is still open; the files close at
          // once, so the move is tried again until it goes through.
          for (let tries = 0; tries < 100; tries++) {
            try {
              await renameWithRetry(folder, moved);
              break;
            } catch (error) {
              if (!(error instanceof Deno.errors.PermissionDenied) || tries === 99) throw error;
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
          }
          return made;
        }),
      VaultFenceError,
    );
    assertEquals(error.problem, "vault_moved");
    // Nothing was written at the old place and nothing was cleared from the new one.
    assert(!await exists(folder));
    assertEquals(await filesUnder(moved), [...FIRST_FILES].sort());
    // The old name makes a vault now.
    await createVaultWithTree(folder, null, null, DEVICE, DEVICE.replica);
    assert(await exists(join(folder, MANIFEST_FILE)));
  });
});

Deno.test("first writes: the files are the ones the order before wrote, byte for byte where the format fixes them", async () => {
  await withTemporaryFolder(async (root) => {
    const now = new Date("2026-11-21T00:00:00.000Z");
    const id = "01JB8Q00000000000000000VT0";
    const before = join(root, "Before");
    const after = join(root, "After");
    // The order before: the manifest, the record, then the tree.
    const old = await createVault(before, now, null, id, DEVICE);
    const oldTree = await openTree(old.storage, DEVICE.replica);
    const made = await createVaultAlongside(
      after,
      now,
      null,
      id,
      DEVICE,
      (storage) => createTree(storage, DEVICE.replica),
    );
    assertEquals(await filesUnder(after), await filesUnder(before));
    for (const path of [MANIFEST_FILE, TREE_DOCUMENT]) {
      assertEquals(
        await Deno.readFile(join(after, path)),
        await Deno.readFile(join(before, path)),
        path,
      );
    }
    assertEquals(made.vault.manifest, old.manifest);
    assertEquals(made.made.tree.entries(), oldTree.tree.entries());
    // The device reads the same tree from either.
    const fromBefore = await openVault(before, null, DEVICE);
    const fromAfter = await openVault(after, null, DEVICE);
    assertEquals(
      (await openTree(fromAfter.storage, DEVICE.replica)).tree.entries(),
      (await openTree(fromBefore.storage, DEVICE.replica)).tree.entries(),
    );
  });
});

Deno.test("first writes: hostile: a folder of partial downloads or an empty project skeleton is refused whole and untouched", async () => {
  // A person made a vault called Incomplete in a place that holds a folder of that name.
  const layouts: readonly { files: string[]; folders: string[] }[] = [
    { files: ["movie.mp4.part", "album/song.flac.part"], folders: [] },
    { files: [], folders: ["Projects/2025/Q1"] },
    { files: [], folders: ["Projects/2025/Q1", "Projects/2025/Q2", "Photos"] },
    { files: ["movie.mp4.part"], folders: ["Projects/2025/Q1", "tree", "docs"] },
    { files: ["tree/doc.json.part", `${FIRST_CHUNK}.part`], folders: [] },
    { files: [], folders: ["devices/other", "tree/changes/other/deep"] },
    // A folder named like a chunk or a record, with a file somewhere under it, is a person's.
    { files: [`${FIRST_CHUNK}/anything/deep.txt`], folders: [] },
    { files: [`${RECORD}/anything/deep.txt`, `${TREE_DOCUMENT}/anything`], folders: [] },
  ];
  for (const layout of layouts) {
    await withTemporaryFolder(async (root) => {
      const folder = join(root, "Incomplete");
      await Deno.mkdir(folder);
      for (const path of layout.files) {
        await Deno.mkdir(join(folder, ...path.split("/").slice(0, -1)), { recursive: true });
        await Deno.writeTextFile(join(folder, ...path.split("/")), "x");
      }
      for (const path of layout.folders) {
        await Deno.mkdir(join(folder, ...path.split("/")), { recursive: true });
      }
      const before = await filesUnder(folder);
      const folderBefore = await foldersUnder(folder);
      const error = await assertRejects(
        () => createVaultWithTree(folder, null, null, DEVICE, DEVICE.replica),
        VaultError,
      );
      assertEquals(error.problem, "folder_not_empty", JSON.stringify(layout));
      assertEquals(await filesUnder(folder), before, JSON.stringify(layout));
      assertEquals(await foldersUnder(folder), folderBefore, JSON.stringify(layout));
    });
  }
});

/**
 * Every folder under `folder`, by path from it with forward slashes, sorted.
 */
async function foldersUnder(folder: string, shown = ""): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(join(folder, shown))) {
    const path = shown === "" ? entry.name : `${shown}/${entry.name}`;
    if (entry.isDirectory) found.push(path, ...await foldersUnder(folder, path));
  }
  return found.sort();
}
