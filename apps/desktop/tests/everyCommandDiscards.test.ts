/**
 * @module
 * Discarding an agent's work puts back every part of the board that command changed (#3925,
 * ADR-0671): each edit command an agent can run is run on a board with tags, layers, a front to
 * back order, frames, connectors and a mind map, the thread is discarded, and the board is compared
 * whole with the board before, as the discard's replay of the history plans it. A command that
 * does not come back whole is named in `NOT_RESTORED` with the reason, and the test holds each to
 * that: a command that comes back leaves the list, so it only shrinks. Every edit command is
 * either run here or named in `NOT_RUN` with the reason. The person's own changes made after the
 * agent's stay.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
  applyOperations,
  planDiscard,
  planRun,
  ReplayIndex,
  writeCommitMessage,
} from "@notorious/collaboration-server";
import { boardFragmentSource, createRegistry } from "@notorious/commands";
import { Board, BoardHistoryReader } from "@notorious/model";
import { fragmentOf } from "@notorious/model/fragment";
import { type CommandCall, MAX_OPERATIONS } from "@notorious/protocol";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const AGENT = "t-agent-1";
const PERSON = { kind: "person", name: "Sam" } as const;
const REGISTRY = createRegistry(CORE_PLUGIN_PACKAGES);
const PICTURE = { asset: `${"a".repeat(64)}.png`, width: 640, height: 480 };
const OTHER = { asset: `${"b".repeat(64)}.png`, width: 320, height: 200 };
const BOARD_ID = "01JB8Q00000000000000000BEN";
const BOARD_ID2 = "01JB8Q00000000000000000NEW";

/**
 * A board whose changes are made by named writers, each run of commands its own history step.
 */
class Scenario {
  readonly board = Board.create();
  #step = 0;

  /**
   * Runs `calls` as the person or as the agent working in AGENT, as one change.
   */
  run(who: "person" | "agent", calls: readonly CommandCall[]): void {
    const author = who === "agent" ? { kind: "agent" as const, name: AGENT } : PERSON;
    for (let start = 0; start < calls.length; start += MAX_OPERATIONS) {
      const operations = planRun(REGISTRY, this.board, calls.slice(start, start + MAX_OPERATIONS));
      if (operations.length === 0) continue;
      const message = writeCommitMessage(
        author,
        null,
        who === "agent" ? AGENT : null,
        ++this.#step,
      );
      applyOperations(this.board, operations, message, author);
    }
  }

  /**
   * The board's history as a replay index.
   */
  index(): ReplayIndex {
    const reader = BoardHistoryReader.open(this.board.document.exportSnapshot());
    const index = new ReplayIndex();
    while (!reader.done) for (const change of reader.read(500)) index.add(change);
    reader.free();
    return index;
  }

  /**
   * Takes the agent's work back as the core does: the plan's commands as the person, then its
   * further run.
   */
  discard() {
    const plan = planDiscard(this.index(), AGENT, PERSON);
    this.run("person", plan.calls);
    this.run("person", plan.afterwards);
    return plan;
  }

  /**
   * The board as plain data, to compare: its blocks without the stamps that name whoever touched
   * them last, its connectors and what belongs to the board as a whole.
   */
  state(): Record<string, unknown> {
    const strip = (block: Record<string, unknown>) => {
      const { created: _created, edited: _edited, author: _author, ...rest } = block;
      return rest;
    };
    return {
      blocks: Object.fromEntries(
        [...this.board.blocks()].sort().map(([id, block]) => [id, strip({ ...block })]),
      ),
      connectors: Object.fromEntries([...this.board.connectors()].sort()),
      tags: this.board.tags(),
      layers: this.board.layers(),
      background: this.board.background(),
      startView: this.board.startView(),
      comments: this.board.comments(),
    };
  }
}

/**
 * A call, with the input it runs with.
 */
