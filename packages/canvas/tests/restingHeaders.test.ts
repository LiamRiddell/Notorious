/**
 * @module
 * Tests for the headers that show only while their block is selected or hovered
 * (../src/restingHeaders.ts, ADR-0455): which are left out, and when the names must be shown again.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { bodyUnder, hasBody } from "../src/headerBodies.ts";
import type { DrawnLabel } from "../src/drawnLabels.ts";
import { NO_ACTIONS } from "../src/headerActions.ts";
import { NO_MARKS } from "../src/headerMarks.ts";
import { hiddenAtRest, NameShowing, restingChanged } from "../src/restingHeaders.ts";

Deno.test("resting headers: only a header that says it hides is left out, and only while not highlighted", () => {
  assertEquals(hiddenAtRest({ atRest: false }, false), true);
  assertEquals(hiddenAtRest({ atRest: false }, true), false);
  assertEquals(hiddenAtRest({}, false), false);
  assertEquals(hiddenAtRest({ atRest: true }, false), false);
});

Deno.test("resting headers: a change in the highlight of a hidden-at-rest block asks for the names again", () => {
  const hides = (id: string) => id === "image";
  assertEquals(restingChanged(new Set(), new Set(["image"]), hides), true);
  assertEquals(restingChanged(new Set(["image"]), new Set(), hides), true);
  assertEquals(restingChanged(new Set(["image"]), new Set(["image", "note"]), hides), false);
  assertEquals(restingChanged(new Set(), new Set(["note"]), hides), false);
  assertEquals(restingChanged(new Set(), new Set(), hides), false);
});

Deno.test("resting headers: prototype names and a thousand ids are plain ids (adversarial)", () => {
  const hides = (id: string) => id === "__proto__";
  assertEquals(
    restingChanged(new Set(), new Set(PROTOTYPE_WORDS), hides),
    PROTOTYPE_WORDS.includes("__proto__"),
  );
  const many = new Set(Array.from({ length: 1000 }, (_, index) => `n${index}`));
  assertEquals(restingChanged(many, new Set(), () => false), false);
});

/**
 * A header label for block `id`.
 */
function drawn(id: string, form: DrawnLabel["form"] = "full"): DrawnLabel {
  return {
    id,
    rect: { x: 0, y: 0, w: 100, h: 100 },
    band: 40,
    inset: 0,
    text: id,
    placeholder: false,
    icon: "image",
    tone: null,
    mark: "",
    form,
    actions: NO_ACTIONS,
    collapsed: false,
    locked: false,
    marks: NO_MARKS,
    summary: "",
    room: 96,
  };
}

Deno.test("name showing: the names are shown again for a hidden-at-rest block or a header that lost a collision", () => {
  const showing = new NameShowing((id) => id === "image");
  const visible = new Set(["image", "note", "loser"]);
  const offered = [drawn("note"), drawn("loser")];
  const resolved = [drawn("note"), { ...drawn("loser"), form: "chip" as const }];
  showing.remember(visible, offered, resolved);
  assertEquals(showing.again(new Set(), new Set(["image"])), visible);
  assertEquals(showing.again(new Set(["loser"]), new Set()), visible);
  assertEquals(showing.again(new Set(), new Set(["note"])), null);
  // With no collision left, only the hidden-at-rest block asks.
  showing.remember(visible, offered, offered);
  assertEquals(showing.again(new Set(), new Set(["loser"])), null);
  assertEquals(showing.again(new Set(["image"]), new Set()), visible);
});

Deno.test("name showing: a header left out of the names counts as having lost its collision", () => {
  const showing = new NameShowing(() => false);
  showing.remember(new Set(["gone"]), [drawn("gone"), drawn("kept")], [drawn("kept")]);
  assertEquals(showing.again(new Set(), new Set(["gone"])) !== null, true);
  assertEquals(showing.again(new Set(), new Set(["kept"])), null);
});

Deno.test("header bodies: a frame, a group and the block's own body are no body under its pill", () => {
  assertEquals(hasBody("note"), true);
  assertEquals(hasBody("frame"), false);
  assertEquals(hasBody("group"), false);
  assertEquals(hasBody("not-a-kind"), false);
  for (const word of PROTOTYPE_WORDS) assertEquals(hasBody(word), false, word);
});

Deno.test("header bodies: only a block with a body, other than the header's own, is under the pill", () => {
  const kinds = new Map([["self", "note"], ["frame", "frame"], ["other", "note"], [
    "group",
    "group",
  ]]);
  const source = (ids: string[]) => ({ query: () => new Set(ids) });
  const kindOf = (id: string) => kinds.get(id);
  const pill = { x: 0, y: 0, w: 10, h: 10 };
  assertEquals(bodyUnder(source(["self", "frame", "group"]), kindOf, "self", pill), false);
  assertEquals(bodyUnder(source(["self", "other"]), kindOf, "self", pill), true);
  assertEquals(bodyUnder(source(["missing"]), kindOf, "self", pill), false);
  assertEquals(bodyUnder(source([]), kindOf, "self", pill), false);
});
