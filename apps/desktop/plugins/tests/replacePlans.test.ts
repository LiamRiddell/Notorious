/**
 * @module
 * `board.text.replace` (#1252) as a command: its input, the edits it plans for each family of
 * content, the options (match case, whole word, types, ids and first), what a lock leaves alone
 * and how it says so, texts that would grow past what they hold, and hostile input. How the edits
 * land on a board, undo and reach other writers is tested through the board actor.
 * The shape and the table are their plugins' kinds (ADR-0368), joined here as the app joins them
 * in every process.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation, TableData } from "@notorious/protocol";
import {
  CommandError,
  createRegistry,
  type EditCommand,
  emptyReport,
  InputError,
  type PlanPlace,
  type PlanReport,
  REPLACE_FILTERS,
} from "@notorious/commands";

const registry = createRegistry();

/**
 * The replace command, or a failed test.
 */
function command(): EditCommand {
  const found = registry.edit("board.text.replace");
  if (found === undefined) throw new Error("board.text.replace is not registered");
  return found;
}

/**
 * The table the board holds: a text column, a number column and a person column.
 */
const TABLE: TableData = {
  columns: [
    { id: "name", name: "Team name", type: "text", order: "V1" },
    { id: "cost", name: "Cost", type: "number", order: "V2" },
    { id: "owner", name: "Owner", type: "person", order: "V3" },
  ],
  rows: [
    { id: "r1", order: "V1", cells: { name: "Red team", cost: "12", owner: "Team lead" } },
    { id: "r2", order: "V2", cells: { name: "Blue", cost: "7", owner: "Ana" } },
  ],
};

/**
 * A board with one of each family of content holding the word "team" or "Team": a note (heading
 * and text), a sticky, a text block, a shape, a frame, a table, and two connectors with labels.
 */
function board(): Board {
  // Every block holds the word, in the case and the place its family keeps text.
  const made = Board.create();
  made.addBlock({
    id: "note",
    kind: "note",
    x: 0,
    y: 0,
    w: 300,
    h: 200,
    title: "Team plan",
    text: "the team and the Team",
  });
  made.addBlock({ id: "sticky", kind: "sticky", x: 400, y: 0, w: 200, h: 200, text: "team notes" });
  made.addBlock({ id: "text", kind: "textBlock", x: 700, y: 0, w: 200, h: 40, text: "teamwork" });
  made.addBlock({ id: "shape", kind: "shape", x: 0, y: 500, w: 100, h: 100, text: "Team" });
  made.addBlock({
    id: "frame",
    kind: "frame",
    x: 400,
    y: 500,
    w: 600,
    h: 400,
    title: "Team space",
  });
  made.addBlock({
    id: "table",
    kind: "table",
    x: 1_200,
    y: 0,
    w: 480,
    h: 220,
    title: "Team table",
    table: TABLE,
  });
  made.addConnector("c1", "note", "sticky", "team link");
  made.addConnector("c2", "shape", "frame", "other");
  made.commit();
  return made;
}

/**
 * What the command plans for `input` on `on`, its input read first, with the report it fills.
 */
function plan(
  input: unknown,
  on: Board = board(),
  place: Partial<PlanPlace> = {},
): { operations: readonly BoardOperation[]; report: PlanReport } {
  const report = emptyReport();
  const read = command().input.read(input, "input");
  const operations = command().plan(read, on, { board: null, report, ...place });
  return { operations, report };
}

/**
 * The ids of the blocks and connectors a plan edits, once each, in the order first met.
 */
function touched(operations: readonly BoardOperation[]): string[] {
  const ids = operations.flatMap((operation) => "id" in operation ? [operation.id] : []);
  return [...new Set(ids)];
}

Deno.test("replace: the command is registered as a write with its tool name", () => {
  const found = command();
  assertEquals(found.effect, "write");
  assertEquals(registry.fromTool("board_text_replace")?.name, "board.text.replace");
  assertEquals(REPLACE_FILTERS, ["notes", "stickies", "frames", "shapes", "tables", "connectors"]);
});

