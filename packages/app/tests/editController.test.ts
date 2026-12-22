/**
 * @module
 * Tests for the one editing lifecycle (../src/editing/editController/editController.ts) with a fake board:
 * every way in and out, the refusals, a block on its way, typing sent with the session's group,
 * someone else removing the block, a refused save kept as a draft, and hostile ids.
 */
import "#sticky-page";
import { NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { ownField } from "@notorious/validation";
import { EditorSelection, EditorState } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import { history } from "@codemirror/commands";
import type { Point, SceneBlock } from "@notorious/canvas";
import type { Remover } from "../src/editing/removalMessage.ts";
import type { CommandCall } from "../src/edits.ts";
import type {
  EditOutcome,
  EditSession,
  FieldUpdate,
  FieldView,
} from "../src/blocks/shared/contract.ts";
import {
  type EditAction,
  type EditHost,
  type EditSurface,
} from "../src/editing/editController/editTypes.ts";
import {
  EditController,
  newSessionId,
  OPENING_MS,
  pressLeaves,
  restoreCalls,
} from "../src/editing/editController/editController.ts";
import { bodyField } from "../src/blocks/shared/fieldBehaviors.ts";
import { fieldExtensions } from "../src/blocks/shared/editorBase.ts";
import type { RunOutcome } from "../src/editing/sessionSender.ts";

/**
 * A block with its defaults filled in.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id">): SceneBlock {
  return {
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "Pack",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A fake board for the controller: blocks, a selection, runs answered when told, timers fired
 * when told, and a log of what the controller asked.
 */
/**
 * What the fake board holds, which the tests change between the controller's calls.
 */
interface FakeBoardState {
  blocks: Map<string, SceneBlock>;
  selection: readonly string[];
  busy: boolean;
  locks: Map<string, string>;
  seq: number;
  action: EditAction | null;
}

function fakeHost(blocks: SceneBlock[] = [block({ id: "s1" })]) {
  const state: FakeBoardState = {
    blocks: new Map(blocks.map((one) => [one.id, one])),
    selection: [],
    busy: false,
    locks: new Map<string, string>(),
    seq: 0,
    action: null,
  };
  // What the controller asked, the runs it sent and the timers it set, for the tests to read.
  const log: string[] = [];
  const runs: {
    calls: readonly CommandCall[];
    group: string | null;
    answer: (outcome: RunOutcome) => void;
  }[] = [];
  const timers = new Set<() => void>();
  const delays: number[] = [];
  const host: EditHost = {
    block: (id) => state.blocks.get(id),
    busy: () => state.busy,
    lockedBy: (id) => state.locks.get(id),
    run: (calls, group) => new Promise((answer) => runs.push({ calls, group, answer })),
    pin: (id) => void log.push(`pin ${id}`),
    selection: () => state.selection,
    select: (ids) => {
      state.selection = ids;
      log.push(`select ${ids.join(",")}`);
    },
    focusBoard: () => void log.push("focus board"),
    say: (message, action) => {
      state.action = action ?? null;
      log.push(`say ${message}`);
    },
    later: (callback, ms) => {
      delays.push(ms);
      timers.add(callback);
      return () => void timers.delete(callback);
    },
    toClient: (point: Point) => point,
    readable: (id) => void log.push(`readable ${id}`),
    reveal: () => {},
    listenToSurface: () => () => {},
    seq: () => state.seq,
    addNext: (id, direction) => void log.push(`next ${id} ${direction}`),
    // s2's parent in a mind map is s1 (#166); no other block has one.
    mapParent: (id) => id === "s2" ? "s1" : null,
    addMapNode: (id, relation) => void log.push(`map ${id} ${relation}`),
  };
  const fire = () => {
    for (const callback of [...timers]) {
      timers.delete(callback);
      callback();
    }
  };
  return { state, log, runs, host, fire, delays };
}

/**
 * Kind instances that log their part in editing.
 */
function fakeInstances(log: string[]) {
  return {
    flush: () => {},
    editStart: (session: EditSession) => void log.push(`start ${session.target.id}`),
    editEnd: (session: EditSession, outcome: EditOutcome) =>
      void log.push(`end ${session.target.id} ${outcome.reason}`),
  };
}

/**
 * A controller over a fake board.
 */
function setup(blocks?: SceneBlock[]) {
  const fake = fakeHost(blocks);
  const controller = new EditController(fake.host, fakeInstances(fake.log));
  return { ...fake, controller };
}

/**
 * The update a field's editor hands its link when the person types `insert` at its end.
 */
function typedUpdate(text: string, insert: string): FieldUpdate {
  const state = EditorState.create({ doc: text, extensions: [history()] });
  const transaction = state.update({
    changes: { from: text.length, insert },
    userEvent: "input.type",
  });
  // The field's view has no focus, so the link keeps no caret in view for it.
  const box = { left: 0, top: 0, right: 200, bottom: 20 };
  return {
    transactions: [transaction],
    state: transaction.state,
    "docChanged": true,
    selectionSet: false,
    view: fakeField("text", text, box, []),
  };
}

Deno.test("edit controller: an edit opens on a block, pinned and selected, and Escape leaves", () => {
  const { controller, log, state } = setup();
  // Entering opens the edit; entering again keeps it.
  assert(controller.enter({ item: "block", id: "s1" }, { entry: "end" }));
  const open = controller.current();
  assertEquals([controller.phase, open?.session.target.id, open?.session.field], [
    "editing",
    "s1",
    "text",
  ]);
  assertEquals(controller.current(), open, "the same object for as long as the edit lasts");
  assert(controller.enter({ item: "block", id: "s1" }, { entry: "end" }), "entering again is fine");
  assertEquals(controller.current(), open);
  open?.link.leave("escape");
  assertEquals([controller.phase, controller.current(), state.selection], ["idle", null, ["s1"]]);
  assertEquals(log, [
    "select s1",
    "pin s1",
    "start s1",
    "pin null",
    "select s1",
    "focus board",
    "end s1 escape",
  ]);
  controller.leave("escape");
  assertEquals(log.length, 7, "leaving twice does nothing");
});

Deno.test("edit controller: Tab and Shift+Tab leave as Ctrl+Enter does and ask for the next", () => {
  const { controller, log } = setup([block({ id: "s1" }), block({ id: "s2", x: 400 })]);
  for (
    const [id, reason, direction] of [["s1", "next-right", "right"], [
      "s2",
      "next-below",
      "below",
    ]] as const
  ) {
    log.length = 0;
    controller.enter({ item: "block", id }, { entry: "end" });
    controller.current()?.link.leave(reason);
    assertEquals(log.slice(-4), [
      `select ${id}`,
      "focus board",
      `end ${id} ${reason}`,
      `next ${id} ${direction}`,
    ]);
  }
  // Ctrl+Enter and Escape make none.
  log.length = 0;
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  controller.current()?.link.leave("commit-key");
  assert(!log.some((line) => line.startsWith("next")), log.join("; "));
});

Deno.test("edit controller: Tab and Enter in a mind map node leave and ask for a node", () => {
  const { controller, log } = setup([block({ id: "s1" }), block({ id: "s2", x: 400 })]);
  for (
    const [id, reason, relation] of [["s1", "map-child", "child"], [
      "s2",
      "map-sibling",
      "sibling",
    ], ["s2", "map-promote", "promote"]] as const
  ) {
    log.length = 0;
    controller.enter({ item: "block", id }, { entry: "end" });
    controller.current()?.link.leave(reason);
    assertEquals(log.slice(-4), [
      `select ${id}`,
      "focus board",
      `end ${id} ${reason}`,
      `map ${id} ${relation}`,
    ]);
  }
});

Deno.test("edit controller: a block has a mind map parent only when a line comes into it", () => {
  const { controller } = setup([block({ id: "s1" }), block({ id: "s2", x: 400 })]);
  const parents = ["s1", "s2"].map((id) => {
    controller.enter({ item: "block", id }, { entry: "end" });
    const answer = controller.current()?.link.hasMapParent();
    controller.leave("escape");
    return answer;
  });
  assertEquals(parents, [false, true]);
});

Deno.test("edit controller: refused mid-gesture, on someone else's block and for no editor", () => {
  const { controller, log, state } = setup([
    block({ id: "s1" }),
    block({ id: "u1", kind: "hologram" }),
  ]);
  state.busy = true;
  assertFalse(controller.enter({ item: "block", id: "s1" }, { entry: "end" }));
  state.busy = false;
  state.locks.set("s1", "Sam");
  assertFalse(controller.enter({ item: "block", id: "s1" }, { entry: "end" }));
  assertFalse(controller.enter({ item: "block", id: "u1" }, { entry: "end" }));
  assertFalse(controller.enter({ item: "connector", id: "c1" }, { entry: "end" }));
  assertEquals(controller.phase, "idle");
  assertEquals(log, [
    "say Sam is editing this sticky",
    "say This block cannot be edited in this version of Notorious",
  ]);
});

Deno.test("edit controller: a block locked in place opens no editor and says how to unlock it", () => {
  const { controller, log } = setup([
    block({
      id: "s1",
      locked: true,
      lockedBy: { kind: "agent", name: "Research agent" },
    }),
    block({ id: "s2" }),
  ]);
  for (
    const request of [{ entry: "end" }, {
      entry: "replace",
      text: "x",
    }] as const
  ) {
    assertFalse(controller.enter({ item: "block", id: "s1" }, request));
  }
  assertEquals(controller.phase, "idle");
  assertEquals(log, [
    "say Locked. Press Ctrl+Shift+L to unlock",
    "say Locked. Press Ctrl+Shift+L to unlock",
  ]);
  // An unlocked block beside it still opens.
  assert(controller.enter({ item: "block", id: "s2" }, { entry: "end" }));
});

Deno.test("edit controller: a second block ends the first edit before it opens", () => {
  const { controller, log } = setup([block({ id: "s1" }), block({ id: "n1", kind: "note" })]);
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  controller.enter({ item: "block", id: "n1" }, { entry: "pointer", caret: { x: 1, y: 2 } });
  assertEquals(controller.current()?.session.target.id, "n1");
  assertEquals(log.filter((line) => line.startsWith("end") || line.startsWith("start")), [
    "start s1",
    "end s1 switch",
    "start n1",
  ]);
});

Deno.test("edit controller: a block on its way opens with its patch, or not within ten seconds", () => {
  const { controller, state, fire, log } = setup([]);
  assert(controller.enter({ item: "block", id: "s9" }, { entry: "end" }));
  assertEquals(controller.phase, "opening");
  // A patch without it changes nothing; the one that brings it opens the edit in that turn.
  controller.patched({ seq: 1, blocks: [{ id: "other" }], removed: [] });
  assertEquals(controller.phase, "opening");
  state.blocks.set("s9", block({ id: "s9" }));
  controller.patched({ seq: 2, blocks: [{ id: "s9" }], removed: [] });
  assertEquals([controller.phase, controller.current()?.session.target.id], ["editing", "s9"]);
  controller.leave("escape");
  assert(controller.enter({ item: "block", id: "late" }, { entry: "end" }));
  fire();
  assertEquals(controller.phase, "idle");
  assert(log.at(-1)?.startsWith("say The new block did not arrive"));
  assert(log.at(-1)?.includes("what you typed was not kept"));
  // A slow core is waited for: well past the second a busy computer can take.
  assertEquals(OPENING_MS, 10_000);
});

Deno.test("edit controller: a note arriving after 2 seconds still opens with every key typed meanwhile", () => {
  const { controller, state, delays } = setup([]);
  assert(controller.enter({ item: "block", id: "n9" }, { entry: "end" }));
  assert(delays.includes(OPENING_MS), "the wait is the long one");
  // Letters that would arm tools (D, N, S, T) are kept for the note and never reach the board.
  const typed = [..."dnst a"].map((key) => keyPress(key));
  for (const press of typed) dispatchEvent(press);
  assert(typed.every((press) => press.defaultPrevented), "every key waits, none runs a shortcut");
  // Seconds pass with the block still on its way, and it arrives: the edit opens.
  state.blocks.set("n9", block({ id: "n9", kind: "note" }));
  controller.patched({ seq: 1, blocks: [{ id: "n9" }], removed: [] });
  assertEquals(controller.phase, "editing");
  controller.leave("escape");
});

Deno.test("edit controller: keys typed while the block is on its way are kept for it", () => {
  const { controller, state } = setup([]);
  controller.enter({ item: "block", id: "s9" }, { entry: "end" });
  for (const key of ["H", "i", "Shift", " "]) {
    dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key }));
  }
  state.blocks.set("s9", block({ id: "s9" }));
  controller.patched({ seq: 1, blocks: [{ id: "s9" }], removed: [] });
  assertEquals(controller.phase, "editing");
  controller.leave("escape");
});

