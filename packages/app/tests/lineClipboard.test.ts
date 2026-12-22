/**
 * @module
 * Tests for copying, cutting and pasting lines selected alone (../src/lineClipboard.ts,
 * ADR-0447): Ctrl+C writes the lines freed where they are drawn, Ctrl+V pastes them as free lines
 * in one change centered on the pointer and selects them, Ctrl+X removes them, and a selected
 * block still copies blocks. Hostile and edge cases: no line selected, a refused paste, a board
 * with no line ports, and a copy whose lines all lie past the board's edge.
 */
import { messageText } from "../src/boardMessage.ts";
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import { readFragment } from "@notorious/model/fragment";
import type { Point, SceneBlock, SceneConnector } from "@notorious/canvas";
import { BoardClipboard, type ClipboardPorts } from "../src/boardClipboard.ts";
import { type ClipboardData, clipboardFragment } from "../src/clipboardFormats.ts";
import type { CommandCall } from "../src/edits.ts";
import { MAX_COORDINATE } from "@notorious/protocol";

/**
 * A sticky at a place.
 */
function sticky(id: string, x: number): SceneBlock {
  return {
    id,
    kind: "sticky",
    x,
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
    style: NO_STYLE,
  };
}

/**
 * A clipboard held in memory.
 */
function memory(): ClipboardData & { readonly formats: Map<string, string> } {
  const formats = new Map<string, string>();
  return {
    formats,
    getData: (format) => formats.get(format) ?? "",
    setData: (format, data) => void formats.set(format, data),
  };
}

/**
 * Two stickies joined by a line drawn from (200, 100) to (400, 100), the line selected alone,
 * with ports that record the runs and the lines selected.
 */
function board(start: { blocks?: readonly string[]; to?: Point; lines?: boolean } = {}) {
  // The board's one line, what is selected and what a paste of lines answers.
  const connector: SceneConnector = { id: "c1", from: "s1", to: "s2", label: "Go" };
  const state: { blocks: readonly string[]; lines: string[]; added: readonly string[] | null } = {
    blocks: start.blocks ?? [],
    lines: ["c1"],
    added: ["c7"],
  };
  const runs: CommandCall[][] = [];
  const said: string[] = [];
  const drawn = { from: { x: 200, y: 100 }, to: start.to ?? { x: 400, y: 100 } };
  // Ports that record each run, and lines only where the board has them.
  const ports: ClipboardPorts = {
    board: null,
    selection: () => state.blocks,
    blocks: () => [sticky("s1", 0), sticky("s2", 400)],
    connectors: () => [connector],
    pointer: () => ({ x: 1000, y: 1000 }),
    center: () => ({ x: 0, y: 0 }),
    ready: () => true,
    run: (calls) => {
      runs.push([...calls]);
      return Promise.resolve([]);
    },
    select: () => {},
    selectAndShow: () => {},
    say: (message) => void said.push(messageText(message)),
    ...(start.lines === false ? {} : {
      lines: () => state.blocks.length > 0 ? [] : state.lines.map(() => ({ connector, ...drawn })),
      runForLines: (calls) => {
        runs.push([...calls]);
        return Promise.resolve(state.added);
      },
      selectLines: (ids) => {
        state.lines = [...ids];
      },
    }),
  };
  return { ports, runs, said, state };
}

/**
 * Lets the runs a paste starts settle.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

Deno.test("line clipboard: Ctrl+C on a line alone copies it with its ends freed", () => {
  const { ports } = board();
  const data = memory();
  assert(new BoardClipboard(ports).copy(data));
  const read = readFragment(clipboardFragment(data));
  assert(read.ok);
  assertEquals(read.fragment.blocks, []);
  assertEquals(read.fragment.connectors.map(({ from, to, label }) => ({ from, to, label })), [
    { from: { x: 200, y: 100 }, to: { x: 400, y: 100 }, label: "Go" },
  ]);
});

Deno.test("line clipboard: Ctrl+V pastes free lines at the pointer, one change, selected", async () => {
  const { ports, runs, state } = board();
  const data = memory();
  const clipboard = new BoardClipboard(ports);
  clipboard.copy(data);
  assert(clipboard.paste(data));
  await settle();
  assertEquals(runs.length, 1, "one change");
  const call = present(runs[0]?.[0], "the paste");
  assertEquals(call.command, "board.blocks.paste");
  assertEquals(Reflect.get(call.input, "at"), { x: 1000, y: 1000 });
  assertEquals(state.lines, ["c7"], "the pasted line is selected");
});

Deno.test("line clipboard: Ctrl+X removes the lines in one change once the copy is written", () => {
  const { ports, runs, state } = board();
  const data = memory();
  assert(new BoardClipboard(ports).cut(data));
  assert(clipboardFragment(data) !== undefined);
  assertEquals(runs, [[{ command: "board.connectors.remove", input: { ids: ["c1"] } }]]);
  assertEquals(state.lines, []);
});

Deno.test("line clipboard: a selected block copies blocks, not lines alone", () => {
  const { ports } = board({ blocks: ["s1", "s2"] });
  const data = memory();
  assert(new BoardClipboard(ports).copy(data));
  const read = readFragment(clipboardFragment(data));
  assert(read.ok);
  assertEquals(read.fragment.blocks.length, 2);
  assertEquals(read.fragment.connectors[0]?.from, "s1");
});

Deno.test("line clipboard: nothing to copy, a refused paste and a board with no line ports", async () => {
  const none = board({ lines: false });
  assertEquals(new BoardClipboard(none.ports).copy(memory()), false);
  const refused = board();
  const data = memory();
  const clipboard = new BoardClipboard(refused.ports);
  clipboard.copy(data);
  refused.state.added = null;
  clipboard.paste(data);
  await settle();
  assertEquals(refused.state.lines, ["c1"], "a refused paste selects nothing new");
});

Deno.test("line clipboard: a line past the board's edge is not copied, and says why", () => {
  const { ports, said } = board({ to: { x: MAX_COORDINATE * 3, y: 0 } });
  const data = memory();
  assertEquals(new BoardClipboard(ports).copy(data), false);
  assertEquals(said, ["the lines lie past the edge of the board"]);
  assertEquals(data.formats.size, 0, "the clipboard is left as it was");
});