Deno.test("replace: a note's text is edited last occurrence first and its heading is set whole", () => {
  const { operations, report } = plan({
    find: "team",
    replace: "crew",
    types: ["notes"],
    ids: ["note"],
  });
  assertEquals(operations, [
    // "the team and the Team": the second match is at 17, the first at 4.
    { action: "insert", id: "note", at: 21, text: "crew" },
    { action: "delete", id: "note", at: 17, length: 4 },
    { action: "insert", id: "note", at: 8, text: "crew" },
    { action: "delete", id: "note", at: 4, length: 4 },
    { action: "title", id: "note", title: "crew plan" },
  ]);
  assertEquals(report.replaced, { occurrences: 3, items: 1, skipped: 0 });
});

Deno.test("replace: every family changes, and types narrows it to the ones named", () => {
  const all = plan({ find: "team", replace: "crew" });
  assertEquals(touched(all.operations).sort(), [
    "c1",
    "frame",
    "note",
    "shape",
    "sticky",
    "table",
    "text",
  ]);
  assertEquals(all.report.replaced?.items, 7);
  const some = plan({ find: "team", replace: "crew", types: ["stickies", "connectors"] });
  assertEquals(touched(some.operations).sort(), ["c1", "sticky"]);
  const frames = plan({ find: "team", replace: "crew", types: ["frames"] });
  assertEquals(frames.operations, [{ action: "title", id: "frame", title: "crew space" }]);
  const shapes = plan({ find: "team", replace: "crew", types: ["shapes"] });
  assertEquals(shapes.operations, [
    { action: "insert", id: "shape", at: 4, text: "crew" },
    { action: "delete", id: "shape", at: 0, length: 4 },
  ]);
});

Deno.test("replace: a connector's label is set label by label", () => {
  const { operations } = plan({ find: "team", replace: "crew", types: ["connectors"] });
  assertEquals(operations, [{ action: "label", id: "c1", label: "label", text: "crew link" }]);
  const emptied = plan({ find: "other", replace: "", types: ["connectors"] });
  assertEquals(emptied.operations, [{ action: "label", id: "c2", label: "label", text: "" }]);
});

Deno.test("replace: a table's title, column names and text and person cells change; a number cell does not", () => {
  const { operations, report } = plan({ find: "team", replace: "crew", types: ["tables"] });
  const edits = operations.map((operation) =>
    operation.action === "tableEdit"
      ? operation.edit.change === "column"
        ? `column ${operation.edit.column.id} ${operation.edit.column.name}`
        : operation.edit.change === "cell"
        ? `cell ${operation.edit.row}.${operation.edit.column} ${operation.edit.value}`
        : operation.edit.change
      : operation.action
  );
  assertEquals(edits, [
    "title",
    "column name crew name",
    "cell r1.name Red crew",
    "cell r1.owner crew lead",
  ]);
  assertEquals(report.replaced, { occurrences: 4, items: 1, skipped: 0 });
  // A number column is never rewritten: 12 stays 12.
  assertEquals(plan({ find: "12", replace: "99", types: ["tables"] }).operations, []);
});

Deno.test("replace: match case and whole word narrow what changes", () => {
  const exact = plan({ find: "Team", replace: "Crew", matchCase: true, ids: ["note"] });
  assertEquals(exact.report.replaced?.occurrences, 2);
  const word = plan({
    find: "team",
    replace: "crew",
    wholeWord: true,
    types: ["notes", "stickies"],
  });
  assertEquals(touched(word.operations).sort(), ["note", "sticky"]);
  assertEquals(
    plan({ find: "team", replace: "crew", wholeWord: true, ids: ["text"] }).operations,
    [],
  );
  const both = plan({
    find: "Team",
    replace: "x",
    matchCase: true,
    wholeWord: true,
    ids: ["shape"],
  });
  assertEquals(both.report.replaced?.items, 1);
});