/**
 * A key press as the page sends it, made from an Event with the key's fields on it.
 */
function keyPress(key: string, ctrlKey = false): Event {
  return Object.assign(new Event("keydown", { cancelable: true }), {
    key,
    ctrlKey,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
  });
}

/**
 * The page's KeyboardEvent, which Deno has not: an Event holding the key's fields.
 */
class StandInKeyboardEvent extends Event {
  readonly key: string;
  readonly ctrlKey: boolean;
  constructor(type: string, initialize: { key?: string; ctrlKey?: boolean } & EventInit = {}) {
    super(type, initialize);
    this.key = initialize.key ?? "";
    this.ctrlKey = initialize.ctrlKey === true;
  }
}

/**
 * A field holding `text` whose editor answers the keys a sticky's does: Ctrl+A selects it all and
 * Enter starts a new line, as CodeMirror's default keymap does.
 */
function keyedField(text: string): FieldView & { readonly text: () => string } {
  let state = EditorState.create({ doc: text, extensions: [history()] });
  const field = {
    get state() {
      return state;
    },
    hasFocus: true,
    composing: false,
    dom: {
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 20 }),
      isConnected: true,
    },
    contentDOM: {
      dispatchEvent: (event: Event) => {
        const key: unknown = Reflect.get(event, "key");
        if (key === "a" && Reflect.get(event, "ctrlKey") === true) {
          field.dispatch({ selection: { anchor: 0, head: state.doc.length } });
        } else if (key === "Enter") {
          field.dispatch(state.replaceSelection("\n"));
        }
        return true;
      },
    },
    focus: () => {},
    dispatch: (...changes: TransactionSpec[]) => {
      state = state.update(...changes).state;
    },
    "posAtCoords": () => state.doc.length,
    requestMeasure: () => {},
    text: () => state.doc.toString(),
  };
  return field;
}

