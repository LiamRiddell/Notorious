/**
 * @module
 * Right-click on Home (#484): which keys ask for a context menu, and that anything that is not a
 * page element inside a part standing for an entry opens nothing. The page itself, a right-click
 * on a board card and on a project row, is checked by the "Home, right-click menus" story.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { entryForMenu, entryKeyRun, isMenuKey } from "../src/entryContextMenu.ts";

const key = (key: string, shiftKey = false, ctrlKey = false, altKey = false) => ({
  key,
  shiftKey,
  ctrlKey,
  altKey,
});

Deno.test("context menu keys: the menu key and Shift+F10, nothing else", () => {
  assertEquals(isMenuKey(key("ContextMenu")), true);
  assertEquals(isMenuKey(key("F10", true)), true);
  assertEquals(isMenuKey(key("F10")), false);
  // AltGr arrives as Ctrl and Alt on Windows, and Ctrl+Shift+F10 is another shortcut.
  assertEquals(isMenuKey(key("F10", true, true)), false);
  assertEquals(isMenuKey(key("ContextMenu", false, false, true)), false);
  for (const name of ["Enter", "Escape", "", "contextmenu", ...PROTOTYPE_WORDS]) {
    assertEquals(isMenuKey(key(name, true)), false, name);
  }
});

Deno.test("context menu target: nothing that is not a page element opens a menu", () => {
  for (
    const target of [
      null,
      undefined,
      3,
      "board",
      {},
      { closest: () => null },
      [],
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(entryForMenu(target, { x: 1, y: 2 }), null);
    assertEquals(entryForMenu(target, null), null);
  }
});

const KEY = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };

Deno.test("entryKeyRun: S, F2 and Delete run the row that shows that key", () => {
  const ran: string[] = [];
  const rows = [
    { kbd: "Enter", run: () => ran.push("open") },
    { kbd: "F2", run: () => ran.push("rename") },
    { kbd: "S", run: () => ran.push("star") },
    { kbd: "Delete", run: () => ran.push("delete") },
  ];
  for (const key of ["s", "S", "F2", "Delete"]) entryKeyRun(rows, { ...KEY, key })?.();
  assertEquals(ran, ["star", "star", "rename", "delete"]);
});

Deno.test("entryKeyRun: Enter, other letters, modified and repeated keys run nothing", () => {
  const rows = [{ kbd: "S", run: () => {} }, { kbd: "Enter", run: () => {} }];
  assertEquals(entryKeyRun(rows, { ...KEY, key: "Enter" }), null);
  assertEquals(entryKeyRun(rows, { ...KEY, key: "a" }), null);
  assertEquals(entryKeyRun(rows, { ...KEY, key: "s", ctrlKey: true }), null);
  assertEquals(entryKeyRun(rows, { ...KEY, key: "s", metaKey: true }), null);
  assertEquals(entryKeyRun(rows, { ...KEY, key: "s", altKey: true }), null);
  assertEquals(entryKeyRun(rows, { ...KEY, key: "S", shiftKey: true }), null);
  assertEquals(entryKeyRun(rows, { ...KEY, key: "s", repeat: true }), null);
});

Deno.test("entryKeyRun: a menu with no such row, a disabled row or hostile key names run nothing", () => {
  assertEquals(entryKeyRun([], { ...KEY, key: "S" }), null);
  assertEquals(
    entryKeyRun([{ kbd: "S", disabled: true, run: () => {} }], { ...KEY, key: "S" }),
    null,
  );
  assertEquals(entryKeyRun([{ kbd: "S" }], { ...KEY, key: "S" }), null);
  assertEquals(
    entryKeyRun([{ kbd: "__proto__", run: () => {} }], { ...KEY, key: "__proto__" }),
    null,
  );
  assertEquals(
    entryKeyRun([{ kbd: "constructor", run: () => {} }], { ...KEY, key: "constructor" }),
    null,
  );
  assertEquals(entryKeyRun([{ kbd: "", run: () => {} }], { ...KEY, key: "" }), null);
});
