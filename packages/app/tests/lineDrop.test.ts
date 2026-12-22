/**
 * @module
 * A line dropped on the empty board (#118): the kinds the picker lists, the side the new block
 * faces back along the line with, the commands a choice and a dismissal run (each runnable as the
 * registry reads it), and the picker settling each drop once, with the start block gone, a run
 * refused and hostile ids.
 */
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import { createRegistry } from "@notorious/commands";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import type { CommandCall } from "../src/edits.ts";
import {
  allDropKinds,
  dropEntries,
  dropKinds,
  droppedBlockCalls,
  facingSide,
  freeLineCalls,
  LineDropPicker,
  START_GONE,
} from "#connectors-page";
import type { LineDrop, LineDropHost } from "../src/plugins/linesPart.ts";

const registry = createRegistry();

/**
 * Checks each call names an edit command and its input reads as that command reads it.
 */
function assertRunnable(calls: readonly CommandCall[]): void {
  for (const call of calls) {
    const command = registry.edit(call.command);
    assert(command !== undefined, `${call.command} is not an edit command`);
    command.input.read(call.input, "input");
  }
}

/**
 * A sticky at 0,0, 200 by 160, yellow.
 */
const STICKY: SceneBlock = {
  id: "s1",
  kind: "sticky",
  x: 0,
  y: 0,
  w: 200,
  h: 160,
  title: "",
  text: "Plan",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: { ...NO_STYLE, fill: "yellow" },
};

/**
 * A line from the sticky's bottom side dropped 300 units below it.
 */
const DOWN: LineDrop = { from: "s1", fromAnchor: "bottom", point: { x: 100, y: 460 } };

/**
 * The input of the call at `index`, as a record.
 */
function inputOf(calls: readonly CommandCall[], index: number): Record<string, unknown> {
  const input = calls[index]?.input;
  assert(typeof input === "object" && input !== null);
  return { ...input };
}

Deno.test("line drop: the picker lists the start block's kind first, then the rest in order", () => {
  // The cards with an add tool of their own, in the board's order; never a frame or a board link.
  // A shape is offered on a page composed with the shapes plugin, read when the picker opens.
  assertEquals(allDropKinds(), ["note", "sticky", "textBlock"]);
  assertEquals(dropKinds("sticky"), ["sticky", "note", "textBlock"]);
  assertEquals(dropKinds("note"), ["note", "sticky", "textBlock"]);
  assertEquals(dropKinds("textBlock"), ["textBlock", "note", "sticky"]);
  // A frame, a board link, a stamp, no kind or a hostile one lists the kinds in their own order.
  for (
    const kind of ["frame", "boardLink", "stamp", "mermaid", undefined, "", ...PROTOTYPE_WORDS]
  ) {
    assertEquals(dropKinds(kind), allDropKinds(), String(kind));
  }
  const chosen: string[] = [];
  const entries = dropEntries(dropKinds("sticky"), (kind) => chosen.push(kind));
  assertEquals(entries.map((entry) => entry.label), ["Sticky", "Note", "Text block"]);
  entries[1]?.run?.();
  assertEquals(chosen, ["note"]);
});

Deno.test("line drop: the new block faces back along the line by its nearest side", () => {
  const origin = { x: 0, y: 0 };
  assertEquals(facingSide(origin, { x: 0, y: 100 }), "top");
  assertEquals(facingSide(origin, { x: 0, y: -100 }), "bottom");
  assertEquals(facingSide(origin, { x: 100, y: 0 }), "left");
  assertEquals(facingSide(origin, { x: -100, y: 0 }), "right");
  // Mostly down with a little across is down; a tie goes to the sides.
  assertEquals(facingSide(origin, { x: 40, y: 100 }), "top");
  assertEquals(facingSide(origin, { x: 100, y: 100 }), "left");
  assertEquals(facingSide(origin, origin), "left");
});

Deno.test("line drop: a choice adds the block on the drop point and the connector, one change", () => {
  const made = droppedBlockCalls(DOWN, "sticky", STICKY, [STICKY], {
    block: "b2",
    connector: "c2",
  });
  assertEquals(made.calls.map((call) => call.command), ["board.block.add", "board.connector.add"]);
  assertRunnable(made.calls);
  const block = inputOf(made.calls, 0)["block"];
  assert(typeof block === "object" && block !== null);
  // The size and color of the start block, its top side's middle on the drop point.
  assertEquals(
    [
      Reflect.get(block, "id"),
      Reflect.get(block, "x"),
      Reflect.get(block, "y"),
      Reflect.get(block, "w"),
      Reflect.get(block, "h"),
      Reflect.get(block, "style"),
    ],
    ["b2", 0, 460, 200, 160, { fill: "yellow" }],
  );
  assertEquals(inputOf(made.calls, 1), {
    id: "c2",
    from: "s1",
    to: "b2",
    fromAnchor: "bottom",
    toAnchor: "top",
  });
  // A note takes the width, and the sticky's color, which is one of the board's.
  const note = droppedBlockCalls(DOWN, "note", STICKY, [STICKY], {
    block: "b3",
    connector: "c3",
  });
  assertRunnable(note.calls);
  const noted = inputOf(note.calls, 0)["block"];
  assert(typeof noted === "object" && noted !== null);
  assertEquals([Reflect.get(noted, "w"), Reflect.get(noted, "style")], [200, { fill: "yellow" }]);
  // A text block keeps its own size, its width following its text.
  const text = droppedBlockCalls(DOWN, "textBlock", STICKY, [STICKY], {
    block: "b4",
    connector: "c4",
  });
  assertRunnable(text.calls);
  const texted = inputOf(text.calls, 0)["block"];
  assert(typeof texted === "object" && texted !== null);
  assert(Reflect.get(texted, "w") !== 200, "a text block at its own width");
  // An `auto` start leaves from the block's middle: dropped to the right, the left side faces it.
  const right = droppedBlockCalls(
    { from: "s1", fromAnchor: "auto", point: { x: 500, y: 90 } },
    "note",
    STICKY,
    [STICKY],
    { block: "b5", connector: "c5" },
  );
  const line = inputOf(right.calls, 1);
  assertEquals([line["fromAnchor"], line["toAnchor"]], [undefined, "left"]);
});

