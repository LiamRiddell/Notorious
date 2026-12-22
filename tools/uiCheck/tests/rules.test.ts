/**
 * @module
 * Tests of the snapshot rules on snapshots made by hand: each rule fires on the defect it is for,
 * stays quiet on the good form beside it, and survives hostile records (prototype names as text,
 * oversized boxes, missing parents).
 */
import { assertEquals } from "@std/assert";
import { DEFAULT_CONFIGURATION } from "../core/config.ts";
import { TEXT_CLIPPED } from "../core/rules/textFit.ts";
import {
  CONTENT_CLIPPED,
  COVERED,
  OUTSIDE_WINDOW,
  TEXT_OVERLAPS,
} from "../core/rules/placement.ts";
import { DISABLED_WITHOUT_REASON, NO_NAME, TARGET_SIZE } from "../core/rules/controls.ts";
import { MISALIGNED, UNEVEN_GAPS } from "../core/rules/alignment.ts";
import { LOW_CONTRAST } from "../core/rules/contrast.ts";
import { checkMirroring } from "../core/rules/mirroring.ts";
import type { SnapshotRule } from "../core/rules/rule.ts";
import type { ElementRecord, PageSnapshot } from "../core/snapshot.ts";
import { elementOf, snapshotOf, TEST_PLACE } from "./snapshotFixtures.ts";

/**
 * The rule ids a rule reports on a snapshot.
 */
function rulesFound(rule: SnapshotRule, snapshot: PageSnapshot): string[] {
  return rule.check(snapshot, TEST_PLACE, DEFAULT_CONFIGURATION).map((finding) => finding.rule);
}

const clippingBox = elementOf(0, {
  rect: { x: 0, y: 0, w: 60, h: 20 },
  style: { overflowX: "hidden", overflowY: "hidden" },
});

/**
 * A text inside the clipping box, laid out `width` wide.
 */
function textOf(width: number, style: Record<string, string> = {}, fields = {}): ElementRecord {
  return elementOf(1, {
    parent: 0,
    ownText: "Place template",
    rect: { x: 0, y: 0, w: 60, h: 20 },
    textRect: { x: 0, y: 2, w: width, h: 16 },
    style,
    ...fields,
  });
}

Deno.test("text-clipped fires on text cut with no ellipsis and not on text that fits", () => {
  assertEquals(rulesFound(TEXT_CLIPPED, snapshotOf([clippingBox, textOf(90)])), ["text-clipped"]);
  assertEquals(rulesFound(TEXT_CLIPPED, snapshotOf([clippingBox, textOf(58)])), []);
});

Deno.test("an ellipsis with a tooltip passes, without one it is truncated", () => {
  const ellipsis = { textOverflow: "ellipsis" };
  assertEquals(
    rulesFound(TEXT_CLIPPED, snapshotOf([clippingBox, textOf(90, ellipsis, { hasTooltip: true })])),
    [],
  );
  assertEquals(rulesFound(TEXT_CLIPPED, snapshotOf([clippingBox, textOf(90, ellipsis)])), [
    "text-truncated",
  ]);
});

Deno.test("a control's own label is never shortened, tooltip or not", () => {
  const label = textOf(90, { textOverflow: "ellipsis" }, { hasTooltip: true, interactive: true });
  assertEquals(rulesFound(TEXT_CLIPPED, snapshotOf([clippingBox, label])), ["text-truncated"]);
});

Deno.test("text that spills out of a block box with nothing clipping it", () => {
  const spilled = elementOf(0, {
    ownText: "Supercalifragilistic",
    rect: { x: 0, y: 0, w: 6, h: 20 },
    textRect: { x: 0, y: 0, w: 120, h: 16 },
  });
  assertEquals(rulesFound(TEXT_CLIPPED, snapshotOf([spilled])), ["text-spills"]);
});

Deno.test("fields and scrolling boxes are not judged for fit", () => {
  const field = textOf(400, {}, { tag: "input" });
  const scroller = elementOf(0, { rect: clippingBox.rect, style: { overflowY: "auto" } });
  assertEquals(rulesFound(TEXT_CLIPPED, snapshotOf([clippingBox, field])), []);
  assertEquals(rulesFound(TEXT_CLIPPED, snapshotOf([scroller, textOf(90)])), []);
});

