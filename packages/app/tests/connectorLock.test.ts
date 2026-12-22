/**
 * @module
 * A connector locked in place in the page (#1099, ADR-0300): the toggle locks and unlocks the
 * selected lines with the blocks, a selection of only locked lines offers Unlock alone in its menu
 * and bar, a mixed one acts on the free lines, Delete leaves a locked line and the blocks it is
 * attached to and says so, and an import locks a line again.
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { connectorMenu } from "../src/blocks/selectionMenu.ts";
import { composeToolbar } from "../src/blocks/selectionToolbar.ts";
import { CONNECTOR_SECTIONS } from "#connectors-page";
import { type RemovalHost, removeSelection } from "../src/frameRemoval.ts";
import {
  lockedHint,
  lockedSkipped,
  lockToggleCall,
  toggleSelectionLock,
} from "../src/lockSelection.ts";
import type { CommandCall } from "../src/edits.ts";

/**
 * A line between two blocks, locked by Ana unless `locked` is false.
 */
function line(id: string, locked: boolean, from = "a", to = "b"): SceneConnector {
  return {
    id,
    from,
    to,
    label: "",
    ...(locked
      ? { locked: true as const, lockedBy: { kind: "person" as const, name: "Ana" } }
      : {}),
  };
}

/**
 * A sticky.
 */
function block(id: string): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "V",
    locked: false,
    lockedBy: null,
  };
}

Deno.test("connector lock toggle: free lines lock with the blocks, locked ones unlock together", () => {
  const free = line("c1", false);
  const locked = line("c2", true);
  assertEquals(lockToggleCall([], [free]), { command: "board.block.lock", input: { ids: ["c1"] } });
  // A mixed selection locks the rest, as for blocks.
  assertEquals(lockToggleCall([block("a")], [free, locked]), {
    command: "board.block.lock",
    input: { ids: ["a", "c1"] },
  });
  assertEquals(lockToggleCall([], [locked]), {
    command: "board.block.unlock",
    input: { ids: ["c2"] },
  });
  assertEquals(lockToggleCall([], []), null);
  // A block selection alone is as it was.
  assertEquals(lockToggleCall([block("a")]), {
    command: "board.block.lock",
    input: { ids: ["a"] },
  });
});

Deno.test("connector lock toggle: the selected lines run through the ports as one call", async () => {
  const lines = new Map([["c1", line("c1", false)], ["c2", line("c2", true)]]);
  const runs: CommandCall[][] = [];
  const ports = (selected: readonly string[]) => ({
    selection: () => [],
    block: () => undefined,
    connectorSelection: () => selected,
    connector: (id: string) => lines.get(id),
    run: (calls: readonly CommandCall[]) => {
      runs.push([...calls]);
      return Promise.resolve(true);
    },
  });
  await toggleSelectionLock(ports(["c1", "c2"]));
  await toggleSelectionLock(ports(["c2"]));
  // An id the scene does not have is left out, and hostile names read nothing.
  await toggleSelectionLock(ports([...PROTOTYPE_WORDS, "gone"]));
  assertEquals(runs, [
    [{ command: "board.block.lock", input: { ids: ["c1"] } }],
    [{ command: "board.block.unlock", input: { ids: ["c2"] } }],
  ]);
});

Deno.test("connector lock menu: locked lines keep the same rows, Unlock, the rest dimmed (L3)", () => {
  const menu = connectorMenu([line("c1", true), line("c2", true)]);
  const ids = menu.sections.map((rows) => rows.map((row) => row.id));
  assertEquals(ids.at(-1), ["unlock"]);
  assertEquals(ids.at(-2), ["delete"]);
  const unlock = menu.sections.flat().find((row) => row.id === "unlock");
  assertEquals(unlock?.disabled, undefined);
  // The rows that only read the lines stay: a comment and Copy style change nothing (#1901).
  const reading = new Set(["unlock", "comment", "copy-style"]);
  assert(menu.sections.flat().filter((row) => !reading.has(row.id)).every((row) => row.disabled));
  for (const id of ["comment", "copy-style"]) {
    assertEquals(menu.sections.flat().find((row) => row.id === id)?.disabled, undefined, id);
  }
});

Deno.test("connector lock menu: free lines offer Delete then Lock, a mixed selection the free ones' rows", () => {
  const alone = connectorMenu([line("c1", false)]);
  const ids = alone.sections.map((rows) => rows.map((row) => row.id));
  // The one order every kind shares (ADR-0417 N1): the line's rows, Delete, then Lock.
  assertEquals(ids.at(-1), ["lock"]);
  assertEquals(ids.at(-2), ["delete"]);
  const mixed = connectorMenu([line("c1", false), line("c2", true)]);
  const reverse = mixed.sections.flat().find((row) => row.id === "line-reverse");
  const does = reverse?.does;
  assert(does !== undefined && "input" in does);
  assertEquals(does.input, { ids: ["c1"] }, "Reverse acts on the free line only");
  assertEquals(connectorMenu([]).sections.length, 1, "no line: Delete alone");
});

