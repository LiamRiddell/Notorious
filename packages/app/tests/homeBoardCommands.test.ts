/**
 * @module
 * Home's Open in a new window and Copy board link rows (#3035, #3036): each asks its command for
 * the board, opens it here and says why it is not a second window, or writes the answered link
 * to the clipboard and says so. Hostile: a refusal from the core is the notice, a clipboard that
 * refuses or is missing is said and never claimed as copied, a rejection is never unheard, and
 * Ctrl+Enter runs only the row that shows it.
 */
import { assertEquals } from "@std/assert";
import { boardCommandHandlers } from "../src/homeEntryActions.ts";
import { entryKeyRun } from "../src/entryContextMenu.ts";
import { useNavStore } from "../src/navStore.ts";
import { translate } from "../src/language.ts";
import type { TreeEntry } from "../src/types.ts";

const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Trip",
  parent: null,
  index: 0,
  documentId: "01JB8Q0000000000000000BRD1",
};

const LINK = "notorious://boards/01JB8Q0000000000000000BRD1";

/**
 * Lets the promise handlers of the handlers run.
 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

Deno.test("Open in a new window: asks the command, opens the board here and says why", async () => {
  const asked: string[] = [];
  const handlers = boardCommandHandlers({
    openBoardInWindow: (entry) => {
      asked.push(entry.documentId ?? "");
      return Promise.resolve();
    },
  });
  useNavStore.getState().setNotice(null);
  handlers.openInWindow?.(BOARD);
  await settle();
  assertEquals(asked, [BOARD.documentId]);
  assertEquals(useNavStore.getState().notice, translate("home.menu.openedHere"));
  assertEquals(handlers.copyLink, undefined);
});

Deno.test("Open in a new window: a refusal is the notice and says nothing else", async () => {
  const handlers = boardCommandHandlers({
    openBoardInWindow: () => Promise.reject(new Error("That board is not in this vault.")),
  });
  useNavStore.getState().setNotice(null);
  handlers.openInWindow?.(BOARD);
  await settle();
  assertEquals(useNavStore.getState().notice, "That board is not in this vault.");
});

Deno.test("Copy board link: writes the answered link and says it is copied", async () => {
  const written: string[] = [];
  const handlers = boardCommandHandlers({ copyBoardLink: () => Promise.resolve(LINK) }, {
    writeText: (text) => {
      written.push(text);
      return Promise.resolve();
    },
  });
  useNavStore.getState().setNotice(null);
  handlers.copyLink?.(BOARD);
  await settle();
  assertEquals(written, [LINK]);
  assertEquals(useNavStore.getState().notice, translate("home.link.copied"));
  assertEquals(handlers.openInWindow, undefined);
});

Deno.test("Copy board link: a clipboard that refuses or is missing is said, never claimed", async () => {
  const refusing = { writeText: () => Promise.reject(new DOMException("denied")) };
  for (const clipboard of [refusing, undefined]) {
    const handlers = boardCommandHandlers(
      { copyBoardLink: () => Promise.resolve(LINK) },
      clipboard,
    );
    useNavStore.getState().setNotice(null);
    handlers.copyLink?.(BOARD);
    await settle();
    assertEquals(useNavStore.getState().notice, translate("home.link.notCopied"));
  }
});

Deno.test("Copy board link: a refusal from the core writes nothing and is the notice", async () => {
  const written: string[] = [];
  const handlers = boardCommandHandlers({
    copyBoardLink: () => Promise.reject(new Error("That board is in Recently deleted.")),
  }, { writeText: (text) => (written.push(text), Promise.resolve()) });
  useNavStore.getState().setNotice(null);
  handlers.copyLink?.(BOARD);
  await settle();
  assertEquals(written, []);
  assertEquals(useNavStore.getState().notice, "That board is in Recently deleted.");
});

Deno.test("Ctrl+Enter runs the row that shows it, and no other chord does", () => {
  const ran: string[] = [];
  const rows = [
    { kbd: "Enter", run: () => ran.push("open") },
    { kbd: "Ctrl+Enter", run: () => ran.push("window") },
    { kbd: "S", run: () => ran.push("star") },
  ];
  const event = { key: "Enter", shiftKey: false, ctrlKey: true, altKey: false, metaKey: false };
  entryKeyRun(rows, event)?.();
  assertEquals(ran, ["window"]);
  // Another modifier, a held key, a missing or disabled row, or another key with Ctrl runs nothing.
  assertEquals(entryKeyRun(rows, { ...event, shiftKey: true }), null);
  assertEquals(entryKeyRun(rows, { ...event, altKey: true }), null);
  assertEquals(entryKeyRun(rows, { ...event, metaKey: true }), null);
  assertEquals(entryKeyRun(rows, { ...event, repeat: true }), null);
  assertEquals(entryKeyRun(rows, { ...event, key: "s" }), null);
  assertEquals(entryKeyRun([{ kbd: "Enter", run: () => {} }], event), null);
  assertEquals(entryKeyRun([{ kbd: "Ctrl+Enter", disabled: true, run: () => {} }], event), null);
  assertEquals(entryKeyRun([{ kbd: "Ctrl+Enter" }], event), null);
  // Plain Enter still opens through the button, not this path.
  assertEquals(entryKeyRun(rows, { ...event, ctrlKey: false }), null);
});
