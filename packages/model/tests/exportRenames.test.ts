/**
 * @module
 * The names an export changes so every system accepts them, told to the done line (#1381): a
 * name a system would refuse is listed as it was and as it was written, while a name only
 * numbered, cut short or left blank is not, and what is listed is safe to show.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  type Block,
  type ExportBoard,
  exportBoard,
  exportCollection,
  type ExportRename,
  MAX_RENAMED_FROM,
  safeFileName,
  shownName,
} from "../module.ts";

const SLASH = String.fromCodePoint(0x5c);

/**
 * The renames `safeFileName` tells for `name` given `extension`, with a fresh set of names taken.
 */
function renamesOf(name: string, extension = ".md"): ExportRename[] {
  const renamed: ExportRename[] = [];
  safeFileName(name, extension, new Set(), renamed);
  return renamed;
}

const note = (id: string, title: string, y: number): Block => ({
  id,
  kind: "note",
  x: 0,
  y,
  w: 320,
  h: 200,
  title,
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: {},
});

Deno.test("renames: a name a system would refuse is told as it was and as it is written", () => {
  assertEquals(renamesOf("Q3: plan / review?"), [{
    from: "Q3: plan / review?",
    to: "Q3 plan review.md",
  }]);
  assertEquals(renamesOf(`a${SLASH}b`), [{ from: `a${SLASH}b`, to: "a b.md" }]);
  assertEquals(renamesOf("CON"), [{ from: "CON", to: "_CON.md" }]);
  assertEquals(renamesOf("nul", ".canvas"), [{ from: "nul", to: "_nul.canvas" }]);
  assertEquals(renamesOf("com1.backup"), [{ from: "com1.backup", to: "_com1.backup.md" }]);
  assertEquals(renamesOf("Ends with dots..."), [{
    from: "Ends with dots...",
    to: "Ends with dots.md",
  }]);
  assertEquals(renamesOf("Trailing space "), [{
    from: "Trailing space ",
    to: "Trailing space.md",
  }]);
  assertEquals(renamesOf(".hidden"), [{ from: ".hidden", to: "hidden.md" }]);
  assertEquals(renamesOf("??"), [{ from: "??", to: "Untitled.md" }]);
});

Deno.test("renames: a name kept as it is, numbered, cut short or blank is not told", () => {
  for (const name of ["Trip budget", "Plan (2)", "Café", "日本", "x".repeat(150), "", "   "]) {
    assertEquals(renamesOf(name), [], name.slice(0, 20));
  }
  // A second "Plan" is numbered, which is not a rename.
  const renamed: ExportRename[] = [];
  const taken = new Set<string>();
  assertEquals(safeFileName("Plan", ".md", taken, renamed), "Plan.md");
  assertEquals(safeFileName("Plan", ".md", taken, renamed), "Plan (2).md");
  assertEquals(renamed, []);
  // Without a list to tell, the name is made as it always was.
  assertEquals(safeFileName("CON", ".md", new Set()), "_CON.md");
});

Deno.test("renames: hostile: hidden characters are shown, never kept, so a name cannot disguise itself", () => {
  const disguised = "evil‮gnp.exe";
  const [rename] = renamesOf(disguised);
  assertEquals(rename?.to, "evilgnp.exe.md");
  assertEquals(rename?.from, "evil�gnp.exe");
  assertEquals(renamesOf("a​b")[0]?.from, "a�b");
  assertEquals(renamesOf(`bell${String.fromCodePoint(7)}`)[0]?.from, "bell�");
  // A broken character is shown as U+FFFD and the name written is well formed.
  const broken = renamesOf("half\uD800");
  assert(broken.every((entry) => entry.from.isWellFormed() && entry.to.isWellFormed()));
});

Deno.test("renames: look-alike and script-shaped names are kept as text, and told only when changed", () => {
  // A full-width colon and a Cyrillic letter are allowed in a name: kept, not told.
  assertEquals(renamesOf("Q3： plan"), []);
  assertEquals(renamesOf("аdmin"), []);
  const [script] = renamesOf("<script>alert(1)</script>");
  assertEquals(script, { from: "<script>alert(1)</script>", to: "script alert(1) script.md" });
});

