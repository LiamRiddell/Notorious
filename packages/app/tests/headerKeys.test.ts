/**
 * @module
 * Tests for the block header from the keyboard (../src/headerKeys.ts, design specification §3.4)
 * and its place in the board's mirror (../src/boardMirror.ts): a header kind is named "Kind, Title,
 * Summary"; the one selected block offers its header's buttons, named Fold, Unfold, More or the
 * kind's own words; a press folds, opens the menu or runs the kind's command; Shift+F10 opens the
 * menu below More; Tab goes from the board's stop into the buttons, on to the toolbar past the
 * last, and Escape and Shift+Tab come back. F2 asks to rename a header kind's title with its name
 * selected (../src/editing/entryRequests.ts). Hostile: prototype names, script-shaped and
 * direction-overriding words, look-alike kinds, two blocks selected and no DOM at all.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { Camera, DrawnAction, Rect, SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { mirrorOf } from "../src/boardMirror.ts";
import {
  AGENT_CHIP,
  HEADER_BUTTON,
  headerKeys,
  type HeaderScene,
  moreAnchor,
} from "../src/headerKeys.ts";
import { BOARD_STOP } from "../src/boardFocus.ts";
import { renameRefused, renameRequest } from "../src/editing/entryRequests.ts";
import type { KeyPress } from "../src/keyboard/keyPress.ts";
import { EditorState } from "@codemirror/state";
import { fieldExtensions } from "../src/blocks/shared/editorBase.ts";
import { titleField } from "../src/blocks/shared/fieldBehaviors.ts";
import { fakeEditLink } from "./fakeEditing.ts";

/**
 * A block with its defaults.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id">): SceneBlock {
  return {
    kind: "note",
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: fields.id,
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The shared buttons of a header that folds, as the layer draws them.
 */
const FOLD_AND_MORE: readonly DrawnAction[] = [
  { id: "fold", icon: "chevron-down", label: null, command: null },
  { id: "more", icon: "ellipsis", label: null, command: null },
];

/**
 * A scene of `blocks` with `selection`, whose header layer offers `actions` for every block and
 * places More at `more`; what it is asked is written to `log`.
 */
function sceneOf(
  blocks: readonly SceneBlock[],
  selection: readonly string[],
  log: string[],
  actions: readonly DrawnAction[] = FOLD_AND_MORE,
  more: Rect | null = { x: 300, y: 40, w: 24, h: 24 },
): HeaderScene {
  const camera: Camera = { x: 0, y: 0, zoom: 1 };
  return {
    selection,
    camera,
    block: (id) => blocks.find((each) => each.id === id),
    headers: {
      actionsOf: (id) => blocks.some((each) => each.id === id) ? actions : [],
      actionRect: (_id, action) => action === "more" ? more : null,
      focusAction: (id, action) => log.push(`ring ${id} ${action}`),
    },
  };
}

/**
 * The keys over `scene`, writing what they run to `log`.
 */
function keysOf(scene: HeaderScene | null, log: string[]) {
  return headerKeys(() => scene, {
    command: (name, input) => log.push(`${name} ${JSON.stringify(input)}`),
    menu: () => log.push("menu"),
  });
}

Deno.test("mirror: a header kind reads Kind, Title, Summary, and only it", () => {
  const board = [
    block({ id: "n", title: "Q3 budget" }),
    block({ id: "s", kind: "sticky", text: "Pack" }),
  ];
  const words = (kind: string) =>
    kind === "note" ? { accessibleSummary: () => "Total 1,240.00" } : undefined;
  const mirror = mirrorOf(board, ["n"], words);
  const note = mirror.entries.find((entry) => entry.id === "n");
  assertEquals(note?.name, "Note, Q3 budget, Total 1,240.00");
  assertEquals(note?.description, "1 of 2 on the board");
  assertEquals(mirror.entries.find((entry) => entry.id === "s")?.name, "Sticky, Pack");
});

