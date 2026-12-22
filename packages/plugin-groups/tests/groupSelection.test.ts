/**
 * @module
 * Grouping and ungrouping the selection from the app (#188, ADR-0126): Ctrl+G and Group run
 * `board.block.group` with the selection and the new group's id, then select the group; what the
 * board would refuse is said in the reference whiteboard's words and runs nothing; Ctrl+Shift+G and
 * Ungroup run
 * `board.block.ungroup` with the selected groups and select what they held.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  type CommandCall,
  FRAME_GROUP,
  LOCKED_GROUP,
  type SceneBlock,
  SPLIT_GROUP,
} from "@notorious/app/plugin";
import {
  groupSelection,
  type GroupSelectionHost,
  ungroupAction,
  ungroupOrUnwrap,
  ungroupSelection,
} from "../src/groupSelection.ts";

/**
 * A block of `kind` with its defaults.
 */
function block(
  id: string,
  kind = "sticky",
  parent: string | null = null,
  locked = false,
): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "",
    parent,
    collapsed: false,
    z: "",
    locked,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * A host over `blocks`, with `selected` selected, that records what grouping does; the board
 * answers `ok`.
 */
function recordingHost(
  blocks: readonly SceneBlock[],
  selected: readonly string[],
  ok = true,
) {
  const log: string[] = [];
  const runs: (readonly CommandCall[])[] = [];
  const byId = new Map(blocks.map((each) => [each.id, each]));
  const host: GroupSelectionHost = {
    selection: () => selected,
    block: (id) => byId.get(id),
    blocks: () => blocks,
    run: (calls) => {
      runs.push(calls);
      return Promise.resolve(ok);
    },
    select: (ids) => void log.push(`select ${ids.join(",")}`),
    say: (message) => void log.push(`say ${message}`),
  };
  return { host, log, runs };
}

Deno.test("group selection: one group call of the selection, then the group selected", async () => {
  const { host, log, runs } = recordingHost([block("a"), block("b")], [
    "a",
    "b",
  ]);
  assertEquals(await groupSelection(host, "g1"), "g1");
  assertEquals(runs, [[{
    command: "board.block.group",
    input: { blocks: ["a", "b"], id: "g1" },
  }]]);
  assertEquals(log, ["select g1"]);
});

Deno.test("group selection: what the board would refuse is said, and nothing runs", async () => {
  const cases: [SceneBlock[], string][] = [
    [[block("a"), block("f", "frame")], FRAME_GROUP],
    [[block("a"), block("b", "sticky", null, true)], LOCKED_GROUP],
    [[block("a"), block("b", "sticky", "f")], SPLIT_GROUP],
  ];
  for (const [blocks, said] of cases) {
    const { host, log, runs } = recordingHost(
      blocks,
      blocks.map((each) => each.id),
    );
    assertEquals(await groupSelection(host, "g1"), null);
    assertEquals([runs.length, log], [0, [`say ${said}`]], said);
  }
});

Deno.test("group selection: fewer than two blocks, or a refusal from the board, change nothing", async () => {
  for (const selected of [[], ["a"], ["a", "missing"]]) {
    const { host, log, runs } = recordingHost([block("a")], selected);
    assertEquals(await groupSelection(host, "g1"), null);
    assertEquals([runs.length, log], [0, []], selected.join(","));
  }
  const refused = recordingHost([block("a"), block("b")], ["a", "b"], false);
  assertEquals(await groupSelection(refused.host, "g1"), null);
  assertEquals(refused.log, []);
});

Deno.test("ungroup selection: the selected groups go, and what they held is selected", async () => {
  const blocks = [
    block("g", "group"),
    block("a", "sticky", "g"),
    block("b", "sticky", "g"),
  ];
  const { host, log, runs } = recordingHost([...blocks, block("c")], [
    "c",
    "g",
  ]);
  assertEquals(await ungroupSelection(host), ["c", "a", "b"]);
  assertEquals(runs, [[{
    command: "board.block.ungroup",
    input: { groups: ["g"] },
  }]]);
  assertEquals(log, ["select c,a,b"]);
});

Deno.test("ungroup selection: no group selected, or a refusal, changes nothing", async () => {
  const none = recordingHost([block("a"), block("b")], ["a", "b"]);
  assertEquals(await ungroupSelection(none.host), null);
  assertEquals([none.runs.length, none.log], [0, []]);
  const refused = recordingHost(
    [block("g", "group"), block("a", "sticky", "g")],
    ["g"],
    false,
  );
  assertEquals(await ungroupSelection(refused.host), null);
  assertEquals(refused.log, []);
});

Deno.test("ungroup action: groups come apart; only frames unwrap; anything else does nothing", () => {
  const blocks = new Map([
    ["g", block("g", "group")],
    ["f", block("f", "frame")],
    ["e", block("e", "frame")],
    ["s", block("s")],
  ]);
  const read = (id: string) => blocks.get(id);
  assertEquals(ungroupAction(["g", "s"], read), "ungroup");
  assertEquals(ungroupAction(["g", "f"], read), "ungroup");
  assertEquals(ungroupAction(["f", "e"], read), "unwrap");
  assertEquals(ungroupAction(["f", "s"], read), null);
  assertEquals(ungroupAction([], read), null);
  assertEquals(ungroupAction(["missing"], read), null);
});

Deno.test("ungroup or unwrap: Ctrl+Shift+G on frames alone unwraps them, as the reference whiteboard's does", async () => {
  const frames = recordingHost([block("f", "frame"), block("a", "sticky", "f")], ["f"]);
  let unwrapped = 0;
  const unwrap = () => Promise.resolve(void unwrapped++);
  await ungroupOrUnwrap(frames.host, unwrap);
  assertEquals([unwrapped, frames.runs.length], [1, 0]);
  const grouped = recordingHost([block("g", "group"), block("a", "sticky", "g")], ["g"]);
  await ungroupOrUnwrap(grouped.host, unwrap);
  assertEquals([unwrapped, grouped.runs.length], [1, 1]);
  const stickies = recordingHost([block("a"), block("b")], ["a", "b"]);
  await ungroupOrUnwrap(stickies.host, unwrap);
  assertEquals([unwrapped, stickies.runs.length, stickies.log], [1, 0, []]);
});

Deno.test("hostile: prototype words as ids are blocks that are not there", async () => {
  await expectPrototypeUntouched(async () => {
    const { host, runs } = recordingHost([block("a")], [...PROTOTYPE_WORDS]);
    assertEquals(await groupSelection(host, "g1"), null);
    assertEquals(await ungroupSelection(host), null);
    assertEquals(ungroupAction([...PROTOTYPE_WORDS], host.block), null);
    assertEquals(runs.length, 0);
  });
});
