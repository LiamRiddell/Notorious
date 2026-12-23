/**
 * @module
 * Tests for the mark a close by Windows leaves: written synchronously, read once, and never
 * read from a folder that cannot hold it.
 */
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { CLOSED_MARK_FILE, takeClosedMark, writeClosedMark } from "../closedMark.ts";
import { removeWithRetry } from "#test-kit";

Deno.test("closed mark: written at once, then read once", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-closed-" });
  try {
    assertEquals(takeClosedMark(folder), false);
    writeClosedMark(folder, new Date("2026-10-07T12:00:00.000Z"));
    assertEquals(
      await Deno.readTextFile(join(folder, CLOSED_MARK_FILE)),
      "2026-10-07T12:00:00.000Z",
    );
    assertEquals(takeClosedMark(folder), true);
    assertEquals(takeClosedMark(folder), false);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("closed mark: a missing folder writes nothing and reads no mark, never throwing", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-closed-" });
  await Deno.remove(folder);
  writeClosedMark(folder);
  assertEquals(takeClosedMark(folder), false);
  // A folder where the mark's name is a folder is no mark.
  const odd = await Deno.makeTempDir({ prefix: "notorious-closed-" });
  try {
    await Deno.mkdir(join(odd, CLOSED_MARK_FILE));
    assertEquals(takeClosedMark(odd), false);
    writeClosedMark(odd);
    assertEquals(takeClosedMark(odd), false);
  } finally {
    await removeWithRetry(odd);
  }
});
