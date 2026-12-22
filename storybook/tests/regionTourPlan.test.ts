import { assertEquals } from "@std/assert";
import {
  coverageProblem,
  says,
  type TourExpectation,
  tourProblem,
  type TourReading,
  type TourStop,
} from "../scripts/regionTourPlan.ts";

/**
 * The words each region of the small window is announced by, written out here and not read from
 * the catalog, so a wrong catalog entry fails the tour.
 */
const WORDS: Record<string, string> = {
  title: "Title bar",
  tools: "Tool rail",
  board: "Board",
  view: "Canvas controls",
};

const EXPECT: TourExpectation = {
  skipLinks: ["Skip to the board", "Skip to first block", "Keyboard shortcuts"],
  required: ["title", "tools", "board", "view"],
  selfNamed: ["board"],
  words: (region) => Object.hasOwn(WORDS, region) ? WORDS[region] : undefined,
};

/**
 * A stop in a region, saying the region's own words unless told otherwise.
 */
const at = (region: string, spoken = EXPECT.words(region) ?? "", skip = ""): TourStop => ({
  region,
  spoken,
  skip,
});

/**
 * A tour that passes: Tab goes over the three skip links to the title bar, F6 goes round the four
 * regions and back (the board's stop names itself, so the live region keeps what it said), and
 * Shift+F6 walks the ring back; Enter on the first two links reaches the board.
 */
function good(): TourReading {
  return {
    tabs: [
      at("", "", "Skip to the board"),
      at("", "", "Skip to first block"),
      at("", "", "Keyboard shortcuts"),
      at("title"),
    ],
    start: "title",
    forward: [at("tools"), at("board", "Tool rail"), at("view"), at("title")],
    backward: [at("view"), at("board"), at("tools"), at("title")],
    drawn: ["title", "tools", "board", "view"],
    enterOnSkips: { board: true, firstBlock: true },
  };
}

Deno.test("region tour: Tab over the skip links, F6 round every region and back, Shift+F6 round again, passes", () => {
  assertEquals(tourProblem(good(), EXPECT), null);
});

Deno.test("region tour: Tab that never presses, or lands on a control first, fails", () => {
  assertEquals(
    tourProblem({ ...good(), tabs: [] }, EXPECT),
    "Tab was never pressed from page load",
  );
  assertEquals(
    tourProblem({ ...good(), tabs: [at("tools"), at("title")] }, EXPECT),
    "the first Tab from page load went to the tools region, not a skip link",
  );
});

Deno.test("region tour: Tab that never reaches the title bar, or strays before it, fails", () => {
  const skips = good().tabs.slice(0, 3);
  assertEquals(
    tourProblem({ ...good(), tabs: skips }, EXPECT),
    "Tab from page load never reached the title bar",
  );
  const stray = [skips[0] ?? at(""), at("tools"), at("title")];
  assertEquals(
    tourProblem({ ...good(), tabs: stray }, EXPECT),
    "Tab went somewhere other than a skip link before the title bar",
  );
});

Deno.test("region tour: two skip links or the wrong three fail, the three are named here and not read back", () => {
  const link = (name: string) => at("", "", name);
  const two = [link("Skip to the board"), link("Keyboard shortcuts"), at("title")];
  assertEquals(
    tourProblem({ ...good(), tabs: two }, EXPECT),
    'Tab met the skip links "Skip to the board, Keyboard shortcuts", not "Skip to the board, Skip to first block, Keyboard shortcuts"',
  );
  const renamed = [
    link("Skip to the board"),
    link("Skip to first block"),
    link("Shortcuts"),
    at("title"),
  ];
  assertEquals(
    tourProblem({ ...good(), tabs: renamed }, EXPECT)?.startsWith("Tab met the skip links"),
    true,
  );
});

Deno.test("region tour: the title bar's arrival by Tab must be named", () => {
  const tabs = [...good().tabs.slice(0, 3), at("title", "")];
  assertEquals(
    tourProblem({ ...good(), tabs }, EXPECT),
    'Tab into the title bar said "", not "Title bar"',
  );
});

