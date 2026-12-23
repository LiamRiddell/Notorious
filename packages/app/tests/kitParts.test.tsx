import "#sticky-page";
import { NO_STYLE, parseMarkdownLine } from "@notorious/model/blocks";
import "./frameStandIns.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { renderToStaticMarkup } from "react-dom/server";
import type { DrawnCard, SceneBlock } from "@notorious/canvas";
import { shownBoardName, titleBarBoard } from "../src/app/appActions.tsx";
import { documentsFolder } from "../src/boardExport.tsx";
import { ExportDialog, exportSummary } from "../src/exportDialog.tsx";
import { type CardElement, drawnBlock } from "../src/kitCards/kitCard.tsx";
import { cardPlacement } from "../src/cardPlacement.ts";
import {
  KIT_CARD_ZOOM,
  NEW_CARDS_IN_MOTION,
  NEW_CARDS_PER_FRAME,
} from "../src/kitCards/kitCardParts.ts";
import { KitCardLayer } from "../src/kitCards/kitCardLayer.tsx";
import { KitCards } from "../src/kitCards/kitCards.tsx";
import { noteRows } from "../src/blocks/note/noteRows.ts";
import { Onboarding } from "../src/onboarding.tsx";
import { lineLook } from "../src/blocks/note/noteDecorations.ts";
import { Dialog, menuRows, PopupMenu } from "../src/overlays.tsx";
import type { TreeEntry } from "../src/types.ts";
import { boardCount, cardMeta, editedAgo, toneOf } from "../src/vaultHome/homeHelpers.ts";
import { removalLine } from "../src/vaultHome/homeEntryMenu.tsx";
import { shortPath, vaultRowState, Welcome } from "../src/welcome.tsx";
import { NATIVE_FRAME, readFrameState, windowActionFor } from "../src/windowFrame.ts";

const block = (overrides: Partial<SceneBlock> = {}): SceneBlock => ({
  id: "n1",
  kind: "note",
  x: 0,
  y: 0,
  w: 320,
  h: 200,
  title: "Trip budget",
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: NO_STYLE,
  ...overrides,
});

const card = (overrides: Partial<SceneBlock> = {}, results: DrawnCard["results"] = []) => ({
  block: block(overrides),
  rect: { x: 0, y: 0, w: 320, h: 200 },
  results,
  selected: false,
});

Deno.test("note rows: headings, lines with results, prose, and the Total strip", () => {
  const text = "# Travel\nflights = 2 * 640 GBP\n\nA rough guess.\nTotal: flights";
  const rows = noteRows(text, [
    { line: 1, text: "£1,280.00", error: false },
    { line: 4, text: "£1,280.00", error: false },
  ]);
  assertEquals(rows.total, "£1,280.00");
  assertEquals(rows.solve, true);
  // The blank line keeps its row (#1742).
  assertEquals(rows.rows.map((row) => row.kind), ["heading", "line", "text", "text"]);
  assertEquals(rows.rows[0]?.kind === "heading" ? rows.rows[0].text : null, "Travel");
  assertEquals(rows.rows[2]?.kind === "text" ? rows.rows[2].parsed?.kind : null, "blank");
});

Deno.test("note rows: an error stays on its line, and a failing Total is a line too", () => {
  const rows = noteRows("rate = 2 FOO\nTotal: rate", [
    { line: 0, text: "Unknown unit", error: true },
    { line: 1, text: "Unknown unit", error: true },
  ]);
  assertEquals(rows.total, undefined, "a Total that failed is not shown as the Total");
  assertEquals(rows.rows[0], {
    kind: "line",
    line: 0,
    text: "rate = 2 FOO",
    result: undefined,
    error: "Unknown unit",
  });
});

Deno.test("note rows: plain text is a text note, a huge note is cut, results past the end are ignored", () => {
  assertEquals(noteRows("Just words", []).solve, false);
  const huge = noteRows(Array.from({ length: 5_000 }, (_, index) => `line ${index}`).join("\n"), [
    { line: 9_999, text: "1", error: false },
  ]);
  assertEquals(huge.rows.length, 400);
  assertEquals(noteRows("", []).rows, []);
  assertEquals(noteRows("a\r\nb", []).rows.length, 2, "Windows line ends are lines");
});

Deno.test("kit cards: a note and a sticky render as the kit's parts, text as text", () => {
  const layer = new KitCardLayer();
  layer.update({
    camera: { x: 0, y: 0, zoom: 1 },
    cards: [
      card({ text: "flights = 2 * 640 GBP\nTotal: flights" }, [
        { line: 0, text: "£1,280.00", error: false },
        { line: 1, text: "£1,280.00", error: false },
      ]),
      card({ kind: "sticky", id: "s1", title: "", text: "<script>alert(1)</script>" }),
    ],
  });
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <KitCards layer={layer} />
      </div>,
    );
    assertStringIncludes(html, "Trip budget");
    assertStringIncludes(html, "£1,280.00");
    assertStringIncludes(html, "&lt;script&gt;");
    assert(!html.includes("<script>"));
  }
});

Deno.test("kit card layer: draws from its zoom, moves with the camera, renders only on change", () => {
  const layer = new KitCardLayer();
  assertEquals(layer.draws(KIT_CARD_ZOOM), true);
  assertEquals(layer.draws(KIT_CARD_ZOOM / 2), false);
  let renders = 0;
  layer.subscribe(() => renders++);
  const cards = [card()];
  layer.update({ camera: { x: 0, y: 0, zoom: 1 }, cards });
  layer.update({ camera: { x: 50, y: 10, zoom: 2 }, cards: [...cards] });
  assertEquals(renders, 1, "a camera move alone does not render the cards again");
  const element = fakeElement();
  layer.attach(element);
  assertEquals(element.style.transform, "translate(-100px, -20px) scale(2)");
  layer.update({ camera: { x: 0, y: 0, zoom: 1 }, cards: [] });
  assertEquals(renders, 2);
  assertEquals(layer.cards(), []);
});

