/**
 * @module
 * Export file names and vault paths never take a name Windows keeps for a device (#799):
 * `safeFileName` gives one an underscore, whatever follows its first dot and with spaces before
 * it, and the export worker (`isPlainFileName`, `isExportPath`) and vault paths
 * (`parseVaultPath`) refuse one. Boundary: spaces before the extension, a name that only starts
 * like a device. Hostile: the console's own names and superscript port numbers, prototype words.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { safeFileName } from "@notorious/model";
import { isExportPath, isPlainFileName } from "../src/exportWriter.ts";
import { parseVaultPath } from "@notorious/storage";

/**
 * The device names the old checks let through.
 */
const MISSED = ["COM¹", "COM²", "COM³", "LPT¹", "LPT²", "LPT³", "CONIN$", "CONOUT$"];

Deno.test("device names: an export file name gets an underscore", () => {
  assertEquals(safeFileName("COM¹", ".md", new Set()), "_COM¹.md");
  assertEquals(safeFileName("CONOUT$", ".canvas", new Set()), "_CONOUT$.canvas");
  assertEquals(safeFileName("con.backup", ".md", new Set()), "_con.backup.md");
  assertEquals(safeFileName("CON ", ".md", new Set()), "_CON.md");
  assertEquals(safeFileName("Concert", ".md", new Set()), "Concert.md");
});

Deno.test("device names: the export worker refuses one anywhere in a path", () => {
  for (const device of [...MISSED, "CON", "nul"]) {
    assertEquals(isPlainFileName(`${device}.md`), false, device);
    assertEquals(isExportPath(`Trip/${device}/note.md`), false, device);
  }
  assertEquals(isPlainFileName("CON .md"), false, "spaces before the extension");
  assert(isExportPath("Trip/Concert/note.md"));
});

Deno.test("device names: a vault path may not be one", () => {
  for (const device of ["con", "com1", "lpt9.md", "nul.json"]) {
    assertThrows(() => parseVaultPath(`boards/${device}`), Error, undefined, device);
  }
  assertEquals(parseVaultPath("boards/console"), ["boards", "console"]);
});

Deno.test("device names: hostile: prototype words are ordinary names", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(safeFileName(word, ".md", new Set()), `${word}.md`);
      assert(isPlainFileName(`${word}.md`), word);
    }
  });
});
