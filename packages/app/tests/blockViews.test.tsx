/**
 * @module
 * Tests for the app's kind views (../src/blocks/): every kind has a module in every layer, every
 * text field has an editor, names from outside find nothing, each card draws through its view,
 * and the card layer redraws only what changed. The minimap is tested in
 * canvas/tests/minimap.test.ts, the menus in menus.test.ts and the toolbar in
 * contextToolbar.test.ts.
 */
import {
  STICKY_CHOICES,
  STICKY_TEXT_FOLLOWS_CARD,
  STICKY_VIEW,
  stickyFlyout,
  stickyFlyoutValue,
  stickyPastedOf,
  stickySizeFor,
  stickyStyleFor,
  stickyTakes,
} from "#sticky-page";
import { ArgumentError } from "@notorious/validation/errors";
import { assert, assertEquals, assertFalse, assertStringIncludes, assertThrows } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { addedRequest, typedRequest } from "../src/editing/entryRequests.ts";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  BLOCK_DRAWINGS,
  drawingOf,
  type DrawnCard,
  FALLBACK_DRAWING,
  type SceneBlock,
} from "@notorious/canvas";
import {
  BLOCK_DEFINITIONS,
  BLOCK_KINDS,
  blockDefinition,
  indexByKind,
  NO_STYLE,
} from "@notorious/model/blocks";
import { CardBoundary } from "../src/blocks/blockBoundary.tsx";
import { FallbackCard } from "../src/blocks/fallbackCard.tsx";
import { BLOCK_VIEWS, viewOf, viewsInOrder } from "../src/blocks/registry.ts";
import type { BlockKindView } from "../src/blocks/shared/contract.ts";
import { cardPlacement } from "../src/cardPlacement.ts";
import { type DrawnEdit, drawsSame, type KitCardProps } from "../src/kitCards/kitCardParts.ts";
import { placeholderViewOf } from "../src/placeholderView.ts";
import { fakeEditLink } from "./fakeEditing.ts";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";

/**
 * A block of `kind` with its defaults filled in.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "kind">): SceneBlock {
  return {
    id: "b1",
    x: 0,
    y: 0,
    w: 320,
    h: 200,
    title: "Trip",
    text: "flights = 2 * 640\nTotal: flights",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The kinds whose drawing and view a plugin package hands in when the page is composed (ADR-0364
 * addendum): none of the shared tables lists them.
 */
const HANDED_IN = BLOCK_KINDS.filter((kind) => !Object.hasOwn(BLOCK_VIEWS, kind));

Deno.test("block views: every shared kind has a definition, a drawing and a view, filed by name", () => {
  assertEquals(
    HANDED_IN,
    ["sticky", "frame", "shape", "stroke", "image", "group", "stamp", "table", "mermaid"],
    "the stickies, frames, shapes, drawings, images, groups, stamps, tables and diagrams plugins' kinds",
  );
  assertEquals(Object.keys(BLOCK_DRAWINGS), Object.keys(BLOCK_VIEWS));
  const shared = BLOCK_KINDS.filter((kind) => !HANDED_IN.includes(kind));
  // The sticky is composed first here (`#sticky-page`), as the app composes it, in its place.
  assertEquals(
    viewsInOrder().map((view) => view.kind),
    BLOCK_KINDS.filter((kind) => kind === "sticky" || !HANDED_IN.includes(kind)),
  );
  const views = new Map<string, BlockKindView>(Object.entries(BLOCK_VIEWS));
  const drawings = new Map(Object.entries(BLOCK_DRAWINGS));
  for (const kind of shared) {
    const view = viewOf(kind);
    assertEquals(view, views.get(kind), kind);
    assertEquals(view?.definition, blockDefinition(kind), kind);
    assertEquals(drawingOf(kind), drawings.get(kind), kind);
    // A key held with Shift is named with it ("Shift+M", #1412).
    const keys = APP_KEY_MAP.keysFor("app.tool.set", { tool: kind }).map((key) =>
      key.chord.shift ? `Shift+${key.chord.key}` : key.chord.key
    );
    // A kind with no tool of its own (a board link) has no key.
    const tool = view?.tool ?? null;
    assertEquals(keys, tool === null ? [] : [tool.key], "its tool key picks its tool");
    assert(Object.isFrozen(view), kind);
  }
});

