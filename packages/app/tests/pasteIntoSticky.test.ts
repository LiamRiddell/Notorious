/**
 * @module
 * Tests for a paste onto a sticky just placed (#3921): the sticky waits selected and empty, and a
 * paste of text goes into its edit as typing does, instead of making a separate note. Through the
 * board controller: one empty sticky selected takes the paste into its edit and runs nothing on
 * the board; a locked or held sticky, a sticky with words, a deselected one, two selected, a
 * read-only board, copies of blocks, cells, addresses, diagram source and pictures keep what they
 * made before; and a plain paste with nothing selected is still a note.
 */
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { BoardScene, SceneBlock } from "@notorious/canvas";
import { isPlainTextPaste, pasteIntoWaitingBlock } from "../src/pasteIntoBlock.ts";
import { taskFrames } from "../src/eventFrames.ts";
import { BoardController } from "../src/boardController.ts";
import { Bridge } from "../src/bridge.ts";
import type { ClipboardData } from "../src/clipboardFormats.ts";
import type { BoardSnapshot } from "../src/types.ts";
import { fakeCore, settle } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A sticky at the origin, as the board sends it.
 */
function sticky(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    ...fields,
  };
}

/**
 * The board's first event, holding `blocks`.
 */
function snapshot(blocks: readonly SceneBlock[]): BoardSnapshot {
  return {
    board: BOARD,
    seq: 1,
    blocks,
    connectors: [],
    locks: [],
    presence: [],
    session: "s1",
    results: [],
  };
}

/**
 * A scene that keeps blocks and the selection and answers `held` for the blocks someone holds;
 * every other member does nothing.
 */
function fakeScene(held: ReadonlySet<string>): BoardScene {
  // The blocks and the selection are kept as the real scene keeps them; the rest do nothing.
  const blocks = new Map<string, SceneBlock>();
  let selection: readonly string[] = [];
  const kept = new Map<string, (values: readonly unknown[]) => unknown>([
    ["load", (values) => {
      const list: unknown = values[0];
      if (!Array.isArray(list)) return;
      for (const block of list) blocks.set(String(Reflect.get(Object(block), "id")), block);
    }],
    ["block", (values) => blocks.get(String(values[0]))],
    ["blocks", () => [...blocks.values()]],
    ["lockedBy", (values) => held.has(String(values[0])) ? "someone" : undefined],
    ["setSelection", (values) => {
      const ids: unknown = values[0];
      selection = Array.isArray(ids) ? ids.map(String) : [];
    }],
  ]);
  const scene = new Proxy({}, {
    get: (_target, property) => {
      if (property === "then") return undefined;
      if (property === "chat") return { showDifference: () => false };
      if (property === "selection") return selection;
      if (property === "connectorSelection") return [];
      if (property === "camera") return { x: 0, y: 0, zoom: 1 };
      if (property === "viewport") return { width: 800, height: 600 };
      if (property === "busy") return false;
      if (property === "lockedCount") return 0;
      const own = typeof property === "string" ? kept.get(property) : undefined;
      return (...values: unknown[]) => own?.(values);
    },
  });
  if (!isScene(scene)) throw new Error("the stand-in scene answers");
  return scene;
}

/**
 * Whether a stand-in answers the scene members the controller calls.
 */
function isScene(value: object): value is BoardScene {
  return ["load", "setSelection", "setReadOnly"].every((member) =>
    Reflect.get(value, member) !== undefined
  );
}

/**
 * Runs `run` with the page globals a board reads while it opens, put back after.
 */
