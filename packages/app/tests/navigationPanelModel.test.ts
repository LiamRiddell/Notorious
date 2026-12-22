/**
 * The navigation panel's rules (ADR-0462): when it docks and when it overlays, what is kept on the
 * device, the rows it lists (Home, Recent, projects with the boards of the open ones, results),
 * the scroll window over a thousand projects, which row a key moves to, the slide's phases, and the
 * camera's follow. Hostile names, numbers and stored text change nothing and throw nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { SIZE_TOKENS } from "@notorious/ui";
import type { NavSnapshot } from "../src/navModel.ts";
import {
  cameraShift,
  DOCK_MIN_WINDOW,
  dockPhase,
  initiallyOpen,
  isChoosable,
  keepsChoice,
  keepStep,
  keptOpenText,
  markExpanded,
  menuPointOf,
  openAtStart,
  openOnFirstRun,
  overlayHoldsScreen,
  overlayShutsForSettings,
  PANEL_WIDTH,
  panelItems,
  panelMode,
  readKeptOpen,
  resizeOutcome,
  RESULT_ROWS,
  scrollTopToShowRing,
  searchItems,
  settledPhase,
  shutsAtNarrowStart,
  stepActive,
  visibleRange,
} from "../src/navigationPanelModel.ts";
import type { TreeEntry } from "../src/types.ts";

/**
 * A project.
 */
function project(id: string, name: string): TreeEntry {
  return { id, kind: "project", name, parent: null, index: 0, documentId: null };
}

/**
 * A board in `parent`.
 */
function board(id: string, name: string, parent: string | null): TreeEntry {
  return { id, kind: "board", name, parent, index: 0, documentId: `doc-${id}` };
}

/**
 * The vault with the tree `entries`, showing `shown`.
 */
function snapshot(entries: readonly TreeEntry[], shown: string | null = null): NavSnapshot {
  return {
    entries,
    board: shown,
    vault: { id: "v1", name: "My vault" },
    recent: [],
    elsewhere: [],
  };
}

Deno.test("panel: docks from 800 pixels, overlays below, and the tokens say the same", () => {
  assertEquals(panelMode(false, 1920), "closed");
  assertEquals(panelMode(true, DOCK_MIN_WINDOW), "docked");
  assertEquals(panelMode(true, DOCK_MIN_WINDOW - 1), "overlay");
  assertEquals(panelMode(true, 500), "overlay", "the narrowest window");
  assertEquals(panelMode(true, Number.NaN), "overlay", "a width that is no number never docks");
  assertEquals(SIZE_TOKENS["navigation-panel-width"], PANEL_WIDTH);
  assertEquals(SIZE_TOKENS["dock-min-window"], DOCK_MIN_WINDOW);
});

Deno.test("panel: on a first run it opens in a wide window only", () => {
  assert(openOnFirstRun(1280));
  assert(!openOnFirstRun(1023));
  assert(!openOnFirstRun(Number.NaN));
});

Deno.test("panel: what the device kept is read back, and anything else is nothing", () => {
  assertEquals(readKeptOpen(keptOpenText(true)), true);
  assertEquals(readKeptOpen(keptOpenText(false)), false);
  assertEquals(readKeptOpen(null), null);
  for (
    const text of [
      "",
      "{",
      "null",
      "[]",
      '{"open":"yes"}',
      '{"open":1}',
      "{}",
      "__proto__",
      "9".repeat(10_000),
    ]
  ) assertEquals(readKeptOpen(text), null, text.slice(0, 20));
  // A stored name that is a prototype word is not the field.
  assertEquals(readKeptOpen('{"__proto__":{"open":true}}'), null);
});

