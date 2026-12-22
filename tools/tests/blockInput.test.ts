import { assertEquals, assertStringIncludes } from "@std/assert";
import { findBlockInput, isBlockModule } from "../blockInput.ts";

const VIEW = "packages/plugin-stickies/src/stickyView.ts";

Deno.test("block input: a kind's view that handles a press or a key itself is refused", () => {
  const source = [
    'export const STICKY_VIEW: BlockKindView<"sticky"> = Object.freeze({',
    "  Body: () => <div onPointerDown={start} onKeyDown={key} />,",
    '  mount() { globalThis.addEventListener("dblclick", open); },',
    "  menu: () => <div onContextMenu={menu} onDoubleClickCapture={open} />,",
    "});",
  ].join("\n");
  const findings = findBlockInput(VIEW, source);
  assertEquals(findings.map((finding) => finding.line), [2, 3, 4]);
  assertStringIncludes(findings[0]?.message ?? "", "onPointerDown");
  assertStringIncludes(findings[0]?.message ?? "", "ADR-0417");
});

Deno.test("block input: comments and other files are passed over", () => {
  const commented = [
    "// onPointerDown is the shared model's, never this view's.",
    "/**",
    " * Nor is onKeyDown.",
    " */",
    'export const STICKY_DRAWING: BlockDrawing = Object.freeze({ kind: "sticky" }); // onKeyDown',
  ].join("\n");
  assertEquals(findBlockInput(VIEW, commented), []);
  // A handler's name in a string is refused too: the safe side.
  assertEquals(findBlockInput(VIEW, `${commented}\nconst words = "onKeyDown";`).length, 1);
  // A plugin's panel and a core package are not block modules.
  const panel = "export const Panel = () => <div onKeyDown={key} />;";
  assertEquals(findBlockInput("packages/plugin-layers/src/layersPanel.tsx", panel), []);
  assertEquals(findBlockInput("packages/app/src/blocks/note/view.ts", panel), []);
  // A card is a block module by its name alone.
  assertEquals(findBlockInput("packages/plugin-shapes/src/shapeCard.tsx", panel).length, 1);
});

Deno.test("block input: hostile paths and look-alike names never widen or dodge the rule", () => {
  assertEquals(isBlockModule("packages/plugin-x/../app/src/a.ts", ["BlockKindView<"]), false);
  assertEquals(isBlockModule("packages/plugin-stickies/tests/a.ts", ["BlockKindView<"]), false);
  assertEquals(isBlockModule("packages/plugin-stickies/src/a.ts", ["BlockKindVіew<"]), false);
  // A handler spelled with a look-alike letter is no handler React or the DOM would call.
  const source = 'const v: BlockKindView<"sticky"> = { Body: () => <i onKeyDоwn={k} /> };';
  assertEquals(findBlockInput(VIEW, source), []);
  assertEquals(findBlockInput(VIEW, ""), []);
});
