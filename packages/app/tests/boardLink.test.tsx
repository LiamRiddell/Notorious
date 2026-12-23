/**
 * @module
 * Tests for the board link card in the app (ADR-0072, #417): what each card shows of the board
 * it points at, read from the vault and kept current as the board is renamed, moved, deleted and
 * restored; the card drawn in each state in both themes, its names drawn as text; its toolbar,
 * its menu rows, the ways to make one (the rail's More blocks, the board menu, the empty board's
 * More), each naming a registered command; the board picker's lists; what the board link
 * commands do on a board; and the page's commands routing to them with their inputs checked.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes, assertThrows } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  layoutPreview,
  type LinkPreview,
  PREVIEW_FRAME,
  type SceneBlock,
  type SceneLink,
  stickyPaperToken,
} from "@notorious/canvas";
import { createRegistry } from "@notorious/commands";
import { NO_STYLE } from "@notorious/model/blocks";
import { BoardLinkCard, cardCaption } from "../src/blocks/boardLink/card.tsx";
import {
  PREVIEW_VIEW_BOX,
  stickyPaperProperty,
  tilePaint,
} from "../src/blocks/boardLink/preview.tsx";
import { LINK_SECTION, linkRows, openRefusal } from "../src/blocks/boardLink/rows.ts";
import { BOARD_LINK_VIEW } from "../src/blocks/boardLink/view.ts";
import { BLOCK_VIEWS, viewsInOrder } from "../src/blocks/registry.ts";
import { type CardActions, CardActionsContext } from "../src/blocks/shared/cardActions.ts";
import type { CommandCallOf, MenuRow } from "../src/blocks/shared/contract.ts";
import { linkActions, type LinkHost, subBoardName } from "../src/boardLinkActions.ts";
import {
  hiddenLook,
  hideLinks,
  LinkDirectory,
  linksToBoard,
  type LinkVault,
  sameLook,
} from "../src/boardLinks.ts";
import { sceneFragmentSource } from "../src/boardFragments.ts";
import { activationOf } from "../src/editing/entryRequests.ts";
import { linkPickerLists, pickedDocument } from "../src/linkPicker.tsx";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import type { LinkPick } from "../src/store/boardStoreTypes.ts";
import { moreSlot } from "../src/toolSlots.ts";
import type { Removal, TreeEntry } from "../src/types.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * The boards of the test vault, by document id.
 */
const PLANNING = "01JB8Q00000000000000000PNN";
const BUDGET = "01JB8Q00000000000000000BGT";
const FLIGHTS = "01JB8Q00000000000000000FTT";
const ELSEWHERE = "01JB8Q00000000000000000XYZ";

/**
 * A tree entry with its defaults.
 */
function entry(fields: Partial<TreeEntry> & Pick<TreeEntry, "id" | "name">): TreeEntry {
  return { kind: "board", parent: null, index: 0, documentId: null, ...fields };
}

/**
 * The test vault: Trip holds Planning (the board shown) and Budget; Flights is in Travel.
 */
function vault(changes: Partial<LinkVault> = {}): LinkVault {
  return {
    entries: [
      entry({ id: "p-trip", kind: "project", name: "Trip" }),
      entry({ id: "p-travel", kind: "project", name: "Travel" }),
      entry({ id: "b-planning", name: "Planning", parent: "p-trip", documentId: PLANNING }),
      entry({ id: "b-budget", name: "Budget", parent: "p-trip", documentId: BUDGET }),
      entry({ id: "b-flights", name: "Flights", parent: "p-travel", documentId: FLIGHTS }),
    ],
    removed: [],
    summaries: {
      [BUDGET]: {
        blocks: 2,
        notes: 1,
        editedAt: null,
        tiles: [{ x: 0, y: 0, w: 50, h: 50, tone: "amber" }],
      },
    },
    ...changes,
  };
}

/**
 * A board link card pointing at `target`.
 */
function card(target: string | undefined, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "l1",
    kind: "boardLink",
    x: 0,
    y: 0,
    w: 320,
    h: 220,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    ...(target === undefined ? {} : { target }),
    ...fields,
  };
}

/**
 * A look in a state.
 */
function look(state: SceneLink["state"], name = "Budget", project: string | null = null) {
  const preview: LinkPreview | null = layoutPreview(BUDGET, [
    { x: 0, y: 0, w: 60, h: 40, tone: "blue" },
  ]);
  return { state, name, project, preview };
}

