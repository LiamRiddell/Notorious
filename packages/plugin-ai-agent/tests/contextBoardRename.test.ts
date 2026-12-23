/**
 * @module
 * The name the chat reads for the board on screen follows a rename (#4003): the board entry the app
 * opened keeps the name it was opened with, so the chat reads the name from the vault's list, where
 * a rename lands, and falls back to the entry's own when the list does not hold the board.
 */
import "#plugin-words";
import { assertEquals } from "@std/assert";
import { useAppStore } from "@notorious/app/plugin";
import { registerChatBoard } from "../src/chatBoards.ts";
import { readContextInput } from "../src/chatContextSource.ts";

const OPENED = {
  id: "2@1",
  kind: "board" as const,
  name: "Untitled board",
  parent: null,
  index: 0,
  documentId: "b-one",
};

/**
 * Sets the app to a vault whose list is `entries`, with the board on screen as it was opened.
 */
function show(entries: readonly (typeof OPENED)[]): void {
  useAppStore.setState({
    app: {
      vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\V" },
      entries,
      recent: [],
      defaultLocation: "C:\\Vaults",
      person: "Sam",
      agentEndpoint: null,
      version: "0.3.0",
    },
    board: OPENED,
  });
}

Deno.test("the chat reads a renamed board by its new name, and an unlisted board by the name it opened with", () => {
  const before = { app: useAppStore.getState().app, board: useAppStore.getState().board };
  const leave = registerChatBoard({ board: () => "b-one", blocks: () => [] });
  try {
    show([{ ...OPENED, name: "Lisbon trip" }]);
    assertEquals(readContextInput().board?.name, "Lisbon trip");
    show([]);
    assertEquals(readContextInput().board?.name, "Untitled board");
    // A look-alike id is another board, not this board's rename.
    show([{ ...OPENED, id: "2@1\u200b", name: "Other" }]);
    assertEquals(readContextInput().board?.name, "Untitled board");
  } finally {
    leave();
    useAppStore.setState(before);
  }
});
