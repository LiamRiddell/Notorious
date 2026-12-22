import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { OVERLAY_CSS } from "../overlay/styles.ts";
import {
  THREAD_COLORS,
  threadColorAttribute,
  threadColorRules,
  threadColorSlot,
} from "../overlay/threadColor.ts";

const TOKENS = await Deno.readTextFile(
  new URL("../../../packages/ui/tokens/tokens.css", import.meta.url),
);

/**
 * The value of a kit token in one theme, read from tokens.css (the block of that theme).
 */
function tokenValue(name: string, theme: "light" | "dark"): string {
  const start = theme === "light"
    ? TOKENS.indexOf(':root, [data-theme="light"]')
    : TOKENS.indexOf('[data-theme="dark"]');
  const block = TOKENS.slice(
    start,
    theme === "light" ? TOKENS.indexOf('[data-theme="dark"]') : undefined,
  );
  const found = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block);
  return found?.[1] ?? "";
}

function luminance(color: string): number {
  const channel = (offset: number) => {
    const value = parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(first: string, second: string): number {
  const [high, low] = [luminance(first), luminance(second)].sort((earlier, later) =>
    later - earlier
  );
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

Deno.test("thread color: every slot names kit tokens that exist in both themes", () => {
  assertEquals(THREAD_COLORS.length, 6);
  for (const entry of THREAD_COLORS) {
    for (const token of [entry.fill, entry.ink, entry.ring]) {
      for (const theme of ["light", "dark"] as const) {
        assert(tokenValue(token, theme) !== "", `${token} has a ${theme} value`);
      }
    }
  }
  assertEquals(new Set(THREAD_COLORS.map((entry) => entry.fill)).size, 6);
});

Deno.test("thread color: every number reads at 4.5 to 1 on its fill and every ring at 3 to 1 on the card, in both themes", () => {
  for (const theme of ["light", "dark"] as const) {
    const card = tokenValue("--card", theme);
    assert(card !== "", "the card color is read");
    for (const entry of THREAD_COLORS) {
      const ink = contrast(tokenValue(entry.ink, theme), tokenValue(entry.fill, theme));
      assert(ink >= 4.5, `${theme} slot ${entry.slot}: ink on fill is ${ink.toFixed(2)}`);
      const ring = contrast(tokenValue(entry.ring, theme), card);
      assert(ring >= 3, `${theme} slot ${entry.slot}: ring on card is ${ring.toFixed(2)}`);
    }
  }
});

Deno.test("thread color: neighbors differ, the palette wraps, and a number no thread has is the first slot", () => {
  for (let number = 1; number <= 12; number++) {
    assertNotEquals(threadColorSlot(number), threadColorSlot(number + 1));
  }
  assertEquals([1, 2, 3, 4, 5, 6, 7, 8].map(threadColorSlot), [1, 2, 3, 4, 5, 6, 1, 2]);
  for (const hostile of [0, -3, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 2]) {
    assertEquals(threadColorSlot(hostile), 1, String(hostile));
  }
  assertEquals(threadColorAttribute(3), "3");
  assertEquals(threadColorAttribute(Number.MAX_SAFE_INTEGER) !== "", true);
});

Deno.test("thread color: the style sheet sets both properties for every slot and uses them with the old look as fallback", () => {
  const rules = threadColorRules();
  for (const entry of THREAD_COLORS) {
    assert(rules.includes(`[data-thread-color="${entry.slot}"]`));
    assert(OVERLAY_CSS.includes(`--thread-color: var(${entry.ring})`));
  }
  assert(OVERLAY_CSS.includes("var(--thread-fill, var(--primary))"));
  assert(OVERLAY_CSS.includes("var(--thread-color, var(--card))"));
  assert(OVERLAY_CSS.includes("var(--thread-on-color, var(--primary-foreground))"));
  // No color of its own: every value is a token.
  assert(!/#[0-9a-fA-F]{3,8}\b/.test(rules));
});