Deno.test("board link looks: each target reads its state, name, project and preview", () => {
  const links = new LinkDirectory(PLANNING);
  links.setVault(vault());
  assertEquals(links.look(BUDGET).state, "ok");
  assertEquals(links.look(BUDGET).name, "Budget");
  assertEquals(links.look(BUDGET).project, null, "the same project is not shown");
  assertEquals(links.look(BUDGET).preview?.tiles.length, 1);
  assertEquals(links.look(FLIGHTS).project, "Travel", "another project is shown");
  assertEquals(links.look(FLIGHTS).preview, null, "no summary yet: no preview");
  assertEquals(links.look(PLANNING).state, "self");
  assertEquals(links.look(ELSEWHERE).state, "missing", "a card from another vault");
  assertEquals(links.look(undefined).state, "missing");
  // The same target answers the same look, so the card is never drawn again for nothing.
  assert(links.look(BUDGET) === links.look(BUDGET));
});

Deno.test("board link looks: renamed, moved, deleted and restored while the card is shown", () => {
  const links = new LinkDirectory(PLANNING);
  const start = vault();
  links.setVault(start);
  const shown = links.decorate([card(BUDGET)]);
  const first = shown[0]?.link;
  assertEquals(first?.name, "Budget");
  // The same vault parts change nothing; an unrelated change keeps the look.
  assertFalse(links.setVault(start));
  assertFalse(links.setVault({ ...start, summaries: { ...start.summaries } }));
  assertEquals(links.relinked(shown), []);
  const rename = (name: string, parent: string | null): readonly TreeEntry[] =>
    start.entries.map((item) => item.documentId === BUDGET ? { ...item, name, parent } : item);
  assert(links.setVault({ ...start, entries: rename("Budget 2026", "p-trip") }));
  const renamed = links.relinked(shown);
  assertEquals(renamed.map((block) => block.link?.name), ["Budget 2026"]);
  assert(links.setVault({ ...start, entries: rename("Budget 2026", "p-travel") }));
  assertEquals(links.relinked(renamed).map((block) => block.link?.project), ["Travel"]);
  // Deleted: in Recently deleted, it offers Restore from that removal.
  const removal: Removal = {
    id: "0a0b0c0d-0000-4000-8000-000000000001",
    removedAt: "2026-10-08T00:00:00Z",
    kind: "board",
    name: "Budget 2026",
    parent: "p-trip",
    boards: 1,
    documents: [BUDGET],
  };
  const gone = start.entries.filter((item) => item.documentId !== BUDGET);
  assert(links.setVault({ ...start, entries: gone, removed: [removal] }));
  assertEquals(links.look(BUDGET).state, "deleted");
  assertEquals(links.removalOf(BUDGET), removal.id);
  // Deleted for good: not found.
  assert(links.setVault({ ...start, entries: gone, removed: [] }));
  assertEquals(links.look(BUDGET).state, "missing");
  assertEquals(links.removalOf(BUDGET), null);
  // Restored: the card works again, with the same look as before it went.
  assert(links.setVault(start));
  assertEquals(links.look(BUDGET).state, "ok");
  assertEquals(links.look(BUDGET).name, "Budget");
});

Deno.test("board link looks: hostile names are plain text, hostile ids are ordinary keys", async () => {
  await expectPrototypeUntouched(() => {
    const links = new LinkDirectory(PLANNING);
    const named = (name: string) =>
      vault({
        entries: [entry({ id: "b-x", name, documentId: BUDGET })],
      });
    for (
      const [name, shown] of [
        ["​‌‍", ""],
        ["‮gnp.exe", "gnp.exe"],
        ["<b>Bold</b>", "<b>Bold</b>"],
      ] as const
    ) {
      links.setVault(named(name));
      assertEquals(links.look(BUDGET).name, shown, JSON.stringify(name));
    }
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      assertEquals(links.look(word).state, "missing", JSON.stringify(word));
      assertEquals(links.removalOf(word), null);
      assertEquals(links.entryOf(word), undefined);
    }
    // A summary named like a prototype word is no board's.
    links.setVault(vault({ summaries: JSON.parse('{"__proto__": {"blocks": 1}}') }));
    assertEquals(links.look(BUDGET).preview, null);
  });
});