Deno.test("covered fires at two of five points and names what covers", () => {
  const button = elementOf(0, {
    interactive: true,
    role: "button",
    coveredShare: 0.6,
    coveredBy: "div.toast",
  });
  const findings = COVERED.check(snapshotOf([button]), TEST_PLACE, DEFAULT_CONFIGURATION);
  assertEquals(findings.map((finding) => finding.rule), ["covered"]);
  assertEquals(findings[0]?.message.includes("div.toast"), true);
  assertEquals(rulesFound(COVERED, snapshotOf([{ ...button, coveredShare: 0.2 }])), []);
  assertEquals(rulesFound(COVERED, snapshotOf([{ ...button, inert: true }])), []);
});

Deno.test("text-overlaps fires on two texts drawn over each other, not on a parent and child", () => {
  const first = elementOf(0, { ownText: "Budget", textRect: { x: 0, y: 0, w: 50, h: 16 } });
  const second = elementOf(1, { ownText: "Notes", textRect: { x: 10, y: 2, w: 50, h: 16 } });
  assertEquals(rulesFound(TEXT_OVERLAPS, snapshotOf([first, second])), ["text-overlaps"]);
  assertEquals(rulesFound(TEXT_OVERLAPS, snapshotOf([first, { ...second, parent: 0 }])), []);
  const apart = { ...second, textRect: { x: 80, y: 0, w: 50, h: 16 } };
  assertEquals(rulesFound(TEXT_OVERLAPS, snapshotOf([first, apart])), []);
});

Deno.test("content-clipped fires on a control half out of a hiding parent", () => {
  const panel = elementOf(0, {
    rect: { x: 0, y: 0, w: 100, h: 40 },
    style: { overflowX: "hidden" },
  });
  const control = elementOf(1, {
    parent: 0,
    interactive: true,
    rect: { x: 80, y: 8, w: 40, h: 24 },
  });
  assertEquals(rulesFound(CONTENT_CLIPPED, snapshotOf([panel, control])), ["content-clipped"]);
  const inside = { ...control, rect: { x: 50, y: 8, w: 40, h: 24 } };
  assertEquals(rulesFound(CONTENT_CLIPPED, snapshotOf([panel, inside])), []);
});

Deno.test("outside-window fires on a part across the edge and on a page wider than the window", () => {
  const across = elementOf(0, { interactive: true, rect: { x: 1180, y: 10, w: 60, h: 24 } });
  assertEquals(rulesFound(OUTSIDE_WINDOW, snapshotOf([across])), ["outside-window"]);
  // A control mostly off the window is caught whatever hit size the collector measured for it
  // (the hit size now counts points outside the window as hit).
  const mostly = elementOf(0, {
    interactive: true,
    rect: { x: 1150, y: 10, w: 200, h: 24 },
    hitWidth: 200,
    hitHeight: 24,
  });
  assertEquals(rulesFound(OUTSIDE_WINDOW, snapshotOf([mostly])), ["outside-window"]);
  const wide = snapshotOf([], {}, { documentSize: { w: 1400, h: 900 } });
  assertEquals(rulesFound(OUTSIDE_WINDOW, wide), ["page-scrolls-sideways"]);
  const below = elementOf(0, { interactive: true, rect: { x: 10, y: 880, w: 60, h: 40 } });
  const tall = snapshotOf([below], {}, { documentSize: { w: 1200, h: 2000 } });
  assertEquals(rulesFound(OUTSIDE_WINDOW, tall), []);
});

