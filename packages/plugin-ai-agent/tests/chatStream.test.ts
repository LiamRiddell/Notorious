/**
 * @module
 * The reply as it is written (chatStream.ts, agent chat step 8, ADR-0538): the run topic's events
 * folded into the words so far, the steps taken and the model's note. Real and hostile paths:
 * events out of order or heard twice, of another run, in a version this page does not know, that do
 * not read, a huge number of steps, a step id repeated or ended twice, an end with a step open,
 * hidden characters, script-shaped text, prototype names and a reply past the limit.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MAX_AGENT_ANSWER } from "@notorious/protocol";
import { MAX_RUN_STEPS, RUN_PROGRESS_VERSION } from "@notorious/protocol/runProgress";
import {
  appendBlocks,
  applyRunEvent,
  blocksOf,
  cleanWords,
  type LiveState,
  liveText,
  MAX_BLOCK,
  MIN_BLOCK,
  startLive,
} from "../src/chatStream.ts";

const RUN = "run-0123456789-a";
const HEAD = { run: RUN, version: RUN_PROGRESS_VERSION };

/**
 * The events a run sends, numbered from 1 as they are given.
 */
function script() {
  let at = 0;
  return {
    text: (text: string) => ["run.text", { ...HEAD, at: ++at, text }] as const,
    start: (step: string, name = "board.block.add") =>
      ["run.step.start", { ...HEAD, at: ++at, step, name, count: 1 }] as const,
    end: (step: string, outcome = "done", sentence = "") =>
      ["run.step.end", { ...HEAD, at: ++at, step, outcome, sentence }] as const,
    note: (note: string) => ["run.note", { ...HEAD, at: ++at, note }] as const,
    over: (outcome = "answered") =>
      ["run.end", { ...HEAD, at: ++at, outcome, code: null }] as const,
  };
}

/**
 * Applies `events` to a fresh state.
 */
function play(events: ReadonlyArray<readonly [string, unknown]>, from = startLive(RUN)): LiveState {
  return events.reduce((state, [name, data]) => applyRunEvent(state, name, data), from);
}

Deno.test("blocks: the words joined are exactly the words, whatever their shape", () => {
  const shapes = [
    "",
    "one",
    "one\n\ntwo",
    "one\n\n\n\ntwo\n\n",
    "\n\n",
    "a\nb\nc",
    "\u{1F600}\n\n\u{1F600}",
    "a\n\n".repeat(40_000),
    "x".repeat(100_000),
    "word ".repeat(30_000),
    "\u{1F600}".repeat(50_000),
    `${"p".repeat(1_500)}\n\n${"q".repeat(1_500)}\n\n${"r".repeat(900)}`,
  ];
  for (const words of shapes) assertEquals(blocksOf(words).join(""), words, words.slice(0, 20));
});

Deno.test("blocks: short paragraphs are drawn together and a long stretch is cut, so the count and the size are bounded", () => {
  // Thirty-three thousand tiny paragraphs are about a hundred blocks, none of them short but the last.
  const tiny = blocksOf("a\n\n".repeat(33_333));
  assert(tiny.length <= 110, `${tiny.length} blocks`);
  assert(tiny.slice(0, -1).every((block) => block.length >= MIN_BLOCK));
  // A reply with no blank line is not one block of 100,000 characters rewritten every frame.
  for (const words of ["x".repeat(100_000), "word ".repeat(20_000), "\u{1F600}".repeat(50_000)]) {
    const cut = blocksOf(words);
    assert(cut.every((block) => block.length <= MAX_BLOCK), words.slice(0, 5));
    assert(cut.length <= 110 && cut.length >= 20, `${cut.length} blocks`);
    // No block begins or ends with half of a character.
    for (const block of cut) assertFalse(/^[\udc00-\udfff]|[\ud800-\udbff]$/.test(block));
  }
  // A paragraph break ends a block once it holds MIN_BLOCK characters.
  assertEquals(blocksOf(`${"p".repeat(1_500)}\n\nrest`), [`${"p".repeat(1_500)}\n\n`, "rest"]);
  assertEquals(blocksOf("one\n\ntwo\n\nthree"), ["one\n\ntwo\n\nthree"]);
});

Deno.test("blocks: appending in any chunks gives the blocks of the whole, and earlier blocks keep their identity", () => {
  const paragraph = `${"lorem ipsum dolor ".repeat(400)}\n\n`;
  const whole = paragraph.repeat(8) + "x".repeat(9_000) + "\u{1F600}".repeat(3_000);
  for (const size of [1_001, 7, 333, 1_000, 5_000, 16_000]) {
    let blocks: readonly string[] = [];
    for (let at = 0; at < whole.length; at += size) {
      const next = appendBlocks(blocks, whole.slice(at, at + size));
      // Every block but the last is the same string it was before, so it is not drawn again.
      for (let index = 0; index < blocks.length - 1; index++) assert(next[index] === blocks[index]);
      blocks = next;
    }
    assertEquals(blocks, blocksOf(whole), `chunks of ${size}`);
  }
});