Deno.test("board landmarks: a board renamed while open is named by its new name at once", () => {
  // The board as it was when it opened, and the tree after a rename.
  const opened: TreeEntry = {
    id: "2@1",
    kind: "board",
    name: "Untitled board 2",
    parent: null,
    index: 0,
    documentId: "B",
  };
  const renamed: TreeEntry[] = [{ ...opened, name: "CRUD test board" }];
  assertEquals(shownBoardName(renamed, opened), "CRUD test board");
  assertEquals(shownBoardName(renamed, opened), titleBarBoard(renamed, opened)?.name);
  // Not in the tree (deleted meanwhile, or the tree not read yet): the name it opened under.
  assertEquals(shownBoardName([], opened), "Untitled board 2");
  // Script-shaped and prototype names are names like any other.
  const hostile = [{ ...opened, name: "<script>alert(1)</script>" }];
  assertEquals(shownBoardName(hostile, opened), "<script>alert(1)</script>");
  assertEquals(shownBoardName([{ ...opened, name: "__proto__" }], opened), "__proto__");
});

Deno.test("title bar: the board shown and its project, and the boards to switch to", () => {
  const budget: TreeEntry = {
    id: "2@1",
    kind: "board",
    name: "Budget",
    parent: "1@1",
    index: 0,
    documentId: "B",
  };
  const entries: TreeEntry[] = [
    { id: "1@1", kind: "project", name: "Japan", parent: null, index: 0, documentId: null },
    budget,
    { id: "3@1", kind: "board", name: "__proto__", parent: null, index: 1, documentId: "C" },
  ];
  assertEquals(titleBarBoard(entries, null), null);
  assertEquals(titleBarBoard(entries, budget), {
    id: "2@1",
    name: "Budget",
    project: "Japan",
  });
});

Deno.test("window frame: the kit's names become the shell's, and nothing else does", () => {
  assertEquals(windowActionFor("begin-move"), "startDrag");
  assertEquals(windowActionFor("toggle-maximise"), "toggleMaximize");
  assertEquals(windowActionFor("restore"), "toggleMaximize");
  assertEquals(windowActionFor("minimise"), "minimize");
  assertEquals(windowActionFor("minimize"), "minimize", "the kit's American name");
  assertEquals(windowActionFor("toggle-maximize"), "toggleMaximize");
  assertEquals(windowActionFor("close"), "close");
  assertEquals(windowActionFor("system-menu"), "systemMenu");
  assertEquals(windowActionFor("begin-resize", { edge: "top-left" }), "resizeTopLeft");
  assertEquals(windowActionFor("begin-resize", { edge: "__proto__" }), undefined);
  assertEquals(windowActionFor("begin-resize", null), undefined);
  assertEquals(windowActionFor("select-home"), undefined);
  assertEquals(windowActionFor("constructor"), undefined);
});

Deno.test("window frame: the shell's answer is read defensively", () => {
  assertEquals(readFrameState(null), NATIVE_FRAME);
  assertEquals(readFrameState("custom"), NATIVE_FRAME);
  assertEquals(
    readFrameState({ chrome: "custom", maximized: true, active: false, frameTop: 2 }, 2),
    { custom: true, maximized: true, inactive: true, frameTop: 1 },
  );
  assertEquals(readFrameState({ chrome: "custom", frameTop: 1e9 }).frameTop, 0);
  assertEquals(readFrameState({ chrome: "custom", frameTop: -1 }, Number.NaN).frameTop, 0);
});

Deno.test("menus: rows keep their place, and the kit's Menu draws them", () => {
  const rows = menuRows([
    { label: "Open" },
    { label: "", separator: true },
    { label: "Delete", danger: true, kbd: "Delete" },
  ]);
  assertEquals(rows[0], {
    label: "Open",
    value: "0",
    icon: false,
    danger: false,
    disabled: false,
  });
  assertEquals(rows[1], { type: "separator" });
  const html = renderToStaticMarkup(
    <PopupMenu
      at={{ x: 10, y: 10 }}
      label="Actions"
      entries={[{ label: "<script>x</script>" }, { label: "Delete", danger: true }]}
      onClose={() => {}}
    />,
  );
  assertStringIncludes(html, "&lt;script&gt;");
  assertStringIncludes(html, "Delete");
});

Deno.test("menus: a switch row reaches the kit as a switch with its state, and a checked row stays a checkbox (#1734)", () => {
  const rows = menuRows([
    { label: "Smart guides", type: "switch", checked: true },
    { label: "Minimap", type: "switch", checked: false },
    { label: "Layers", checked: true },
  ]);
  assertEquals(rows.map((row) => typeof row === "string" ? [row] : [row.type, row.checked]), [
    ["switch", true],
    ["switch", false],
    [undefined, true],
  ]);
  const html = renderToStaticMarkup(
    <PopupMenu
      at={{ x: 10, y: 10 }}
      label="Preferences"
      entries={[{ label: "Smart guides", type: "switch", checked: true }]}
      onClose={() => {}}
    />,
  );
  assertStringIncludes(html, 'role="menuitemcheckbox"');
  assertStringIncludes(html, "nui-menu__switch");
  assertStringIncludes(html, 'aria-checked="true"');
  // An off switch says off (`checked: false`), not nothing (#3552).
  const off = renderToStaticMarkup(
    <PopupMenu
      at={{ x: 10, y: 10 }}
      label="Preferences"
      entries={[{ label: "Smart guides", type: "switch", checked: false }]}
      onClose={() => {}}
    />,
  );
  assertStringIncludes(off, 'aria-checked="false"');
});

