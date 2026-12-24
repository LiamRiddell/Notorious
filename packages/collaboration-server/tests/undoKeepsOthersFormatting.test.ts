/**
 * Taking an author's work back from a text somebody else formatted, or from a block whose type
 * somebody switched (`discardWriting.ts`, ADR-0671, #3999). The author's words go back and the ticks,
 * the bold and the lists others put on since stay, each on the line with the same words. A line the
 * author wrote and somebody ticked stays. A switch of type never costs the rest of the undo, whatever
 * the author had done to the block, and what the new type doesn't take is counted as kept. One emoji
 * turned into another goes back whole. Random histories of two writers are held to all of it.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { type Block, Board, BoardHistoryReader, seededRandom } from "@notorious/model";
import { CONVERTIBLE_KINDS, type ConvertibleKind } from "@notorious/model/blocks";
import { createRegistry } from "@notorious/commands";
import type { CommandCall } from "@notorious/protocol";
import { applyOperations } from "../src/applyOperations.ts";
import { type AuthorUndoPlan, planAuthorUndo } from "../src/boardAuthorUndo.ts";
import { writeCommitMessage } from "../src/commitMessage.ts";
import { textCalls } from "../src/discardWriting.ts";
import { ReplayIndex } from "../src/replayIndex.ts";
import { planRun } from "../src/run.ts";
import { TAG_STAND_IN } from "./tagStandIn.ts";

const REGISTRY = createRegistry([TAG_STAND_IN]);
const AGENT = { kind: "agent" as const, name: "Toolio" };
const SAM = { kind: "person" as const, name: "Sam" };
const BASE = Date.UTC(2026, 11, 1, 12);
const MINUTE = 60_000;
const ID = "text";
const GONE = "gone";

/**
 * Who makes a change.
 */
type Author = typeof AGENT | typeof SAM;

/**
 * One call of a command.
 */
function call(command: string, input: Record<string, unknown>): CommandCall {
  return { command, input };
}

/**
 * A board the person and an agent change with commands, each run its own change, with a sticky the
 * agent deletes in the turn under test, so an undo that is refused whole is seen.
 */
class Shared {
  readonly board = Board.create();
  #step = 0;
  /**
   * How many changes were made before the agent's turn.
   */
  before = 0;

