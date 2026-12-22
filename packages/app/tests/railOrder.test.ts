/**
 * The rail in the reference whiteboard's order with its Shapes and lines slot (fiveStars 02):
 * `app.tool.slot` picks the tool in a place of the person's own rail, 1 to 9 as the reference
 * whiteboard's number keys, and a place past the rail's end or a slot with no tool is refused, as
 * is any input that is not a place; the key map binds 1 to 9 to it on the board; and the line's
 * presets fold into the Shapes slot, L still arming the line, a preset arming it with its own id,
 * and a rail without a Shapes slot keeping its Line slot.
 */
import "#sticky-page";
import "./frameStandIns.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { NUMBERED_SLOTS, RAIL_SLOT_INPUT } from "@notorious/commands";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { PageCommandError, PageCommands } from "../src/pageCommands/pageCommands.ts";
import { foldLinesIntoShapes, lineChoice, shapesAndLines } from "../src/shapesAndLines.ts";
import { LINE_SLOT, type RailSlot, SELECT_SLOT } from "../src/toolSlots.ts";
import { recordingPort } from "./recordingPort.ts";

Deno.test("rail numbers: 1 to 9 pick the tool in that place of the person's rail", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  // The recording rail: Select and Hand, the sticky and the frame; the line is left to the panel
  // until it is pinned (a fresh rail pins the reference whiteboard's tools).
  commands.run("app.tool.slot", { place: 2 });
  commands.run("app.tool.slot", { place: 3 });
  commands.run("app.tool.slot", { place: 1 });
  commands.run("app.tool.pin", { tool: "line" });
  commands.run("app.tool.slot", { place: 4 });
  assertEquals(log.filter((line) => line.startsWith("tool")), [
    "tool sticky",
    "tool frame",
    "tool select",
    "tool connect",
  ]);
  // The person's own order counts, not the default one.
  commands.run("app.tool.reorder", { tools: ["select", "line", "sticky", "frame"] });
  commands.run("app.tool.slot", { place: 2 });
  assertEquals(log.at(-1), "tool connect");
});

Deno.test("rail numbers: a place with no tool, or input that is no place, is refused", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  assertThrows(() => commands.run("app.tool.slot", { place: 9 }), PageCommandError, "place 9");
  for (const input of [{ place: 0 }, { place: 10 }, { place: 1.5 }, { place: "1" }, {}, null]) {
    assertThrows(() => commands.run("app.tool.slot", input));
  }
  for (const name of PROTOTYPE_WORDS) {
    assertThrows(() => commands.run("app.tool.slot", { place: 1, [name]: 1 }));
  }
  assertEquals(log.filter((line) => line.startsWith("tool")), [], "nothing was picked");
  assertEquals(port.railLayout.toolAt(Number.NaN), null);
  assertEquals(port.railLayout.toolAt(-1), null);
  assertEquals(RAIL_SLOT_INPUT.read({ place: NUMBERED_SLOTS }, "input").place, 9);
});

Deno.test("rail numbers: the board binds 1 to 9 to the rail's places", () => {
  for (let place = 1; place <= NUMBERED_SLOTS; place++) {
    const bound = APP_KEY_MAP.find("canvas", String(place));
    assert(bound !== undefined, `${place} is bound`);
    assertEquals(bound.command, "app.tool.slot");
    assertEquals(bound.input, { place });
  }
  assertEquals(APP_KEY_MAP.find("canvas", "0"), undefined, "0 picks nothing");
});

/**
 * A stand-in Shapes slot with one outline, Rectangle on R.
 */
const SHAPES: RailSlot = Object.freeze({
  id: "shape",
  holdsLines: true,
  place: 4,
  tools: Object.freeze(["shape"] as const),
  keys: Object.freeze(
    [
      { keys: "S", when: "board", input: { tool: "shape" } },
      { keys: "R", when: "board", input: { tool: "shape", variant: "rectangle" } },
    ] as const,
  ),
  variants: Object.freeze([{ id: "rectangle", icon: "square", label: "Rectangle", key: "R" }]),
  face: () => ({ icon: "square", label: "Shapes", key: "S" }),
  press: () => ({ command: "app.tool.set", input: { tool: "shape" } }),
  pick: (variant: string) => ({ command: "app.tool.set", input: { tool: "shape", variant } }),
});

Deno.test("shapes and lines: the line's presets join the Shapes slot after its outlines", () => {
  const merged = shapesAndLines(SHAPES, LINE_SLOT);
  assertEquals(merged.id, "shape");
  assertEquals(merged.place, 4, "the Shapes slot's place");
  assertEquals([...merged.tools], ["shape", "connect"]);
  assertEquals(
    merged.keys.map((binding) => binding.keys),
    ["S", "R", "L"],
    "L still arms the line",
  );
  const ids = merged.variants.map((variant) => variant.id);
  // The reference whiteboard's first group: the three lines the flyout lists open it, then the
  // shapes follow.
  assertEquals(ids.slice(0, 4), ["line-line", "line-arrow", "line-elbow", "rectangle"]);
  assert(
    ids.filter((id) => id !== "rectangle").every((id) => id.startsWith("line-")),
    "every preset is prefixed",
  );
  assertEquals(
    merged.variants.slice(0, 3).map((variant) => [variant.cluster, variant.flyout]),
    [["lines", undefined], ["lines", undefined], ["lines", undefined]],
  );
  // The others (Curved arrow, Divider) are in the library under Lines, not in the flyout.
  const hidden = merged.variants.filter((variant) => variant.flyout === false);
  assertEquals(hidden.map((variant) => variant.id), ["line-curved", "line-divider"]);
  assert(hidden.every((variant) => variant.category === "Lines" && variant.tool === "connect"));
  assertEquals(merged.variants.at(-1)?.tool, "connect");
  // A preset arms the line with its own id; an outline the shape with its.
  assertEquals(merged.pick?.("line-arrow"), {
    command: "app.tool.set",
    input: { tool: "connect", variant: "arrow" },
  });
  assertEquals(merged.pick?.("rectangle"), {
    command: "app.tool.set",
    input: { tool: "shape", variant: "rectangle" },
  });
  // The face follows the tool in use: the line's while drawing a line.
  assertEquals(merged.face("connect").key, "L");
  assertEquals(merged.face("shape").label, "Shapes");
  assertEquals(merged.face("select", "line-arrow").key, "L");
  assertEquals(merged.press("connect"), { command: "app.tool.set", input: { tool: "connect" } });
});

Deno.test("shapes and lines: a choice that is no preset names none, and the fold needs both", () => {
  assertEquals(lineChoice("line-elbow"), "elbow");
  for (const choice of [undefined, "", "rectangle", "line", "LINE-arrow", "__proto__"]) {
    assertEquals(lineChoice(choice), undefined, String(choice));
  }
  assertEquals(lineChoice("line-"), "", "a bare prefix names no preset the line knows");
  const withBoth = foldLinesIntoShapes([SELECT_SLOT, SHAPES, LINE_SLOT], LINE_SLOT);
  assertEquals(withBoth.map((slot) => slot.id), ["select", "shape"]);
  const noShapes = foldLinesIntoShapes([SELECT_SLOT, LINE_SLOT], LINE_SLOT);
  assertEquals(noShapes.map((slot) => slot.id), ["select", "line"], "no Shapes slot keeps Line");
});
