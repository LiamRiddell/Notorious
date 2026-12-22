/**
 * @module
 * Highlighting the stickies of tags (../src/tagHighlight.ts, #987): the picked tags' blocks drawn
 * whole and every other faint, the pick following the board as stickies are tagged and untagged
 * and tags removed, ending when no tag is left; unknown and prototype-named ids left out; the
 * page command through the board's part (ADR-0364), Escape, the main menu's View and the pill's
 * words.
 */
import "#plugin-words";
import { assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { BoardPatchView, Tag } from "@notorious/protocol";
import { NO_STYLE } from "@notorious/model/blocks";
import { type BoardPartHost, PageCommandError, type PluginPort } from "@notorious/app/plugin";
import { TAG_HANDLERS } from "../src/tagHandlers.ts";
import { HIGHLIGHT_ROWS, highlightMenu } from "../src/tagHighlightMenu.ts";
import { TagHighlightPart } from "../src/tagHighlightPart.ts";
import { NO_HIGHLIGHT, ShownHighlightStore } from "../src/tagHighlightShown.ts";
import {
  highlightedBlocks,
  keptTags,
  MAX_HIGHLIGHT_TAGS,
  type TaggedBlock,
  TagHighlight,
} from "../src/tagHighlight.ts";
import { highlightText } from "../src/tagHighlightPill.tsx";
import { pluginPortStandIn } from "#plugin-port";

/**
 * Edits to the selection that change nothing, for a port whose handler edits no selection.
 */
const NO_SELECTION_EDITS: PluginPort["selectionEdits"] = {
  unlocked: () => ({ free: [], locked: 0 }),
  changeable: () => [],
  write: () => Promise.resolve(null),
  lockedHint: () => "",
};

const RISK: Tag = { id: "t-risk", name: "Risk", color: "red" };
const IDEA: Tag = { id: "t-idea", name: "Idea", color: "yellow" };
const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A highlight over a board with the tags and blocks given, recording what it shows and tells.
 */
function setup(tags: Tag[], blocks: TaggedBlock[]) {
  const shown: (readonly string[] | null)[] = [];
  const told: string[][] = [];
  const board = { tags, blocks };
  const highlight = new TagHighlight({
    tags: () => board.tags,
    blocks: () => board.blocks,
    show: (ids) => void shown.push(ids),
    changed: (picked) => void told.push(picked.map((tag) => tag.name)),
  });
  return { highlight, shown, told, board };
}

/**
 * The tags plugin's part over a board with the blocks given, recording what it draws. The board's
 * tags reach it with the snapshot (`load`) and with a patch (`patch`).
 */
function partSetup(tags: Tag[], blocks: TaggedBlock[], store = new ShownHighlightStore()) {
  // The board's blocks as the host reads them, and what the part draws on it.
  const board = { blocks };
  const shown: (readonly string[] | null)[] = [];
  const host: BoardPartHost = {
    now: () => 0,
    send: () => {},
    self: () => ({ session: "s1", name: "Ana" }),
    board: () => BOARD,
    blocks: () => board.blocks.map((one) => ({ ...one, kind: "sticky", x: 0, y: 0, w: 1, h: 1 })),
    selection: () => [],
    say: () => {},
    call: () => new Promise<never>(() => {}),
    highlight: (ids) => void shown.push(ids),
    camera: () => null,
    viewport: () => ({ width: 0, height: 0 }),
    glide: () => {},
    blockRect: () => undefined,
    pointer: () => null,
    menuPoint: () => null,
    toWindow: (at) => at,
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
  };
  // The board hands the part its whole snapshot, then a patch, as the board controller does.
  const part = new TagHighlightPart(host, store);
  const load = (carried: readonly Tag[] = tags) =>
    part.loaded({
      board: BOARD,
      seq: 1,
      blocks: [],
      connectors: [],
      locks: [],
      presence: [],
      session: "s1",
      results: [],
      tags: [...carried],
    });
  const patch = (change: { tags?: Tag[]; blocks?: number }) =>
    part.patched({
      board: BOARD,
      seq: 2,
      blocks: Array.from({ length: change.blocks ?? 0 }, () => patchedBlock("x")),
      removed: [],
      connectors: [],
      disconnected: [],
      ...(change.tags === undefined ? {} : { tags: change.tags }),
    });
  load();
  return { part, host: { shown }, board, load, patch, boardHost: host };
}

/**
 * A block as a patch brings it.
 */
function patchedBlock(id: string): BoardPatchView["blocks"][number] {
  return {
    id,
    kind: "sticky",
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

Deno.test("tag highlight: one tag, then two, then cleared", () => {
  const { highlight, shown, told } = setup([IDEA, RISK], [
    { id: "a", tags: ["t-risk"] },
    { id: "b", tags: ["t-idea", "t-risk"] },
    { id: "c", tags: ["t-idea"] },
    { id: "d" },
  ]);
  assertEquals(highlight.pick(["t-risk"]), true);
  assertEquals(shown.at(-1), ["a", "b"]);
  highlight.pick(["t-risk", "t-idea"]);
  assertEquals(shown.at(-1), ["a", "b", "c"], "a block carrying any picked tag");
  assertEquals(highlight.clear(), true);
  assertEquals(shown.at(-1), null);
  assertEquals(highlight.clear(), false, "clearing twice changes nothing");
  assertEquals(told, [["Risk"], ["Idea", "Risk"], []], "the picked tags, in the board's order");
});

Deno.test("tag highlight: follows stickies tagged and untagged, and tags removed", () => {
  const { highlight, shown, told, board } = setup([IDEA, RISK], [{ id: "a", tags: ["t-risk"] }]);
  highlight.pick(["t-risk", "t-idea"]);
  // A sticky tagged meanwhile joins; one untagged leaves.
  board.blocks = [{ id: "a" }, { id: "b", tags: ["t-idea"] }];
  highlight.patched();
  assertEquals(shown.at(-1), ["b"]);
  // A tag removed from the board drops out; with none left, the highlight ends.
  board.tags = [RISK];
  highlight.patched();
  assertEquals(highlight.picked.map((tag) => tag.id), ["t-risk"]);
  assertEquals(shown.at(-1), [], "nothing carries it now, so every block is faint");
  board.tags = [];
  highlight.patched();
  assertEquals([highlight.picked, shown.at(-1)], [[], null]);
  assertEquals(told.at(-1), []);
  // With no highlight on, a change shows nothing.
  const count = shown.length;
  highlight.patched();
  assertEquals(shown.length, count);
});

Deno.test("hostile: ids that are no tag, prototype names and too many are left out", () => {
  const { highlight, shown } = setup([RISK], [{ id: "a", tags: ["t-risk"] }]);
  assertEquals(highlight.pick(["nope", ...PROTOTYPE_WORDS]), false, "no tag of the board");
  assertEquals(shown.at(-1), null);
  assertEquals(keptTags(["t-risk", "t-risk"], [RISK]), [RISK], "a tag named twice is one");
  const many = Array.from(
    { length: 150 },
    (_, at): Tag => ({ id: `t${at}`, name: `T${at}`, color: "red" }),
  );
  assertEquals(keptTags(many.map((tag) => tag.id), many).length, MAX_HIGHLIGHT_TAGS);
  // A block whose tags are prototype words is matched only by a tag with that id.
  assertEquals(highlightedBlocks([{ id: "x", tags: ["__proto__"] }], [RISK]), []);
});

Deno.test("tag highlight: the page command picks through the board's part; Escape ends it", () => {
  const { part, host } = partSetup([IDEA, RISK], [{ id: "a", tags: ["t-risk"] }]);
  const port: PluginPort = pluginPortStandIn({
    part: (plugin) => plugin === "tags" ? part : undefined,
    selectionEdits: NO_SELECTION_EDITS,
  });
  TAG_HANDLERS["app.view.highlight_tags"]?.run({ tags: ["t-risk", "t-idea"] }, port);
  assertEquals(host.shown.at(-1), ["a"]);
  assertEquals(part.dismiss(), true, "Escape ends the highlight");
  assertEquals(host.shown.at(-1), null);
  assertEquals(part.dismiss(), false, "and stops at nothing the second time");
  // A board with no tags part refuses by name; an input out of shape is refused before it.
  const bare: PluginPort = pluginPortStandIn({
    selectionEdits: NO_SELECTION_EDITS,
  });
  assertThrows(
    () => TAG_HANDLERS["app.view.highlight_tags"]?.run({ tags: ["t-risk"] }, bare),
    PageCommandError,
  );
  assertThrows(() => TAG_HANDLERS["app.view.highlight_tags"]?.run({ tags: "t-risk" }, port));
});

Deno.test("tag highlight: the part follows the board and tells the pill and the menu", () => {
  const store = new ShownHighlightStore();
  const { part, host, board, load, patch } = partSetup(
    [RISK, IDEA],
    [{ id: "a", tags: ["t-risk"] }],
    store,
  );
  assertEquals(store.shown.tags.map((tag) => tag.name), ["Idea", "Risk"], "in name order");
  part.pick(["t-risk"]);
  assertEquals(store.shown.picked.map((tag) => tag.id), ["t-risk"]);
  // A patch with neither tags nor blocks reads nothing again.
  const count = host.shown.length;
  patch({});
  assertEquals(host.shown.length, count);
  board.blocks = [{ id: "a" }, { id: "b", tags: ["t-risk"] }];
  patch({ blocks: 1 });
  assertEquals(host.shown.at(-1), ["b"]);
  // A patch's tags drop a removed tag out of the pick, and a fresh snapshot is read whole.
  patch({ tags: [IDEA] });
  assertEquals([part.picked, host.shown.at(-1)], [[], null]);
  load([]);
  assertEquals(store.shown.tags, []);
  // Closing clears what it showed, and only what it showed.
  part.pick([]);
  load([RISK]);
  part.pick(["t-risk"]);
  const other = new TagHighlightPart(partSetup([], []).boardHost, store);
  other.close();
  assertEquals(store.shown.picked.length, 1, "another board's close keeps this one's");
  part.close();
  assertEquals(store.shown, NO_HIGHLIGHT);
});

Deno.test("tag highlight: the main menu lists the board's tags and Clear highlight", () => {
  const ran: unknown[] = [];
  const run = (command: string, input?: Record<string, unknown>) => void ran.push([command, input]);
  const menu = highlightMenu({ tags: [IDEA, RISK], picked: [RISK] }, run);
  assertEquals(menu.label, "Highlight tags");
  const rows = menu.items ?? [];
  assertEquals(rows.map((row) => [row.label, row.checked]), [
    ["Idea", false],
    ["Risk", true],
    ["", undefined],
    ["Clear highlight", undefined],
  ]);
  rows[0]?.run?.();
  rows[1]?.run?.();
  rows[3]?.run?.();
  assertEquals(ran, [
    ["app.view.highlight_tags", { tags: ["t-risk", "t-idea"] }],
    ["app.view.highlight_tags", { tags: [] }],
    ["app.view.highlight_tags", { tags: [] }],
  ]);
  // A board with no tags says so.
  assertEquals(highlightMenu(NO_HIGHLIGHT, run).items?.map((row) => row.label), [
    "No tags on this board",
  ]);
  // A board with more tags than a menu shows lists the first ones.
  const many = Array.from({ length: HIGHLIGHT_ROWS + 10 }, (_, at): Tag => ({
    id: `t${at}`,
    name: `T${at}`,
    color: "red",
  }));
  const long = highlightMenu({ tags: many, picked: [] }, run).items ?? [];
  assertEquals(long.length, HIGHLIGHT_ROWS + 2);
});

Deno.test("tag highlight pill: names up to three tags and counts the rest", () => {
  assertEquals(highlightText([RISK]), "Highlighting Risk");
  const four = [RISK, IDEA, { ...RISK, id: "c", name: "Later" }, {
    ...RISK,
    id: "d",
    name: "Done",
  }];
  assertEquals(highlightText(four), "Highlighting Risk, Idea, Later and 1 more");
});
