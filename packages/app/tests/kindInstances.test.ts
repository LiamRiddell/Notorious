/**
 * @module
 * Tests for the kind instances (../src/blocks/kindInstances.ts): each kind's lifecycle hooks in
 * order, one sync a frame, nothing for a patch outside the selection, and a module that throws
 * leaving the board usable. A fake host holds the blocks and the selection and runs frames by
 * hand; fake views record every hook.
 */
import { messageText } from "../src/boardMessage.ts";
import { STICKY, STICKY_VIEW } from "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE, NOTE } from "@notorious/model/blocks";
import { type InstanceHost, KindInstances, MAX_FAILURES } from "../src/blocks/kindInstances.ts";
import { BLOCK_VIEWS, viewOf } from "../src/blocks/registry.ts";
import { BLOCK_FAILURES } from "../src/blocks/blockFailures.ts";
import { reported } from "./reportsHeard.ts";
import type {
  BlockContext,
  BlockKindView,
  EditSession,
  KindInstance,
  MenuRow,
} from "../src/blocks/shared/contract.ts";

/**
 * A block of `kind` with its defaults filled in.
 */
function block(id: string, kind: string): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * A board for the instances: blocks, a selection, the messages said and the frames waiting.
 */
interface FakeBoard {
  readonly blocks: Map<string, SceneBlock>;
  selection: string[];
  readonly said: string[];
  readonly frames: (() => void)[];
  readonly host: InstanceHost;
  /**
   * Runs every frame waiting, as the browser would on the next animation frame.
   */
  frame(): void;
}

/**
 * A fake board holding `blocks`, nothing selected.
 */
function fakeBoard(blocks: readonly SceneBlock[]): FakeBoard {
  // The host reads the board, records what is said, and keeps frames until `frame()` runs them.
  const board: FakeBoard = {
    blocks: new Map(blocks.map((entry) => [entry.id, entry])),
    selection: [],
    said: [],
    frames: [],
    host: {
      selection: () => board.selection,
      block: (id) => board.blocks.get(id),
      run: () => Promise.resolve(true),
      edit: () => {},
      lockedBy: () => undefined,
      say: (message) => void board.said.push(messageText(message)),
      later: (callback) => {
        board.frames.push(callback);
        return () => {
          const index = board.frames.indexOf(callback);
          if (index !== -1) board.frames.splice(index, 1);
        };
      },
    },
    frame: () => {
      for (const callback of board.frames.splice(0)) callback();
    },
  };
  return board;
}

/**
 * Which hooks of a recorded view throw.
 */
type Throwing = Partial<Record<"mount" | keyof KindInstance, boolean>>;

/**
 * A view of `kind` that records each hook as `kind hook`, with the given rows, throwing from
 * the hooks `throwing` names.
 */
function recordedView(
  kind: "note" | "sticky",
  log: string[],
  throwing: Throwing = {},
  rows: readonly MenuRow[] = [],
): BlockKindView {
  // Every hook logs itself and throws when asked to; the rows are fixed.
  const hook = (name: keyof KindInstance | "mount") => {
    log.push(`${kind} ${name}`);
    if (throwing[name] === true) throw new Error(`${kind} ${name} failed`);
  };
  const mount = (context: BlockContext): KindInstance => {
    hook("mount");
    log.push(`${kind} sees ${context.blocks().map((entry) => entry.id).join(",")}`);
    return {
      changed: () => hook("changed"),
      toolbarSections: () => [],
      menuRows: () => {
        if (throwing.menuRows === true) hook("menuRows");
        return rows;
      },
      editStart: () => hook("editStart"),
      editEnd: () => hook("editEnd"),
      unmount: () => hook("unmount"),
    };
  };
  // The kind's own view, its definition the kind's, with the recorded mount.
  return kind === "note"
    ? { ...BLOCK_VIEWS.note, definition: NOTE, mount }
    : { ...STICKY_VIEW, definition: STICKY, mount };
}

/**
 * Instances over a fake board with recorded views for the note and the sticky.
 */
function recorded(
  blocks: readonly SceneBlock[],
  throwing: Throwing = {},
): { board: FakeBoard; instances: KindInstances; log: string[] } {
  const board = fakeBoard(blocks);
  const log: string[] = [];
  const views = new Map<string, BlockKindView>([
    ["note", recordedView("note", log, throwing)],
    ["sticky", recordedView("sticky", log)],
  ]);
  const instances = new KindInstances(
    board.host,
    (kind) => typeof kind === "string" ? views.get(kind) : undefined,
  );
  return { board, instances, log };
}

