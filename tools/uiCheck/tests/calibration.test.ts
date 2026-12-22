/**
 * @module
 * Tests of what the false positive survey taught the rules: the design system's own parts and a
 * board's world are left out, a focus ring built from several tokens is accepted, a row's texts may
 * truncate, a clamp set on the holder counts, a control with no surface is aligned by its text, and
 * an invisible hit area counts toward the target size.
 */
import { assert, assertEquals } from "@std/assert";
import { type CheckConfiguration, DEFAULT_CONFIGURATION } from "../core/config.ts";
import { TOKEN_VALUES, valueMatches } from "../core/rules/tokenValues.ts";
import { isClamped, isControlLabel, TEXT_CLIPPED } from "../core/rules/textFit.ts";
import { hasSurface } from "../core/rules/alignment.ts";
import { DISABLED_LOOKS_ENABLED, namesReason, TARGET_SIZE } from "../core/rules/controls.ts";
import {
  drawnLookOfElement,
  hitSizeOfElement,
  labeledBox,
  nameOfElement,
} from "../core/collector.ts";
import { COVERED } from "../core/rules/placement.ts";
import type { SnapshotRule } from "../core/rules/rule.ts";
import { inKitPart } from "../core/engine.ts";
import { KIT_PART_PREFIX } from "../core/findings.ts";
import { applySeverities } from "../core/rules/ruleSet.ts";
import type { PageSnapshot } from "../core/snapshot.ts";
import { elementOf, snapshotOf, TEST_PLACE } from "./snapshotFixtures.ts";

const SPACING = {
  spacing: [{ name: "--space-2", value: "8px" }, { name: "--space-3", value: "12px" }],
};

/**
 * The rule ids a rule reports on a snapshot under a configuration.
 */
function found(
  rule: SnapshotRule,
  snapshot: PageSnapshot,
  configuration: CheckConfiguration = DEFAULT_CONFIGURATION,
): string[] {
  return rule.check(snapshot, TEST_PLACE, configuration).map((finding) => finding.rule);
}

Deno.test("token checks leave out the design system's own parts and judge what a surface adds", () => {
  const added = elementOf(0, { style: { paddingLeft: "10px" } });
  assertEquals(found(TOKEN_VALUES, snapshotOf([added], SPACING)), ["token-spacing"]);
  assertEquals(found(TOKEN_VALUES, snapshotOf([{ ...added, trusted: true }], SPACING)), []);
  assertEquals(
    found(
      TOKEN_VALUES,
      snapshotOf([{ ...added, style: { ...added.style, paddingLeft: "12px" } }], SPACING),
    ),
    [],
  );
});

Deno.test("an allowed pattern accepts a value built from several tokens and nothing else", () => {
  const check = {
    rule: "token-shadow",
    properties: ["boxShadow"],
    groups: ["shadow"],
    allowed: ["none"],
    allowedPatterns: [String.raw`^rgba?\([^)]*\) 0px 0px 0px 2px, rgba?\([^)]*\) 0px 0px 0px 4px$`],
    kind: "shadow" as const,
  };
  const ring = "rgb(255, 255, 255) 0px 0px 0px 2px, rgb(11, 132, 221) 0px 0px 0px 4px";
  assert(valueMatches(ring, check, []));
  assert(!valueMatches("rgba(0, 0, 0, 0.1) 0px 4px 6px -1px", check, []));
  // A ring caught growing in is not the token's value.
  assert(
    !valueMatches(
      "rgba(255, 255, 255, 0.31) 0px 0px 0px 0.62px, rgb(11, 132, 221) 0px 0px 0px 1.2px",
      check,
      [],
    ),
  );
});

Deno.test("elements inside left out content are not reported", () => {
  const covered = elementOf(0, { ownText: "Plan", coveredShare: 1, coveredBy: "div" });
  assertEquals(found(COVERED, snapshotOf([covered])), ["covered"]);
  assertEquals(found(COVERED, snapshotOf([{ ...covered, ignored: true }])), []);
});

Deno.test("a control's only text is its label; a row's several texts are not", () => {
  const button = elementOf(0, { interactive: true, ownText: "Place" });
  assert(isControlLabel(snapshotOf([button]), button));
  const row = elementOf(0, { interactive: true });
  const name = elementOf(1, { parent: 0, ownText: "Bartholomew" });
  const line = elementOf(2, { parent: 0, ownText: "Could we revisit" });
  const snapshot = snapshotOf([row, name, line]);
  assert(!isControlLabel(snapshot, name));
  const loose = elementOf(0, { ownText: "Notes" });
  assert(!isControlLabel(snapshotOf([loose]), loose));
});