Deno.test("board link looks: a patch without link cards is passed on as it is", () => {
  const links = new LinkDirectory(PLANNING);
  const notes: SceneBlock[] = [{ ...card(undefined), kind: "note" }];
  assert(links.decorate(notes) === notes, "the same list, nothing made");
  assertFalse(linksToBoard({ ...card(BUDGET), kind: "note" }), "by definition, never by name");
  assert(linksToBoard(card(BUDGET)));
  assertFalse(linksToBoard({ ...card(BUDGET), kind: "__proto__" }));
});

Deno.test("board link card: its preview filling the card, its name on the shared header, in both themes", () => {
  const shown = card(BUDGET, { link: look("ok", "<script>alert(1)</script>", "Travel") });
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <BoardLinkCard block={shown} results={[]} />
      </div>,
    );
    assertFalse(html.includes("<script>"), "the name is text");
    // The name reaches assistive technology as the card's label; Open board is on the header.
    assertStringIncludes(html, "&lt;script&gt;alert(1)&lt;/script&gt;");
    assertFalse(html.includes('aria-label="Open board"'), "Open is the shared header's");
    assertStringIncludes(html, "border-radius:var(--radius-md);box-shadow:none");
    assertStringIncludes(html, "margin:var(--space-2);border-radius:var(--radius-xs)");
    assertStringIncludes(html, 'data-link-state="ok"');
    assertStringIncludes(html, 'data-link-preview="tiles"');
    assertStringIncludes(html, `viewBox="0 0 ${PREVIEW_FRAME.width} ${PREVIEW_FRAME.height}"`);
    assertStringIncludes(html, 'preserveAspectRatio="xMidYMid slice"', "cropped, not stretched");
  }
  assertEquals(PREVIEW_VIEW_BOX.width, PREVIEW_FRAME.width);
  assertEquals(PREVIEW_VIEW_BOX.height, PREVIEW_FRAME.height);
});

Deno.test("board link card: a sticky's tile is drawn in its own paper in both themes, others in their tone (#4118)", () => {
  const preview = layoutPreview(BUDGET, [
    { x: 0, y: 0, w: 30, h: 40, tone: "amber", color: "light_blue" },
    { x: 40, y: 0, w: 30, h: 40, tone: "amber", color: "light_pink" },
    { x: 80, y: 0, w: 30, h: 40, tone: "amber", color: "#12ab9f" },
    { x: 0, y: 50, w: 30, h: 40, tone: "amber" },
    { x: 40, y: 50, w: 30, h: 40, tone: "neutral" },
  ]);
  const shown = card(BUDGET, { link: { ...look("ok"), preview } });
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <BoardLinkCard block={shown} results={[]} />
      </div>,
    );
    // The theme's own paper decides each color, so the card follows the theme with no work here.
    assertStringIncludes(html, "var(--board-sticky-light-blue, var(--tone-amber-bg))");
    assertStringIncludes(html, "var(--board-sticky-light-pink, var(--tone-amber-bg))");
    assertStringIncludes(html, 'fill="#12ab9f"');
    assertStringIncludes(html, 'fill="var(--tone-amber-bg)"');
    assertStringIncludes(html, 'fill="var(--tone-neutral-bg)"');
  }
});

Deno.test("board link card: a tile's paint is a sticky's paper, a hex color or its tone, never a stored word", () => {
  // The canvas names the paper's property the same way, so the two draw one color.
  for (const name of ["light_yellow", "yellow", "dark_blue", "gray"]) {
    assertEquals(stickyPaperProperty(name), `--${stickyPaperToken(name)}`);
  }
  assertEquals(tilePaint({ tone: "blue" }), {
    fill: "var(--tone-blue-bg)",
    edge: "var(--tone-blue-border)",
  });
  assertEquals(tilePaint({ tone: "amber", color: "#12ab9f" }), {
    fill: "#12ab9f",
    edge: "#12ab9f",
  });
  const hostile = [
    ...PROTOTYPE_WORDS,
    "",
    "white",
    "Yellow",
    "#FFF",
    "red;}",
    "url(javascript:alert(1))",
    "var(--x)",
    "<b>",
    "x".repeat(10_000),
  ];
  for (const color of hostile) {
    assertEquals(tilePaint({ tone: "amber", color }), tilePaint({ tone: "amber" }), color);
  }
});