Deno.test("mirror: the one selected block offers its header's buttons, none with two", () => {
  const board = [block({ id: "n", title: "Plan" }), block({ id: "m", x: 300, title: "Trip" })];
  const offered = () => [{ action: "more", label: "More" }];
  const one = mirrorOf(board, ["n"], undefined, offered);
  assertEquals(one.entries.find((entry) => entry.id === "n")?.buttons, offered());
  assertEquals(one.entries.find((entry) => entry.id === "m")?.buttons, []);
  const two = mirrorOf(board, ["n", "m"], undefined, offered);
  assert(two.entries.every((entry) => entry.buttons.length === 0));
});

Deno.test("header keys: the buttons are named, a kind's own words as plain text", () => {
  const log: string[] = [];
  const own: DrawnAction = {
    id: "open",
    icon: "open",
    label: "Open‮<img src=x onerror=alert(1)>",
    command: { name: "app.link.open", input: { block: "n" } },
  };
  const blank: DrawnAction = { ...own, id: "blank", label: " ‏ " };
  const open = keysOf(
    sceneOf([block({ id: "n" })], ["n"], log, [own, blank, ...FOLD_AND_MORE]),
    log,
  );
  assertEquals(open.buttons("n").map((button) => button.label), [
    "Open<img src=x onerror=alert(1)>",
    "blank",
    "Fold",
    "More",
  ]);
  const folded = keysOf(sceneOf([block({ id: "n", collapsed: true })], ["n"], log), log);
  assertEquals(folded.buttons("n").map((button) => button.label), ["Unfold", "More"]);
  assertEquals(folded.buttons("gone"), []);
  assertEquals(keysOf(null, log).buttons("n"), []);
});

Deno.test("header keys: a press folds, unfolds, opens the menu or runs the kind's command", () => {
  const log: string[] = [];
  const own: DrawnAction = {
    id: "open",
    icon: "open",
    label: "Open",
    command: { name: "app.link.open", input: { block: "n" } },
  };
  const keys = keysOf(sceneOf([block({ id: "n" })], ["n"], log, [own, ...FOLD_AND_MORE]), log);
  keys.press("fold");
  keys.press("more");
  keys.press("open");
  keys.press("nothing");
  keysOf(sceneOf([block({ id: "n", collapsed: true })], ["n"], log), log).press("fold");
  assertEquals(log, [
    'board.block.collapse {"ids":["n"]}',
    "menu",
    'app.link.open {"block":"n"}',
    'board.block.expand {"ids":["n"]}',
  ]);
  // Two blocks selected, or none, press nothing.
  const quiet: string[] = [];
  const board = [block({ id: "n" }), block({ id: "m" })];
  keysOf(sceneOf(board, ["n", "m"], quiet), quiet).press("fold");
  keysOf(sceneOf(board, [], quiet), quiet).press("more");
  assertEquals(quiet, []);
});

Deno.test("header keys: the ring follows the keyboard onto a button and off it", () => {
  const log: string[] = [];
  const keys = keysOf(sceneOf([block({ id: "n" })], ["n"], log), log);
  keys.focused("more");
  keys.focused(null);
  assertEquals(log, ["ring n more", "ring null null"]);
});

Deno.test("header keys: Shift+F10 opens the menu below More, else where it did", () => {
  const log: string[] = [];
  const board = [block({ id: "n" }), block({ id: "m" })];
  assertEquals(moreAnchor(sceneOf(board, ["n"], log)), { at: { x: 300, y: 68 }, block: "n" });
  assertEquals(moreAnchor(sceneOf(board, ["n", "m"], log)), null);
  assertEquals(moreAnchor(sceneOf(board, [], log)), null);
  assertEquals(moreAnchor(sceneOf(board, ["n"], log, FOLD_AND_MORE, null)), null);
});

/**
 * A press of `key`, Shift held when asked.
 */
function press(key: string, shiftKey = false): KeyPress {
  return { key, shiftKey, ctrlKey: false, altKey: false, metaKey: false };
}