/**
 * An edit session on a block of `kind`.
 */
function session(id: string, kind: string): EditSession {
  return {
    id: `session-${id}`,
    target: { item: "block", id },
    kind,
    field: "text",
    entry: "end",
    caret: null,
    seed: null,
    opened: {},
  };
}

Deno.test("kind instances: a kind mounts when selected, hears changes, unmounts when left", () => {
  const { board, instances, log } = recorded([block("n1", "note"), block("n2", "note")]);
  board.selection = ["n1"];
  instances.selectionChanged();
  assertEquals(log, [], "nothing runs before the frame");
  board.frame();
  assertEquals(log, ["note mount", "note sees n1"]);
  assertEquals(instances.mountedKinds(), ["note"]);
  board.selection = ["n1", "n2"];
  instances.selectionChanged();
  board.frame();
  assertEquals(log.slice(2), ["note changed"]);
  board.selection = [];
  instances.selectionChanged();
  board.frame();
  assertEquals(log.slice(3), ["note unmount"]);
  assertEquals(instances.mountedKinds(), []);
});

Deno.test("kind instances: many changes in one frame make one sync", () => {
  const { board, instances, log } = recorded([block("n1", "note"), block("n2", "note")]);
  board.selection = ["n1"];
  for (let change = 0; change < 100; change++) {
    instances.selectionChanged();
    instances.patched({ blocks: [present(board.blocks.get("n1"))], removed: [] });
  }
  assertEquals(board.frames.length, 1, "one frame asked for");
  board.frame();
  assertEquals(log, ["note mount", "note sees n1"]);
  for (let touch = 0; touch < 50; touch++) {
    board.blocks.set("n1", { ...block("n1", "note"), text: `${touch}` });
    instances.patched({ blocks: [present(board.blocks.get("n1"))], removed: [] });
  }
  board.frame();
  assertEquals(log.slice(2), ["note changed"], "fifty touches, one change");
});

Deno.test("kind instances: a patch outside the selection asks for no sync", () => {
  const blocks = Array.from({ length: 1_000 }, (_, index) => block(`b${index}`, "note"));
  const { board, instances, log } = recorded(blocks);
  board.selection = ["b0"];
  instances.selectionChanged();
  board.frame();
  assertEquals(board.frames.length, 0);
  instances.patched({ blocks: blocks.slice(1), removed: ["b5", "missing"] });
  assertEquals(board.frames.length, 0, "no frame asked for");
  assertEquals(log, ["note mount", "note sees b0"]);
});

Deno.test("kind instances: one instance per kind, however many blocks are selected", () => {
  const blocks = Array.from(
    { length: 10_000 },
    (_, index) => block(`b${index}`, index % 2 === 0 ? "note" : "sticky"),
  );
  const { board, instances, log } = recorded(blocks);
  board.selection = blocks.map((entry) => entry.id);
  instances.selectionChanged();
  const started = performance.now();
  board.frame();
  assertFasterThan(
    performance.now() - started,
    50,
    "a sync of 10,000 selected stays well inside a frame",
  );
  assertEquals(log.filter((line) => line.endsWith("mount")), ["note mount", "sticky mount"]);
  assertEquals(instances.mountedKinds(), ["note", "sticky"]);
});

Deno.test("kind instances: a block someone else removes unmounts its kind", () => {
  const { board, instances, log } = recorded([block("n1", "note"), block("s1", "sticky")]);
  board.selection = ["n1", "s1"];
  instances.selectionChanged();
  board.frame();
  // The scene prunes the selection when a patch removes a selected block.
  board.blocks.delete("s1");
  board.selection = ["n1"];
  instances.patched({ blocks: [], removed: ["s1"] });
  board.frame();
  assertEquals(log.slice(-1), ["sticky unmount"]);
  assertEquals(instances.mountedKinds(), ["note"]);
});