Deno.test("edit controller: Ctrl+A, words, Enter and more words pressed as the edit opens land in order (#1862)", () => {
  const saved = Reflect.get(globalThis, "KeyboardEvent");
  Reflect.set(globalThis, "KeyboardEvent", StandInKeyboardEvent);
  try {
    const { controller, state } = setup([]);
    controller.enter({ item: "block", id: "s9" }, { entry: "end" });
    // Parity's sequence, with no wait: the field is not on screen yet.
    const presses = [
      keyPress("a", true),
      ..."one two".split("").map((key) => keyPress(key)),
      keyPress("Enter"),
      ..."three".split("").map((key) => keyPress(key)),
    ];
    for (const press of presses) dispatchEvent(press);
    assert(presses.every((press) => press.defaultPrevented), "every key waits for the field");
    // Escape and a lone modifier are left to the page.
    const escape = keyPress("Shift");
    dispatchEvent(escape);
    assertFalse(escape.defaultPrevented);
    state.blocks.set("s9", block({ id: "s9", text: "alpha beta gamma Z" }));
    controller.patched({ seq: 1, blocks: [{ id: "s9" }], removed: [] });
    const link = controller.current()?.link;
    assert(link !== undefined);
    const field = keyedField("alpha beta gamma Z");
    link.attach("text", field, bodyField("text.label", ""));
    assertEquals(field.text(), "one two\nthree");
    // Once the caret is in place, keys belong to the field and are no longer kept.
    const later = { key: "x", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
    assertFalse(link.buffer(later));
    controller.leave("escape");
  } finally {
    Reflect.set(globalThis, "KeyboardEvent", saved);
  }
});

Deno.test("edit controller: an edit open across a worker restart takes the next change from someone else (#812)", async () => {
  const { controller, runs, fire, state } = setup();
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  const open = controller.current();
  assert(open !== null);
  open.link.changed("text", typedUpdate("Pack", " a hat"));
  fire();
  state.blocks.set("s1", block({ id: "s1", text: "Pack a hat" }));
  state.seq = 41;
  runs.shift()?.answer({ ok: true, seq: 41 });
  await controller.settled();
  controller.patched({ seq: 41, blocks: [{ id: "s1" }], removed: [] });
  // The board's worker restarts: the board is read afresh, its change numbers started again.
  state.seq = 0;
  controller.patched({ seq: 0, blocks: [{ id: "s1" }], removed: [], loaded: true });
  // An agent writes into the note: change 1 of the restarted board.
  state.blocks.set("s1", block({ id: "s1", text: "Theirs: Pack a hat" }));
  state.seq = 1;
  controller.patched({ seq: 1, blocks: [{ id: "s1" }], removed: [] });
  // The person's next key lands after the agent's words, which the editor now shows.
  open.link.changed("text", typedUpdate("Theirs: Pack a hat", "!"));
  fire();
  assertEquals(runs.map((run) => run.calls), [[
    { command: "board.text.insert", input: { id: "s1", at: 18, text: "!", marks: [] } },
  ]]);
  runs.shift()?.answer({ ok: true, seq: 2 });
  controller.leave("escape");
  await controller.settled();
});

Deno.test("edit controller: typing goes to the board as it happens, as changes of the session", async () => {
  const { controller, runs, fire, state } = setup();
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  const open = controller.current();
  assert(open !== null);
  open.link.changed("text", typedUpdate("Pack", " a hat"));
  fire();
  assertEquals(runs.map((run) => [run.group, run.calls]), [[open.session.id, [
    // A sticky's text holds marks, so its typing carries the marks it has: none here (#170).
    { command: "board.text.insert", input: { id: "s1", at: 4, text: " a hat", marks: [] } },
  ]]]);
  state.blocks.set("s1", block({ id: "s1", text: "Pack a hat" }));
  state.seq = 1;
  runs.shift()?.answer({ ok: true, seq: 1 });
  await controller.settled();
  controller.patched({ seq: 1, blocks: [{ id: "s1" }], removed: [] });
  controller.leave("press-away");
  await controller.settled();
  assertEquals([controller.phase, runs.length, state.selection], ["idle", 0, ["s1"]]);
});

Deno.test("edit controller: a press away leaves; the press goes on to do its own job", () => {
  const { controller, log } = setup();
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  const press = new Event("pointerdown", { cancelable: true });
  dispatchEvent(press);
  assertEquals([controller.phase, press.defaultPrevented], ["idle", false]);
  assert(log.includes("end s1 press-away"));
  assertFalse(log.includes("focus board"), "a press away leaves the keyboard where it goes");
});

Deno.test("edit controller: a block someone removes ends the edit with Restore holding the text", async () => {
  const { controller, log, state, runs } = setup([block({ id: "s1", parent: "f1" })]);
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  controller.current()?.link.changed("text", typedUpdate("Pack", " kept"));
  state.blocks.delete("s1");
  controller.patched({ seq: 3, blocks: [], removed: ["s1"] });
  assertEquals(controller.phase, "idle");
  assertEquals(log.slice(-3), ["pin null", "end s1 removed", "say Someone removed this sticky"]);
  const restore = state.action;
  assertEquals(restore?.label, "Restore");
  restore?.run();
  const run = runs.shift();
  assertEquals(run?.group, null);
  const added = run?.calls[0]?.input["block"];
  const [kind, parent, text] = ["kind", "parent", "text"].map((name) => ownField(added, name));
  assertEquals([kind, parent, text], ["sticky", undefined, undefined]);
  assertEquals(run?.calls.slice(1).map((call) => call.input["text"]), ["Pack kept"]);
  run?.answer({ ok: true, seq: 4 });
  await Promise.resolve();
  await Promise.resolve();
  const id = ownField(added, "id");
  assert(typeof id === "string");
  assertEquals(state.selection, [id]);
});

Deno.test("edit controller: a lone surrogate typed into a sticky is refused, the edit kept", async () => {
  const { controller, log, runs } = setup();
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  const link = controller.current()?.link;
  assert(link !== undefined);
  const extensions = fieldExtensions(link, "text", bodyField("note.textLabel", ""));
  const field = EditorState.create({ doc: "Pack", extensions });
  for (const half of ["\uD83D", "\uDE00", "a\uD800b"]) {
    const update = field.update({ changes: { from: 4, insert: half } });
    assertEquals(update.state.doc.toString(), "Pack", JSON.stringify(half));
    assertEquals(log.at(-1), "say That text holds a broken character, so it was not added");
    assertEquals(controller.phase, "editing", "the edit stays open after the refusal");
  }
  // What is typed next still reaches the board.
  link.changed("text", typedUpdate("Pack", " kept"));
  controller.leave("escape");
  await Promise.resolve();
  assertEquals(runs.at(-1)?.calls.map((call) => call.input["text"]), [" kept"]);
});

Deno.test("edit controller: the removal message names who removed the block", () => {
  const cases: [Remover | undefined, string][] = [
    [{ block: "s1", name: "Sam", yours: false }, "Sam removed this sticky"],
    [{ block: "s1", name: "Research agent", yours: false }, "Research agent removed this sticky"],
    [{ block: "s1", name: "Sam", yours: true }, "You removed this sticky"],
    [{ block: "s1", name: null, yours: false }, "Someone removed this sticky"],
    // A remover named for another block says nothing about this one.
    [{ block: "s2", name: "Sam", yours: false }, "Someone removed this sticky"],
    [undefined, "Someone removed this sticky"],
  ];
  for (const [remover, message] of cases) {
    const { controller, log, state } = setup();
    controller.enter({ item: "block", id: "s1" }, { entry: "end" });
    controller.current()?.link.changed("text", typedUpdate("Pack", " kept"));
    state.blocks.delete("s1");
    const removedBy = remover === undefined ? {} : { removedBy: [remover] };
    controller.patched({ seq: 3, blocks: [], removed: ["s1"], ...removedBy });
    assertEquals([controller.phase, log.at(-1)], ["idle", `say ${message}`]);
    assertEquals(state.action?.label, "Restore", "the typed text can always be put back");
  }
});

Deno.test("edit controller: text the board refuses is kept as a draft and offered again", async () => {
  const { controller, log, state, runs } = setup();
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  controller.current()?.link.changed("text", typedUpdate("Pack", " mine"));
  controller.leave("escape");
  runs.shift()?.answer({ ok: false, code: "locked", message: "Agent 1 has s1 locked" });
  await controller.settled();
  assertEquals(log.at(-1), "say Could not save this sticky; your text is kept");
  assertEquals(state.action?.label, "Edit again");
  state.action?.run();
  // The edit opens on the draft, which waits to be sent.
  assertEquals(controller.current()?.link.initial("text"), "Pack mine");
  controller.close();
  assertEquals(runs.at(-1)?.calls.map((call) => call.input["text"]), [" mine"]);
});

Deno.test("edit controller: hostile ids and ids made of prototype words edit only what exists", async () => {
  await expectPrototypeUntouched(() => {
    const { controller, fire } = setup(PROTOTYPE_WORDS.map((word) => block({ id: word })));
    for (const word of PROTOTYPE_WORDS) {
      assert(controller.enter({ item: "block", id: word }, { entry: "end" }));
      assertEquals(controller.current()?.session.target.id, word);
    }
    controller.leave("escape");
    // Ids that are not text go around the types, as a stale menu or a hostile caller could.
    for (const id of [7, null, undefined, {}]) {
      const entered = Reflect.apply(controller.enter, controller, [{ item: "block", id }, {
        entry: "end",
      }]);
      assertFalse(entered);
    }
    assert(controller.enter({ item: "block", id: "nope" }, { entry: "end" }));
    fire();
    assertEquals(controller.phase, "idle");
  });
});

Deno.test("edit controller: a closed board opens nothing more, and session ids are groups", () => {
  const { controller } = setup();
  controller.close();
  assertFalse(controller.enter({ item: "block", id: "s1" }, { entry: "end" }));
  const id = newSessionId(() => 0.5);
  assertEquals(id, "e-ssssssssssss");
  assert(/^[A-Za-z0-9-]{1,64}$/.test(newSessionId()));
});

Deno.test("edit controller: Restore puts a block back whole, its frame only when it is still there", () => {
  const removed = block({ id: "s1", parent: "f1", title: "Bold", text: "x".repeat(150_000) });
  const kept = restoreCalls(removed, { text: "typed" }, "b2", true);
  assertEquals(kept[0]?.input["block"], {
    id: "b2",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "Bold",
    parent: "f1",
  });
  assertEquals(kept.slice(1), [{
    command: "board.text.insert",
    input: { id: "b2", at: 0, text: "typed" },
  }]);
  const long = restoreCalls(removed, {}, "b3", false);
  assertEquals(long.length, 3, "long text in pieces the board takes");
  const restored = long[0]?.input["block"];
  assert(typeof restored === "object" && restored !== null && !("parent" in restored));
});

/**
 * A press with a button, at a point of the page, as the browser sends it.
 */
function pressEvent(button: unknown, x = 0, y = 0): Event {
  const event = new Event("pointerdown", { cancelable: true });
  return Object.assign(event, button === undefined ? {} : { button }, { clientX: x, clientY: y });
}

Deno.test("edit controller: a middle or right press keeps the edit open; the main one leaves", () => {
  const { controller, log } = setup();
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  // A middle drag pans and a right drag pans or opens the menu, which ends the edit itself;
  // the keyboard stays in the edit meanwhile.
  for (const button of [1, 2]) {
    const press = pressEvent(button);
    dispatchEvent(press);
    assertEquals([controller.phase, press.defaultPrevented], ["editing", true], `${button}`);
  }
  dispatchEvent(pressEvent(0));
  assertEquals(controller.phase, "idle");
  assertEquals(log.filter((line) => line.startsWith("end")), ["end s1 press-away"]);
});

Deno.test("edit controller: which presses end an edit, with hostile buttons", () => {
  assert(pressLeaves(pressEvent(0)), "the main button");
  assert(pressLeaves(pressEvent(undefined)), "a press that names no button");
  assertFalse(pressLeaves(pressEvent(1)), "the middle button");
  assertFalse(pressLeaves(pressEvent(2)), "the right button");
  for (const button of [3, 4, -1, Number.NaN, "1", null, {}]) {
    assert(pressLeaves(pressEvent(button)), String(button));
  }
});

Deno.test("edit controller: Escape drops an edit whose block is still on its way", () => {
  const { controller, state, log } = setup([]);
  assert(controller.enter({ item: "block", id: "s9" }, { entry: "end" }));
  const escape = Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" });
  dispatchEvent(escape);
  assertEquals([controller.phase, escape.defaultPrevented], ["idle", true]);
  // The block arriving afterwards opens nothing.
  state.blocks.set("s9", block({ id: "s9" }));
  controller.patched({ seq: 1, blocks: [{ id: "s9" }], removed: [] });
  assertEquals(controller.phase, "idle");
  assertFalse(log.some((line) => line.startsWith("start")));
});

Deno.test("edit controller: a press away drops an edit on its way; a pan does not", () => {
  const { controller, state } = setup([]);
  controller.enter({ item: "block", id: "s9" }, { entry: "end" });
  dispatchEvent(pressEvent(1));
  assertEquals(controller.phase, "opening");
  // The press went on to select or drag something else: the new block does not take over.
  dispatchEvent(pressEvent(0));
  assertEquals(controller.phase, "idle");
  state.blocks.set("s9", block({ id: "s9" }));
  controller.patched({ seq: 1, blocks: [{ id: "s9" }], removed: [] });
  assertEquals([controller.phase, state.selection], ["idle", []]);
});

/**
 * A field's editor as the link reads it: its text, its box on the page, and a log of where it
 * put the keyboard and the caret.
 */
function fakeField(
  name: string,
  text: string,
  box: { left: number; top: number; right: number; bottom: number },
  log: string[],
): FieldView {
  return {
    state: EditorState.create({ doc: text, extensions: [history()] }),
    hasFocus: false,
    composing: false,
    dom: { getBoundingClientRect: () => box, isConnected: true },
    focus: () => void log.push(`focus ${name}`),
    dispatch: (...changes: TransactionSpec[]) =>
      void log.push(`caret ${name} ${anchorOf(changes[0])}`),
    // One character per pixel across the field, the nearest place for a point outside it.
    "posAtCoords": (point: Point) =>
      Math.min(text.length, Math.max(0, Math.round(point.x - box.left))),
    requestMeasure: () => {},
  };
}

/**
 * Where a change puts the caret, or undefined for one that leaves it.
 */
function anchorOf(change: TransactionSpec | undefined): number | undefined {
  const selection = change?.selection;
  return selection instanceof EditorSelection ? selection.main.anchor : selection?.anchor;
}

/**
 * Whether an event is the one a listener for `name` takes: the browser sends a listener only
 * events of its name.
 */
function isEventNamed<Name extends keyof HTMLElementEventMap>(
  name: Name,
  event: Event,
): event is HTMLElementEventMap[Name] {
  return event.type === name;
}

/**
 * The element an edit draws in, as the controller takes it: typed events carried by a plain
 * event target, since Deno has no page elements, holding no node.
 */
class FakeSurface implements EditSurface {
  readonly #target = new EventTarget();
  readonly #listening = new Map<unknown, (event: Event) => void>();

  addEventListener<Name extends keyof HTMLElementEventMap>(
    name: Name,
    listener: (event: HTMLElementEventMap[Name]) => void,
    options?: AddEventListenerOptions,
  ): void {
    const heard = (event: Event) => {
      if (isEventNamed(name, event)) listener(event);
    };
    this.#listening.set(listener, heard);
    this.#target.addEventListener(name, heard, options);
  }
  removeEventListener(name: string, listener: (event: Event) => void): void {
    const heard = this.#listening.get(listener);
    if (heard !== undefined) this.#target.removeEventListener(name, heard);
    this.#listening.delete(listener);
  }
  contains(): boolean {
    return false;
  }
  dispatchEvent(event: Event): boolean {
    return this.#target.dispatchEvent(event);
  }
}

/**
 * A fresh surface for an edit.
 */
function fakeSurface(): FakeSurface {
  return new FakeSurface();
}

Deno.test("edit controller: a press on the edit outside its fields keeps the keyboard there", () => {
  const { controller } = setup([block({ id: "s1", title: "Bold", text: "Pack a hat" })]);
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  const link = controller.current()?.link;
  assert(link !== undefined);
  const caret: string[] = [];
  link.attach(
    "title",
    fakeField("title", "Bold", { left: 0, top: 0, right: 200, bottom: 20 }, caret),
    bodyField("note.titleLabel", ""),
  );
  link.attach(
    "text",
    fakeField("text", "Pack a hat", { left: 0, top: 30, right: 200, bottom: 60 }, caret),
    bodyField("text.label", ""),
  );
  caret.length = 0;
  const surface = fakeSurface();
  controller.surface(surface);
  // A press on the sticky's empty space under its text: the keyboard stays in the edit, the
  // caret at the place nearest the press in the nearest field.
  const below = pressEvent(0, 6, 150);
  surface.dispatchEvent(below);
  assertEquals(below.defaultPrevented, true);
  assertEquals(caret, ["focus text", "caret text 6"]);
  const above = pressEvent(0, 2, -40);
  surface.dispatchEvent(above);
  assertEquals(caret.slice(2), ["focus title", "caret title 2"]);
  assertEquals(controller.phase, "editing");
  // The middle button is the board's, and a press that is no place moves no caret.
  const middle = pressEvent(1, 6, 150);
  surface.dispatchEvent(middle);
  assertEquals(middle.defaultPrevented, false);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
    surface.dispatchEvent(pressEvent(0, value, value));
  }
  assertEquals(caret.length, 4);
  // Once the edit ends the surface is not the edit's any more.
  controller.leave("escape");
  const after = pressEvent(0, 6, 150);
  surface.dispatchEvent(after);
  assertEquals([after.defaultPrevented, caret.length], [false, 4]);
  controller.surface(null);
});