/**
 * `start` or the nearest element above it that has the attribute `name`, or null.
 */
function nearestWith(start: FakeElement, names: readonly string[]): FakeElement | null {
  let at: FakeElement | null = start;
  while (at !== null && !names.some((name) => at?.hasAttribute(name) === true)) at = at.parent;
  return at;
}

/**
 * The attribute names of a selector that is a list of `[name]` parts.
 */
function namesOf(selector: string): readonly string[] {
  return selector.split(",").map((part) => part.trim().slice(1, -1));
}

/**
 * A stand-in for a page element: its attributes, its children, its parent, and the focus.
 */
class FakeElement extends EventTarget {
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  parent: FakeElement | null = null;
  constructor(readonly focusLog: string[], readonly name: string) {
    super();
  }
  add(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  closest(selector: string): FakeElement | null {
    return nearestWith(this, namesOf(selector));
  }
  querySelectorAll(selector: string): FakeElement[] {
    const names = namesOf(selector);
    return this.children.flatMap((child) => [
      ...(names.some((name) => child.hasAttribute(name)) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  focus(): void {
    this.focusLog.push(this.name);
  }
}

/**
 * Runs `check` with FakeElement standing in for the page's Element.
 */
function withElements(check: () => void): void {
  const had = Reflect.get(globalThis, "Element");
  Reflect.set(globalThis, "Element", FakeElement);
  try {
    check();
  } finally {
    Reflect.set(globalThis, "Element", had);
  }
}

Deno.test("header keys: Tab into the buttons, on to the toolbar, Escape and Shift+Tab back", () => {
  withElements(() => {
    const focus: string[] = [];
    const log: string[] = [];
    const keys = keysOf(sceneOf([block({ id: "n" })], ["n"], log), log);
    const stop = new FakeElement(focus, "stop");
    stop.attributes.set(BOARD_STOP, "");
    const group = stop.add(new FakeElement(focus, "group"));
    const fold = group.add(new FakeElement(focus, "fold"));
    fold.attributes.set(HEADER_BUTTON, "fold");
    const more = group.add(new FakeElement(focus, "more"));
    more.attributes.set(HEADER_BUTTON, "more");
    assertEquals(keys.key(press("Tab"), stop), true);
    assertEquals(keys.key(press("Tab"), fold), true);
    assertEquals(keys.key(press("Tab", true), more), true);
    assertEquals(keys.key(press("Tab", true), fold), true);
    assertEquals(keys.key(press("Escape"), more), true);
    assertEquals(keys.key(press("Tab"), more), true);
    assertEquals(focus, ["fold", "more", "fold", "stop", "stop", "stop"]);
    assertEquals(log, ["app.toolbar.focus {}"]);
    // Shift+Tab on the stop, Ctrl+Tab and other keys are the board's.
    assertEquals(keys.key(press("Tab", true), stop), false);
    assertEquals(keys.key({ ...press("Tab"), ctrlKey: true }, fold), false);
    assertEquals(keys.key(press("Enter"), fold), false);
    assertEquals(keys.key(press("Tab"), group), false);
    // A stop with no buttons in it leaves Tab to step to the next block.
    const bare = new FakeElement(focus, "bare");
    bare.attributes.set(BOARD_STOP, "");
    assertEquals(keys.key(press("Tab"), bare), false);
  });
});

/**
 * A scene whose chips are the agents in `names`, which writes where the keyboard's ring goes to `log`.
 */
function chipsScene(names: string[], log: string[]): HeaderScene {
  return {
    ...sceneOf([], [], log),
    agentChips: { names: () => names, focus: (name) => log.push(`chip ring ${name}`) },
  };
}

Deno.test("header keys: Enter on a chip opens the agent's chat floating, as a press on it does (#1914)", () => {
  const log: string[] = [];
  const names = ["Scout", "Atlas"];
  const keys = keysOf(chipsScene(names, log), log);
  assertEquals(keys.chips(), ["Scout", "Atlas"]);
  keys.openChip("Atlas");
  assertEquals(log, ['app.chat.open {"shape":"floating"}']);
  keys.chipFocused("Scout");
  keys.chipFocused(null);
  assertEquals(log.slice(1), ["chip ring Scout", "chip ring null"]);
});

Deno.test("header keys: a chip whose agent has just left opens nothing and throws nothing (#1914)", () => {
  const log: string[] = [];
  const names = ["Scout"];
  const keys = keysOf(chipsScene(names, log), log);
  names.length = 0;
  keys.openChip("Scout");
  keys.openChip("never was");
  assertEquals(log, []);
  // A scene that has no chips at all, or no scene, offers none and opens none.
  assertEquals(keysOf(sceneOf([], [], log), log).chips(), []);
  keysOf(sceneOf([], [], log), log).openChip("Scout");
  keysOf(null, log).openChip("Scout");
  assertEquals(keysOf(null, log).chips(), []);
  keysOf(null, log).chipFocused("Scout");
  assertEquals(log, []);
});

Deno.test("header keys: hostile chip names open nothing unless the agent is on the board (#1914)", async () => {
  const log: string[] = [];
  const keys = keysOf(chipsScene(["Scout"], log), log);
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "<script>x</script>", "‮Scout", "Scout​"]) {
      keys.openChip(word);
    }
  });
  assertEquals(log, []);
});

Deno.test("header keys: Tab reaches the chips after the buttons, and past the last chip leaves the board to the browser (#1914)", () => {
  withElements(() => {
    const focus: string[] = [];
    const log: string[] = [];
    const keys = keysOf(chipsScene(["Scout"], log), log);
    const stop = new FakeElement(focus, "stop");
    stop.attributes.set(BOARD_STOP, "");
    const group = stop.add(new FakeElement(focus, "group"));
    const more = group.add(new FakeElement(focus, "more"));
    more.attributes.set(HEADER_BUTTON, "more");
    const chip = group.add(new FakeElement(focus, "chip"));
    chip.attributes.set(AGENT_CHIP, "");
    const toolbar = () => log.filter((line) => line.startsWith("app.toolbar"));
    assertEquals(keys.key(press("Tab"), stop), true);
    // A header button before the chip: Tab goes on to the chip, not to the toolbar.
    assertEquals(keys.key(press("Tab"), more), true);
    assertEquals(toolbar(), []);
    // Past the last chip the key is not handled, so the browser's Tab leaves: no focus is taken
    // back, and the toolbar is not asked for.
    focus.length = 0;
    assertEquals(keys.key(press("Tab"), chip), false);
    assertEquals(focus, []);
    assertEquals(toolbar(), []);
    // Shift+Tab goes back through the stops, and from the first back to the stop, which a further
    // Shift+Tab leaves to the browser.
    assertEquals(keys.key(press("Tab", true), chip), true);
    assertEquals(keys.key(press("Tab", true), more), true);
    assertEquals(focus, ["more", "stop"]);
    assertEquals(keys.key(press("Tab", true), stop), false);
    assertEquals(keys.key(press("Escape"), chip), true);
    // Past the last header button, with no chip after it, the toolbar is next.
    chip.attributes.delete(AGENT_CHIP);
    assertEquals(keys.key(press("Tab"), more), true);
    assertEquals(toolbar(), ["app.toolbar.focus {}"]);
  });
});

Deno.test("hostile: no DOM, no element, prototype names and look-alike kinds take nothing", async () => {
  const log: string[] = [];
  const keys = keysOf(sceneOf([block({ id: "n" })], ["n"], log), log);
  assertEquals(keys.key(press("Tab"), null), false);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(keys.buttons(word).length, 0, word);
      keys.press(word);
      const hostile = block({ id: word, kind: word });
      assertEquals(renameRequest(hostile), null, word);
      assertEquals(mirrorOf([hostile], [word]).entries[0]?.name.startsWith("Note"), false, word);
    }
    assertEquals(renameRequest(block({ id: "x", kind: "nоte" })), null);
  });
  assertEquals(log, []);
});

