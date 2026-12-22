import { assert, assertEquals, assertRejects } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import { createText, hasFile, parseFolderPath, readText, VaultPathError } from "../module.ts";
import { MemoryStorage } from "../memory.ts";

Deno.test("createText and readText keep text as UTF-8, look-alike and invisible characters included", async () => {
  const storage = new MemoryStorage();
  const texts = TEXT_EDGES.filter((text) => !text.includes("\uD800"));
  for (const [i, text] of texts.entries()) {
    await createText(storage, `text/${i}.txt`, text);
    assertEquals(await readText(storage, `text/${i}.txt`), text);
  }
  // A lone surrogate cannot be UTF-8; it is written as the replacement character, never dropped.
  await createText(storage, "lone.txt", "a\uD800b");
  assertEquals(await readText(storage, "lone.txt"), "a\uFFFDb");
});

Deno.test("hasFile finds a file, never a folder, and refuses a path that is no vault path", async () => {
  const storage = new MemoryStorage();
  await createText(storage, "docs/A1/doc.json", "{}");
  assert(await hasFile(storage, "docs/A1/doc.json"));
  assert(!(await hasFile(storage, "docs/A1")));
  assert(!(await hasFile(storage, "docs/A2/doc.json")));
  assert(!(await hasFile(storage, "doc.json")), "a name at another depth is another file");
  await assertRejects(() => hasFile(storage, "../doc.json"), VaultPathError);
  await assertRejects(() => hasFile(storage, ""), VaultPathError);
});

Deno.test("parseFolderPath takes the root as empty text and any other folder as a vault path", () => {
  assertEquals(parseFolderPath(""), []);
  assertEquals(parseFolderPath("docs/A1"), ["docs", "A1"]);
  for (const hostile of ["/", "..", "docs/", null, 3]) {
    let refused = false;
    try {
      parseFolderPath(hostile);
    } catch (error) {
      if (!(error instanceof VaultPathError)) throw error;
      refused = true;
    }
    assert(refused, String(hostile));
  }
});