Deno.test("target-size fires under 24 unless spaced, and skips inline links", () => {
  const small = elementOf(0, {
    interactive: true,
    role: "button",
    name: "Close",
    rect: { x: 0, y: 0, w: 16, h: 16 },
  });
  const neighbor = elementOf(1, {
    interactive: true,
    role: "button",
    name: "Pin",
    rect: { x: 18, y: 0, w: 16, h: 16 },
  });
  assertEquals(rulesFound(TARGET_SIZE, snapshotOf([small, neighbor])), [
    "target-size",
    "target-size",
  ]);
  // Alone, the small control has the spacing WCAG 2.5.8 allows; with the exception off it does not.
  assertEquals(rulesFound(TARGET_SIZE, snapshotOf([small])), []);
  const strict = {
    ...DEFAULT_CONFIGURATION,
    rules: { "target-spacing-exception": "off" as const },
  };
  assertEquals(TARGET_SIZE.check(snapshotOf([small]), TEST_PLACE, strict).length, 1);
  // A link inside running text is exempt.
  const paragraph = elementOf(0, { ownText: "Read the" });
  const link = elementOf(1, {
    parent: 0,
    interactive: true,
    role: "link",
    rect: { x: 0, y: 0, w: 30, h: 16 },
    style: { display: "inline" },
  });
  assertEquals(TARGET_SIZE.check(snapshotOf([paragraph, link]), TEST_PLACE, strict).length, 0);
});

Deno.test("no-name and disabled rules", () => {
  const nameless = elementOf(0, { interactive: true, role: "button" });
  assertEquals(rulesFound(NO_NAME, snapshotOf([nameless])), ["no-name"]);
  assertEquals(rulesFound(NO_NAME, snapshotOf([{ ...nameless, name: "__proto__" }])), []);
  const disabled = { ...nameless, name: "Export", disabled: "native" as const };
  assertEquals(rulesFound(DISABLED_WITHOUT_REASON, snapshotOf([disabled])), [
    "native-disabled",
    "disabled-without-reason",
  ]);
  const explained = { ...disabled, disabled: "aria" as const, hasTooltip: true };
  assertEquals(rulesFound(DISABLED_WITHOUT_REASON, snapshotOf([explained])), []);
});

Deno.test("misaligned fires on a near miss from a shared edge, not on an indent", () => {
  const rows = [0, 1, 2].map((index) =>
    elementOf(index, { ownText: `Row ${index}`, rect: { x: 16, y: index * 24, w: 100, h: 20 } })
  );
  const off = elementOf(3, { ownText: "Off", rect: { x: 18, y: 72, w: 100, h: 20 } });
  assertEquals(rulesFound(MISALIGNED, snapshotOf([...rows, off])), ["misaligned"]);
  const indent = { ...off, rect: { x: 32, y: 72, w: 100, h: 20 } };
  assertEquals(rulesFound(MISALIGNED, snapshotOf([...rows, indent])), []);
});

Deno.test("misaligned and text-overlaps leave out a transient menu a story opens (#3504)", () => {
  const rows = [0, 1, 2].map((index) =>
    elementOf(index, { ownText: `Row ${index}`, rect: { x: 320, y: index * 24, w: 100, h: 20 } })
  );
  // The open menu's rows stand 3 px from the page's edge by where the opener put them.
  const menu = [3, 4, 5].map((index) =>
    elementOf(index, {
      ownText: `Item ${index}`,
      transient: true,
      rect: { x: 317, y: (index - 3) * 24, w: 100, h: 20 },
    })
  );
  assertEquals(rulesFound(MISALIGNED, snapshotOf([...rows, ...menu])), []);
  const drawn = menu.map((item) => ({ ...item, transient: false }));
  assertEquals(rulesFound(MISALIGNED, snapshotOf([...rows, ...drawn])).length > 0, true);
  // A menu over the page's texts is allowed to lie over them; the same texts, drawn in the page,
  // overlap.
  const under = elementOf(6, {
    ownText: "Count",
    rect: { x: 330, y: 0, w: 40, h: 20 },
    textRect: { x: 330, y: 0, w: 40, h: 20 },
  });
  const over = (transient: boolean) =>
    elementOf(7, {
      ownText: "Delete",
      transient,
      rect: { x: 320, y: 0, w: 80, h: 20 },
      textRect: { x: 320, y: 0, w: 80, h: 20 },
    });
  assertEquals(rulesFound(TEXT_OVERLAPS, snapshotOf([under, over(true)])), []);
  assertEquals(rulesFound(TEXT_OVERLAPS, snapshotOf([under, over(false)])), ["text-overlaps"]);
  // Two texts inside the same menu are still held apart.
  const inside = (index: number, x: number) =>
    elementOf(index, {
      ownText: `Item ${index}`,
      transient: true,
      rect: { x, y: 0, w: 80, h: 20 },
      textRect: { x, y: 0, w: 80, h: 20 },
    });
  assertEquals(rulesFound(TEXT_OVERLAPS, snapshotOf([inside(8, 320), inside(9, 340)])), [
    "text-overlaps",
  ]);
  assertEquals(rulesFound(TEXT_OVERLAPS, snapshotOf([inside(8, 320), inside(9, 410)])), []);
});