Deno.test("region tour: F6 that stays in a region, leaves them all or never closes fails", () => {
  const stays = tourProblem({ ...good(), forward: [at("tools"), at("tools")] }, EXPECT);
  assertEquals(stays, "F6 press 2 stayed in the tools region");
  const out = tourProblem({ ...good(), forward: [at("tools"), at("", "")] }, EXPECT);
  assertEquals(out, "F6 took the keyboard out of every region");
  const open = tourProblem({ ...good(), forward: [at("tools"), at("board")] }, EXPECT);
  assertEquals(open, "F6 never came back to the title region: tools, board");
  assertEquals(tourProblem({ ...good(), forward: [] }, EXPECT), "F6 was never pressed");
});

Deno.test("region tour: a region the window draws that F6 skipped fails, and a window that stops drawing one fails", () => {
  const skipped = { ...good(), forward: [at("board", "Title bar"), at("view"), at("title")] };
  assertEquals(tourProblem(skipped, EXPECT), "F6 never reached the tools region");
  // A region that lost its mark would shrink what is drawn and the tour must not shrink with it.
  assertEquals(
    tourProblem({ ...good(), drawn: ["title", "tools", "board"] }, EXPECT),
    "the window does not draw the view region (it draws title, tools, board)",
  );
  assertEquals(
    tourProblem({ ...good(), drawn: [] }, EXPECT),
    "the window does not draw the title, tools, board, view region (it draws none)",
  );
});

Deno.test("region tour: an arrival that is not named, named wrongly, or repeated for the board fails", () => {
  const silent = { ...good(), forward: [at("tools", ""), at("board"), at("view"), at("title")] };
  assertEquals(
    tourProblem(silent, EXPECT),
    'F6 into the tools region said "", not "Tool rail"',
  );
  const wrong = {
    ...good(),
    forward: [at("tools", "Board"), at("board"), at("view"), at("title")],
  };
  assertEquals(
    tourProblem(wrong, EXPECT),
    'F6 into the tools region said "Board", not "Tool rail"',
  );
  // The board's stop names itself: the live region must keep what it said, not say Board.
  const twice = {
    ...good(),
    forward: [at("tools"), at("board", "Board"), at("view"), at("title")],
  };
  assertEquals(
    tourProblem(twice, EXPECT),
    'F6 into the board region said "Board", which its own stop already says',
  );
  // What is said together within the announcer's half second is joined, and a region's name may
  // share the text with another announcement: it still said its name.
  const zoomed = {
    ...good(),
    forward: [
      at("tools"),
      at("board", "Tool rail"),
      at("view", "Canvas controls. Zoom 100%"),
      at("title"),
    ],
  };
  assertEquals(tourProblem(zoomed, EXPECT), null);
  // A name that is only part of a longer word is not the name.
  const partial = {
    ...good(),
    forward: [at("tools", "Tool rail extra"), at("board"), at("view"), at("title")],
  };
  assertEquals(
    tourProblem(partial, EXPECT),
    'F6 into the tools region said "Tool rail extra", not "Tool rail"',
  );
});

Deno.test("region tour: says finds a name among what the live region says together, and nothing else", () => {
  assertEquals(says("Tool rail", "Tool rail"), true);
  assertEquals(says("Zoom 100%. Tool rail", "Tool rail"), true);
  assertEquals(says("Tool rail. Zoom 100%", "Tool rail"), true);
  assertEquals(says("Tool rail extra", "Tool rail"), false);
  assertEquals(says("", "Tool rail"), false);
  // No words never match, and a hostile text is only text.
  for (const hostile of ["", "__proto__", "constructor", ". ", "<script>"]) {
    assertEquals(says(hostile, ""), false);
    assertEquals(says(hostile, "Tool rail"), false);
  }
});