Deno.test("board link card: each state says what it is and offers what it can", () => {
  const draw = (block: SceneBlock) =>
    renderToStaticMarkup(<BoardLinkCard block={block} results={[]} />);
  const deleted = draw(card(BUDGET, { link: look("deleted") }));
  assertStringIncludes(deleted, "This board was deleted");
  assertStringIncludes(deleted, ">Restore<");
  assertStringIncludes(deleted, "grayscale");
  const missing = draw(card(ELSEWHERE, { link: look("missing") }));
  assertStringIncludes(missing, "Board not found");
  assertStringIncludes(missing, ELSEWHERE, "the id, for support");
  assertStringIncludes(missing, ">Change board<");
  assertStringIncludes(missing, ">Delete<");
  // A card locked in place offers Change board and Delete dimmed, until it is unlocked (#136).
  const disabledCount = (html: string) => html.match(/disabled=""/g)?.length ?? 0;
  const locked = draw(card(ELSEWHERE, { link: look("missing"), locked: true }));
  assertEquals(disabledCount(locked), disabledCount(missing) + 2);
  const self = draw(card(PLANNING, { link: look("self") }));
  assertStringIncludes(self, "Links to this board");
  assertFalse(self.includes(">Restore<") || self.includes(">Delete<"));
  // Before the page knows the board, the card says what it is.
  assertStringIncludes(draw(card(BUDGET)), "A link to another board");
  assertEquals(cardCaption(card(BUDGET, { link: look("ok", "") })), {
    text: "Untitled board",
    hint: true,
  });
  for (const side of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
    draw(card(BUDGET, { w: side, h: side, link: look("ok") }));
  }
});

Deno.test("board link card: its buttons run registered commands; a new board's name is typed", () => {
  const ran: string[] = [];
  const actions = (naming: string | null): CardActions => ({
    run: (command, input) => void ran.push(`${command} ${JSON.stringify(input)}`),
    naming,
  });
  const naming = renderToStaticMarkup(
    <CardActionsContext.Provider value={actions("l1")}>
      <BoardLinkCard block={card(BUDGET, { link: look("ok", "Untitled board") })} results={[]} />
    </CardActionsContext.Provider>,
  );
  assertStringIncludes(naming, "Board name", "the name is ready to type");
  const other = renderToStaticMarkup(
    <CardActionsContext.Provider value={actions("l2")}>
      <BoardLinkCard block={card(BUDGET, { link: look("ok") })} results={[]} />
    </CardActionsContext.Provider>,
  );
  assertFalse(other.includes("Board name"), "only the card being named");
  const registry = createRegistry();
  for (
    const command of [
      "app.board.open_link",
      "app.board.open_link_window",
      "app.board.restore_link",
      "app.board.change_link",
      "app.board.rename_link",
      "board.block.remove",
    ]
  ) {
    assert(registry.get(command) !== undefined, command);
  }
});

Deno.test("board link rows: Open board, Restore board and Change board for one card", () => {
  const labels = (rows: readonly MenuRow[]) => rows.map((row) => [row.label, row.disabled ?? ""]);
  assertEquals(labels(linkRows([card(BUDGET, { link: look("ok") })])), [
    ["Open board", ""],
    ["Change board", ""],
  ]);
  assertEquals(labels(linkRows([card(BUDGET, { link: look("deleted") })])), [
    ["Open board", "This board was deleted. Restore it first"],
    ["Restore board", ""],
    ["Change board", ""],
  ]);
  assertEquals(
    labels(linkRows([card(BUDGET, { link: look("missing") })]))[0]?.[1],
    "Board not found",
  );
  assertEquals(
    openRefusal(card(PLANNING, { link: look("self") })),
    "Links to this board, which is open",
  );
  assertEquals(linkRows([card(BUDGET), card(FLIGHTS, { id: "l2" })]), [], "none for several");
  assertEquals(linkRows([]), []);
  // Every row and control names a registered command.
  const registry = createRegistry();
  for (const row of linkRows([card(BUDGET, { link: look("deleted") })])) {
    const does = row.does;
    assert("command" in does && registry.get(does.command) !== undefined, row.id);
  }
  for (const control of LINK_SECTION.controls) {
    const action = control.action;
    assert("command" in action && registry.get(action.command)?.kind === "view", control.id);
  }
});