/**
 * An element as the controller reads a press target: what `closest` finds above it.
 */
class FakeElement {
  constructor(readonly matches: boolean) {}
  closest(): unknown {
    return this.matches ? this : null;
  }
}

Deno.test("edit controller: a press on a field or a control of the edit is left to it", () => {
  const hadElement = Object.hasOwn(globalThis, "Element");
  const previous: unknown = Reflect.get(globalThis, "Element");
  Reflect.set(globalThis, "Element", FakeElement);
  try {
    const { controller } = setup();
    controller.enter({ item: "block", id: "s1" }, { entry: "end" });
    const surface = fakeSurface();
    controller.surface(surface);
    for (const [onField, prevented] of [[true, false], [false, true]] as const) {
      const press = pressEvent(0, 5, 5);
      Object.defineProperty(press, "target", { value: new FakeElement(onField) });
      surface.dispatchEvent(press);
      assertEquals(press.defaultPrevented, prevented, `on a field: ${onField}`);
    }
    controller.close();
  } finally {
    if (hadElement) Reflect.set(globalThis, "Element", previous);
    else Reflect.deleteProperty(globalThis, "Element");
  }
});

Deno.test("edit controller: a press beside a short title is the title's, not the text's below", () => {
  const { controller } = setup([block({ id: "n1", kind: "note", title: "Plan", text: "Beta" })]);
  controller.enter({ item: "block", id: "n1" }, { entry: "end" });
  const link = controller.current()?.link;
  assert(link !== undefined);
  const caret: string[] = [];
  // A note's header: the title only as wide as its four letters, the text a full row below.
  const title = { left: 47, top: 17, right: 80, bottom: 41 };
  const text = { left: 1, top: 66, right: 319, bottom: 90 };
  link.attach(
    "title",
    fakeField("title", "Plan", title, caret),
    bodyField("note.titleLabel", ""),
  );
  link.attach("text", fakeField("text", "Beta", text, caret), bodyField("text.label", ""));
  caret.length = 0;
  const surface = fakeSurface();
  controller.surface(surface);
  surface.dispatchEvent(pressEvent(0, 300, 28));
  assertEquals(caret, ["focus title", "caret title 4"]);
  // Below the header, the text's row is nearer.
  surface.dispatchEvent(pressEvent(0, 300, 60));
  assertEquals(caret.slice(2), ["focus text", "caret text 4"]);
  controller.close();
});

