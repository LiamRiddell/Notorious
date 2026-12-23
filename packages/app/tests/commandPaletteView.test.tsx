/**
 * @module
 * The command palette's view and sources (commandPaletteView.tsx, paletteSources.ts, #493): the
 * keys of its field, what it draws closed, open, with rows and with none (a dialog, so the
 * board's keys pause under it), the kit's palette parts it is drawn with (#1211), which press
 * closes it, row text read as text, and where each screen's commands come from.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { PaletteRow, PaletteSource } from "../src/commandPalette.ts";
import {
  CommandPalette,
  giveKeyboardBack,
  type KeyboardOpener,
  optionId,
  PaletteDialog,
  paletteKey,
  pressedOutside,
} from "../src/commandPaletteView.tsx";
import { appPaletteSource, boardPaletteSource, SETTINGS_ROW } from "../src/paletteSources.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import type { PageCall } from "../src/toolSlots.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * A palette source over `rows`, remembering what it was asked to run.
 */
function sourceOf(rows: readonly PaletteRow[]): PaletteSource & { ran: string[] } {
  const ran: string[] = [];
  return { rows: () => rows, run: (name) => ran.push(name), ran };
}

/**
 * The palette's dialog drawn open over `source`.
 */
function drawn(source: PaletteSource): string {
  return renderToStaticMarkup(<PaletteDialog source={source} />);
}

const key = (name: string, parts: { isComposing?: boolean; defaultPrevented?: boolean } = {}) =>
  paletteKey({ key: name, isComposing: false, defaultPrevented: false, ...parts });

Deno.test("paletteKey: Down and Up step, Enter runs, Escape closes, other keys are the field's", () => {
  assertEquals(key("ArrowDown"), "next");
  assertEquals(key("ArrowUp"), "previous");
  assertEquals(key("Enter"), "run");
  assertEquals(key("Escape"), "close");
  assertEquals(key("Esc"), "close", "older WebView2 builds report Esc");
  for (const other of ["a", " ", "Tab", "Home", "ArrowLeft", "", ...PROTOTYPE_WORDS]) {
    assertEquals(key(other), null, other);
  }
});

Deno.test("paletteKey: a composing input method or a press already handled is not the palette's", () => {
  for (const name of ["Enter", "Escape", "ArrowDown"]) {
    assertEquals(key(name, { isComposing: true }), null);
    assertEquals(key(name, { defaultPrevented: true }), null);
  }
});

Deno.test("CommandPalette: closed it draws nothing; open it is a dialog with a field and a list", () => {
  const source = sourceOf([
    { name: "app.view.fit", title: "Fit to screen", help: "Fits the board.", keys: ["Ctrl 1"] },
    { name: "app.view.grid", title: "Show or hide the grid", help: "Toggles it.", keys: ["G"] },
  ]);
  // Closed (the store's flag is off) it draws nothing.
  assertEquals(renderToStaticMarkup(<CommandPalette source={source} />), "");
  const markup = drawn(source);
  assertStringIncludes(markup, 'role="dialog"');
  assertStringIncludes(markup, 'aria-modal="true"');
  assertStringIncludes(markup, 'aria-label="Command palette"');
  assertStringIncludes(markup, 'aria-label="Search commands"');
  assertStringIncludes(markup, 'role="listbox"');
  assertStringIncludes(markup, "Fit to screen");
  assertStringIncludes(markup, ">Ctrl<");
  assertStringIncludes(markup, 'aria-activedescendant="palette-app.view.fit"');
  assertEquals(markup.split('role="option"').length - 1, 2);
  assertEquals(markup.split('aria-selected="true"').length - 1, 1, "the first row is chosen");
});

Deno.test("CommandPalette: drawn with the kit's palette parts, at palette-width, one line a row (#1211)", () => {
  const markup = drawn(sourceOf([
    { name: "app.view.fit", title: "Fit to screen", help: "Fits the board.", keys: ["Ctrl 1"] },
    { name: "app.view.grid", title: "Show or hide the grid", help: "", keys: [] },
  ]));
  // The kit's palette sets its own width (palette-width, 640) and row size (control-lg, 40,
  // padded row-padding-x 12): the app sets neither.
  assertStringIncludes(markup, 'class="nui-command-palette ');
  assert(!/w-\[\d+px\]/.test(markup), "no width of its own");
  assert(
    !/\b(?:px|py|gap)-[\d.]+\b/.test(markup.slice(markup.indexOf("nui-command-palette "))),
    "no padding or gap of its own",
  );
  assertStringIncludes(markup, "nui-command-palette__search");
  assertStringIncludes(markup, 'class="nui-command-palette__input text-body"');
  assertEquals(markup.split('class="nui-command-palette__item"').length - 1, 2);
  // One line a row: the title, the help as the muted hint, the keys at the end.
  assertStringIncludes(markup, 'class="nui-command-palette__label text-body-medium"');
  assertStringIncludes(
    markup,
    'class="nui-command-palette__hint text-caption" title="Fits the board."',
  );
  assertStringIncludes(markup, "nui-command-palette__kbd");
  assertEquals(markup.split("nui-command-palette__hint").length - 1, 1, "no empty hint");
  // The chosen row is drawn as the kit's active row.
  assertEquals(markup.split('data-active="true"').length - 1, 1);
});

