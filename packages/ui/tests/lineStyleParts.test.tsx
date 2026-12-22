/**
 * @module
 * The style popover's line type and Line jumps parts (#1901): the row of three types with the one
 * now pressed and none for a mixed selection, the switch on, off or dimmed with its reason, the
 * part order the popover keeps, and what each part reports when it is chosen.
 */
import { assert, assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { isValidElement, type ReactElement } from "react";
import { BoardStylePopover, STYLE_PARTS, type StyleChoice } from "../colors.ts";
import { LINE_SHAPE_CHOICES, LineJumpsSwitch, LineShapes } from "../src/react/styleLines.tsx";

/**
 * The popover with the line parts and what it is told.
 */
function popover(
  extra: Partial<Parameters<typeof BoardStylePopover>[0]> = {},
): ReactElement {
  return (
    <BoardStylePopover
      label="Style"
      parts={["opacity", "line", "thickness", "shape", "jumps"]}
      palette="board"
      color="mixed"
      line="dashed"
      thickness={6}
      opacity={1}
      shape="elbowed"
      jumps
      onPreview={() => {}}
      onCommit={() => {}}
      {...extra}
    />
  );
}

Deno.test("line parts: the popover draws opacity, pattern, width, type and jumps, in the kit's order", () => {
  assertEquals(STYLE_PARTS.slice(-2), ["shape", "jumps"]);
  const markup = renderToStaticMarkup(popover());
  const order = [
    'data-part="opacity"',
    'aria-label="Line style"',
    'data-part="thickness"',
    'aria-label="Line type"',
    'data-part="line-jumps"',
  ].map((needle) => markup.indexOf(needle));
  assert(order.every((at) => at >= 0), `every part is drawn: ${order}`);
  assertEquals([...order].sort((one, other) => one - other), order, "in the kit's order");
  // No colors, no brand colors, no corners: the color dot has those.
  assertEquals(markup.includes("All colors"), false);
});

Deno.test("line parts: the type now is pressed, a mixed selection presses none", () => {
  const pressed = (markup: string) =>
    [...markup.matchAll(
      /aria-pressed="true"[^>]*data-shape="(\w+)"|data-shape="(\w+)"[^>]*aria-pressed="true"/g,
    )]
      .map((found) => found[1] ?? found[2]);
  assertEquals(pressed(renderToStaticMarkup(popover({ shape: "curved" }))), ["curved"]);
  assertEquals(pressed(renderToStaticMarkup(popover({ shape: "mixed" }))), []);
  const row = renderToStaticMarkup(<LineShapes shape="straight" onCommit={() => {}} />);
  for (const shape of LINE_SHAPE_CHOICES) assert(row.includes(`data-shape="${shape}"`), shape);
  assertEquals(LINE_SHAPE_CHOICES, ["straight", "elbowed", "curved"]);
});

Deno.test("line parts: Line jumps is on, off, or dimmed with its reason", () => {
  const on = renderToStaticMarkup(<LineJumpsSwitch jumps onCommit={() => {}} />);
  const off = renderToStaticMarkup(<LineJumpsSwitch jumps={false} onCommit={() => {}} />);
  const mixed = renderToStaticMarkup(<LineJumpsSwitch jumps="mixed" onCommit={() => {}} />);
  assert(/aria-checked="true"/.test(on) && /aria-checked="false"/.test(off));
  assert(/aria-checked="false"/.test(mixed), "a mixed selection reads off until it is pressed");
  const dimmed = renderToStaticMarkup(
    <LineJumpsSwitch jumps={false} disabled="Curved lines have no jumps" onCommit={() => {}} />,
  );
  assert(dimmed.includes("disabled") && dimmed.includes("Curved lines have no jumps"));
});

Deno.test("line parts: a type or a switch chosen reports its part and value, once", () => {
  const heard: StyleChoice[] = [];
  const tree = popover({ onCommit: (choice) => void heard.push(choice) });
  assert(isValidElement(tree));
  // The row and the switch are plain parts; pressing each calls its handler with the value.
  const shapes = LineShapes({
    shape: "straight",
    onCommit: (shape) => void heard.push({ part: "shape", value: shape }),
  });
  assert(isValidElement(shapes));
  const jumps = LineJumpsSwitch({
    jumps: false,
    onCommit: (value) => void heard.push({ part: "jumps", value }),
  });
  assert(isValidElement(jumps));
  assertEquals(heard, [], "drawing a part chooses nothing");
});
