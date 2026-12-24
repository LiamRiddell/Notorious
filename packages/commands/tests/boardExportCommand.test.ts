/**
 * @module
 * `board.export.files` (#3986), decided apart from the host: a read any agent of the board is
 * offered; its input, hostile values included; and what it answers for a read of the board. A link
 * is named only from the boards the reader may use, in every format there is, one added later too.
 * What does not fit in an answer is refused with what to ask for instead, never cut.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertStringIncludes, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { scopedVaultBoards, type VaultBoard, vaultBoardsOf } from "@notorious/model/blocks";
import { type BlocksMessage, type BlockView, EXPORT_FORMATS } from "@notorious/protocol";
import {
  BOARD_EXPORT_FILES,
  BOARD_EXPORT_FILES_ANSWER,
  BOARD_EXPORT_FILES_INPUT,
  type BoardExportFilesInput,
  createRegistry,
  InputError,
  MAX_AGENT_EXPORT_CHARACTERS,
  type RequestAnswer,
  toolName,
  type WorkedNote,
} from "../module.ts";

const HERE = "01JB8Q00000000000000000BRD";
const OPEN = "01JB8Q000000000000000000PN";
const SECRET = "01JB8Q00000000000000000SCR";
const NOWHERE = "01JB8Q00000000000000000N0W";

/**
 * The vault's boards: the one exported, one the reader may use too, and one it may not.
 */
const VAULT: readonly ({ readonly id: string } & VaultBoard)[] = [
  { id: HERE, name: "Plan", project: "Launch", deleted: false },
  { id: OPEN, name: "Crew list", project: "Launch", deleted: false },
  { id: SECRET, name: "Umbra buyout", project: "Merger", deleted: false },
];

/**
 * A block of a read: a card of `kind` called `id`, with the fields given.
 */