Deno.test("hostile: a kind that is none adds nothing, and points that are no number are refused", () => {
  for (const kind of PROTOTYPE_WORDS) {
    const made = Reflect.apply(droppedBlockCalls, undefined, [
      DOWN,
      kind,
      STICKY,
      [STICKY],
      { block: "b2", connector: "c2" },
    ]);
    assertEquals(made.calls, [], kind);
  }
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    const drop = { ...DOWN, point: { x: value, y: 0 } };
    const made = droppedBlockCalls(drop, "sticky", STICKY, [STICKY], {
      block: "b",
      connector: "c",
    });
    const free = freeLineCalls(drop, "c");
    // The block's place and the free end are what is no number; the run is refused whole.
    for (const call of [made.calls[0], free[0]].flatMap((one) => one === undefined ? [] : [one])) {
      const command = registry.edit(call.command);
      let refused = false;
      try {
        command?.input.read(call.input, "input");
      } catch {
        refused = true;
      }
      assert(refused, `${call.command} with ${value}`);
    }
  }
});

Deno.test("line drop: a dismissal keeps the line with a free end where it was dropped", () => {
  const calls = freeLineCalls(DOWN, "c9");
  assertRunnable(calls);
  assertEquals(inputOf(calls, 0), {
    id: "c9",
    from: "s1",
    to: { x: 100, y: 460 },
    fromAnchor: "bottom",
  });
});

/**
 * A picker over a fake host: the board holds `blocks`, a run answers `runs`, and what the
 * picker asks of the host is logged.
 */
function pickerOn(blocks: readonly SceneBlock[], runs = true) {
  const log: string[] = [];
  let next = 0;
  const host: LineDropHost = {
    block: (id) => blocks.find((block) => block.id === id),
    blocks: () => blocks,
    run: (calls) => {
      log.push(`run ${calls.map((call) => call.command).join(",")}`);
      return Promise.resolve(runs);
    },
    endDroppedLine: () => log.push("end"),
    select: (ids) => log.push(`select ${ids.join(",")}`),
    selectConnectors: (ids) => log.push(`lines ${ids.join(",")}`),
    editAdded: (id, kind) => log.push(`edit ${id} ${kind}`),
    say: (message) => log.push(`say ${message}`),
    focusBoard: () => log.push("focus"),
    pick: (at) => log.push(`pick ${at.x},${at.y}`),
    newId: (letter) => `${letter}${next++}`,
  };
  return { picker: new LineDropPicker(host), log };
}

Deno.test("line drop: a choice adds, selects and opens the block; the picker's close then does nothing", async () => {
  const { picker, log } = pickerOn([STICKY]);
  picker.dropped(DOWN, { x: 640, y: 400 });
  assertEquals(picker.entries(DOWN).map((entry) => entry.label)[0], "Sticky");
  await picker.choose(DOWN, "sticky");
  await picker.closed(DOWN);
  assertEquals(log, [
    "pick 640,400",
    "run board.block.add,board.connector.add",
    "end",
    "select b0",
    "edit b0 sticky",
  ]);
});

Deno.test("line drop: a dismissal keeps a free line, selected alone, with the keyboard on the board", async () => {
  const { picker, log } = pickerOn([STICKY]);
  picker.dropped(DOWN, { x: 1, y: 2 });
  await picker.closed(DOWN);
  // A choice after the close, or a second close, does nothing.
  await picker.choose(DOWN, "sticky");
  await picker.closed(DOWN);
  assertEquals(log, ["pick 1,2", "run board.connector.add", "end", "focus", "select ", "lines c0"]);
});

Deno.test("line drop: the start block gone meanwhile adds nothing and says so", async () => {
  const { picker, log } = pickerOn([]);
  picker.dropped(DOWN, { x: 1, y: 2 });
  await picker.choose(DOWN, "sticky");
  assertEquals(log, ["pick 1,2", "end", `say ${START_GONE}`]);
});

Deno.test("line drop: a run refused (an id taken, the block gone) selects and opens nothing", async () => {
  const { picker, log } = pickerOn([STICKY], false);
  picker.dropped(DOWN, { x: 1, y: 2 });
  await picker.choose(DOWN, "note");
  const dismissed = pickerOn([STICKY], false);
  dismissed.picker.dropped(DOWN, { x: 1, y: 2 });
  await dismissed.picker.closed(DOWN);
  assertEquals(log, ["pick 1,2", "run board.block.add,board.connector.add", "end"]);
  assertEquals(dismissed.log, ["pick 1,2", "run board.connector.add", "end", "focus"]);
});

Deno.test("line drop: a newer drop replaces an open one, which then settles nothing", async () => {
  const { picker, log } = pickerOn([STICKY]);
  const first = DOWN;
  const second = { ...DOWN, point: { x: 900, y: 0 } };
  picker.dropped(first, { x: 1, y: 1 });
  picker.dropped(second, { x: 2, y: 2 });
  await picker.closed(first);
  await picker.choose(first, "sticky");
  assertEquals(log, ["pick 1,1", "pick 2,2"]);
  await picker.closed(second);
  assertEquals(log.at(-1), "lines c0");
});
