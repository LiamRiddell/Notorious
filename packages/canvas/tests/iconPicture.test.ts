/**
 * @module
 * A kit icon painted into a picture (#1227): its path data read into absolute moves, lines and
 * curves (each command, relative and absolute, repeated and smooth), the reading stopping at what
 * it cannot read, a bounded cache, and the icon filled at its size and place. Hostile path data
 * (an arc, script-shaped text, prototype words, an oversized string, numbers that are not
 * finite) reads as the part before it or as nothing, and never throws.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  ICON_UNITS,
  iconCommands,
  type IconContext,
  MAX_ICON_DATA,
  MAX_KEPT_ICONS,
  paintIcon,
  readIconPath,
} from "../src/iconPicture.ts";

Deno.test("icon picture: absolute commands are read as they are written", () => {
  assertEquals(readIconPath("M10 20L30 40H50V60Q70 80 90 100C1 2 3 4 5 6Z"), [
    { operation: "move", x: 10, y: 20 },
    { operation: "line", x: 30, y: 40 },
    { operation: "line", x: 50, y: 40 },
    { operation: "line", x: 50, y: 60 },
    { operation: "quadratic", controlX: 70, controlY: 80, x: 90, y: 100 },
    { operation: "cubic", firstX: 1, firstY: 2, secondX: 3, secondY: 4, x: 5, y: 6 },
    { operation: "close" },
  ]);
});

Deno.test("icon picture: relative commands move from the pen, and a close goes back to the start", () => {
  assertEquals(readIconPath("m10 10 5 5h5v-5q1 1 2 2zl1 1"), [
    { operation: "move", x: 10, y: 10 },
    // A move's later pairs are lines.
    { operation: "line", x: 15, y: 15 },
    { operation: "line", x: 20, y: 15 },
    { operation: "line", x: 20, y: 10 },
    { operation: "quadratic", controlX: 21, controlY: 11, x: 22, y: 12 },
    { operation: "close" },
    { operation: "line", x: 11, y: 11 },
  ]);
});

Deno.test("icon picture: a smooth curve mirrors the last control point, or takes the pen's", () => {
  assertEquals(readIconPath("M0 0Q10 10 20 0T40 0"), [
    { operation: "move", x: 0, y: 0 },
    { operation: "quadratic", controlX: 10, controlY: 10, x: 20, y: 0 },
    { operation: "quadratic", controlX: 30, controlY: -10, x: 40, y: 0 },
  ]);
  assertEquals(readIconPath("M5 5T10 10")[1], {
    operation: "quadratic",
    controlX: 5,
    controlY: 5,
    x: 10,
    y: 10,
  });
  assertEquals(readIconPath("M0 0C0 10 10 10 10 0S20 -10 20 0")[2], {
    operation: "cubic",
    firstX: 10,
    firstY: -10,
    secondX: 20,
    secondY: -10,
    x: 20,
    y: 0,
  });
});

Deno.test("icon picture: numbers written tight together are read apart, as SVG reads them", () => {
  assertEquals(readIconPath("M-.5.5L1e1-2"), [
    { operation: "move", x: -0.5, y: 0.5 },
    { operation: "line", x: 10, y: -2 },
  ]);
});

Deno.test("icon picture: the kit's own icons read whole", () => {
  // The kit's calculator, as Material Symbols draws it (H, Q, T, Z and their relative forms).
  const data =
    "M360-360v48q0 10.4 6.8 17.2 6.8 6.8 17.2 6.8 10.4 0 17.2-6.8 6.8-6.8 6.8-17.2v-48h48Z";
  const commands = readIconPath(data);
  assertEquals(commands[0], { operation: "move", x: 360, y: -360 });
  assertEquals(commands.at(-1), { operation: "close" });
  assertEquals(commands.length, 9);
});

Deno.test("icon picture: hostile path data reads as the part before it, or as nothing", () => {
  // An arc is not read: the reading stops there and keeps what came before.
  assertEquals(readIconPath("M0 0L5 5A1 1 0 0 1 9 9L2 2"), [
    { operation: "move", x: 0, y: 0 },
    { operation: "line", x: 5, y: 5 },
  ]);
  for (
    const data of [
      "",
      "   ",
      "12 34",
      "<script>alert(1)</script>",
      "M",
      "M10",
      "MNaN NaN",
      "M1e999 0",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(readIconPath(data), [], data);
  }
  // A letter missing its numbers ends the reading after what came before it.
  assertEquals(readIconPath("M1 2L3"), [{ operation: "move", x: 1, y: 2 }]);
  // Path data past the limit is not read at all, however well formed.
  assertEquals(readIconPath(`M0 0${"L1 1".repeat(MAX_ICON_DATA)}`), []);
});

Deno.test("icon picture: an icon is read once, and only so many are kept", () => {
  const data = "M0 0L1 1Z";
  const first = iconCommands(data);
  assert(iconCommands(data) === first, "the same path data answers the commands it was read into");
  assert(Object.isFrozen(first));
  for (let index = 0; index <= MAX_KEPT_ICONS; index++) iconCommands(`M${index} 0L1 1`);
  assert(iconCommands(data) !== first, "the oldest icon was let go past the limit");
});

/**
 * A context that records each call it is given, with the fill color at each fill.
 */
