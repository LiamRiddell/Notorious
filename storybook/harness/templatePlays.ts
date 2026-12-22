/**
 * @module
 * The built-in templates story's check (#1008, ADR-0242): every block and line of every built-in
 * template is on the board, each frame's stickies inside it, and the board draws them.
 */
import { BUILT_IN_TEMPLATES } from "@notorious/model/fragment";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";

/**
 * Checks each built-in template's blocks and lines are all on the board, as the template holds
 * them, and that the canvas drew the board's first block.
 */
export async function everyBuiltInTemplateShows(): Promise<void> {
  const state = await settledHarness();
  const blocks = state.blocks();
  const lines = state.connectors();
  for (const template of BUILT_IN_TEMPLATES) {
    const mine = blocks.filter((block) => block.id.startsWith(`${template.id}-`));
    expectSameList(
      mine.map((block) => block.kind).sort(),
      template.fragment.blocks.map((block) => block.kind).sort(),
      `${template.name}'s blocks`,
    );
    // A frame's stickies sit inside it.
    for (const block of mine.filter((each) => each.parent !== null)) {
      const frame = expectDefined(
        mine.find((each) => each.id === block.parent),
        block.id,
      );
      expectTrue(
        block.x >= frame.x && block.y >= frame.y &&
          block.x + block.w <= frame.x + frame.w &&
          block.y + block.h <= frame.y + frame.h,
        `${block.id} inside ${frame.id}`,
      );
    }
    const joined = lines.filter((line) => line.id.startsWith(`${template.id}-`));
    expectTrue(
      joined.length === template.fragment.connectors.length,
      `${template.name}'s ${template.fragment.connectors.length} lines`,
    );
  }
  expectDefined(
    state.blockOnScreen(expectDefined(blocks[0], "a block").id),
    "the board drawn",
  );
}