Deno.test("panel rows: Home first, the project of the board shown open, the rest shut", () => {
  const tree = [
    project("p1", "Japan"),
    board("b1", "Budget", "p1"),
    board("b2", "Plan", "p1"),
    project("p2", "Work"),
    board("b3", "Roadmap", "p2"),
    board("b4", "Loose", null),
  ];
  const here = snapshot(tree, "b1");
  const open = initiallyOpen(here);
  assertEquals([...open], ["p1"]);
  const items = panelItems(here, ["b3"], open);
  assertEquals(items.map((item) => item.kind), [
    "home",
    "heading",
    "recent",
    "heading",
    "newProject",
    "project",
    "board",
    "board",
    "project",
    "board",
  ]);
  assertEquals(items[0], { key: "home", kind: "home", current: false });
  const kinds = items.filter((item) => item.kind === "project");
  assertEquals(kinds.map((item) => item.kind === "project" && item.count), [2, 1]);
  // On Home, Home is current and no project is open.
  const home = snapshot(tree, null);
  assertEquals(panelItems(home, [], initiallyOpen(home))[0]?.kind, "home");
  assertEquals(panelItems(home, [], new Set())[0], { key: "home", kind: "home", current: true });
  assertEquals(panelItems(snapshot([]), [], new Set()).at(-1)?.kind, "none");
});

Deno.test("panel rows: a thousand projects are one list, and the window draws a screenful", () => {
  const tree: TreeEntry[] = [];
  for (let at = 0; at < 1_000; at++) {
    tree.push(project(`p${at}`, `Project ${at}`));
    tree.push(board(`b${at}`, `Board ${at}`, `p${at}`));
  }
  const items = panelItems(snapshot(tree), [], new Set(["p500"]));
  // Home, the heading, New project, a thousand projects and the one board of the open project.
  assertEquals(items.length, 1 + 1 + 1 + 1_000 + 1);
  const range = visibleRange(items.length, 40, 12_000, 600);
  assert(range.end - range.start <= 15 + 8, "a screenful and the overscan");
  assert(range.start > 0 && range.end <= items.length);
  assertEquals(new Set(items.map((item) => item.key)).size, items.length, "every key once");
});

Deno.test("panel rows: hostile names are only text, in rows of their own", () => {
  const names = [
    "__proto__",
    "<script>alert(1)</script>",
    "‮evil",
    "x".repeat(5_000),
    "constructor",
  ];
  const tree = names.flatMap((
    name,
    at,
  ) => [project(`p${at}`, name), board(`b${at}`, name, `p${at}`)]);
  const items = panelItems(snapshot(tree), [], new Set(tree.map((entry) => entry.id)));
  assertEquals(items.filter((item) => item.kind === "project").length, names.length);
  for (const item of items) assert(typeof item.key === "string");
});

Deno.test("panel search: ranked hits, boards first, a cap and a count, or one line of nothing", () => {
  const tree = [
    project("p1", "Japan"),
    board("b1", "Japan budget", "p1"),
    board("b2", "Plan", "p1"),
  ];
  const found = searchItems("japan", snapshot(tree), []);
  assertEquals(found[0]?.kind, "heading");
  const hits = found.filter((item) => item.kind === "hit");
  assertEquals(hits.length, 2);
  assertEquals(hits[0]?.kind === "hit" && hits[0].hit.kind, "board");
  assertEquals(searchItems("zzzz", snapshot(tree), []).map((item) => item.kind), ["none"]);
  assertEquals(searchItems("   ", snapshot(tree), []).map((item) => item.kind), ["none"]);
  const many = Array.from(
    { length: RESULT_ROWS + 30 },
    (_, at) => board(`b${at}`, `Trip ${at}`, null),
  );
  const capped = searchItems("trip", snapshot(many), []);
  assertEquals(capped.filter((item) => item.kind === "hit").length, RESULT_ROWS);
  assertEquals(capped.at(-1)?.kind, "more");
  for (const query of ["__proto__", "constructor", "(", "[", "\\", "*".repeat(10_000)]) {
    assert(searchItems(query, snapshot(tree), []).length >= 1, query.slice(0, 10));
  }
});

Deno.test("panel window: always inside the list, whatever it is asked", () => {
  assertEquals(visibleRange(0, 40, 0, 600), { start: 0, end: 0 });
  assertEquals(visibleRange(10, 0, 0, 600), { start: 0, end: 0 });
  assertEquals(visibleRange(10, 40, 0, 600), { start: 0, end: 10 });
  for (const bad of [-5, Number.NaN, Number.POSITIVE_INFINITY, 1e300]) {
    const range = visibleRange(100, 40, bad, bad);
    assert(range.start >= 0 && range.end <= 100 && range.start <= range.end, String(bad));
  }
  assertEquals(visibleRange(Number.NaN, 40, 0, 600), { start: 0, end: 0 });
});

