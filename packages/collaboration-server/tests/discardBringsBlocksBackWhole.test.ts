/**
 * Taking a thread's work back brings a block the thread removed back whole (#834): its text with its
 * bold, links, bullets and ticks (#3999), its style, turn, link, board link target, frame options, points, picture, fold, lock, layer and tags, as
 * it was just before the thread removed it. Its tags go on in a further run with its lock after
 * them; a tag the board no longer has is left out and named, and a layer the board no longer has
 * or that is locked leaves the block on Default and is named. A fold goes back in
 * the run that draws the connector it needs (#4486). The plan reads back through the
 * history worker's schema, a thinned board names its tags from the cut, and hostile ids are data.
 */
import "#sticky-kind";
import "./strokeStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader, CrdtDocument, type HistoryBlock } from "@notorious/model";
import { createRegistry } from "@notorious/commands";
import { TAG_STAND_IN } from "./tagStandIn.ts";
import {
  type CommandCall,
  MAX_OPERATION_TEXT,
  MAX_OPERATIONS,
  MAX_RUN_OPERATIONS,
  MAX_STROKE_POINTS,
  parseReplayReply,
  STROKE_POINT_SIZE,
} from "@notorious/protocol";
import { readCommitMessage, writeCommitMessage } from "../src/commitMessage.ts";
import { applyOperations } from "../src/applyOperations.ts";
import { ReplayIndex } from "../src/replayIndex.ts";
import { planRun } from "../src/run.ts";
import { addInput, FOLLOW_UP_BLOCKS, idCalls } from "../src/discardCalls.ts";
import type { DiscardPlan } from "../src/discardPlan.ts";
import { planAuthorUndo } from "../src/boardAuthorUndo.ts";
import { planRestore } from "../src/boardRestore.ts";
import { planDiscard } from "../src/threadDiscard.ts";
import { ReplayHost } from "../module.ts";

const AGENT = "t-agent-1";
const PERSON = { kind: "person" as const, name: "Sam" };
const BOARD = "01JB8Q00000000000000000BEN";
const GONE_BOARD = "01JB8Q00000000000000000GNE";
const PICTURE = { asset: `${"a".repeat(64)}.png`, width: 640, height: 480 };

/**
 * Every command of the shared packages, and a stand-in for the tags plugin's `board.block.tag`,
 * which the plan's further run names (ADR-0364).
 */
const REGISTRY = createRegistry([TAG_STAND_IN]);

/**
 * A board whose changes are made by the person or by the agent working in AGENT, each change
 * its own history step.
 */
class Scenario {
  readonly board = Board.create();
  #step = 0;

