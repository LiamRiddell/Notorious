/// <reference lib="dom" />
/**
 * @module
 * The drop stories' plays (#195, ADR-0117): files dragged over the empty frame tint it and show an
 * outline where they land; text and a web address dropped there each become a note inside the
 * frame; and a picture dropped there becomes an image inside it.
 */
import { boardToScreen, type Point } from "@notorious/canvas";
import { NOTE } from "@notorious/model/blocks";
import { IMAGE } from "@notorious/plugin-images/model";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { fixturePicture } from "./pictureFixtures.ts";

/**
 * The empty frame of the frames board.
 */
const FRAME = "frame-empty";

/**
 * The middle of the empty frame, in the window's pixels.
 */
export function frameMiddle(state: HarnessState): Point {
  const frame = expectDefined(state.block(FRAME), FRAME);
  const screen = boardToScreen(state.camera(), {
    x: frame.x + frame.w / 2,
    y: frame.y + frame.h / 2,
  });
  const box = state.canvas.getBoundingClientRect();
  return { x: box.left + screen.x, y: box.top + screen.y };
}

/**
 * A drag event of `type` at `at` carrying `data`, sent to the canvas.
 */
export function sendDrag(
  state: HarnessState,
  type: string,
  at: Point,
  data: DataTransfer,
): DragEvent {
  const event = new DragEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: at.x,
    clientY: at.y,
    dataTransfer: data,
  });
  state.canvas.dispatchEvent(event);
  return event;
}

/**
 * Files dragged over the empty frame tint it and show where they land.
 */
export async function filesOverAFrame(): Promise<void> {
  const state = await settledHarness();
  const data = new DataTransfer();
  data.items.add(
    new File([new Uint8Array([1])], "photo.png", { type: "image/png" }),
  );
  const over = sendDrag(state, "dragover", frameMiddle(state), data);
  expectTrue(over.defaultPrevented, "the board takes the drag");
  await animationFrames(2);
  const overlay = state.overlay();
  expectTrue(
    overlay?.dropTarget !== null && overlay?.dropTarget !== undefined,
    "the frame tinted",
  );
  expectTrue(
    overlay?.draft !== null && overlay?.draft !== undefined,
    "an outline where it lands",
  );
}

/**
 * Text dropped on the empty frame becomes a note inside it, and a web address a link card (#181).
 */
export async function textAndLinkDropped(): Promise<void> {
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  const added = () => state.blocks().filter((block) => !before.has(block.id));
  // Plain text dropped on the frame becomes a note.
  const text = new DataTransfer();
  text.setData("text/plain", "Remember the milk");
  const dropped = sendDrag(state, "drop", frameMiddle(state), text);
  expectTrue(dropped.defaultPrevented, "the window never opens a drop");
  await waitUntil(() => added().length === 1, "a note of the text");
  // A web address dropped on the frame becomes a link card.
  const link = new DataTransfer();
  link.setData("text/uri-list", "https://example.com/plan");
  link.setData("text/plain", "Plan");
  sendDrag(state, "drop", frameMiddle(state), link);
  await waitUntil(() => added().length === 2, "a link card of the address");
  // Both blocks arrived in order, with the right content, inside the frame.
  const blocks = added();
  expectEqual(
    blocks.map((block) => block.kind).join(" "),
    `${NOTE.kind} linkCard`,
    "a note, a card",
  );
  expectEqual(blocks[0]?.text, "Remember the milk", "the note's text");
  expectEqual(
    blocks[1]?.href,
    "https://example.com/plan",
    "the card's address",
  );
  expectTrue(
    blocks.every((block) => block.parent === FRAME),
    "inside the frame",
  );
  expectEqual(
    state.overlay()?.dropTarget ?? null,
    null,
    "the tint gone after the drop",
  );
}

/**
 * A picture dropped on the empty frame becomes an image inside it, at its own size.
 */
export async function pictureDropped(): Promise<void> {
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  // Build a 400 by 300 picture and drop it as a file.
  const bytes = await fixturePicture({
    asset: `${"5b".repeat(32)}.png`,
    width: 400,
    height: 300,
  });
  const data = new DataTransfer();
  data.items.add(
    new File([new Uint8Array(bytes)], "photo.png", { type: "image/png" }),
  );
  sendDrag(state, "drop", frameMiddle(state), data);
  await waitUntil(
    () => state.blocks().some((block) => !before.has(block.id) && block.kind === IMAGE.kind),
    "an image added",
  );
  // The image sits inside the frame and keeps the picture's 4:3 proportions.
  const image = expectDefined(
    state.blocks().find((block) => !before.has(block.id)),
    "the image",
  );
  expectEqual(image.parent, FRAME, "inside the frame");
  expectEqual(
    Math.round((image.w / image.h) * 100),
    Math.round((4 / 3) * 100),
    "its proportions",
  );
}