Deno.test("dialogs: the kit's Dialog with the fields, the confirm button and Cancel", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <Dialog title="Rename" submit="Rename" disabled onClose={() => {}} onSubmit={() => {}}>
          <input aria-label="Name" />
        </Dialog>
      </div>,
    );
    assertStringIncludes(html, "Rename");
    assertStringIncludes(html, "Cancel");
    assertStringIncludes(html, 'aria-label="Name"');
  }
});

Deno.test("home and launcher helpers: steady tones, counts and short paths", () => {
  assertEquals(toneOf("1@1"), toneOf("1@1"));
  assertEquals(boardCount(1), "1 board");
  assertEquals(boardCount(0), "0 boards");
  assertEquals(shortPath("C:\\Vaults\\Mine"), "C:\\Vaults\\Mine");
  assertEquals(
    shortPath("C:\\Users\\Sam\\Documents\\Notorious\\Some long folder name\\My vault"),
    "C:\\Users\\…\\My vault",
  );
  assertEquals(
    shortPath("/home/sam/a/very/long/path/to/the/vault/folder/My vault", 20),
    "/home/sam/…/My vault",
  );
});

Deno.test("kit cards: other people's cursors show over the cards, names as text (#147)", () => {
  const layer = new KitCardLayer();
  layer.update({ camera: { x: 0, y: 0, zoom: 1 }, cards: [card()] });
  const peer = { label: "<b>Research</b>", agent: true, color: 0x2563eb, x: 40, y: 60 };
  layer.peers([{ session: "a", idle: false, ...peer }], 2);
  const html = renderToStaticMarkup(<KitCards layer={layer} />);
  assertStringIncludes(html, "&lt;b&gt;Research&lt;/b&gt;");
  assertStringIncludes(html, 'data-peer-cursor="agent"');
  assertStringIncludes(html, "#2563eb", "drawn in the person's color");
  // The scene stops handing cursors when it zooms out, and the layer lets go when the board
  // closes.
  layer.peers([], 0.1);
  assert(!renderToStaticMarkup(<KitCards layer={layer} />).includes("Research"));
  layer.peers([{ session: "a", idle: false, ...peer }], 2);
  layer.clear();
  assert(!renderToStaticMarkup(<KitCards layer={layer} />).includes("Research"));
});

Deno.test("in-place editing: each line's look", () => {
  assertEquals(lineLook("# Travel", false), "heading");
  assertEquals(lineLook("flights = 2 * 640 GBP", true), "expression");
  assertEquals(lineLook("hotel = 5", false), "prose", "worked out with no result (#3938)");
  assertEquals(lineLook("hotel = 5", false, false), "expression", "a line being typed");
  assertEquals(lineLook("A rough guess.", false), "prose");
  assertEquals(lineLook("Pack the passport and the rail pass.", false), "prose");
});

Deno.test("export: the dialog in both themes, its summary and the folder it offers first", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <ExportDialog
          name="<b>Plan</b>"
          folder="C:\Users\Sam\Documents"
          onExport={() => Promise.resolve({ folder: "x", written: [] })}
          onDone={() => {}}
          onClose={() => {}}
        />
      </div>,
    );
    assertStringIncludes(html, "JSON Canvas");
    assertStringIncludes(html, "Markdown");
    assertStringIncludes(html, "&lt;b&gt;Plan&lt;/b&gt;");
  }
  assertEquals(
    exportSummary("Plan", { folder: "D:/out", written: ["Plan.canvas"] }),
    "Exported Plan.canvas to D:/out",
  );
  assertEquals(
    exportSummary("Plan", { folder: "D:/out", written: ["a.md", "b.md"] }),
    "Exported 2 files to D:/out",
  );
  assertEquals(
    exportSummary("Plan", { folder: "D:/out", written: [] }),
    "Plan had nothing to export",
  );
  const back = String.fromCodePoint(0x5c);
  assertEquals(
    documentsFolder(["C:", "Users", "Sam", "Documents", "Notorious"].join(back)),
    ["C:", "Users", "Sam", "Documents"].join(back),
  );
  assertEquals(documentsFolder("/home/sam/Documents/Notorious"), "/home/sam/Documents");
  assertEquals(documentsFolder("/data/vaults"), "/data/vaults");
  assertEquals(documentsFolder("Notorious"), "Notorious");
});

Deno.test("board cards: counts and how long ago, in words", () => {
  const now = new Date("2026-10-06T12:00:00.000Z");
  const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  assertEquals(editedAgo(at(0), now), "just now");
  assertEquals(editedAgo(at(1), now), "1 minute ago");
  assertEquals(editedAgo(at(59), now), "59 minutes ago");
  assertEquals(editedAgo(at(60), now), "1 hour ago");
  assertEquals(editedAgo(at(60 * 25), now), "yesterday");
  assertEquals(editedAgo(at(60 * 24 * 3), now), "3 days ago");
  assertEquals(editedAgo("2026-09-01T00:00:00.000Z", now), "Sep 1");
  assertEquals(editedAgo("not a time", now), undefined);
  assertEquals(editedAgo(at(-30), now), "just now", "a clock behind never says the future");
  assertEquals(cardMeta(undefined, now), "Not opened here yet", "never called empty unread");
  assertEquals(cardMeta({ blocks: 0, notes: 0, editedAt: null }, now), "Empty");
  assertEquals(
    cardMeta({ blocks: 6, notes: 6, editedAt: at(120) }, now),
    "6 notes, edited 2 hours ago",
  );
  assertEquals(
    cardMeta({ blocks: 7, notes: 6, editedAt: at(120) }, now),
    "7 blocks, edited 2 hours ago",
    "one block that is not a note makes it blocks",
  );
  assertEquals(cardMeta({ blocks: 21, notes: 1, editedAt: null }, now), "21 blocks");
  assertEquals(cardMeta({ blocks: 1, notes: 1, editedAt: null }, now), "1 note");
  assertEquals(cardMeta({ blocks: 2, notes: 0, editedAt: "bad" }, now), "2 blocks");
});