Deno.test("blocks: a blank line split across two chunks still ends its block", () => {
  const first = `${"w".repeat(1_200)}\n`;
  const blocks = appendBlocks(appendBlocks([], first), "\nnext");
  assertEquals(blocks, [`${"w".repeat(1_200)}\n\n`, "next"]);
});

Deno.test("clean words: hidden characters go, new lines tabs and spaces stay", () => {
  assertEquals(cleanWords("a\u200bb\u202ec\r\nd\te f\u0000g"), "abc\nd\te fg");
  assertEquals(cleanWords("<script>alert(1)</script>"), "<script>alert(1)</script>");
  assertEquals(cleanWords(""), "");
});

Deno.test("a run's events are folded in order: words, a step, its end, the end", () => {
  const send = script();
  const state = play([
    send.text("Adding "),
    send.start("c1"),
    send.end("c1"),
    send.text("a note."),
    send.over(),
  ]);
  assertEquals(liveText(state), "Adding a note.");
  assertEquals(state.steps, [{
    id: "c1",
    name: "board.block.add",
    state: "done",
    board: null,
    sentence: "",
    run: RUN,
  }]);
  assertEquals(state.at, 5);
  assert(state.ended);
  assertEquals(state.refused, null);
});

Deno.test("an event heard twice or out of order is not applied again", () => {
  const send = script();
  const one = send.text("one ");
  const two = send.text("two ");
  const three = send.text("three");
  const state = play([one, two, two, three, one, two]);
  assertEquals(liveText(state), "one two three");
  // An older event after a newer one changes nothing, and gives the same object back.
  const before = play([one, two]);
  assert(applyRunEvent(before, one[0], one[1]) === before);
});

Deno.test("an event of another run is not this run's, and does not stop it", () => {
  const send = script();
  const other = { ...HEAD, run: "run-0123456789-b", at: 9, text: "FOREIGN" };
  const state = play([send.text("mine "), ["run.text", other], send.text("still mine")]);
  assertEquals(liveText(state), "mine still mine");
  assertEquals(state.refused, null);
});

Deno.test("a version the page does not know is refused by name, and nothing more is applied", () => {
  const send = script();
  const state = play([
    send.text("before "),
    ["run.text", { run: RUN, version: 2, at: 2, text: "from the future" }],
    send.text("after"),
  ]);
  assertEquals(state.refused, "version");
  assertEquals(liveText(state), "before ");
});

Deno.test("an event that does not read stops the live view and keeps what was shown", () => {
  const send = script();
  // Each case breaks one thing; the words before it stay and the words after it are never shown.
  for (
    const bad of [
      ["run.text", { ...HEAD, at: 2, text: 42 }],
      ["run.text", { ...HEAD, at: 2, text: "x", extra: true }],
      ["run.text", { ...HEAD, at: 2 }],
      ["run.text", { ...HEAD, at: -3, text: "x" }],
      ["run.step.start", { ...HEAD, at: 2, step: "", name: "x", count: 1 }],
      ["run.step.end", { ...HEAD, at: 2, step: "a", outcome: "melted", sentence: "" }],
      ["run.text", { ...HEAD, at: 2, text: "x".repeat(16_001) }],
      ["run.text", null],
      ["run.text", "run.text"],
    ] as const
  ) {
    const state = play([send.text("shown "), bad, ["run.text", {
      ...HEAD,
      at: 99,
      text: "hidden",
    }]]);
    assertEquals(
      state.refused,
      bad[1] !== null && typeof bad[1] === "object" && "version" in bad[1]
        ? "unreadable"
        : "version",
      JSON.stringify(bad),
    );
    assertEquals(liveText(state), "shown ");
  }
});

Deno.test("hostile: names that are not events, prototype words and extra fields change nothing", () => {
  const start = play([script().text("x")]);
  for (
    const name of [...PROTOTYPE_WORDS, "run.unknown", "board.patch", "", "run.text ", "RUN.TEXT"]
  ) {
    assert(applyRunEvent(start, name, { ...HEAD, at: 5, text: "no" }) === start, name);
  }
});

Deno.test("steps: a huge number is kept to the limit, a repeated id is one step, an end without a start is nothing", () => {
  const send = script();
  const events: Array<readonly [string, unknown]> = [send.end("ghost")];
  for (let at = 0; at < 5_000; at++) events.push(send.start(`call-${at}`));
  events.push(send.start("call-0"));
  const state = play(events);
  assertEquals(state.steps.length, MAX_RUN_STEPS);
  assertEquals(new Set(state.steps.map((step) => step.id)).size, MAX_RUN_STEPS);
  assert(state.steps.every((step) => step.state === "running"));
});

Deno.test("steps: a step ends once, and the end of the run closes every one still open", () => {
  const send = script();
  const state = play([
    send.start("a"),
    send.start("b"),
    send.end("a", "refused", "Not allowed."),
    send.end("a", "done"),
    send.over("stopped"),
    send.end("b", "done"),
  ]);
  assertEquals(state.steps.map((step) => [step.id, step.state]), [["a", "refused"], [
    "b",
    "closed",
  ]]);
});

