/**
 * @module
 * The interaction model's conformance suite (#1817, ADR-0417, design §4.23): every rule that
 * applies, run on every alpha kind through the board actor with every core plugin joined, as the
 * shipped core runs it.
 *
 * - **Rows.** Every kind a build registers is either an alpha kind with a row in the §4.23.21
 *   table of the design specification, or held back by name; a kind with neither fails here, so a
 *   new kind cannot pass by having no row. Every column of the table but the kind rows' words is
 *   read from the specification and held against the code's row: the handles, the turns, the text
 *   in place, the typing, the double click, what opens on create, the drag to draw, the dots and
 *   the number of kind rows (the held kinds' rows too).
 * - **One undo step per gesture** (U1). A move, a resize, a turn, a lock and a delete with its line
 *   are each one change that one undo takes back exactly, on every kind that takes
 *   them; a line's label, ends, look and removal likewise.
 * - **Pending rules.** The rules whose issue has not landed are named below with that issue.
 *   Each is checked against the specification's gap table, so the day a gap is closed the entry
 *   here fails until it is taken off the list, and the suite is red only on work not yet done.
 *
 * The pointer rules (a click selects, Shift toggles, Escape cancels a move, a handle resizes) run
 * against the real scene in `packages/canvas/tests/sceneInput.test.ts`, and the keys in
 * `packages/app/tests/keyMapEveryKind.test.ts`; the clipboard rules in `clipboardEveryKind.test.ts`.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { BLOCK_KINDS, blockDefinition, LINE_INTERACTION } from "@notorious/model/blocks";
import { KINDS, seeded } from "./everyKindBoard.ts";

/**
 * The kinds the public alpha offers, by the name the specification's table gives them.
 */
const ALPHA_KINDS: Readonly<Record<string, string>> = {
  note: "Note",
  textBlock: "Text",
  linkCard: "Link card",
  boardLink: "Board link",
  sticky: "Sticky",
  frame: "Frame",
  stroke: "Drawing",
  shape: "Shape",
  image: "Image",
  group: "Group",
  mermaid: "Diagram",
};

/**
 * The kinds held back from the alpha until their own release (docs/releases.md), which have a
 * row all the same: tables and stamps.
 */
const HELD_KINDS: readonly string[] = ["table", "stamp"];

/**
 * The rules whose issue has not landed: the rule, the specification's gap number it waits on and
 * the issue that closes it. The gap must still be open, or the entry is stale.
 */
const PENDING: readonly { readonly rule: string; readonly gap: number; readonly issue: number }[] =
  [];

/**
 * How many handles each resize rule offers (`HANDLES_FOR` in packages/canvas/src/blocks/rules.ts,
 * which a desktop test cannot import: it needs the page's DOM types), and how many of them are
 * corners, which a row that says `corners` keeps alone.
 */
const HANDLE_COUNT: Readonly<Record<string, number>> = {
  "free": 8,
  "grows-with-content": 8,
  "keep-ratio": 4,
  "width-reflow": 2,
  "width-or-scale": 6,
  "none": 0,
};
const CORNERS: Readonly<Record<string, number>> = {
  "free": 4,
  "grows-with-content": 4,
  "width-or-scale": 4,
};

/**
 * The text of the specification's table: the §4.23.21 section of the design specification and the
 * rows of its gap table that `PENDING` names, kept beside the test so the public tree, which has no
 * design specification, runs the same checks.
 */
async function specification(): Promise<string> {
  return await Deno.readTextFile(new URL("./fixtures/interactionTable.md", import.meta.url));
}

/**
 * The cells of the §4.23.21 table's row for a kind, by the kind's name, or undefined.
 */
function tableRow(page: string, name: string): readonly string[] | undefined {
  // Only the §4.23.21 section: other tables of the page start a row with the same names.
  const from = page.indexOf("#### 4.23.21");
  const end = page.indexOf("#### 4.23.22", from);
  const section = end === -1 ? page.slice(from) : page.slice(from, end);
  // The table is padded to its widest cell, so a row is found by its trimmed first cell.
  const rows = section.split("\n").map((each) =>
    each.split("|").slice(1, -1).map((cell) => cell.trim())
  );
  return rows.find((cells) => cells[0] === name);
}

