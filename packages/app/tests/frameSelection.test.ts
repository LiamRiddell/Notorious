/**
 * @module
 * Framing the selection from the app (#74): F with a selection and Create frame run
 * `board.frame.wrap` with the selection and the new frame's id, then select the frame and open its
 * name; a selection holding a block locked in place says why and runs nothing; a refusal from the
 * board leaves the selection as it was; nothing selected does nothing.
 */
import { assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import {
  frameSelection,
  frameSelectionCall,
  type FrameSelectionHost,
  LOCKED_FRAME,
} from "../src/frameSelection.ts";
import type { CommandCall } from "../src/edits.ts";

/**
 * A sticky with its defaults, locked when asked.
 */
function sticky(id: string, locked = false): SceneBlock {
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
    z: "",
    locked,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * A host over `blocks`, all selected, that records what framing does; the board answers `ok`.
 */
function recordingHost(blocks: readonly SceneBlock[], ok = true) {
  const log: string[] = [];
  const runs: (readonly CommandCall[])[] = [];
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const host: FrameSelectionHost = {
    selection: () => blocks.map((block) => block.id),
    block: (id) => byId.get(id),
    run: (calls) => {
      runs.push(calls);
      return Promise.resolve(ok);
    },
    select: (ids) => void log.push(`select ${ids.join(",")}`),
    editName: (id) => void log.push(`name ${id}`),
    say: (message) => void log.push(`say ${message}`),
  };
  return { host, log, runs };
}

Deno.test("frame selection: one wrap of the selection, then the frame selected with its name open", async () => {
  const { host, log, runs } = recordingHost([sticky("a"), sticky("b"), sticky("c")]);
  assertEquals(await frameSelection(host, "w1"), "w1");
  assertEquals(runs, [[{
    command: "board.frame.wrap",
    input: { ids: ["a", "b", "c"], id: "w1" },
  }]]);
  assertEquals(log, ["select w1", "name w1"]);
  assertEquals(frameSelectionCall(["a"], "w2"), {
    command: "board.frame.wrap",
    input: { ids: ["a"], id: "w2" },
  });
});

Deno.test("frame selection: a locked block says why and frames nothing", async () => {
  const { host, log, runs } = recordingHost([sticky("a"), sticky("b", true)]);
  assertEquals(await frameSelection(host, "w1"), null);
  assertEquals(runs, []);
  assertEquals(log, [`say ${LOCKED_FRAME}`]);
});

Deno.test("frame selection: a refusal or an empty selection changes nothing here", async () => {
  const refused = recordingHost([sticky("a")], false);
  assertEquals(await frameSelection(refused.host, "w1"), null);
  assertEquals(refused.log, []);
  const empty = recordingHost([]);
  assertEquals(await frameSelection(empty.host, "w1"), null);
  assertEquals([empty.runs, empty.log], [[], []]);
});
