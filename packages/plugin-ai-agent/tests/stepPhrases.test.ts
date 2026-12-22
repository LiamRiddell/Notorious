/**
 * @module
 * The words of a step (stepPhrases.ts, agent chat step 9, docs/features/agent-chat.md 5.11 and
 * 9.6): a present and a past phrase for each tool the table knows, the counts and kinds the board
 * drew, the tool's own title for any other, and a refused step's one sentence. Hostile paths: tool
 * names that are prototype words, script-shaped names and queries, look-alike characters,
 * 10,000 ids, a sentence of 10,000 characters, a step with nothing told.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { translate } from "../src/aiAgentWords.ts";
import type { StepAbout, StepLine } from "../src/chatSession.ts";
import {
  canShow,
  cut,
  MAX_QUOTED,
  MAX_SENTENCE,
  stepWords,
  subjectOf,
} from "../src/stepPhrases.ts";

/**
 * What a step is about, with the fields a test names.
 */
function about(over: Partial<StepAbout> = {}): StepAbout {
  return {
    tool: "board_block_move",
    title: "Move a block",
    ids: ["a", "b", "c"],
    total: 3,
    label: "",
    kind: "",
    kinds: [["sticky", 3]],
    names: [],
    ...over,
  };
}

/**
 * A step in `state`.
 */
function step(state: StepLine["state"], aboutStep?: StepAbout, over: Partial<StepLine> = {}) {
  const line: StepLine = {
    id: "c1",
    name: "call_tool",
    state,
    board: "B1",
    ...(aboutStep === undefined ? {} : { about: aboutStep }),
    ...over,
  };
  return line;
}

Deno.test("a move of three stickies reads Moved 3 stickies, and Moving 3 stickies while it runs", () => {
  assertEquals(stepWords(step("done", about()), translate).text, "Moved 3 stickies");
  assertEquals(stepWords(step("running", about()), translate).text, "Moving 3 stickies");
  assertEquals(stepWords(step("done", about()), translate).look, "done");
  assertEquals(stepWords(step("running", about()), translate).look, "working");
});

Deno.test("the subject is one kind, a mix by name, three kinds as blocks, and blocks when the board drew none", () => {
  assertEquals(
    subjectOf(about({ kinds: [["note", 1]], total: 1, ids: ["a"] }), translate),
    "1 note",
  );
  assertEquals(
    subjectOf(about({ kinds: [["note", 2], ["frame", 1]] }), translate),
    "2 notes, 1 frame",
  );
  assertEquals(
    subjectOf(about({ kinds: [["note", 1], ["frame", 1], ["shape", 1]] }), translate),
    "3 blocks",
  );
  assertEquals(subjectOf(about({ kinds: [] }), translate), "3 blocks");
  assertEquals(subjectOf(about({ kinds: [["note", 1]] }), translate), "3 blocks");
  assertEquals(
    subjectOf(about({ ids: [], total: 0, kinds: [], kind: "sticky" }), translate),
    "1 sticky",
  );
  assertEquals(subjectOf(about({ ids: [], total: 0, kinds: [], kind: "" }), translate), "1 block");
});

Deno.test("each tool in the table has a present and a past phrase", () => {
  const tools: ReadonlyArray<readonly [string, string, string]> = [
    ["board_block_read", "Reading 3 stickies", "Read 3 stickies"],
    ["board_block_add", "Adding 3 stickies", "Added 3 stickies"],
    ["board_block_move", "Moving 3 stickies", "Moved 3 stickies"],
    ["board_block_reparent", "Moving 3 stickies into a frame", "Moved 3 stickies into a frame"],
    ["board_block_style", "Restyling 3 stickies", "Restyled 3 stickies"],
    ["board_block_remove", "Removing 3 stickies", "Removed 3 stickies"],
    ["board_block_rename", "Renaming 3 stickies", "Renamed 3 stickies"],
    ["board_text_insert", "Writing text", "Wrote text"],
    ["board_frame_wrap", "Making a frame", "Made a frame"],
    ["board_connector_add", "Connecting 3 stickies", "Connected 3 stickies"],
    ["board_block_arrange", "Arranging 3 stickies", "Arranged 3 stickies"],
    ["access_request", "Asking to change this board", "Asked to change this board"],
    ["board_find", "Searching the board", "Searched the board"],
    ["vault_search", "Searching the vault", "Searched the vault"],
  ];
  for (const [tool, working, done] of tools) {
    assertEquals(stepWords(step("running", about({ tool })), translate).text, working, tool);
    assertEquals(stepWords(step("done", about({ tool })), translate).text, done, tool);
  }
});