Deno.test("recently deleted: each removal's line", () => {
  const now = new Date("2026-10-06T12:00:00.000Z");
  const removal = {
    id: "r1",
    removedAt: "2026-10-06T11:00:00.000Z",
    kind: "project" as const,
    name: "<i>Japan</i>",
    parent: null,
    boards: 2,
  };
  assertEquals(removalLine(removal, now), "Project with 2 boards, deleted 1 hour ago");
  assertEquals(
    removalLine({ ...removal, boards: 1 }, now),
    "Project with 1 board, deleted 1 hour ago",
  );
  assertEquals(removalLine({ ...removal, kind: "board", removedAt: "bad" }, now), "Board");
});

Deno.test("onboarding: each step in both themes, with what it asks", () => {
  const app = {
    vault: null,
    entries: [],
    recent: [],
    defaultLocation: "C:/Users/Sam/Documents/Notorious",
    person: "Sam",
    agentEndpoint: "http://127.0.0.1:47321/mcp",
  };
  const actions = {
    createVault: () => Promise.resolve(),
    openVault: () => Promise.resolve(),
    createProject: () => Promise.resolve(null),
    move: () => {},
    finish: () => {},
    setUpAgents: () => {},
  };
  const expected: Record<number, string[]> = {
    1: ["Get started", "Open an existing vault", "for you and your agents"],
    2: [
      "Create your vault",
      "Create vault",
      "The new folder: C:/Users/Sam/Documents/Notorious/My vault",
    ],
    3: ["Your first project", "Continue", "Skip"],
    4: [
      "Bring your agents",
      "Add a model provider",
      "Create an agent",
      "Set up in Settings",
      "Skip for now",
    ],
  };
  for (const theme of ["light", "dark"]) {
    for (const step of [1, 2, 3, 4] as const) {
      const html = renderToStaticMarkup(
        <div data-theme={theme}>
          <Onboarding app={app} state={{ step, board: null }} actions={actions} />
        </div>,
      );
      for (const text of expected[step] ?? []) assertStringIncludes(html, text, `step ${step}`);
    }
  }
  const noAgents = renderToStaticMarkup(
    <Onboarding
      app={{ ...app, agentEndpoint: null }}
      state={{ step: 4, board: null }}
      actions={actions}
    />,
  );
  assertStringIncludes(noAgents, "connect right now");
  assertStringIncludes(noAgents, "shows in Settings, under Agents");
  // On a port other than the usual one the step shows the address in use and says why (ADR-0684);
  // on the usual port it shows no address, as it always did.
  const moved = renderToStaticMarkup(
    <Onboarding
      app={{ ...app, agentEndpoint: "http://127.0.0.1:47330/mcp", agentEndpointMoved: true }}
      state={{ step: 4, board: null }}
      actions={actions}
    />,
  );
  assertStringIncludes(moved, "http://127.0.0.1:47330/mcp");
  assertStringIncludes(moved, "An agent you set up earlier needs this new address");
  const usual = renderToStaticMarkup(
    <Onboarding
      app={{ ...app, agentEndpointMoved: false }}
      state={{ step: 4, board: null }}
      actions={actions}
    />,
  );
  assert(!usual.includes("usual port") && !usual.includes("127.0.0.1"), "nothing of it");
});

Deno.test("vault launcher: rows show each vault's state", () => {
  const now = new Date("2026-10-06T12:00:00.000Z");
  const vault = (id: string, status: "missing" | "newer" | "damaged" | null) => ({
    id,
    name: `Vault ${id}`,
    path: `C:/Vaults/${id}`,
    lastOpened: "2026-10-06T10:00:00.000Z",
    status,
  });
  assertEquals(vaultRowState(vault("a", null), now), { lastOpened: "2 hours ago" });
  assertEquals(vaultRowState(vault("b", "missing"), now), {
    status: "missing",
    lastOpened: "2 hours ago",
  });
  assertEquals(vaultRowState({ ...vault("c", null), lastOpened: "x" }, now), {});
  const html = renderToStaticMarkup(
    <Welcome
      app={{
        vault: null,
        entries: [],
        recent: [
          vault("a", null),
          vault("b", "missing"),
          vault("c", "newer"),
          vault("d", "damaged"),
        ],
        defaultLocation: "C:/",
        person: "Sam",
      }}
      actions={{
        createVault: () => Promise.resolve(),
        openVault: () => Promise.resolve(),
        forgetVault: () => Promise.resolve(),
        refresh: () => Promise.resolve(),
      }}
    />,
  );
  assertStringIncludes(html, "Vault a");
  assertStringIncludes(html, "Can");
});

/**
 * A card for a block already made, at a place: frames of one drag share the block and its
 * results, as the scene hands them.
 */
