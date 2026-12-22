import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PATH_ESCAPES, PROTOTYPE_WORDS } from "#test-kit";
import { FolderSegmentStore, MemorySegmentStore } from "../module.ts";
import { ArgumentError } from "@notorious/validation/errors";

const VAULT = "01JB8Q00000000000000000VAT";
const BOARD = "01JB8Q00000000000000000BEN";

/**
 * Runs `test` with a store in a new folder, removed afterwards.
 */
async function withFolder(
  test: (store: FolderSegmentStore, folder: string) => Promise<void>,
): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-segments-" });
  try {
    await test(new FolderSegmentStore(join(folder, "search")), join(folder, "search"));
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

Deno.test("segment store: a board's bytes are written, read back, replaced and removed", async () => {
  await withFolder(async (store, folder) => {
    assertEquals(await store.read(VAULT, BOARD), null);
    await store.write(VAULT, BOARD, new Uint8Array([1, 2, 3]));
    assertEquals(await store.read(VAULT, BOARD), new Uint8Array([1, 2, 3]));
    await store.write(VAULT, BOARD, new Uint8Array([4]));
    assertEquals(await store.read(VAULT, BOARD), new Uint8Array([4]));
    // One file per board in a folder per vault, and nothing left beside it.
    const names = [...Deno.readDirSync(join(folder, VAULT))].map((entry) => entry.name);
    assertEquals(names, [`${BOARD}.segment`]);
    await store.remove(VAULT, BOARD);
    assertEquals(await store.read(VAULT, BOARD), null);
    // Removing what is not there is no error.
    await store.remove(VAULT, BOARD);
  });
});

Deno.test("segment store: a write that fails leaves the old file and no temporary one", async () => {
  await withFolder(async (store, folder) => {
    await store.write(VAULT, BOARD, new Uint8Array([1]));
    // A folder where the file should be: the rename over it fails.
    await Deno.remove(join(folder, VAULT, `${BOARD}.segment`));
    await Deno.mkdir(join(folder, VAULT, `${BOARD}.segment`, "inside"), { recursive: true });
    await assertRejects(() => store.write(VAULT, BOARD, new Uint8Array([2])));
    const names = [...Deno.readDirSync(join(folder, VAULT))].map((entry) => entry.name);
    assertEquals(names, [`${BOARD}.segment`]);
  });
});

Deno.test("segment store: a temporary file left by a crash is never read", async () => {
  await withFolder(async (store, folder) => {
    await Deno.mkdir(join(folder, VAULT), { recursive: true });
    await Deno.writeFile(join(folder, VAULT, `${BOARD}.segment.left.tmp`), new Uint8Array([9]));
    assertEquals(await store.read(VAULT, BOARD), null);
  });
});

Deno.test("segment store: no name that is not an id becomes part of a path", async () => {
  await withFolder(async (store, folder) => {
    const names = [...PATH_ESCAPES, ...PROTOTYPE_WORDS, "", BOARD.toLowerCase(), `${BOARD}x`];
    for (const name of names) {
      const refusals = [
        await assertRejects(() => store.write(name, BOARD, new Uint8Array([1])), ArgumentError),
        await assertRejects(() => store.write(VAULT, name, new Uint8Array([1])), ArgumentError),
        await assertRejects(() => store.read(name, BOARD), ArgumentError),
        await assertRejects(() => store.remove(VAULT, name), ArgumentError),
      ];
      // Each says which name was refused, and that it came from the search worker.
      assertEquals(refusals.map((refusal) => refusal.context["argument"]), [
        "vault",
        "board",
        "vault",
        "board",
      ]);
      assert(refusals.every((refusal) => refusal.code === "argument.invalid"));
      assert(refusals.every((refusal) => refusal.part === "search-worker"));
    }
    // Nothing was made, inside the folder or beside it.
    assertEquals([...Deno.readDirSync(join(folder, ".."))].map((entry) => entry.name), []);
  });
});

Deno.test("segment store: in memory, a copy of the bytes is kept", async () => {
  const store = new MemorySegmentStore();
  const bytes = new Uint8Array([1, 2]);
  await store.write(VAULT, BOARD, bytes);
  bytes[0] = 7;
  assertEquals(await store.read(VAULT, BOARD), new Uint8Array([1, 2]));
  assertEquals(store.size, 1);
  await store.remove(VAULT, BOARD);
  assertEquals(await store.read(VAULT, BOARD), null);
  for (const word of PROTOTYPE_WORDS) assertEquals(await store.read(word, word), null);
});

Deno.test("segment store: a vault's boards are listed by the files named for a board", async () => {
  await withFolder(async (store, folder) => {
    assertEquals(await store.list(VAULT), []);
    await store.write(VAULT, BOARD, new Uint8Array([1]));
    await Deno.writeFile(join(folder, VAULT, `${BOARD}.segment.left.tmp`), new Uint8Array([9]));
    await Deno.writeFile(join(folder, VAULT, "notes.segment"), new Uint8Array([9]));
    await Deno.writeFile(join(folder, VAULT, "__proto__.segment"), new Uint8Array([9]));
    await Deno.mkdir(join(folder, VAULT, "01JB8Q00000000000000000XYZ.segment"));
    assertEquals(await store.list(VAULT), [BOARD]);
    assertEquals(await store.list("01JB8Q00000000000000000ZTR"), []);
    for (const name of [...PATH_ESCAPES, ...PROTOTYPE_WORDS]) {
      await assertRejects(() => store.list(name), ArgumentError);
    }
  });
});

Deno.test("segment store: the head of a file is its first bytes, and nothing for a missing file", async () => {
  await withFolder(async (store) => {
    assertEquals(await store.head(VAULT, BOARD, 4), null);
    await store.write(VAULT, BOARD, new Uint8Array([1, 2, 3, 4, 5, 6]));
    assertEquals(await store.head(VAULT, BOARD, 4), new Uint8Array([1, 2, 3, 4]));
    assertEquals(await store.head(VAULT, BOARD, 100), new Uint8Array([1, 2, 3, 4, 5, 6]));
    assertEquals(await store.head(VAULT, BOARD, 0), new Uint8Array(0));
    await store.write(VAULT, BOARD, new Uint8Array(0));
    assertEquals(await store.head(VAULT, BOARD, 4), new Uint8Array(0));
    for (const name of [...PATH_ESCAPES, ...PROTOTYPE_WORDS]) {
      await assertRejects(() => store.head(name, BOARD, 4), ArgumentError);
      await assertRejects(() => store.head(VAULT, name, 4), ArgumentError);
    }
  });
});

Deno.test("segment store in memory: lists a vault's boards and gives the head of a file", async () => {
  const store = new MemorySegmentStore();
  await store.write(VAULT, BOARD, new Uint8Array([1, 2, 3]));
  await store.write("01JB8Q00000000000000000ZTR", BOARD, new Uint8Array([9]));
  assertEquals(await store.list(VAULT), [BOARD]);
  assertEquals(await store.list("01JB8Q00000000000000000NNN"), []);
  assertEquals(await store.head(VAULT, BOARD, 2), new Uint8Array([1, 2]));
  assertEquals(await store.head(VAULT, "01JB8Q00000000000000000XYZ", 2), null);
});
