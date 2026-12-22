/**
 * @module
 * Tests for the one block header (../src/blockHeaders.ts) and its pill in the name label layer
 * (../src/nameLabels.ts): the forms by width on screen, the label a kind's row makes, the icon's
 * picture, the cap, and the pill's place 8 pixels above its block at every zoom.
 */
import { BLOCK_DEFINITIONS, NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import type { HeaderActionKind } from "../src/blocks/drawing.ts";
import {
  HEADER_BAND,
  HEADER_FULL_LEAST,
  HEADER_HIDE_WIDTH,
  headerForm,
  headerIconMask,
  headerLabel,
  joinHeaderIcons,
  MAXIMUM_HEADERS,
  untitledName,
} from "../src/blockHeaders.ts";
import { type DrawnLabel, sameLabel, shownLabel } from "../src/drawnLabels.ts";
import { markOf } from "../src/headerMarks.ts";
import { blockForm } from "../src/levelOfDetail.ts";
import {
  ACTION_FOCUS_RING,
  headerColors,
  headerStyle,
  type LabelStyle,
  maskedInk,
  NameLabelLayer,
  pinnedStyle,
} from "../src/nameLabels.ts";
import { paintOrder } from "../src/selectionImage.ts";
import { RESTING_LOOK } from "../src/headerPillLook.ts";
import {
  actionIcon,
  actionIndexAt,
  actionPillTransform,
  actionPillWidth,
  actionScreenRect,
  drawnActions,
  NO_ACTIONS,
  sameActions,
} from "../src/headerActions.ts";

/**
 * A note with its defaults filled in.
 */
function note(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 100,
    y: 200,
    w: 320,
    h: 180,
    title: "Budget",
    text: "",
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
 * The note's header label, failing when the note declares none.
 */
function noteHeader() {
  const label = headerLabel(BLOCK_DEFINITIONS.note);
  assert(label !== null);
  return label;
}

/**
 * An element with the parts the layer touches.
 */
class FakeElement {
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string | undefined> = {};
  readonly properties = new Map<string, string>();
  readonly style: LabelStyle & Record<string, unknown> = {
    transform: "",
    color: "",
    setProperty: (name: string, value: string) => void this.properties.set(name, value),
  };
  parent: FakeElement | null = null;
  textContent: string | null = "";
  readonly ownerDocument = { createElement: () => new FakeElement() };

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: FakeElement, _before: FakeElement | null): FakeElement {
    return this.appendChild(child);
  }

  remove(): void {
    const siblings = this.parent?.children;
    siblings?.splice(siblings.indexOf(this), 1);
    this.parent = null;
  }
}

/**
 * The note's drawn header at a zoom, failing when it shows none.
 */
function drawnHeader(block: SceneBlock, zoom = 1): DrawnLabel {
  const label = shownLabel(block.id, noteHeader(), block, block, zoom, false);
  assert(label !== null);
  return label;
}

Deno.test("block header: the form follows the block's width on screen (§3.2)", () => {
  assertEquals(headerForm(HEADER_HIDE_WIDTH - 0.01), null);
  assertEquals(headerForm(HEADER_HIDE_WIDTH), "chip");
  assertEquals(headerForm(HEADER_FULL_LEAST - 0.01), "chip");
  assertEquals(headerForm(HEADER_FULL_LEAST), "full");
  assertEquals(headerForm(10_000), "full");
  for (const edge of [...NUMERIC_EDGES, Number.NaN, Number.NEGATIVE_INFINITY]) {
    const form = headerForm(edge);
    assert(form === null || edge >= HEADER_HIDE_WIDTH, String(edge));
  }
});

Deno.test("block header: the note's row makes a label 40 pixels above, with its icon and noun", () => {
  const label = noteHeader();
  assertEquals([label.band, label.inset, label.icon], [HEADER_BAND, 0, "notepad-text"]);
  assertEquals(HEADER_BAND, 40);
  assertEquals(label.text(note()), { text: "Budget", placeholder: false });
  assertEquals(label.text(note({ title: "" })), { text: "Untitled note", placeholder: true });
  assertEquals(untitledName({ noun: { bare: "", indefinite: "", plural: "" } }), "Untitled");
  // A custom name reader names the header; one with nothing to read falls back to the noun.
  const named = headerLabel(BLOCK_DEFINITIONS.note, (block) => block.text);
  assertEquals(named?.text(note({ title: "", text: "Body" })), {
    text: "Body",
    placeholder: false,
  });
  assertEquals(named?.text(note({ text: " " })), { text: "Untitled note", placeholder: true });
  // A kind with no header row makes no label.
  assertEquals(headerLabel(BLOCK_DEFINITIONS.textBlock), null);
  assertEquals(headerLabel(BLOCK_DEFINITIONS.frame)?.icon, "frame");
});

Deno.test("block header: hostile titles are drawn as text, whole, never read as markup", () => {
  for (const title of [...TEXT_EDGES, ...PROTOTYPE_WORDS, "x".repeat(10_000)]) {
    const drawn = drawnHeader(note({ title }));
    const trimmed = title.trim() === "";
    assertEquals(drawn.text, trimmed ? "Untitled note" : title, title.slice(0, 40));
  }
});

Deno.test("block header: shown by width at every zoom, hidden while edited or unplaceable", () => {
  assertEquals(drawnHeader(note(), 1).form, "full");
  // 320 units: 88 pixels at 27.5%, so the chip below; 32 pixels at 10%, none below.
  assertEquals(drawnHeader(note(), 0.27).form, "chip");
  assertEquals(drawnHeader(note(), 0.1).form, "chip");
  assertEquals(shownLabel("n1", noteHeader(), note(), note(), 0.09, false), null);
  for (const zoom of [0.25, 0.34, 0.36, 1, 4]) {
    assertEquals(drawnHeader(note(), zoom).band, 40, `${zoom}`);
  }
  assertEquals(shownLabel("n1", noteHeader(), note(), note(), 1, true), null);
  for (const zoom of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(shownLabel("n1", noteHeader(), note(), note(), zoom, false), null);
  }
  const broken = { ...note(), x: Number.NaN };
  assertEquals(shownLabel("n1", noteHeader(), broken, broken, 1, false), null);
});

Deno.test("block header: the pill sits 40 above the corner, counter-scaled, never snapped", () => {
  const style = headerStyle(drawnHeader(note({ x: 100.25, y: 200.75 })));
  assertEquals(
    style["transform"],
    "translate(100.25px, 200.75px) scale(calc(1 / var(--board-zoom))) translate(0px, -40px)",
  );
  // A width in pixels, never a calc on the zoom, so a zoom lays out no pill per frame.
  assertEquals(style["maxWidth"], "320px");
  // Rounded down to a step of 16 on screen: 320 units at 0.99 are 316.8 pixels, room for 304.
  assertEquals(headerStyle(drawnHeader(note(), 0.99))["maxWidth"], "304px");
  assertEquals(drawnHeader(note(), 0.99).room, 304);
  // A zoom inside one step changes nothing the layer redraws.
  assert(sameLabel(drawnHeader(note(), 0.96), drawnHeader(note(), 0.99)));
  assertEquals(style["width"], "");
  const chip = headerStyle(drawnHeader(note(), 0.2));
  assertEquals([chip["width"], chip["maxWidth"], chip["paddingInline"]], ["32px", "", "0"]);
  const pinned = pinnedStyle(drawnHeader(note()), { dx: 12, dy: 30, width: 150 }, 2);
  assertStringIncludes(pinned["transform"] ?? "", "translate(12px, -10px)");
  assertEquals(pinned["maxWidth"], "150px");
});

Deno.test("block header: colors from tokens, the selection look while highlighted (§3.3)", () => {
  assertEquals(headerColors({ placeholder: false }, false), {
    pill: {
      background: "var(--card)",
      borderColor: "var(--block-header-edge)",
      color: "var(--muted-foreground)",
    },
    iconColor: "var(--muted-foreground)",
  });
  assertEquals(
    headerColors({ placeholder: true }, false).pill["color"],
    "var(--subtle-foreground)",
  );
  assertEquals(headerColors({ placeholder: true }, true), {
    pill: {
      background: "var(--selection-soft)",
      borderColor: "var(--selection)",
      color: "var(--foreground)",
    },
    iconColor: "var(--selection)",
  });
});

Deno.test("block header: a kind's tone colors its icon until the block is selected (M0.1)", () => {
  const blue = "var(--tone-blue-fg)";
  assertEquals(headerColors({ placeholder: false, tone: "blue" }, false).iconColor, blue);
  const hovered = { ...RESTING_LOOK, hovered: true };
  assertEquals(headerColors({ placeholder: true, tone: "blue" }, hovered).iconColor, blue);
  // Selected, the icon is the selection's: the tone never leaks into the selection look.
  const selected = headerColors({ placeholder: true, tone: "blue" }, true).iconColor;
  assertEquals(selected, "var(--selection)");
  // No tone: the neutral icon. The title and pill keep their own colors whatever the tone.
  const plain = headerColors({ placeholder: false, tone: null }, false).iconColor;
  assertEquals(plain, "var(--muted-foreground)");
  assertEquals(
    headerColors({ placeholder: false, tone: "blue" }, false).pill["color"],
    "var(--muted-foreground)",
  );
});

Deno.test("block header: the icon's picture comes from the app's paths, refusing anything else", () => {
  joinHeaderIcons((name) => name === "notepad-text" ? "M0 0L960 -960Z" : null);
  const mask = headerIconMask("notepad-text");
  assert(mask !== null);
  assert(mask.startsWith('url("data:image/svg+xml,'));
  assertStringIncludes(decodeURIComponent(mask), 'd="M0 0L960 -960Z"');
  assertEquals(headerIconMask("missing"), null);
  // Path data that could end the address or carry markup draws no icon.
  joinHeaderIcons(() => '"/><script>alert(1)</script>');
  assertEquals(headerIconMask("notepad-text"), null);
  joinHeaderIcons(() => "M".repeat(20_001));
  assertEquals(headerIconMask("notepad-text"), null);
  joinHeaderIcons(() => null);
});

Deno.test("block header: the layer draws a pill with its icon and title, and caps the count", () => {
  joinHeaderIcons(() => "M0 0Z");
  const host = new FakeElement();
  const layer = new NameLabelLayer(host);
  const root = host.children[0]?.children[0] ?? new FakeElement();
  layer.show([drawnHeader(note())]);
  const pill = root.children[0];
  assert(pill !== undefined);
  assertEquals(pill.attributes.get("class"), "text-label");
  assertEquals(pill.dataset["blockHeader"], "true");
  assertEquals(pill.children.map((child) => child.textContent), ["", "Budget", ""]);
  // A kind with no summary draws no slot: it is there, empty and not displayed.
  assertEquals(pill.children[2]?.properties.get("display"), "none");
  assertStringIncludes(pill.children[0]?.properties.get("mask-image") ?? "", "data:image/svg");
  // The masked glyph is painted in the ink the page may name, so forced colors can give it
  // CanvasText instead of repainting its ground as Canvas (FORCED_COLORS_CSS).
  assertEquals(pill.children[0]?.dataset["headerIcon"], "true");
  assertEquals(
    pill.children[0]?.properties.get("background-color"),
    "var(--nui-header-icon-ink, var(--muted-foreground))",
  );
  // The chip hides its title, which the tooltip still reads whole.
  layer.show([drawnHeader(note(), 0.2)]);
  assertEquals(root.children[0]?.children[1]?.properties.get("display"), "none");
  assertEquals(layer.cutName("n1"), "Budget");
  // Highlighted, the pill takes the selection look.
  layer.highlight(new Set(["n1"]));
  assertEquals(root.children[0]?.style["background"], "var(--selection-soft)");
  // Past the cap the highlighted header is kept and the others cut to the cap.
  const many = Array.from(
    { length: MAXIMUM_HEADERS + 50 },
    (_, index) =>
      drawnHeader(note({ id: index === MAXIMUM_HEADERS + 49 ? "n1" : `n${index + 2}` })),
  );
  layer.show(many);
  const pills = root.children.filter((child) => child.dataset["blockHeader"] === "true");
  assertEquals(pills.length, MAXIMUM_HEADERS);
  assert(layer.drawn().has("n1"));
  layer.destroy();
  joinHeaderIcons(() => null);
});

Deno.test("block header: an image paints a headed block as before, in its stacking order", () => {
  // A header is the board's alone: a note is no frame, so it is not painted under everything.
  const sticky = note({ id: "s1", kind: "sticky", z: "a" });
  const headed = note({ id: "n1", z: "b" });
  assertEquals(paintOrder([headed, sticky]).map((block) => block.id), ["s1", "n1"]);
});

Deno.test("header actions: the pill's width and icons follow its buttons", () => {
  assertEquals([actionPillWidth(0), actionPillWidth(1), actionPillWidth(2)], [0, 32, 58]);
  for (const edge of [-1, Number.NaN, Number.NEGATIVE_INFINITY]) {
    assertEquals(actionPillWidth(edge), 0, String(edge));
  }
  assertEquals(actionIcon("more", false), "ellipsis");
  assertEquals([actionIcon("fold", false), actionIcon("fold", true)], [
    "chevron-down",
    "chevron-right",
  ]);
});

Deno.test("header actions: a press finds the button under it, at every zoom", () => {
  // A 320 unit note at 100, 200: the pill ends at its end edge, 40 pixels above it.
  const shared: readonly HeaderActionKind[] = ["fold", "more"];
  const place = { rect: note(), band: 40, actions: drawnActions(shared, [], note()) };
  for (const zoom of [0.25, 1, 4]) {
    const end = 420;
    // In screen pixels from the pill's start: the chevron 4 to 28, More 30 to 54, rows 4 to 28.
    const at = (across: number, down: number) =>
      actionIndexAt(place, { x: end + (across - 58) / zoom, y: 200 + (down - 40) / zoom }, zoom);
    assertEquals([at(10, 16), at(40, 16)], [0, 1], `${zoom}`);
    assertEquals([at(2, 16), at(29, 16), at(56, 16), at(10, 2), at(10, 30)], [-1, -1, -1, -1, -1]);
  }
  for (const zoom of [0, -1, Number.NaN]) {
    assertEquals(actionIndexAt(place, { x: 400, y: 180 }, zoom), -1, String(zoom));
  }
  assertEquals(actionIndexAt({ ...place, actions: NO_ACTIONS }, { x: 400, y: 180 }, 1), -1);
  assertEquals(actionIndexAt(place, { x: Number.NaN, y: 180 }, 1), -1);
  assertEquals(
    actionPillTransform(place, "--board-zoom"),
    "translate(420px, 200px) scale(calc(1 / var(--board-zoom))) translate(-58px, -40px)",
  );
});

Deno.test("header actions: a highlighted header shows its pill, and a press there is found", () => {
  joinHeaderIcons(() => "M0 0Z");
  const host = new FakeElement();
  const layer = new NameLabelLayer(host);
  const root = host.children[0]?.children[0] ?? new FakeElement();
  layer.show([drawnHeader(note())]);
  const pill = root.children.find((child) => child.dataset["headerActions"] === "n1");
  assert(pill !== undefined);
  assertEquals(pill.children.map((button) => button.dataset["headerAction"]), ["fold", "more"]);
  // Hidden at rest, and nothing to press.
  assertEquals(pill.properties.get("display"), "none");
  assertEquals(layer.actionAt({ x: 410, y: 184 }, 1), undefined);
  layer.highlight(new Set(["n1"]));
  assertEquals(pill.properties.get("display"), "flex");
  // The name pill makes room for the action pill beside it.
  assertEquals(root.children[0]?.properties.get("max-width"), "258px");
  assertEquals(layer.actionAt({ x: 410, y: 184 }, 1)?.action.id, "more");
  assertEquals(layer.actionAt({ x: 410, y: 184 }, 1)?.collapsed, false);
  assertEquals(layer.actionAt({ x: 384, y: 184 }, 1)?.action.id, "fold");
  // A folded note's chevron points the way it unfolds, and says it is folded.
  layer.show([drawnHeader(note({ collapsed: true }))]);
  assertEquals(layer.actionAt({ x: 384, y: 184 }, 1)?.collapsed, true);
  layer.highlight(new Set());
  assertEquals(layer.actionAt({ x: 384, y: 184 }, 1), undefined);
  layer.destroy();
  joinHeaderIcons(() => null);
});

Deno.test("header actions: the keyboard's ring and More's place, for a highlighted header only", () => {
  joinHeaderIcons(() => "M0 0Z");
  const host = new FakeElement();
  const layer = new NameLabelLayer(host);
  const root = host.children[0]?.children[0] ?? new FakeElement();
  layer.show([drawnHeader(note())]);
  const pill = root.children.find((child) => child.dataset["headerActions"] === "n1");
  const camera = { x: 0, y: 0, zoom: 1 };
  assertEquals(layer.actionsOf("n1").map((action) => action.id), ["fold", "more"]);
  assertEquals(layer.actionsOf("gone"), []);
  // At rest the pill is hidden, so More has no place to open a menu from.
  assertEquals(layer.actionRect("n1", "more", camera), null);
  layer.highlight(new Set(["n1"]));
  assertEquals(layer.actionRect("n1", "more", camera), { x: 392, y: 164, w: 24, h: 24 });
  assertEquals(layer.actionRect("n1", "nothing", camera), null);
  assertEquals(layer.actionRect("n1", "more", { x: 100, y: 50, zoom: 2 })?.x, 2 * (420 - 100) - 28);
  // The ring goes on the focused button's box, whose glyph is a mask of its own.
  layer.focusAction("n1", "more");
  const ring = (index: number) => pill?.children[index]?.properties.get("box-shadow");
  assertEquals([ring(0), ring(1)], ["none", ACTION_FOCUS_RING]);
  assertStringIncludes(pill?.children[1]?.children[0]?.properties.get("mask-image") ?? "", "data:");
  layer.focusAction(null, null);
  assertEquals([ring(0), ring(1)], ["none", "none"]);
  for (const word of PROTOTYPE_WORDS) {
    layer.focusAction(word, word);
    assertEquals(layer.actionRect(word, "more", camera), null, word);
  }
  layer.destroy();
  joinHeaderIcons(() => null);
});

Deno.test("header actions: a button's place on screen is the pill's arithmetic, or none", () => {
  const place = {
    rect: { x: 300, y: 200, w: 120, h: 80 },
    band: 40,
    actions: drawnActions(["fold", "more"], [], note()),
  };
  const origin = { x: 0, y: 0 };
  assertEquals(actionScreenRect(place, 0, origin, 1), { x: 366, y: 164, w: 24, h: 24 });
  assertEquals(actionScreenRect(place, 1, origin, 1), { x: 392, y: 164, w: 24, h: 24 });
  for (const index of [-1, 2, 0.5, Number.NaN]) {
    assertEquals(actionScreenRect(place, index, origin, 1), null, String(index));
  }
  for (const zoom of NUMERIC_EDGES) {
    const rect = actionScreenRect(place, 1, origin, zoom);
    if (rect !== null) assert([rect.x, rect.y].every(Number.isFinite), String(zoom));
    if (!(zoom > 0) || !Number.isFinite(zoom)) assertEquals(rect, null, String(zoom));
  }
});

Deno.test("header actions: a diagram, which does not fold, offers More alone", () => {
  assertEquals(headerLabel(BLOCK_DEFINITIONS.note)?.actions, ["fold", "more"]);
  assertEquals(headerLabel(BLOCK_DEFINITIONS.frame)?.actions, ["fold", "more"]);
  const unfolding = { ...BLOCK_DEFINITIONS.note.fields, collapsible: false };
  assertEquals(headerLabel({ ...BLOCK_DEFINITIONS.note, fields: unfolding })?.actions, ["more"]);
});

Deno.test("header buttons: a kind's own come first, each running its registered command", () => {
  const open = {
    id: "open",
    icon: "arrow-up-right",
    label: "Open link",
    command: "app.link.follow",
    input: { block: "n1" },
  };
  const drawn = drawnActions(["fold", "more"], [open], note({ collapsed: true }));
  assertEquals(drawn.map((action) => [action.id, action.icon]), [
    ["open", "arrow-up-right"],
    ["fold", "chevron-right"],
    ["more", "ellipsis"],
  ]);
  assertEquals(drawn[0]?.command, { name: "app.link.follow", input: { block: "n1" } });
  assertEquals([drawn[1]?.command, drawn[2]?.command], [null, null]);
  assertEquals(drawnActions([], [], note()), NO_ACTIONS);
  // Two lists draw the same when their ids and icons match, whatever their commands' inputs.
  const again = drawnActions(["fold", "more"], [{ ...open, input: {} }], note({ collapsed: true }));
  assert(sameActions(drawn, again));
  assertFalse(sameActions(drawn, drawnActions(["fold", "more"], [open], note())));
  assertFalse(sameActions(drawn, drawn.slice(1)));
});

Deno.test("header buttons: the layer finds a kind's button and hands back its command", () => {
  joinHeaderIcons(() => "M0 0Z");
  const host = new FakeElement();
  const layer = new NameLabelLayer(host);
  const base = noteHeader();
  const label = {
    ...base,
    buttons: (block: SceneBlock) => [{
      id: "open",
      icon: "arrow-up-right",
      label: "Open link",
      command: "app.link.follow",
      input: { block: block.id },
    }],
  };
  const shown = shownLabel("n1", label, note(), note(), 1, false);
  assert(shown !== null);
  layer.show([shown]);
  layer.highlight(new Set(["n1"]));
  // Three buttons: 84 pixels ending at the note's end, the kind's first, 4 to 28 pixels in.
  const hit = layer.actionAt({ x: 420 - 84 + 16, y: 184 }, 1);
  assertEquals(hit?.action.command, { name: "app.link.follow", input: { block: "n1" } });
  // A hostile button id is only data on the page.
  const hostile = {
    ...label,
    buttons: (block: SceneBlock) =>
      label.buttons(block).map((button) => ({ ...button, id: "<img>" })),
  };
  const odd = shownLabel("n1", hostile, note(), note(), 1, false);
  assert(odd !== null);
  layer.show([odd]);
  assertEquals(layer.actionAt({ x: 420 - 84 + 16, y: 184 }, 1)?.action.id, "<img>");
  layer.destroy();
  joinHeaderIcons(() => null);
});

Deno.test("header mark: one letter or digit in capitals, else the icon", () => {
  assertEquals(
    ["wikipedia.org", " github", "9gag.com", "ëlan", "日本", "", "  ", "...", "​", "<b>"].map(
      markOf,
    ),
    ["W", "G", "9", "Ë", "日", "", "", "", "", "B"],
  );
  assertEquals(markOf("x".repeat(10_000)), "X");
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assert(markOf(word).length <= 2, JSON.stringify(word));
  }
});

