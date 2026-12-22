/**
 * @module
 * The line tool's presets (#73): Line, Arrow, Elbow arrow and Divider in the Line slot's flyout,
 * each a style a drawn line takes and the angle Shift holds it to; the slot showing the last one
 * picked; a pick running the line tool with it; and a preset that is no preset drawing as before.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ICON_LINE } from "@notorious/ui";
import { CONNECTOR_STYLE } from "@notorious/protocol";
import { check } from "@notorious/validation";
import {
  LINE_PRESETS,
  linePresetDrawings,
  linePresetStyle,
  lineSnapStep,
  registerLinePresetIcons,
} from "../src/linePresets.ts";
import { LINE_SLOT, type RailSlot, TOOL_COMMAND } from "../src/toolSlots.ts";
import { shapesAndLines } from "../src/shapesAndLines.ts";
import { pickTool } from "../src/boardPort.ts";
import type { Tool } from "@notorious/canvas";
import { connectBlocks } from "../src/edits.ts";

Deno.test("line presets: the reference whiteboard's own, each its own geometry and heads, valid, with Shift's angle", () => {
  assertEquals(LINE_PRESETS.map((preset) => preset.label), [
    "Line",
    "Arrow",
    "Elbow arrow",
    "Curved arrow",
    "Divider",
  ]);
  for (const preset of LINE_PRESETS) {
    assert(check(CONNECTOR_STYLE, preset.style).ok, preset.id);
  }
  // Each preset names both heads, so a line drawn with it never takes another's (parity_15).
  const look = (id: string) => {
    const style = linePresetStyle(id);
    return [style?.shape, style?.startCap, style?.endCap];
  };
  assertEquals(look("line"), ["straight", "none", "none"]);
  assertEquals(look("arrow"), ["straight", "none", "stealth"]);
  assertEquals(look("elbow"), ["elbowed", "none", "stealth"]);
  assertEquals(look("curved"), ["curved", "none", "stealth"]);
  assertEquals(look("divider"), ["straight", "none", "none"]);
  assertEquals(linePresetStyle("divider")?.width, 2);
  const looks = LINE_PRESETS.map((preset) => JSON.stringify(preset.style));
  assertEquals(new Set(looks).size, looks.length, "no two presets draw the same line");
  assertEquals([lineSnapStep("divider"), lineSnapStep("line"), lineSnapStep(undefined)], [
    90,
    45,
    45,
  ]);
});

Deno.test("line presets: hostile: no preset, an unknown one or a prototype word draws as before", () => {
  for (const choice of [undefined, "", "Line", "curve", "line-line", ...PROTOTYPE_WORDS]) {
    assertEquals(linePresetStyle(choice), undefined, String(choice));
    assertEquals(lineSnapStep(choice), 45);
  }
});

Deno.test("line slot: its flyout holds the presets, it shows the last picked, a pick runs the tool", () => {
  assertEquals(LINE_SLOT.variants.map((variant) => variant.id), [
    "line",
    "arrow",
    "elbow",
    "curved",
    "divider",
  ]);
  // Line shows its key cap, the key that draws it (parity_15).
  assertEquals(LINE_SLOT.variants.map((variant) => variant.key), [
    "L",
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  assertEquals(LINE_SLOT.face("select"), { icon: "arrow-up-right", label: "Line", key: "L" });
  assertEquals(LINE_SLOT.face("connect", "divider"), {
    icon: "ms:line_divider",
    label: "Divider",
    key: "L",
  });
  assertEquals(LINE_SLOT.face("connect", "constructor").label, "Line");
  assertEquals(LINE_SLOT.pick?.("elbow"), {
    command: TOOL_COMMAND,
    input: { tool: "connect", variant: "elbow" },
  });
  // L draws a Line, as the reference whiteboard's L does, and a press on the slot picks the tool.
  assertEquals(LINE_SLOT.keys.map((key) => [key.keys, key.input]), [
    ["L", { tool: "connect", variant: "line" }],
  ]);
  assertEquals(LINE_SLOT.press("select"), { command: TOOL_COMMAND, input: { tool: "connect" } });
});

Deno.test("line presets: a line drawn with one carries its style; with none, as the board makes it", () => {
  const [styled] = connectBlocks("a", "b", "c1", {}, { shape: "straight", endCap: "none" });
  assertEquals(styled?.input, {
    id: "c1",
    from: "a",
    to: "b",
    style: { shape: "straight", endCap: "none" },
  });
  const [plain] = connectBlocks("a", { x: 0, y: 0 }, "c2");
  assertEquals(plain?.input, { id: "c2", from: "a", to: { x: 0, y: 0 } });
});

Deno.test("line presets: each preset's icon is drawn and registered", () => {
  const drawings = linePresetDrawings();
  assertEquals(Object.keys(drawings).sort(), [
    "line_arrow",
    "line_curved",
    "line_divider",
    "line_elbow",
    "line_line",
  ]);
  for (const [name, drawing] of Object.entries(drawings)) {
    assert(drawing.d.startsWith("M"), name);
    assert(!drawing.d.includes("NaN"), name);
  }
  assert(registerLinePresetIcons() >= 0);
});

Deno.test("line presets: a preset picked in the Shapes and lines flyout arms the line with it", () => {
  // The merged slot keeps a preset as line-<id>; picking it must still hand the board the preset.
  const merged = shapesAndLines(fakeShapeSlot(), LINE_SLOT);
  const heard: (string | undefined)[] = [];
  const controller = { setTool: (_tool: Tool, variant?: string) => void heard.push(variant) };
  const slots = [merged];
  for (const preset of LINE_PRESETS) {
    const call = merged.pick?.(`line-${preset.id}`);
    assertEquals(call?.input, { tool: "connect", variant: preset.id });
    pickTool(controller, "connect", preset.id, false, slots);
  }
  assertEquals(heard, LINE_PRESETS.map((preset) => preset.id));
  assertEquals(merged.variants.find((variant) => variant.id === "line-line")?.key, "L");
});

/**
 * A Shapes slot with one outline, holding lines, as the shapes plugin's is.
 */
function fakeShapeSlot(): RailSlot {
  return {
    id: "shape",
    place: 4,
    tools: ["shape"],
    keys: [],
    variants: [{ id: "rectangle", icon: "square", label: "Rectangle" }],
    holdsLines: true,
    face: () => ({ icon: "square", label: "Shape", key: "S" }),
    press: () => ({ command: TOOL_COMMAND, input: { tool: "shape" } }),
  };
}

Deno.test("line presets: the Divider's rule is the icon set's one line wide (ADR-0473)", () => {
  const { line_divider: divider } = linePresetDrawings();
  assert(divider !== undefined);
  const numbers = [...divider.d.matchAll(/-?\d+/g)].map((each) => Number(each[0]));
  // Path data is x then y for each point; the rule runs level, so its height is its line.
  const heights = numbers.filter((_, index) => index % 2 === 1);
  assertEquals(Math.max(...heights) - Math.min(...heights), ICON_LINE);
  assertEquals(ICON_LINE, 60);
});
