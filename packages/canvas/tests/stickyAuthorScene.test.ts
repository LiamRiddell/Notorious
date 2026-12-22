/**
 * @module
 * A sticky's author line in the scene (#206, ADR-0185): a change of who last changed a sticky is a
 * change of its drawing, so its sprite is drawn again, and a style that only turns the author on is
 * kept as a style of its own. The sticky's drawing is the stickies plugin's, joined here as the
 * page's composition joins it (`#sticky-drawing`, #1544); its own tests are the plugin's.
 */
import "#sticky-drawing";
import { assert, assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import { sameDrawing, type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { StyleInterner } from "../src/styleInterning.ts";

/**
 * A sticky with `fields` over its defaults.
 */
function sticky(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "s",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "Ship the rail pass",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

const ANA = { kind: "person", name: "Ana" } as const;

Deno.test("sticky author line: a change of author is a change of drawing", () => {
  const results: never[] = [];
  const same = (one: SceneBlock, other: SceneBlock) =>
    sameDrawing(
      { block: one, results, theme: FALLBACK_THEME, showText: true },
      { block: other, results, theme: FALLBACK_THEME, showText: true },
    );
  const style = { showAuthor: true } as const;
  assert(same(sticky({ author: ANA, style }), sticky({ author: { ...ANA }, style })));
  assertEquals(
    same(sticky({ author: ANA, style }), sticky({ author: { kind: "agent", name: "Ana" }, style })),
    false,
  );
  assertEquals(same(sticky({ author: ANA, style }), sticky({ style })), false);
});

Deno.test("sticky author line: the scene keeps a style that only turns the author on", () => {
  const interner = new StyleInterner();
  const on = interner.intern({ showAuthor: true });
  assert(on !== NO_STYLE, "a boolean field is a style, not nothing");
  assertEquals(on.showAuthor, true);
  assert(interner.intern({ showAuthor: true }) === on, "equal styles share one object");
  assert(interner.intern({ showAuthor: false }) !== on, "off is not on");
  assert(interner.intern({}) === NO_STYLE);
});
