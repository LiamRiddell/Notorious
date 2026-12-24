/**
 * @module
 * The open board read-only (#237, ADR-0109): writes are refused before they reach the core and
 * said once, a press on a checklist box among them (#3999), undo and redo and edits are refused,
 * the menus keep only the rows that read, the scene is told, writable again sends edits at once,
 * and a board from a newer Notorious opens read-only instead of failing. A box pressed on a block
 * locked in place selects the block, so the key the refusal names unlocks that one.
 */
import { type BoardMessage, messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BoardScene, SceneBlock } from "@notorious/canvas";
import { ownField } from "@notorious/validation";
import { present } from "#test-kit";
import { taskFrames } from "../src/eventFrames.ts";
import { CardActionsContext } from "../src/blocks/shared/cardActions.ts";
import { type CheckLine, useCheckLine } from "../src/blocks/shared/checkLine.ts";
import { BoardController } from "../src/boardController.ts";
import { boardPort } from "../src/boardPort.ts";
import { useCardActions } from "../src/boardScreen/boardScreenHooks.tsx";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { Bridge } from "../src/bridge.ts";
import { currentPlatform } from "../src/keyboard/keyPress.ts";
import { lockedRefusalText } from "../src/lockSelection.ts";
import type { BoardSnapshot } from "../src/types.ts";
import { fakeCore, settle } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A note at the origin, as the board sends it.
 */
function note(id: string): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 180,
    title: id,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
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
 * A scene that keeps blocks and the selection, and records every other call by name.
 */