const cardAt = (
  target: SceneBlock,
  x: number,
  y: number,
  results: DrawnCard["results"],
): DrawnCard => ({
  block: target,
  rect: { x, y, w: target.w, h: target.h },
  results,
  selected: false,
});

/**
 * An element as the layer uses it: only its style.
 */
const fakeElement = (): CardElement => ({ style: { transform: "", setProperty: () => {} } });

const CAMERA = { x: 0, y: 0, zoom: 1 };

Deno.test("card placement: a card at its corner, a frame with its name band 24 above", () => {
  const none: DrawnCard["results"] = [];
  assertEquals(cardPlacement(cardAt(block(), 10, 20, none)), "translate(10px, 20px)");
  assertEquals(
    cardPlacement(cardAt(block({ kind: "sticky" }), -5.5, 0, none)),
    "translate(-5.5px, 0px)",
  );
  const frame = block({ kind: "frame" });
  assertEquals(cardPlacement(cardAt(frame, 10, 20, none)), "translate(10px, -4px)");
  assertEquals(cardPlacement(cardAt(frame, 0, 0, none)), "translate(0px, -24px)");
  assertEquals(cardPlacement(cardAt(frame, -0, 24, none)), "translate(0px, 0px)");
  for (const value of NUMERIC_EDGES) {
    for (const kind of ["note", "sticky", "frame"] as const) {
      const placement = cardPlacement(cardAt(block({ kind }), value, value, none));
      assert(placement.startsWith("translate("), "an edge value never throws");
    }
  }
});

Deno.test("kit card layer: a drag moves the drawn elements without drawing again", () => {
  const layer = new KitCardLayer();
  let renders = 0;
  layer.subscribe(() => renders++);
  const note = block();
  const frame = block({ id: "f1", kind: "frame" });
  const noteResults: DrawnCard["results"] = [];
  const frameResults: DrawnCard["results"] = [];
  const frameCard = cardAt(frame, 0, 0, frameResults);
  layer.update({ camera: CAMERA, cards: [frameCard, cardAt(note, 10, 10, noteResults)] });
  assertEquals(renders, 1, "new cards are drawn");
  const noteElement = fakeElement();
  const frameElement = fakeElement();
  layer.element("n1", noteElement);
  layer.element("f1", frameElement);
  const movedFrame = cardAt(frame, 100, 200, frameResults);
  layer.update({ camera: CAMERA, cards: [movedFrame, cardAt(note, 110, 210, noteResults)] });
  assertEquals(renders, 1, "cards that only moved are not drawn again");
  assertEquals(noteElement.style.transform, "translate(110px, 210px)");
  assertEquals(frameElement.style.transform, "translate(100px, 176px)");
  frameElement.style.transform = "untouched";
  layer.update({ camera: CAMERA, cards: [movedFrame, cardAt(note, 0, 0, noteResults)] });
  assertEquals(renders, 1);
  assertEquals(noteElement.style.transform, "translate(0px, 0px)");
  assertEquals(frameElement.style.transform, "untouched", "a card placed already is skipped");
  layer.update({
    camera: { x: 9, y: 9, zoom: 3 },
    cards: [movedFrame, cardAt(note, 0, 0, noteResults)],
  });
  assertEquals(renders, 1, "a camera move alone draws nothing");
  assertEquals(noteElement.style.transform, "translate(0px, 0px)");
});

/**
 * Counts what a layer tells React (#270): draws of the list (a card came or went) and draws of
 * each card on its own.
 */
function countDraws(layer: KitCardLayer, ids: readonly string[]) {
  const counts = { list: 0, cards: new Map<string, number>() };
  layer.subscribe(() => counts.list++);
  for (const id of ids) {
    layer.subscribeCard(id, () => counts.cards.set(id, (counts.cards.get(id) ?? 0) + 1));
  }
  return counts;
}

Deno.test("kit card layer: a changed card is drawn again on its own, and placed directly too", () => {
  const layer = new KitCardLayer();
  const draws = countDraws(layer, ["n1", "n2"]);
  const results: DrawnCard["results"] = [];
  layer.update({ camera: CAMERA, cards: [cardAt(block(), 0, 0, results)] });
  assertEquals([draws.list, draws.cards.get("n1")], [1, 1], "a card coming into view");
  const element = fakeElement();
  layer.element("n1", element);
  layer.update({ camera: CAMERA, cards: [cardAt(block({ title: "Renamed" }), 5, 5, results)] });
  assertEquals(draws.cards.get("n1"), 2, "a changed block is drawn again");
  assertEquals(draws.list, 1, "and the list is not");
  assertEquals(element.style.transform, "translate(5px, 5px)");
  const renamed = block({ title: "Renamed" });
  layer.update({ camera: CAMERA, cards: [cardAt(renamed, 5, 5, [])] });
  assertEquals(draws.cards.get("n1"), 3, "new results are drawn again");
  layer.update({ camera: CAMERA, cards: [{ ...cardAt(renamed, 5, 5, []), selected: true }] });
  assertEquals(draws.cards.get("n1"), 4, "a card selected is drawn again");
  const grown = { ...cardAt(renamed, 5, 5, results), rect: { x: 5, y: 5, w: 999, h: 200 } };
  layer.update({ camera: CAMERA, cards: [grown] });
  assertEquals(draws.cards.get("n1"), 5, "a card resized is drawn again");
  layer.update({ camera: CAMERA, cards: [grown, cardAt(block({ id: "n2" }), 0, 0, results)] });
  assertEquals([draws.list, draws.cards.get("n1"), draws.cards.get("n2")], [2, 5, 1]);
  layer.update({ camera: CAMERA, cards: [grown] });
  assertEquals([draws.list, draws.cards.get("n1")], [3, 5], "a card leaving: the list alone");
  assertEquals(layer.ids(), ["n1"]);
  assertEquals(layer.card("n2"), undefined);
});