Deno.test("a search quotes its query, cut to 40 characters, and a connector names its two ends", () => {
  const find = about({ tool: "board_find", label: "launch plan" });
  assertEquals(
    stepWords(step("done", find), translate).text,
    "Searched for \u201Claunch plan\u201D",
  );
  const long = about({ tool: "vault_search", label: "q".repeat(100) });
  const words = stepWords(step("done", long), translate).text;
  assert(words.includes("q".repeat(MAX_QUOTED)) && !words.includes("q".repeat(MAX_QUOTED + 1)));
  const link = about({ tool: "board_connector_add", names: ["Idea", "Plan"] });
  assertEquals(stepWords(step("done", link), translate).text, "Connected Idea to Plan");
});

Deno.test("a label a phrase does not quote is the muted detail beside it", () => {
  const rename = about({ tool: "board_block_rename", label: "Plan" });
  assertEquals(stepWords(step("done", rename), translate).detail, "Plan");
  assertEquals(
    stepWords(step("done", about({ tool: "board_find", label: "x" })), translate).detail,
    "",
  );
});

Deno.test("a tool the table does not know says its own title; a step with nothing told says Working", () => {
  assertEquals(
    stepWords(step("done", about({ tool: "board_things_do", title: "Do things" })), translate).text,
    "Do things",
  );
  assertEquals(stepWords(step("running"), translate).text, "Working");
  assertEquals(stepWords(step("done"), translate).text, "Finished a step");
  const lookup = step("running", undefined, { name: "describe_tool" });
  assertEquals(stepWords(lookup, translate).text, "Looking up a tool");
});

Deno.test("a refused or failed step reads its one sentence, or the catalog's, with a warning and no Show", () => {
  const refused = step("refused", about(), { sentence: "That board is locked." });
  assertEquals(stepWords(refused, translate), {
    text: "That board is locked.",
    detail: "",
    look: "warning",
  });
  assertFalse(canShow(refused));
  assertEquals(
    stepWords(step("refused", about()), translate).text,
    "The agent was not allowed to do that.",
  );
  assertEquals(
    stepWords(step("failed", about()), translate).text,
    "That step could not be finished.",
  );
  assertFalse(canShow(step("failed", about())));
});

Deno.test("a step stopped before it ended says so and warns", () => {
  const words = stepWords(step("closed", about()), translate);
  assertEquals(words.text, "Moving 3 stickies (stopped)");
  assertEquals(words.look, "warning");
});

Deno.test("Show needs the blocks, a board and a step that did not end refused", () => {
  assert(canShow(step("done", about())));
  assert(canShow(step("running", about())));
  assertFalse(canShow(step("done", about({ ids: [] }))));
  assertFalse(canShow(step("done")));
  assertFalse(canShow(step("done", about(), { board: null })));
  assertFalse(canShow({ id: "c", name: "call_tool", state: "done", about: about() }));
});

Deno.test("hostile: a tool or name that is a prototype word, script or a look-alike is words like any other", () => {
  for (const word of PROTOTYPE_WORDS) {
    const text = stepWords(step("done", about({ tool: word, title: word })), translate).text;
    assertEquals(text, word === "" ? "Working" : word.slice(0, 80));
  }
  const script = "<img src=x onerror=alert(1)>";
  assertEquals(
    stepWords(step("done", about({ tool: "board_find", label: script })), translate).text,
    `Searched for \u201C${script}\u201D`,
  );
  const lookalike = "p\u0430ypal";
  assert(
    stepWords(step("done", about({ tool: "board_find", label: lookalike })), translate).text
      .includes(lookalike),
  );
});

Deno.test("hostile: 10,000 ids and a 10,000 character sentence stay one short line", () => {
  const ids = Array.from({ length: 1_000 }, (_, place) => `b${place}`);
  const huge = about({ ids, total: 10_000, kinds: [["sticky", 1_000]] });
  assertEquals(stepWords(step("done", huge), translate).text, "Moved 10,000 blocks");
  const sentence = "x".repeat(10_000);
  assertEquals(
    stepWords(step("refused", about(), { sentence }), translate).text.length,
    MAX_SENTENCE,
  );
});

Deno.test("cut: one line, never between two halves of a character", () => {
  assertEquals(cut("a\n\n b\t c", 40), "a b c");
  const grin = String.fromCodePoint(0x1f600);
  assertEquals(cut(grin.repeat(3), 3), grin);
  assertEquals(cut("abc", 0), "");
});
