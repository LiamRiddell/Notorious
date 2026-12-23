/**
 * Clearing what an interrupted create left (ADR-0502): only the files and folders a create makes,
 * each at its own place and depth, and a file still being written beside a name a create writes;
 * never a stranger's file, a file that only ends in `.part`, a folder of a person's (an empty
 * project skeleton included), a link, or a folder past a bound, and never from a place that is not
 * the one the create made.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { VaultFenceError } from "@notorious/storage";
import {
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  removeWithRetry,
  renameWithRetry,
} from "#test-kit";
import { type CreatedShape, LocalFolderStorage, TEMPORARY_SUFFIX } from "../module.ts";

const OURS = new Set(["devices/a/1.dev", "tree/doc.json", "tree/changes/a/1.chg"]);
const FOLDERS = new Set(["devices", "devices/a", "tree", "tree/changes", "tree/changes/a", "docs"]);
const MANIFEST = "notorious.json";
const SHAPE: CreatedShape = {
  file: (path) => OURS.has(path),
  folder: (path) => FOLDERS.has(path),
  written: (path) => path === MANIFEST || OURS.has(path),
};
/**
 * Twelve hexadecimal digits, as a create names a file still being written.
 */
const RANDOM = "0123456789ab";

async function withRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-clear-" }));
  try {
    await run(root);
  } finally {
    await removeWithRetry(root);
  }
}

async function lay(folder: string, paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    const target = join(folder, ...path.split("/"));
    await Deno.mkdir(join(target, ".."), { recursive: true });
    await Deno.writeTextFile(target, "x");
  }
}

async function there(folder: string): Promise<boolean> {
  try {
    await Deno.lstat(folder);
    return true;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

Deno.test("clearInterruptedCreate: it clears the files a create names, a file still being written and the folders between them, and keeps the folder", async () => {
  await withRoot(async (root) => {
    const folder = join(root, "Vault");
    await lay(folder, [
      ...OURS,
      `tree/doc.json.${RANDOM}${TEMPORARY_SUFFIX}`,
      `${MANIFEST}.${RANDOM}${TEMPORARY_SUFFIX}`,
      `devices/a/1.dev.${RANDOM}${TEMPORARY_SUFFIX}`,
    ]);
    await Deno.mkdir(join(folder, "docs"));
    assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, SHAPE), true);
    assertEquals([...Deno.readDirSync(folder)].length, 0);
  });
});

Deno.test("clearInterruptedCreate: a folder that is not there, or is a file, clears nothing and says so", async () => {
  await withRoot(async (root) => {
    assertEquals(
      await LocalFolderStorage.clearInterruptedCreate(join(root, "none"), SHAPE),
      false,
    );
    await Deno.writeTextFile(join(root, "file"), "x");
    assertEquals(
      await LocalFolderStorage.clearInterruptedCreate(join(root, "file"), SHAPE),
      false,
    );
    assertEquals(await Deno.readTextFile(join(root, "file")), "x");
  });
});

Deno.test("clearInterruptedCreate: a stranger's file anywhere refuses the whole folder and nothing is removed", async () => {
  await withRoot(async (root) => {
    const folder = join(root, "Vault");
    await lay(folder, [...OURS, "tree/changes/a/notes.txt"]);
    assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, SHAPE), false);
    for (const path of [...OURS, "tree/changes/a/notes.txt"]) {
      assert(await there(join(folder, ...path.split("/"))), path);
    }
  });
});

Deno.test("clearInterruptedCreate: a link is never followed or removed, and refuses the folder", async () => {
  await withRoot(async (root) => {
    const folder = join(root, "Vault");
    const outside = join(root, "Outside");
    await lay(folder, ["tree/doc.json"]);
    await lay(outside, ["keep.txt"]);
    try {
      await Deno.symlink(outside, join(folder, "docs"), { type: "dir" });
    } catch (error) {
      // A machine that does not let this account make links cannot show this; the fence stays.
      assert(error instanceof Error);
      return;
    }
    assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, SHAPE), false);
    assert(await there(join(outside, "keep.txt")));
    assert(await there(join(folder, "tree", "doc.json")));
  });
});