  /**
   * One change by the agent when `agent` is true, or by the person.
   */
  by(agent: boolean, edit: (board: Board) => void): this {
    edit(this.board);
    const author = agent ? { kind: "agent" as const, name: AGENT } : PERSON;
    this.board.commit(writeCommitMessage(author, null, agent ? AGENT : null, ++this.#step));
    return this;
  }

  /**
   * The board's history as a replay index.
   */
  index(): ReplayIndex {
    return indexOf(this.board.document.exportSnapshot());
  }

  /**
   * Plans taking the agent's work back and runs it as the core does: the calls at most
   * MAX_OPERATIONS a change, then the further run.
   */
  discard(): DiscardPlan {
    const plan = planDiscard(this.index(), AGENT);
    this.run(plan.calls);
    this.run(plan.afterwards);
    return plan;
  }

  /**
   * Runs `calls` as the person, at most MAX_OPERATIONS a change.
   */
  run(calls: readonly CommandCall[]): void {
    for (let start = 0; start < calls.length; start += MAX_OPERATIONS) {
      const chunk = calls.slice(start, start + MAX_OPERATIONS);
      const operations = planRun(REGISTRY, this.board, chunk);
      const message = writeCommitMessage(PERSON, null, null, ++this.#step);
      applyOperations(this.board, operations, message, PERSON);
    }
  }
}

/**
 * A board's history read whole into a replay index.
 */
function indexOf(bytes: Uint8Array): ReplayIndex {
  const reader = BoardHistoryReader.open(bytes);
  const index = new ReplayIndex();
  while (!reader.done) for (const change of reader.read(500)) index.add(change);
  reader.free();
  return index;
}

/**
 * The version just before the first change of `thread` in a board's history.
 */
function versionBefore(bytes: Uint8Array, thread: string): Record<string, number> {
  const reader = BoardHistoryReader.open(bytes);
  const version: Record<string, number> = {};
  let reached = false;
  while (!reader.done && !reached) {
    for (const change of reader.read(500)) {
      reached ||= readCommitMessage(change.message).thread === thread;
      const end = change.counter + change.length;
      if (!reached && end > (version[change.peer] ?? 0)) version[change.peer] = end;
    }
  }
  reader.free();
  return version;
}

/**
 * Whether `value` is a plain record, whose fields a test may read.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A sticky called `id` at `x`.
 */
function sticky(id: string, x = 0) {
  return { id, kind: "sticky" as const, x, y: 0, w: 200, h: 200, text: `Sticky ${id}` };
}

/**
 * A stroke's points: `count` points, each x, y and pressure.
 */
function strokePoints(count: number): number[] {
  return Array.from({ length: count * STROKE_POINT_SIZE }, (_, at) => {
    const point = Math.floor(at / STROKE_POINT_SIZE);
    return at % STROKE_POINT_SIZE === 2 ? 0.5 : point % 1000;
  });
}

/**
 * Sets the scene with the person, removes `removed` as the agent, takes the agent's work back,
 * and answers each removed block as it was before and as it is after, with the plan.
 */
function removedAndBack(setup: (board: Board) => void, removed: readonly string[]) {
  const scenario = new Scenario().by(false, setup);
  const before = removed.map((id) => scenario.board.block(id));
  scenario.by(true, (board) => {
    for (const id of removed) board.removeBlock(id);
  });
  const plan = scenario.discard();
  // The author and the stamps are the last writer's, so a restored block names whoever restored
  // it (#206, #227).
  const withoutAuthor = (block: ReturnType<Board["block"]>): Partial<NonNullable<typeof block>> => {
    const { author: _author, created: _created, edited: _edited, ...rest } = block ?? {};
    return rest;
  };
  return {
    before: before.map(withoutAuthor),
    after: removed.map((id) => withoutAuthor(scenario.board.block(id))),
    plan,
    scenario,
  };
}

Deno.test("discard whole: a styled, locked, turned and linked block comes back as it was", () => {
  const { before, after, plan } = removedAndBack((board) => {
    board.addBlock(sticky("a"));
    board.setStyle("a", { fill: "blue", fontSize: 24 });
    board.setLocked("a", true, PERSON);
    board.addBlock({ id: "s", kind: "textBlock", x: 300, y: 0, w: 200, h: 200, text: "Turned" });
    board.setStyle("s", { textColor: "#ff8800" });
    board.rotateBlock("s", 45);
    board.setHref("s", "https://example.com/plan");
  }, ["a", "s"]);
  assertEquals(after, before);
  // No tag goes back, so the lock is in the one run.
  assertEquals(plan.afterwards, []);
  assert(plan.calls.some((call) => call.command === "board.block.lock"));
  assertEquals([plan.tagsLeftOut, plan.layersLeftOut], [[], []]);
});

Deno.test("discard whole: a bold sticky with a link and a ticked checklist come back formatted", () => {
  const { before, after } = removedAndBack((board) => {
    board.addBlock(sticky("a"));
    board.markText("a", 0, 8, "bold", true);
    board.markText("a", 7, 8, "link", "https://example.com/plan");
    board.addBlock({ ...sticky("t", 300), kind: "textBlock", text: "Book\nCall\nPay" });
    board.setList("t", 0, 13, "check");
    board.setList("t", 5, 5, "checked", 1);
  }, ["a", "t"]);
  assertEquals(after, before);
  assertEquals([after[0]?.marks?.length, after[1]?.lines?.length], [2, 3]);
});

Deno.test("discard whole: a text longer than one command takes comes back formatted all along", () => {
  const { before, after, plan } = removedAndBack((board) => {
    board.addBlock({ ...sticky("t"), kind: "textBlock", text: "x".repeat(9) });
    // Bold up to the very end of the first command's piece, and a second piece with no mark at all,
    // which must not go on in it.
    for (let at = 0; at < 2; at++) {
      board.insertText("t", 0, "word\n".repeat(MAX_OPERATION_TEXT / 5));
    }
    board.markText("t", 0, MAX_OPERATION_TEXT, "bold", true);
    board.markText("t", 2 * MAX_OPERATION_TEXT + 1, 2 * MAX_OPERATION_TEXT + 5, "italic", true);
    board.setList("t", 2 * MAX_OPERATION_TEXT, 2 * MAX_OPERATION_TEXT, "bullet");
  }, ["t"]);
  assertEquals(plan.calls.map((call) => call.command), [
    "board.block.add",
    "board.text.insert",
    "board.text.insert",
  ]);
  assert(after[0]?.text === before[0]?.text, "the whole text");
  assertEquals([after[0]?.marks, after[0]?.lines], [before[0]?.marks, before[0]?.lines]);
});

Deno.test("discard whole: words the thread changed before it removed the block come back as they were", () => {
  const scenario = new Scenario().by(false, (board) => {
    board.addBlock(sticky("a"));
    board.markText("a", 0, 6, "bold", true);
  });
  const before = scenario.board.block("a");
  scenario.by(true, (board) => board.deleteText("a", 0, 8)).by(true, (board) => {
    board.removeBlock("a");
  });
  scenario.discard();
  const after = scenario.board.block("a");
  assertEquals([after?.text, after?.marks], [before?.text, before?.marks]);
});

Deno.test("discard whole: a stroke with the most points, a picture and a board link come back", () => {
  const { before, after } = removedAndBack((board) => {
    board.addBlock({
      id: "d",
      kind: "stroke",
      x: 0,
      y: 0,
      w: 1000,
      h: 1000,
      points: strokePoints(MAX_STROKE_POINTS),
      style: { border: "#112233", borderWidth: 4 },
    });
    // A turned text block; an image's picture and a shape come back whole too, with the app's
    // composition.
    board.addBlock({ id: "i", kind: "textBlock", x: 0, y: 0, w: 640, h: 480 });
    board.rotateBlock("i", -90);
    board.addBlock({ id: "l", kind: "boardLink", x: 0, y: 0, w: 320, h: 220, target: BOARD });
  }, ["d", "i", "l"]);
  assertEquals(after, before);
  assertEquals(after[0]?.points?.length, MAX_STROKE_POINTS * STROKE_POINT_SIZE);
});

Deno.test("discard whole: a board link to a board that is gone comes back pointing at it", () => {
  const { before, after } = removedAndBack((board) => {
    board.addBlock({ id: "l", kind: "boardLink", x: 0, y: 0, w: 320, h: 220, target: GONE_BOARD });
  }, ["l"]);
  // The board does not know which boards the vault holds; the card reads as missing there.
  assertEquals(after, before);
  assertEquals(after[0]?.target, GONE_BOARD);
});

Deno.test("discard whole: a frame keeps its preset, hidden content and clip, and holds its blocks", () => {
  const { before, after } = removedAndBack((board) => {
    board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 2000, h: 2000, title: "Trip" });
    board.setFrameOptions("f", { preset: "a4", contentHidden: true, clip: true });
    board.addBlock({ ...sticky("in", 100), parent: "f" });
  }, ["f", "in"]);
  assertEquals(after, before);
});

Deno.test("discard whole: a folded block comes back folded, with the flow it folds", () => {
  const { before, after, scenario } = removedAndBack((board) => {
    board.addBlock(sticky("a"));
    board.addBlock(sticky("b", 400));
    board.addConnector("c", "a", "b");
    board.setFolded("a", true);
  }, ["a", "b"]);
  assertEquals(after, before);
  assertEquals(after[0]?.folded, true);
  assert(scenario.board.connector("c") !== undefined);
});

/**
 * A sticky folded over another, which the agent then unfolded before it made `edit`.
 */
function unfoldedThen(edit: (board: Board) => void): Scenario {
  return new Scenario()
    .by(false, (board) => {
      board.addBlock(sticky("a"));
      board.addBlock(sticky("b", 400));
      board.addConnector("c", "a", "b");
      board.setFolded("a", true);
    })
    .by(true, (board) => {
      board.setFolded("a", false);
      edit(board);
    });
}

Deno.test("discard whole: a block still there gets its fold back with the connector it needs, in one run", () => {
  const planners = {
    restore: (index: ReplayIndex) => planRestore(index, { index: index.length - 2 }),
    undo: (index: ReplayIndex) => planAuthorUndo(index, { kind: "agent", name: AGENT }, 0),
    discard: (index: ReplayIndex) => planDiscard(index, AGENT),
  };
  const losses = {
    "the connector alone": (board: Board) => board.removeConnector("c"),
    "the block at its other end": (board: Board) => board.removeBlock("b"),
  };
  for (const [planner, plan] of Object.entries(planners)) {
    for (const [loss, edit] of Object.entries(losses)) {
      const scenario = unfoldedThen(edit);
      const { calls, afterwards } = plan(scenario.index());
      // One run, so a lock that refuses the fold refuses the connector with it.
      assertEquals(afterwards, [], `${planner}, ${loss}`);
      scenario.run(calls);
      const { board } = scenario;
      assertEquals([...board.blocks().keys()].sort(), ["a", "b"], `${planner}, ${loss}`);
      assertEquals([...board.connectors().keys()], ["c"], `${planner}, ${loss}`);
      assertEquals(board.block("a")?.folded, true, `${planner}, ${loss}`);
    }
  }
});

Deno.test("discard whole: a restore counts a block folded again over its connector", () => {
  const index = unfoldedThen((board) => board.removeConnector("c")).index();
  const plan = planRestore(index, { index: index.length - 2 });
  assertEquals(plan.blocks, { added: 0, changed: 1, removed: 0 });
  assertEquals(plan.connectors, { added: 1, changed: 0, removed: 0 });
});

Deno.test("discard whole: a fold whose connector stayed goes back alone", () => {
  const scenario = unfoldedThen(() => {});
  const plan = scenario.discard();
  assertEquals(plan.calls.map((call) => call.command), ["board.block.fold"]);
  assertEquals(plan.afterwards, []);
  assertEquals(scenario.board.block("a")?.folded, true);
  assertEquals([...scenario.board.connectors().keys()], ["c"]);
});

Deno.test("discard whole: a fold goes back before its block's lock", () => {
  const { before, after, plan } = removedAndBack((board) => {
    board.addBlock(sticky("a"));
    board.addBlock(sticky("b", 400));
    board.addConnector("c", "a", "b");
    board.setFolded("a", true);
    board.setLocked("a", true, PERSON);
  }, ["a", "b"]);
  assertEquals(after, before);
  assertEquals(plan.calls.slice(-2).map((call) => call.command), [
    "board.block.fold",
    "board.block.lock",
  ]);
  assertEquals(plan.afterwards, []);
});

Deno.test("discard whole: a fold goes back in a plan too large for one change", () => {
  // The blocks fill the first change, so the connector and the fold would share the second.
  const ids = Array.from({ length: MAX_OPERATIONS }, (_, at) => `s${1000 + at}`);
  const { after } = removedAndBack((board) => {
    for (const [at, id] of ids.entries()) board.addBlock(sticky(id, at * 300));
    board.addConnector("c", "s1000", "s1001");
    board.setFolded("s1000", true);
  }, ids);
  assertEquals(after.length, ids.length);
  assertEquals(after.find((block) => block.id === "s1000")?.folded, true);
});

Deno.test("discard whole: a tagged, locked sticky gets its tags in a further run, then its lock", () => {
  const { before, after, plan } = removedAndBack((board) => {
    board.setTag({ id: "t1", name: "Risk", color: "red" });
    board.setTag({ id: "t2", name: "Later", color: "blue" });
    board.addBlock(sticky("a"));
    board.setBlockTag("a", "t1", true);
    board.setBlockTag("a", "t2", true);
    board.setLocked("a", true, PERSON);
  }, ["a"]);
  assertEquals(after, before);
  assertEquals(after[0]?.tags, ["t2", "t1"]);
  assertEquals(plan.afterwards.map((call) => call.command), [
    "board.block.tag",
    "board.block.tag",
    "board.block.lock",
  ]);
  assert(plan.calls.every((call) => call.command !== "board.block.lock"));
});

Deno.test("discard whole: a tag renamed since goes back by its new name; one removed is named", () => {
  const scenario = new Scenario().by(false, (board) => {
    board.setTag({ id: "t1", name: "Risk", color: "red" });
    board.setTag({ id: "t2", name: "Gone", color: "blue" });
    board.addBlock(sticky("a"));
    board.setBlockTag("a", "t1", true);
    board.setBlockTag("a", "t2", true);
  });
  scenario.by(true, (board) => board.removeBlock("a"));
  scenario.by(false, (board) => {
    board.setTag({ id: "t1", name: "Danger", color: "red" });
    board.removeTag("t2");
  });
  const plan = scenario.discard();
  assertEquals(plan.tagsLeftOut, ["Gone"]);
  assertEquals(scenario.board.block("a")?.tags, ["t1"]);
  assertEquals(scenario.board.tags().map((tag) => tag.name), ["Danger"]);
});

Deno.test("discard whole: a layer removed or locked since leaves the block on Default and is named", () => {
  const scenario = new Scenario().by(false, (board) => {
    board.setLayer({ id: "l1", name: "Notes", z: "V1", hidden: false, locked: false });
    board.setLayer({ id: "l2", name: "Archive", z: "V2", hidden: false, locked: false });
    board.setLayer({ id: "l3", name: "Kept", z: "V3", hidden: true, locked: false });
    for (const [id, layer] of [["a", "l1"], ["b", "l2"], ["c", "l3"]] as const) {
      board.addBlock(sticky(id));
      board.setBlockLayer(id, layer);
    }
  });
  scenario.by(true, (board) => {
    for (const id of ["a", "b", "c"]) board.removeBlock(id);
  });
  scenario.by(false, (board) => {
    board.removeLayer("l1");
    board.setLayer({ id: "l2", name: "Archive", z: "V2", hidden: false, locked: true });
  });
  const plan = scenario.discard();
  assertEquals(plan.layersLeftOut, ["Archive", "Notes"]);
  const layers = ["a", "b", "c"].map((id) => scenario.board.block(id)?.layer);
  assertEquals(layers, [undefined, undefined, "l3"]);
});

Deno.test("discard whole: many locked and tagged blocks split their follow-ups within a run's edits", () => {
  const count = 3 * FOLLOW_UP_BLOCKS + 1;
  const ids = Array.from({ length: count }, (_, at) => `s${String(at).padStart(3, "0")}`);
  const { before, after, plan } = removedAndBack((board) => {
    board.setTag({ id: "t1", name: "Risk", color: "red" });
    for (const id of ids) {
      board.addBlock(sticky(id));
      board.setBlockTag(id, "t1", true);
      board.setLocked(id, true, PERSON);
    }
  }, ids);
  assertEquals(after, before);
  const tagCalls = plan.afterwards.filter((call) => call.command === "board.block.tag");
  const lockCalls = plan.afterwards.filter((call) => call.command === "board.block.lock");
  assertEquals([tagCalls.length, lockCalls.length], [4, 4]);
});

Deno.test("discard whole: the plan reads back through the history worker, also on a thinned board", async () => {
  const scenario = new Scenario().by(false, (board) => {
    board.setTag({ id: "t1", name: "Risk", color: "red" });
    board.setLayer({ id: "l1", name: "Notes", z: "V1", hidden: false, locked: false });
    board.addBlock(sticky("a"));
    board.setBlockTag("a", "t1", true);
    board.setBlockLayer("a", "l1");
    board.addBlock(sticky("gone-tag", 300));
    board.setTag({ id: "t2", name: "Old", color: "blue" });
    board.setBlockTag("gone-tag", "t2", true);
  }).by(false, (board) => board.moveBlock("a", 10, 10));
  scenario.by(true, (board) => {
    board.removeBlock("a");
    board.removeBlock("gone-tag");
  }).by(false, (board) => board.removeTag("t2"));
  const bytes = scenario.board.document.exportSnapshot();
  // Thinned just before the agent's change: the tags and the layer were set before the cut.
  const document = CrdtDocument.create();
  document.import(bytes);
  const thinned = document.exportThinnedSnapshot(versionBefore(bytes, AGENT));
  const reopened = CrdtDocument.create();
  reopened.import(thinned);
  assert(Object.keys(reopened.historyStart()).length > 0, "the board is thinned");
  for (const state of [bytes, thinned]) {
    const replies: unknown[] = [];
    const host = new ReplayHost((reply) => replies.push(reply), (work) => work());
    host.receive({ type: "replay.open", id: 1, session: "r1", board: BOARD, state }, 1);
    for (let round = 0; round < 50 && replies.length === 0; round++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    host.receive({ type: "replay.discard", id: 2, session: "r1", thread: AGENT }, 2);
    const reply = parseReplayReply(replies.at(-1));
    if (!reply.ok || reply.value.type !== "replay.discarded") {
      throw new Error(JSON.stringify(replies.at(-1)));
    }
    assertEquals(reply.value.tagsLeftOut, ["Old"]);
    assertEquals(reply.value.layersLeftOut, []);
    assertEquals(reply.value.afterwards, [
      { command: "board.block.tag", input: { name: "Risk", ids: ["a"] } },
    ]);
    const layers = reply.value.calls.flatMap((call) => {
      const block = isRecord(call.input) ? call.input["block"] : null;
      return isRecord(block) ? [[block["id"], block["layer"]]] : [];
    });
    assertEquals(layers.sort(), [["a", "Notes"], ["gone-tag", undefined]]);
  }
});

Deno.test("discard whole: block, tag and layer ids named like inherited properties are data", async () => {
  const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]+$/.test(word));
  await expectPrototypeUntouched(() => {
    const { before, after, plan } = removedAndBack((board) => {
      words.forEach((word, at) => {
        board.setTag({ id: word, name: `Tag ${word}`, color: "red" });
        board.setLayer({
          id: word,
          name: `Layer ${word}`,
          z: `V${at}`,
          hidden: false,
          locked: false,
        });
        board.addBlock(sticky(word, at * 300));
        board.setBlockTag(word, word, true);
        board.setBlockLayer(word, word);
      });
    }, words);
    assertEquals(after, before);
    assertEquals([plan.tagsLeftOut, plan.layersLeftOut], [[], []]);
  });
});