Deno.test("board link toolbar: Open board for one openable card, Change board for one", () => {
  const [open, change] = LINK_SECTION.controls;
  if (open === undefined || change === undefined) throw new Error("two controls");
  const one = { blocks: [card(BUDGET, { link: look("ok") })] };
  assertEquals(open.enabled(one), true);
  assertEquals(open.enabled({ blocks: [card(BUDGET, { link: look("deleted") })] }), {
    reason: "This board was deleted. Restore it first",
  });
  assertEquals(open.enabled({ blocks: [card(BUDGET), card(FLIGHTS, { id: "l2" })] }), {
    reason: "Select one board link",
  });
  assertEquals(change.enabled(one), true);
  const action = open.action;
  assert("inputs" in action);
  assertEquals(action.inputs(one), [{ block: "l1" }]);
  assertEquals(action.inputs({ blocks: [] }), []);
  // The view offers the section beside its fill, and a double click or Enter zooms to the card,
  // as the reference whiteboard's does; the Open arrow and Open board open its board.
  assertEquals(BOARD_LINK_VIEW.toolbar.map((section) => section.id)[0], "link");
  const opens: CommandCallOf | null = activationOf(card(BUDGET));
  assertEquals(opens, { command: "app.view.fit_selection", input: {} });
  assertEquals(activationOf({ ...card(BUDGET), kind: "note" }), null, "a note edits instead");
  assertEquals(activationOf(undefined), null);
});

Deno.test("making a link: More blocks, the board menu and More offer New sub board and Link a board", () => {
  const slot = moreSlot(viewsInOrder());
  assert(slot !== null);
  // An image's Image row follows once the images plugin joins (ADR-0117, ADR-0388).
  assertEquals(slot.variants.map((variant) => variant.label), [
    "New sub board",
    "Link a board",
  ]);
  assertEquals(slot.press("select"), null, "a press opens the flyout only");
  assertEquals(slot.pick?.("new-sub-board"), { command: "app.board.new_sub_board", input: {} });
  assertEquals(slot.pick?.("link-board"), { command: "app.board.link_board", input: {} });
  for (const word of [...PROTOTYPE_WORDS, "", "New sub board"]) {
    assertEquals(slot.pick?.(word), null, JSON.stringify(word));
  }
  assertEquals(moreSlot([BLOCK_VIEWS.note]), null, "no kind offers one: no slot");
  // Link a board is the core's; New sub board is the sub boards plugin's, declared by its package
  // and run by its tests (ADR-0395).
  const registry = createRegistry();
  assertEquals(registry.get("app.board.link_board")?.kind, "view");
  assertEquals(registry.get("app.board.new_sub_board"), undefined);
});

Deno.test("board picker: this project's boards, every board, and matches, never this board", () => {
  const entries = vault().entries;
  const lists = linkPickerLists(entries, PLANNING, "", false);
  assertEquals(lists.project.name, "Trip");
  assertEquals(lists.project.boards.map((row) => row.title), ["Budget"]);
  assertEquals(lists.results, []);
  const every = linkPickerLists(entries, PLANNING, "", true);
  assertEquals(every.project.boards.map((row) => row.title), ["Budget", "Flights"]);
  assertEquals(every.project.boards[1]?.project, "Travel");
  const found = linkPickerLists(entries, PLANNING, "  PLAN ", false);
  assertEquals(found.results, [], "the board shown is never offered");
  assertEquals(linkPickerLists(entries, PLANNING, "fli", false).results.map((row) => row.id), [
    "b-flights",
  ]);
  assertEquals(pickedDocument(entries, PLANNING, "b-flights"), FLIGHTS);
  assertEquals(pickedDocument(entries, PLANNING, "b-planning"), null);
  for (const row of [...PROTOTYPE_WORDS, "p-trip", 3, null, undefined]) {
    assertEquals(pickedDocument(entries, PLANNING, row), null, String(row));
  }
});

/**
 * A link host over a fake board and vault, recording what it was asked.
 */
