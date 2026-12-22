/**
 * @module
 * What a block link does while the frames are presented (#1253, ADR-0396): a link to a slide of
 * this board moves the presentation to it, any other link ends the presentation first so the jump
 * starts from the view it started from, and a link to blocks that are all gone leaves it as it is.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { movedPresentation } from "../src/presentBoardPart.ts";

/**
 * A fake of what a block link needs from the presented board.
 */
function presented(slides: readonly string[], blocks: readonly string[] = slides, active = true) {
  const log: string[] = [];
  const controller = {
    presenting: active,
    board: "board-1",
    block: (id: string) => (blocks.includes(id) ? { id } : undefined),
    presentation: {
      showFrame: (frame: string) => {
        log.push(`show ${frame}`);
        return slides.includes(frame);
      },
      leave: () => void log.push("leave"),
    },
  };
  return { controller, log };
}

Deno.test("presenting: a link to a slide moves to it, any other link ends the presentation first", () => {
  const slide = presented(["frame-2"]);
  assert(movedPresentation(slide.controller, "board-1", ["frame-2"]));
  assertEquals(slide.log, ["show frame-2"]);
  // Blocks that are no slide, or several blocks: the presentation ends, the jump goes on.
  const other = presented(["frame-2"], ["frame-2", "note-1"]);
  assertFalse(movedPresentation(other.controller, "board-1", ["note-1"]));
  assertEquals(other.log, ["show note-1", "leave"]);
  const several = presented(["frame-2"]);
  assertFalse(movedPresentation(several.controller, "board-1", ["frame-2", "frame-3"]));
  assertEquals(several.log, ["leave"]);
  // Another board ends it too; nothing presented leaves it alone.
  const away = presented(["frame-2"]);
  assertFalse(movedPresentation(away.controller, "board-2", ["frame-2"]));
  assertEquals(away.log, ["leave"]);
  const idle = presented(["frame-2"], ["frame-2"], false);
  assertFalse(movedPresentation(idle.controller, "board-1", ["frame-2"]));
  assertEquals(idle.log, []);
});

Deno.test("presenting: a link to blocks that are gone keeps the presentation going", () => {
  const gone = presented(["frame-2"], []);
  assertFalse(movedPresentation(gone.controller, "board-1", ["frame-2"]));
  assertEquals(gone.log, [], "the jump says the block is gone; the slide stays");
});