function recordingIconContext(): IconContext & { readonly calls: string[] } {
  const calls: string[] = [];
  const context = {
    calls,
    fillStyle: "",
    globalAlpha: 1,
    beginPath: () => void calls.push("beginPath"),
    closePath: () => void calls.push("closePath"),
    moveTo: (x: number, y: number) => void calls.push(`moveTo(${x},${y})`),
    lineTo: (x: number, y: number) => void calls.push(`lineTo(${x},${y})`),
    quadraticCurveTo: (...values: number[]) => void calls.push(`quadratic(${values})`),
    bezierCurveTo: (...values: number[]) => void calls.push(`cubic(${values})`),
    fill: () => void calls.push(`fill(${context.fillStyle},${context.globalAlpha})`),
    save: () => void calls.push("save"),
    restore: () => void calls.push("restore"),
    translate: (x: number, y: number) => void calls.push(`translate(${x},${y})`),
    scale: (x: number, y: number) => void calls.push(`scale(${x},${y})`),
  };
  return context;
}

Deno.test("icon picture: an icon is filled at its place and size, from the kit's square", () => {
  const context = recordingIconContext();
  paintIcon(context, "M0 0L480 -480Q1 2 3 4C1 2 3 4 5 6Z", {
    x: 16,
    y: 19,
    size: 18,
    color: "#c2361a",
  });
  assertEquals(context.calls, [
    "save",
    "translate(16,19)",
    `scale(${18 / ICON_UNITS},${18 / ICON_UNITS})`,
    // The kit's icons are drawn from y -960 down to 0.
    `translate(0,${ICON_UNITS})`,
    "beginPath",
    "moveTo(0,0)",
    "lineTo(480,-480)",
    "quadratic(1,2,3,4)",
    "cubic(1,2,3,4,5,6)",
    "closePath",
    "fill(#c2361a,1)",
    "restore",
  ]);
});

Deno.test("icon picture: a place that is not a size, or data that reads as nothing, paints nothing", () => {
  for (const size of [0, -18, Number.NaN, Number.POSITIVE_INFINITY]) {
    const context = recordingIconContext();
    paintIcon(context, "M0 0L1 1Z", { x: 0, y: 0, size, color: "#000000" });
    assertEquals(context.calls, [], String(size));
  }
  const context = recordingIconContext();
  paintIcon(context, "<script>", { x: 0, y: 0, size: 18, color: "#000000" });
  paintIcon(context, "M0 0L1 1Z", { x: Number.NaN, y: 0, size: 18, color: "#000000" });
  assertEquals(context.calls, []);
});