Deno.test("block views: every kind with a title or a body edits it", () => {
  for (const view of viewsInOrder()) {
    const fields = view.definition.fields;
    const editing = view.editing;
    if (fields.title === "none" && !fields.body) continue;
    // An image's caption and alt text are set from its toolbar, not where it sits (#180).
    if (fields.image === true) continue;
    assert(editing !== null, `${view.kind} has text, so it is edited`);
    if (fields.title !== "none") assert(editing.fields.includes("title"), view.kind);
    if (fields.body) assert(editing.fields.includes("text"), view.kind);
    if (editing.onEnter.field !== undefined) {
      assert(editing.fields.includes(editing.onEnter.field), view.kind);
    }
    // A size above 0 to zoom to, or null for a name drawn at one size on screen (a frame's, a
    // link card's).
    const size = editing.textSize(block({ kind: view.kind }));
    assert(size === null ? ["frame", "linkCard"].includes(view.kind) : size > 0, view.kind);
  }
});

Deno.test("block views: every kind edits where it sits, and what each way in opens", () => {
  const facts = viewsInOrder().map((view) => [
    view.kind,
    view.tool,
    view.card.offsetTop,
    view.card.measuresHeight,
    view.editing?.Editor !== null,
    addedRequest(view.kind) !== null,
  ]);
  assertEquals(facts, [
    // The reference whiteboard's letters (the owner's choice): D the note card, N the sticky note.
    // F the frame's is the frames plugin's (its view's test).
    [
      "note",
      {
        key: "D",
        railPlace: 8,
        icon: "notepad-text",
        label: "Note",
        description: "Longer writing that Solve works out as you type",
      },
      0,
      true,
      true,
      true,
    ],
    [
      "sticky",
      {
        key: "N",
        railPlace: 2,
        icon: "sticky-note",
        label: "Sticky note",
        description: "A colored note for a quick idea",
        kitFlyout: "sticky",
        // The reference whiteboard's pack: the sixteen colors and S, M and L, its own flyout
        // (#150).
        variants: STICKY_CHOICES,
        flyout: stickyFlyout,
        flyoutValue: stickyFlyoutValue,
        addStyle: stickyStyleFor,
        bulk: "Bulk mode",
        addSize: stickySizeFor,
        // The color and size a paste's stickies take, from the slot's choice (#655).
        pasted: stickyPastedOf,
        // A sticky in a brand color, which no fixed list holds (#1708).
        accepts: stickyTakes,
      },
      0,
      // A sticky keeps its stored height and fits its text inside it (#106); a new one waits
      // selected for typing rather than opening its text (ADR-0417 T7).
      false,
      true,
      false,
    ],
    // A board link has no tool and nothing to edit: New sub board and Link a board make one.
    ["boardLink", null, 0, false, true, false],
    // The shape's S slot is the shapes plugin's (#63, ADR-0364 addendum).
    // T the text tool, its caret just inside the box at the point clicked, and a drag's box
    // fixing its width (#171).
    [
      "textBlock",
      {
        key: "T",
        railPlace: 3,
        icon: "type",
        label: "Text",
        description: "Words straight on the board",
        origin: { x: 8, y: 4 },
        drawnStyle: { widthMode: "fixed" },
      },
      0,
      true,
      true,
      true,
    ],
    // A link card has no tool either: a pasted address or an agent makes one (ADR-0120). It is
    // drawn at the size it is stored at; the board's shared header sits above it.
    ["linkCard", null, 0, false, true, false],
  ]);
  // A double click puts the caret where it was for a text, and selects a name whole.
  const at = { x: 12, y: 34 };
  const pointer = viewsInOrder().map((view) => [view.kind, view.editing?.onPointer(at)]);
  assertEquals(pointer, [
    ["note", { entry: "pointer", caret: at }],
    ["sticky", { entry: "pointer", caret: at }],
    ["boardLink", undefined],
    ["textBlock", { entry: "pointer", caret: at }],
    ["linkCard", { field: "title", entry: "pointer", caret: at }],
  ]);
  const typed = viewsInOrder().map((view) => typedRequest(block({ kind: view.kind }), "a"));
  const replace = { field: "text", entry: "replace", seed: "a" } as const;
  assertEquals(typed, [
    { field: "text", entry: "append", seed: "a" },
    replace,
    null,
    replace,
    null,
  ]);
});

