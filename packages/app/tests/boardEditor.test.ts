/**
 * @module
 * A plugin's board editor (ADR-0389): the dispatcher offers a key pressed on the board to the
 * editor first and runs the board's own keys only when it does not take it; a board no plugin
 * edits holds nothing and takes nothing; and an editor whose plugin is off takes no key and no
 * press, lets go of what it held as the plugin is turned off, and stops hearing the switch once
 * the board closes. Hostile: keys named by prototype words, and an editor that throws as it is made,
 * handed to the watchdog while the board opens with none.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { KeyPress } from "../src/keyboard/keyPress.ts";
import { dispatchKey, type ShortcutHost } from "../src/keyboard/shortcutDispatcher.ts";
import { KeyMap } from "../src/keyboard/keyMap.ts";
import {
  type BoardEditor,
  type BoardEditorHost,
  gatedBoardEditor,
  NO_BOARD_EDITOR,
  revealBox,
} from "../src/plugins/boardEditor.ts";
import { composePage, makeBoardEditor } from "../src/plugins/pageComposition.ts";
import { reported } from "./reportsHeard.ts";

/**
 * A press of `key` with no modifiers but those given.
 */
function press(key: string, held: Partial<KeyPress> = {}): KeyPress {
  return { key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...held };
}

/**
 * A dispatcher host whose board editor takes keys when `takes` says, recording what ran.
 */
function host(takes: (press: KeyPress) => boolean) {
  const ran: string[] = [];
  const offered: string[] = [];
  const parts: ShortcutHost = {
    map: new KeyMap([]),
    platform: "windows",
    context: () => ({
      scope: "selection",
      busy: false,
      singleKeys: true,
      canTypeInto: () => false,
      available: () => true,
    }),
    run: (action) => void ran.push(action.kind),
    ownKey: (each) => {
      offered.push(each.key);
      return takes(each);
    },
  };
  return { parts, ran, offered };
}

Deno.test("board editor: the dispatcher offers a key on the board to the editor first", () => {
  const taking = host((each) => each.key === "ArrowDown");
  assertEquals(dispatchKey(press("ArrowDown"), null, taking.parts), "handled");
  assertEquals(taking.ran, []);
  assertEquals(dispatchKey(press("ArrowUp"), null, taking.parts), "ignored");
  assertEquals(taking.offered, ["ArrowDown", "ArrowUp"]);
});

Deno.test("board editor: a board no plugin edits holds nothing and takes nothing", async () => {
  assertEquals(NO_BOARD_EDITOR.held(), null);
  assertEquals(NO_BOARD_EDITOR.current(), null);
  assertEquals(NO_BOARD_EDITOR.key(press("ArrowDown")), false);
  assertEquals(NO_BOARD_EDITOR.pointer("t", { x: 0, y: 0 }), false);
  assertEquals(NO_BOARD_EDITOR.drawsFar("t"), false);
  assertEquals(NO_BOARD_EDITOR.typed("s", "text"), true);
  assertEquals(NO_BOARD_EDITOR.fieldKey("s", {}, "text"), null);
  NO_BOARD_EDITOR.subscribe(() => {})();
  await NO_BOARD_EDITOR.settled();
  for (const word of PROTOTYPE_WORDS) assertEquals(NO_BOARD_EDITOR.key(press(word)), false);
});

/**
 * An editor that takes every key and press and records what the board told it.
 */
function recording(): { readonly editor: BoardEditor; readonly told: string[] } {
  const told: string[] = [];
  const editor: BoardEditor = {
    ...NO_BOARD_EDITOR,
    held: () => "t",
    key: (each) => told.push(`key ${each.key}`) > 0,
    pointer: (id) => told.push(`pointer ${id}`) > 0,
    release: () => void told.push("release"),
    close: () => void told.push("close"),
  };
  return { editor, told };
}