Deno.test("edit controller: a lost connection says Not saved yet once, then Saved", async () => {
  const { controller, runs, fire, log, state } = setup();
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  controller.current()?.link.changed("text", typedUpdate("Pack", " kept"));
  fire();
  runs.shift()?.answer({ ok: false, code: "unreachable", message: "the core is restarting" });
  await Promise.resolve();
  assert(
    log.includes("say Not saved yet: this sticky is kept and is sent as soon as the board answers"),
  );
  // The edit ends while the board is away; the text is sent once it answers.
  controller.leave("escape");
  fire();
  state.seq = 1;
  runs.shift()?.answer({ ok: true, seq: 1 });
  await controller.settled();
  assertEquals(log.filter((line) => line.startsWith("say ")), [
    "say Not saved yet: this sticky is kept and is sent as soon as the board answers",
    "say Saved: this sticky reached the board",
  ]);
});

Deno.test("edit controller: the slash menu turns the block in the edit's group, after the typing (#489)", async () => {
  const { controller, runs, fire, log, state } = setup();
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  const open = controller.current();
  assert(open !== null);
  open.link.changed("text", typedUpdate("Pack", " a hat"));
  fire();
  open.link.convert("note");
  assertEquals([controller.phase, state.selection, log.at(-1)], ["idle", ["s1"], "end s1 convert"]);
  // The typing reaches the board first; the conversion waits for it and rides the same group.
  assertEquals(runs.map((run) => run.calls.map((call) => call.command)), [["board.text.insert"]]);
  runs.shift()?.answer({ ok: true, seq: 1 });
  await Promise.resolve();
  await Promise.resolve();
  const convert = runs.shift();
  assertEquals(convert?.group, open.session.id);
  assertEquals(convert?.calls, [
    { command: "board.block.convert", input: { ids: ["s1"], kind: "note" } },
  ]);
  convert?.answer({ ok: true, seq: 2 });
  await controller.settled();
  assertEquals(runs.length, 0, "nothing else is sent: no removal, no resize");
});

