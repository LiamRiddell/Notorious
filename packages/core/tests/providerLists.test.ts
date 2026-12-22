/**
 * @module
 * The last good list of each provider's models, kept in a device file (ADR-0539 decision 3, agent
 * chat step 12b): a good list is kept and read back, a file that is corrupt, oversized or edited by
 * hand reads as no list and is logged, a write is atomic so a quit or a full disk keeps the last
 * good list, an id that is not a ULID names no path, and removing a provider removes its file.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { ArgumentError, IOError } from "@notorious/validation/errors";
import { newId } from "@notorious/vault";
import { MAX_LIST_FILE_BYTES, ProviderLists, readList } from "../src/providerLists.ts";

/**
 * A folder for lists, removed after `run`, with what was logged.
 */
async function inFolder(run: (folder: string, lines: string[]) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-lists-" }));
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    await run(join(root, "modelLists"), lines);
  } finally {
    unroute();
    await Deno.remove(root, { recursive: true });
  }
}

const LIST = { read: 1_700_000_000_000, cut: false, models: ["llama3.2:3b", "qwen3:8b"] };

Deno.test("lists: a good list is kept in its own file and read back", async () => {
  await inFolder(async (folder) => {
    const lists = new ProviderLists(folder);
    const id = newId();
    assertEquals(await lists.read(id), null, "none yet");
    await lists.write(id, LIST);
    assertEquals(await lists.read(id), LIST);
    assertEquals(await lists.read(newId()), null, "another provider has none");
    // A new run of the app reads what the last one kept.
    assertEquals(await new ProviderLists(folder).read(id), LIST);
    assertEquals([...Deno.readDirSync(folder)].map((entry) => entry.name), [`${id}.json`]);
  });
});

Deno.test("lists: with no folder the list is kept in memory for the run", async () => {
  const lists = new ProviderLists(null);
  const id = newId();
  await lists.write(id, LIST);
  assertEquals(await lists.read(id), LIST);
  await lists.remove(id);
  assertEquals(await lists.read(id), null);
});

Deno.test("lists: a file that is corrupt, too large, not a list or edited by hand reads as none, is logged, and is rewritten by the next good list", async () => {
  // Eight kinds of bad file, each written where the list would be and read back.
  await inFolder(async (folder, lines) => {
    const lists = new ProviderLists(folder);
    const id = newId();
    await Deno.mkdir(folder, { recursive: true });
    for (
      const content of [
        "{",
        "[]",
        '{"read":1,"cut":false,"models":"no"}',
        JSON.stringify({ ...LIST, models: Array.from({ length: 501 }, (_, i) => `m${i}`) }),
        JSON.stringify({ ...LIST, models: ["x".repeat(201)] }),
        JSON.stringify({ ...LIST, extra: 1 }),
        JSON.stringify({ ...LIST, read: -1 }),
        "x".repeat(MAX_LIST_FILE_BYTES + 1),
      ]
    ) {
      await Deno.writeTextFile(join(folder, `${id}.json`), content);
      assertEquals(await lists.read(id), null, content.slice(0, 40));
    }
    assert(lines.length >= 8, "each was logged");
    assert(lines.every((line) => line.includes("provider.unreadable")));
    await lists.write(id, LIST);
    assertEquals(await lists.read(id), LIST, "rewritten by the next good list");
  });
});

Deno.test("lists: a file that names a prototype name, a duplicate or a name that cannot be shown is cleaned as a server's list is", () => {
  const read = readList(JSON.stringify({
    read: 5,
    cut: true,
    models: ["a", "a", "__proto__", "toString", "has space", "b"],
  }));
  assertEquals(read, { read: 5, cut: true, models: ["a", "b"] });
});

Deno.test("lists: an id that is not a ULID names no file, so no path can be escaped", async () => {
  await inFolder(async (folder) => {
    const lists = new ProviderLists(folder);
    for (
      const id of [
        "../../etc/passwd",
        "..\\..\\x",
        "a/b",
        "C:\\x",
        "",
        "x".repeat(300),
        "01JB8Q00000000000000000MD1/../x",
        ...PROTOTYPE_WORDS,
      ]
    ) {
      await assertRejects(() => lists.read(id), ArgumentError);
      await assertRejects(() => lists.write(id, LIST), ArgumentError);
      await assertRejects(() => lists.remove(id), ArgumentError);
    }
    assertFalse(await Deno.stat(folder).then(() => true, () => false), "nothing was made");
  });
});

Deno.test("lists: a write that cannot finish keeps the last good list, and the list is still held for this run", async () => {
  await inFolder(async (folder) => {
    const lists = new ProviderLists(folder);
    const id = newId();
    await lists.write(id, LIST);
    // The disk refuses the new file: a folder where the temporary file would go.
    await Deno.mkdir(join(folder, `${id}.json.writing`));
    const newer = { ...LIST, models: ["new-model"] };
    const failure = await assertRejects(() => lists.write(id, newer), IOError);
    assertFalse(failure.message.includes(folder), "the message holds no path");
    assertEquals(
      await new ProviderLists(folder).read(id),
      LIST,
      "the file on disk is the last good list",
    );
    assertEquals(await lists.read(id), newer, "this run still has its newest list");
  });
});

Deno.test("lists: removing a provider's list deletes its file, and a provider with none is not an error", async () => {
  await inFolder(async (folder) => {
    const lists = new ProviderLists(folder);
    const id = newId();
    await lists.remove(id);
    await lists.write(id, LIST);
    await lists.remove(id);
    assertEquals(await lists.read(id), null);
    assertEquals([...Deno.readDirSync(folder)], []);
  });
});

Deno.test("lists: the start sweeps the files of providers that are gone and every temporary file, and leaves what is not a list", async () => {
  await inFolder(async (folder) => {
    const lists = new ProviderLists(folder);
    const kept = newId();
    const gone = newId();
    await lists.write(kept, LIST);
    await lists.write(gone, LIST);
    await Deno.writeTextFile(join(folder, `${kept}.json.writing`), "{");
    await Deno.writeTextFile(join(folder, "notes.txt"), "mine");
    await lists.sweep(new Set([kept]));
    assertEquals(
      [...Deno.readDirSync(folder)].map((entry) => entry.name).sort(),
      [`${kept}.json`, "notes.txt"].sort(),
    );
    assertEquals(await new ProviderLists(folder).read(kept), LIST);
    // No folder yet is nothing to sweep.
    await new ProviderLists(join(folder, "missing")).sweep(new Set());
  });
});

Deno.test("lists: removing a list also removes the temporary file a cut write left", async () => {
  await inFolder(async (folder) => {
    const lists = new ProviderLists(folder);
    const id = newId();
    await lists.write(id, LIST);
    await Deno.writeTextFile(join(folder, `${id}.json.writing`), "{");
    await lists.remove(id);
    assertEquals([...Deno.readDirSync(folder)], []);
  });
});