Deno.test("a clamp on the holder counts, and a clamped row text with a tooltip passes", () => {
  const holder = elementOf(0, {
    rect: { x: 0, y: 0, w: 200, h: 32 },
    style: { webkitLineClamp: "2", overflowX: "hidden", overflowY: "hidden" },
  });
  const words = elementOf(1, {
    parent: 0,
    ownText: "Could we revisit the whole arrangement",
    rect: { x: 0, y: 0, w: 200, h: 32 },
    textRect: { x: 0, y: 0, w: 200, h: 48 },
    hasTooltip: true,
  });
  const snapshot = snapshotOf([holder, words]);
  assert(isClamped(snapshot, words));
  assertEquals(found(TEXT_CLIPPED, snapshot), []);
  assert(!isClamped(snapshotOf([elementOf(0)]), elementOf(0)));
});

Deno.test("a surface is a fill, a border or a shadow", () => {
  assert(!hasSurface(elementOf(0)));
  assert(hasSurface(elementOf(0, { style: { backgroundColor: "rgb(240, 240, 240)" } })));
  assert(hasSurface(elementOf(0, { style: { borderTopWidth: "1px" } })));
  assert(hasSurface(elementOf(0, { style: { boxShadow: "rgb(0, 0, 0) 0px 1px 2px 0px" } })));
  assert(!hasSurface(elementOf(0, { style: { boxShadow: "none", borderTopWidth: "0px" } })));
});

Deno.test("target-size counts an invisible hit area and still refuses a small one", () => {
  const strict = {
    ...DEFAULT_CONFIGURATION,
    rules: { "target-spacing-exception": "off" as const },
  };
  const box = elementOf(0, { interactive: true, rect: { x: 0, y: 0, w: 18, h: 18 } });
  assertEquals(found(TARGET_SIZE, snapshotOf([box]), strict), ["target-size"]);
  assertEquals(
    found(TARGET_SIZE, snapshotOf([{ ...box, hitWidth: 24, hitHeight: 24 }]), strict),
    [],
  );
  assertEquals(found(TARGET_SIZE, snapshotOf([{ ...box, hitWidth: 24, hitHeight: 18 }]), strict), [
    "target-size",
  ]);
});

Deno.test("a disabled control's name may itself say why", () => {
  const words = DEFAULT_CONFIGURATION.reasonWords;
  assert(namesReason("Nothing to undo", words));
  assert(namesReason("Zoom in. Already at the most zoom", words));
  assert(namesReason("Can't export yet", words));
  assert(!namesReason("Reply", words));
  assert(!namesReason("Notes", words));
  assert(!namesReason("", words));
});

Deno.test("covered leaves out a surface larger than a quarter of the window", () => {
  const board = elementOf(0, {
    interactive: true,
    rect: { x: 0, y: 0, w: 1200, h: 900 },
    coveredShare: 0.4,
    coveredBy: "section",
  });
  assertEquals(found(COVERED, snapshotOf([board])), []);
});

Deno.test("a probe's finding on a kit part is a warning that names the kit", () => {
  const button = elementOf(0, { interactive: true, trusted: true, path: "button.nui-button" });
  const plain = elementOf(1, { interactive: true, path: "button.own" });
  const snapshot = snapshotOf([button, plain]);
  const finding = {
    rule: "hover-state-missing",
    category: "state" as const,
    severity: "error" as const,
    path: "button.nui-button",
    message: "looks the same",
    hint: "",
    variant: "light",
    target: "test",
  };
  const kit = inKitPart(finding, snapshot);
  assertEquals(kit.severity, "warning");
  assert(kit.message.startsWith(KIT_PART_PREFIX));
  assertEquals(inKitPart({ ...finding, path: "button.own" }, snapshot).severity, "error");
  const strict = { ...DEFAULT_CONFIGURATION, rules: { "hover-state-missing": "error" as const } };
  assertEquals(applySeverities([kit], strict)[0]?.severity, "warning");
  assertEquals(
    applySeverities([finding], { ...strict, rules: { "hover-state-missing": "off" } }),
    [],
  );
});