Deno.test("panel keys: Up and Down skip headings, stop at the ends, Home and End jump", () => {
  const tree = [project("p1", "A"), board("b1", "B", "p1")];
  const items = panelItems(snapshot(tree, "b1"), [], new Set(["p1"]));
  const choosable = items.map((item, at) => isChoosable(item) ? at : -1).filter((at) => at >= 0);
  assertEquals(items[1]?.kind, "heading");
  assertEquals(stepActive(items, 0, "down"), choosable[1]);
  assertEquals(stepActive(items, choosable.at(-1) ?? 0, "down"), choosable.at(-1), "the end stays");
  assertEquals(stepActive(items, 0, "up"), 0, "the start stays");
  assertEquals(stepActive(items, -1, "down"), 0);
  assertEquals(stepActive(items, 3, "home"), 0);
  assertEquals(stepActive(items, 0, "end"), choosable.at(-1));
  assertEquals(stepActive([], -1, "down"), -1, "nothing to choose");
  const none = searchItems("zzzz", snapshot(tree), []);
  assertEquals(stepActive(none, -1, "down"), -1);
});

Deno.test("panel slide: turns round mid-slide, jumps under reduced motion, settles to an end", () => {
  assertEquals(dockPhase("closed", true, false), "opening");
  assertEquals(dockPhase("closed", true, true), "open");
  assertEquals(dockPhase("open", false, false), "closing");
  assertEquals(dockPhase("open", false, true), "closed");
  assertEquals(dockPhase("opening", false, false), "closing", "closed mid-slide");
  assertEquals(dockPhase("closing", true, false), "opening", "opened mid-slide");
  assertEquals(dockPhase("open", true, false), "open");
  assertEquals(dockPhase("closed", false, false), "closed");
  assertEquals(settledPhase("opening"), "open");
  assertEquals(settledPhase("closing"), "closed");
  assertEquals(settledPhase("open"), "open");
  assertEquals(settledPhase("closed"), "closed");
});

Deno.test("panel camera: the card's move is the camera's, and nothing odd moves it", () => {
  assertEquals(cameraShift(8, 280), 272);
  assertEquals(cameraShift(280, 8), -272);
  assertEquals(cameraShift(8, 8), 0);
  assertEquals(cameraShift(Number.NaN, 8), 0);
  assertEquals(cameraShift(8, Number.POSITIVE_INFINITY), 0);
});

Deno.test("panel rows: New project leads the projects, and Recently deleted is no row of the list", () => {
  const tree = [project("p1", "Japan"), board("b1", "Loose", null)];
  const kept = { ...snapshot(tree), removed: 3 };
  const items = panelItems(kept, [], new Set());
  const kinds = items.map((item) => item.kind);
  assertEquals(kinds.indexOf("newProject"), kinds.indexOf("heading", 1) + 1);
  // Recently deleted lives at the panel's foot (ADR-0565), so no count puts a row in the list.
  assertEquals(new Set<string>(items.map((item) => item.kind)).has("deleted"), false);
  assertEquals(items.at(-1)?.kind, "board");
  // New project is a row a key can reach and a press can choose.
  assert(items.filter((item) => item.kind === "newProject").every(isChoosable));
  for (const removed of [0, undefined, -1, Number.NaN]) {
    const none = panelItems({ ...snapshot(tree), removed }, [], new Set());
    assertEquals(none.length, items.length, String(removed));
  }
  // A vault with no projects still offers New project, so the first one is made from the panel.
  assertEquals(
    panelItems(snapshot([]), [], new Set()).some((item) => item.kind === "newProject"),
    true,
  );
  // Typing a search replaces New project with results.
  assert(!searchItems("zzz", kept, []).some((item) => item.kind === "newProject"));
});