Deno.test("header mark: the layer draws the letter in the icon's place, and the icon without one", () => {
  joinHeaderIcons(() => "M0 0Z");
  const host = new FakeElement();
  const layer = new NameLabelLayer(host);
  const root = host.children[0]?.children[0] ?? new FakeElement();
  const marked = { ...noteHeader(), mark: () => "wikipedia.org" };
  const shown = shownLabel("n1", marked, note(), note(), 1, false);
  assert(shown !== null);
  assertEquals(shown.mark, "W");
  layer.show([shown]);
  const icon = root.children[0]?.children[0];
  assertEquals(icon?.textContent, "W");
  assertEquals(icon?.properties.get("mask-image"), "none");
  assertEquals(icon?.properties.get("background-color"), "transparent");
  layer.show([drawnHeader(note())]);
  assertEquals(icon?.textContent, "");
  assertStringIncludes(icon?.properties.get("mask-image") ?? "", "data:image/svg");
  layer.destroy();
  joinHeaderIcons(() => null);
});

Deno.test("header actions: the shared buttons are made once per kind, so a cull allocates none", () => {
  const shared: readonly HeaderActionKind[] = Object.freeze(["fold", "more"]);
  const open = drawnActions(shared, [], note());
  assert(open === drawnActions(shared, [], note()), "the same open list again");
  const folded = drawnActions(shared, [], note({ collapsed: true }));
  assert(folded === drawnActions(shared, [], note({ collapsed: true })), "the same folded list");
  assertFalse(open === folded);
  assertEquals(folded.map((action) => action.icon), ["chevron-right", "ellipsis"]);
  assert(Object.isFrozen(open) && Object.isFrozen(folded));
});

