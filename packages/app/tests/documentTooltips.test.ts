import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  documentTip,
  edgeMargin,
  namedByItsText,
  ringClearance,
  tipPoint,
  tipShift,
  tipSide,
} from "../src/documentTooltips.tsx";

/**
 * An element as the tooltip reads it: its attributes only.
 */
function element(attributes: Record<string, string>, bar?: Record<string, string>) {
  return {
    getAttribute: (
      name: string,
    ) => (Object.hasOwn(attributes, name) ? attributes[name] ?? null : null),
    closest: () =>
      bar === undefined ? null : {
        getAttribute: (name: string) => (Object.hasOwn(bar, name) ? bar[name] ?? null : null),
      },
  };
}

Deno.test("document tooltips: a control says its words, then why it is dimmed, then its keys (#1698)", () => {
  assertEquals(
    documentTip(element({ "data-tip": "Bold", "aria-keyshortcuts": "Control+B" })),
    { label: "Bold", kbd: "Ctrl B" },
  );
  assertEquals(
    documentTip(element({ "data-tip": "Alt text", "data-tip-note": "No alt text yet" })),
    { label: "Alt text, No alt text yet", kbd: undefined },
  );
  assertEquals(documentTip(element({})), null, "no words, no tooltip");
  // A kit button with no data-tip says its aria-label and its keys.
  assertEquals(
    documentTip(element({ "aria-label": "Search", "aria-keyshortcuts": "Control+O" })),
    { label: "Search", kbd: "Ctrl O" },
  );
  assertEquals(documentTip(element({ "data-tip": "   " })), null);
  assertEquals(
    documentTip(element({ "data-tip": "x".repeat(1001) })),
    null,
    "a mistake, not words",
  );
  assertEquals(
    documentTip(element({ "data-tip": "Bold", "data-tip-note": "n".repeat(1001) }))?.label,
    "Bold",
    "an absurd note is left out",
  );
});

Deno.test("document tooltips: a long name cut on its row is said whole, up to 1,000 characters (#4328)", () => {
  for (const length of [200, 201, 300, 1000]) {
    const name = "b".repeat(length);
    assertEquals(documentTip(element({ "data-tip": name }))?.label, name, String(length));
    assertEquals(
      documentTip(element({ "data-tip": "Undo", "data-tip-note": name }))?.label,
      `Undo, ${name}`,
      String(length),
    );
  }
});

Deno.test("document tooltips: hostile words stay text and inherited names say nothing", () => {
  for (const text of TEXT_EDGES) {
    const tip = documentTip(element({ "data-tip": text }));
    if (text.trim() === "" || text.trim().length > 1000) assertEquals(tip, null);
    else assertEquals(tip?.label, text.trim());
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(documentTip(element({})), null, word);
    assertEquals(documentTip(element({ "data-tip": word }))?.label, word);
  }
});

Deno.test("document tooltips: a bar's tooltip sits away from its block, else toward the room", () => {
  const box = { top: 100, bottom: 140 };
  assertEquals(tipSide(element({}, { "data-side": "above" }), box, 900), "top");
  assertEquals(tipSide(element({}, { "data-side": "below" }), box, 900), "bottom");
  assertEquals(tipSide(element({}), box, 900), "bottom", "in the upper half: below");
  assertEquals(tipSide(element({}), { top: 700, bottom: 740 }, 900), "top", "in the lower half");
  assertEquals(tipSide(element({}, { "data-side": "sideways" }), box, 900), "bottom");
});

Deno.test("document tooltips: the canvas names a place by its point, and a bad point is none", () => {
  assertEquals(
    tipPoint(element({ "data-tip-x": "120", "data-tip-y": "40" })),
    { left: 120, right: 120, top: 40, bottom: 60 },
  );
  assertEquals(tipPoint(element({})), null);
  assertEquals(tipPoint(element({ "data-tip-x": "120" })), null, "one coordinate is none");
  assertEquals(tipPoint(element({ "data-tip-x": "NaN", "data-tip-y": "1" })), null);
  assertEquals(tipPoint(element({ "data-tip-x": "1", "data-tip-y": "Infinity" })), null);
  assertEquals(tipPoint(element({ "data-tip-x": "", "data-tip-y": "" })), {
    left: 0,
    right: 0,
    top: 0,
    bottom: 20,
  });
});

/**
 * A button as the rule reads it: its visible text and its accessible name.
 */
function button(text: string, label?: string) {
  return {
    textContent: text,
    getAttribute: (name: string) => (name === "aria-label" ? label ?? null : null),
  };
}

Deno.test("document tooltips: a control whose visible text names it needs no tooltip, an icon-only one does (#1883)", () => {
  // A text button, as the wheel banner's Done, reads its own words.
  assertEquals(namedByItsText(button("Done")), true);
  assertEquals(namedByItsText(button("  Settings  ", "Settings")), true);
  // The banner's dismiss is an icon with an accessible name and no text: it needs a tooltip.
  assertEquals(namedByItsText(button("", "Dismiss")), false);
  assertEquals(namedByItsText(button("   ", "Dismiss")), false);
  // A glyph that does not name the control (the "+2" that opens everyone) still needs one.
  assertEquals(namedByItsText(button("+2", "Everyone on this board")), false);
  // Hostile text is just text.
  for (const word of PROTOTYPE_WORDS) assertEquals(namedByItsText(button(word)), true);
  assertEquals(namedByItsText(button("", "")), false);
});

Deno.test("document tooltips: a bubble that runs past the start edge slides in, one past the end slides back (#1720)", () => {
  // The mark at the window's corner, its tooltip centered under it: half of it is off screen.
  assertEquals(tipShift({ left: -20, right: 60 }, 1280, 8), 28);
  assertEquals(tipShift({ left: 1250, right: 1330 }, 1280, 8), -58);
  assertEquals(tipShift({ left: 100, right: 180 }, 1280, 8), 0);
  assertEquals(tipShift({ left: 8, right: 88 }, 1280, 8), 0);
});

Deno.test("document tooltips: a bubble wider than the window keeps its start, and hostile numbers shift nothing", () => {
  assertEquals(tipShift({ left: 20, right: 2000 }, 1280, 8), -12);
  assertEquals(tipShift({ left: 4, right: 3000 }, 1280, 8), 4);
  for (const edge of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(tipShift({ left: edge, right: 60 }, 1280, 8), 0);
    assertEquals(tipShift({ left: 0, right: 60 }, edge, 8), 0);
    assertEquals(tipShift({ left: 0, right: 60 }, 1280, edge), 0);
  }
});

Deno.test("document tooltips: a control the keyboard is on is cleared by its ring's reach, one the pointer is on is not (#1720)", () => {
  const focused = ringClearance({ matches: (selector) => selector === ":focus-visible" });
  assertEquals(focused, "(var(--focus-ring-gap) + var(--focus-ring-width))");
  assertEquals(ringClearance({ matches: () => false }), "0px");
});

Deno.test("document tooltips: the edge margin is chrome-inset, else space-2, else none (#1720)", () => {
  const style = (tokens: Record<string, string>) => ({
    getPropertyValue: (name: string) => Object.hasOwn(tokens, name) ? tokens[name] ?? "" : "",
  });
  assertEquals(edgeMargin(style({ "--chrome-inset": "8px", "--space-2": "6px" })), 8);
  assertEquals(edgeMargin(style({ "--space-2": "8px" })), 8);
  assertEquals(edgeMargin(style({})), 0);
  assertEquals(edgeMargin(style({ "--chrome-inset": "calc(1px + 2px)", "--space-2": "6px" })), 6);
});