Deno.test("region tour: Shift+F6 that does not walk the whole ring back, or stops short, fails", () => {
  assertEquals(
    tourProblem({ ...good(), backward: [at("tools")] }, EXPECT),
    "Shift+F6 went tools, not back round the ring: view, board, tools, title",
  );
  assertEquals(
    tourProblem({ ...good(), backward: [] }, EXPECT),
    "Shift+F6 went nowhere, not back round the ring: view, board, tools, title",
  );
});

Deno.test("region tour: Enter on a skip link that leaves the keyboard off the board fails", () => {
  assertEquals(
    tourProblem({ ...good(), enterOnSkips: { board: false, firstBlock: true } }, EXPECT),
    "Enter on Skip to the board left the keyboard off it",
  );
  assertEquals(
    tourProblem({ ...good(), enterOnSkips: { board: true, firstBlock: false } }, EXPECT),
    "Enter on Skip to first block left the keyboard off the board",
  );
});

Deno.test("region tour: hostile region names from the page are never words", () => {
  for (const hostile of ["__proto__", "constructor", "toString", "<script>", ""]) {
    const forward = [at(hostile, "Board"), at("title")];
    assertEquals(
      tourProblem({ ...good(), forward }, EXPECT)?.startsWith("F6"),
      true,
      hostile,
    );
  }
});

Deno.test("region tour: a state drawn later is held to the ring alone, with its own required regions", () => {
  const later: TourExpectation = {
    ...EXPECT,
    entry: false,
    required: ["board", "toolbar", "view"],
    words: (region) => region === "toolbar" ? "Toolbar" : EXPECT.words(region),
  };
  const reading: TourReading = {
    tabs: [],
    start: "board",
    forward: [at("toolbar", "Toolbar"), at("view"), at("board", "Canvas controls")],
    backward: [at("view"), at("toolbar", "Toolbar"), at("board")],
    drawn: ["board", "toolbar", "view"],
    enterOnSkips: { board: false, firstBlock: false },
  };
  // No skip links, no title bar and no Enter on a link are asked of it.
  assertEquals(tourProblem(reading, later), null);
  // The same reading of a window's entry is refused for want of them.
  assertEquals(
    tourProblem(reading, { ...later, entry: true }),
    "Tab was never pressed from page load",
  );
  // The ring and the drawn regions are still held.
  assertEquals(
    tourProblem({ ...reading, drawn: ["board", "view"] }, later),
    "the window does not draw the toolbar region (it draws board, view)",
  );
  assertEquals(
    tourProblem({ ...reading, forward: [at("toolbar", "Toolbar"), at("board", "Toolbar")] }, later),
    "F6 never reached the view region",
  );
});

Deno.test("region tour coverage: every region of the ring is toured or excused with a reason", () => {
  const ring = ["title", "board", "toolbar", "toasts"];
  assertEquals(coverageProblem(ring, ["title", "board", "toolbar", "toasts"], {}), null);
  assertEquals(
    coverageProblem(ring, ["title", "board", "toolbar"], { toasts: "never drawn in this build" }),
    null,
  );
  assertEquals(
    coverageProblem(ring, ["title", "board"], {}),
    "the toolbar, toasts region is in the F6 ring but no tour draws it and none is excused",
  );
});

Deno.test("region tour coverage: a stale, unknown, empty or hostile excuse fails", () => {
  const ring = ["title", "board"];
  assertEquals(
    coverageProblem(ring, ["title", "board"], { board: "was off" }),
    "the board region is excused but a tour draws it",
  );
  assertEquals(
    coverageProblem(ring, ["title", "board"], { sidebar: "no such part" }),
    'the excuse for "sidebar" names no region of the ring',
  );
  assertEquals(
    coverageProblem(ring, ["title"], { board: "" }),
    "the board region is excused with no reason",
  );
  for (const hostile of ["__proto__", "constructor", "toString"]) {
    assertEquals(
      coverageProblem(ring, ["title", "board"], JSON.parse(`{"${hostile}": "a reason"}`)),
      `the excuse for "${hostile}" names no region of the ring`,
    );
  }
});