Deno.test("edit controller: a text block emptied by the slash menu is converted, never removed", async () => {
  const { controller, runs } = setup([block({ id: "t1", kind: "textBlock", text: "" })]);
  controller.enter({ item: "block", id: "t1" }, { entry: "end" });
  controller.current()?.link.convert("sticky");
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(runs.map((run) => run.calls.map((call) => call.command)), [["board.block.convert"]]);
  runs[0]?.answer({ ok: true, seq: 1 });
  await controller.settled();
});

Deno.test("edit controller: a conversion the board refuses is said, and the text stays", async () => {
  const { controller, runs, log } = setup();
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  controller.current()?.link.convert("textBlock");
  await Promise.resolve();
  await Promise.resolve();
  runs.shift()?.answer({ ok: false, code: "locked_block", message: "s1 is locked in place" });
  await controller.settled();
  assertEquals(log.at(-1), "say s1 is locked in place");
});

Deno.test("edit controller: text the board refuses is kept as a draft, and the conversion is not sent", async () => {
  const { controller, runs, log } = setup();
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  controller.current()?.link.changed("text", typedUpdate("Pack", " mine"));
  controller.current()?.link.convert("note");
  runs.shift()?.answer({ ok: false, code: "locked", message: "Agent 1 has s1 locked" });
  await controller.settled();
  assertEquals(runs.length, 0, "no conversion over text the board did not take");
  assertEquals(log.at(-1), "say Could not save this sticky; your text is kept");
});

