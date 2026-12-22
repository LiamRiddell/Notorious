/// <reference lib="dom" />
/**
 * @module
 * Links to blocks (#225, ADR-0118): select a block, Copy link, and the link is kept by the harness
 * in place of the system clipboard, as text and an anchor titled by the block; then pan far away,
 * clear the selection and follow the link: the block is on screen and selected again. A link to a
 * board that is not in the vault is refused and said.
 */
import { readBlockLink } from "@notorious/protocol";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, waitForSteadyCamera } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * What the harness has said, oldest first.
 */
function said(state: HarnessState): string[] {
  return state.log().flatMap((event) => event.kind === "say" ? [event.message] : []);
}

/**
 * Whether a block's middle is inside the canvas.
 */
function onScreen(state: HarnessState, id: string): boolean {
  const middle = state.blockOnScreen(id);
  const { clientWidth, clientHeight } = state.canvas;
  return middle !== undefined && middle.x >= 0 && middle.y >= 0 &&
    middle.x <= clientWidth &&
    middle.y <= clientHeight;
}

/**
 * Copy link on a block, pan away, follow the link back to it.
 */
export async function copyLinkAndGoTo(): Promise<void> {
  const state = await settledHarness();
  const id = expectDefined(state.blocks()[0]?.id, "a block on the board");
  await state.run("board.selection.set", { ids: [id] });
  await state.run("app.selection.copy_link", {});
  await waitUntil(() => state.copiedLink() !== null, "the link copied");
  const copied = expectDefined(
    state.copiedLink() ?? undefined,
    "the copied link",
  );
  const link = expectDefined(
    readBlockLink(copied.text),
    `a block link, not ${copied.text}`,
  );
  expectSameList(link.blocks, [id], "the link names the block");
  expectTrue(
    copied.html.startsWith(`<a href="${copied.text}">`),
    `an anchor: ${copied.html}`,
  );
  await waitUntil(
    () => said(state).includes("Link copied"),
    "Link copied said",
  );
  // Far away, with nothing selected, the link brings the block back.
  await state.run("board.selection.clear", {});
  const camera = state.camera();
  state.setCamera({ ...camera, x: camera.x + 20_000, y: camera.y + 20_000 });
  await animationFrames(2);
  expectTrue(
    !onScreen(state, id),
    "the block off screen before following the link",
  );
  await state.run("app.view.go_to", { board: link.board, blocks: link.blocks });
  await waitForSteadyCamera(() => state.camera());
  expectTrue(
    onScreen(state, id),
    "the block on screen after following the link",
  );
  expectSameList(state.selection(), [id], "the block selected again");
  // A board that is not in the vault is refused.
  const elsewhere = "01JZZZZZZZZZZZZZZZZZZZZZZZ";
  expectTrue(link.board !== elsewhere, "the story's board is not the other");
  await state.run("app.view.go_to", { board: elsewhere, blocks: [id] });
  await waitUntil(
    () => said(state).includes("That board is not in this vault"),
    "the other board refused",
  );
  expectEqual(state.selection().length, 1, "the selection kept");
}