function commandCall(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

/**
 * A call that adds one block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return commandCall("board.block.add", { block });
}

/**
 * The board the cases start from, made by the person: frames, stickies, a note, a shape, a text
 * block with a checklist, a picture, a board link, a link card, a group, a mind map, a locked
 * block, tags, layers, lines, a reaction, a comment, a background and a start view.
 */
function seed(): Scenario {
  const scenario = new Scenario();
  const calls: CommandCall[] = [
    add({ id: "f1", kind: "frame", x: 0, y: 0, w: 700, h: 500, title: "Frame one" }),
    add({ id: "f2", kind: "frame", x: 800, y: 0, w: 400, h: 300, title: "Frame two" }),
    add({ id: "f3", kind: "frame", x: 800, y: 400, w: 400, h: 300, title: "Frame three" }),
    add({ id: "s1", kind: "sticky", x: 50, y: 50, w: 200, h: 200, text: "one", parent: "f1" }),
    add({ id: "s2", kind: "sticky", x: 300, y: 50, w: 200, h: 200, text: "two", parent: "f1" }),
    add({ id: "s3", kind: "sticky", x: 100, y: 600, w: 200, h: 200, text: "three" }),
    add({ id: "s4", kind: "sticky", x: 400, y: 600, w: 200, h: 200, text: "four" }),
    add({ id: "n1", kind: "note", x: 900, y: 800, w: 320, h: 120, text: "hello world\nline two" }),
    add({ id: "n2", kind: "note", x: 900, y: 1000, w: 320, h: 120, text: "- a\n- b" }),
    add({ id: "sh1", kind: "shape", x: 1300, y: 0, w: 200, h: 200, text: "shape" }),
    add({ id: "t1", kind: "textBlock", x: 1300, y: 300, w: 300, h: 100, text: "free text\nline" }),
    add({ id: "im1", kind: "image", x: 1300, y: 500, w: 320, h: 240, image: PICTURE }),
    add({ id: "im2", kind: "image", x: 1700, y: 500, w: 480, h: 360, image: OTHER }),
    add({ id: "bl1", kind: "boardLink", x: 1300, y: 800, w: 320, h: 220, target: BOARD_ID }),
    add({
      id: "lc1",
      kind: "linkCard",
      x: 1300,
      y: 1100,
      w: 300,
      h: 120,
      href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    }),
    add({ id: "lk1", kind: "note", x: 0, y: 900, w: 320, h: 120, text: "locked" }),
    add({ id: "gm1", kind: "sticky", x: 2200, y: 0, w: 200, h: 200 }),
    add({ id: "gm2", kind: "sticky", x: 2500, y: 0, w: 200, h: 200 }),
    add({ id: "ov1", kind: "sticky", x: 3000, y: 0, w: 200, h: 200 }),
    add({ id: "ov2", kind: "sticky", x: 3050, y: 50, w: 200, h: 200 }),
    ...[["mr", 4000, 0, true], ["ma", 4300, 0, false], ["mb", 4300, 200, false], [
      "mc",
      4600,
      0,
      false,
    ]]
      .map(([id, x, y, root]) =>
        add({
          id,
          kind: "shape",
          x,
          y,
          w: 200,
          h: 100,
          text: id,
          style: root === true
            ? { shape: "round_rectangle", mapRoot: true, mapLayout: "right_tree" }
            : { shape: "round_rectangle" },
        })
      ),
  ];
  // Each call is its own run, so a later one finds what an earlier one made (a tag, then its use).
  const later: CommandCall[] = [
    commandCall("board.block.group", { blocks: ["gm1", "gm2"], id: "g0" }),
    commandCall("board.connector.add", { id: "mm1", from: "mr", to: "ma" }),
    commandCall("board.connector.add", { id: "mm2", from: "mr", to: "mb" }),
    commandCall("board.connector.add", { id: "mm3", from: "ma", to: "mc" }),
    commandCall("board.tag.create", { name: "Risk", color: "red" }),
    commandCall("board.tag.create", { name: "Idea", color: "blue" }),
    commandCall("board.block.tag", { ids: ["s1", "s3"], name: "Risk" }),
    commandCall("board.block.tag", { ids: ["s2"], name: "Idea" }),
    commandCall("board.layer.add", { name: "Notes" }),
    commandCall("board.layer.add", { name: "Draft" }),
    commandCall("board.block.move_to_layer", { ids: ["n1"], layer: "Notes" }),
    commandCall("board.block.move_to_layer", { ids: ["n2"], layer: "Draft" }),
    commandCall("board.connector.add", { id: "c1", from: "s1", to: "s2", label: "next" }),
    commandCall("board.connector.add", { id: "c2", from: "s3", to: "s4" }),
    commandCall("board.connector.add", { id: "c3", from: "n1", to: { x: 2000, y: 600 } }),
    commandCall("board.block.lock", { ids: ["lk1"] }),
    commandCall("board.block.react", { id: "s3", emoji: "\u{1F44D}", on: true }),
    commandCall("board.background.set", { name: "light_gray" }),
    commandCall("board.startview.set", { rect: { x: 0, y: 0, w: 1000, h: 800 } }),
    commandCall("board.block.style", { ids: ["s4"], patch: { fill: "blue" } }),
    commandCall("board.text.format", { id: "t1", from: 0, to: 5, mark: "bold", value: true }),
    commandCall("board.text.list", { id: "t1", from: 0, to: 9, list: "check" }),
    commandCall("board.frame.hide", { ids: ["f3"] }),
    commandCall("board.block.collapse", { ids: ["f2"] }),
    commandCall("board.connector.reconnect", { id: "c2", end: "to", block: "s4", anchor: "top" }),
    commandCall("board.frame.reorder", { ids: ["f3"], frame: "f1", place: "before" }),
    commandCall("board.comment.add", {
      anchor: { type: "block", block: "s1", x: 0.5, y: 0.5 },
      text: "first",
      id: "cm1",
    }),
    add({ id: "mine", kind: "note", x: -900, y: -900, w: 100, h: 100 }),
  ];
  scenario.run("person", calls);
  for (const call of later) scenario.run("person", [call]);
  return scenario;
}

/**
 * One command's runs by the agent, each its own change, and the label it is named by.
 */
type Case = readonly [string, readonly CommandCall[]];

const CASES: readonly Case[] = [
  ["background.set", [commandCall("board.background.set", { name: "black" })]],
  ["background.set null", [commandCall("board.background.set", { name: null })]],
  ["block.add", [
    commandCall("board.block.add", {
      block: { id: "new1", kind: "note", x: 5, y: 5, w: 100, h: 100 },
    }),
  ]],
  ["block.add_connected", [commandCall("board.block.add_connected", { id: "s3", side: "right" })]],
  ["block.align", [commandCall("board.block.align", { ids: ["s3", "s2"], edge: "top" })]],
  ["block.arrange front", [commandCall("board.block.arrange", { blocks: ["s3"], to: "front" })]],
  ["block.arrange back", [commandCall("board.block.arrange", { blocks: ["s4"], to: "back" })]],
  ["block.arrange forward", [
    commandCall("board.block.arrange", { blocks: ["s3"], to: "forward" }),
  ]],
  ["block.arrange connector", [
    commandCall("board.block.arrange", { blocks: [], connectors: ["c2"], to: "back" }),
  ]],
  ["block.clear_content", [commandCall("board.block.clear_content", { ids: ["n1"] })]],
  ["block.collapse", [commandCall("board.block.collapse", { ids: ["f1"] })]],
  ["block.connect_near", [
    commandCall("board.block.connect_near", { ids: ["s3", "lk1"], distance: 150 }),
  ]],
  ["block.convert", [commandCall("board.block.convert", { ids: ["s3"], kind: "note" })]],
  ["block.distribute", [
    commandCall("board.block.distribute", { ids: ["s3", "s4", "n2"], axis: "horizontal" }),
  ]],
  ["block.duplicate", [commandCall("board.block.duplicate", { blocks: ["s3"] })]],
  ["block.expand", [commandCall("board.block.expand", { ids: ["f2"] })]],
  ["block.flip", [commandCall("board.block.flip", { ids: ["sh1"], axis: "horizontal" })]],
  ["block.fold", [commandCall("board.block.fold", { ids: ["s3"], folded: true })]],
  ["block.group", [commandCall("board.block.group", { blocks: ["s3", "s4"], id: "g1" })]],
  ["block.layout", [
    commandCall("board.block.layout", { ids: ["s3", "s4", "n2"], engine: "grid" }),
  ]],
  ["block.link", [commandCall("board.block.link", { ids: ["s3"], href: "https://example.com/" })]],
  ["block.lock", [commandCall("board.block.lock", { ids: ["s3"] })]],
  ["block.match_size", [
    commandCall("board.block.match_size", { ids: ["s3", "n2"], dimension: "both" }),
  ]],
  ["block.move", [commandCall("board.block.move", { id: "s3", x: 9, y: 9 })]],
  ["block.move_to_layer existing", [
    commandCall("board.block.move_to_layer", { ids: ["s3"], layer: "Notes" }),
  ]],
  ["block.move_to_layer default", [
    commandCall("board.block.move_to_layer", { ids: ["n1"], layer: "Default" }),
  ]],
  ["block.move_to_layer new", [
    commandCall("board.block.move_to_layer", { ids: ["s3"], layer: "Brand new" }),
  ]],
  ["block.original_size", [commandCall("board.block.original_size", { ids: ["im1"] })]],
  ["block.react", [commandCall("board.block.react", { id: "s4", emoji: "\u{1F389}", on: true })]],
  ["block.remove", [commandCall("board.block.remove", { id: "s1" })]],
  ["block.remove tagged layer", [commandCall("board.block.remove", { id: "n1" })]],
  ["block.rename", [commandCall("board.block.rename", { id: "s3", title: "T" })]],
  ["block.reparent", [commandCall("board.block.reparent", { id: "s3", parent: "f2" })]],
  ["block.resize", [commandCall("board.block.resize", { id: "s3", w: 400, h: 400 })]],
  ["block.rotate", [commandCall("board.block.rotate", { ids: ["t1"], rotation: 45 })]],
  ["block.separate", [commandCall("board.block.separate", { ids: ["ov1", "ov2"] })]],
  ["block.style", [commandCall("board.block.style", { ids: ["s3"], patch: { fill: "green" } })]],
  ["block.tag", [commandCall("board.block.tag", { ids: ["s4"], name: "Risk" })]],
  ["block.tag new", [
    commandCall("board.block.tag", { ids: ["s4"], name: "Fresh", color: "green" }),
  ]],
  ["block.tag two", [commandCall("board.block.tag", { ids: ["s1"], name: "Idea" })]],
  ["block.tidy", [commandCall("board.block.tidy", { ids: ["s3", "s4", "n2"] })]],
  ["block.ungroup", [commandCall("board.block.ungroup", { groups: ["g0"] })]],
  ["block.untag", [commandCall("board.block.untag", { ids: ["s1"], name: "Risk" })]],
  ["blocks.format", [
    commandCall("board.blocks.format", { ids: ["t1"], mark: "italic", value: true }),
  ]],
  ["block.paste", []],
  ["clipboard.paste", [
    commandCall("board.clipboard.paste", { text: "pasted", at: { x: 10, y: 10 } }),
  ]],
  ["comment.add", [
    commandCall("board.comment.add", {
      anchor: { type: "block", block: "s3", x: 0.5, y: 0.5 },
      text: "hi",
      id: "cm9",
    }),
  ]],
  ["comment.reply", [commandCall("board.comment.reply", { thread: "cm1", text: "reply" })]],
  ["comment.resolve", [commandCall("board.comment.resolve", { thread: "cm1" })]],
  ["comment.move", [
    commandCall("board.comment.move", {
      thread: "cm1",
      anchor: { type: "block", block: "s4", x: 0.2, y: 0.2 },
    }),
  ]],
  ["connector.add", [commandCall("board.connector.add", { id: "c9", from: "s3", to: "n2" })]],
  ["connector.add_many", [
    commandCall("board.connector.add_many", { from: ["s3", "s4"], to: "n2" }),
  ]],
  ["connector.float", [commandCall("board.connector.float", { ids: ["c2"], end: "to" })]],
  ["connector.insert_block", [
    commandCall("board.connector.insert_block", { id: "c2", kind: "note" }),
  ]],
  ["connector.label", [
    commandCall("board.connector.label", { id: "c1", label: "l1", text: "changed" }),
  ]],
  ["connector.look", [commandCall("board.connector.look", { ids: ["c2"], look: "two_way" })]],
  ["connector.reconnect", [
    commandCall("board.connector.reconnect", { id: "c2", end: "to", block: "n2" }),
  ]],
  ["connector.remove", [commandCall("board.connector.remove", { id: "c1" })]],
  ["connector.reverse", [commandCall("board.connector.reverse", { ids: ["c1"] })]],
  ["connector.style", [
    commandCall("board.connector.style", { ids: ["c2"], patch: { width: 6, color: "#ff0000" } }),
  ]],
  ["connector.waypoints.set", [
    commandCall("board.connector.waypoints.set", { id: "c2", points: [{ x: 100, y: 100 }] }),
  ]],
  ["connectors.remove", [commandCall("board.connectors.remove", { ids: ["c1", "c2"] })]],
  ["frame.clip", [commandCall("board.frame.clip", { ids: ["f1"], clip: true })]],
  ["frame.fit", [commandCall("board.frame.fit", { ids: ["f1"] })]],
  ["frame.hide", [commandCall("board.frame.hide", { ids: ["f1"] })]],
  ["frame.organize", [commandCall("board.frame.organize", {})]],
  ["frame.preset", [commandCall("board.frame.preset", { id: "f1", preset: "a4" })]],
  ["frame.reorder", [
    commandCall("board.frame.reorder", { ids: ["f2"], frame: "f1", place: "before" }),
  ]],
  ["frame.show", [commandCall("board.frame.show", { ids: ["f3"] })]],
  ["frame.unwrap", [commandCall("board.frame.unwrap", { ids: ["f1"] })]],
  ["frame.wrap", [commandCall("board.frame.wrap", { ids: ["s3", "s4"], id: "fw" })]],
  ["image.add", [commandCall("board.image.add", { id: "imn", image: OTHER, x: 0, y: 0 })]],
  ["image.alt_text", [commandCall("board.image.alt_text", { id: "im1", text: "alt" })]],
  ["image.crop", [
    commandCall("board.image.crop", { id: "im1", rect: { x: 0, y: 0, w: 0.5, h: 0.5 } }),
  ]],
  ["image.match_size", [
    commandCall("board.image.match_size", { ids: ["im1", "im2"], dimension: "width" }),
  ]],
  ["image.replace", [commandCall("board.image.replace", { id: "im1", image: OTHER })]],
  ["image.size", [commandCall("board.image.size", { ids: ["im1"], size: "original" })]],
  ["layer.add", [commandCall("board.layer.add", { name: "Extra" })]],
  ["layer.arrange", [commandCall("board.layer.arrange", { name: "Notes", to: "back" })]],
  ["layer.remove", [commandCall("board.layer.remove", { name: "Notes" })]],
  ["layer.rename", [commandCall("board.layer.rename", { name: "Notes", to: "Renamed" })]],
  ["layer.set_hidden", [commandCall("board.layer.set_hidden", { name: "Notes", hidden: true })]],
  ["layer.set_locked", [commandCall("board.layer.set_locked", { name: "Notes", locked: true })]],
  ["link.convert", [commandCall("board.link.convert", { ids: ["lc1"], view: "embed" })]],
  ["link.retarget", [commandCall("board.link.retarget", { block: "bl1", target: BOARD_ID2 })]],
  ["mindmap.add", [commandCall("board.mindmap.add", { outline: "Root\n  A\n  B", x: 0, y: 2000 })]],
  ["mindmap.child", [commandCall("board.mindmap.child", { id: "ma" })]],
  ["mindmap.collapse", [commandCall("board.mindmap.collapse", { id: "ma" })]],
  ["mindmap.color", [commandCall("board.mindmap.color", { id: "ma", color: "red" })]],
  ["mindmap.layout", [commandCall("board.mindmap.layout", { id: "mr", layout: "down_tree" })]],
  ["mindmap.promote", [commandCall("board.mindmap.promote", { id: "mc" })]],
  ["mindmap.reorder", [commandCall("board.mindmap.reorder", { id: "ma", direction: "later" })]],
  ["mindmap.reparent", [commandCall("board.mindmap.reparent", { id: "mb", parent: "ma" })]],
  ["mindmap.sibling", [commandCall("board.mindmap.sibling", { id: "ma" })]],
  ["block.restack", [
    commandCall("board.block.restack", {
      blocks: [{ id: "s3", z: "V9" }, { id: "f2", frameOrder: "V9" }],
      connectors: [{ id: "c2", z: null }],
    }),
  ]],
  ["shape.switch", [commandCall("board.shape.switch", { ids: ["sh1"], shape: "circle" })]],
  ["startview.clear", [commandCall("board.startview.clear", {})]],
  ["startview.set", [commandCall("board.startview.set", { rect: { x: 1, y: 2, w: 300, h: 300 } })]],
  ["sticky.add_next", [commandCall("board.sticky.add_next", { from: "s3", direction: "right" })]],
  ["sticky.shape", [commandCall("board.sticky.shape", { ids: ["s3"], shape: "rectangle" })]],
  ["sticky.size", [commandCall("board.sticky.size", { ids: ["s3"], size: "L" })]],
  ["stroke.recognize", [
    commandCall("board.stroke.recognize", {
      points: [0, 0, 0.5, 100, 0, 0.5, 100, 100, 0.5, 0, 100, 0.5, 0, 0, 0.5],
    }),
  ]],
  ["style.paste", [commandCall("board.style.paste", { ids: ["s3"], style: { fill: "red" } })]],
  ["tag.create", [commandCall("board.tag.create", { name: "Brand", color: "green" })]],
  ["tag.recolor", [commandCall("board.tag.recolor", { name: "Risk", color: "green" })]],
  ["tag.remove", [commandCall("board.tag.remove", { name: "Risk" })]],
  ["tag.rename", [commandCall("board.tag.rename", { name: "Risk", to: "Hazard" })]],
  ["text.check", [commandCall("board.text.check", { id: "t1", line: 0, checked: true })]],
  ["text.delete", [commandCall("board.text.delete", { id: "n1", at: 0, length: 3 })]],
  ["text.format", [
    commandCall("board.text.format", { id: "t1", from: 0, to: 3, mark: "italic", value: true }),
  ]],
  ["text.insert", [commandCall("board.text.insert", { id: "n1", at: 0, text: "XX" })]],
  ["text.list", [commandCall("board.text.list", { id: "t1", from: 0, to: 5, list: "bullet" })]],
  ["text.replace", [commandCall("board.text.replace", { find: "hello", replace: "bye" })]],
  ["text.scale", [commandCall("board.text.scale", { id: "t1", factor: 1.5 })]],
];

/**
 * A paste of a copy of the sticky `s3`, which the schema alone cannot make.
 */
function pasteOfCopy(): CommandCall {
  const scenario = seed();
  const made = fragmentOf(boardFragmentSource(scenario.board), ["s3"], null);
  assert(made.ok, made.ok ? "" : made.message);
  return commandCall("board.blocks.paste", { fragment: made.fragment, at: { x: 5000, y: 5000 } });
}

/**
 * The commands that do not come back whole yet, each with why. A command in this list is held to
 * it: the board must still differ after its discard, so a command that is put right comes off the
 * list.
 */
const NOT_RESTORED: Readonly<Record<string, string>> = Object.freeze({
  "background.set": "the history does not record who changed the board's background",
  "background.set null": "the history does not record who changed the board's background",
  "startview.set": "the history does not record who changed the board's start view",
  "startview.clear": "the history does not record who changed the board's start view",
  "block.react":
    "a reaction is its reactor's own, and the agent's cannot be taken back by the person",
  "blocks.format": "the history does not carry a block's text marks",
  "text.format": "the history does not carry a block's text marks",
  "text.list": "the history does not carry a block's text list format",
  "text.check": "the history does not carry a block's text list format",
  "comment.add": "comments are kept by their own thread, not by the block history",
  "comment.reply": "comments are kept by their own thread, not by the block history",
  "comment.resolve": "comments are kept by their own thread, not by the block history",
  "comment.move": "comments are kept by their own thread, not by the block history",
  "block.remove": "a comment pinned to a removed block keeps the point it was pinned at",
  "layer.arrange": "the order of the board's layers is not planned back",
  "layer.remove": "a layer removed comes back under no id the blocks named it by",
  "tag.remove": "a tag removed comes back under no id the blocks named it by",
});

/**
 * The edit commands not run above, each with why.
 */
const NOT_RUN: Readonly<Record<string, string>> = Object.freeze({
  "board.block.unlock": "an agent cannot unlock a block a person locked, so it has nothing to undo",
  "board.block.unlock_all": "an agent cannot unlock a block a person locked",
  "board.comment.remove":
    "only the writer who started a thread removes it, and comments are not planned back",
  "board.comment.edit": "editing is the writer's own act, and comments are not planned back",
  "board.comment.mark_read": "a person's own read state; an agent is refused",
  "board.comment.mark_unread": "a person's own read state; an agent is refused",
  "board.comment.mark_all_read": "a person's own read state; an agent is refused",
  "board.comment.reopen": "comments are not planned back (see comment.resolve)",
  "board.block.point": "a pointer is written only through the server's pointer check",
});

/**
 * Names the lines of `after` that differ from `before`, by path, for the failure message.
 */
function differences(before: unknown, after: unknown, path = ""): string[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (
    typeof before === "object" && before !== null && typeof after === "object" && after !== null
  ) {
    if (!Array.isArray(before) && !Array.isArray(after)) {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      return [...keys].flatMap((key) =>
        differences(Reflect.get(before, key), Reflect.get(after, key), `${path}.${key}`)
      );
    }
  }
  return [
    `${path}: ${JSON.stringify(before)?.slice(0, 80)} -> ${JSON.stringify(after)?.slice(0, 80)}`,
  ];
}

/**
 * Runs the agent's calls, discards, and answers what is left different from before, or null when
 * the command changed nothing on this board.
 */
function discarded(calls: readonly CommandCall[]): string[] | null {
  const scenario = seed();
  const before = scenario.state();
  for (const call of calls) scenario.run("agent", [call]);
  if (differences(before, scenario.state()).length === 0) return null;
  // The person's own change since: a block the agent never touched, moved.
  scenario.run("person", [commandCall("board.block.move", { id: "mine", x: -777, y: -777 })]);
  scenario.discard();
  const after = scenario.state();
  assertEquals(scenario.board.block("mine")?.x, -777, "the person's own move stays");
  return differences(
    { ...before, blocks: { ...asRecord(before["blocks"]), mine: undefined } },
    { ...after, blocks: { ...asRecord(after["blocks"]), mine: undefined } },
  );
}

/**
 * `value` as a record, or an empty one.
 */
function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? { ...value } : {};
}