Deno.test("clearInterruptedCreate: a folder holding more entries than a create ever makes is refused", async () => {
  await withRoot(async (root) => {
    const folder = join(root, "Vault");
    await Deno.mkdir(join(folder, "tree"), { recursive: true });
    // Every one is a file being written beside a name a create writes, so only the bound refuses.
    const names = (count: number) =>
      Array.from(
        { length: count },
        (_, index) => `doc.json.${index.toString(16).padStart(12, "0")}${TEMPORARY_SUFFIX}`,
      );
    for (const name of names(2_100)) await Deno.writeTextFile(join(folder, "tree", name), "");
    assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, SHAPE), false);
    assertEquals([...Deno.readDirSync(join(folder, "tree"))].length, 2_100);
    // Within the bound the same names are cleared, so the bound alone made the difference.
    for (const name of names(2_100).slice(1_000)) await Deno.remove(join(folder, "tree", name));
    assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, SHAPE), true);
  });
});

Deno.test("clearInterruptedCreate: hostile: names of the prototype are strangers, never a create's files", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      await withRoot(async (root) => {
        const folder = join(root, "Vault");
        await lay(folder, [word]);
        assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, SHAPE), false, word);
        assert(await there(join(folder, word)), word);
      });
    }
  });
});

Deno.test("discardCreated: it takes back what a create made and the folder it made, and not a folder that was there", async () => {
  await withRoot(async (root) => {
    const made = join(root, "Made");
    const storage = await LocalFolderStorage.make(made, ["tree"]);
    await lay(made, [...OURS]);
    await storage.discardCreated(SHAPE);
    assert(!await there(made));
    const chosen = join(root, "Chosen");
    await Deno.mkdir(chosen);
    const inChosen = await LocalFolderStorage.make(chosen, ["tree"]);
    await lay(chosen, [...OURS]);
    await inChosen.discardCreated(SHAPE);
    assert(await there(chosen));
    assertEquals([...Deno.readDirSync(chosen)].length, 0);
  });
});

Deno.test("discardCreated: a folder moved or replaced since it was made is refused and nothing is removed", async () => {
  await withRoot(async (root) => {
    const folder = join(root, "Vault");
    const storage = await LocalFolderStorage.make(folder, ["tree"]);
    await lay(folder, [...OURS]);
    await renameWithRetry(folder, join(root, "Moved"));
    const error = await assertRejects(() => storage.discardCreated(SHAPE), VaultFenceError);
    assertEquals(error.problem, "vault_moved");
    for (const path of OURS) assert(await there(join(root, "Moved", ...path.split("/"))), path);
    // A folder put in the old place is not the one made, and is not cleared either.
    await lay(folder, ["devices/a/1.dev"]);
    await assertRejects(() => storage.discardCreated(SHAPE), VaultFenceError);
    assert(await there(join(folder, "devices", "a", "1.dev")));
  });
});

Deno.test("clearInterruptedCreate: hostile: a file that only ends in .part is no create's, at any depth", async () => {
  // A download manager's partial file, in a folder a person has called what the vault is called.
  const strangers = [
    "movie.mp4.part",
    "movie.mp4.part.part",
    "a/b/c/movie.mp4.part",
    "tree/movie.mp4.part",
    "devices/a/movie.mp4.part",
    "tree/changes/a/movie.mp4.part",
    `movie.mp4.${RANDOM}${TEMPORARY_SUFFIX}`,
    `tree/other.json.${RANDOM}${TEMPORARY_SUFFIX}`,
    `docs/doc.json.${RANDOM}${TEMPORARY_SUFFIX}`,
    `tree/${MANIFEST}.${RANDOM}${TEMPORARY_SUFFIX}`,
    `devices/a/2.dev.${RANDOM}${TEMPORARY_SUFFIX}`,
  ];
  for (const stranger of strangers) {
    await withRoot(async (root) => {
      const folder = join(root, "Incomplete");
      await lay(folder, [stranger]);
      assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, SHAPE), false, stranger);
      assert(await there(join(folder, ...stranger.split("/"))), stranger);
    });
  }
});

Deno.test("clearInterruptedCreate: a file being written has the exact shape a create gives one", async () => {
  // Each is a create's own name with something wrong in its suffix: too short, too long, capital
  // letters, not hexadecimal, no dot, or a second suffix; none is a file being written.
  const lookAlikes = [
    "tree/doc.json.abc123.part",
    `tree/doc.json.${RANDOM}0.part`,
    `tree/doc.json.${RANDOM.toUpperCase()}.part`,
    "tree/doc.json.zzzzzzzzzzzz.part",
    `tree/doc.json${RANDOM}.part`,
    `tree/doc.json.${RANDOM}.part.part`,
    `tree/doc.json.${RANDOM}.PART`,
  ];
  for (const stranger of lookAlikes) {
    await withRoot(async (root) => {
      const folder = join(root, "Vault");
      await lay(folder, [stranger]);
      assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, SHAPE), false, stranger);
      assert(await there(join(folder, ...stranger.split("/"))), stranger);
    });
  }
});

