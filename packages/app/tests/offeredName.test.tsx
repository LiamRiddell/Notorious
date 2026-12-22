/**
 * @module
 * Tests for a new board's offered name (#3922): the name opens ready to type over, and the first
 * paste after the board opens goes to the board unless the person chose the name; a key (but not
 * the Ctrl or the V of a paste) or a press in the field chooses it, so a person can still type a
 * name straight away, and every paste after goes into the field. A name asked for with F2 or the
 * menu is chosen from the start, and only a paste is the board's: copy and cut stay the field's.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BoardClipboard } from "../src/boardClipboard.ts";
import { boardTakes, handleClipboardEvent } from "../src/clipboardEvents.ts";
import type { ClipboardData } from "../src/clipboardFormats.ts";
import { BoardTitle } from "../src/boardTitle.tsx";
import { choosesName, NAME_OFFERED, nameOffered } from "../src/offeredName.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { TreeEntry } from "../src/types.ts";

/**
 * A key press with the modifiers held.
 */
function key(name: string, held: { ctrl?: boolean; meta?: boolean; shift?: boolean } = {}) {
  return {
    key: name,
    ctrlKey: held.ctrl === true,
    metaKey: held.meta === true,
    shiftKey: held.shift === true,
  };
}

Deno.test("offered name: a letter, Enter, Backspace, Ctrl+A and the arrows choose it", () => {
  for (
    const name of ["a", "Z", "é", " ", "Enter", "Backspace", "Delete", "ArrowLeft", "Home", "F2"]
  ) {
    assert(choosesName(key(name)), name);
  }
  assert(choosesName(key("a", { ctrl: true })), "Ctrl+A");
  assert(choosesName(key("c", { meta: true })), "Cmd+C");
  for (const word of PROTOTYPE_WORDS) assert(choosesName(key(word)), word);
});

Deno.test("offered name: a lone modifier and the paste chords choose nothing", () => {
  for (const name of ["Control", "Meta", "Shift", "Alt", "AltGraph"]) {
    assertEquals(choosesName(key(name)), false, name);
    assertEquals(choosesName(key(name, { ctrl: true })), false, name);
  }
  assertEquals(choosesName(key("v", { ctrl: true })), false, "Ctrl+V");
  assertEquals(choosesName(key("V", { ctrl: true, shift: true })), false, "Ctrl+Shift+V");
  assertEquals(choosesName(key("v", { meta: true })), false, "Cmd+V");
  assertEquals(choosesName(key("Insert", { shift: true })), false, "Shift+Insert");
  // A plain v is typed; so is a bare Insert.
  assert(choosesName(key("v")));
  assert(choosesName(key("Insert")));
  // Hostile: no key at all.
  assertEquals(choosesName(key("")), false);
});

/**
 * A stand-in for a DOM element: inside the offered name when `offered`, a text field when `text`.
 */
class FakeElement extends EventTarget {
  readonly offered: boolean;
  readonly text: boolean;
  isContentEditable = false;
  type = "text";
  constructor(offered: boolean, text: boolean) {
    super();
    this.offered = offered;
    this.text = text;
  }
  closest(selector: string): object | null {
    return selector === `[${NAME_OFFERED}="true"]` && this.offered ? {} : null;
  }
}

/**
 * Stands in for the element classes a keyboard focus check reads, which Deno has not.
 */
class FakeInput extends FakeElement {}
class FakeOther {}

Deno.test("offered name: only an element inside the marked name field is aimed at an offered name", async () => {
  await withElements(() => {
    assert(nameOffered(new FakeInput(true, true)));
    assertEquals(nameOffered(new FakeInput(false, true)), false);
    assertEquals(nameOffered(null), false);
    assertEquals(nameOffered(new EventTarget()), false);
  });
  // A page with no elements has no name to offer.
  assertEquals(nameOffered(new EventTarget()), false);
});

/**
 * A clipboard of the browser's holding `text`.
 */
function clipboardOf(text: string): ClipboardData {
  return {
    getData: (format) => format === "text/plain" ? text : "",
    setData: () => {},
  };
}

/**
 * A board's clipboard that records the commands it runs.
 */
function recordingClipboard() {
  // The ports a clipboard needs: an empty board that records each command the paste runs.
  const runs: string[] = [];
  const clipboard = new BoardClipboard({
    board: null,
    selection: () => [],
    blocks: () => [],
    connectors: () => [],
    pointer: () => ({ x: 0, y: 0 }),
    center: () => ({ x: 0, y: 0 }),
    ready: () => true,
    run: (calls) => {
      for (const call of calls) runs.push(call.command);
      return Promise.resolve(["p1"]);
    },
    select: () => {},
    selectAndShow: () => {},
    say: () => {},
  });
  return { clipboard, runs };
}

/**
 * A clipboard event of `kind` aimed at `target`, and whether it was prevented.
 */
