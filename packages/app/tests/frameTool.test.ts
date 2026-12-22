/**
 * @module
 * The frame tool on the rail (#86): its slot drawing the kit's Frame flyout as tiles, F opening the
 * flyout and keeping the last preset, a click with a preset placing its size from the pointer with
 * the preset stored, Custom placing the frame's own size about the pointer, a drag drawing any size
 * with no preset, and names from outside that are no preset. The frame's tool is the frames
 * plugin's, stood in for here (`frameStandIns.ts`); its choices and presets are tested there.
 */
import "./frameStandIns.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { NEW_FRAME_STYLE } from "@notorious/model/blocks";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { InputError, TOOL_INPUT } from "@notorious/commands";
import { FRAME_PRESETS } from "@notorious/model/blocks";
import { MAX_COORDINATE } from "@notorious/protocol";
import type { Tool } from "@notorious/canvas";
import { pickTool } from "../src/boardPort.ts";
import { addPlacement } from "../src/editing/entryRequests.ts";
import { addBlock } from "../src/edits.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { flyoutSections } from "../src/toolRail.tsx";
import { RAIL_SLOTS, slotOf } from "../src/toolSlots.ts";

/**
 * A controller that records each tool picked with its choice.
 */
function recordingController(): { picked: string[]; setTool(tool: Tool, variant?: string): void } {
  const picked: string[] = [];
  return {
    picked,
    setTool: (tool, variant) =>
      void picked.push(variant === undefined ? tool : `${tool} ${variant}`),
  };
}

Deno.test("frame tool: the slot draws the kit's Frame flyout of tiles and keeps its own face", () => {
  const slot = slotOf(RAIL_SLOTS, "frame");
  assert(slot !== undefined);
  assertEquals(slot.kitFlyout, "frame", "the kit's rail draws the Frame flyout");
  const sections = flyoutSections(slot);
  assertEquals(sections.length, 1);
  assertEquals(sections[0]?.kind, "tiles");
  // The slot keeps its own face whatever preset is in use.
  assertEquals(slot.face("frame", "a4"), { icon: "frame", label: "Frame", key: "F" });
  assertEquals(slot.pick?.("letter"), {
    command: "app.tool.set",
    input: { tool: "frame", variant: "letter" },
  });
});

Deno.test("frame tool: F only arms the tool, a preset picked is kept, and F uses it again", () => {
  const store = useBoardStore.getState();
  store.reset();
  const controller = recordingController();
  pickTool(controller, "frame");
  // As the reference whiteboard's F, a key arms the tool and opens nothing over the board (#1859).
  assertEquals(useBoardStore.getState().flyout, null, "F opens no flyout");
  pickTool(controller, "frame", "a4");
  assertEquals(useBoardStore.getState().railChoices["frame"], "a4");
  store.reset();
  pickTool(controller, "frame");
  assertEquals(controller.picked, ["frame", "frame a4", "frame a4"]);
  store.chooseVariant("frame", "custom");
});

Deno.test("frame tool: a click with a preset places its size from the pointer, with the preset", () => {
  assertEquals(addPlacement("frame", true, undefined, undefined, "a4"), {
    origin: { x: 0, y: 0 },
    width: 794,
    height: 1123,
    preset: "a4",
  });
  const added = addBlock(
    "frame",
    { x: 100, y: 50 },
    [],
    "f1",
    "",
    undefined,
    addPlacement("frame", true, undefined, undefined, "a4"),
  );
  assertEquals(added.calls[0]?.input, {
    block: {
      id: "f1",
      kind: "frame",
      x: 100,
      y: 50,
      w: 794,
      h: 1123,
      preset: "a4",
      style: NEW_FRAME_STYLE,
      title: "Frame 1",
    },
  });
  // Every preset but Custom places its size.
  for (const preset of FRAME_PRESETS) {
    const placed = addPlacement("frame", true, undefined, undefined, preset);
    assertEquals(placed.preset, preset === "custom" ? undefined : preset, preset);
  }
});

Deno.test("frame tool: Custom clicks to 720 by 460 about the pointer, and a drag draws any size", () => {
  assertEquals(addPlacement("frame", true, undefined, undefined, "custom"), {});
  assertEquals(addPlacement("frame", true), {});
  const custom = addBlock("frame", { x: 0, y: 0 }, [], "f1", "", undefined, {});
  assertEquals(custom.calls[0]?.input, {
    block: {
      id: "f1",
      kind: "frame",
      x: -360,
      y: -230,
      w: 720,
      h: 460,
      style: NEW_FRAME_STYLE,
      title: "Frame 1",
    },
  });
  // A drag draws its box, and a preset chosen does not ride along with it.
  assertEquals(addPlacement("frame", true, 500, 300, "a4"), {
    origin: { x: 0, y: 0 },
    width: 500,
    height: 300,
  });
  // Another kind's tool takes no preset, and a preset given to a note's add is left out.
  assertEquals(addPlacement("sticky", true, undefined, undefined, "a4"), {});
  const note = addBlock("note", { x: 0, y: 0 }, [], "n1", "", undefined, { preset: "a4" });
  assertEquals(note.calls[0]?.input, {
    block: { id: "n1", kind: "note", x: -160, y: -90, w: 320, h: 180, title: "" },
  });
});

Deno.test("frame tool: a preset frame at the edge of the board stays a whole number place", () => {
  const added = addBlock(
    "frame",
    { x: MAX_COORDINATE, y: -MAX_COORDINATE },
    [],
    "f1",
    "",
    undefined,
    addPlacement("frame", true, undefined, undefined, "tablet"),
  );
  assertEquals(added.calls[0]?.input, {
    block: {
      id: "f1",
      kind: "frame",
      x: MAX_COORDINATE,
      y: -MAX_COORDINATE,
      w: 834,
      h: 1194,
      preset: "tablet",
      style: NEW_FRAME_STYLE,
      title: "Frame 1",
    },
  });
});

Deno.test("hostile: a choice that is no preset places a Custom frame, and the command refuses it", async () => {
  await expectPrototypeUntouched(() => {
    for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "A4", "а4", "16:9", "slides"]) {
      assertEquals(addPlacement("frame", true, undefined, undefined, name), {});
    }
  });
  for (const variant of ["A4", "<script>", "a".repeat(65), "", "__proto__ x"]) {
    assertThrows(
      () => TOOL_INPUT.read({ tool: "frame", variant }, "input"),
      InputError,
      "variant",
      variant.slice(0, 20),
    );
  }
  assertEquals(TOOL_INPUT.read({ tool: "frame", variant: "ratio_16_9" }, "input"), {
    tool: "frame",
    variant: "ratio_16_9",
  });
});