/**
 * A block as the history holds one, with `extra` fields.
 */
function historyBlock(extra: Partial<HistoryBlock> = {}): HistoryBlock {
  return {
    id: "a",
    kind: "sticky",
    x: 1,
    y: 2,
    w: 3,
    h: 4,
    title: "",
    parent: null,
    collapsed: false,
    style: { fill: "blue" },
    z: "a0",
    locked: false,
    lockedBy: null,
    ...extra,
  };
}

Deno.test("addInput: every field the add command takes, copied, and none it does not", () => {
  const points = [0, 0, 0.5];
  const stroke = historyBlock({
    kind: "stroke",
    style: { border: "#112233" },
    points,
    layer: "l1",
    tags: ["t1"],
    folded: true,
    locked: true,
    lockedBy: PERSON,
  });
  const input = addInput(stroke, "", "frame");
  assertEquals(input, {
    id: "a",
    kind: "stroke",
    x: 1,
    y: 2,
    w: 3,
    h: 4,
    title: "",
    text: "",
    collapsed: false,
    style: { border: "#112233" },
    parent: "frame",
    z: "a0",
    points,
  });
  // The copies share nothing with the history, so a plan never changes what the index holds.
  assert(input["points"] !== points && input["style"] !== stroke.style);
  // A block with no stacking key and no frame names neither.
  const bare = addInput(historyBlock({ z: "" }), "Hi", null);
  assertEquals(["z", "parent", "points"].filter((key) => Object.hasOwn(bare, key)), []);
  // A board link, a frame, an image and a turned, linked text block carry what makes each one.
  const link = addInput(historyBlock({ kind: "boardLink", target: BOARD }), "", null);
  assertEquals(link["target"], BOARD);
  const options = {
    kind: "frame" as const,
    preset: "a4" as const,
    contentHidden: true,
    clip: true,
  };
  const frame = addInput(historyBlock(options), "", null);
  assertEquals([frame["preset"], frame["contentHidden"], frame["clip"]], ["a4", true, true]);
  const image = addInput(historyBlock({ kind: "image", image: PICTURE }), "", null);
  assertEquals(image["image"], PICTURE);
  assert(image["image"] !== PICTURE);
  const turned = { kind: "textBlock" as const, rotation: 45, href: "https://example.com" };
  const text = addInput(historyBlock(turned), "", null);
  assertEquals([text["rotation"], text["href"]], [45, "https://example.com"]);
});