Deno.test("steps: ids and names that are prototype words are text", () => {
  const send = script();
  const events = PROTOTYPE_WORDS.flatMap((
    word,
  ) => [send.start(word, word), send.end(word, "failed")]);
  const state = play(events);
  assertEquals(state.steps.map((step) => step.id), [...new Set(PROTOTYPE_WORDS)]);
  assert(state.steps.every((step) => step.state === "failed"));
});

Deno.test("the words stop at the answer's limit, hidden characters never reach them and script stays text", () => {
  const send = script();
  const events: Array<readonly [string, unknown]> = [];
  for (let sent = 0; sent <= MAX_AGENT_ANSWER + 32_000; sent += 16_000) {
    events.push(send.text("y".repeat(16_000)));
  }
  const state = play(events);
  assertEquals(state.length, MAX_AGENT_ANSWER);
  assertEquals(liveText(state).length, MAX_AGENT_ANSWER);
  const hostile = play([script().text("<img src=x onerror=alert(1)>\u202e\u200b{{__proto__}}")]);
  assertEquals(liveText(hostile), "<img src=x onerror=alert(1)>{{__proto__}}");
});

Deno.test("a note is kept until words arrive, which end a wait", () => {
  const send = script();
  assertEquals(play([send.note("waiting")]).note, "waiting");
  assertEquals(play([send.note("waiting"), send.text("Hello")]).note, null);
  assertEquals(play([send.note("no-tools"), send.text("Hello")]).note, "no-tools");
});

Deno.test("after the end nothing more is applied", () => {
  const send = script();
  const state = play([send.text("a"), send.over(), send.text("b"), send.start("late")]);
  assertEquals(liveText(state), "a");
  assertEquals(state.steps, []);
  assertFalse(state.refused !== null);
});

/**
 * A touch event for step `step`, numbered `at`.
 */
function touch(at: number, step: string, over: Record<string, unknown> = {}) {
  return [
    "run.step.touch",
    {
      ...HEAD,
      at,
      step,
      tool: "board_block_move",
      title: "Move a block",
      ids: ["a", "b", "c"],
      total: 3,
      label: "",
      kind: "",
      ...over,
    },
  ] as const;
}

Deno.test("a step's touch gives it its tool, its blocks and what the board drew of them, once", () => {
  const send = script();
  const resolve = (ids: readonly string[]) => ({
    kinds: [["sticky", ids.length] satisfies [string, number]],
    names: ["One", "Two"],
  });
  const [name, data] = send.start("c1", "call_tool");
  const opened = applyRunEvent(startLive(RUN, "B1"), name, data, resolve);
  const state = applyRunEvent(opened, ...touch(2, "c1"), resolve);
  const about = state.steps[0]?.about;
  assertEquals(about?.tool, "board_block_move");
  assertEquals(about?.ids, ["a", "b", "c"]);
  assertEquals(about?.kinds, [["sticky", 3]]);
  assertEquals(about?.names, ["One", "Two"]);
  assertEquals(state.steps[0]?.board, "B1");
  // A second touch for the same step changes nothing.
  const again = applyRunEvent(state, ...touch(3, "c1", { tool: "other_tool" }), resolve);
  assert(again.steps[0]?.about === about);
});

Deno.test("hostile: a touch for a step never begun, one ended, ids that are not plain and a kind that is script", () => {
  const send = script();
  const lonely = applyRunEvent(startLive(RUN), ...touch(1, "nope"));
  assertEquals(lonely.steps, []);
  const ended = play([send.start("c1"), send.end("c1")]);
  assert(applyRunEvent(ended, ...touch(3, "c1")).steps[0]?.about === undefined);
  const open = play([send.start("c2")]);
  const hostile = applyRunEvent(
    open,
    ...touch(4, "c2", {
      ids: ["ok", "../x", "a b", "<b>"],
      kind: "<script>",
      label: "x‮y",
    }),
  );
  assertEquals(hostile.steps[0]?.about?.ids, ["ok"]);
  assertEquals(hostile.steps[0]?.about?.kind, "");
  assertEquals(hostile.steps[0]?.about?.label, "xy");
});

Deno.test("a touch that does not read stops the live view, and a total below the ids is raised to them", () => {
  const open = play([script().start("c1")]);
  const unreadable = applyRunEvent(open, "run.step.touch", { ...HEAD, at: 2, step: "c1" });
  assertEquals(unreadable.refused, "unreadable");
  const small = applyRunEvent(open, ...touch(2, "c1", { total: 1 }));
  assertEquals(small.steps[0]?.about?.total, 3);
});

Deno.test("a refusal's sentence is kept on the step, cleaned of what cannot be seen", () => {
  const send = script();
  const state = play([send.start("c1"), send.end("c1", "refused", "Not‮ allowed.")]);
  assertEquals(state.steps[0]?.state, "refused");
  assertEquals(state.steps[0]?.sentence, "Not allowed.");
});