Deno.test("renames: a long name is shown cut, never through a pair", () => {
  const long = "\u{1F600}".repeat(MAX_RENAMED_FROM + 10);
  const shown = shownName(long);
  assertEquals([...shown].length, MAX_RENAMED_FROM + 1);
  assert(shown.endsWith("…"));
  assert(shown.isWellFormed());
  assertEquals(shownName("short"), "short");
});

Deno.test("renames: prototype words are names like any other", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) assertEquals(renamesOf(word), [], word);
  });
});

Deno.test("renames: a board's Markdown tells each note title it changed, and its JSON Canvas its name", () => {
  const board: ExportBoard = {
    name: "Plans: 2027",
    blocks: [note("a", "What next?", 0), note("b", "Budget", 300), note("c", "CON", 600)],
    connectors: [],
    results: new Map(),
  };
  const renamed: ExportRename[] = [];
  const files = exportBoard(board, "markdown", renamed);
  assertEquals(files.map((file) => file.name), ["What next.md", "Budget.md", "_CON.md"]);
  assertEquals(renamed, [
    { from: "What next?", to: "What next.md" },
    { from: "CON", to: "_CON.md" },
  ]);
  const canvas: ExportRename[] = [];
  exportBoard(board, "canvas", canvas);
  assertEquals(canvas, [{ from: "Plans: 2027", to: "Plans 2027.canvas" }]);
  // CSV names its tables by kind, never by what a person typed.
  const csv: ExportRename[] = [];
  exportBoard(board, "csv", csv);
  assertEquals(csv, []);
});

Deno.test("renames: a collection tells each project folder and board it changed, once each", () => {
  const empty: Omit<ExportBoard, "name"> = { blocks: [], connectors: [], results: new Map() };
  // Two boards share a renamed project, so its folder is told once.
  const renamed: ExportRename[] = [];
  const files = exportCollection(
    "Work: 2027",
    [
      { folders: ["AUX"], board: { ...empty, name: "Plan?" } },
      { folders: ["AUX"], board: { ...empty, name: "Budget" } },
      { folders: ["Japan"], board: { ...empty, name: "Kyoto|Osaka" } },
    ],
    "canvas",
    undefined,
    [],
    [],
    [],
    renamed,
  );
  assertEquals(files.map((file) => file.name), [
    "Work 2027/_AUX/Plan.canvas",
    "Work 2027/_AUX/Budget.canvas",
    "Work 2027/Japan/Kyoto Osaka.canvas",
  ]);
  assertEquals(renamed, [
    { from: "Work: 2027", to: "Work 2027" },
    { from: "AUX", to: "_AUX" },
    { from: "Plan?", to: "Plan.canvas" },
    { from: "Kyoto|Osaka", to: "Kyoto Osaka.canvas" },
  ]);
});

Deno.test("renames: a vault's templates are told when their names change", () => {
  const renamed: ExportRename[] = [];
  const files = exportCollection(
    "Vault",
    [],
    "canvas",
    undefined,
    [],
    [{ name: "Retro: weekly", description: "", fragment: {} }],
    [],
    renamed,
  );
  assertEquals(files.map((file) => file.name), ["Vault/templates/Retro weekly.json"]);
  assertEquals(renamed, [{ from: "Retro: weekly", to: "Retro weekly.json" }]);
});

Deno.test("safeFileName never splits an emoji at the length limit", () => {
  for (const padding of [98, 99, 100]) {
    const name = `${"a".repeat(padding)}\u{1F600}tail`;
    const written = safeFileName(name, ".md", new Set());
    assert(written.isWellFormed(), `padding ${padding} wrote a broken name`);
    assert(written.length <= 100 + ".md".length);
  }
});

Deno.test("safeFileName never ends a folder name in a dot or space left by the length cut", () => {
  for (const [padding, tail] of [[99, ".b"], [98, " . x"], [99, " x"]] as const) {
    const written = safeFileName(`${"a".repeat(padding)}${tail}`, "", new Set());
    assert(!/[. ]$/.test(written), JSON.stringify(written));
  }
});
