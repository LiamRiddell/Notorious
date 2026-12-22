/// <reference lib="dom" />
/**
 * @module
 * Link to (#226, ADR-0119) on the small board, in both themes:
 * - Link to opens a field above the selection, which refuses `javascript:` with its reason.
 * - A block link typed there links the block, which then shows a link badge.
 * - Open link follows it to the linked block.
 * - A web link asks before its site opens, then opens in the browser (kept by the harness) without
 *   asking again, pressed from its badge.
 */
import { linkBadgeRect } from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";
import { formatBlockLink } from "@notorious/protocol";
import {
  expectDefined,
  expectEqual,
  expectSameList,
  expectTrue,
  StoryCheckError,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, waitForSteadyCamera } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { expectKitRadius, expectKitShadow, expectKitType } from "./kitSurfaceChecks.ts";

/**
 * The board id a story with no vault of its own links by (boardKinds/harnessMenusAndLinks.tsx).
 */
const STORY_BOARD = "01JHARNESSBARD000000000000";

/**
 * The Link to field's input, once it is open.
 */
async function linkInput(): Promise<HTMLInputElement> {
  await waitUntil(
    () => document.querySelector("[data-link-field] input") !== null,
    "the field",
  );
  const input = document.querySelector("[data-link-field] input");
  if (!(input instanceof HTMLInputElement)) {
    throw new StoryCheckError("the field has no input");
  }
  return input;
}

/**
 * Types `text` into the field and presses Enter.
 */
async function enter(text: string): Promise<void> {
  const input = await linkInput();
  typeInto(input, text);
  await animationFrames(1);
  input.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    }),
  );
  await animationFrames(2);
}

/**
 * Opens Link to on `id` alone.
 */
async function linkTo(state: HarnessState, id: string): Promise<void> {
  await state.run("board.selection.set", { ids: [id] });
  await state.run("app.selection.link_to", {});
}

/**
 * The open Link to field is a popover, so a container: the kit's radius-xl and float shadow in
 * the story's theme, and its refusal in text-small (#1180).
 */
function linkFieldTakesTheKitsLook(): void {
  const field = expectDefined(
    document.querySelector("[data-link-field]") ?? undefined,
    "the field",
  );
  expectKitRadius(field, "--radius-island", "the Link to popover");
  expectKitShadow(field, "--shadow-float-raised", "the Link to popover");
  const refusal = expectDefined(
    field.querySelector("[role=alert]") ?? undefined,
    "the refusal",
  );
  expectKitType(refusal, "text-small", "the refusal");
}

/**
 * Link a sticky to a note and follow it; refuse `javascript:`; ask once before a site opens.
 */
export async function linkAndFollow(): Promise<void> {
  const state = await settledHarness();
  const cards = state.blocks().filter((block) => blockDefinition(block.kind)?.canContain !== true);
  const [from, to] = cards.map((block) => block.id);
  const source = expectDefined(from, "a block to link");
  const target = expectDefined(to, "a block to link to");
  // A script address is refused in the field, which stays open, and links nothing.
  await linkTo(state, source);
  await enter("javascript:alert(1)");
  await waitUntil(
    () => document.querySelector("[data-link-field] [role=alert]") !== null,
    "refused",
  );
  expectEqual(state.block(source)?.href, undefined, "nothing linked");
  linkFieldTakesTheKitsLook();
  // A block link is kept, and the block shows its badge.
  const link = expectDefined(
    formatBlockLink(STORY_BOARD, [target]),
    "a block link",
  );
  await enter(link);
  await waitUntil(() => state.block(source)?.href === link, "the block linked");
  expectTrue(
    document.querySelector("[data-link-field]") === null,
    "the field closed",
  );
  await waitUntil(
    () => (state.overlay()?.linkBadges?.length ?? 0) > 0,
    "a link badge drawn",
  );
  // Open link follows it to the linked block.
  await state.run("app.link.follow", { block: source });
  await waitForSteadyCamera(() => state.camera());
  expectSameList(state.selection(), [target], "the linked block selected");
  await webLinkAsksOnce(state, target);
}

/**
 * A web link asks before its site opens; Open opens it; the badge then opens it without asking.
 */
async function webLinkAsksOnce(state: HarnessState, id: string): Promise<void> {
  await linkTo(state, id);
  await enter("https://Example.com/plan");
  await waitUntil(
    () => state.block(id)?.href === "https://example.com/plan",
    "the web link kept",
  );
  await state.run("app.link.follow", { block: id });
  await waitUntil(
    () => document.querySelector("[data-link-address]") !== null,
    "the question",
  );
  const open = [...document.querySelectorAll("button")].find((button) =>
    button.textContent === "Open"
  );
  expectDefined(open, "the Open button").click();
  await waitUntil(() => state.openedLinks().length === 1, "the link opened");
  // The question leaves with its exit motion, and its exit copy is drawn a moment after the press,
  // so one frame passes before it is looked for. The badge is pressed once it has gone, so a
  // question still showing is a new one.
  await animationFrames(1);
  await waitUntil(
    () => document.querySelector("[data-link-address]") === null,
    "the question gone",
  );
  // Pressing its badge opens it again, without asking.
  // The badge sits inside the block's bottom right corner (#1894); the block's bounds are already
  // on screen, so the badge's place is read with a camera that moves nothing.
  const bounds = expectDefined(state.blockBounds(id), "the block on screen");
  const badge = linkBadgeRect(bounds, { x: 0, y: 0, zoom: 1 });
  await clickOnCanvas(state.canvas, { x: badge.x + badge.w / 2, y: badge.y + badge.h / 2 });
  await waitUntil(
    () => state.openedLinks().length === 2,
    "opened from its badge",
  );
  expectTrue(
    document.querySelector("[data-link-address]") === null,
    "not asked again",
  );
  expectSameList(
    state.openedLinks(),
    ["https://example.com/plan", "https://example.com/plan"],
    "opened",
  );
}