Deno.test("uneven-gaps fires on 8, 10, 8 and not on 8, 8, 8 or 8, 16, 8", () => {
  const stack = (gaps: readonly number[]) => {
    const parts: ElementRecord[] = [elementOf(0, { rect: { x: 0, y: 0, w: 200, h: 400 } })];
    let y = 0;
    for (let i = 0; i <= gaps.length; i++) {
      parts.push(elementOf(i + 1, { parent: 0, rect: { x: 0, y, w: 200, h: 20 } }));
      y += 20 + (gaps[i] ?? 0);
    }
    return snapshotOf(parts);
  };
  assertEquals(rulesFound(UNEVEN_GAPS, stack([8, 10, 8])), ["uneven-gaps"]);
  assertEquals(rulesFound(UNEVEN_GAPS, stack([8, 8, 8])), []);
  assertEquals(rulesFound(UNEVEN_GAPS, stack([8, 16, 8])), []);
});

Deno.test("low-contrast fires on pale text, passes dark text and skips unknown grounds", () => {
  const ground = elementOf(0, { style: { backgroundColor: "rgb(255, 255, 255)" } });
  const pale = elementOf(1, {
    parent: 0,
    ownText: "Hint",
    style: { color: "rgb(200, 200, 200)", fontSize: "13px" },
  });
  assertEquals(rulesFound(LOW_CONTRAST, snapshotOf([ground, pale])), ["low-contrast"]);
  const dark = { ...pale, style: { ...pale.style, color: "rgb(30, 30, 30)" } };
  assertEquals(rulesFound(LOW_CONTRAST, snapshotOf([ground, dark])), []);
  const picture = { ...ground, style: { ...ground.style, backgroundImage: "url(a.png)" } };
  assertEquals(rulesFound(LOW_CONTRAST, snapshotOf([picture, pale])), []);
});

Deno.test("not-mirrored fires on a row that keeps its order right to left", () => {
  const row = (xs: readonly number[], direction = "ltr") => [
    elementOf(0, { path: "div.row", rect: { x: 0, y: 0, w: 300, h: 40 }, style: { direction } }),
    ...xs.map((x, i) =>
      elementOf(i + 1, {
        parent: 0,
        path: `div.row > button:nth-of-type(${i + 1})`,
        rect: { x, y: 8, w: 60, h: 24 },
        style: { direction },
      })
    ),
  ];
  const leftToRight = snapshotOf(row([0, 100, 200]));
  const kept = snapshotOf(row([0, 100, 200], "rtl"), {}, { direction: "rtl" });
  const flipped = snapshotOf(row([200, 100, 0], "rtl"), {}, { direction: "rtl" });
  const found = (mirrored: PageSnapshot) =>
    checkMirroring(leftToRight, mirrored, TEST_PLACE).map((finding) => finding.rule);
  assertEquals(found(kept), ["not-mirrored"]);
  assertEquals(found(flipped), []);
  assertEquals(found(snapshotOf(row([0, 100, 200]))), []);
});

Deno.test("rules survive a record whose parent index points nowhere", () => {
  const orphan = elementOf(0, {
    parent: 99,
    ownText: "constructor",
    textRect: { x: 0, y: 0, w: 10, h: 10 },
  });
  for (const rule of [TEXT_CLIPPED, CONTENT_CLIPPED, LOW_CONTRAST, MISALIGNED]) {
    rule.check(snapshotOf([orphan]), TEST_PLACE, DEFAULT_CONFIGURATION);
  }
});