Deno.test("header icons: a masked glyph's ink is the page's when named, else its own color", () => {
  assertEquals(maskedInk("var(--selection)"), "var(--nui-header-icon-ink, var(--selection))");
  // The highlighted icon keeps the selection color unless the page names the ink.
  assertEquals(
    headerColors(drawnHeader(note()), true).iconColor,
    "var(--selection)",
  );
});

Deno.test("block headers: a kind whose header hides at rest says so on its label, and one that does not leaves it out (ADR-0455)", () => {
  const hidden = headerLabel({
    ...BLOCK_DEFINITIONS.note,
    interaction: {
      ...BLOCK_DEFINITIONS.note.interaction,
      header: { icon: "image", atRest: false },
    },
  });
  assertEquals(hidden?.atRest, false);
  assertEquals(noteHeader().atRest, undefined);
  assertFalse("atRest" in noteHeader());
});

Deno.test("block header: a summary is drawn after a full pill's title, and not by a chip (§3.4)", () => {
  joinHeaderIcons(() => "M0 0Z");
  const host = new FakeElement();
  const layer = new NameLabelLayer(host);
  const root = host.children[0]?.children[0] ?? new FakeElement();
  const label = headerLabel(
    BLOCK_DEFINITIONS.note,
    undefined,
    (_block, total) => total === undefined ? "" : `Total ${total}`,
  );
  assert(label !== null);
  const block = note();
  const full = shownLabel(block.id, label, block, block, 1, false, undefined, "1,240.00");
  assert(full !== null);
  layer.show([full]);
  const pill = root.children[0];
  assert(pill !== undefined);
  assertEquals(pill.children.map((child) => child.textContent), ["", "Budget", "Total 1,240.00"]);
  const slot = pill.children[2];
  assertEquals(slot?.dataset["headerSummary"], "true");
  assertEquals(slot?.attributes.get("class"), "text-mono-small");
  assertEquals(slot?.properties.get("display"), "");
  // Its Total goes (Solve off, or the sum deleted): the slot is emptied and not displayed.
  const none = shownLabel(block.id, label, block, block, 1, false, undefined, undefined);
  assert(none !== null);
  layer.show([none]);
  assertEquals(root.children[0]?.children[2]?.textContent, "");
  assertEquals(root.children[0]?.children[2]?.properties.get("display"), "none");
  // The chip is its icon alone: no summary.
  const chip = shownLabel(block.id, label, block, block, 0.2, false, undefined, "1,240.00");
  assert(chip !== null);
  layer.show([chip]);
  assertEquals(root.children[0]?.children[2]?.properties.get("display"), "none");
});