Deno.test("board editor: while its plugin is off it takes no key and no press, and lets go", () => {
  const { editor, told } = recording();
  let on = true;
  let listener = () => {};
  let heard = 0;
  const gated = gatedBoardEditor(editor, () => on, (each) => {
    listener = each;
    heard += 1;
    return () => void (heard -= 1);
  });
  assertEquals(gated.key(press("Enter")), true);
  assertEquals(gated.pointer("t", { x: 1, y: 1 }), true);
  on = false;
  listener();
  assertEquals(gated.key(press("Enter")), false);
  assertEquals(gated.pointer("t", { x: 1, y: 1 }), false);
  assertEquals(told, ["key Enter", "pointer t", "release"], "off, what it held is let go");
  assertEquals(gated.held(), "t", "what it reads is still its own");
  on = true;
  listener();
  assertEquals(told.at(-1), "release", "turned on again it lets nothing go");
  gated.close();
  assertEquals([told.at(-1), heard], ["close", 0], "closed, it stops hearing the switch");
  assert(Object.isFrozen(gated));
});

/**
 * A host with nothing behind it: an editor that throws never reaches it.
 */
const BARE_HOST: BoardEditorHost = {
  block: () => undefined,
  refusesWrite: () => false,
  sayLocked: () => {},
  pin: () => {},
  selection: () => [],
  select: () => {},
  leaveOtherEdits: () => {},
  run: () => Promise.resolve({ ok: true, seq: 0 }),
  seq: () => 0,
  say: () => {},
  copy: () => {},
  refusal: (outcome) => outcome.message,
  focusBoard: () => {},
  later: () => () => {},
};

Deno.test("board editor: one that throws as it is made is reported, and the board opens with none", async () => {
  composePage([{
    plugin: "encryption",
    commands: { plugin: "encryption", commands: [] },
    boardEditor: () => {
      throw new RangeError("a plugin's own fault");
    },
  }]);
  let made: BoardEditor | undefined;
  const reports = await reported(() => void (made = makeBoardEditor(BARE_HOST)));
  assertEquals(made, NO_BOARD_EDITOR);
  assertEquals(reports.length, 1);
  assert(reports[0] instanceof RangeError);
});
Deno.test("board editor: revealing a box pans to it on screen, and with no scene does nothing", () => {
  const shown: { x: number; y: number; w: number; h: number }[] = [];
  const scene = {
    toScreen: (point: { readonly x: number; readonly y: number }) => ({
      x: point.x * 2 + 10,
      y: point.y * 2 + 20,
    }),
    reveal: (rect: { x: number; y: number; w: number; h: number }) => void shown.push(rect),
  };
  revealBox(scene, { x: 1, y: 2, w: 30, h: 40 });
  assertEquals(shown, [{ x: 12, y: 24, w: 60, h: 80 }]);
  revealBox(null, { x: 1, y: 2, w: 30, h: 40 });
  revealBox(scene, { x: Number.NaN, y: 0, w: -5, h: 0 });
  assertEquals(
    shown.length,
    2,
    "a hostile box is handed on as the scene reads it, never thrown on",
  );
});

Deno.test("board editor: while its plugin is off a drop on its place adds nothing and says why, and it runs no command", async () => {
  // The switch, the drops taken, the commands run and the refusals said.
  let on = true;
  const taken: number[] = [];
  const ran: string[] = [];
  let refused = 0;
  // An editor with one place, block t, and a command it always runs.
  const editor: BoardEditor = {
    ...NO_BOARD_EDITOR,
    dropTarget: (id) =>
      id === "t"
        ? {
          box: { x: 0, y: 0, w: 10, h: 10 },
          take: (files) => Promise.resolve(taken.push(files.length)),
        }
        : null,
    command: (name) => ran.push(name) > 0,
  };
  const gated = gatedBoardEditor(editor, () => on, () => () => {}, () => void (refused += 1));
  // On, the place is outlined and takes the drop, and the command runs.
  const point = { x: 1, y: 1 };
  assertEquals(gated.dropTarget?.("t", point)?.box, { x: 0, y: 0, w: 10, h: 10 });
  await gated.dropTarget?.("t", point)?.take([]);
  assert(gated.command?.("app.table.row.attach", {}));
  on = false;
  const off = gated.dropTarget?.("t", point);
  assertEquals(off?.box, null, "nothing is outlined on a placeholder");
  await off?.take([]);
  assertEquals([taken, refused], [[0], 1], "the drop is taken, nothing is added, and it is said");
  assertEquals(gated.dropTarget?.("other", point), null, "away from its places the board drops");
  assertEquals(gated.command?.("app.table.row.attach", {}), false);
  assertEquals(ran, ["app.table.row.attach"]);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(NO_BOARD_EDITOR.dropTarget?.(word, point), undefined);
  }
});
