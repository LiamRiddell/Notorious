/**
 * @module
 * Export as image from the menus (#236, ADR-0203): `app.export.open` opens the export on a picture
 * of the blocks named, or of the selection with `format` png alone, and on the board's own export
 * with neither; a picture of one named frame takes the frame's name for its file, and nothing
 * else does. Hostile: blocks that are no ids, repeated, too many or empty, a format that is not
 * png, and frame names that would escape a folder or name a Windows device.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { InputError } from "@notorious/commands";
import { NO_STYLE } from "@notorious/model/blocks";
import { MAX_LOCK_BLOCKS } from "@notorious/protocol";
import { pictureName, SELECT_TO_EXPORT_IMAGE } from "../src/pictureName.ts";
import { canvasFileName } from "../src/exportDialog.tsx";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * A scene holding `blocks`, as `pictureName` reads it.
 */
function scene(blocks: readonly SceneBlock[]) {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  return { block: (id: string) => byId.get(id) };
}

/**
 * A block with its defaults filled in: a frame unless another kind is given.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id">): SceneBlock {
  return {
    kind: "frame",
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("export open: a picture of the blocks named, of the selection, or the board's export", () => {
  const { port, log } = recordingPort({ selection: [] });
  const commands = new PageCommands(port);
  commands.run("app.export.open", {});
  commands.run("app.export.open", { format: "png" });
  commands.run("app.export.open", { format: "png", blocks: ["f1", "f2"] });
  commands.run("app.export.open", { blocks: ["f1"] });
  assertEquals(log, [
    "export",
    "export picture selection",
    "export picture f1 f2",
    "export picture f1",
  ]);
});

Deno.test("export open: the text files of the selection open the dialog on Markdown or CSV (#2612)", () => {
  const { port, log } = recordingPort({ selection: [] });
  const commands = new PageCommands(port);
  commands.run("app.export.open", { format: "markdown", blocks: ["n1"] });
  commands.run("app.export.open", { format: "csv", blocks: ["t1", "f1"] });
  assertEquals(log, ["export picture n1 as markdown", "export picture t1 f1 as csv"]);
});

Deno.test("export open: hostile: blocks and formats out of shape are refused before anything opens", () => {
  const { port, log } = recordingPort({ selection: [] });
  const commands = new PageCommands(port);
  const many = Array.from({ length: MAX_LOCK_BLOCKS + 1 }, (_, at) => `b${at}`);
  for (
    const bad of [
      { format: "pdf" },
      { format: "PNG" },
      { format: "__proto__" },
      { blocks: [] },
      { blocks: ["a", "a"] },
      { blocks: "f1" },
      { blocks: [""] },
      { blocks: ["a b"] },
      { blocks: ["x".repeat(65)] },
      { blocks: many },
    ]
  ) {
    assertThrows(() => commands.run("app.export.open", bad), InputError, undefined);
  }
  assertEquals(log, []);
});

Deno.test("export open: one named frame names the file; anything else keeps the board's", () => {
  const blocks = [
    block({ id: "f1", title: "  Week one  " }),
    block({ id: "f2" }),
    block({ id: "s1", kind: "sticky", title: "Pack" }),
  ];
  assertEquals(pictureName(["f1"], scene(blocks)), "Week one");
  assertEquals(pictureName(["f2"], scene(blocks)), null, "an unnamed frame");
  assertEquals(pictureName(["s1"], scene(blocks)), null, "not a frame");
  assertEquals(pictureName(["f1", "f2"], scene(blocks)), null, "two blocks");
  assertEquals(pictureName(["gone"], scene(blocks)), null);
  assertEquals(pictureName([], scene(blocks)), null);
  assertEquals(pictureName(["f1"], null), null, "no board drawn");
  assertEquals(SELECT_TO_EXPORT_IMAGE, "Select items to export");
});

Deno.test("export open: hostile: a frame's name becomes a file name that stays in its folder", async () => {
  // `..`, folders, devices, look-alike dots and script-shaped text are made safe.
  assertEquals(canvasFileName("..", "png"), "Untitled.png");
  assertEquals(canvasFileName("../../etc/passwd", "png"), ".. .. etc passwd.png");
  assertEquals(canvasFileName("CON", "png"), "_CON.png");
  assertEquals(canvasFileName("lpt1", "png"), "_lpt1.png");
  assertEquals(canvasFileName("Plan. ", "png"), "Plan.png");
  assertEquals(canvasFileName("<script>alert(1)</script>", "png"), "script alert(1) script.png");
  assertEquals(canvasFileName("x".repeat(500), "png").length, 184);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const named = pictureName(["f"], scene([block({ id: "f", title: word })]));
      assertEquals(named, word.trim() === "" ? null : word.trim());
    }
  });
});
