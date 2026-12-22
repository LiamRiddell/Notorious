/// <reference lib="dom" />
/**
 * @module
 * Play steps for a shape's outline cross fade and its translated name (#1895, `Blocks/Shape`):
 * switching the rectangle to a rhombus keeps the old outline drawn over the new while the two fade,
 * then only the rhombus; with less motion asked for, the rhombus is drawn at once and nothing
 * fades; and in the accented language the card's name and the board's mirror say the outline's
 * name in that language, never the English.
 */
import { accent } from "@notorious/i18n";
import { expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The shape the plays switch: the board's first, a rectangle.
 */
const SHAPE_ID = "shape-rectangle";

/**
 * The card the card layer drew for `id`, or null.
 */
function cardOf(id: string): Element | null {
  return document.querySelector(`[data-block="${CSS.escape(id)}"]`);
}

/**
 * The outline the card of `id` names, or null.
 */
function outlineOf(id: string): string | null {
  return cardOf(id)?.querySelector("[data-shape]")?.getAttribute("data-shape") ?? null;
}

/**
 * The old outline the card of `id` draws while it cross fades, or null.
 */
function leavingOf(id: string): Element | null {
  return cardOf(id)?.querySelector('[data-outline="leaving"]') ?? null;
}

/**
 * Switches the rectangle to a rhombus as Change shape does, once its card is drawn.
 */
async function switchToRhombus(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(() => outlineOf(SHAPE_ID) === "rectangle", "the rectangle's card");
  state.run("board.shape.switch", { ids: [SHAPE_ID], shape: "rhombus" });
}

/**
 * The old outline is drawn over the new while the two fade, then only the new one is.
 */
export async function outlineCrossFades(): Promise<void> {
  await switchToRhombus();
  await waitUntil(() => leavingOf(SHAPE_ID) !== null, "the old outline drawn over the new");
  const leaving = leavingOf(SHAPE_ID);
  expectTrue(
    leaving instanceof SVGElement && leaving.getAnimations().length > 0,
    "the old outline fades out",
  );
  expectTrue(outlineOf(SHAPE_ID) === "rhombus", "the card names the new outline");
  await waitUntil(() => leavingOf(SHAPE_ID) === null, "the old outline gone once it faded");
}

/**
 * With less motion asked for, the new outline is drawn at once and nothing fades.
 */
export async function reducedMotionSwapsAtOnce(): Promise<void> {
  await withReducedMotion(async () => {
    await switchToRhombus();
    await waitUntil(() => outlineOf(SHAPE_ID) === "rhombus", "the rhombus drawn");
    await animationFrames(2);
    expectTrue(leavingOf(SHAPE_ID) === null, "no old outline for less motion");
    const animated = [...(cardOf(SHAPE_ID)?.querySelectorAll("svg") ?? [])]
      .some((outline) => outline.getAnimations().length > 0);
    expectTrue(!animated, "no outline animates for less motion");
  });
}

/**
 * In the accented language, the rhombus's card and the board's mirror say "Shape, Rhombus" in it.
 */
export async function namesInTheLanguageShown(): Promise<void> {
  const state = await settledHarness();
  const id = "shape-rhombus";
  const name = accent("Shape, {shape}").replace(accent("{shape}"), accent("Rhombus"));
  const label = () => cardOf(id)?.querySelector("[data-shape]")?.getAttribute("aria-label");
  await waitUntil(() => label() === name, `the card named ${name}`);
  state.run("board.selection.set", { ids: [id] });
  const mirrored = () =>
    [...document.querySelectorAll("[data-board-mirror] [role=group]")]
      .some((entry) => entry.getAttribute("aria-label")?.includes(accent("Rhombus")) === true);
  await waitUntil(mirrored, `the mirror to name ${accent("Rhombus")}`);
  expectTrue(!document.body.innerHTML.includes("Shape, Rhombus"), "no English name left");
}
