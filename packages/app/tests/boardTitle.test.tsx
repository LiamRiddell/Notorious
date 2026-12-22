/**
 * The board island's path (ADR-0462, which moves ADR-0416's board part): the place words name the
 * board, then its project and vault, leaving out a part that is not known; Left and Right step
 * between Back, the path and the menu and stop at the ends, mirrored right to left; the board menu
 * starts with Open project and Open vault home and ends with the main menu, each run by its own
 * action; and the drawn island holds the path "Project › Board" and the board menu, with hostile
 * names drawn as text in their own bidirectional isolates; the title bar holds only the mark,
 * Search and the caption buttons.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { KIT_AMENDMENTS_CSS } from "@notorious/ui";
import { BoardTitle, placeWords, titleStep } from "../src/boardTitle.tsx";
import { type BoardIslandActions, placeChoice, placeRows } from "../src/boardIsland.tsx";
import { AppTitleBar } from "../src/titleBar.tsx";

Deno.test("board title: the place words name the board, then its project and vault", () => {
  assertEquals(
    placeWords({ board: "Trip", project: "Japan", vault: "My vault" }),
    "Trip, in Japan, My vault",
  );
  assertEquals(
    placeWords({ board: "Trip", project: null, vault: "My vault" }),
    "Trip, in My vault",
  );
  assertEquals(placeWords({ board: "Trip", project: "  ", vault: null }), "Trip");
});

Deno.test("board title: Left and Right step between Back, the path and the menu", () => {
  assertEquals(titleStep("ArrowRight", "back", false), "name");
  assertEquals(titleStep("ArrowRight", "name", false), "menu");
  assertEquals(titleStep("ArrowRight", "menu", false), null, "the end");
  assertEquals(titleStep("ArrowLeft", "back", false), null, "the start");
  assertEquals(titleStep("ArrowLeft", "menu", false), "name");
  // Right to left, the keys mirror.
  assertEquals(titleStep("ArrowLeft", "back", true), "name");
  assertEquals(titleStep("ArrowRight", "name", true), "back");
  // With no Back drawn, the path is first.
  assertEquals(titleStep("ArrowLeft", "name", false, ["name", "menu"]), null);
  assertEquals(
    titleStep("ArrowRight", "name", false, ["name", "menu"]),
    "menu",
  );
  assertEquals(
    titleStep("ArrowRight", "back", false, ["name", "menu"]),
    null,
    "not drawn",
  );
  for (const key of ["ArrowUp", "Tab", "", "__proto__"]) {
    assertEquals(titleStep(key, "name", false), null);
  }
});

/**
 * Actions that log what they are asked.
 */
function logged(): { actions: BoardIslandActions; log: string[] } {
  const log: string[] = [];
  return {
    log,
    actions: {
      goTo: () => log.push("go to"),
      go: (level) => log.push(`go ${level}`),
      mainMenu: () => log.push("main menu"),
      boardMenu: (open) => log.push(`board menu ${open}`),
      boardCommand: () => log.push("command"),
      commitRename: () => log.push("commit"),
      cancelRename: () => log.push("cancel"),
    },
  };
}

Deno.test("board menu: the place first, the main menu last, each run by its own action", () => {
  const rows = placeRows({ project: "Japan", vault: "My vault" });
  const labels = rows.map((row) => typeof row === "string" ? row : row.label ?? row.type);
  assertEquals(labels, ["Open Japan", "Open My vault home", "separator"]);
  assertEquals(placeRows({ project: null, vault: null }), [], "nothing known, no rows");
  assertEquals(placeRows({ project: "", vault: "V" }).length, 2, "the vault alone");
  const { actions, log } = logged();
  assert(placeChoice("place.project", actions));
  assert(placeChoice("place.vault", actions));
  assert(placeChoice("place.main-menu", actions));
  assert(!placeChoice("board.rename", actions), "a board row is the board menu's");
  assert(!placeChoice("__proto__", actions));
  assertEquals(log, [
    "go project",
    "board menu false",
    "go vault",
    "board menu false",
    "main menu",
    "board menu false",
  ]);
});

/**
 * Draws the board title for `board` in `project`.
 */
