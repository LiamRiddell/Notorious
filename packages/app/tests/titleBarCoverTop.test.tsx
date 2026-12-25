/**
 * @module
 * Where a surface that covers the window starts (ADR-0690, #4176): the page property the title bar
 * sets to where it ends, and takes away when it goes. That the property follows the bar as it is
 * drawn is checked in a browser (`dialogScrimBox.stories.tsx`), where there is a layout to follow.
 */
import { assertEquals } from "@std/assert";
import { COVER_TOP_PROPERTY, holdCoverTop } from "../src/titleBar.tsx";

/**
 * A stand-in page root that records the properties set on it.
 */
function standIn(): {
  readonly style: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty">;
  readonly held: Map<string, string>;
} {
  const held = new Map<string, string>();
  return {
    held,
    style: {
      setProperty: (name: string, value: string) => void held.set(name, value),
      removeProperty: (name: string) => {
        const was = held.get(name) ?? "";
        held.delete(name);
        return was;
      },
    },
  };
}

Deno.test("cover top: the bar's end is held in pixels and taken away", () => {
  const root = standIn();
  const release = holdCoverTop(root, 40);
  assertEquals([...root.held], [[COVER_TOP_PROPERTY, "40px"]]);
  release();
  assertEquals(root.held.size, 0);
  // Released twice, it changes nothing.
  release();
  assertEquals(root.held.size, 0);
});

Deno.test("cover top: a bar at the window's top and a part of a pixel are held as they are", () => {
  for (const [bottom, held] of [[0, "0px"], [35.5, "35.5px"]] as const) {
    const root = standIn();
    holdCoverTop(root, bottom);
    assertEquals(root.held.get(COVER_TOP_PROPERTY), held);
  }
});

Deno.test("cover top: a later end takes the earlier one's place", () => {
  const root = standIn();
  const release = holdCoverTop(root, 40);
  holdCoverTop(root, 36);
  assertEquals(root.held.get(COVER_TOP_PROPERTY), "36px");
  release();
  assertEquals(root.held.size, 0);
});

Deno.test("cover top: a hostile end sets nothing, and its release is safe", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
    const root = standIn();
    const release = holdCoverTop(root, bad);
    assertEquals(root.held.size, 0, String(bad));
    release();
    assertEquals(root.held.size, 0, String(bad));
  }
});