Deno.test("addInput: ids, titles and text named like inherited properties stay data", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const input = addInput(historyBlock({ id: word, title: word }), word, word);
      const read = [input["id"], input["title"], input["text"], input["parent"]];
      assertEquals(read, [word, word, word, word]);
      assert(!Object.hasOwn(input, "layer") && !Object.hasOwn(input, "tags"));
    }
  });
});

Deno.test("idCalls: at most FOLLOW_UP_BLOCKS ids a command, none for none", () => {
  assertEquals(FOLLOW_UP_BLOCKS, 20);
  assert(FOLLOW_UP_BLOCKS * MAX_OPERATIONS <= MAX_RUN_OPERATIONS);
  assertEquals(idCalls("board.block.lock", [], {}), []);
  const ids = (count: number) => Array.from({ length: count }, (_, at) => `b${at}`);
  assertEquals(idCalls("board.block.lock", ids(FOLLOW_UP_BLOCKS), {}).length, 1);
  const split = idCalls("board.block.tag", ids(FOLLOW_UP_BLOCKS + 1), { name: "Risk" });
  assertEquals(split.map((call) => call.input), [
    { name: "Risk", ids: ids(FOLLOW_UP_BLOCKS) },
    { name: "Risk", ids: ["b20"] },
  ]);
  // A hostile `extra` cannot replace the ids, and a prototype-named id is one more id.
  const hostile = idCalls("board.block.fold", ["__proto__", "constructor"], {
    folded: true,
    ids: ["x"],
  });
  assertEquals(hostile, [{
    command: "board.block.fold",
    input: { folded: true, ids: ["__proto__", "constructor"] },
  }]);
  // The most blocks a discard brings back still split within a run's edits.
  assertEquals(idCalls("board.block.lock", ids(10_000), {}).length, 10_000 / FOLLOW_UP_BLOCKS);
});