Deno.test("block views: a kind a plugin package hands in is no kind the page knows until it joins", () => {
  // The sticky joined first here (`#sticky-page`); the rest were never composed here.
  for (const kind of HANDED_IN.filter((kind) => kind !== "sticky")) {
    // A kind whose definition is its plugin's model part (ADR-0368), which a page composed without
    // the plugin never joined, has no view, as a kind of a later build; the frame's and the group's
    // definitions are the core's (ADR-0387, ADR-0392), so it shows as its read-only placeholder. Neither has a drawing of its
    // own or a key.
    const definition = blockDefinition(kind);
    const placeholder = definition === undefined ? undefined : placeholderViewOf(definition);
    assertEquals(viewOf(kind), placeholder, kind);
    assertEquals(drawingOf(kind), FALLBACK_DRAWING, "the canvas draws its outline");
    assertEquals(APP_KEY_MAP.keysFor("app.tool.set", { tool: kind }), [], "no key picks it");
  }
});

Deno.test("block views: a name from outside finds no view, by value", async () => {
  await expectPrototypeUntouched(() => {
    for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES, ...VALUE_EDGES, "nоte", "Note"]) {
      assertEquals(viewOf(name), undefined, typeof name === "string" ? JSON.stringify(name) : "");
    }
  });
});

Deno.test("block views: each card draws through its view, text as text, in both themes", () => {
  const results = [{ line: 0, text: "£1,280.00", error: false }];
  for (const view of viewsInOrder()) {
    const shown = block({ kind: view.kind, text: "<script>alert(1)</script>\nflights = 2" });
    for (const theme of ["light", "dark"]) {
      const html = renderToStaticMarkup(
        <div data-theme={theme}>
          <view.card.Body block={shown} results={results} />
        </div>,
      );
      assert(!html.includes("<script>"), view.kind);
      // A body shows the script as text (a note colors its parts), never as an element; a
      // diagram shows its drawing as a picture, never its source.
      if (view.definition.fields.diagram === true) assertFalse(html.includes("alert"), view.kind);
      else if (view.definition.fields.body) assertStringIncludes(html, "alert", view.kind);
      if (view.definition.fields.title !== "none") assertStringIncludes(html, "Trip", view.kind);
    }
  }
});

Deno.test("block views: a block no view draws is an outline, and a card that throws too", () => {
  const html = renderToStaticMarkup(
    <FallbackCard block={block({ kind: "hologram" })} results={[]} />,
  );
  assertStringIncludes(html, "cannot show");
  for (const side of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
    const odd = renderToStaticMarkup(
      <FallbackCard block={block({ kind: "hologram", w: side, h: side })} results={[]} />,
    );
    assert(!odd.includes("NaN") && !odd.includes("Infinity"), String(side));
  }
  const failing = block({ kind: "note" });
  const boundary = new CardBoundary({
    block: failing,
    noun: "note",
    part: "card",
    children: "card",
  });
  assertEquals(boundary.render(), "card");
  boundary.state = { ...boundary.state, ...CardBoundary.getDerivedStateFromError() };
  assertStringIncludes(renderToStaticMarkup(<>{boundary.render()}</>), "could not be shown");
});