Deno.test("disabled-looks-enabled reads the look of what the control holds (#3229)", () => {
  const button = (index: number, fields: Parameters<typeof elementOf>[1]) =>
    elementOf(index, {
      interactive: true,
      role: "button",
      name: `Button ${index}`,
      rect: { x: index * 100, y: 0, w: 32, h: 32 },
      ...fields,
    });
  const icon = (index: number, parent: number, opacity: string) =>
    elementOf(index, { parent, style: { opacity } });
  const enabled = button(0, {});
  const enabledIcon = icon(1, 0, "1");
  const unavailable = button(2, { disabled: "aria" });
  // The kit dims the icon inside the button, not the button: that is a disabled look.
  const dimmedInside = snapshotOf([enabled, enabledIcon, unavailable, icon(3, 2, "0.45")]);
  assertEquals(found(DISABLED_LOOKS_ENABLED, dimmedInside), []);
  // Nothing dimmed anywhere is still the false cue the rule exists for.
  const nothingDimmed = snapshotOf([enabled, enabledIcon, unavailable, icon(3, 2, "1")]);
  assertEquals(found(DISABLED_LOOKS_ENABLED, nothingDimmed), ["disabled-looks-enabled"]);
  // An enabled control that is dimmed inside in the same way is no cue either.
  const bothDimmed = snapshotOf([enabled, icon(1, 0, "0.45"), unavailable, icon(3, 2, "0.45")]);
  assertEquals(found(DISABLED_LOOKS_ENABLED, bothDimmed), ["disabled-looks-enabled"]);
});

Deno.test("disabled-looks-enabled reads the icon drawn inside a control, which is no record of its own (#3229)", () => {
  const button = (index: number, fields: Parameters<typeof elementOf>[1]) =>
    elementOf(index, {
      interactive: true,
      role: "button",
      name: `Button ${index}`,
      rect: { x: index * 100, y: 0, w: 32, h: 32 },
      ...fields,
    });
  const enabled = button(0, { drawn: "1/rgb(10, 10, 10)" });
  // The rail's Undo: an SVG icon dimmed inside it, the button's own opacity 1.
  const dimmedIcon = button(1, { disabled: "aria", drawn: "0.45/rgb(10, 10, 10)" });
  assertEquals(found(DISABLED_LOOKS_ENABLED, snapshotOf([enabled, dimmedIcon])), []);
  // An icon at full opacity is still the false cue.
  const brightIcon = button(2, { disabled: "aria", drawn: "1/rgb(10, 10, 10)" });
  assertEquals(found(DISABLED_LOOKS_ENABLED, snapshotOf([enabled, brightIcon])), [
    "disabled-looks-enabled",
  ]);
  // No icon at all, as an enabled control with none: the same look, so the cue is false too.
  assertEquals(
    found(
      DISABLED_LOOKS_ENABLED,
      snapshotOf([button(3, {}), button(4, { disabled: "aria" })]),
    ),
    ["disabled-looks-enabled"],
  );
});

Deno.test("drawnLookOfElement joins the look of each SVG child and nothing else", () => {
  class StandInSvg {}
  const before = {
    svg: Reflect.get(globalThis, "SVGElement"),
    style: Reflect.get(globalThis, "getComputedStyle"),
  };
  Reflect.set(globalThis, "SVGElement", StandInSvg);
  Reflect.set(globalThis, "getComputedStyle", (child: { look: string }) => {
    const [opacity = "", color = ""] = child.look.split("/");
    return { opacity, color };
  });
  const svg = (look: string) => Object.assign(new StandInSvg(), { look });
  try {
    assertEquals(drawnLookOfElement({ children: [{ look: "1/red" }, { look: "1/blue" }] }), "");
    const held = { children: [{ look: "1/red" }, svg("0.45/ink"), svg("1/ink")] };
    assertEquals(drawnLookOfElement(held), "0.45/ink,1/ink");
    // A control with a thousand icons stays within the schema's text bound.
    const many = { children: Array.from({ length: 1_000 }, () => svg("0.45/rgb(10, 10, 10)")) };
    assertEquals(drawnLookOfElement(many).length, 400);
  } finally {
    Reflect.set(globalThis, "SVGElement", before.svg);
    Reflect.set(globalThis, "getComputedStyle", before.style);
  }
});

/**
 * A box of a given edge positions, the part of a DOM rectangle the label union reads.
 */