Deno.test("CommandPalette: the field is the listbox's combobox; each option is named by its title and keys", () => {
  const markup = drawn(sourceOf([
    {
      name: "app.view.fit",
      title: "Fit to screen",
      help: "Fits the board.",
      keys: ["Ctrl 1", "F"],
    },
  ]));
  const id = optionId("app.view.fit");
  assertStringIncludes(markup, 'role="combobox"');
  assertStringIncludes(markup, 'aria-expanded="true"');
  assertStringIncludes(markup, 'aria-controls="command-palette-list"');
  assertStringIncludes(markup, 'id="command-palette-list"');
  assertStringIncludes(markup, `aria-labelledby="${id}-title ${id}-key-0 ${id}-key-1"`);
  assertStringIncludes(markup, `aria-describedby="${id}-help"`);
  assertStringIncludes(markup, `id="${id}-key-1"`);
  assertStringIncludes(markup, 'maxLength="80"');
});

Deno.test("pressedOutside: only a press on the backdrop itself closes the palette", () => {
  const backdrop = new EventTarget();
  const palette = new EventTarget();
  assert(pressedOutside(backdrop, backdrop));
  assert(!pressedOutside(palette, backdrop), "a press inside the palette keeps it");
  assert(!pressedOutside(null, backdrop), "a press with no target keeps it");
});

Deno.test("optionId: a row's element id follows its command name, prototype names included", () => {
  assertEquals(optionId("app.view.fit"), "palette-app.view.fit");
  for (const word of PROTOTYPE_WORDS) assertEquals(optionId(word), `palette-${word}`);
});

Deno.test("CommandPalette: with no rows it says so, and says commands wait for a board", () => {
  const markup = drawn(sourceOf([]));
  assertStringIncludes(markup, "No commands match");
  assertStringIncludes(markup, "not the text in your notes");
  assertStringIncludes(markup, "Some commands wait for a board or a selection.");
  // The kit EmptyState with its one action, Clear search (§4.12, #1712).
  assertStringIncludes(markup, "nui-empty-state");
  assertEquals(markup.split("Clear search</").length - 1, 1);
  assert(!markup.includes('role="option"'));
  // The listbox stays, empty, so the field always controls an element that is there.
  assertStringIncludes(markup, 'id="command-palette-list"');
  assertStringIncludes(markup, 'data-empty="true"');
  assert(!markup.includes("aria-activedescendant"), "no option to point at");
});

Deno.test("CommandPalette: a title or help shaped like markup is drawn as text", () => {
  const evil = "<img src=x onerror=alert(1)><script>alert(2)</script>";
  const markup = drawn(
    sourceOf([{ name: "app.evil", title: evil, help: evil, keys: [evil] }]),
  );
  assert(!markup.includes("<img src=x"), "no element from a title");
  assert(!markup.includes("<script>"), "no script from help");
  assertStringIncludes(markup, "&lt;img src=x");
});

Deno.test("boardPaletteSource: lists what runs now and runs a row through the screen's runner", () => {
  const { port } = recordingPort({ selection: [] });
  const commands = new PageCommands(port);
  const calls: PageCall[] = [];
  const source = boardPaletteSource(commands, (call) => calls.push(call), "windows");
  const names = source.rows().map((row) => row.name);
  assert(names.includes("app.view.fit"));
  assert(!names.includes("app.selection.remove"), "waits for a selection");
  assert(!names.includes("app.command_bar.open"), "not itself");
  source.run("app.view.fit");
  assertEquals(calls, [{ command: "app.view.fit", input: {} }]);
  // Rows are read each time the palette opens: a selection made since shows its commands.
  const selected = new PageCommands(recordingPort({ selection: ["a"] }).port);
  const again = boardPaletteSource(selected, () => {}, "windows");
  assert(again.rows().some((row) => row.name === "app.selection.remove"));
});