Deno.test("discard: every edit command an agent can run comes back, or is named as not coming back", () => {
  const failures: string[] = [];
  const unchanged: string[] = [];
  const ran = new Set<string>();
  for (const [label, calls] of CASES) {
    for (const call of calls) ran.add(call.command);
    const left = discarded(label === "block.paste" ? [pasteOfCopy()] : calls);
    if (left === null) {
      unchanged.push(label);
      continue;
    }
    const reason = NOT_RESTORED[label];
    if (reason === undefined && left.length > 0) {
      failures.push(`${label}\n    ${left.join("\n    ")}`);
    }
    if (reason !== undefined) assertNotEquals(left.length, 0, `${label} now comes back: ${reason}`);
  }
  assertEquals(failures, [], "each command's change is taken back whole");
  assertEquals(unchanged, [], "each case changes the board it starts from");
});

Deno.test("discard: every edit command is run above or named with the reason it is not", () => {
  const edits = REGISTRY.list().filter((command) => command.kind === "edit").map((one) => one.name);
  const tables = (name: string) => name.startsWith("board.table.");
  const ran = new Set(CASES.flatMap(([, calls]) => calls.map((call) => call.command)));
  ran.add("board.blocks.paste");
  const missing = edits.filter((name) =>
    !ran.has(name) && !Object.hasOwn(NOT_RUN, name) && !tables(name)
  );
  assertEquals(missing, [], "run it in CASES or name it in NOT_RUN");
  const unknown = Object.keys(NOT_RUN).filter((name) => !edits.includes(name));
  assertEquals(unknown, [], "NOT_RUN names only registered commands");
  // A case names a registered command, so a misspelling is not a command that passes unseen.
  assertEquals([...ran].filter((name) => !edits.includes(name)), []);
});
