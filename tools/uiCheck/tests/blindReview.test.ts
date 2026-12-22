/**
 * @module
 * Tests of what the blind design review taught the rules: a name cut to a few letters is a defect
 * even with a tooltip, a clamp on a text that may not wrap cuts it mid-word, and a control that
 * cannot be used must look it.
 */
import { assertEquals } from "@std/assert";
import { DEFAULT_CONFIGURATION } from "../core/config.ts";
import { shownShare, TEXT_CLIPPED } from "../core/rules/textFit.ts";
import { DISABLED_LOOKS_ENABLED, lookOf } from "../core/rules/controls.ts";
import type { SnapshotRule } from "../core/rules/rule.ts";
import type { PageSnapshot } from "../core/snapshot.ts";
import { unavailable } from "../workbench/layout.tsx";
import { elementOf, snapshotOf, TEST_PLACE } from "./snapshotFixtures.ts";

/**
 * The rule ids a rule reports on a snapshot.
 */
function found(rule: SnapshotRule, snapshot: PageSnapshot): string[] {
  return rule.check(snapshot, TEST_PLACE, DEFAULT_CONFIGURATION).map((finding) => finding.rule);
}

/**
 * A one line name with an ellipsis and a tooltip, laid out `textWidth` wide in a 100 pixel box.
 */
function truncatedName(textWidth: number) {
  return elementOf(0, {
    ownText: "Weekly planning board for the design and research teams",
    hasTooltip: true,
    rect: { x: 0, y: 0, w: 100, h: 18 },
    textRect: { x: 0, y: 0, w: textWidth, h: 18 },
    style: { overflowX: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  });
}

Deno.test("shownShare is the part of the laid out text inside the box", () => {
  assertEquals(shownShare(truncatedName(400)), 0.25);
  assertEquals(shownShare(truncatedName(100)), 1);
  assertEquals(shownShare(elementOf(1, { ownText: "No text box" })), 1);
  assertEquals(shownShare(truncatedName(0)), 1);
});

Deno.test("a name cut to a quarter is a defect even with a tooltip; one cut a little is not", () => {
  assertEquals(found(TEXT_CLIPPED, snapshotOf([truncatedName(400)])), ["text-truncated"]);
  assertEquals(found(TEXT_CLIPPED, snapshotOf([truncatedName(150)])), []);
});

Deno.test("a clamp on a text that may not wrap is a cut, not a clamp", () => {
  const clampedOneLine = elementOf(0, {
    ownText: "Can we move the budget review to Thursday afternoon",
    hasTooltip: true,
    rect: { x: 0, y: 0, w: 100, h: 36 },
    textRect: { x: 0, y: 0, w: 120, h: 18 },
    style: { overflowX: "hidden", overflowY: "hidden", webkitLineClamp: "2", whiteSpace: "nowrap" },
  });
  assertEquals(found(TEXT_CLIPPED, snapshotOf([clampedOneLine])), ["text-clipped"]);
  const wrapping = { ...clampedOneLine, style: { ...clampedOneLine.style, whiteSpace: "normal" } };
  assertEquals(found(TEXT_CLIPPED, snapshotOf([wrapping])), []);
});

Deno.test("disabled-looks-enabled fires on an undimmed unavailable control only", () => {
  const button = (index: number, fields: Parameters<typeof elementOf>[1]) =>
    elementOf(index, {
      interactive: true,
      role: "button",
      name: `Button ${index}`,
      rect: { x: index * 40, y: 0, w: 32, h: 32 },
      ...fields,
    });
  const enabled = button(0, {});
  const undimmed = button(1, { disabled: "aria" });
  const dimmed = button(2, { disabled: "aria", style: { opacity: "0.45" } });
  assertEquals(found(DISABLED_LOOKS_ENABLED, snapshotOf([enabled, undimmed])), [
    "disabled-looks-enabled",
  ]);
  assertEquals(found(DISABLED_LOOKS_ENABLED, snapshotOf([enabled, dimmed])), []);
  // With no enabled control of its role to compare with, nothing is claimed.
  assertEquals(found(DISABLED_LOOKS_ENABLED, snapshotOf([undimmed])), []);
  // A different role is not a comparison.
  assertEquals(
    found(DISABLED_LOOKS_ENABLED, snapshotOf([{ ...enabled, role: "tab" }, undimmed])),
    [],
  );
  assertEquals(lookOf(enabled), lookOf(undimmed));
});

Deno.test("unavailable keeps focus, says why and dims by the token", () => {
  const props = unavailable("Already at the most zoom");
  assertEquals(props["aria-disabled"], "true");
  assertEquals(props["data-tip-note"], "Already at the most zoom");
  assertEquals(props.style.opacity, "var(--opacity-disabled)");
  assertEquals(unavailable("")["data-tip-note"], "");
});
