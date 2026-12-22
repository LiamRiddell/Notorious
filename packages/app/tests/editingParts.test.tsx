/**
 * @module
 * Tests for the parts every edit shares: the fields' guards (too long, a broken character, a
 * pasted line break in a one line field), the requests each way into an edit makes, and the
 * card layer keeping the edited card in its own slot at every zoom.
 */
import "#sticky-page";
import "./frameStandIns.ts";
import { NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { EditorState } from "@codemirror/state";
import type { DrawnCard, SceneBlock } from "@notorious/canvas";
import type { EditLink } from "../src/blocks/shared/contract.ts";
import { fakeEditLink } from "./fakeEditing.ts";
import { brokenBy, fieldExtensions, pastedText, REMOTE } from "../src/blocks/shared/editorBase.ts";
import { bodyField, MAX_BODY, titleField } from "../src/blocks/shared/fieldBehaviors.ts";
import {
  addedRequest,
  enterRequest,
  pointerRequest,
  typedRequest,
} from "../src/editing/entryRequests.ts";
import {
  KIT_CARD_ZOOM,
  PIN_WIDTH_PROPERTY,
  PIN_X_PROPERTY,
  PIN_Y_PROPERTY,
  ZOOM_PROPERTY,
} from "../src/kitCards/kitCardParts.ts";
import { KitCardLayer } from "../src/kitCards/kitCardLayer.tsx";
import { KitCards } from "../src/kitCards/kitCards.tsx";

/**
 * An element with the style the card layer writes: its transform and custom properties.
 */
function styledElement() {
  const properties = new Map<string, string>();
  const style = {
    transform: "",
    setProperty: (name: string, value: string) => void properties.set(name, value),
    getPropertyValue: (name: string) => properties.get(name) ?? "",
  };
  return { style };
}

/**
 * A link that only records what it was told to refuse.
 */
function refusingLink(refused: string[]): EditLink {
  return fakeEditLink({ refuse: (message) => void refused.push(message) });
}

/**
 * A block with its defaults filled in.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id">): SceneBlock {
  return {
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "Pack",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("fields: typing past a field's limit or with half a character is refused, never cut", () => {
  const refused: string[] = [];
  const title = EditorState.create({
    doc: "x".repeat(499),
    extensions: fieldExtensions(
      refusingLink(refused),
      "title",
      titleField("note.titleLabel", ""),
    ),
  });
  assertEquals(title.update({ changes: { from: 499, insert: "y" } }).state.doc.length, 500);
  assertEquals(title.update({ changes: { from: 499, insert: "yz" } }).state.doc.length, 499);
  assertEquals(refused, ["Title holds at most 500 characters"]);
  // Shortening an over-long name is always allowed, and someone else's change always goes in.
  const long = EditorState.create({
    doc: "x".repeat(600),
    extensions: fieldExtensions(
      refusingLink(refused),
      "title",
      titleField("note.titleLabel", ""),
    ),
  });
  assertEquals(long.update({ changes: { from: 0, to: 1 } }).state.doc.length, 599);
  const remote = long.update({ changes: { from: 0, insert: "a" }, annotations: REMOTE.of(true) });
  assertEquals(remote.state.doc.length, 601);
  const body = EditorState.create({
    doc: "Pack",
    extensions: fieldExtensions(
      refusingLink(refused),
      "text",
      bodyField("note.textLabel", ""),
    ),
  });
  assertEquals(
    body.update({ changes: { from: 4, insert: "\uD800" } }).state.doc.toString(),
    "Pack",
  );
  assertEquals(body.update({ changes: { from: 4, insert: "\u{1F600}" } }).state.doc.length, 6);
  assertEquals(refused.at(-1), "That text holds a broken character, so it was not added");
  const huge = body.update({ changes: { from: 4, insert: "x".repeat(MAX_BODY) } });
  assertEquals(huge.state.doc.toString(), "Pack");
  // Right-to-left text, 3,000 characters, script-shaped and look-alike text all go in as typed.
  for (
    const text of ["שלום עולם", "مرحبا", "y".repeat(3_000), "<img src=x onerror=alert(1)>", "Расk"]
  ) {
    assertEquals(
      body.update({ changes: { from: 4, insert: text } }).state.doc.toString(),
      "Pack" + text,
    );
  }
});

Deno.test("fields: a change that cuts a character in half is refused, and broken text can be mended", () => {
  const refused: string[] = [];
  const emoji = EditorState.create({
    doc: "Pack \u{1F600} now",
    extensions: fieldExtensions(
      refusingLink(refused),
      "text",
      bodyField("note.textLabel", ""),
    ),
  });
  // Deleting one half of the emoji, or typing between its halves, would leave half of it.
  for (const changes of [{ from: 5, to: 6 }, { from: 6, to: 7 }, { from: 6, insert: "x" }]) {
    assertEquals(emoji.update({ changes }).state.doc.toString(), "Pack \u{1F600} now");
    assertEquals(refused.at(-1), "That change would cut a character in half, so it was not made");
  }
  // Deleting the whole emoji, or typing beside it, is an ordinary change.
  assertEquals(emoji.update({ changes: { from: 5, to: 7 } }).state.doc.toString(), "Pack  now");
  assertEquals(emoji.update({ changes: { from: 7, insert: "!" } }).state.doc.length, 12);
  assertEquals(emoji.update({ changes: { from: 0, to: 11 } }).state.doc.toString(), "");
  // Text that arrived broken can still be mended around and deleted.
  const broken = EditorState.create({
    doc: "a\uD800b",
    extensions: fieldExtensions(
      refusingLink(refused),
      "text",
      bodyField("note.textLabel", ""),
    ),
  });
  refused.length = 0;
  assertEquals(broken.update({ changes: { from: 1, to: 2 } }).state.doc.toString(), "ab");
  assertEquals(broken.update({ changes: { from: 2, insert: "c" } }).state.doc.length, 4);
  assertEquals(refused, []);
});

Deno.test("fields: brokenBy reads only the edges of each change", () => {
  const state = EditorState.create({ doc: "\u{1F600}\u{1F600}" });
  const at = (changes: { from: number; to?: number; insert?: string }) =>
    brokenBy(state.update({ changes }));
  assertEquals(at({ from: 0, insert: "a" }), null);
  assertEquals(at({ from: 1, insert: "a" }), "split");
  assertEquals(at({ from: 4, insert: "\uDC00" }), "inserted");
  assertEquals(at({ from: 2, to: 4 }), null);
  assertEquals(at({ from: 3, to: 4 }), "split");
  assertEquals(at({ from: 0, to: 4, insert: "" }), null);
});

Deno.test("fields: only a line feed breaks a line, so positions are the board's", () => {
  const state = EditorState.create({
    doc: "a\r\nb",
    extensions: fieldExtensions(refusingLink([]), "text", bodyField("text.label", "")),
  });
  assertEquals([state.doc.length, state.doc.lines, state.doc.line(1).text], [4, 2, "a\r"]);
});

Deno.test("fields: pasted text keeps one kind of line break, and one line fields take spaces", () => {
  assertEquals(pastedText("a\r\nb\rc\nd", false), "a\nb\nc\nd");
  assertEquals(pastedText("Week\r\none\ntwo", true), "Week one two");
  assertEquals(pastedText("", true), "");
});

Deno.test("entry requests: each way in asks what its kind says", () => {
  const at = { x: 5, y: 6 };
  const sticky = block({ id: "s1" });
  const frame = block({ id: "f1", kind: "frame" });
  assertEquals(pointerRequest(sticky, at), { entry: "pointer", caret: at });
  assertEquals(pointerRequest(frame, at), { field: "title", entry: "select-all" });
  assertEquals(enterRequest(sticky), { field: "text", entry: "end" });
  assertEquals(enterRequest(frame), { field: "title", entry: "select-all" });
  assertEquals(typedRequest(sticky, "H"), { field: "text", entry: "replace", seed: "H" });
  assertEquals(typedRequest(frame, "H"), null);
  // Typing adds to a note's body, the one named exception (ADR-0417, #2021).
  assertEquals(typedRequest(block({ id: "n1", kind: "note" }), "H"), {
    field: "text",
    entry: "append",
    seed: "H",
  });
  assertEquals(addedRequest("frame"), { field: "title", entry: "select-all" });
  assertEquals(addedRequest("note"), { field: "text", entry: "end" });
});

Deno.test("entry requests: hostile kinds ask for nothing a kind would not", async () => {
  await expectPrototypeUntouched(() => {
    for (const kind of [...PROTOTYPE_WORDS, "nоte", "Sticky", ""]) {
      const hostile = block({ id: "x", kind });
      assertEquals(pointerRequest(hostile, { x: 1, y: 1 }), {
        entry: "pointer",
        caret: { x: 1, y: 1 },
      });
      assertEquals(enterRequest(hostile), { entry: "end" });
      assertEquals(typedRequest(hostile, "a"), null);
      assertEquals(addedRequest(kind), null);
    }
    assertEquals(enterRequest(undefined), { entry: "end" });
  });
});

/**
 * The results of a card with none, one list, as the scene hands them.
 */
const NO_RESULTS: DrawnCard["results"] = [];

/**
 * A drawn card of a block at a place.
 */
function drawn(one: SceneBlock, x = 0): DrawnCard {
  return { block: one, rect: { x, y: 0, w: one.w, h: one.h }, results: NO_RESULTS, selected: true };
}

Deno.test("card layer: the edited card stays in its own slot at every zoom, moved without React", () => {
  const layer = new KitCardLayer();
  let told = 0;
  layer.subscribe(() => told++);
  const sticky = block({ id: "s1" });
  const editing = drawn(sticky);
  const camera = { x: 0, y: 0, zoom: KIT_CARD_ZOOM / 10 };
  assertFalse(layer.draws(camera.zoom));
  layer.update({ camera, cards: [], editing });
  assertEquals([layer.editingCard(), layer.cards(), told], [editing, [], 1]);
  layer.update({ camera, cards: [], editing });
  assertEquals(told, 1, "the same card is not drawn again");
  // Moved with no element yet: React draws it; with one, it is moved where it is drawn.
  layer.update({ camera, cards: [], editing: drawn(sticky, 40) });
  assertEquals(told, 2);
  const element = styledElement();
  layer.element("s1", element);
  layer.update({ camera, cards: [], editing: drawn(sticky, 80) });
  assertEquals([told, element.style.transform], [2, "translate(80px, 0px)"]);
  // The edited card is told the zoom, for what it draws at one size on screen.
  assertEquals(element.style.getPropertyValue(ZOOM_PROPERTY), String(KIT_CARD_ZOOM / 10));
  layer.update({ camera: { ...camera, zoom: 4 }, cards: [], editing: drawn(sticky, 80) });
  assertEquals(element.style.getPropertyValue(ZOOM_PROPERTY), "4");
  assert(layer.shows("s1"));
  layer.update({ camera, cards: [], editing: null });
  assertEquals([layer.editingCard(), told], [null, 3]);
});

Deno.test("card layer: an edited frame is told where its name field sits when its corner is off screen (#1116)", () => {
  const layer = new KitCardLayer();
  const frame = block({ id: "f1", kind: "frame", w: 420, h: 280 });
  const element = styledElement();
  const viewport = { width: 1184, height: 884 };
  const read = (name: string) => element.style.getPropertyValue(name);
  layer.update({
    camera: { x: -100, y: -100, zoom: 1 },
    cards: [],
    editing: drawn(frame),
    viewport,
  });
  layer.element("f1", element, -24);
  // The corner is on screen: the field stays at it.
  assertEquals([read(PIN_X_PROPERTY), read(PIN_Y_PROPERTY)], ["0px", "0px"]);
  assertEquals(read(PIN_WIDTH_PROPERTY), "420px");
  // At 400% the corner is 240 pixels left of the canvas and 160 above it, and the field's band
  // is the block header's 40 (#2043), so the field comes down 200.
  layer.update({ camera: { x: 60, y: 40, zoom: 4 }, cards: [], editing: drawn(frame), viewport });
  assertEquals([read(PIN_X_PROPERTY), read(PIN_Y_PROPERTY)], ["240px", "200px"]);
  assertEquals(read(PIN_WIDTH_PROPERTY), "1184px");
  // A canvas the scene does not give, and a card that is not a frame, are left alone.
  const other = styledElement();
  layer.update({
    camera: { x: 60, y: 40, zoom: 4 },
    cards: [],
    editing: drawn(block({ id: "s1" })),
  });
  layer.element("s1", other);
  assertEquals(other.style.getPropertyValue(PIN_X_PROPERTY), "");
  layer.update({
    camera: { x: 60, y: 40, zoom: 4 },
    cards: [],
    editing: drawn(block({ id: "s1" })),
    viewport,
  });
  assertEquals(other.style.getPropertyValue(PIN_X_PROPERTY), "");
  // Numbers that cannot be drawn take the pin off rather than write them.
  layer.update({
    camera: { x: 60, y: Number.NaN, zoom: 4 },
    cards: [],
    editing: drawn(frame),
    viewport,
  });
  assertEquals([read(PIN_X_PROPERTY), read(PIN_WIDTH_PROPERTY)], ["", ""]);
});

Deno.test("card layer: a frame being renamed leaves its body to the scene", () => {
  const layer = new KitCardLayer();
  const frame = block({ id: "f1", kind: "frame", w: 400, h: 300 });
  layer.update({ camera: { x: 0, y: 0, zoom: 1 }, cards: [], editing: drawn(frame) });
  layer.element("f1", styledElement(), -24);
  assertFalse(layer.shows("f1"), "the scene keeps drawing the frame under its name band");
  const html = renderToStaticMarkup(<KitCards layer={layer} />);
  assertFalse(html.includes("data-editing"), "no edit source, no editor drawn");
});