Deno.test("boardPaletteSource: a board still loading has no commands, and a refused one is the runner's", () => {
  const loading = boardPaletteSource(null, () => {}, "windows");
  assertEquals(loading.rows(), []);
  const calls: PageCall[] = [];
  loading.run("app.view.fit");
  // The runner is told, so it can report what the screen refuses.
  const source = boardPaletteSource(null, (call) => calls.push(call), "macos");
  source.run("board.history.undo");
  assertEquals(calls.length, 1);
});

Deno.test("appPaletteSource: Settings once a vault is open, nothing before, and only Settings runs", () => {
  let opened = 0;
  const open = appPaletteSource(true, () => opened++, "windows");
  assertEquals(open.rows().map((row) => row.name), [SETTINGS_ROW]);
  assertEquals(open.rows()[0]?.keys, ["Ctrl ,"]);
  open.run("app.view.fit");
  open.run(SETTINGS_ROW);
  for (const word of PROTOTYPE_WORDS) open.run(word);
  assertEquals(opened, 1, "only the Settings row opens Settings");
  assertEquals(appPaletteSource(false, () => opened++, "windows").rows(), []);
  assertEquals(appPaletteSource(true, () => {}, "macos").rows()[0]?.keys.length, 1);
});

/**
 * A part that may take the keyboard, saying so in `focused` when it does.
 */
function opener(
  parts: { isConnected: boolean; takes: boolean },
  focused: unknown[],
): KeyboardOpener {
  const self: KeyboardOpener = {
    isConnected: parts.isConnected,
    focus: () => {
      if (parts.takes) focused.push(self);
    },
  };
  return self;
}

Deno.test("giveKeyboardBack: the opener has the keyboard back when it is there and takes it", () => {
  const focused: unknown[] = [];
  const back = opener({ isConnected: true, takes: true }, focused);
  let boardCalls = 0;
  giveKeyboardBack(back, () => focused[focused.length - 1] ?? null, [() => (boardCalls += 1) > 0]);
  assertEquals(focused, [back]);
  assertEquals(boardCalls, 0, "the board is not given what the opener has");
});

Deno.test("giveKeyboardBack: an opener removed, or one that cannot take the keyboard, gives it to the board", () => {
  for (const parts of [{ isConnected: false, takes: true }, { isConnected: true, takes: false }]) {
    const focused: unknown[] = [];
    const back = opener(parts, focused);
    let boardCalls = 0;
    giveKeyboardBack(back, () => null, [() => (boardCalls += 1) > 0]);
    assertEquals(boardCalls, 1, JSON.stringify(parts));
    assertEquals(focused.includes(back), parts.isConnected && parts.takes);
  }
});

Deno.test("giveKeyboardBack: with no opener, the keyboard goes to the board, and with no board nothing throws", () => {
  let boardCalls = 0;
  giveKeyboardBack(null, () => null, [() => (boardCalls += 1) > 0]);
  assertEquals(boardCalls, 1);
  giveKeyboardBack(null, () => null, [() => false]);
  giveKeyboardBack(null, () => null, []);
});

Deno.test("giveKeyboardBack: with no board drawn, the first region that takes the keyboard has it, and a board that takes it ends the search", () => {
  const asked: string[] = [];
  giveKeyboardBack(null, () => null, [
    () => (asked.push("board"), false),
    () => (asked.push("region"), true),
    () => (asked.push("never"), true),
  ]);
  assertEquals(asked, ["board", "region"]);
  const taken: string[] = [];
  giveKeyboardBack(null, () => null, [
    () => (taken.push("board"), true),
    () => (taken.push("region"), true),
  ]);
  assertEquals(taken, ["board"]);
});

Deno.test("giveKeyboardBack: a command that put the keyboard in a field keeps it, whatever the opener was", () => {
  // Find, a comment, a link or alt text takes the keyboard in the beat the palette takes to leave.
  for (const back of [null, opener({ isConnected: true, takes: true }, [])]) {
    const focused: unknown[] = [];
    const asked: string[] = [];
    const lent = back === null ? null : opener({ isConnected: true, takes: true }, focused);
    giveKeyboardBack(lent, () => "the find field", [() => (asked.push("board"), true)]);
    assertEquals(focused, [], "the opener is not given the keyboard");
    assertEquals(asked, [], "nor is the board");
  }
});