Deno.test("connector lock bar: a selection locked whole shows Unlock alone, a free one Lock", () => {
  const sectionsFor = (lines: readonly SceneConnector[]) =>
    composeToolbar(
      [{ kind: "connector", sections: CONNECTOR_SECTIONS, blocks: [], connectors: lines }],
      { editing: false, covers: true, lockedBy: () => undefined },
    ).map((section) => section.id);
  const whole = sectionsFor([line("c1", true), line("c2", true)]);
  assert(whole.includes("unlock"), whole.join());
  assert(!whole.includes("lock"));
  assert(!whole.includes("lineCaps"), "no other section over locked lines");
  const free = sectionsFor([line("c1", false)]);
  assert(free.includes("lock") && !free.includes("unlock"), free.join());
  assert(free.includes("lineCaps"));
  const mixed = sectionsFor([line("c1", false), line("c2", true)]);
  assert(mixed.includes("lock") && mixed.includes("lineCaps"), mixed.join());
});

Deno.test("connector lock bar: the Lock button locks the free lines and Unlock names every line", () => {
  const inputsOf = (lines: readonly SceneConnector[]) => {
    const composed = composeToolbar(
      [{ kind: "connector", sections: CONNECTOR_SECTIONS, blocks: [], connectors: lines }],
      { editing: false, covers: true, lockedBy: () => undefined },
    );
    return composed.flatMap((section) => section.controls).flatMap((control) => {
      const does = control.does;
      return does !== null && does !== undefined && "command" in does &&
          (does.command === "board.block.lock" || does.command === "board.block.unlock")
        ? [JSON.stringify(does)]
        : [];
    });
  };
  assertEquals(inputsOf([line("c1", false), line("c2", true)]).length, 1);
  assert(inputsOf([line("c1", false), line("c2", true)])[0]?.includes('"c1"'));
  assert(!inputsOf([line("c1", false), line("c2", true)])[0]?.includes('"c2"'));
  assert(inputsOf([line("c1", true), line("c2", true)])[0]?.includes("board.block.unlock"));
});

/**
 * A removal host over blocks a and b and the lines given, recording what it runs and says.
 */
function removalHost(
  selection: readonly string[],
  selectedLines: readonly string[],
  lines: SceneConnector[],
) {
  const state = { selection: [...selection], lines: [...selectedLines] };
  const runs: CommandCall[][] = [];
  const said: string[] = [];
  const port: RemovalHost = {
    selection: () => state.selection,
    connectorSelection: () => state.lines,
    blocks: () => [block("a"), block("b"), block("n")],
    connectors: () => lines,
    changeable: () => state.selection,
    select: (ids) => void (state.selection = [...ids]),
    selectConnectors: (ids) => void (state.lines = [...ids]),
    run: (calls) => {
      runs.push([...calls]);
      return Promise.resolve(true);
    },
    say: (message) => void said.push(messageText(message)),
    undo: () => {},
  };
  return { port, state, runs, said };
}

Deno.test("connector lock delete: a locked line stays selected and the hint says how to unlock it", async () => {
  const { port, state, runs, said } = removalHost([], ["c1"], [line("c1", true)]);
  await removeSelection(port);
  assertEquals(runs, []);
  assertEquals(said, [lockedHint()]);
  assertEquals(state.lines, ["c1"]);
});

Deno.test("connector lock delete: the free lines go, the locked ones stay, and the status line says so", async () => {
  const lines = [line("c1", true), line("c2", false, "a", "n")];
  const { port, state, runs, said } = removalHost([], ["c1", "c2"], lines);
  await removeSelection(port);
  assertEquals(runs, [[{ command: "board.connectors.remove", input: { ids: ["c2"] } }]]);
  assertEquals(said, [lockedSkipped()]);
  assertEquals(state.lines, ["c1"]);
});

Deno.test("connector lock delete: a block with a locked line attached is not removed, the others are", async () => {
  const lines = [line("c1", true, "a", "b")];
  const { port, runs, said } = removalHost(["a", "n"], [], lines);
  await removeSelection(port);
  assertEquals(runs, [[{ command: "board.block.remove", input: { id: "n" } }]]);
  assertEquals(said, [lockedSkipped()]);
  const alone = removalHost(["b"], [], lines);
  await removeSelection(alone.port);
  assertEquals(alone.runs, []);
  assertEquals(alone.said, [lockedHint()]);
});

Deno.test("connector lock delete: a free line on the same blocks does not hold them", async () => {
  const { port, runs } = removalHost(["a"], [], [line("c1", false, "a", "b")]);
  await removeSelection(port);
  assertEquals(runs, [[{ command: "board.block.remove", input: { id: "a" } }]]);
});