Deno.test("kit card layer: a patch to one of many cards draws that one card alone", () => {
  const layer = new KitCardLayer();
  const ids = Array.from({ length: 4 }, (_, index) => `n${index}`);
  const draws = countDraws(layer, ids);
  const results: DrawnCard["results"] = [];
  const cards = ids.map((id, index) => cardAt(block({ id }), index * 10, 0, results));
  for (let step = 0; step < 2; step++) layer.update({ camera: CAMERA, cards });
  // Each card mounted, as React's cards register their elements.
  for (const id of ids) layer.element(id, fakeElement());
  const listBefore = draws.list;
  const before = new Map(draws.cards);
  const patched = cards.map((card, index) =>
    index === 2 ? cardAt(block({ id: "n2", title: "Patched" }), 20, 0, results) : card
  );
  layer.update({ camera: CAMERA, cards: patched });
  assertEquals(draws.list, listBefore, "the list is not drawn again");
  for (const id of ids) {
    const drawn = (draws.cards.get(id) ?? 0) - (before.get(id) ?? 0);
    assertEquals(drawn, id === "n2" ? 1 : 0, id);
  }
  // A listener let go of hears nothing more; one named like a prototype field is any id.
  const stop = layer.subscribeCard("__proto__", () => {
    throw new Error("told after it stopped");
  });
  stop();
  layer.update({
    camera: CAMERA,
    cards: [...patched, cardAt(block({ id: "__proto__" }), 0, 0, results)],
  });
  assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "n2"), false);
});

Deno.test("kit card layer: a moved card with no element yet is drawn by React", () => {
  const layer = new KitCardLayer();
  const draws = countDraws(layer, ["a", "b"]);
  const first = block({ id: "a" });
  const second = block({ id: "b" });
  const results: DrawnCard["results"] = [];
  layer.update({
    camera: CAMERA,
    cards: [cardAt(first, 0, 0, results), cardAt(second, 0, 0, results)],
  });
  const firstElement = fakeElement();
  layer.element("a", firstElement);
  layer.update({
    camera: CAMERA,
    cards: [cardAt(first, 1, 1, results), cardAt(second, 1, 1, results)],
  });
  assertEquals(draws.cards.get("b"), 2, "one card has no element, so it is drawn again");
  assertEquals(firstElement.style.transform, "translate(1px, 1px)", "the other is still moved");
  layer.element("b", fakeElement());
  layer.update({
    camera: CAMERA,
    cards: [cardAt(first, 2, 2, results), cardAt(second, 2, 2, results)],
  });
  assertEquals(draws.cards.get("b"), 2, "both moved directly");
  assertEquals(
    draws.cards.get("a"),
    1,
    "a card that only moved, with its element, is not drawn again",
  );
  layer.element("a", null);
  layer.update({
    camera: CAMERA,
    cards: [cardAt(first, 3, 3, results), cardAt(second, 3, 3, results)],
  });
  assertEquals(draws.cards.get("a"), 2, "an element that unmounted is no longer moved directly");
  assertEquals(firstElement.style.transform, "translate(2px, 2px)");
});

/**
 * Runs `run` with requestAnimationFrame replaced by a queue the test steps through, as the
 * page's frames would; `step` runs the next frame and says whether there was one.
 */
function withFrames(run: (step: () => boolean) => void): void {
  const queue: FrameRequestCallback[] = [];
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => queue.push(callback);
  const step = () => {
    const next = queue.shift();
    next?.(0);
    return next !== undefined;
  };
  try {
    run(step);
  } finally {
    globalThis.requestAnimationFrame = original;
  }
}

Deno.test("kit card layer: many new cards are drawn a few per frame, the drawn ones kept", () => {
  withFrames((step) => {
    const layer = new KitCardLayer();
    const results: DrawnCard["results"] = [];
    const blocks = Array.from({ length: 10 }, (_, index) => block({ id: `n${index}` }));
    const frame = { camera: CAMERA, cards: blocks.map((target) => cardAt(target, 0, 0, results)) };
    layer.update(frame);
    assertEquals(layer.cards().length, NEW_CARDS_PER_FRAME);
    assert(step());
    assertEquals(layer.cards().length, 2 * NEW_CARDS_PER_FRAME);
    assert(step());
    assertEquals(layer.cards(), frame.cards, "every card is drawn once all are admitted");
    assertEquals(step(), false, "no frame is asked for once every card is drawn");
    const more = Array.from({ length: 6 }, (_, index) => block({ id: `m${index}` }));
    layer.update({
      camera: CAMERA,
      cards: [...frame.cards, ...more.map((target) => cardAt(target, 0, 0, results))],
    });
    assertEquals(layer.cards().length, 10 + NEW_CARDS_PER_FRAME, "drawn cards stay drawn");
    layer.update({ camera: CAMERA, cards: [] });
    assert(step(), "the frame asked for still runs");
    assertEquals(layer.cards(), [], "and draws the latest cards, which are none");
  });
});