Deno.test("rename: F2 opens a header kind's title with its name selected", () => {
  assertEquals(renameRequest(block({ id: "n" })), { field: "title", entry: "select-all" });
  // A sticky has no header: F2 opens what Enter opens, as the controller asks.
  const sticky = block({ id: "s", kind: "sticky" });
  assertEquals(renameRequest(sticky), null);
  assertEquals(renameRequest(undefined), null);
});

Deno.test("rename: F2 does nothing on a header kind with no title to edit, and Enter's choice stays for the rest (ADR-0455)", () => {
  // A group's header has no title field: F2 must not step into it, as Enter does.
  assertEquals(renameRefused(block({ id: "g", kind: "group" })), true);
  // A note renames, and a sticky, with no header, opens what Enter opens.
  assertEquals(renameRefused(block({ id: "n" })), false);
  assertEquals(renameRefused(block({ id: "s", kind: "sticky" })), false);
  assertEquals(renameRefused(undefined), false);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(renameRefused(block({ id: word, kind: word })), false, word);
  }
});

Deno.test("hostile: a header's name field stores what the schema allows and refuses the rest", () => {
  const refused: string[] = [];
  const link = fakeEditLink({ refuse: (message) => void refused.push(message) });
  const field = EditorState.create({
    extensions: fieldExtensions(link, "title", titleField("note.titleLabel", "")),
  }).update({ changes: { from: 0, insert: "Plan" } }).state;
  const typed = (text: string) =>
    field.update({ changes: { from: 4, insert: text } }).state.doc.toString();
  // 10,000 characters are refused in the field's error line, never cut.
  assertEquals(typed("x".repeat(10_000)), "Plan");
  assertEquals(refused, ["Title holds at most 500 characters"]);
  // Controls, direction marks, look-alike letters, script-shaped text and prototype names go in as
  // typed: the schema allows them, the header draws them isolated and the mirror reads them plain.
  for (
    const text of ["", "‮gnp", "‏", "Рlаn", "<img src=x onerror=alert(1)>", ...PROTOTYPE_WORDS]
  ) {
    assertEquals(typed(text), "Plan" + text, text);
  }
  assertEquals(refused.length, 1);
});