Deno.test("block header: every kind with a header shows its chip over the far tile while it is wider than 32 pixels, and none under (#1838)", () => {
  const farZoom = 0.1;
  const declared = Object.values(BLOCK_DEFINITIONS).filter((definition) =>
    definition.interaction.header !== undefined
  );
  assert(declared.length >= 3, `the kinds that declare a header: ${declared.length}`);
  for (const definition of declared) {
    const label = headerLabel(definition);
    assert(label !== null, definition.kind);
    // 40 pixels wide and 3 pixels high on screen: a far tile by its height and by its zoom.
    const wide = { ...note({ id: "far", kind: definition.kind }), w: 400, h: 30 };
    assertEquals(blockForm(wide.h * farZoom, farZoom), "far", definition.kind);
    const chip = shownLabel("far", label, wide, wide, farZoom, false);
    assert(chip !== null, `${definition.kind} shows a header over its far tile`);
    assertEquals(chip.form, "chip", definition.kind);
    // The same far tile, one pixel under the narrowest width, shows none.
    const narrow = { ...wide, w: (HEADER_HIDE_WIDTH - 1) / farZoom };
    assertEquals(shownLabel("far", label, narrow, narrow, farZoom, false), null, definition.kind);
    // Wide enough for the title, the far tile keeps the full header as the middle drawing does.
    const full = { ...wide, w: HEADER_FULL_LEAST / farZoom };
    assertEquals(
      shownLabel("far", label, full, full, farZoom, false)?.form,
      "full",
      definition.kind,
    );
  }
});
