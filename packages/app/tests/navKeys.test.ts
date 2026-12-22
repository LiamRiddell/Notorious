/**
 * The navigation keys on screens with no board (ADR-0278): Ctrl+O, Ctrl+1, Ctrl+T, Ctrl+Shift+P
 * and Ctrl+Shift+N (#1380), read from a press and the place of the keyboard, on any layout, and the
 * same commands run from a board through the page's registry with the keys the commands declare.
 * Hostile: a text field or editor that does not keep them, a press already handled, an input method
 * composing, keys with Alt, keys that only look like these.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { navKeyFor, type NavPress, runNavKey } from "../src/keyboard/navKeys.ts";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";
import { keyBoard } from "./keyboardHelpers.ts";
import type { NavActions } from "../src/navigation.ts";

const PRESS: NavPress = {
  key: "o",
  ctrlKey: true,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  defaultPrevented: false,
  isComposing: false,
};

Deno.test("nav keys: Ctrl+O, Ctrl+1, Ctrl+T and Ctrl+Shift+P, and Cmd as Ctrl", () => {
  assertEquals(navKeyFor(PRESS, "board"), "open");
  assertEquals(navKeyFor({ ...PRESS, key: "O" }, "board"), "open");
  assertEquals(navKeyFor({ ...PRESS, key: "1" }, "board"), "home");
  assertEquals(navKeyFor({ ...PRESS, key: "t" }, "control"), "new-board");
  assertEquals(navKeyFor({ ...PRESS, key: "p", shiftKey: true }, "board"), "new-project");
  assertEquals(navKeyFor({ ...PRESS, key: "N", shiftKey: true }, "board"), "new-window");
  assertEquals(navKeyFor({ ...PRESS, key: "N", shiftKey: true }, "text"), "new-window");
  assertEquals(navKeyFor({ ...PRESS, ctrlKey: false, metaKey: true }, "board"), "open");
});

Deno.test("nav keys: a layer, a handled press, an input method and other chords keep their keys", () => {
  assertEquals(navKeyFor(PRESS, "text"), "open", "a text field does not keep Ctrl+O");
  assertEquals(navKeyFor(PRESS, "layer"), null);
  assertEquals(navKeyFor({ ...PRESS, defaultPrevented: true }, "board"), null);
  assertEquals(navKeyFor({ ...PRESS, isComposing: true }, "board"), null);
  assertEquals(navKeyFor({ ...PRESS, ctrlKey: false }, "board"), null, "O alone is a letter");
  assertEquals(navKeyFor({ ...PRESS, altKey: true }, "board"), null);
  assertEquals(navKeyFor({ ...PRESS, shiftKey: true }, "board"), null, "Ctrl+Shift+O is not it");
  assertEquals(navKeyFor({ ...PRESS, key: "p" }, "board"), null, "Ctrl+P is the webview's");
  assertEquals(navKeyFor({ ...PRESS, key: "2" }, "board"), null);
  for (const key of [...PROTOTYPE_WORDS, "", "Dead", "\u0000", "oo"]) {
    assertEquals(navKeyFor({ ...PRESS, key }, "board"), null, JSON.stringify(key));
  }
});

Deno.test("nav keys: a letter by its place on another script's layout, a digit by its key", () => {
  // Russian: the O, T, P and N keys type sha, ie, ze and te; AZERTY's 1 key types &.
  assertEquals(navKeyFor({ ...PRESS, key: "щ", code: "KeyO" }, "board"), "open");
  assertEquals(navKeyFor({ ...PRESS, key: "е", code: "KeyT" }, "board"), "new-board");
  assertEquals(
    navKeyFor({ ...PRESS, key: "З", code: "KeyP", shiftKey: true }, "board"),
    "new-project",
  );
  assertEquals(
    navKeyFor({ ...PRESS, key: "Т", code: "KeyN", shiftKey: true }, "board"),
    "new-window",
  );
  assertEquals(navKeyFor({ ...PRESS, key: "&", code: "Digit1" }, "board"), "home");
  // Each letter of another script stands for its own key: Ctrl+Shift on the J key is nothing.
  const onJ = { ...PRESS, key: "О", code: "KeyJ", shiftKey: true };
  assertEquals(navKeyFor(onJ, "board"), null);
  // Ctrl+Shift on the B key (the Cyrillic and Latin letters alike) is the navigation panel.
  assertEquals(navKeyFor({ ...PRESS, key: "И", code: "KeyB", shiftKey: true }, "board"), "panel");
});

Deno.test("nav keys: each key runs its navigation", () => {
  const log: string[] = [];
  const actions: NavActions = {
    go: (level) => void log.push(`go ${level}`),
    switch: () => Promise.resolve(),
    open: () => void log.push("open"),
    panel: () => void log.push("panel"),
    newBoard: () => {
      log.push("new board");
      return Promise.resolve();
    },
    newProject: () => void log.push("new project"),
    newVault: () => void log.push("new vault"),
    openVault: () => void log.push("open vault"),
    newWindow: (vault) => {
      log.push(`new window ${vault ?? "-"}`);
      return Promise.resolve();
    },
  };
  for (const key of ["open", "home", "new-board", "new-project", "new-window"] as const) {
    runNavKey(key, actions);
  }
  assertEquals(log, ["open", "go vault", "new board", "new project", "new window -"]);
});

Deno.test("nav keys: on a board the same keys run the registered commands through the key map", () => {
  const bound = (key: string, shift: boolean) =>
    APP_KEY_MAP.all().filter((each) =>
      each.chord.key === key && each.chord.primary && each.chord.shift === shift &&
      !each.chord.alt
    ).map((each) => each.command);
  assertEquals(bound("O", false), ["app.nav.open"]);
  assertEquals(bound("1", false), ["app.nav.go"]);
  assertEquals(bound("T", false), ["app.nav.new_board"]);
  assertEquals(bound("P", true), ["app.nav.new_project"]);
  assertEquals(bound("N", true), ["app.nav.new_window"]);
  // Each runs on the board's port, and a hostile input is refused before it reaches it.
  const { port, log } = recordingPort({});
  const commands = new PageCommands(port);
  commands.run("app.nav.go", { level: "vault" });
  commands.run("app.nav.go", { level: "project" });
  commands.run("app.nav.switch", { kind: "board", id: "3@1" });
  commands.run("app.nav.open", {});
  commands.run("app.nav.open", { column: "projects", query: "ide" });
  commands.run("app.nav.new_board", {});
  commands.run("app.nav.new_project", {});
  commands.run("app.nav.new_vault", {});
  commands.run("app.nav.open_vault", {});
  commands.run("app.nav.new_window", {});
  commands.run("app.nav.new_window", { vault: "01J0000000000000000000000B" });
  assertEquals(log, [
    "go vault",
    "go project",
    "switch board 3@1",
    "go to panel - -",
    "go to panel projects ide",
    "new board",
    "new project",
    "new vault",
    "open vault",
    "new window -",
    "new window 01J0000000000000000000000B",
  ]);
  for (const input of [{ vault: "__proto__" }, { vault: "../x" }, { vault: 1 }]) {
    let refused = false;
    try {
      commands.run("app.nav.new_window", input);
    } catch {
      refused = true;
    }
    assertEquals(refused, true, JSON.stringify(input));
  }
  for (const input of [{ level: "folder" }, { level: "__proto__" }, null, []]) {
    let refused = false;
    try {
      commands.run("app.nav.go", input);
    } catch {
      refused = true;
    }
    assertEquals(refused, true, JSON.stringify(input));
  }
  assertEquals(log.length, 11, "nothing more ran");
});

Deno.test("nav keys: from a text field or an open editor the navigation keys still run (real-run regression)", () => {
  // An empty board autofocuses its prompt, so every first key press on a new board is in a text
  // field. Before, Ctrl+O, Ctrl+1, Ctrl+T and Ctrl+Shift+P did nothing there until focus left it.
  const editing = keyBoard({ editing: true });
  assertEquals(editing.press("o", { ctrlKey: true }), "handled");
  assertEquals(editing.press("1", { ctrlKey: true }), "handled");
  assertEquals(editing.press("t", { ctrlKey: true }), "handled");
  assertEquals(editing.press("P", { ctrlKey: true, shiftKey: true }), "handled");
  assertEquals(editing.log, ["go to panel - -", "go vault", "new board", "new project"]);
  // Letters typed into the field stay the field's: no tool is picked.
  const typing = keyBoard({ editing: true });
  assertEquals(typing.press("o"), "ignored");
  assertEquals(typing.press("t"), "ignored");
  assertEquals(typing.log, []);
});