Deno.test("header keys: the map facts come from the scene's lines, and none without them (#1833)", () => {
  const root = block({ id: "r", kind: "shape", style: { ...NO_STYLE, mapRoot: true } });
  const child = block({ id: "c", kind: "shape" });
  const scene = {
    ...sceneOf([root, child], [], []),
    connectors: () => [{ from: "r", to: "c" }],
  };
  const facts = keysOf(scene, []).mapFacts();
  assertEquals(facts("r"), { level: 0, children: 1, root: true });
  assertEquals(facts("c"), { level: 1, children: 0, root: false });
  // A scene that tells no lines, or no scene at all, says nothing of a map.
  assertEquals(keysOf(sceneOf([root, child], [], []), []).mapFacts()("c"), undefined);
  assertEquals(keysOf(null, []).mapFacts()("r"), undefined);
});

Deno.test("header keys: the lines at a block come from the scene's lines, named by the blocks (#1830)", () => {
  const review = block({ id: "r", kind: "shape", text: "Review" });
  const ship = block({ id: "s", kind: "shape", text: "Ship" });
  const scene = {
    ...sceneOf([review, ship], [], []),
    connectors: () => [{ from: "r", to: "s" }],
  };
  assertEquals(keysOf(scene, []).connections()("r"), [{ name: "Ship", arrow: true }]);
  assertEquals(keysOf(sceneOf([review, ship], [], []), []).connections()("r"), []);
  assertEquals(keysOf(null, []).connections()("r"), []);
});