Deno.test("conformance: every registered kind is an alpha kind with a row, or held back by name", () => {
  for (const kind of BLOCK_KINDS) {
    const definition = blockDefinition(kind);
    // A kind this process did not join has no definition to hold a row.
    if (definition === undefined) continue;
    assert(definition.interaction !== undefined, `${kind} has an interaction row`);
    assert(
      kind in ALPHA_KINDS || HELD_KINDS.includes(kind),
      `${kind} is registered with no place in the conformance suite: add it to ALPHA_KINDS or HELD_KINDS`,
    );
  }
  // Every alpha kind is really registered, so the list cannot name a kind that is gone.
  for (const kind of Object.keys(ALPHA_KINDS)) {
    assert(blockDefinition(kind) !== undefined, `${kind} is an alpha kind with a definition`);
    assert(kind in KINDS, `${kind} has a board to run the rules on`);
  }
});

/**
 * The kinds held back, by the name the table gives them, which have a row in the table all the
 * same so a release that brings them back finds it.
 */
const HELD_NAMES: Readonly<Record<string, string>> = {
  table: "Table (held back)",
  stamp: "Stamp (held back)",
};

/**
 * The handles a table cell names: "four" and "four corners" the four, "eight" the eight, "sides and
 * corners" the six. A cell that is none of them fails, so a typo cannot read as one of them.
 */
function handlesNamed(cell: string | undefined): number {
  if (cell === "four" || cell === "four corners") return 4;
  if (cell === "eight") return 8;
  if (cell === "sides and corners") return 6;
  throw new Error(`the table names no handle set in "${cell}"`);
}

/**
 * What the table says in the double click column for a row's activation: a word of its own, and the
 * link card's and the board link's, which `open` means differently (ADR-0499).
 */
function activationWords(kind: string, activation: string): string {
  if (activation === "open") return kind === "linkCard" ? "zoom, or play" : "open board";
  const words = new Map([
    ["edit", ""],
    ["crop", "crop"],
    ["step-in", "step in"],
    ["source", "edit source"],
    ["nothing", "nothing"],
  ]);
  const found = words.get(activation);
  if (found === undefined) throw new Error(`no words for the activation ${activation}`);
  return found;
}

/**
 * What the table says in the opens-on-create column: yes, no, or the kind's own words.
 */
function createWords(kind: string, onCreate: string): string {
  if (kind === "frame") return "name selected for typing";
  if (kind === "mermaid") return "source open";
  return onCreate === "edit" ? "yes" : "no";
}