/**
 * A card's props, with the drawn card changed by `card`.
 */
function cardProps(card: Partial<DrawnCard> = {}): KitCardProps {
  const shown = block({ kind: "note" });
  return {
    card: {
      block: shown,
      rect: { x: 0, y: 0, w: 320, h: 200 },
      results: [],
      selected: false,
      ...card,
    },
    onHeight: noHeight,
    onElement: noElement,
  };
}

/**
 * Hooks that do nothing, shared so props compare alike.
 */
const noHeight = () => {};
const noElement = () => {};

Deno.test("card layer: a card moved or selected is not drawn again; one changed is", () => {
  const base = cardProps();
  const same = (card: Partial<DrawnCard>) =>
    drawsSame(base, { ...base, card: { ...base.card, ...card } });
  assert(same({ rect: { x: 50, y: -20, w: 320, h: 200 } }), "moved");
  assert(same({ selected: true }), "selected");
  assertFalse(same({ rect: { x: 0, y: 0, w: 400, h: 200 } }), "resized");
  assertFalse(same({ block: block({ kind: "note", title: "Renamed" }) }), "changed");
  assertFalse(same({ results: [] }), "new results");
  assertFalse(same({ total: "2.30 km" }), "a new Total");
  // The activity dot comes and goes with nothing else changed: looking at a folded note (#1377).
  const dotted = cardProps({ activity: true });
  const { activity: _activity, ...looked } = dotted.card;
  assertFalse(drawsSame(dotted, { ...dotted, card: looked }), "the dot gone");
  assertFalse(same({ activity: true }), "the dot shown");
  assert(drawsSame(dotted, { ...dotted }), "the dot kept");
  const link = fakeEditLink();
  const editing: DrawnEdit = { session: link.session, link };
  assertFalse(drawsSame(base, { ...base, editing }), "edited");
  assertEquals(cardPlacement(base.card, -24), "translate(0px, -24px)");
  assertEquals(
    cardPlacement({ ...base.card, block: block({ kind: "__proto__" }) }),
    "translate(0px, 0px)",
  );
});

Deno.test("block views: a view registered twice, as another, or with another definition is refused", () => {
  const kindOf = (view: BlockKindView) =>
    view.definition.kind === view.kind ? view.kind : "a mismatch";
  const index = (table: Record<string, BlockKindView>) =>
    indexByKind(table, kindOf, "test views", false);
  assertEquals([...index({ ...BLOCK_VIEWS }).keys()], Object.keys(BLOCK_VIEWS));
  // A table that must hold every kind refuses one with a kind left out.
  assertThrows(
    () => indexByKind({ ...BLOCK_VIEWS }, kindOf, "test views"),
    ArgumentError,
    `file nothing under ${HANDED_IN[0]}`,
  );
  assertThrows(
    () => index({ ...BLOCK_VIEWS, sticky: BLOCK_VIEWS.note }),
    ArgumentError,
    "file note under sticky",
  );
  const mixed: BlockKindView = { ...BLOCK_VIEWS.note, definition: BLOCK_DEFINITIONS.frame };
  assertThrows(() => index({ ...BLOCK_VIEWS, note: mixed }), ArgumentError, "a mismatch");
});

Deno.test("block views: a sticky's card hands its alignment to the kit's text, as its editor has it", () => {
  // The kit's InlineText sets text-align: start on its own box; the class hands the card's
  // centered alignment on, so a press on a character lands on it in the editor.
  const Body = STICKY_VIEW.card.Body;
  const markup = renderToStaticMarkup(
    <Body block={block({ kind: "sticky", text: "Pack" })} results={[]} />,
  );
  assertStringIncludes(markup, STICKY_TEXT_FOLLOWS_CARD.replace("&", "&amp;"));
  assertStringIncludes(markup, "text-align:center");
  assertEquals(STICKY_TEXT_FOLLOWS_CARD, "[&_.nui-inline-text]:[text-align:inherit]!");
});