function block(id: string, kind: BlockView["kind"], fields: Partial<BlockView> = {}): BlockView {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 240,
    h: 140,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * The board's answer to the command's read, holding `blocks`.
 */
function read(blocks: readonly BlockView[]): BlocksMessage {
  return { type: "blocks", id: 1, board: HERE, seq: 7, blocks, connectors: [] };
}

/**
 * What the command answers for `reply` to a reader who may use `mine`, or every board when left out.
 */
function answer(
  input: BoardExportFilesInput,
  reply: BlocksMessage,
  mine?: readonly string[],
  worked: ReadonlyMap<string, WorkedNote> = new Map(),
): RequestAnswer {
  const vault = vaultBoardsOf(VAULT);
  const seen = mine === undefined ? vault : scopedVaultBoards(vault, (id) => mine.includes(id));
  const made = BOARD_EXPORT_FILES.answer?.(input, reply, seen, undefined, undefined, worked);
  assert(made !== undefined);
  return made;
}

/**
 * The files of an answer by name, read through the schema the tool advertises.
 */
function filesOf(made: RequestAnswer): Map<string, string> {
  assert(made.ok, JSON.stringify(made));
  const { files } = BOARD_EXPORT_FILES_ANSWER.read({ seq: 7, ...made.value }, "answer");
  return new Map(files.map((file) => [file.name, file.text]));
}

/**
 * The refusal of an answer: its code and its words.
 */
function refusalOf(made: RequestAnswer): { code: string; message: string } {
  assertFalse(made.ok, "the export was answered");
  return made.ok ? { code: "", message: "" } : { code: made.code, message: made.message };
}

Deno.test("board.export.files: a read of the board every agent of it is offered, with its tool", () => {
  assertEquals(BOARD_EXPORT_FILES.kind, "request");
  assertEquals(BOARD_EXPORT_FILES.effect, "read");
  assertEquals(toolName(BOARD_EXPORT_FILES.name), "board_export_files");
  assert(createRegistry().get("board.export.files") !== undefined);
  // The whole board with its discussions, whatever is asked, so a name is never missing its block.
  const asked = BOARD_EXPORT_FILES.request({ format: "csv", blocks: ["n1"] });
  assertEquals(asked, { type: "read", blocks: null, comments: true });
});

Deno.test("board.export.files: input is a format, with the blocks and the colors as choices", () => {
  for (const format of EXPORT_FORMATS) {
    assertEquals(BOARD_EXPORT_FILES_INPUT.read({ format }, "input").format, format);
  }
  const all = { format: "markdown" as const, blocks: ["n1", "n2"], keepColors: true };
  assertEquals(BOARD_EXPORT_FILES_INPUT.read(all, "input"), all);
  // From 1 to 10,000 blocks, each once.
  const named = (count: number) => ({
    format: "csv",
    blocks: Array.from({ length: count }, (_unused, index) => `b${index}`),
  });
  assertEquals(BOARD_EXPORT_FILES_INPUT.read(named(10_000), "input").blocks?.length, 10_000);
  assertThrows(() => BOARD_EXPORT_FILES_INPUT.read(named(0), "input"));
  assertThrows(() => BOARD_EXPORT_FILES_INPUT.read(named(10_001), "input"));
});

Deno.test("board.export.files: hostile input is refused by name and the prototype stays untouched", async () => {
  await expectPrototypeUntouched(() => {
    // Each is wrong in one way: a value of another type, a field left out or not taken, a format the
    // command does not write, or an id that is none.
    const hostile: unknown[] = [
      null,
      [],
      "markdown",
      {},
      { format: "pdf" },
      { format: "Markdown" },
      { format: ["markdown"] },
      { format: "csv", blocks: "n1" },
      { format: "csv", blocks: ["n1", "n1"] },
      { format: "csv", blocks: ["../x"] },
      { format: "csv", blocks: ["x".repeat(65)] },
      { format: "markdown", keepColors: "yes" },
      { format: "markdown", folder: "C:/Windows" },
      JSON.parse('{"format": "csv", "__proto__": {"blocks": ["n1"]}}'),
    ];
    for (const input of hostile) {
      const what = JSON.stringify(input);
      assertThrows(
        () => BOARD_EXPORT_FILES_INPUT.read(input, "input"),
        InputError,
        undefined,
        what,
      );
    }
  });
});

Deno.test("board.export.files: in every format a link to a board outside the reader's reads as one that is nowhere", () => {
  const linkTo = (target: string, title = "Boat") =>
    read([
      block("n1", "note", { title }),
      block("l1", "boardLink", { target, y: 300 }),
    ]);
  // Each format the export has, taken from the list its input reads, so a later one is held to it.
  for (const format of EXPORT_FORMATS) {
    const exported = (board: BlocksMessage) =>
      JSON.stringify(answer({ format }, board, [HERE, OPEN]));
    const made = exported(linkTo(SECRET));
    assertStringIncludes(made, "This board is not available to you", format);
    for (const secret of ["Umbra", "buyout", "Merger"]) assertFalse(made.includes(secret), format);
    // The id on the card is all there is of the board, and an id no board has reads the same. So it
    // does beside a card of the hidden board's own name, whose file would be numbered if a name
    // were kept for the board.
    for (const title of ["Boat", "Umbra buyout"]) {
      const hidden = exported(linkTo(SECRET, title)).replaceAll(SECRET, NOWHERE);
      assertEquals(hidden, exported(linkTo(NOWHERE, title)), format);
    }
    // A board the reader may use is named, so none of this is true of every link.
    assertStringIncludes(exported(linkTo(OPEN)), "Crew list", format);
  }
});

Deno.test("board.export.files: each note's results are in the text, and only the notes asked for are worked out", () => {
  const reply = read([
    block("f1", "frame", { title: "To do" }),
    block("n1", "note", { title: "Costs", text: "rent = 3 * 100", parent: "f1" }),
    block("n2", "note", { title: "Other", text: "2 + 2" }),
  ]);
  assertEquals(BOARD_EXPORT_FILES.works?.({ format: "markdown" }, reply).map((note) => note.id), [
    "n1",
    "n2",
  ]);
  const part = { format: "markdown" as const, blocks: ["f1"] };
  assertEquals(BOARD_EXPORT_FILES.works?.(part, reply), [{ id: "n1", text: "rent = 3 * 100" }]);
  const worked = new Map([["n1", { lines: [{ line: 0, text: "300", error: false }] }]]);
  const files = filesOf(answer(part, reply, undefined, worked));
  assertEquals([...files.keys()], ["Costs.md"]);
  assertStringIncludes(files.get("Costs.md") ?? "", "rent = 3 * 100 → 300");
});

Deno.test("board.export.files: nothing is worked out for an export of more files than one answer holds", () => {
  const notes = (count: number) =>
    read(
      Array.from(
        { length: count },
        (_unused, index) => block(`b${index}`, "note", { text: "2 + 2" }),
      ),
    );
  const asked = (input: BoardExportFilesInput, count: number) =>
    BOARD_EXPORT_FILES.works?.(input, notes(count)).length;
  assertEquals(asked({ format: "markdown" }, 10_001), 0);
  assertEquals(asked({ format: "markdown" }, 10_000), 10_000);
  // These fit in one answer, so their results are still worked out.
  assertEquals(asked({ format: "csv" }, 10_001), 10_001);
  assertEquals(asked({ format: "canvas" }, 10_001), 10_001);
  assertEquals(asked({ format: "markdown", blocks: ["b1"] }, 10_001), 1);
  assertEquals(asked({ format: "markdown", blocks: ["nope"] }, 10_001), 0);
});

Deno.test("board.export.files: a choice the format has no use for is refused, not passed over", () => {
  const reply = read([block("n1", "note", { text: "Boat" })]);
  const blocks = refusalOf(answer({ format: "canvas", blocks: ["n1"] }, reply));
  assertEquals(blocks.code, "invalid");
  assertStringIncludes(blocks.message, "markdown or csv");
  const colors = refusalOf(answer({ format: "csv", keepColors: true }, reply));
  assertEquals(colors.code, "invalid");
  assertStringIncludes(colors.message, "keepColors is for markdown");
  // Said as false it asks for nothing.
  assertEquals(filesOf(answer({ format: "csv", keepColors: false }, reply)).size, 1);
});

Deno.test("board.export.files: a block the board does not hold is refused as missing", () => {
  const reply = read([block("n1", "note", { text: "Boat" })]);
  for (const missing of ["nope", ...PROTOTYPE_WORDS]) {
    const refusal = refusalOf(answer({ format: "csv", blocks: ["n1", missing] }, reply));
    assertEquals(refusal.code, "missing");
    assertStringIncludes(refusal.message, missing);
  }
});

Deno.test("board.export.files: what one answer cannot hold is refused with what to ask for instead", () => {
  const cards = (count: number, text = "") =>
    read(Array.from({ length: count }, (_unused, index) => block(`b${index}`, "note", { text })));
  assertEquals(filesOf(answer({ format: "markdown" }, cards(10_000))).size, 10_000);
  const files = refusalOf(answer({ format: "markdown" }, cards(10_001)));
  assertEquals(files.code, "too_large");
  assertStringIncludes(files.message, "10,001 files, and one answer holds 10,000");
  assertStringIncludes(files.message, "name fewer blocks");
  // A file for each kind of block: as many cards fit in one.
  assertEquals(filesOf(answer({ format: "csv" }, cards(10_001))).size, 1);
  const large = cards(41, "a".repeat(100_000));
  for (const format of ["markdown", "csv"] as const) {
    const text = refusalOf(answer({ format }, large));
    assertEquals(text.code, "too_large");
    assertStringIncludes(text.message, "one answer holds 4,000,000");
    assertStringIncludes(text.message, "name fewer blocks");
    assertEquals(filesOf(answer({ format, blocks: ["b1"] }, large)).size, 1);
  }
  // JSON Canvas takes no blocks, so naming fewer would only be refused again.
  const canvas = refusalOf(answer({ format: "canvas" }, large));
  assertEquals(canvas.code, "too_large");
  assertStringIncludes(canvas.message, "ask for markdown or csv");
  assertFalse(canvas.message.includes("name fewer"));
});

Deno.test("board.export.files: pictures are counted, and every file of the answer is text", () => {
  const image = { asset: `${"a".repeat(64)}.png`, width: 200, height: 100 };
  const made = answer(
    { format: "markdown" },
    read([block("n1", "note", { text: "A note" }), block("pic", "image", { image })]),
  );
  assert(made.ok);
  assertEquals(made.value["pictures"], 1);
  for (const name of filesOf(made).keys()) assert(name.endsWith(".md"), name);
});

Deno.test("board.export.files: the answer is read through a schema, and a text past the limit is refused", () => {
  const good = { seq: 7, files: [{ name: "a.md", text: "Hi" }], pictures: 0, renamed: [] };
  assertEquals(BOARD_EXPORT_FILES_ANSWER.read(good, "answer"), good);
  const huge = "x".repeat(MAX_AGENT_EXPORT_CHARACTERS + 1);
  for (
    const bad of [
      { ...good, pictures: -1 },
      { ...good, files: [{ name: "", text: "" }] },
      { ...good, files: [{ name: "a.md", text: huge }] },
    ]
  ) assertThrows(() => BOARD_EXPORT_FILES_ANSWER.read(bad, "answer"));
});
