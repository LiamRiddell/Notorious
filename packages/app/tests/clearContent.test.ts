import { messageText } from "../src/boardMessage.ts";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { CommandCall } from "../src/edits.ts";
import { clearSelectionContent, withClearContent } from "../src/clearContent.ts";
import type { SelectionEdits } from "../src/plugins/selectionEdits.ts";
import { createRegistry } from "@notorious/commands";

/**
 * Selection edits over `free` unlocked ids and `locked` locked ones, recording what is written.
 */
function edits(free: readonly string[], locked: number) {
  const written: (readonly CommandCall[])[] = [];
  const port: SelectionEdits = {
    unlocked: () => ({ free, locked }),
    changeable: () => free,
    write: (calls) => {
      written.push(calls);
      return Promise.resolve({ changed: true });
    },
    lockedHint: () => "Locked. Press Ctrl+Shift+L to unlock",
  };
  return { port, written };
}

Deno.test("clear content: the selection's free blocks are cleared in one change", async () => {
  const { port, written } = edits(["a", "b"], 1);
  const said: string[] = [];
  await clearSelectionContent(port, (message) => void said.push(messageText(message)));
  assertEquals(written, [[{ command: "board.block.clear_content", input: { ids: ["a", "b"] } }]]);
  assertEquals(said, []);
});

Deno.test("clear content: a selection locked whole says how to unlock, nothing selected sends nothing", async () => {
  const locked = edits([], 2);
  const said: string[] = [];
  await clearSelectionContent(locked.port, (message) => void said.push(messageText(message)));
  assertEquals([locked.written, said], [[], ["Locked. Press Ctrl+Shift+L to unlock"]]);
  const none = edits([], 0);
  await clearSelectionContent(none.port, (message) => void said.push(messageText(message)));
  assertEquals(none.written, []);
});

Deno.test("clear content: ids named like prototype words are plain ids", async () => {
  const { port, written } = edits(PROTOTYPE_WORDS, 0);
  await clearSelectionContent(port, () => {});
  assertEquals(written[0]?.[0]?.input, { ids: [...PROTOTYPE_WORDS] });
});

Deno.test("clear content: Ctrl+Backspace is Clear content, the menu's Remove frame has no key", () => {
  const registry = createRegistry();
  const view = registry.get("app.selection.clear_content");
  assertEquals(view?.keys, [{ keys: "Ctrl+Backspace", when: "selection" }]);
  assertEquals(registry.get("board.block.clear_content")?.kind, "edit");
  const handlers = new Map(withClearContent({}));
  assertEquals([...handlers.keys()], ["app.selection.clear_content"]);
});