function fakeHost(start: LinkVault = vault()): LinkHost & { log: string[]; blocks: SceneBlock[] } {
  const log: string[] = [];
  let entries = start.entries;
  const blocks: SceneBlock[] = [
    card(BUDGET, { link: look("ok") }),
    card(BUDGET, { id: "gone", link: look("deleted") }),
    { ...card(undefined), id: "n1", kind: "note" },
  ];
  return {
    log,
    blocks,
    board: PLANNING,
    block: (id) => blocks.find((block) => block.id === id),
    entries: () => entries,
    removalOf: (document) => document === BUDGET ? "removal-1" : null,
    addLink: (target, at) => {
      log.push(`add ${target} ${at === null ? "middle" : `${at.x},${at.y}`}`);
      return Promise.resolve("new-card");
    },
    run: (calls) => {
      log.push(calls.map((call) => `${call.command} ${JSON.stringify(call.input)}`).join("; "));
      return Promise.resolve(true);
    },
    vault: (command, input) => {
      log.push(`${command} ${JSON.stringify(input)}`);
      if (command !== "vault.board.create") {
        return Promise.resolve({ entries, created: null, board: null });
      }
      const made = entry({
        id: "b-new",
        name: String(input["name"]),
        parent: typeof input["parent"] === "string" ? input["parent"] : null,
        documentId: "01JB8Q00000000000000000NEW",
      });
      entries = [...entries, made];
      return Promise.resolve({ entries, created: "b-new", board: null });
    },
    openFromLink: (document, block) => {
      log.push(`open ${document} from ${block}`);
      return true;
    },
    reveal: (id) => void log.push(`reveal ${id}`),
    say: (message) => void log.push(`say ${message}`),
    setNaming: (id) => void log.push(`naming ${id}`),
    openPicker: (pick: LinkPick | null) => void log.push(`picker ${JSON.stringify(pick)}`),
  };
}

Deno.test("link actions: Open opens a card's board, keeping the way back, or says why not", () => {
  const host = fakeHost();
  const actions = linkActions(host);
  assert(actions.canOpen("l1"));
  assertFalse(actions.canOpen("gone"));
  assertFalse(actions.canOpen("n1"), "a note is no board link");
  actions.open("l1");
  actions.open("gone");
  actions.open("n1");
  actions.open("__proto__");
  assertEquals(host.log, [
    `open ${BUDGET} from l1`,
    "say This board was deleted. Restore it first",
    "say That is not a board link",
    "say That is not a board link",
  ]);
});

Deno.test("link actions: Open board in this window opens there and says a vault has one window (ADR-0271)", () => {
  const host = fakeHost();
  const actions = linkActions(host);
  actions.openInWindow("l1");
  actions.openInWindow("gone");
  actions.openInWindow("n1");
  actions.openInWindow("__proto__");
  assertEquals(host.log, [
    `open ${BUDGET} from l1`,
    "say A vault shows in one window, so the board opened in this window. Alt+Up goes back.",
    "say This board was deleted. Restore it first",
    "say That is not a board link",
    "say That is not a board link",
  ]);
});

Deno.test("link actions: New sub board tells what it made, so one undo takes the board with the card", async () => {
  const host = fakeHost();
  const remembered: string[] = [];
  const actions = linkActions({
    ...host,
    remember: (block, document) => void remembered.push(`${block} ${document}`),
  });
  await actions.newSubBoard(null);
  assertEquals(remembered, ["new-card 01JB8Q00000000000000000NEW"]);
  // A card the board refused leaves nothing to remember.
  const refused = linkActions({
    ...host,
    addLink: () => Promise.resolve(null),
    remember: (block) => void remembered.push(block),
  });
  await refused.newSubBoard(null);
  assertEquals(remembered.length, 1);
});

Deno.test("link actions: New sub board makes a board in this project, its card, and its name", async () => {
  const host = fakeHost(vault({
    entries: [
      ...vault().entries,
      entry({ id: "b-u", name: "Untitled board", parent: "p-trip", documentId: ELSEWHERE }),
    ],
  }));
  await linkActions(host).newSubBoard({ x: 10, y: 20 });
  assertEquals(host.log, [
    'vault.board.create {"name":"Untitled board 2","parent":"p-trip"}',
    "add 01JB8Q00000000000000000NEW 10,20",
    "reveal new-card",
    "naming new-card",
  ]);
  assertEquals(subBoardName([], null), "Untitled board");
});

Deno.test("link actions: the picker adds a card, re-points one, or refuses this board", async () => {
  const host = fakeHost();
  const actions = linkActions(host);
  actions.pick({ at: null });
  actions.pick({ block: "n1" });
  await actions.chosen({ at: { x: 1, y: 2 } }, FLIGHTS);
  await actions.chosen({ block: "l1" }, FLIGHTS);
  await actions.chosen({ block: "l1" }, PLANNING);
  await actions.chosen({ block: "missing" }, FLIGHTS);
  assertEquals(host.log, [
    'picker {"at":null}',
    "say That is not a board link",
    "picker null",
    `add ${FLIGHTS} 1,2`,
    "picker null",
    `board.link.retarget {"block":"l1","target":"${FLIGHTS}"}`,
    "picker null",
    "say A card cannot link to the board it is on",
    "picker null",
    "say That card is gone",
  ]);
});

