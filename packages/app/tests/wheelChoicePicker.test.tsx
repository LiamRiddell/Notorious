/**
 * @module
 * The scroll wheel's choice parts (#2664): which side a value stands for, what choosing does, which
 * key confirms, and the markup of the control Settings draws, with hostile values and words.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  confirmsWheelChoice,
  WHEEL_SIDES,
  WheelChoiceSettings,
  wheelSide,
  wheelSideIndex,
  wheelStep,
  type WheelWords,
} from "../src/wheelChoicePicker.tsx";

const WORDS: WheelWords = {
  group: "Scroll wheel",
  pans: { label: "Pans the board", sentence: "Scrolling moves the board." },
  zooms: { label: "Zooms the board", sentence: "Scrolling zooms the board." },
};

Deno.test("wheel picker: only zooms reads as Zooms, and the sides sit Pans first", () => {
  assertEquals(wheelSide("zooms"), "zooms");
  for (
    const [index, value] of [...VALUE_EDGES, ...PROTOTYPE_WORDS, "Zooms", "zoom", "zooms ", ""]
      .entries()
  ) {
    assertEquals(wheelSide(value), "pans", `edge ${index}`);
  }
  assertEquals(WHEEL_SIDES, ["pans", "zooms"]);
  assertEquals([wheelSideIndex("pans"), wheelSideIndex("zooms")], [0, 1]);
});

Deno.test("wheel picker: choosing the side already chosen is no change, another side says its sentence", () => {
  assertEquals(wheelStep("pans", "pans", WORDS), null);
  assertEquals(wheelStep("zooms", "zooms", WORDS), null);
  assertEquals(wheelStep("pans", "zooms", WORDS), {
    value: "zooms",
    status: "Scrolling zooms the board.",
  });
  assertEquals(wheelStep("zooms", "pans", WORDS)?.status, "Scrolling moves the board.");
  // Hostile values read as Pans, which is a change only from Zooms.
  for (const [index, value] of [...VALUE_EDGES, ...PROTOTYPE_WORDS].entries()) {
    assertEquals(wheelStep("pans", value, WORDS), null, `edge ${index}`);
    assertEquals(wheelStep("zooms", value, WORDS)?.value, "pans", `edge ${index}`);
  }
});

Deno.test("wheel picker: Enter confirms, and not while composing or with a modifier held", () => {
  assert(confirmsWheelChoice({ key: "Enter" }));
  assert(!confirmsWheelChoice({ key: "Enter", isComposing: true }));
  for (const modifier of ["ctrlKey", "metaKey", "altKey"] as const) {
    assert(!confirmsWheelChoice({ key: "Enter", [modifier]: true }), modifier);
  }
  for (const key of ["ArrowRight", "ArrowLeft", " ", "Tab", "Escape", "enter", "Enter ", ""]) {
    assert(!confirmsWheelChoice({ key }), key);
  }
});

Deno.test("wheel picker: Settings draws a radio group of two, the first chosen, a quiet status and one layer of each stack shown", () => {
  const markup = renderToStaticMarkup(
    <WheelChoiceSettings words={WORDS} value="pans" onChange={() => {}} />,
  );
  assertStringIncludes(markup, 'role="radiogroup"');
  assertStringIncludes(markup, 'aria-label="Scroll wheel"');
  assertEquals(markup.match(/role="radio"/g)?.length, 2);
  assertStringIncludes(markup, 'aria-checked="true"');
  // The status exists from the first draw and is empty: a screen reader hears no change on open.
  assertStringIncludes(markup, 'role="status"');
  assert(/<span class="sr-only" role="status" aria-live="polite"><\/span>/.test(markup));
  // The unchosen layers are hidden from sight, assistive technology and the keyboard.
  assertEquals(markup.match(/data-active="true"/g)?.length, 2);
  assertEquals(markup.match(/data-active="false"/g)?.length, 2);
  assertEquals(markup.match(/inert=""/g)?.length, 2);
  // The control is described by the chosen sentence.
  const described = /aria-describedby="([^"]+)"/.exec(markup)?.[1];
  assert(described !== undefined && markup.includes(`id="${described}"`));
});

Deno.test("wheel picker: a kept value that is not Zooms draws Pans, and words that look like markup stay text", () => {
  const hostile: WheelWords = {
    group: '"><script>alert(1)</script>',
    pans: { label: "<img src=x onerror=alert(1)>", sentence: "__proto__" },
    zooms: { label: "constructor", sentence: "</span><b>" },
  };
  for (const value of [...VALUE_EDGES, ...PROTOTYPE_WORDS]) {
    const markup = renderToStaticMarkup(
      <WheelChoiceSettings words={hostile} value={value} onChange={() => {}} />,
    );
    assert(!markup.includes("<script"), "no script element");
    assert(!markup.includes("<img"), "no image element");
    assertStringIncludes(markup, 'role="radiogroup"');
  }
  const zoomed = renderToStaticMarkup(
    <WheelChoiceSettings words={WORDS} value="zooms" onChange={() => {}} />,
  );
  assert(zoomed.indexOf('aria-checked="true"') > zoomed.indexOf('aria-checked="false"'));
});