function draw(board: string, project: string | null = "Japan"): string {
  return renderToStaticMarkup(
    <BoardTitle
      board={board}
      project={project}
      vault="My vault"
      working={false}
      renaming={false}
      boardMenuOpen={false}
      boardMenu={null}
      onSwitch={() => {}}
      onRename={() => {}}
      onBoardMenu={() => {}}
      onCommitRename={() => {}}
      onCancelRename={() => {}}
    />,
  );
}

Deno.test("board title: the path Project › Board and the board menu, in isolates", () => {
  const html = draw("Trip budget");
  assertStringIncludes(html, 'data-measure="board-island-path"');
  assertStringIncludes(html, 'data-measure="board-island-menu"');
  assertStringIncludes(
    html,
    'aria-label="Trip budget, in Japan, My vault, board switcher"',
  );
  assertStringIncludes(
    html,
    '<bdi class="nui-board-title__project">Japan</bdi>',
  );
  assertStringIncludes(
    html,
    '<bdi class="nui-board-title__label">Trip budget</bdi>',
  );
  assert(
    html.indexOf("Japan</bdi>") < html.indexOf("Trip budget</bdi>"),
    "project first",
  );
  assertStringIncludes(html, 'data-icon="chevron-right"');
  assertStringIncludes(html, 'data-icon="chevron-down"');
  assertStringIncludes(html, 'data-icon="ellipsis-vertical"');
  // A board with no project shows the board alone, with no separator.
  const alone = draw("Trip budget", null);
  assert(!alone.includes("nui-board-title__project"));
  assert(!alone.includes("chevron-right"));
});

Deno.test("board title: hostile names are text, isolated, and cut with an ellipsis", () => {
  const override = String.fromCodePoint(0x202e);
  const hostile = draw(
    `<script>alert(1)</script>${override}evil`,
    `${override}<img src=x onerror=alert(1)>`,
  );
  assert(!hostile.includes("<script>alert"), "script-shaped text is text");
  assert(!hostile.includes("<img src"), "markup in a project is text");
  const long = draw("x".repeat(10_000), "y".repeat(10_000));
  assertStringIncludes(long, "nui-board-title__label");
  // The ellipsis is the island's rule: the label and the project cut, and the separator mirrors
  // right to left.
  assertStringIncludes(
    KIT_AMENDMENTS_CSS,
    ":root .nui-board-title__label { min-width: 0; overflow: hidden; text-overflow: ellipsis;",
  );
  assertStringIncludes(
    KIT_AMENDMENTS_CSS,
    ".nui-board-title__sep:dir(rtl) { transform: scaleX(-1); }",
  );
  assertStringIncludes(
    KIT_AMENDMENTS_CSS,
    ".nui-board-title__project { flex: 0 1 auto;",
  );
});

Deno.test("title bar: the mark, Search and the caption buttons only, nothing of a board", () => {
  const html = renderToStaticMarkup(
    <AppTitleBar vault actions={{ search: () => {} }} />,
  );
  assertStringIncludes(html, 'id="titlebar-menu"');
  assertStringIncludes(html, 'aria-label="Navigation"');
  assertStringIncludes(html, 'aria-expanded="false"');
  assertStringIncludes(html, 'aria-controls="navigation-panel"');
  assert(!html.includes('aria-haspopup="menu"'), "the mark is no menu button");
  assertStringIncludes(html, 'data-measure="title-bar-search"');
  assert(!html.includes('id="titlebar-home"'), "no Home button");
  assert(!html.includes("board-island"), "no board part");
  assert(!html.includes("chevron-right"), "no breadcrumb");
  // Before a vault opens the bar is the launcher's: a picture of the mark, no Search.
  const minimal = renderToStaticMarkup(
    <AppTitleBar vault={false} actions={{ search: () => {} }} />,
  );
  assert(!minimal.includes('data-measure="title-bar-search"'));
  assert(!minimal.includes('id="titlebar-menu"'));
  // An open panel says so on the mark.
  const open = renderToStaticMarkup(
    <AppTitleBar vault actions={{}} navigationOpen />,
  );
  assertStringIncludes(open, 'aria-expanded="true"');
});