Deno.test("link actions: Restore puts the board back; naming renames it once, trimmed", async () => {
  const host = fakeHost();
  const actions = linkActions(host);
  await actions.restore("gone");
  await actions.restore("n1");
  await actions.rename("l1", "  Budget 2026  ");
  await actions.rename("l1", "Budget");
  await actions.rename("l1", "   ");
  await actions.rename("n1", "Hijack");
  assertEquals(host.log, [
    'vault.entry.restore {"removal":"removal-1"}',
    "say That board is not in Recently deleted",
    "naming null",
    'vault.entry.rename {"entry":"b-budget","name":"Budget 2026"}',
    "naming null",
    "naming null",
    "naming null",
  ]);
});

Deno.test("link actions: New board in the picker makes one, for a new card or a card's board", async () => {
  const host = fakeHost();
  await linkActions(host).fresh({ block: "l1" });
  assertEquals(host.log.slice(1), [
    'vault.board.create {"name":"Untitled board","parent":"p-trip"}',
    'board.link.retarget {"block":"l1","target":"01JB8Q00000000000000000NEW"}',
    "reveal l1",
    "naming l1",
  ]);
});

Deno.test("page commands: the board link commands route to the board with their inputs read", () => {
  const { port, log } = recordingPort({ openable: ["l1"] });
  const commands = new PageCommands(port);
  commands.run("app.board.open_link", { block: "l1" });
  commands.run("app.board.open_link_window", { block: "l1" });
  commands.run("app.board.link_board", {});
  commands.run("app.board.change_link", { block: "l1" });
  commands.run("app.board.restore_link", { block: "l1" });
  commands.run("app.board.rename_link", { block: "l1", name: "Budget" });
  assertEquals(log, [
    "open link l1",
    "open link window l1",
    "link board",
    "change link l1",
    "restore link l1",
    "rename link l1 Budget",
  ]);
  assert(commands.available("app.board.open_link", { block: "l1" }));
  assertFalse(commands.available("app.board.open_link", { block: "l2" }));
  assert(commands.available("app.board.open_link_window", { block: "l1" }));
  assertFalse(commands.available("app.board.open_link_window", { block: "l2" }));
  for (
    const bad of [
      {},
      { block: "" },
      { block: "__proto__ x" },
      { block: 3 },
      { block: "l1", extra: true },
      { block: "x".repeat(65) },
    ]
  ) {
    assertThrows(
      () => commands.run("app.board.open_link", bad),
      Error,
      undefined,
      JSON.stringify(bad),
    );
    assertThrows(() => commands.run("app.board.open_link_window", bad), Error);
  }
  assertThrows(() => commands.run("app.board.rename_link", { block: "l1", name: "x".repeat(201) }));
  assertThrows(() => commands.run("app.board.link_board", { at: { x: Number.NaN, y: 0 } }));
  assertEquals(log.length, 6, "nothing refused reached the board");
});

Deno.test("copies: a link card copies its target, never what this vault knows of its board", () => {
  const source = sceneFragmentSource([card(BUDGET, { link: look("ok") })], []);
  const copied = source.block("l1");
  assertEquals(copied?.target, BUDGET);
  assertFalse(copied !== undefined && Object.hasOwn(copied, "link"));
});