Deno.test("conformance: the specification's table agrees with the code's row, column by column", async () => {
  const page = await specification();
  // The table's words for each code value, in the columns it holds them in.
  const dots = new Map([["hover", "yes"], ["selected", "when selected"], ["none", "none"]]);
  const draw = new Map([
    ["box", "box"],
    ["box-ratio", "box, ratio kept"],
    ["width", "width"],
    ["ink", "ink"],
    ["none", "none"],
  ]);
  // Text in place is column 4: a link card renames its title in place and an image its name.
  const inPlace = new Map([["text", "yes"], ["title", "title"], ["name", "name"], [
    "none",
    "none",
  ]]);
  const named: Record<string, string> = { ...ALPHA_KINDS };
  for (const [kind, name] of Object.entries(HELD_NAMES)) named[kind] = name;
  for (const [kind, name] of Object.entries(named)) {
    const cells = tableRow(page, name);
    assert(cells !== undefined, `the §4.23.21 table has a row for ${name}`);
    const definition = blockDefinition(kind);
    const row = definition?.interaction;
    assert(definition !== undefined && row !== undefined, kind);
    assertEquals(cells[3], inPlace.get(row.textInPlace), `${name}: text in place`);
    // Typing is column 5, the double click 6, opens on create 7, drag to draw 8 and dots 9.
    assertEquals(cells[4], row.typing, `${name}: typing`);
    assertEquals(
      cells[5],
      activationWords(kind, row.activation),
      `${name}: double click and Enter`,
    );
    assertEquals(cells[6], createWords(kind, row.onCreate), `${name}: opens on create`);
    assertEquals(cells[7], draw.get(row.drawToAdd), `${name}: drag to draw`);
    assertEquals(cells[8], dots.get(row.dots), `${name}: dots`);
    // Turns (R5) is column 3: yes for a kind that turns, "through its members" for a group, no.
    const turns = definition.rotatable ? "yes" : kind === "group" ? "through its members" : "no";
    assertEquals(cells[2], turns, `${name}: turns`);
    // Kind rows are column 10: as many as the row declares, "none" for none.
    const counted = cells[9] === "none" ? 0 : (cells[9] ?? "").split(", ").length;
    assertEquals(counted, row.kindRows.length, `${name}: kind rows`);
    // Handles (R1) is column 2: the handles the resize rule offers, its corners alone when the
    // row says so.
    const rule = definition.resize ?? "none";
    const offered = row.handles === "corners"
      ? (CORNERS[rule] ?? HANDLE_COUNT[rule])
      : HANDLE_COUNT[rule];
    assertEquals(offered, handlesNamed(cells[1]), `${name}: handles`);
  }
  const line = tableRow(page, "Line");
  assert(line !== undefined, "the table has the line");
  assertEquals(line[8], "none", "a line shows no dots");
  assertEquals(LINE_INTERACTION.dots, "none");
});

Deno.test("conformance: the table's handle words are read strictly", () => {
  assertEquals(
    ["four", "four corners", "eight", "sides and corners"].map(handlesNamed),
    [4, 4, 8, 6],
  );
  for (const typo of ["five", "Four", "eight ", "", undefined]) {
    assertThrows(() => handlesNamed(typo), Error, "names no handle set");
  }
});

Deno.test("conformance: every rule that is pending names an open gap", async () => {
  const page = await specification();
  for (const { rule, gap, issue } of PENDING) {
    const line = page.split("\n").find((each) =>
      each.startsWith(`| ${gap} | `) && each.includes("|")
    );
    assert(line !== undefined, `gap ${gap} (${rule}) is in the table`);
    assert(
      !line.includes("| Closed:"),
      `gap ${gap} is closed: ${rule} (#${issue}) is no longer pending, take it off PENDING`,
    );
  }
});

/**
 * The kinds a gesture is run on: every alpha kind whose block a person can act on, with the
 * board's own block for it.
 */
function gestureKinds(): string[] {
  return Object.keys(ALPHA_KINDS);
}

/**
 * Runs `call` on a board holding `kind`, and answers whether it was one change that one undo takes
 * back exactly. A refusal, and a change that left the board as it was, are told apart by name.
 */
function oneStep(
  kind: string,
  call: (id: string) => ReturnType<typeof moveCall>,
): "one" | "refused" | "unchanged" | "not undone" {
  const seed = seeded(kind);
  const before = seed.state();
  const answer = seed.run([call(seed.id)]);
  if (answer === null) return "refused";
  if (seed.state() === before) return "unchanged";
  const undone = seed.undo() && seed.state() === before;
  seed.actor.close();
  return undone ? "one" : "not undone";
}

/**
 * A move call, the shape every gesture here returns.
 */
function moveCall(id: string, x: number, y: number) {
  return { command: "board.block.move", input: { id, x, y } };
}

Deno.test("conformance U1: a move is one undo step on every kind", () => {
  for (const kind of gestureKinds()) {
    assertEquals(oneStep(kind, (id) => moveCall(id, 420, 380)), "one", kind);
  }
});