Deno.test("replace: first changes only the first occurrence, in reading order or in the order named", () => {
  const first = plan({ find: "team", replace: "crew", first: true, types: ["notes", "stickies"] });
  // The note is the first block in reading order; its first occurrence in its text is the only one.
  assertEquals(first.report.replaced, { occurrences: 1, items: 1, skipped: 0 });
  assertEquals(touched(first.operations), ["note"]);
  assertEquals(first.operations.length, 2);
  const named = plan({ find: "team", replace: "crew", first: true, ids: ["frame", "note"] });
  assertEquals(touched(named.operations), ["frame"]);
  const skipsPlain = plan({ find: "team", replace: "crew", first: true, ids: ["gone", "sticky"] });
  assertEquals(touched(skipsPlain.operations), ["sticky"], "an id the board lacks is passed over");
});

Deno.test("replace: running it again plans nothing, and replacing a word with itself plans nothing", () => {
  assertEquals(
    plan({ find: "team", replace: "team", matchCase: true, ids: ["sticky"] }).operations,
    [],
  );
  assertEquals(plan({ find: "nothing at all", replace: "x" }).operations, []);
  assertEquals(plan({ find: "nothing at all", replace: "x" }).report.replaced, {
    occurrences: 0,
    items: 0,
    skipped: 0,
  });
});

Deno.test("replace: a block locked in place, on a locked layer or held by another writer is left and named", () => {
  // A lock in place on a note and on a connector, a locked layer for the shape, a hold on the sticky.
  const locked = board();
  locked.setLocked("note", true, { kind: "person", name: "Ana" });
  locked.setConnectorLocked("c1", true, { kind: "agent", name: "Research" });
  locked.setLayer({ id: "slow", name: "Slow", z: "V5", hidden: false, locked: true });
  locked.setBlockLayer("shape", "slow");
  locked.commit();
  const { operations, report } = plan(
    { find: "team", replace: "crew" },
    locked,
    { held: (block) => block === "sticky" ? { kind: "person", name: "Ben" } : undefined },
  );
  assertEquals(touched(operations).sort(), ["frame", "table", "text"]);
  assertEquals(report.replaced, { occurrences: 6, items: 3, skipped: 4 });
  const byId = new Map(report.skipped.map((item) => [item.id, item]));
  assertEquals(byId.get("note"), {
    id: "note",
    kind: "note",
    reason: "locked",
    by: { kind: "person", name: "Ana" },
  });
  assertEquals(byId.get("c1"), {
    id: "c1",
    kind: "connector",
    reason: "locked",
    by: { kind: "agent", name: "Research" },
  });
  assertEquals(byId.get("shape"), { id: "shape", kind: "shape", reason: "locked" });
  assertEquals(byId.get("sticky"), {
    id: "sticky",
    kind: "sticky",
    reason: "held",
    by: { kind: "person", name: "Ben" },
  });
});

Deno.test("replace: a locked block that holds none of the words is not named", () => {
  const locked = board();
  locked.setLocked("sticky", true, { kind: "person", name: "Ana" });
  locked.commit();
  const { report } = plan({ find: "Team table", replace: "x" }, locked);
  assertEquals(report.skipped, []);
  assertEquals(report.replaced?.items, 1);
});

Deno.test("replace: a text the replacement would make too long is left and named, whole", () => {
  const made = Board.create();
  made.addBlock({ id: "s1", kind: "shape", x: 0, y: 0, w: 100, h: 100, text: "ab".repeat(2_990) });
  made.addBlock({ id: "s2", kind: "shape", x: 200, y: 0, w: 100, h: 100, text: "ab ab" });
  made.addBlock({ id: "n1", kind: "note", x: 400, y: 0, w: 100, h: 100, title: "t".repeat(499) });
  made.commit();
  const { operations, report } = plan({ find: "ab", replace: "abcd" }, made);
  // The first shape holds 5,980 of its 6,000 characters; doubling them passes the limit.
  assertEquals(touched(operations), ["s2"]);
  assertEquals(report.skipped, [{ id: "s1", kind: "shape", reason: "too_long" }]);
  const title = plan({ find: "t", replace: "tt", ids: ["n1"] }, made);
  assertEquals(title.operations, []);
  assertEquals(title.report.skipped[0]?.reason, "too_long");
});

