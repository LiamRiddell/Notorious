/**
 * @module
 * The groups plugin's handlers through the board's port as a handler sees it (`PluginPort`,
 * ADR-0392): Ctrl+G groups the selection with one call and selects the new group, says why when the
 * board would refuse and does nothing with an edit open; Ctrl+Shift+G takes the selected groups
 * apart and selects what they held, or with only frames selected unwraps them; a refusal from the
 * board changes the selection not at all. Hostile: prototype words as ids are blocks that are not
 * there, and a selection of 5,000 blocks is one call.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  type CommandCall,
  FRAME_GROUP,
  LOCKED_GROUP,
  type PluginPort,
  type SceneBlock,
} from "@notorious/app/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import { GROUP_HANDLERS } from "../module.ts";
import { pluginPortStandIn } from "#plugin-port";

/**
 * A block of `kind` with its defaults.
 */
function block(id: string, kind = "sticky", parent: string | null = null, locked = false) {
  const made: SceneBlock = {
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
  return made;
}

/**
 * What a port over `blocks` records: each change written, each word said, each selection and
 * each unwrap.
 */
interface Recorded {
  readonly port: PluginPort;
  readonly runs: (readonly CommandCall[])[];
  readonly log: string[];
}

/**
 * A port over `blocks` with `selection` selected, the board answering each write with `answer`.
 */
function portOver(
  blocks: readonly SceneBlock[],
  selection: readonly string[],
  options: { readonly editing?: boolean; readonly refused?: boolean } = {},
): Recorded {
  const runs: (readonly CommandCall[])[] = [];
  const log: string[] = [];
  const byId = new Map(blocks.map((each) => [each.id, each]));
  // Only the selection, its edits, the status line and the drawn blocks matter to Group and Ungroup.
  const port: PluginPort = pluginPortStandIn({
    selection,
    say: (message) => void log.push(`say ${message}`),
    selectionEdits: {
      unlocked: () => ({ free: selection, locked: 0 }),
      changeable: () => selection,
      write: (calls) => {
        runs.push(calls);
        return Promise.resolve(options.refused === true ? null : { changed: true });
      },
      lockedHint: () => "locked",
    },
    // The groups plugin's own members: the blocks as drawn, an open edit, selecting and unwrapping.
    editing: options.editing === true,
    drawn: { block: (id) => byId.get(id), blocks: () => blocks },
    select: (ids) => void log.push(`select ${ids.join(",")}`),
    unwrapSelection: () => void log.push("unwrap"),
  });
  return { port, runs, log };
}

/**
 * Runs handler `name` on `port` and lets its promise settle.
 */
async function run(name: string, port: PluginPort): Promise<void> {
  const handler = GROUP_HANDLERS[name];
  assert(handler !== undefined, name);
  handler.run({}, port);
  await new Promise((done) => setTimeout(done, 0));
}

Deno.test("group handler: one call groups the selection, then the new group is selected", async () => {
  const { port, runs, log } = portOver([block("a"), block("b")], ["a", "b"]);
  await run("app.selection.group", port);
  assertEquals(runs.length, 1);
  const call = runs[0]?.[0];
  assertEquals(call?.command, "board.block.group");
  const input = call?.input ?? {};
  assertEquals(input["blocks"], ["a", "b"]);
  const id = input["id"];
  assert(typeof id === "string" && id.length > 0);
  assertEquals(log, [`select ${id}`]);
});

Deno.test("group handler: what the board would refuse is said, and nothing runs", async () => {
  const cases: [SceneBlock[], string][] = [
    [[block("a"), block("f", "frame")], FRAME_GROUP],
    [[block("a"), block("b", "sticky", null, true)], LOCKED_GROUP],
  ];
  for (const [blocks, said] of cases) {
    const { port, runs, log } = portOver(blocks, blocks.map((each) => each.id));
    await run("app.selection.group", port);
    assertEquals([runs.length, log], [0, [`say ${said}`]], said);
  }
});

Deno.test("group handler: an edit open, one block or a refusal from the board changes nothing", async () => {
  const editing = portOver([block("a"), block("b")], ["a", "b"], { editing: true });
  await run("app.selection.group", editing.port);
  assertEquals([editing.runs.length, editing.log], [0, []]);
  const one = portOver([block("a")], ["a"]);
  await run("app.selection.group", one.port);
  assertEquals([one.runs.length, one.log], [0, []]);
  const refused = portOver([block("a"), block("b")], ["a", "b"], { refused: true });
  await run("app.selection.group", refused.port);
  assertEquals([refused.runs.length, refused.log], [1, []]);
});

Deno.test("ungroup handler: the selected groups go, and what they held is selected", async () => {
  const blocks = [block("g", "group"), block("a", "sticky", "g"), block("b", "sticky", "g")];
  const { port, runs, log } = portOver([...blocks, block("c")], ["c", "g"]);
  await run("app.selection.ungroup", port);
  assertEquals(runs, [[{ command: "board.block.ungroup", input: { groups: ["g"] } }]]);
  assertEquals(log, ["select c,a,b"]);
});

Deno.test("ungroup handler: frames alone unwrap; anything else with no group does nothing", async () => {
  const frames = portOver([block("f", "frame"), block("a", "sticky", "f")], ["f"]);
  await run("app.selection.ungroup", frames.port);
  assertEquals([frames.runs.length, frames.log], [0, ["unwrap"]]);
  const stickies = portOver([block("a"), block("b")], ["a", "b"]);
  await run("app.selection.ungroup", stickies.port);
  assertEquals([stickies.runs.length, stickies.log], [0, []]);
});

Deno.test("handlers: Group is always offered so Ctrl+G never finds; Ungroup needs a selection", () => {
  const empty = portOver([], []).port;
  assertEquals(GROUP_HANDLERS["app.selection.group"]?.available, undefined);
  assertEquals(GROUP_HANDLERS["app.selection.ungroup"]?.available?.({}, empty), false);
  const some = portOver([block("a")], ["a"]).port;
  assertEquals(GROUP_HANDLERS["app.selection.ungroup"]?.available?.({}, some), true);
});

Deno.test("hostile: prototype words are blocks that are not there, and 5,000 group in one call", async () => {
  await expectPrototypeUntouched(async () => {
    const { port, runs, log } = portOver([block("a")], [...PROTOTYPE_WORDS]);
    await run("app.selection.group", port);
    await run("app.selection.ungroup", port);
    assertEquals([runs.length, log], [0, []]);
  });
  const many = Array.from({ length: 5_000 }, (_, at) => block(`b${at}`));
  const { port, runs } = portOver(many, many.map((each) => each.id));
  await run("app.selection.group", port);
  assertEquals(runs.length, 1);
});
