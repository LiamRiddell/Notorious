/**
 * @module
 * Tests of the sticky's own bar items (#116, #43): the shape menu names the shape every selected
 * sticky has, Mixed over both; the size menu names the letter every selected sticky is, and none
 * when they differ or one was resized by hand; each choice is one call naming every sticky. Show
 * author (#206) reads on, off or mixed and runs `board.block.style` for every sticky as one call.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import { STICKIES_MODEL } from "../model.ts";
import {
  STICKY_AUTHOR_SECTION,
  STICKY_FONT_STYLE_SECTION,
  STICKY_SHAPE_CHOICES,
  STICKY_SIZE_CHOICES,
  stickyAuthorState,
  stickyHandwrittenState,
  stickyShapeState,
  stickySizeState,
} from "../src/stickyToolbar.ts";

// The toolbar reads each block's style through its kind's definition, as the page does once the
// app joins the sticky's (ADR-0368).
joinModelParts([STICKIES_MODEL]);

/**
 * A sticky with its defaults filled in.
 */
function sticky(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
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

Deno.test("sticky bar: the shape every sticky has, Mixed over both", () => {
  const square = sticky("a", { style: { stickyShape: "square" } });
  const rectangle = sticky("b", { w: 300, style: { stickyShape: "rectangle" } });
  assertEquals(stickyShapeState({ blocks: [square] }), "square");
  assertEquals(stickyShapeState({ blocks: [square, rectangle] }), "mixed");
  assertEquals(stickyShapeState({ blocks: [] }), undefined);
});

Deno.test("sticky bar: the size letter, none when they differ or one was resized by hand", () => {
  const small = sticky("a");
  const medium = sticky("b", { w: 300, h: 300 });
  const wideLarge = sticky("c", { w: 600, h: 400, style: { stickyShape: "rectangle" } });
  assertEquals(stickySizeState({ blocks: [small] }), "S");
  assertEquals(stickySizeState({ blocks: [medium, sticky("d", { w: 300, h: 300 })] }), "M");
  assertEquals(stickySizeState({ blocks: [wideLarge] }), "L");
  assertEquals(stickySizeState({ blocks: [small, medium] }), undefined, "mixed shows none");
  assertEquals(stickySizeState({ blocks: [sticky("e", { w: 220 })] }), undefined, "by hand");
  // A sticky storing no shape reads as the one its box is nearest.
  assertEquals(stickySizeState({ blocks: [sticky("f", { w: 450, h: 300 })] }), "M");
  assertEquals(stickySizeState({ blocks: [] }), undefined);
});

Deno.test("sticky bar: each choice is one call naming every selected sticky", () => {
  const blocks = [sticky("a"), sticky("b")];
  assertEquals(STICKY_SIZE_CHOICES.map((choice) => choice.id), ["S", "M", "L"]);
  const medium = STICKY_SIZE_CHOICES.find((choice) => choice.id === "M");
  assertEquals(medium?.inputs({ blocks }), [{ ids: ["a", "b"], size: "M" }]);
  assertEquals(medium?.command, "board.sticky.size");
  const rectangle = STICKY_SHAPE_CHOICES.find((choice) => choice.id === "rectangle");
  assertEquals(rectangle?.inputs({ blocks }), [{ ids: ["a", "b"], shape: "rectangle" }]);
  assertEquals(medium?.inputs({ blocks: [] }), []);
});

Deno.test("sticky bar: Show author is on, off or mixed, and nothing for no sticky", () => {
  const shown = sticky("a", { style: { showAuthor: true } });
  const hidden = sticky("b", { style: { showAuthor: false } });
  const unset = sticky("c");
  assertEquals(stickyAuthorState({ blocks: [shown] }), true);
  assertEquals(
    stickyAuthorState({ blocks: [shown, sticky("d", { style: { showAuthor: true } })] }),
    true,
  );
  assertEquals(stickyAuthorState({ blocks: [hidden] }), false);
  assertEquals(stickyAuthorState({ blocks: [unset] }), false, "off by default");
  assertEquals(stickyAuthorState({ blocks: [hidden, unset] }), false);
  assertEquals(stickyAuthorState({ blocks: [shown, hidden] }), "mixed");
  assertEquals(stickyAuthorState({ blocks: [shown, unset] }), "mixed");
  assertEquals(stickyAuthorState({ blocks: [] }), undefined);
});

Deno.test("sticky bar: the Show author toggle turns every sticky on, or off while all show it", () => {
  const control = STICKY_AUTHOR_SECTION.controls[0];
  assertEquals(control?.kind, "toggle");
  assertEquals(control?.label, "Show author");
  const action = control?.action;
  assert(action !== undefined && "command" in action);
  assertEquals(action.command, "board.block.style");
  const blocks = [sticky("a"), sticky("b")];
  assertEquals(action.inputs({ blocks }), [{ ids: ["a", "b"], patch: { showAuthor: true } }]);
  assertEquals(action.whenOn?.command, "board.block.style");
  assertEquals(action.whenOn?.inputs({ blocks }), [
    { ids: ["a", "b"], patch: { showAuthor: false } },
  ]);
  assertEquals(action.inputs({ blocks: [] }), []);
  assertEquals(control?.enabled({ blocks }), true);
});

Deno.test("sticky bar: Show author over 500 stickies is one call naming all of them", () => {
  const blocks = Array.from({ length: 500 }, (_, index) => sticky(`s${index}`));
  const action = STICKY_AUTHOR_SECTION.controls[0]?.action;
  assert(action !== undefined && "command" in action);
  const inputs = action.inputs({ blocks });
  assertEquals(inputs.length, 1, "one call, so one change and one undo step");
  const [call] = inputs;
  assert(typeof call === "object" && call !== null && "ids" in call && Array.isArray(call.ids));
  assertEquals(call.ids.length, 500);
});

Deno.test("sticky bar: Aa is on while the text is handwritten, off in any other face, mixed between", () => {
  const written = sticky("a", { style: { fontFamily: "caveat" } });
  const regular = sticky("b");
  const serif = sticky("c", { style: { fontFamily: "serif" } });
  assertEquals(stickyHandwrittenState({ blocks: [written] }), true);
  assertEquals(
    stickyHandwrittenState({ blocks: [written, sticky("d", { style: { fontFamily: "caveat" } })] }),
    true,
  );
  assertEquals(
    stickyHandwrittenState({ blocks: [regular] }),
    false,
    "the kind's own face is regular",
  );
  assertEquals(stickyHandwrittenState({ blocks: [serif] }), false, "a serif is not handwritten");
  assertEquals(stickyHandwrittenState({ blocks: [regular, serif] }), "mixed");
  assertEquals(stickyHandwrittenState({ blocks: [written, regular] }), "mixed");
  assertEquals(stickyHandwrittenState({ blocks: [] }), undefined);
  // A typeface a newer build wrote reads as the default, so it is not handwritten here.
  assertEquals(
    stickyHandwrittenState({
      blocks: [sticky("e", { style: JSON.parse('{"fontFamily":"from-the-future"}') })],
    }),
    false,
  );
});

Deno.test("sticky bar: Aa sets the handwritten face on every sticky, or resets it while all have it", () => {
  const control = STICKY_FONT_STYLE_SECTION.controls[0];
  assertEquals(control?.kind, "toggle");
  assertEquals(control?.label, "Font style");
  const action = control?.action;
  assert(action !== undefined && "command" in action);
  assertEquals(action.command, "board.block.style");
  const blocks = [sticky("a"), sticky("b")];
  assertEquals(action.inputs({ blocks }), [{ ids: ["a", "b"], patch: { fontFamily: "caveat" } }]);
  assertEquals(action.whenOn?.inputs({ blocks }), [{
    ids: ["a", "b"],
    patch: { fontFamily: null },
  }]);
  assertEquals(action.inputs({ blocks: [] }), []);
});
