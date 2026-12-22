/**
 * @module
 * Lines of a right to left paragraph start at the right on the canvas, as the card's text does
 * (ADR-0311, #1057), whatever a wrapped line begins with; other alignments and list lines stay.
 */
import { assertEquals } from "@std/assert";
import { startAligned } from "../src/blockSprite/lineLayout.ts";
import type { TextStyle } from "../src/blocks/styleLook.ts";
import { layoutText, TextLines } from "../src/textLayout.ts";

const BODY: TextStyle = {
  color: 0,
  inked: false,
  alpha: 1,
  fontFamily: "sans",
  titleFontFamily: "sans",
  fontSize: 16,
  align: "left",
  verticalAlign: "top",
};
const TEN = (_text: string, start: number, end: number) => (end - start) * 10;

Deno.test("canvas direction: a wrapped line takes its paragraph's direction", () => {
  const text = "שלום עולם hello world\nhello שלום";
  const layout = layoutText(text, { fontSize: 20, widthMode: "fixed", width: 120, measure: TEN });
  const lines = new TextLines(
    text,
    layout ?? { lines: [], lineHeight: 20, w: 0, h: 0, cut: false, broken: false },
  );
  const directions = Array.from({ length: lines.count }, (_, at) => lines.line(at)?.direction);
  assertEquals(directions[0], "rtl");
  assertEquals(directions.at(-1), "ltr");
  assertEquals(directions.filter((one) => one === "rtl").length >= 2, true, "the wrap stays rtl");
});

Deno.test("canvas direction: left alignment starts a right to left line at the right", () => {
  const rtl = { text: "שלום", result: undefined, direction: "rtl" } as const;
  const ltr = { text: "abc", result: undefined, direction: "ltr" } as const;
  assertEquals(startAligned(BODY, rtl, undefined).align, "right");
  assertEquals(startAligned(BODY, ltr, undefined).align, "left");
  assertEquals(startAligned(BODY, { text: "x", result: undefined }, undefined).align, "left");
  const centered = { ...BODY, align: "center" } as const;
  assertEquals(startAligned(centered, rtl, undefined), centered, "a place on the card stays");
  const right = { ...BODY, align: "right" } as const;
  assertEquals(startAligned(right, ltr, undefined), right, "right stays right");
});

Deno.test("canvas direction: a list line keeps its indent at the left", () => {
  const rich = {
    marks: [],
    items: [{ list: "bullet", indent: 0, number: 1 }],
    starts: [0],
  } as const;
  const line = { text: "שלום", result: undefined, from: 0, direction: "rtl" } as const;
  assertEquals(startAligned(BODY, line, { ...rich, items: [...rich.items] }).align, "left");
});