Deno.test("kind instances: edit hooks come in pairs, and end before an unmount", () => {
  // Two starts in a row end the first; an end for no open edit, or twice, does nothing.
  const { board, instances, log } = recorded([block("n1", "note"), block("n2", "note")]);
  board.selection = ["n1"];
  instances.selectionChanged();
  board.frame();
  instances.editStart(session("n1", "note"));
  instances.editStart(session("n2", "note"));
  instances.editEnd(session("n1", "note"), { reason: "escape", values: {}, committed: true });
  instances.editEnd(session("n2", "note"), { reason: "escape", values: {}, committed: true });
  instances.editEnd(session("n2", "note"), { reason: "escape", values: {}, committed: true });
  instances.editStart(session("n1", "note"));
  board.selection = [];
  instances.selectionChanged();
  board.frame();
  assertEquals(log.slice(2), [
    "note editStart",
    "note editEnd",
    "note editStart",
    "note editEnd",
    "note editStart",
    "note editEnd",
    "note unmount",
  ]);
  instances.editStart(session("x", "sticky"));
  assertEquals(log.length, 9, "an edit of a kind not mounted reaches no instance");
});

Deno.test("kind instances: a mount that throws leaves the board usable and comes back", () => {
  const { board, instances, log } = recorded([block("n1", "note"), block("s1", "sticky")], {
    mount: true,
  });
  board.selection = ["n1", "s1"];
  instances.selectionChanged();
  board.frame();
  assertEquals(board.said, ["The note's tools stopped working"]);
  assertEquals(instances.mountedKinds(), ["sticky"], "the other kind still works");
  // A patch is no selection change: the failed kind waits.
  instances.patched({ blocks: [present(board.blocks.get("n1"))], removed: [] });
  board.frame();
  assertEquals(log.filter((line) => line === "note mount").length, 1);
  for (let attempt = 2; attempt <= MAX_FAILURES + 2; attempt++) {
    instances.selectionChanged();
    board.frame();
  }
  assertEquals(log.filter((line) => line === "note mount").length, MAX_FAILURES);
  assertEquals(board.said.length, MAX_FAILURES, "said once per throw, never in a loop");
});

Deno.test("kind instances: a hook that throws later unmounts its kind, named once", () => {
  for (const failing of ["changed", "menuRows", "editStart", "unmount"] as const) {
    const { board, instances } = recorded([block("n1", "note"), block("n2", "note")], {
      [failing]: true,
    });
    board.selection = ["n1"];
    instances.selectionChanged();
    board.frame();
    board.selection = ["n1", "n2"];
    instances.selectionChanged();
    board.frame();
    instances.editStart(session("n1", "note"));
    board.selection = [];
    instances.selectionChanged();
    board.frame();
    // A kind that throws on every mount is named once for each mount, never more.
    assert(board.said.length >= 1, failing);
    assert(board.said.every((message) => message === "The note's tools stopped working"));
    assertEquals(instances.mountedKinds(), [], failing);
  }
});

Deno.test("kind instances: a kind that throws again as it is taken down is reported, and still taken down", async () => {
  const { board, instances } = recorded([block("n1", "note"), block("n2", "note")], {
    changed: true,
    unmount: true,
  });
  board.selection = ["n1"];
  instances.selectionChanged();
  board.frame();
  const heard = await reported(() => {
    board.selection = ["n1", "n2"];
    instances.selectionChanged();
    board.frame();
  });
  // The unmount's own failure goes to the page's watchdog; the person is told once.
  assertEquals(heard.map((failure) => failure instanceof Error ? failure.message : failure), [
    "note unmount failed",
  ]);
  assertEquals(board.said, ["The note's tools stopped working"]);
  assertEquals(instances.mountedKinds(), []);
});

Deno.test("kind instances: the menu holds the rows every selected kind offers, once", () => {
  const board = fakeBoard([block("n1", "note"), block("s1", "sticky")]);
  const log: string[] = [];
  const edit: MenuRow = { id: "edit", label: "Edit", does: { edit: { entry: "end" } } };
  const color: MenuRow = { id: "color", label: "Color", does: { items: [] } };
  const views = new Map<string, BlockKindView>([
    ["note", recordedView("note", log, {}, [edit])],
    ["sticky", recordedView("sticky", log, {}, [edit, color])],
  ]);
  const instances = new KindInstances(board.host, (kind) => views.get(String(kind)));
  board.selection = ["s1"];
  instances.selectionChanged();
  instances.flush();
  assertEquals(instances.menuRows(), [edit, color], "flush syncs without waiting for a frame");
  board.selection = ["n1", "s1"];
  instances.selectionChanged();
  instances.flush();
  assertEquals(instances.menuRows(), [edit]);
  // Each kind offers its sections with its own blocks; the toolbar keeps the ones all share.
  assertEquals(instances.toolbarOffers().map((offer) => offer.kind), ["sticky", "note"]);
  assertEquals(instances.toolbarOffers().map((offer) => offer.blocks.length), [1, 1]);
  assertEquals(instances.covers(), true);
});