  by(author: Author, ...calls: readonly CommandCall[]): this {
    const operations = planRun(REGISTRY, this.board, calls);
    applyOperations(this.board, operations, this.#message(author), author);
    return this;
  }

  #message(author: Author): string {
    return writeCommitMessage(author, null, null, ++this.#step);
  }

  /**
   * The board's two tags and its two blocks: `block` over the block the tests change, and the sticky.
   */
  start(block: Record<string, unknown>): this {
    this.board.setTag({ id: "t-old", name: "Old", color: "red" });
    this.board.setTag({ id: "t-new", name: "New", color: "blue" });
    this.board.commit(this.#message(SAM));
    const place = { x: 0, y: 0, w: 240, h: 160 };
    return this.by(
      SAM,
      call("board.block.add", { block: { id: ID, ...place, ...block } }),
      call("board.block.add", { block: { id: GONE, kind: "sticky", ...place, x: 900 } }),
    );
  }

  /**
   * The agent's turn: each of `calls` a change of its own, and the sticky deleted.
   */
  turn(...calls: readonly CommandCall[]): this {
    this.before = this.#step;
    for (const each of calls) this.by(AGENT, each);
    return this.by(AGENT, call("board.block.remove", { id: GONE }));
  }

  /**
   * Takes the agent's turn back as the person, and fails unless the sticky is there again.
   */
  undo(): AuthorUndoPlan {
    const reader = BoardHistoryReader.open(this.board.document.exportSnapshot());
    const index = new ReplayIndex();
    let position = 0;
    while (!reader.done) {
      for (const change of reader.read(500)) {
        index.add({ ...change, time: BASE + position++ * MINUTE });
      }
    }
    reader.free();
    const plan = planAuthorUndo(index, AGENT, BASE + this.before * MINUTE);
    for (const calls of [plan.calls, plan.afterwards]) {
      if (calls.length > 0) this.by(SAM, ...calls);
    }
    assert(this.board.hasBlock(GONE), "the sticky the agent deleted is back");
    return plan;
  }

  get block(): Block {
    return present(this.board.block(ID), "the block");
  }

  /**
   * The block's lines: the words of each, the list item it is and whether all of it is bold.
   */
  get parts(): { readonly words: string; readonly item: string; readonly bold: boolean }[] {
    const { text, marks = [], lines = [] } = this.block;
    let start = 0;
    return text.split("\n").map((words, line) => {
      const [from, to] = [start, start + words.length];
      start = to + 1;
      const item = lines.find((each) => each.line === line)?.list ?? "plain";
      const bold = marks.some((mark) => mark.mark === "bold" && mark.from <= from && mark.to >= to);
      return { words, item, bold };
    });
  }

  /**
   * The lines as a person reads them: a tick, a box or a bullet, then the words, bold ones between
   * stars.
   */
  get lines(): string[] {
    const signs: Record<string, string> = { checked: "[x] ", check: "[ ] ", bullet: "- " };
    return this.parts.map(({ words, item, bold }) =>
      `${signs[item] ?? ""}${bold ? `*${words}*` : words}`
    );
  }
}

/**
 * A checklist whose lines are `words`, none ticked.
 */
function checklist(...words: readonly string[]): Record<string, unknown> {
  const lines = words.map((_words, line) => ({ line, list: "check" }));
  return { kind: "textBlock", text: words.join("\n"), lines };
}

/**
 * The call that writes `words` in place of `old`.
 */
function reword(find: string, replace: string): CommandCall {
  return call("board.text.replace", { find, replace, ids: [ID] });
}

/**
 * The call that turns over the box of line `line`.
 */
function tick(line: number): CommandCall {
  return call("board.text.check", { id: ID, line });
}

/**
 * The call that adds a line after the first of the checklist below, the next one keeping its box.
 */
const ADD_TAPE = call("board.text.insert", {
  id: ID,
  at: 14,
  text: "Buy tape\n",
  marks: [],
  lines: [{ line: 1, list: "check" }],
});

/**
 * A turn of the agent's on a checklist of three, what the person did to it afterwards, and how it reads
 * once the turn is undone.
 */
interface Beside {
  readonly name: string;
  readonly turn: readonly CommandCall[];
  readonly since: readonly CommandCall[];
  readonly reads: readonly string[];
  readonly kept: number;
}

const BESIDE: readonly Beside[] = [
  {
    name: "another line ticked",
    turn: [reword("red paint", "white paint")],
    since: [tick(1)],
    reads: ["[ ] Buy red paint", "[x] Call Rosa", "[ ] Ring Tom"],
    kept: 0,
  },
  {
    name: "the line between two reworded ones ticked",
    turn: [reword("red paint", "white paint"), reword("Ring Tom", "Ring Anna")],
    since: [tick(1)],
    reads: ["[ ] Buy red paint", "[x] Call Rosa", "[ ] Ring Tom"],
    kept: 0,
  },
  {
    name: "the line after one the agent added ticked",
    turn: [ADD_TAPE],
    since: [tick(2)],
    reads: ["[ ] Buy red paint", "[x] Call Rosa", "[ ] Ring Tom"],
    kept: 0,
  },
  {
    name: "the line after one the agent deleted ticked",
    turn: [call("board.text.delete", { id: ID, at: 0, length: 14 })],
    since: [tick(0)],
    reads: ["[ ] Buy red paint", "[x] Call Rosa", "[ ] Ring Tom"],
    kept: 0,
  },
  {
    name: "another line made bold",
    turn: [reword("red paint", "white paint")],
    since: [call("board.text.format", { id: ID, from: 26, to: 34, mark: "bold", value: true })],
    reads: ["[ ] Buy red paint", "[ ] Call Rosa", "[ ] *Ring Tom*"],
    kept: 0,
  },
  {
    name: "the agent's own line ticked, which stays with its tick",
    turn: [reword("red paint", "white paint")],
    since: [tick(0)],
    reads: ["[x] Buy white paint", "[ ] Call Rosa", "[ ] Ring Tom"],
    kept: 1,
  },
  {
    name: "a line the agent added ticked, which stays with its tick",
    turn: [ADD_TAPE],
    since: [tick(1)],
    reads: ["[ ] Buy red paint", "[x] Buy tape", "[ ] Call Rosa", "[ ] Ring Tom"],
    kept: 1,
  },
  {
    name: "a tick of the agent's taken off, and its other one still there",
    turn: [tick(0), tick(1)],
    since: [tick(0)],
    reads: ["[ ] Buy red paint", "[ ] Call Rosa", "[ ] Ring Tom"],
    kept: 0,
  },
  {
    name: "two lines the agent swapped, one of them ticked, which stay swapped",
    turn: [reword("Call Rosa", "Zz"), reword("Ring Tom", "Call Rosa"), reword("Zz", "Ring Tom")],
    since: [tick(2)],
    reads: ["[ ] Buy red paint", "[ ] Ring Tom", "[x] Call Rosa"],
    kept: 1,
  },
];

for (const { name, turn, since, reads, kept } of BESIDE) {
  Deno.test(`undo beside others: ${name}`, () => {
    const shared = new Shared().start(checklist("Buy red paint", "Call Rosa", "Ring Tom"));
    const plan = shared.turn(...turn).by(SAM, ...since).undo();
    assertEquals(shared.lines, [...reads]);
    assertEquals([plan.changes, plan.kept], [turn.length + 1, kept]);
  });
}

Deno.test("undo beside others: a text the agent wrote in again after a tick stays as it is", () => {
  const shared = new Shared().start(checklist("Buy red paint", "Call Rosa"));
  shared.turn(reword("red paint", "white paint")).by(SAM, tick(1)).by(AGENT, reword("Buy", "Get"));
  assertEquals(shared.undo().kept, 1);
  assertEquals(shared.lines, ["[ ] Get white paint", "[x] Call Rosa"]);
});

Deno.test("undo beside others: a block the agent reworded and then deleted comes back with the tick", () => {
  const shared = new Shared().start(checklist("Buy red paint", "Call Rosa"));
  shared.turn(reword("red paint", "white paint")).by(SAM, tick(1));
  shared.by(AGENT, call("board.block.remove", { id: ID })).undo();
  assertEquals(shared.lines, ["[ ] Buy red paint", "[x] Call Rosa"]);
  // One whose type the person switched first comes back as that type takes it.
  const bold = { kind: "sticky", text: "Buy paint", marks: [{ from: 0, to: 9, mark: "bold" }] };
  const other = new Shared().start(bold).turn(reword("Buy", "Get"));
  other.by(SAM, call("board.block.convert", { ids: [ID], kind: "note" }));
  other.by(AGENT, call("board.block.remove", { id: ID })).undo();
  assertEquals([other.block.kind, ...other.lines], ["note", "Buy paint"]);
});

Deno.test("undo beside others: one emoji turned into another goes back whole", () => {
  // These two share their first half, as most colored circles and faces do.
  const [amber, green] = [0x1f7e0, 0x1f7e2].map((code) => String.fromCodePoint(code));
  const shared = new Shared().start({ kind: "sticky", text: `Paint ${amber} drying` });
  assertEquals(shared.turn(reword(`${amber}`, `${green}`)).undo().kept, 0);
  assertEquals(shared.block.text, `Paint ${amber} drying`);
  // At the end, and with one of them there twice, where the halves meet on both sides.
  for (const [now, target] of [[`a${amber}`, `a${green}`], [`${amber}`, `${green}${amber}`]]) {
    for (const { input } of textCalls("b", `${now}`, `${target}`)) {
      const written = String(Reflect.get(Object(input), "text") ?? "");
      assertEquals(written.isWellFormed(), true);
    }
  }
});

/**
 * What an agent may have done to a block before its type is switched, on a block the person had made
 * so (`was`, and `first` after it): each is tried from every type to every other, and skipped only where the type can't be so.
 */
const TOUCHED: readonly {
  readonly name: string;
  readonly was: Record<string, unknown>;
  readonly first?: CommandCall;
  readonly turn: CommandCall;
}[] = [
  {
    name: "a word reworded beside a bold one",
    was: { marks: [{ from: 4, to: 7, mark: "bold" }] },
    turn: reword("Buy", "Get"),
  },
  {
    name: "a word made italic beside a bold one",
    was: { marks: [{ from: 4, to: 7, mark: "bold" }] },
    turn: call("board.text.format", { id: ID, from: 0, to: 3, mark: "italic", value: true }),
  },
  {
    name: "the bold taken off",
    was: { marks: [{ from: 4, to: 7, mark: "bold" }] },
    turn: call("board.text.format", { id: ID, from: 0, to: 13, mark: "bold", value: null }),
  },
  {
    name: "a colored word deleted",
    was: { marks: [{ from: 4, to: 7, mark: "color", value: "red" }] },
    turn: call("board.text.delete", { id: ID, at: 3, length: 4 }),
  },
  {
    name: "a colored checklist reworded",
    was: {
      marks: [{ from: 4, to: 7, mark: "color", value: "red" }],
      lines: [{ line: 0, list: "check" }],
    },
    turn: reword("Buy", "Get"),
  },
  {
    name: "the boxes taken off a checklist",
    was: { lines: [{ line: 0, list: "check" }] },
    turn: call("board.text.list", { id: ID, from: 0, to: 0, list: null }),
  },
  {
    name: "a title changed",
    was: { title: "Shopping" },
    turn: call("board.block.rename", { id: ID, title: "Errands" }),
  },
  {
    name: "a turn taken off",
    was: { rotation: 20 },
    turn: call("board.block.rotate", { ids: [ID], rotation: 0 }),
  },
  {
    name: "a fold opened",
    was: { collapsed: true },
    turn: call("board.block.expand", { ids: [ID] }),
  },
  {
    name: "a tag put on beside another",
    was: {},
    first: call("board.block.tag", { ids: [ID], name: "Old" }),
    turn: call("board.block.tag", { ids: [ID], name: "New" }),
  },
  {
    name: "a color of its own",
    was: {},
    turn: call("board.block.style", { ids: [ID], patch: { fill: "blue" } }),
  },
];

/**
 * Whether the board took every edit `edits` makes. A type that can't be so refuses one, as a sticky
 * does a bullet; any other error is a fault.
 */
function taken(edits: () => unknown): boolean {
  try {
    edits();
    return true;
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "OperationError") throw error;
    return false;
  }
}

/**
 * A board with a block of `from` made so, touched by the agent and switched to `to` by the person, or
 * null when a block of that type can't be so.
 */
function switched(
  from: ConvertibleKind,
  to: ConvertibleKind,
  { was, first, turn }: (typeof TOUCHED)[number],
): Shared | null {
  const shared = new Shared();
  const made = taken(() => {
    shared.start({ kind: from, text: "Buy red paint", ...was });
    if (first !== undefined) shared.by(SAM, first);
    shared.turn(turn);
    shared.by(SAM, call("board.block.convert", { ids: [ID], kind: to }));
  });
  return made ? shared : null;
}

for (const touched of TOUCHED) {
  Deno.test(`undo after a switch of type: ${touched.name} never costs the rest of the undo`, () => {
    let tried = 0;
    for (const from of CONVERTIBLE_KINDS) {
      for (const to of CONVERTIBLE_KINDS.filter((kind) => kind !== from)) {
        const shared = switched(from, to, touched);
        if (shared === null) continue;
        tried++;
        shared.undo();
        assertEquals(shared.block.kind, to, `${from} to ${to}`);
      }
    }
    assert(tried >= 2, `${tried} switches could be tried`);
  });
}

Deno.test("undo after a switch of type: the words go back without what the new type doesn't take", () => {
  const bold = {
    kind: "sticky",
    text: "Buy red paint",
    marks: [{ from: 0, to: 13, mark: "bold" }],
  };
  const shared = new Shared().start(bold).turn(reword("red", "white"));
  shared.by(SAM, call("board.block.convert", { ids: [ID], kind: "note" }));
  assertEquals(shared.undo().kept, 0);
  assertEquals(shared.lines, ["Buy red paint"]);
  // A text block takes the same marks, so there they go back too.
  const other = new Shared().start(bold).turn(reword("red", "white"));
  other.by(SAM, call("board.block.convert", { ids: [ID], kind: "textBlock" }));
  assertEquals(other.undo().kept, 0);
  assertEquals(other.lines, ["*Buy red paint*"]);
});

Deno.test("undo after a switch of type: a checklist whose boxes became words stays as it is", () => {
  const shared = new Shared().start(checklist("Buy red paint", "Call Rosa"));
  shared.turn(reword("red", "white"));
  shared.by(SAM, call("board.block.convert", { ids: [ID], kind: "note" }));
  assertEquals(shared.undo().kept, 1);
  assertEquals(shared.lines, ["- [ ] Buy white paint", "- [ ] Call Rosa"]);
});

/**
 * One edit of the agent's or the person's on the checklist, by a number from 0 to 1. The person only
 * formats, so nothing but formatting of theirs is at stake.
 */
function randomEdit(
  shared: Shared,
  agent: boolean,
  random: () => number,
  step: number,
): CommandCall {
  const { text } = shared.block;
  const words = text.split("\n");
  const line = Math.floor(random() * words.length);
  const start = words.slice(0, line).reduce((sum, each) => sum + each.length + 1, 0);
  const end = start + (words[line]?.length ?? 0);
  const roll = random();
  // Both tick, bold and make lists; the agent also adds, deletes and rewords lines.
  if (agent && roll < 0.3) {
    return call("board.text.insert", { id: ID, at: start, text: `New ${step}\n` });
  }
  if (agent && roll < 0.5 && words.length > 2 && line > 0) {
    return call("board.text.delete", { id: ID, at: start - 1, length: end - start + 1 });
  }
  if (agent && roll < 0.7) {
    return call("board.text.insert", { id: ID, at: end, text: ` ${step}` });
  }
  if (roll < 0.8) {
    const list = ["check", "checked", "bullet", null][Math.floor(random() * 4)];
    return call("board.text.list", { id: ID, from: start, to: start, list });
  }
  const value = random() < 0.7 ? true : null;
  return call("board.text.format", { id: ID, from: start, to: end, mark: "bold", value });
}

Deno.test("undo beside others: random turns never lose what the person did since, nor get refused", () => {
  let wentBack = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const random = seededRandom(seed);
    const words = Array.from({ length: 5 }, (_, line) => `Line ${line}`);
    const shared = new Shared().start(checklist(...words));
    shared.turn(randomEdit(shared, true, random, 0));
    for (let step = 1; step < 4; step++) shared.by(AGENT, randomEdit(shared, true, random, step));
    const left = shared.parts;
    for (let step = 0; step < 3; step++) shared.by(SAM, randomEdit(shared, false, random, step));
    const [now, stayed] = [shared.parts, shared.lines];
    const { kept } = shared.undo();
    // What the person changed since the agent is so afterwards too, on the line with those words.
    for (const [line, { words: on, item, bold }] of now.entries()) {
      const after = shared.parts.find((each) => each.words === on);
      if (item !== left[line]?.item) assertEquals(after?.item, item, `seed ${seed}: ${on}`);
      if (bold !== left[line]?.bold) assertEquals(after?.bold, bold, `seed ${seed}: ${on}`);
    }
    // The words are the ones from before, or all of the text stayed and the undo says so.
    if (shared.block.text !== words.join("\n")) {
      assertEquals([kept, shared.lines], [1, stayed], `seed ${seed}`);
      continue;
    }
    wentBack++;
    // Then a line the person left alone is as it was before the turn.
    for (const { words: on, item, bold } of shared.parts) {
      const place = now.findIndex((each) => each.words === on);
      const [theirs, ours] = [now[place], left[place]];
      if (theirs?.item === ours?.item) assertEquals(item, "check", `seed ${seed}: ${on}`);
      if (theirs?.bold === ours?.bold) assertEquals(bold, false, `seed ${seed}: ${on}`);
    }
  }
  assert(wentBack > 30, `the words went back in ${wentBack} of 150`);
});

Deno.test("undo after a switch of type: random turns are undone whatever the block became since", () => {
  let changed = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const random = seededRandom(seed);
    const shared = new Shared().start(checklist("Line 0", "Line 1", "Line 2")).turn();
    // The two take turns at the block, and the person switches its type now and then.
    for (let step = 0; step < 8; step++) {
      const kind = present(CONVERTIBLE_KINDS[Math.floor(random() * 3)], "a type");
      const agent = random() < 0.6;
      const edit = !agent && random() < 0.6
        ? call("board.block.convert", { ids: [ID], kind })
        : randomEdit(shared, agent, random, step);
      if (taken(() => shared.by(agent ? AGENT : SAM, edit))) changed++;
    }
    const { kind } = shared.block;
    shared.undo();
    assertEquals(shared.block.kind, kind, `seed ${seed}`);
  }
  assert(changed > 600, `${changed} edits were taken`);
});