Deno.test("kit card layer: hostile ids, cameras and many cards never throw", async () => {
  const layer = new KitCardLayer();
  let renders = 0;
  layer.subscribe(() => renders++);
  const results: DrawnCard["results"] = [];
  const blocks = PROTOTYPE_WORDS.map((word) => block({ id: word }));
  await expectPrototypeUntouched(() =>
    withFrames((step) => {
      for (const word of PROTOTYPE_WORDS) layer.element(word, fakeElement());
      layer.update({
        camera: CAMERA,
        cards: blocks.map((target) => cardAt(target, 0, 0, results)),
      });
      while (step());
      const drawn = renders;
      layer.update({
        camera: CAMERA,
        cards: blocks.map((target) => cardAt(target, 7, 7, results)),
      });
      assertEquals(renders, drawn, "prototype names are ids like any other");
      for (const word of PROTOTYPE_WORDS) layer.element(word, null);
    })
  );
  assertEquals(layer.cards().length, PROTOTYPE_WORDS.length);
  const element = fakeElement();
  layer.attach(element);
  for (const value of NUMERIC_EDGES) {
    layer.update({ camera: { x: value, y: value, zoom: value }, cards: layer.cards() });
    assert(element.style.transform.startsWith("translate("));
  }
  layer.attach(null);
  withFrames((step) => {
    const many = Array.from({ length: 1_000 }, (_, index) => block({ id: `n${index}` }));
    for (const target of many) layer.element(target.id, fakeElement());
    layer.update({ camera: CAMERA, cards: many.map((target) => cardAt(target, 0, 0, results)) });
    while (step());
    assertEquals(layer.cards().length, 1_000);
    const before = renders;
    layer.update({ camera: CAMERA, cards: many.map((target) => cardAt(target, 1, 1, results)) });
    assertEquals(renders, before, "a thousand cards dragged at once draw nothing again");
    layer.update({ camera: CAMERA, cards: [] });
    assertEquals(layer.cards(), []);
  });
});

/**
 * A layer with two drawn notes, each with its element, and a count of the times it drew.
 */
function drawnPair(): {
  readonly layer: KitCardLayer;
  readonly first: SceneBlock;
  readonly second: SceneBlock;
  readonly elements: { readonly first: CardElement; readonly second: CardElement };
  readonly results: DrawnCard["results"];
  readonly renders: () => number;
} {
  const layer = new KitCardLayer();
  let renders = 0;
  layer.subscribe(() => renders++);
  const first = block({ id: "a" });
  const second = block({ id: "b", x: 500 });
  const results: DrawnCard["results"] = [];
  layer.update({
    camera: CAMERA,
    cards: [cardAt(first, 0, 0, results), cardAt(second, 500, 0, results)],
  });
  const elements = { first: fakeElement(), second: fakeElement() };
  layer.element("a", elements.first);
  layer.element("b", elements.second);
  return { layer, first, second, elements, results, renders: () => renders };
}

Deno.test("kit card layer: a drag canceled midway puts the card back without drawing again", () => {
  const { layer, first, second, elements, results, renders } = drawnPair();
  const still = cardAt(second, 500, 0, results);
  for (const x of [10, 20, 30]) {
    layer.update({ camera: CAMERA, cards: [cardAt(first, x, x, results), still] });
  }
  assertEquals(elements.first.style.transform, "translate(30px, 30px)");
  // Escape, or a release the board refused: the scene hands the card back where it was.
  layer.update({ camera: CAMERA, cards: [cardAt(first, 0, 0, results), still] });
  assertEquals(elements.first.style.transform, "translate(0px, 0px)");
  assertEquals(renders(), 1, "only the first frame was drawn by React");
  assertEquals(elements.second.style.transform, "translate(500px, 0px)");
});

Deno.test("kit card layer: a remote patch removes a card mid-drag", () => {
  const { layer, first, second, elements, results, renders } = drawnPair();
  layer.update({
    camera: CAMERA,
    cards: [cardAt(first, 5, 5, results), cardAt(second, 500, 0, results)],
  });
  // Another person removes the card that is not being dragged: it is drawn away.
  layer.update({ camera: CAMERA, cards: [cardAt(first, 6, 6, results)] });
  assertEquals(renders(), 2);
  assertEquals(layer.cards().map((one) => one.block.id), ["a"]);
  assertEquals(elements.first.style.transform, "translate(6px, 6px)");
  layer.element("b", null);
  assertEquals(layer.shows("b"), false);
  // Then the dragged card itself: it is drawn away, and later frames never touch its element.
  layer.update({ camera: CAMERA, cards: [] });
  assertEquals(renders(), 3);
  layer.element("a", null);
  layer.update({ camera: CAMERA, cards: [cardAt(second, 1, 1, results)] });
  assertEquals(elements.first.style.transform, "translate(6px, 6px)");
  assertEquals(layer.shows("a"), false);
});

Deno.test("kit card layer: a card lifted to the top as a drag starts is drawn again in place", () => {
  const { layer, first, second, elements, results, renders } = drawnPair();
  // The scene stacks a dragged card over the others, so the order of the cards changes.
  layer.update({
    camera: CAMERA,
    cards: [cardAt(second, 500, 0, results), cardAt(first, 40, 40, results)],
  });
  assertEquals(renders(), 2, "a new order is drawn by React");
  assertEquals(elements.first.style.transform, "translate(40px, 40px)");
  assertEquals(elements.second.style.transform, "translate(500px, 0px)");
  assertEquals(layer.cards().map((one) => one.block.id), ["b", "a"]);
});

Deno.test("kit card layer: knows which cards it has drawn, and says when it draws one", () => {
  const layer = new KitCardLayer();
  let drawn = 0;
  layer.onDrawn = () => drawn++;
  assertEquals(layer.shows("a"), false);
  layer.update({ camera: CAMERA, cards: [cardAt(block({ id: "a" }), 0, 0, [])] });
  assertEquals(layer.shows("a"), false, "admitted but not yet mounted by React");
  const element = fakeElement();
  layer.element("a", element);
  assertEquals([layer.shows("a"), drawn], [true, 1]);
  layer.element("a", null);
  assertEquals([layer.shows("a"), drawn], [false, 2]);
  layer.element("a", null);
  assertEquals(layer.shows("a"), false, "an element let go twice is no error");
  for (const word of PROTOTYPE_WORDS) assertEquals(layer.shows(word), false, word);
});