Deno.test("clearInterruptedCreate: hostile: a person's folder tree, even an empty skeleton, is never cleared", async () => {
  const skeletons = [
    ["Projects/2025/Q1"],
    ["Projects/2025/Q1", "Projects/2025/Q2"],
    ["Photos"],
    // A folder of our name at the wrong depth or under the wrong parent is a person's.
    ["tree/devices"],
    ["devices/a/b"],
    ["docs/tree"],
    ["tree/changes/a/000001.chg"],
    ["devices/a/1.dev"],
    ["tree/doc.json"],
    ["tree/changes/a/deep/er"],
  ];
  for (const folders of skeletons) {
    await withRoot(async (root) => {
      const folder = join(root, "Incomplete");
      for (const each of folders) {
        await Deno.mkdir(join(folder, ...each.split("/")), { recursive: true });
      }
      assertEquals(
        await LocalFolderStorage.clearInterruptedCreate(folder, SHAPE),
        false,
        folders.join(),
      );
      for (const each of folders) assert(await there(join(folder, ...each.split("/"))), each);
    });
  }
});

Deno.test("clearInterruptedCreate: a create's own folders at their own places are cleared, empty or not", async () => {
  await withRoot(async (root) => {
    const folder = join(root, "Vault");
    for (const each of FOLDERS) {
      await Deno.mkdir(join(folder, ...each.split("/")), { recursive: true });
    }
    assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, SHAPE), true);
    assertEquals([...Deno.readDirSync(folder)].length, 0);
  });
});

Deno.test("discardCreated: a person's file that only ends in .part is left, and so is the folder holding it", async () => {
  await withRoot(async (root) => {
    const folder = join(root, "Vault");
    const storage = await LocalFolderStorage.make(folder, ["tree"]);
    await lay(folder, [...OURS, "movie.mp4.part", "Projects/2025/Q1/notes.part"]);
    await storage.discardCreated(SHAPE);
    assert(await there(join(folder, "movie.mp4.part")));
    assert(await there(join(folder, "Projects", "2025", "Q1", "notes.part")));
    assert(await there(join(folder, "tree", "doc.json")));
  });
});

Deno.test("discardCreated: it says when the folder holds more than the create made, and removes nothing", async () => {
  await withRoot(async (root) => {
    const folder = join(root, "Vault");
    const storage = await LocalFolderStorage.make(folder, ["tree"]);
    await lay(folder, [...OURS, "notes.txt"]);
    assertEquals(await storage.discardCreated(SHAPE), false);
    for (const path of [...OURS, "notes.txt"]) {
      assert(await there(join(folder, ...path.split("/"))), path);
    }
  });
});

Deno.test("clearInterruptedCreate: the shape's last look can refuse a set whose every path is a create's", async () => {
  await withRoot(async (root) => {
    const folder = join(root, "Vault");
    await lay(folder, [...OURS]);
    const seen: string[] = [];
    const strict: CreatedShape = {
      ...SHAPE,
      whole: (found, read) => {
        seen.push(...found.files);
        return read("tree/doc.json").then((bytes) => bytes.length === 0);
      },
    };
    // The file holds "x", so the last look refuses and nothing is removed.
    assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, strict), false);
    assertEquals(seen.sort(), [...OURS].sort());
    assert(await there(join(folder, "tree", "doc.json")));
    // A file it cannot read, or one that is large, refuses too.
    const unreadable: CreatedShape = {
      ...SHAPE,
      whole: (_found, read) => read("tree/missing.json").then(() => true),
    };
    assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, unreadable), false);
    await Deno.writeTextFile(join(folder, "tree", "doc.json"), "y".repeat(5_000));
    const large: CreatedShape = {
      ...SHAPE,
      whole: (_found, read) => read("tree/doc.json").then(() => true),
    };
    assertEquals(await LocalFolderStorage.clearInterruptedCreate(folder, large), false);
    assert(await there(join(folder, "tree", "doc.json")));
  });
});