Deno.test("menu point: under the button's inline end, the right edge or, mirrored, the left", () => {
  const rect = { left: 200, right: 232, bottom: 80 };
  assertEquals(menuPointOf(rect, false), { x: 232, y: 80 });
  assertEquals(menuPointOf(rect, true), { x: 200, y: 80 });
  // A rectangle that is no number opens at the origin, never off the screen.
  assertEquals(menuPointOf({ left: Number.NaN, right: Number.NaN, bottom: 5 }, false), {
    x: 0,
    y: 0,
  });
  assertEquals(menuPointOf({ left: 0, right: 1, bottom: Number.POSITIVE_INFINITY }, true), {
    x: 0,
    y: 0,
  });
});

Deno.test("overlay: a window narrower than the dock starts with it shut, whatever was kept (ADR-0575)", () => {
  for (const kept of [true, false, null]) {
    for (const width of [0, 320, 500, 799, -1, Number.NaN]) {
      assertEquals(openAtStart(width, kept), false, `${width} wide, kept ${kept}`);
    }
  }
  // A wide window starts as kept, and on a first run by its width.
  assertEquals(openAtStart(1280, true), true);
  assertEquals(openAtStart(1280, false), false);
  assertEquals(openAtStart(800, null), false);
  assertEquals(openAtStart(1024, null), true);
  assertEquals(openAtStart(Number.POSITIVE_INFINITY, null), true);
});

Deno.test("overlay: across the dock's width the panel takes its new mode's state at once and unkept", () => {
  // Shrinking shuts it, so the overlay never covers the board unasked.
  assertEquals(resizeOutcome(true, DOCK_MIN_WINDOW - 1, true), { open: false, instant: true });
  assertEquals(resizeOutcome(true, 500, null), { open: false, instant: true });
  // Widening gives back what the device kept, not what the overlay was doing.
  assertEquals(resizeOutcome(false, DOCK_MIN_WINDOW, true), { open: true, instant: true });
  assertEquals(resizeOutcome(false, 1600, false), { open: false, instant: true });
  // Staying on one side is not a crossing, whatever the width does.
  assertEquals(resizeOutcome(true, 1600, true), null);
  assertEquals(resizeOutcome(false, 300, true), null);
});

Deno.test("overlay: a rapid run of resizes across 800 and back ends as the device kept it, writes nothing and never throws", () => {
  for (const kept of [true, false, null]) {
    let wide = true;
    let open = openAtStart(1280, kept);
    for (let step = 0; step < 200; step++) {
      // A hostile series: every width, including nonsense, in a rapid zigzag.
      const width = [1280, 700, 799, 800, Number.NaN, -5, 1e9, 0][step % 8] ?? 0;
      const outcome = resizeOutcome(wide, width, kept);
      if (outcome !== null) open = outcome.open;
      wide = keepsChoice(width);
      // Whatever the window did, a narrow window shows no overlay and a wide one shows what was kept.
      if (outcome !== null) assertEquals(open, wide ? openAtStart(width, kept) : false);
    }
  }
});

Deno.test("overlay: a narrow start is shut whatever the store holds, so a redrawn dock shows no overlay", () => {
  assertEquals(shutsAtNarrowStart(700, true), true);
  assertEquals(shutsAtNarrowStart(700, false), false);
  assertEquals(shutsAtNarrowStart(DOCK_MIN_WINDOW, true), false);
  assertEquals(shutsAtNarrowStart(Number.NaN, true), true);
});

Deno.test("overlay: only a choice made while the panel docks is kept", () => {
  assertEquals(keepsChoice(DOCK_MIN_WINDOW), true);
  assertEquals(keepsChoice(DOCK_MIN_WINDOW - 1), false);
  assertEquals(keepsChoice(Number.NaN), false);
  assertEquals(keepsChoice(0), false);
});

Deno.test("settings: an overlay is shut as Settings draws, a docked panel is only not drawn (ADR-0574)", () => {
  assertEquals(overlayShutsForSettings("overlay", true), true);
  assertEquals(overlayShutsForSettings("docked", true), false);
  assertEquals(overlayShutsForSettings("closed", true), false);
  for (const mode of ["overlay", "docked", "closed"] as const) {
    assertEquals(overlayShutsForSettings(mode, false), false, `${mode} outside Settings`);
  }
});

