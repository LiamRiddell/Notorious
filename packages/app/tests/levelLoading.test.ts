/**
 * @module
 * Tests for `holdLevelLoading` (../src/levelLoading.ts, #3372): the zoom level's button is named
 * as loading, disabled and without a percent in its tooltip while its number is a skeleton, and
 * everything is put back after.
 */
import { assertEquals } from "@std/assert";
import { holdLevelLoading, type LevelElement } from "../src/levelLoading.ts";

/**
 * A plain element with attributes and parts.
 */
function element(attributes: Record<string, string>, parts: LevelElement[] = []): LevelElement {
  const own = new Map(Object.entries(attributes));
  return {
    getAttribute: (name) => own.get(name) ?? null,
    setAttribute: (name, value) => void own.set(name, value),
    removeAttribute: (name) => void own.delete(name),
    querySelectorAll: () => parts.filter((part) => part.getAttribute("title") !== null),
  };
}

Deno.test("level loading: named as loading, disabled, tooltip percent gone, then restored", () => {
  const label = element({ title: "100%" });
  const button = element({ "aria-label": "100%", title: "100%" }, [label]);
  const restore = holdLevelLoading(button, "Zoom level loading");
  assertEquals(button.getAttribute("aria-label"), "Zoom level loading");
  assertEquals(button.getAttribute("aria-disabled"), "true");
  assertEquals(button.getAttribute("title"), null);
  assertEquals(label.getAttribute("title"), null);
  restore();
  assertEquals(button.getAttribute("aria-label"), "100%");
  assertEquals(button.getAttribute("aria-disabled"), null);
  assertEquals(button.getAttribute("title"), "100%");
  assertEquals(label.getAttribute("title"), "100%");
});

Deno.test("level loading: a button with nothing to take away is named and restored to nothing", () => {
  const button = element({});
  const restore = holdLevelLoading(button, "Zoom level loading");
  assertEquals(button.getAttribute("aria-label"), "Zoom level loading");
  restore();
  assertEquals(button.getAttribute("aria-label"), null);
  assertEquals(button.getAttribute("aria-disabled"), null);
});

Deno.test("level loading: a hostile label is set as text, never read as markup, and restore twice is safe", () => {
  const button = element({ "aria-label": "33%" });
  const restore = holdLevelLoading(button, '<img src=x onerror="1"> "quote"');
  assertEquals(button.getAttribute("aria-label"), '<img src=x onerror="1"> "quote"');
  restore();
  restore();
  assertEquals(button.getAttribute("aria-label"), "33%");
});
