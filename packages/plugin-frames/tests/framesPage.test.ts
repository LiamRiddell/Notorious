/**
 * @module
 * What the frames plugin hands the page (#1544, ADR-0364 addendum, ADR-0387): the frame kind,
 * whole, as one drawing and one view of the kind its manifest owns, the view holding the core's
 * definition, and its board commands, every one a command its manifest owns. It hands the model
 * nothing: the frame's definition is the core's. Composing the page with it leaves nothing out, and
 * composing again changes nothing. Hostile: the plugin is no other kind's owner, and no command it
 * hands in belongs to another plugin.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { BLOCK_KINDS, blockDefinition, FRAME } from "@notorious/model/blocks";
import { kindsOf, pluginOf, pluginOfCommand, pluginOfKind } from "@notorious/plugins";
import { composePage } from "@notorious/app/page";
import { FRAME_KIND, FRAMES_COMMANDS, FRAMES_PAGE, PACKAGE_NAME } from "../module.ts";
import { FRAME_DRAWING } from "../src/frameDrawing.ts";
import { FRAME_VIEW } from "../src/frameView.ts";
import { FRAME_VIEW_COMMANDS } from "../src/frameViewCommands.ts";
import { FramesPanel } from "../src/framesPanel.tsx";

Deno.test("the frames plugin hands the page the frame kind, whole, and its board commands", () => {
  assertEquals(FRAMES_PAGE.plugin, "frames");
  assert(FRAMES_PAGE.commands === FRAMES_COMMANDS);
  assertEquals(FRAMES_PAGE.blockKinds, [FRAME_KIND]);
  assert(FRAME_KIND.drawing === FRAME_DRAWING && FRAME_KIND.view === FRAME_VIEW);
  assertEquals([FRAME_KIND.kind, FRAME_DRAWING.kind, FRAME_VIEW.kind], ["frame", "frame", "frame"]);
  assert(FRAME_VIEW.definition === FRAME, "the core's definition, not a copy");
  assert(blockDefinition("frame") === FRAME, "the model knows the frame with no part joined");
  assertEquals(FRAMES_PAGE.model, undefined, "the frame's definition is the core's");
  assertEquals(
    Object.keys(FRAMES_PAGE.handlers ?? {}),
    FRAME_VIEW_COMMANDS.map((command) => command.name),
    "a handler for each of the person's frame view commands (ADR-0396)",
  );
  // The Frames panel is docked with the board's own panels, drawn only while the plugin is on.
  assertEquals(FRAMES_PAGE.boardPanels, [FramesPanel]);
  for (const part of ["boardPart", "boardViews", "viewMenu", "editMenu"] as const) {
    assertEquals(FRAMES_PAGE[part], undefined, part);
  }
  assert(Object.isFrozen(FRAMES_PAGE) && Object.isFrozen(FRAME_KIND));
});

Deno.test("the frames plugin's commands are the frame's nine board edits, then its view commands", () => {
  assertEquals(FRAMES_COMMANDS.plugin, "frames");
  assertEquals(FRAMES_COMMANDS.commands.map((command) => command.name), [
    "board.frame.preset",
    "board.frame.wrap",
    "board.frame.fit",
    "board.frame.hide",
    "board.frame.show",
    "board.frame.clip",
    "board.frame.reorder",
    "board.frame.organize",
    "board.frame.unwrap",
    ...FRAME_VIEW_COMMANDS.map((command) => command.name),
  ]);
  for (const command of FRAMES_COMMANDS.commands) {
    const view = FRAME_VIEW_COMMANDS.some((one) => one.name === command.name);
    assertEquals(command.kind, view ? "view" : "edit", command.name);
    assertEquals(pluginOfCommand(command.name), "frames", command.name);
  }
  assert(Object.isFrozen(FRAMES_COMMANDS) && Object.isFrozen(FRAMES_COMMANDS.commands));
});

Deno.test("the manifest names this package and owns the frame, and only the frame", () => {
  assertEquals(pluginOf("frames")?.codePackage, PACKAGE_NAME);
  assertEquals(kindsOf("frames"), ["frame"]);
  const owned = BLOCK_KINDS.filter((kind) => pluginOfKind(kind) === "frames");
  assertEquals(owned, (FRAMES_PAGE.blockKinds ?? []).map((part) => part.kind));
  // The presentations plugin depends on frames, and imports this package through its manifest.
  assert(pluginOf("presentations")?.dependsOn.includes("frames"));
});

Deno.test("composing the page with the frames plugin leaves nothing out, and twice changes nothing", () => {
  assertEquals(composePage([FRAMES_PAGE]), { handlers: [], repeated: [], kinds: [] });
  assertEquals(composePage([FRAMES_PAGE]), { handlers: [], repeated: ["frames"], kinds: [] });
});
