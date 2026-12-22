/**
 * The folder dialog of a core with no window (NO_FOLDER_DIALOG): it says it is not available,
 * and every request is refused by name rather than left waiting.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, NO_FOLDER_DIALOG } from "../module.ts";

Deno.test("no folder dialog: it is not available, and refuses each request by name", async () => {
  assertEquals(NO_FOLDER_DIALOG.available, false);
  await assertRejects(
    () => NO_FOLDER_DIALOG.choose({ title: "Choose", startIn: null }),
    Error,
    "not available",
  );
  await assertRejects(() => NO_FOLDER_DIALOG.show("C:/Vault"), Error, "can't be opened");
});

Deno.test("no folder dialog: hostile and empty requests are refused the same way", async () => {
  for (const title of ["", "constructor", "__proto__", "<script>alert(1)</script>"]) {
    await assertRejects(() => NO_FOLDER_DIALOG.choose({ title, startIn: title }), Error);
  }
  for (const path of ["", "../../etc", "\u202Eexe.txt"]) {
    await assertRejects(() => NO_FOLDER_DIALOG.show(path, 0), Error);
  }
});

Deno.test("no folder dialog: a core started with none tells the page folders are typed", async () => {
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: "C:/Documents" },
    () => newId(),
  );
  try {
    assertEquals((await core.snapshot()).folderDialog, false);
  } finally {
    await core.close();
  }
});