Deno.test("settings: nothing is kept while Settings shows, and a kept open panel returns when the window docks", () => {
  const base = { settingsShown: false, wasPaused: false, wide: true, open: true, kept: true };
  assertEquals(keepStep(base), { paused: false, write: true, reopen: false });
  // The dock shut an overlay for Settings: the shut state is not written.
  assertEquals(keepStep({ ...base, settingsShown: true, open: false }), {
    paused: true,
    write: false,
    reopen: false,
  });
  // Back, narrow: no overlay returns unasked and the kept value stays.
  assertEquals(keepStep({ ...base, wasPaused: true, wide: false, open: false }), {
    paused: false,
    write: false,
    reopen: false,
  });
  // Back, wide, kept open, shut meanwhile: it returns docked.
  assertEquals(keepStep({ ...base, wasPaused: true, open: false }).reopen, true);
  // Kept shut or never decided: nothing is reopened. Open already: nothing to do.
  assertEquals(keepStep({ ...base, wasPaused: true, open: false, kept: false }).reopen, false);
  assertEquals(keepStep({ ...base, wasPaused: true, open: false, kept: null }).reopen, false);
  assertEquals(keepStep({ ...base, wasPaused: true }).reopen, false);
  // After the step back, the next change is kept again.
  assertEquals(keepStep(base).write, true);
});

Deno.test("settings: the mark says expanded only while the panel is on screen", () => {
  assertEquals(markExpanded(true, false), true);
  assertEquals(markExpanded(true, true), false, "Settings holds its place");
  assertEquals(markExpanded(false, false), false);
  assertEquals(markExpanded(false, true), false);
});

Deno.test("scrollTopToShowRing brings the whole ring of a row into the window, 4 px each side", () => {
  // A window of 200 px (both paddings counted), rows of 40, a ring reach of 4: row 5's ring spans
  // 200 to 248 in the scroll box, so a window at 0 scrolls to 48 to show its bottom edge. The old
  // measure stopped at 40 and left the ring 8 px below the window.
  assertEquals(scrollTopToShowRing(5, 40, 4, 0, 200), 48);
  const top = scrollTopToShowRing(5, 40, 4, 0, 200);
  assert(top + 200 >= 5 * 40 + 40 + 2 * 4, "the ring's bottom is in the window");
  // A ring already inside the window leaves the offset alone.
  assertEquals(scrollTopToShowRing(2, 40, 4, 0, 200), 0);
  // A row above the window brings the ring's top to the window's top.
  assertEquals(scrollTopToShowRing(1, 40, 4, 120, 200), 40);
  // The first row shows from the very top.
  assertEquals(scrollTopToShowRing(0, 40, 4, 300, 200), 0);
  // The last row of a thousand: the offset the scroll box can reach, never past it.
  assertEquals(scrollTopToShowRing(999, 40, 4, 0, 200), 999 * 40 + 40 + 8 - 200);
});

Deno.test("scrollTopToShowRing reads hostile numbers as zero and never answers a negative", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -50]) {
    assertEquals(scrollTopToShowRing(bad, 40, 4, 0, 200), 0);
    assert(scrollTopToShowRing(3, 40, 4, bad, 200) >= 0);
    assert(scrollTopToShowRing(3, bad, 4, 0, 200) >= 0);
    assert(scrollTopToShowRing(3, 40, bad, 0, 200) >= 0);
    assert(scrollTopToShowRing(3, 40, 4, 0, bad) >= 0);
  }
  // A window too short for even one row still answers the ring's bottom, never a negative.
  assertEquals(scrollTopToShowRing(2, 40, 4, 0, 0), 2 * 40 + 40 + 8);
});

Deno.test("the overlay holds the screen behind it while it slides in and stays, and lets go as it leaves (#3924)", () => {
  assertEquals(overlayHoldsScreen("overlay", "opening", false), true);
  assertEquals(overlayHoldsScreen("overlay", "open", false), true);
  assertEquals(overlayHoldsScreen("overlay", "closing", false), false, "free for the mark");
  assertEquals(overlayHoldsScreen("overlay", "closed", false), false);
  assertEquals(overlayHoldsScreen("docked", "open", false), false, "a docked panel holds nothing");
  assertEquals(overlayHoldsScreen("closed", "open", false), false);
  assertEquals(overlayHoldsScreen("overlay", "open", true), false, "Settings takes the place");
});