async function withPage(run: () => Promise<void>): Promise<void> {
  // The globals a board reads while it opens, saved first and put back as they were after.
  const names = [
    "document",
    "getComputedStyle",
    "matchMedia",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ];
  const saved = names.map((name) =>
    [name, Object.hasOwn(globalThis, name), Reflect.get(globalThis, name)] as const
  );
  const set = (name: string, value: unknown) => Reflect.set(globalThis, name, value);
  set("document", { documentElement: {} });
  set("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  set("matchMedia", () => ({ addEventListener: () => {}, removeEventListener: () => {} }));
  set("requestAnimationFrame", () => 0);
  set("cancelAnimationFrame", () => {});
  try {
    await run();
  } finally {
    for (const [name, had, value] of saved) {
      if (had) set(name, value);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

/**
 * A stand-in for the board's element, 800 by 600.
 */
function hostElement(): HTMLElement {
  const box = { x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 };
  const host = {
    clientWidth: 800,
    clientHeight: 600,
    getBoundingClientRect: () => ({ ...box, toJSON: () => box }),
    focus: () => {},
  };
  const answers = (value: object): value is HTMLElement =>
    ["clientWidth", "getBoundingClientRect", "focus"].every((member) =>
      Reflect.get(value, member) !== undefined
    );
  if (!answers(host)) throw new Error("the stand-in element answers");
  return host;
}

/**
 * An open board holding `blocks`, whose core answers every write, with the commands the page
 * sent to it.
 */
async function openBoard(blocks: readonly SceneBlock[], held: readonly string[] = []) {
  // A core that answers every write and notes the commands it was sent, and a quiet chrome.
  const commands: string[] = [];
  const core = fakeCore({
    snapshot: () => Promise.resolve({ name: "board.snapshot", data: snapshot(blocks) }),
    answer: (_method, params) => {
      const sent: unknown = Reflect.get(Object(params), "commands");
      if (Array.isArray(sent)) {
        for (const call of sent) commands.push(String(Reflect.get(Object(call), "command")));
      }
      return Promise.resolve({ ok: true, seq: 2, created: ["p1"] });
    },
  });
  const bridge = new Bridge(core.bindings);
  const chrome = {
    tool: () => {},
    camera: () => {},
    selection: () => {},
    menu: () => {},
    message: () => {},
    peers: () => {},
    newerFormat: () => {},
  };
  const controller = new BoardController(
    BOARD,
    bridge,
    chrome,
    null,
    () => Promise.resolve(fakeScene(new Set(held))),
    taskFrames(),
  );
  await controller.open(hostElement());
  await settle(10);
  const done = () => {
    controller.close();
    bridge.stop();
  };
  return { controller, commands, done };
}

/**
 * A clipboard as the browser's paste event carries one.
 */
function clipboardOf(formats: Record<string, string>): ClipboardData {
  return {
    getData: (format) => Object.hasOwn(formats, format) ? formats[format] ?? "" : "",
    setData: () => {},
  };
}

/**
 * Pastes `formats` on the board and answers whether the board took the paste, after what it ran
 * has settled.
 */
async function pasted(
  board: Awaited<ReturnType<typeof openBoard>>,
  formats: Record<string, string>,
): Promise<boolean> {
  const taken = board.controller.clipboard.paste(clipboardOf(formats));
  await settle(10);
  return taken;
}

Deno.test("paste into a sticky: text pasted onto the empty sticky just placed goes into its edit, not a new note", async () => {
  await withPage(async () => {
    const board = await openBoard([sticky("a")]);
    board.controller.select(["a"]);
    assert(await pasted(board, { "text/plain": "Buy milk" }), "the board takes the paste");
    assertEquals(board.controller.edits.phase, "editing", "the sticky's edit is open");
    assertEquals(board.controller.edits.current()?.session.target.id, "a");
    assertEquals(board.commands, [], "no note was made");
    board.done();
  });
});

Deno.test("paste into a sticky: several lines and rich text go in too, never made a note", async () => {
  await withPage(async () => {
    const pastes: Record<string, string>[] = [
      { "text/plain": "one\ntwo\nthree" },
      { "text/plain": "one two", "text/html": "<p><b>one</b> two</p>" },
      { "text/plain": "\n  padded  \n" },
    ];
    for (const formats of pastes) {
      const board = await openBoard([sticky("a")]);
      board.controller.select(["a"]);
      assert(await pasted(board, formats));
      assertEquals(board.controller.edits.phase, "editing", JSON.stringify(formats));
      assertEquals(board.commands, []);
      board.done();
    }
  });
});

Deno.test("paste into a sticky: a second paste while the edit is open is left to its field", async () => {
  await withPage(async () => {
    const board = await openBoard([sticky("a")]);
    board.controller.select(["a"]);
    assert(await pasted(board, { "text/plain": "first" }));
    // The edit has the keyboard now: the board leaves the paste to the field, and makes no note.
    assertEquals(await pasted(board, { "text/plain": "second" }), false);
    assertEquals(board.commands, []);
    board.done();
  });
});

Deno.test("paste into a sticky: a sticky with words, deselected, or one of two keeps the paste a new note", async () => {
  await withPage(async () => {
    const full = await openBoard([sticky("a", { text: "Flights" })]);
    full.controller.select(["a"]);
    assert(await pasted(full, { "text/plain": "Hotels" }));
    assertEquals(full.controller.edits.phase, "idle", "words are never replaced by a paste");
    assertEquals(full.commands, ["board.clipboard.paste"]);
    full.done();
    const none = await openBoard([sticky("a")]);
    assert(await pasted(none, { "text/plain": "Hotels" }));
    assertEquals([none.controller.edits.phase, none.commands], ["idle", ["board.clipboard.paste"]]);
    none.done();
    const two = await openBoard([sticky("a"), sticky("b")]);
    two.controller.select(["a", "b"]);
    assert(await pasted(two, { "text/plain": "Hotels" }));
    assertEquals([two.controller.edits.phase, two.commands], ["idle", ["board.clipboard.paste"]]);
    two.done();
    // Placed, then another block chosen: the paste is not the sticky's.
    const other = await openBoard([sticky("a"), sticky("b", { text: "Other" })]);
    other.controller.select(["a"]);
    other.controller.select(["b"]);
    assert(await pasted(other, { "text/plain": "Hotels" }));
    assertEquals(other.controller.edits.phase, "idle");
    other.done();
  });
});

Deno.test("paste into a sticky: a locked sticky or one someone holds opens nothing and the paste is a note", async () => {
  await withPage(async () => {
    const locked = await openBoard([sticky("a", { locked: true })]);
    locked.controller.select(["a"]);
    assert(await pasted(locked, { "text/plain": "Hotels" }));
    assertEquals([locked.controller.edits.phase, locked.commands], [
      "idle",
      ["board.clipboard.paste"],
    ]);
    locked.done();
    const held = await openBoard([sticky("a")], ["a"]);
    held.controller.select(["a"]);
    assert(await pasted(held, { "text/plain": "Hotels" }));
    assertEquals([held.controller.edits.phase, held.commands], ["idle", ["board.clipboard.paste"]]);
    held.done();
  });
});

Deno.test("paste into a sticky: a read-only board opens no edit", async () => {
  await withPage(async () => {
    const board = await openBoard([sticky("a")]);
    board.controller.select(["a"]);
    board.controller.setReadOnly("folder_read_only", "Read-only");
    await pasted(board, { "text/plain": "Hotels" });
    assertEquals(board.controller.edits.phase, "idle");
    board.done();
  });
});

Deno.test("paste into a sticky: addresses, diagram source and cells keep what they make", async () => {
  await withPage(async () => {
    const kept: Record<string, string>[] = [
      { "text/plain": "https://example.com/page" },
      { "text/plain": "graph TD\n  A --> B\n  B --> C" },
      { "text/plain": "a\tb\nc\td" },
    ];
    for (const formats of kept) {
      const board = await openBoard([sticky("a")]);
      board.controller.select(["a"]);
      assert(await pasted(board, formats), JSON.stringify(formats));
      assertEquals(board.controller.edits.phase, "idle", JSON.stringify(formats));
      assertEquals(board.commands.length, 1, "the paste ran its own command");
      board.done();
    }
  });
});

Deno.test("paste into a sticky: nothing to paste, or hostile text, never opens an edit with nothing in it", async () => {
  await withPage(async () => {
    const board = await openBoard([sticky("a")]);
    board.controller.select(["a"]);
    const empties: Record<string, string>[] = [{}, { "text/plain": "" }, {
      "text/plain": " \n\t ",
    }];
    for (const formats of empties) {
      assertEquals(await pasted(board, formats), false, JSON.stringify(formats));
    }
    assertEquals(board.controller.edits.phase, "idle");
    // Script-shaped text and words that are prototype names are only text.
    for (const word of ["<script>alert(1)</script>", ...PROTOTYPE_WORDS]) {
      const other = await openBoard([sticky("a")]);
      other.controller.select(["a"]);
      assert(await pasted(other, { "text/plain": word }), word);
      assertEquals(other.controller.edits.phase, "editing", word);
      other.done();
    }
    board.done();
  });
});

Deno.test("paste into a block: only ordinary text counts; addresses, diagrams and nothing do not", () => {
  for (
    const text of [
      "Buy milk",
      "one\ntwo",
      "see https://example.com today",
      "<b>x</b>",
      "constructor",
    ]
  ) {
    assert(isPlainTextPaste(text), text);
  }
  for (
    const text of ["", "  \n\t", "https://example.com/page", "graph TD\n  A --> B\n  B --> C"]
  ) {
    assertEquals(isPlainTextPaste(text), false, JSON.stringify(text));
  }
});

Deno.test("paste into a block: the board's port is asked only for ordinary text, and its answer stands", () => {
  const asked: string[] = [];
  const takes = (answer: boolean) => (clipboard: { plain: string }) => {
    asked.push(clipboard.plain);
    return answer;
  };
  assertEquals(pasteIntoWaitingBlock(takes(true), { plain: "words", html: "" }), true);
  assertEquals(pasteIntoWaitingBlock(takes(false), { plain: "words", html: "" }), false);
  assertEquals(
    pasteIntoWaitingBlock(takes(true), { plain: "https://example.com", html: "" }),
    false,
  );
  assertEquals(pasteIntoWaitingBlock(undefined, { plain: "words", html: "" }), false);
  assertEquals(asked, ["words", "words"]);
});
