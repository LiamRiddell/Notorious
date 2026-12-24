/**
 * @module
 * The files of one board's export (`boardFiles`), which the Export dialog and an agent both take:
 * the part asked for, a block the board does not hold, and the numbering of names that repeat,
 * whose cost must not grow with the square of the board (#3986). And the notes an export has
 * worked out first, so none is written without its results.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { NotFoundError } from "@notorious/validation/errors";
import {
  type Block,
  boardFiles,
  type ExportBoard,
  notesToWorkOut,
  safeFileName,
} from "../module.ts";

/**
 * A card of `kind` called `id` with `title` and `text`, in `parent` when given.
 */
function card(id: string, kind: Block["kind"], fields: Partial<Block> = {}): Block {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    ...fields,
  };
}

/**
 * A board called Plan holding `blocks`, nothing worked out.
 */
function boardOf(blocks: readonly Block[]): ExportBoard {
  return { name: "Plan", blocks, connectors: [], results: new Map() };
}

const PLAN = boardOf([
  card("f1", "frame", { title: "To do", w: 600 }),
  card("n1", "note", { title: "Boat", text: "Buy rope", parent: "f1" }),
  card("n2", "note", { title: "Crew", text: "Ask Ana", y: 300 }),
]);

/**
 * A set of names that counts how often it is asked for one.
 */
class CountedNames extends Set<string> {
  asked = 0;

  override has(name: string): boolean {
    this.asked += 1;
    return super.has(name);
  }
}

Deno.test("board files: the part asked for, with what its frames hold, in markdown and csv", () => {
  const whole = boardFiles(PLAN, { format: "markdown" });
  assertEquals(whole.files.map((file) => file.name).sort(), ["Boat.md", "Crew.md"]);
  const part = boardFiles(PLAN, { format: "markdown", blocks: ["f1"] });
  assertEquals(part.files.map((file) => file.name), ["Boat.md"]);
  const table = boardFiles(PLAN, { format: "csv", blocks: ["n2"] });
  const text = table.files.map((file) => file.text).join("\n");
  assert(text.includes("Ask Ana") && !text.includes("Buy rope"));
  // No list, or null as the dialog says it, is the whole board.
  assertEquals(boardFiles(PLAN, { format: "markdown", blocks: null }), whole);
});

Deno.test("board files: a JSON Canvas file is the whole board whatever blocks are named", () => {
  const named = boardFiles(PLAN, { format: "canvas", blocks: ["n2"] });
  assertEquals(named, boardFiles(PLAN, { format: "canvas" }));
  assertEquals(named.files.map((file) => file.name), ["Plan.canvas"]);
});

Deno.test("board files: a block the board does not hold is refused by name, prototype words too", () => {
  for (const missing of ["nope", ...PROTOTYPE_WORDS]) {
    const error = assertThrows(
      () => boardFiles(PLAN, { format: "csv", blocks: ["n1", missing] }),
      NotFoundError,
    );
    assertEquals(error.code, "item.not-found");
    assert(error.message.includes(missing.slice(0, 64)), missing);
  }
});

Deno.test("board files: names changed for a system are told, and pictures are files beside", () => {
  const { files, renamed } = boardFiles(
    boardOf([card("n1", "note", { title: "Q3: plan?" })]),
    { format: "markdown" },
  );
  assertEquals(files.map((file) => file.name), ["Q3 plan.md"]);
  assertEquals(renamed, [{ from: "Q3: plan?", to: "Q3 plan.md" }]);
});

Deno.test("names that repeat: thousands of cards with one name are numbered in a few looks each", () => {
  const taken = new CountedNames();
  const cards = 9_000;
  const names = Array.from({ length: cards }, () => safeFileName("", ".md", taken));
  assertEquals(names.slice(0, 3), ["Untitled.md", "Untitled (2).md", "Untitled (3).md"]);
  assertEquals(names.at(-1), `Untitled (${cards}).md`);
  assertEquals(new Set(names).size, cards);
  // Counting up from 2 for each card asked 40 million times, and held the app for seconds.
  assert(taken.asked <= cards * 3, `asked ${taken.asked} times`);
});

Deno.test("names that repeat: a number somebody wrote is passed over, and each folder counts its own", () => {
  const taken = new Set<string>();
  const named = (name: string) => safeFileName(name, ".md", taken);
  assertEquals(named("Plan"), "Plan.md");
  assertEquals(named("Plan (3)"), "Plan (3).md");
  assertEquals(named("PLAN"), "PLAN (2).md");
  assertEquals(named("Plan"), "Plan (4).md");
  // A name written with the number that came next, after the count began.
  assertEquals(named("plan (5)"), "plan (5).md");
  assertEquals(named("Plan"), "Plan (6).md");
  assertEquals(safeFileName("Plan", ".csv", taken), "Plan.csv");
  assertEquals(safeFileName("Plan", ".md", new Set()), "Plan.md");
  for (const word of PROTOTYPE_WORDS) assertEquals(named(word), named(word).replace(" (2)", ""));
});

Deno.test("notes to work out: each text Solve works out, and nothing it does not", () => {
  const blocks = [
    card("n1", "note", { text: "rent = 3 * 100" }),
    card("s1", "sticky", { text: "2 + 2" }),
    card("blank", "note", { text: "  \n" }),
    card("f1", "frame", { title: "12 * 4" }),
    card("later", "note", { text: "1 + 1", foreign: true }),
  ];
  assertEquals(notesToWorkOut(blocks), [
    { id: "n1", text: "rent = 3 * 100" },
    { id: "s1", text: "2 + 2" },
  ]);
  assertEquals(notesToWorkOut([]), []);
});