Deno.test("board link looks: a card to a board the reader may not see reads hidden with nothing of it", () => {
  const links = new LinkDirectory(PLANNING);
  links.setVault(vault({ visible: new Set([PLANNING]) }));
  for (const target of [BUDGET, FLIGHTS, ELSEWHERE]) {
    const hidden = links.look(target);
    assertEquals(hidden.state, "hidden", target);
    assertEquals(hidden.name, "");
    assertEquals(hidden.project, null);
    assertEquals(hidden.preview, null, "not even a preview of the board");
    assertEquals(hidden.caption, "This board is not available to you");
  }
  // The board shown is always seen, and a card with no target points at nothing to hide.
  assertEquals(links.look(PLANNING).state, "self");
  assertEquals(links.look(undefined).state, "missing");
  // A reader allowed Budget sees it as the person does, preview and all.
  const some = new LinkDirectory(PLANNING);
  some.setVault(vault({ visible: new Set([PLANNING, BUDGET]) }));
  assertEquals(some.look(BUDGET).state, "ok");
  assertEquals(some.look(BUDGET).name, "Budget");
  assertEquals(some.look(FLIGHTS).state, "hidden");
  // The look is the same object each time, so the card is not drawn again for nothing.
  assert(links.look(BUDGET) === links.look(BUDGET));
  assert(hiddenLook() === hiddenLook() || sameLook(hiddenLook(), hiddenLook()));
});

Deno.test("board link looks: a picture for a limited reader hides the cards outside its boards", async () => {
  const links = new LinkDirectory(PLANNING);
  links.setVault(vault());
  const blocks = links.decorate([
    card(BUDGET, { id: "a" }),
    card(FLIGHTS, { id: "b" }),
    card(PLANNING, { id: "c" }),
    card(undefined, { id: "d" }),
    { ...card(undefined, { id: "n" }), kind: "note", text: "Budget" },
  ]);
  assertEquals(hideLinks(blocks, null, PLANNING), blocks, "no limit: every board is seen");
  const hidden = hideLinks(blocks, new Set([PLANNING, BUDGET]), PLANNING);
  assertEquals(hidden.map((block) => block.link?.state), [
    "ok",
    "hidden",
    "self",
    "missing",
    undefined,
  ]);
  assertEquals(hidden[1]?.link?.name, "");
  assertEquals(hidden[1]?.link?.preview, null);
  // Only the hidden card is a new object; the others are passed on as they are.
  assert(hidden[0] === blocks[0] && hidden[2] === blocks[2] && hidden[4] === blocks[4]);
  const none = hideLinks(blocks, new Set(), PLANNING);
  assertEquals(none.map((block) => block.link?.state), [
    "hidden",
    "hidden",
    "self",
    "missing",
    undefined,
  ]);
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      const odd = hideLinks([card(word)], new Set([BUDGET]), PLANNING);
      assertEquals(odd[0]?.link?.state, "hidden", word);
    }
  });
});

Deno.test("board link card: a hidden card says so and offers nothing, not even the board's id", () => {
  const html = renderToStaticMarkup(
    <BoardLinkCard block={card(BUDGET, { link: hiddenLook() })} results={[]} />,
  );
  assertStringIncludes(html, "This board is not available to you");
  assertStringIncludes(html, 'data-link-state="hidden"');
  for (const hidden of [BUDGET, "Budget", ">Restore<", ">Delete<", ">Change board<"]) {
    assertFalse(html.includes(hidden), hidden);
  }
  assertEquals(
    openRefusal(card(BUDGET, { link: hiddenLook() })),
    "This board is not available to you",
  );
});

Deno.test("board link card: a board whose tiles are not read yet is a skeleton in the final box, and the picture needs none", () => {
  const draw = (preview: LinkPreview | null, state: SceneLink["state"] = "ok") =>
    renderToStaticMarkup(
      <BoardLinkCard
        block={card(BUDGET, { link: { ...look(state), preview } })}
        results={[]}
      />,
    );
  // No tiles yet: the skeleton color holds the place, the picture is clear, and nothing spins.
  const painting = draw(null);
  assertStringIncludes(painting, "data-link-skeleton");
  assertStringIncludes(painting, "var(--skeleton)");
  assertStringIncludes(painting, 'data-link-preview="none"');
  assertFalse(/spin|progressbar|animate-/.test(painting), "no spinner");
  // Tiles read when the card is drawn: no skeleton, the picture shown at once.
  const ready = draw(look("ok").preview);
  assertFalse(ready.includes("data-link-skeleton"));
  assertStringIncludes(ready, 'data-link-preview="tiles"');
  assertStringIncludes(ready, "opacity:1");
  // The picture only ever changes its opacity, over duration-swap on ease-standard.
  assertStringIncludes(ready, "transition-opacity duration-[var(--duration-swap)]");
  assertStringIncludes(ready, "[:root[data-reduced-motion]_&amp;]:transition-none");
  // A card whose board is not found shows no preview and no skeleton.
  assertFalse(draw(null, "missing").includes("data-link-skeleton"));
});