Deno.test("kit card layer: zoomed out while cards are still being admitted", () => {
  withFrames((step) => {
    const layer = new KitCardLayer();
    let renders = 0;
    layer.subscribe(() => renders++);
    const results: DrawnCard["results"] = [];
    const blocks = Array.from({ length: 9 }, (_, index) => block({ id: `n${index}` }));
    layer.update({ camera: CAMERA, cards: blocks.map((one) => cardAt(one, 0, 0, results)) });
    assertEquals(layer.cards().length, NEW_CARDS_PER_FRAME);
    // The scene stops drawing through the layer and hands it an empty frame.
    layer.update({ camera: { x: 0, y: 0, zoom: KIT_CARD_ZOOM / 2 }, cards: [] });
    assertEquals(layer.cards(), []);
    const before = renders;
    assert(step(), "the frame asked for earlier still runs");
    assertEquals(layer.cards(), [], "and admits nothing");
    assertEquals(renders, before, "nor draws again");
    assertEquals(step(), false, "and asks for no frame after it");
    // Zoomed back in: admission starts again from the first cards, as many as a moving camera
    // mounts in a frame (#159).
    layer.update({ camera: CAMERA, cards: blocks.map((one) => cardAt(one, 0, 0, results)) });
    assertEquals(layer.cards().length, NEW_CARDS_IN_MOTION);
  });
});

Deno.test("kit card layer: a listener that mounts cards as it is told, and one that leaves", () => {
  const layer = new KitCardLayer();
  const results: DrawnCard["results"] = [];
  const note = block({ id: "a" });
  // As React does: drawing the cards registers their elements during the notification.
  let calls = 0;
  const leave = layer.subscribe(() => {
    calls++;
    for (const one of layer.cards()) layer.element(one.block.id, fakeElement());
    layer.update({ camera: CAMERA, cards: layer.cards() });
  });
  layer.update({ camera: CAMERA, cards: [cardAt(note, 0, 0, results)] });
  assertEquals(calls, 1, "an update from inside the listener with the same cards is no loop");
  leave();
  layer.update({ camera: CAMERA, cards: [cardAt(block({ id: "b" }), 0, 0, results)] });
  assertEquals(calls, 1, "a listener that left is not told");
});

Deno.test("kit card layer: cards at no number, listed twice or with no size never throw", () => {
  const layer = new KitCardLayer();
  const results: DrawnCard["results"] = [];
  const note = block({ id: "a" });
  const element = fakeElement();
  layer.update({ camera: CAMERA, cards: [cardAt(note, 7, 7, results)] });
  layer.element("a", element);
  for (const value of NUMERIC_EDGES) {
    const odd = {
      ...cardAt(note, value, value, results),
      rect: { x: value, y: value, w: 320, h: 200 },
    };
    layer.update({ camera: CAMERA, cards: [odd] });
    assertEquals(element.style.transform, cardPlacement(odd), String(value));
  }
  const twice = [cardAt(note, 1, 1, results), cardAt(note, 2, 2, results)];
  layer.update({ camera: CAMERA, cards: twice });
  assertEquals(layer.cards().length, 2, "a card handed twice is kept as handed");
  const flat = { ...cardAt(note, 0, 0, results), rect: { x: 0, y: 0, w: 0, h: 0 } };
  layer.update({ camera: CAMERA, cards: [flat] });
  assertEquals(layer.cards(), [flat]);
});

Deno.test("drawn block: a frame is drawn at the size a resize gives it, before the board has it", () => {
  const frame: SceneBlock = {
    id: "f",
    kind: "frame",
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    title: "Trip",
    text: "",
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
  };
  // Nothing changed: the same block, so the card keeps its identity and does not redraw.
  assert(drawnBlock(frame, { w: 400, h: 300 }, false) === frame);
  // A resize mid-drag: a frame takes both sides from the drawn rectangle.
  assertEquals(drawnBlock(frame, { w: 640, h: 480 }, false), { ...frame, w: 640, h: 480 });
  // A card whose height follows its text takes only the width; its height stays the block's.
  const note: SceneBlock = { ...frame, id: "n", kind: "note" };
  assertEquals(drawnBlock(note, { w: 500, h: 212 }, true), { ...note, w: 500 });
  // A rectangle that cannot be measured leaves the block as it is.
  for (const value of [...NUMERIC_EDGES, 0, -5]) {
    if (Number.isFinite(value) && value > 0) continue;
    assert(drawnBlock(frame, { w: value, h: value }, false) === frame, String(value));
  }
});

Deno.test("note rows: only a line with a result is a sum, every other line is prose (#3938)", () => {
  const note = noteRows("$100 in GBP\n100 + 20\nPack the passport", [
    { line: 1, text: "120", error: false },
  ]);
  assertEquals(note.rows, [
    {
      kind: "text",
      text: "$100 in GBP",
      line: 0,
      parsed: parseMarkdownLine("$100 in GBP"),
    },
    { kind: "line", line: 1, text: "100 + 20", result: "120", error: undefined },
    {
      kind: "text",
      text: "Pack the passport",
      line: 2,
      parsed: parseMarkdownLine("Pack the passport"),
    },
  ]);
});