function fakeScene(calls: string[]): BoardScene {
  // The blocks and the selection, kept as the real scene keeps them; every other member is a
  // recorded call.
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
    ["setSelection", (values) => {
      const ids: unknown = values[0];
      selection = Array.isArray(ids) ? ids.map(String) : [];
    }],
  ]);
  const scene = new Proxy({}, {
    get: (_target, property) => {
      if (property === "then") return undefined;
      // The chat seams the controller follows: it shows the preview difference and takes it away.
      if (property === "chat") return { showDifference: () => false };
      if (property === "selection") return selection;
      if (property === "connectorSelection") return [];
      if (property === "camera") return { x: 0, y: 0, zoom: 1 };
      if (property === "viewport") return { width: 800, height: 600 };
      if (property === "busy") return false;
      if (property === "lockedCount") return 0;
      const own = typeof property === "string" ? kept.get(property) : undefined;
      return (...values: unknown[]) => {
        calls.push(`${String(property)}${values.length === 1 ? ` ${String(values[0])}` : ""}`);
        return own?.(values);
      };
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
 * An open board holding `blocks`, one note when left out, whose core answers every write with
 * `writes`, with what reaches the person and the scene, and the methods the page sent.
 */
async function openBoard(
  refuse?: Error,
  writes: (params: unknown) => object = () => ({ ok: true, seq: 2 }),
  blocks: readonly SceneBlock[] = [note("a")],
) {
  // What reaches the scene, the person and the core, and a core that answers every write.
  const calls: string[] = [];
  const said: string[] = [];
  const sent: string[] = [];
  const told: string[] = [];
  const core = fakeCore({
    snapshot: () => {
      if (refuse !== undefined) return Promise.reject(refuse);
      return Promise.resolve({ name: "board.snapshot", data: snapshot(blocks) });
    },
    answer: (method, params) => {
      sent.push(method);
      return Promise.resolve(writes(params));
    },
  });
  const bridge = new Bridge(core.bindings);
  const chrome = {
    tool: () => {},
    camera: () => {},
    selection: () => {},
    menu: () => {},
    message: (text: BoardMessage | null) =>
      void (text === null ? null : said.push(messageText(text))),
    peers: () => {},
    newerFormat: () => void told.push("newer"),
  };
  const controller = new BoardController(
    BOARD,
    bridge,
    chrome,
    null,
    () => Promise.resolve(fakeScene(calls)),
    taskFrames(),
  );
  await controller.open(hostElement());
  await settle(10);
  const done = () => {
    controller.close();
    bridge.stop();
  };
  return { controller, bridge, calls, said, sent, told, done };
}

const MOVE = { command: "board.block.move", input: { id: "a", x: 10, y: 0 } } as const;

Deno.test("read-only board: a write is refused before the core, said once, and goes through when writable", async () => {
  await withPage(async () => {
    const board = await openBoard();
    board.controller.setReadOnly("folder_read_only", "Read-only: Notorious can't write to Trip");
    assert(board.calls.includes("setReadOnly true"), "the scene is told");
    assertEquals(board.controller.readOnly, "folder_read_only");
    assertEquals(await board.controller.run([MOVE]), false);
    assertEquals(await board.controller.run([MOVE]), false);
    assertEquals(board.sent.filter((method) => method === "board.run"), []);
    assertEquals(board.said, ["Read-only: Notorious can't write to Trip"], "said once");
    // Reading the selection still runs.
    const select = { command: "board.selection.set", input: { ids: ["a"] } } as const;
    assertEquals(await board.controller.run([select]), true);
    // Undo and redo are refused too, and so is an edit.
    await board.controller.history("undo");
    assertEquals(board.sent.filter((method) => method === "board.history"), []);
    assertEquals(board.controller.edit("a"), false);
    assertEquals(board.controller.typeInto("x"), false);
    // Writable again: the edit goes to the core at once.
    board.controller.setReadOnly(null);
    assert(board.calls.includes("setReadOnly false"));
    assertEquals(await board.controller.run([MOVE]), true);
    // The selection run and this one: both reached the core.
    assertEquals(board.sent.filter((method) => method === "board.run").length, 2);
    board.done();
  });
});

/**
 * What a press on a box of block `block` runs, drawn as a card on the board's screen is: the press
 * handler goes through the card's actions the screen gives it and the page's own runner of commands.
 * `focused` hears the board being given the keyboard.
 */
function boxPress(
  { controller, bridge }: Pick<Awaited<ReturnType<typeof openBoard>>, "controller" | "bridge">,
  block: Pick<SceneBlock, "id" | "locked">,
  focused: () => void = () => {},
): CheckLine {
  const commands = new PageCommands(boardPort(controller));
  const presses: CheckLine[] = [];
  const Card = () => {
    presses.push(useCheckLine(block));
    return null;
  };
  const surface = { current: { focus: focused } };
  const Screen = () => {
    const actions = useCardActions(commands, bridge, surface);
    return createElement(CardActionsContext.Provider, { value: actions }, createElement(Card));
  };
  renderToStaticMarkup(createElement(Screen));
  return present(presses[0], "the box's press");
}

Deno.test("read-only board: a box pressed in an earlier version ticks nothing on the board and says why", async () => {
  await withPage(async () => {
    const board = await openBoard();
    const press = boxPress(board, note("a"));
    board.controller.setReadOnly("viewing_past", "Read-only: you are viewing an earlier version");
    press(1);
    await settle(5);
    assertEquals(board.sent.filter((method) => method === "board.run"), []);
    assertEquals(board.said, ["Read-only: you are viewing an earlier version"]);
    // Back to now, the same press reaches the board.
    board.controller.setReadOnly(null);
    press(1);
    await settle(5);
    assertEquals(board.sent.filter((method) => method === "board.run").length, 1);
    board.done();
  });
});

Deno.test("read-only board: a box the board refuses to tick says the board's reason", async () => {
  await withPage(async () => {
    const refused = { ok: false, code: "bad_block", message: "line 9 is not a checklist line" };
    const board = await openBoard(undefined, () => refused);
    boxPress(board, note("a"))(9);
    await settle(5);
    assertEquals(board.said.length, 1);
    board.done();
  });
});

Deno.test("locked block: a pressed box selects it alone, and the key it names unlocks it and nothing else", async () => {
  await withPage(async () => {
    const ana: SceneBlock["lockedBy"] = { kind: "person", name: "Ana" };
    const locked = { ...note("list"), locked: true, lockedBy: ana };
    const message = "Locked by Ana. Unlock block list to change it (edit 1)";
    const runs: unknown[] = [];
    const board = await openBoard(
      undefined,
      (params) => {
        // Anything else the page tells the core (where the pointer is) runs no command.
        const commands = ownField(params, "commands");
        const [call] = Array.isArray(commands) ? commands : [];
        if (call !== undefined) runs.push(call);
        return ownField(call, "command") === "board.text.check"
          ? { ok: false, code: "locked_block", message }
          : { ok: true, seq: 2 };
      },
      [note("other"), locked],
    );
    // With another block selected, as in the middle of other work, and then with nothing selected.
    for (const before of [["other"], ["list", "other"], []]) {
      runs.length = 0;
      let focused = 0;
      board.controller.select(before);
      boxPress(board, locked, () => focused++)(1);
      await settle(5);
      assertEquals(board.controller.selection, ["list"]);
      assertEquals(focused, 1, "a field with the keyboard would keep the key from the board");
      assertEquals(board.said.at(-1), lockedRefusalText(message, currentPlatform()));
      await board.controller.toggleLock();
      assertEquals(runs, [
        { command: "board.text.check", input: { id: "list", line: 1 } },
        { command: "board.block.unlock", input: { ids: ["list"] } },
      ]);
    }
    board.done();
  });
});

Deno.test("free block: a pressed box ticks its line and leaves the selection as it was", async () => {
  await withPage(async () => {
    const board = await openBoard(undefined, undefined, [note("other"), note("list")]);
    let focused = 0;
    board.controller.select(["other"]);
    boxPress(board, note("list"), () => focused++)(0);
    await settle(5);
    assertEquals(board.controller.selection, ["other"]);
    assertEquals(focused, 0, "the keyboard stays where it was too");
    assertEquals(board.sent.filter((method) => method === "board.run").length, 1);
    assertEquals(board.said, []);
    board.done();
  });
});

Deno.test("read-only board: a new spell, or a new reason, says its line again", async () => {
  await withPage(async () => {
    const board = await openBoard();
    board.controller.setReadOnly("vault_moved", "moved");
    await board.controller.run([MOVE]);
    board.controller.setReadOnly("folder_read_only", "denied");
    await board.controller.run([MOVE]);
    board.controller.setReadOnly(null);
    board.controller.setReadOnly("vault_moved", "moved");
    await board.controller.run([MOVE]);
    // The same reason told again changes nothing and says nothing more.
    board.controller.setReadOnly("vault_moved", "moved");
    await board.controller.run([MOVE]);
    assertEquals(board.said, ["moved", "denied", "moved"]);
    board.done();
  });
});

Deno.test("read-only board: the menus keep only the rows that read", async () => {
  await withPage(async () => {
    const board = await openBoard();
    board.controller.select(["a"]);
    const writable = board.controller.menuForSelection().sections.flat().map((row) => row.id);
    assert(writable.includes("delete") && writable.includes("copy"));
    board.controller.setReadOnly("core_disconnected", "stopped");
    const rows = board.controller.menuForSelection().sections.flat().map((row) => row.id);
    assert(rows.includes("copy") && rows.includes("copy-image"), rows.join());
    assert(!rows.includes("delete") && !rows.includes("cut") && !rows.includes("duplicate"));
    const boardRows = board.controller.menuForBoard({ x: 0, y: 0 }).flat().map((row) => row.id);
    assert(boardRows.includes("fit") && boardRows.includes("export"), boardRows.join());
    assert(
      !boardRows.includes("paste") && !boardRows.includes("add") && !boardRows.includes("import"),
    );
    board.done();
  });
});

Deno.test("read-only board: a board from a newer Notorious tells the chrome, not a failure", async () => {
  await withPage(async () => {
    const newer = Object.assign(new Error("this board uses schema 99"), {
      problem: "newer_format",
    });
    const board = await openBoard(newer);
    assertEquals(board.told, ["newer"]);
    assertEquals(board.said, []);
    board.done();
  });
});

const UPDATED =
  "This board was updated by a newer version of Notorious. Update the app to edit it.";

Deno.test("read-only board: one that turns newer under a gesture in flight is drawn back, then holds read-only, undo included", async () => {
  await withPage(async () => {
    // The core has learned the board is newer; the page has not heard yet, so the drag's commit
    // goes out and comes back refused with the fixed words.
    const refused = { ok: false, code: "not_allowed", message: UPDATED };
    const board = await openBoard(undefined, () => refused);
    assertEquals(await board.controller.run([MOVE]), false);
    assertEquals(board.said, [UPDATED]);
    assert(board.calls.includes("clearPending"), "what was drawn ahead of the commit is put back");
    // The vault's health then names the board: the page goes read-only mid-gesture.
    board.controller.setReadOnly("newer_format", UPDATED);
    assert(board.calls.includes("cancelGesture"), "the gesture ends with nothing committed");
    assert(board.calls.includes("setReadOnly true"));
    assertEquals(board.controller.readOnly, "newer_format");
    assertEquals(await board.controller.run([MOVE]), false);
    await board.controller.history("undo");
    await board.controller.history("redo");
    assertEquals(
      board.sent.filter((method) => method === "board.run" || method === "board.history"),
      ["board.run"],
      "only the first commit, sent before the page knew, ever reached the core",
    );
    assertEquals(board.said, [UPDATED, UPDATED], "and the refusal is said once more, not per try");
    board.done();
  });
});

Deno.test("read-only board: a board that is writable again takes edits at once, with no reload", async () => {
  await withPage(async () => {
    const board = await openBoard();
    board.controller.setReadOnly("newer_format", UPDATED);
    assertEquals(await board.controller.run([MOVE]), false);
    board.controller.setReadOnly(null);
    assertEquals(board.controller.readOnly, null);
    assertEquals(await board.controller.run([MOVE]), true);
    assertEquals(board.sent.filter((method) => method === "board.run").length, 1);
    board.done();
  });
});
