/**
 * @module
 * The agent chat's streaming caret and thinking shimmer (kitChatStream.ts, agent chat step 9): both
 * breathe over one `duration-breath` from kit tokens only, both stand still under the motion
 * policy's mark and in forced colors, and the caret rests at `opacity-caret-rest`. Hostile path: no
 * value is written by hand, so retuning a token retunes every use.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { DURATION, KIT_AMENDMENTS_CSS, OPACITY, tokensCss } from "../module.ts";
import { CHAT_STREAM_CSS } from "../src/kitChatStream.ts";

Deno.test("the caret rests at its own opacity token, 0.35, and the breath is the repo's 1300 ms", () => {
  assertEquals(OPACITY["opacity-caret-rest"], 0.35);
  assertEquals(DURATION["duration-breath"], 1300);
  assertStringIncludes(tokensCss(), "--opacity-caret-rest: 0.35;");
  assertStringIncludes(CHAT_STREAM_CSS, "opacity: var(--opacity-caret-rest)");
});

Deno.test("the caret and the shimmer breathe over duration-breath and the kit's amendments carry them", () => {
  assertStringIncludes(
    CHAT_STREAM_CSS,
    "nui-caret-breath var(--duration-breath) var(--ease-breath) infinite",
  );
  assertStringIncludes(
    CHAT_STREAM_CSS,
    "nui-thinking-shimmer var(--duration-breath) var(--ease-constant) infinite",
  );
  assertStringIncludes(KIT_AMENDMENTS_CSS, CHAT_STREAM_CSS);
});

Deno.test("both stand still under reduced motion and read in forced colors", () => {
  assertStringIncludes(
    CHAT_STREAM_CSS,
    ":root[data-reduced-motion] :is(.nui-streaming-caret, .nui-thinking-shimmer) { animation: none; }",
  );
  assertStringIncludes(CHAT_STREAM_CSS, "@media (forced-colors: active)");
  assertStringIncludes(CHAT_STREAM_CSS, "color: CanvasText");
});

Deno.test("hostile: no color, size or time is written by hand: every value is a token or a keyword", () => {
  assertFalse(/#[0-9a-fA-F]{3,8}\b/.test(CHAT_STREAM_CSS));
  assertFalse(/\d+(\.\d+)?(px|ms|s)\b/.test(CHAT_STREAM_CSS.replaceAll("0s", "")));
  assertFalse(/rgba?\(/.test(CHAT_STREAM_CSS));
  for (const line of CHAT_STREAM_CSS.split("\n").filter((each) => each.includes(".nui-"))) {
    assert(line.trim().startsWith(":root") || line.trim().startsWith("  :root"), line);
  }
});