Deno.test("edit controller: the slash menu shows while its edit is open, and a stale link cannot show it", () => {
  const { controller } = setup();
  controller.enter({ item: "block", id: "s1" }, { entry: "end" });
  const link = controller.current()?.link;
  assert(link !== undefined);
  const chosen: string[] = [];
  const menu = {
    anchor: { x: 1, y: 2, width: 3, height: 4 },
    choices: [{ kind: "note" as const, label: "Note", icon: "notepad-text" }],
    chosen: 0,
    choose: (kind: string) => void chosen.push(kind),
    dismiss: () => void chosen.push("dismissed"),
  };
  link.slashChanged(menu);
  assertEquals(controller.slash.current(), menu);
  // A click on a kind goes to the field; a word that is not a kind goes nowhere.
  controller.slash.choose("note");
  for (const word of PROTOTYPE_WORDS) controller.slash.choose(word);
  controller.slash.choose("frame");
  controller.slash.dismiss();
  assertEquals(chosen, ["note", "dismissed"]);
  link.slashChanged(null);
  assertEquals(controller.slash.current(), null);
  // Ending the edit takes an open menu away, and the ended edit's link cannot bring it back.
  link.slashChanged(menu);
  controller.leave("escape");
  assertEquals(controller.slash.current(), null);
  link.slashChanged(menu);
  link.convert("note");
  assertEquals(controller.slash.current(), null);
});