Deno.test("replace: a replacement that is hidden text is refused, and line breaks become line feeds", () => {
  for (const hidden of ["a\u202Eb", "a\u200Bb", "a\u0000b", "\uFEFF", "x\u2060y", "\u{E0041}"]) {
    const refused = assertThrows(() => plan({ find: "team", replace: hidden }), CommandError);
    assertEquals(refused.reason, "invalid");
  }
  const lines = plan({ find: "team", replace: "a\r\nb\rc\u2028d", ids: ["sticky"] });
  assertEquals(lines.operations[0], { action: "insert", id: "sticky", at: 4, text: "a\nb\nc\nd" });
  const kept = plan({ find: "team", replace: "a\tb\u200Dc", ids: ["sticky"] });
  assertEquals(kept.operations.length, 2);
});

Deno.test("replace: more edits than one change holds is refused by name", () => {
  const made = Board.create();
  for (let at = 0; at < 200; at++) {
    made.addBlock({
      id: `s${at}`,
      kind: "sticky",
      x: at * 10,
      y: 0,
      w: 100,
      h: 100,
      text: "ab ".repeat(100),
    });
  }
  made.commit();
  // 200 blocks of 100 matches: 20,000 matches at two edits each is past the 30,000 an edit holds.
  const refused = assertThrows(() => plan({ find: "ab", replace: "cd" }, made), CommandError);
  assertEquals(refused.reason, "too_large");
  assert(refused.message.includes("narrow it"));
  assertEquals(plan({ find: "ab", replace: "cd", ids: ["s1"] }, made).operations.length, 200);
});

Deno.test("replace: a plan with no place to report in still plans the edits", () => {
  const read = command().input.read({ find: "team", replace: "crew", ids: ["shape"] }, "input");
  assertEquals(command().plan(read, board(), { board: null }).length, 2);
});

Deno.test("hostile: the input is refused by its field", async () => {
  await expectPrototypeUntouched(() => {
    // Every way an input can be wrong, from a missing field to a broken character.
    const bad: unknown[] = [
      {},
      { find: "", replace: "" },
      { find: "a" },
      { find: "a", replace: 1 },
      { find: "x".repeat(257), replace: "" },
      { find: "a", replace: "y".repeat(10_001) },
      { find: "a", replace: "b", matchCase: "yes" },
      { find: "a", replace: "b", types: [] },
      { find: "a", replace: "b", types: ["all"] },
      { find: "a", replace: "b", types: ["links"] },
      { find: "a", replace: "b", types: ["notes", "notes"] },
      { find: "a", replace: "b", ids: [] },
      { find: "a", replace: "b", ids: ["../x"] },
      { find: "a", replace: "b", ids: ["a b"] },
      { find: "a", replace: "b", first: 1 },
      { find: "a", replace: "b", extra: true },
      { find: "\uD83D", replace: "b" },
      { find: "a", replace: "\uDE00" },
      null,
      [],
    ];
    for (const word of PROTOTYPE_WORDS) bad.push({ find: "a", replace: "b", types: [word] });
    for (const input of bad) assertThrows(() => plan(input), InputError, undefined, String(input));
  });
});

Deno.test("hostile: prototype names and script-shaped text are words like any other", async () => {
  await expectPrototypeUntouched(() => {
    const made = Board.create();
    made.addBlock({
      id: "p",
      kind: "sticky",
      x: 0,
      y: 0,
      w: 100,
      h: 100,
      text: PROTOTYPE_WORDS.join(" "),
    });
    made.commit();
    for (const word of PROTOTYPE_WORDS) {
      const found = plan({ find: word, replace: "<script>alert(1)</script>", ids: ["p"] }, made);
      assertEquals(found.report.replaced?.items, 1, word);
    }
    for (const text of TEXT_EDGES.filter((each) => each.length > 0 && each.length <= 256)) {
      if (text.trim() === "" && text.length === 0) continue;
      const cleaned = text.isWellFormed() ? text : text.toWellFormed();
      plan({ find: cleaned, replace: "" }, made);
    }
  });
});

Deno.test("hostile: ids that name blocks which are not there, or connectors as blocks, are passed over", () => {
  const { operations, report } = plan({
    find: "team",
    replace: "crew",
    ids: ["__proto__", "constructor", "c1", "nope"],
  });
  assertEquals(touched(operations), ["c1"]);
  assertEquals(report.replaced?.items, 1);
});