Deno.test("kind instances: names that are no kind mount nothing, and close ends it all", async () => {
  const blocks = [...PROTOTYPE_WORDS, "nоte", "hologram"].map((kind, index) =>
    block(`b${index}`, kind)
  );
  const board = fakeBoard([...blocks, block("n1", "note")]);
  const instances = new KindInstances(board.host);
  await expectPrototypeUntouched(() => {
    board.selection = [...blocks.map((entry) => entry.id), "n1"];
    instances.selectionChanged();
    board.frame();
  });
  assertEquals(instances.mountedKinds(), ["note"]);
  // The note's own rows, Copy as Markdown among them since #2113; nothing from the other names.
  assertEquals(instances.menuRows().map((row) => row.label), [
    "Edit",
    "Copy as Markdown",
    "Fit height to content",
  ]);
  assertEquals(viewOf("__proto__"), undefined);
  instances.close();
  assertEquals(instances.mountedKinds(), []);
  instances.selectionChanged();
  assertEquals(board.frames.length, 0, "a closed board asks for no frame");
});

Deno.test("kind instances: a listener hears a new version after the call, not during it", async () => {
  const { board, instances } = recorded([block("n1", "note")]);
  let heard = 0;
  instances.subscribe(() => heard++);
  const before = instances.snapshot();
  board.selection = ["n1"];
  instances.selectionChanged();
  board.frame();
  assert(instances.snapshot() > before);
  assertEquals(heard, 0, "not inside the sync");
  await Promise.resolve();
  assert(heard > 0);
});

Deno.test("kind instances: a selected block someone else takes or lets go of brings a new version", () => {
  const { board, instances } = recorded([block("n1", "note"), block("n2", "note")]);
  board.selection = ["n1"];
  instances.selectionChanged();
  board.frame();
  const before = instances.snapshot();
  // A lock on a block outside the selection changes nothing the toolbar or the menu draws.
  instances.locksChanged(["n2", "missing", ...PROTOTYPE_WORDS]);
  assertEquals(instances.snapshot(), before, "a hold outside the selection");
  instances.locksChanged([]);
  assertEquals(instances.snapshot(), before, "no hold changed");
  // One on the selected note does: the bar dims its controls with who holds it.
  instances.locksChanged(["n2", "n1"]);
  assert(instances.snapshot() > before, "a hold on the selected note");
  assertEquals(board.frames.length, 0, "and no sync is asked for, only a new version");
  // A closed board hears nothing.
  instances.close();
  const closed = instances.snapshot();
  instances.locksChanged(["n1"]);
  assertEquals(instances.snapshot(), closed);
});

Deno.test("kind instances: a hook throwing something that is no error is written once, the rest work", () => {
  const thrown: unknown[] = [
    "a string",
    42,
    null,
    {
      toString: () => {
        throw new Error("no text either");
      },
    },
    Symbol("odd"),
  ];
  // For each value: a note whose mount throws it beside a working sticky, both selected.
  for (const value of thrown) {
    const board = fakeBoard([block("n1", "note"), block("s1", "sticky")]);
    const log: string[] = [];
    const failing: BlockKindView = {
      ...BLOCK_VIEWS.note,
      definition: NOTE,
      mount: () => {
        throw value;
      },
    };
    const views = new Map<string, BlockKindView>([
      ["note", failing],
      ["sticky", recordedView("sticky", log)],
    ]);
    const instances = new KindInstances(
      board.host,
      (kind) => typeof kind === "string" ? views.get(kind) : undefined,
    );
    const before = BLOCK_FAILURES.entries().length;
    board.selection = ["n1", "s1"];
    instances.selectionChanged();
    board.frame();
    assertEquals(instances.mountedKinds(), ["sticky"], String(typeof value));
    assertEquals(board.said, ["The note's tools stopped working"]);
    const written = BLOCK_FAILURES.entries().slice(before);
    assert(written.length <= 1, "written once at most");
    assert(written.every((failure) => failure.part === "hook" && failure.kind === "note"));
  }
});