function eventAt(target: EventTarget, text: string) {
  let prevented = false;
  return {
    prevented: () => prevented,
    event: {
      target,
      clipboardData: clipboardOf(text),
      preventDefault: () => {
        prevented = true;
      },
    },
  };
}

Deno.test("offered name: the first paste on a new board goes to the board, as a note, not into the name", async () => {
  await withElements(async () => {
    const { clipboard, runs } = recordingClipboard();
    const aimed = eventAt(new FakeInput(true, true), "Meeting notes");
    handleClipboardEvent(clipboard, "paste", aimed.event);
    await Promise.resolve();
    assert(aimed.prevented(), "the field does not get it");
    assertEquals(runs, ["board.clipboard.paste"]);
  });
});

Deno.test("offered name: once the person chose the name, a paste goes into it and the board makes nothing", async () => {
  await withElements(async () => {
    const { clipboard, runs } = recordingClipboard();
    const aimed = eventAt(new FakeInput(false, true), "Trip to Japan");
    handleClipboardEvent(clipboard, "paste", aimed.event);
    await Promise.resolve();
    assertEquals([aimed.prevented(), runs], [false, []]);
    assertEquals(boardTakes(new FakeInput(false, true)), false);
  });
});

Deno.test("offered name: copy and cut in an offered name are the field's, and an empty paste is left to it", async () => {
  await withElements(async () => {
    const { clipboard, runs } = recordingClipboard();
    for (const kind of ["copy", "cut"] as const) {
      const aimed = eventAt(new FakeInput(true, true), "");
      handleClipboardEvent(clipboard, kind, aimed.event);
      assertEquals(aimed.prevented(), false, kind);
    }
    // Nothing on the clipboard but space: the board has nothing to paste, the field keeps it.
    const blank = eventAt(new FakeInput(true, true), "   ");
    handleClipboardEvent(clipboard, "paste", blank.event);
    await Promise.resolve();
    assertEquals([blank.prevented(), runs], [false, []]);
  });
});

/**
 * Runs an async `check` with the element fakes in place.
 */
async function withElements(check: () => void | Promise<void>): Promise<void> {
  // The element classes the page has, saved first and put back as they were after.
  const names = [
    "Element",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLSelectElement",
  ];
  const saved = names.map((name) => [name, Reflect.get(globalThis, name)] as const);
  Reflect.set(globalThis, "Element", FakeElement);
  Reflect.set(globalThis, "HTMLElement", FakeElement);
  Reflect.set(globalThis, "HTMLInputElement", FakeInput);
  Reflect.set(globalThis, "HTMLTextAreaElement", FakeOther);
  Reflect.set(globalThis, "HTMLSelectElement", FakeOther);
  try {
    await check();
  } finally {
    for (const [name, value] of saved) Reflect.set(globalThis, name, value);
  }
}

/**
 * A board's entry for the store.
 */
function entry(id: string): TreeEntry {
  return { id, kind: "board", name: "Board", parent: null, index: 0, documentId: `doc-${id}` };
}

Deno.test("offered name: only a new board's name is offered; F2, the menu and other boards are chosen", () => {
  const board = entry("b1");
  const { openBoard, setRenaming, followLink } = useAppStore.getState();
  openBoard(board, true);
  assertEquals([useAppStore.getState().renaming, useAppStore.getState().nameOffered], [true, true]);
  // The person asks to rename the same board: their own choice.
  setRenaming(true);
  assertEquals([useAppStore.getState().renaming, useAppStore.getState().nameOffered], [
    true,
    false,
  ]);
  openBoard(board, true);
  setRenaming(false);
  assertEquals(useAppStore.getState().nameOffered, false);
  // Opening a board without a rename, or following a link, or going back, offers nothing.
  openBoard(board, true);
  openBoard(entry("b2"));
  assertEquals(useAppStore.getState().nameOffered, false);
  openBoard(board, true);
  followLink(entry("b2"), { entry: board.id, camera: null, block: null });
  assertEquals(useAppStore.getState().nameOffered, false);
  openBoard(null);
  assertEquals(useAppStore.getState().nameOffered, false);
});

/**
 * Draws the board title renaming, its name offered or not.
 */
function drawRenaming(nameOffered: boolean | undefined): string {
  return renderToStaticMarkup(
    <BoardTitle
      board="Untitled board"
      project={null}
      vault="My vault"
      working={false}
      renaming
      {...(nameOffered === undefined ? {} : { nameOffered })}
      boardMenuOpen={false}
      boardMenu={null}
      onSwitch={() => {}}
      onRename={() => {}}
      onBoardMenu={() => {}}
      onCommitRename={() => {}}
      onCancelRename={() => {}}
    />,
  );
}

Deno.test("offered name: the name field is marked while it is only offered, and never otherwise", () => {
  assertStringIncludes(drawRenaming(true), `${NAME_OFFERED}="true"`);
  assertEquals(drawRenaming(false).includes(NAME_OFFERED), false);
  assertEquals(drawRenaming(undefined).includes(NAME_OFFERED), false);
});