function boxOf(left: number, top: number, right: number, bottom: number): DOMRect {
  const box = { left, top, right, bottom, x: left, y: top, width: right - left };
  return Object.assign(box, { height: bottom - top, toJSON: () => box });
}

Deno.test("a labeled control's target is the union of its box and its label's box (#3229)", () => {
  class StandInElement {
    labels: StandInElement[] = [];
    wrapping: StandInElement | null = null;
    constructor(readonly area: DOMRect) {}
    getBoundingClientRect(): DOMRect {
      return this.area;
    }
    closest(): StandInElement | null {
      return this.wrapping;
    }
    controlsHeld = 1;
    querySelectorAll(): { length: number } {
      return { length: this.controlsHeld };
    }
  }
  const radio = new StandInElement(boxOf(0, 0, 18, 18));
  const label = new StandInElement(boxOf(0, -4, 200, 22));
  radio.labels.push(label);
  assertEquals(labeledBox(radio, radio.area), { width: 200, height: 26 });
  // The label it sits inside counts too, once.
  const inside = new StandInElement(boxOf(10, 10, 28, 28));
  inside.wrapping = new StandInElement(boxOf(0, 0, 180, 40));
  assertEquals(labeledBox(inside, inside.area), { width: 180, height: 40 });
  // A control with no label is measured by its own box alone.
  const alone = new StandInElement(boxOf(5, 5, 23, 23));
  assertEquals(labeledBox(alone, alone.area), { width: 18, height: 18 });
  // A label that wraps more than one control is no one control's target, so it adds nothing.
  const shared = new StandInElement(boxOf(10, 10, 28, 28));
  shared.wrapping = new StandInElement(boxOf(0, 0, 400, 80));
  shared.wrapping.controlsHeld = 2;
  assertEquals(labeledBox(shared, shared.area), { width: 18, height: 18 });
});

Deno.test("a control named only by aria-labelledby takes the words of the elements it points to", () => {
  const words = new Map([["first", "Send"], ["second", "message"]]);
  const page = {
    getElementById: (id: string) => words.has(id) ? { textContent: words.get(id) ?? null } : null,
    querySelector: () => null,
  };
  const attributes = new Map([["aria-labelledby", "first second"]]);
  const control = {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    closest: () => null,
    textContent: "",
  };
  assertEquals(nameOfElement(control, page), "Send message");
  // The misspelled attribute names nothing, and a missing id adds nothing.
  attributes.clear();
  attributes.set("aria-labeledby", "first");
  assertEquals(nameOfElement(control, page), "");
  attributes.clear();
  attributes.set("aria-labelledby", "missing second");
  assertEquals(nameOfElement(control, page), "message");
});

Deno.test("a point outside the window is no evidence that a control's hit area stops short (#3600)", () => {
  class StandIn {
    readonly labels: unknown[] = [];
    constructor(readonly area: DOMRect) {}
    getBoundingClientRect(): DOMRect {
      return this.area;
    }
    closest(): null {
      return null;
    }
    contains(other: unknown): boolean {
      return other === this;
    }
  }
  const before = {
    document: Reflect.get(globalThis, "document"),
    width: Reflect.get(globalThis, "innerWidth"),
    height: Reflect.get(globalThis, "innerHeight"),
  };
  try {
    Reflect.set(globalThis, "innerWidth", 800);
    Reflect.set(globalThis, "innerHeight", 600);
    // A radio 18 px square at the window's bottom edge: its center is 594, the line through it
    // reaches 582.5 and 605.5, and the page answers nothing below the window.
    const radio = new StandIn(boxOf(320, 585, 338, 603));
    Reflect.set(globalThis, "document", {
      elementFromPoint: (_x: number, y: number) => y < 600 ? radio : null,
    });
    assertEquals(hitSizeOfElement(radio, 24), { w: 24, h: 24 });
    // The same control inside the window, with nothing answering below it, is its own 18 tall.
    const inside = new StandIn(boxOf(320, 300, 338, 318));
    Reflect.set(globalThis, "document", {
      elementFromPoint: (_x: number, y: number) => y < 310 ? inside : null,
    });
    assertEquals(hitSizeOfElement(inside, 24), { w: 24, h: 18 });
  } finally {
    Reflect.set(globalThis, "document", before.document);
    Reflect.set(globalThis, "innerWidth", before.width);
    Reflect.set(globalThis, "innerHeight", before.height);
  }
});
