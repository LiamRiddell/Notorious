/**
 * The smoke runs find the boards menu by the island's path pill, so the app must still give that
 * button its marker, and the runs must not name a label the app no longer draws.
 */
import { assert, assertEquals } from "@std/assert";
import { BOARD_SWITCHER } from "../../smoke/boardSwitcher.ts";

const APP = new URL("../../../packages/app/src/", import.meta.url);

Deno.test("board switcher: the island's path pill still carries the marker the runs press", async () => {
  const source = await Deno.readTextFile(new URL("boardTitle.tsx", APP));
  assertEquals(BOARD_SWITCHER, 'button[data-measure="board-island-path"]');
  assert(source.includes('data-measure="board-island-path"'), "the marker is on the island's pill");
});

Deno.test("board switcher: no smoke step names the old boards menu label", async () => {
  const steps = new URL("../../smoke/", import.meta.url);
  for await (const entry of Deno.readDir(steps)) {
    if (!entry.name.endsWith(".ts")) continue;
    const text = await Deno.readTextFile(new URL(entry.name, steps));
    assertEquals(text.includes("Other boards in this project"), false, entry.name);
  }
});
