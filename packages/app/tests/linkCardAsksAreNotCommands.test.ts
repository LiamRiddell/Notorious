/**
 * @module
 * The link card's Load preview and Refresh preview presses are not commands (0.31.0 S5, ADR-0433
 * security review M3): they call this window's store, so no registered command, and so no agent's
 * tool, can make a device fetch a page. The cards' source runs no command whose name reads or
 * refreshes a preview, and the one place that asks for a fetching mode is the store's own call.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";

/**
 * The text of a source file of the app.
 */
function source(path: string): Promise<string> {
  return Deno.readTextFile(new URL(path, import.meta.url));
}

Deno.test("the link card runs no preview command and asks the store for a fetch", async () => {
  const card = await source("../src/blocks/linkCard/card.tsx");
  // No command runs from the card's asks: its one command is the open button's follow.
  assertEquals(
    [...card.matchAll(/actions\.run\(\s*"([^"]+)"/g)].map((match) => match[1]),
    ["app.link.follow"],
  );
  assertFalse(/app\.link\.(?:preview|refresh_preview)/.test(card), "no preview command named");
  // Both asks read in `refresh`, the person's own press, through the window's store.
  assertEquals(
    [...card.matchAll(/linkPreviews\.request\(href, "(\w+)"\)/g)].map((found) => found[1]),
    [
      "refresh",
      "refresh",
    ],
  );
});

Deno.test("only the store, with the core's answer, may name a fetching mode", async () => {
  const board = await source("../src/blocks/boardLink/card.tsx");
  assertFalse(/linkPreviews|app\.link\.preview/.test(board), "a board link reads no web page");
  const store = await source("../src/linkPreviewStore.ts");
  assert(store.includes('"app.link.preview"'), "the store asks the core");
});