Deno.test("replay index tags and layers: each by id at every point, null before and after", () => {
  const scenario = new Scenario()
    .by(false, (board) => board.addBlock(sticky("a")))
    .by(false, (board) => {
      board.setTag({ id: "t1", name: "Risk", color: "red" });
      board.setLayer({ id: "l1", name: "Notes", z: "V1", hidden: false, locked: false });
    })
    .by(false, (board) => {
      board.setTag({ id: "t1", name: "Danger", color: "red" });
      board.setLayer({ id: "l1", name: "Notes", z: "V1", hidden: false, locked: true });
    })
    .by(false, (board) => {
      board.removeTag("t1");
      board.removeLayer("l1");
    });
  const index = scenario.index();
  // Point 0 is the board's creation and 1 the sticky: the tag and the layer come at 2.
  const tagName = (point: number) => index.tagAt("t1", point)?.name;
  const layerLocked = (point: number) => index.layerAt("l1", point)?.locked;
  assertEquals([0, 1, 2, 3, 4].map((point) => [tagName(point), layerLocked(point)]), [
    [undefined, undefined],
    [undefined, undefined],
    ["Risk", false],
    ["Danger", true],
    [undefined, undefined],
  ]);
  // Ids the board never held, named like inherited properties, and points past either end.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals([index.tagAt(word, 4), index.layerAt(word, 4)], [null, null]);
  }
  assertEquals([index.tagAt("t1", -1), index.tagAt("t1", 1e9)], [null, null]);
  assertEquals(present(index.layerAt("l1", 3)).name, "Notes");
});