Deno.test("conformance U1: a resize is one undo step on every kind the rule lets resize", () => {
  for (const kind of gestureKinds()) {
    const rule = blockDefinition(kind)?.resize;
    const seed = seeded(kind);
    const block = seed.board.block(seed.id);
    assert(block !== undefined && rule !== undefined, kind);
    const before = seed.state();
    const answer = seed.run([{
      command: "board.block.resize",
      input: { id: seed.id, w: block.w + 40, h: block.h + 40 },
    }]);
    // A kind with no resize of its own (a group, which is the size of its members) refuses by name.
    if (answer === null) {
      assertEquals(seed.state(), before, `${kind}: a refusal changes nothing`);
    } else {
      assert(seed.undo() && seed.state() === before, `${kind}: one undo takes the resize back`);
    }
    seed.actor.close();
  }
});

Deno.test("conformance U1: a turn is one undo step on every kind that turns", () => {
  let turned = 0;
  for (const kind of gestureKinds()) {
    const seed = seeded(kind);
    const before = seed.state();
    const answer = seed.run([{
      command: "board.block.rotate",
      input: { ids: [seed.id], rotation: 30 },
    }]);
    if (answer !== null && seed.state() !== before) {
      turned++;
      assert(seed.undo() && seed.state() === before, `${kind}: one undo takes the turn back`);
    } else {
      assertEquals(seed.state(), before, `${kind}: a kind that does not turn changes nothing`);
    }
    seed.actor.close();
  }
  assert(turned >= 3, `${turned} kinds turn`);
});

Deno.test("conformance U1: a lock and an unlock are one undo step each on every kind", () => {
  for (const kind of gestureKinds()) {
    const seed = seeded(kind);
    const before = seed.state();
    assert(seed.run([{ command: "board.block.lock", input: { ids: [seed.id] } }]) !== null, kind);
    const locked = seed.state();
    assert(seed.run([{ command: "board.block.unlock", input: { ids: [seed.id] } }]) !== null, kind);
    assert(seed.undo() && seed.state() === locked, `${kind}: one undo takes the unlock back`);
    assert(seed.undo() && seed.state() === before, `${kind}: one undo takes the lock back`);
    seed.actor.close();
  }
});

Deno.test("conformance U1: a delete takes its line and one undo brings both back, on every kind", () => {
  for (const kind of gestureKinds()) {
    const seed = seeded(kind);
    const before = seed.state();
    const lines = seed.board.connectors().size;
    assert(lines >= 1, `${kind} is joined to a sticky by a line`);
    const answer = seed.run([{ command: "board.block.remove", input: { id: seed.id } }]);
    assert(answer !== null, kind);
    assertEquals(seed.board.block(seed.id), undefined, `${kind} is gone`);
    assertEquals(seed.board.connectors().size, lines - 1, `${kind}: its line goes with it`);
    assert(seed.undo() && seed.state() === before, `${kind}: one undo brings both back`);
    seed.actor.close();
  }
});

Deno.test("conformance U1: a line's label, ends, look, reverse and removal are one undo step each", () => {
  const gestures = [
    { command: "board.connector.label", input: { id: "c", text: "yes" } },
    { command: "board.connector.reverse", input: { ids: ["c"] } },
    { command: "board.connector.look", input: { ids: ["c"], look: "two_way" } },
    { command: "board.connector.style", input: { ids: ["c"], patch: { shape: "curved" } } },
    { command: "board.connector.waypoints.set", input: { id: "c", points: [{ x: 300, y: 300 }] } },
    { command: "board.connector.remove", input: { id: "c" } },
  ];
  for (const kind of gestureKinds()) {
    for (const gesture of gestures) {
      const seed = seeded(kind);
      const before = seed.state();
      assert(seed.run([gesture]) !== null, `${kind}: ${gesture.command}`);
      assert(seed.state() !== before, `${kind}: ${gesture.command} changed the line`);
      assert(seed.undo() && seed.state() === before, `${kind}: one undo of ${gesture.command}`);
      seed.actor.close();
    }
  }
});
