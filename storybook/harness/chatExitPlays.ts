/// <reference lib="dom" />
/**
 * @module
 * The checks of the chat's exits and arrivals (the owner's feedback fb-mxd6igoe-fd825a): when the
 * chat changes shape, no part of it appears or vanishes in a single frame. Pressing Collapse, Close
 * or Float is watched frame by frame, and each part that leaves, arrives or settles must have an
 * opacity animation on it with the kit's duration and the right ends, the parts that leave must take
 * no press and be hidden from assistive technology while they do, and the composer, the live
 * control, must not. The checks read the animations the page has (`getAnimations`) and not a
 * computed opacity inside a band, since a band is missed by a frame that runs long on a busy
 * machine; the old behavior has no such animation on the parts it removed.
 */
import { DURATION, OPACITY } from "@notorious/ui/motion";
import { expectEqual, expectTrue } from "./assertions.ts";
import { field, host, settledIn, shapeOf } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import type { PlayContext } from "./storyTypes.ts";

type Context = PlayContext<ChatStoryArgs>;

/**
 * An opacity animation on a part: where it starts and ends and how long it takes.
 */
interface Motion {
  readonly from: number;
  readonly to: number;
  readonly duration: number;
}

/**
 * One frame's reading of a part and of the chat's host.
 */
interface Reading {
  /**
   * The opacity animations on the part in this frame; none when it is not drawn or not animated.
   */
  readonly motions: readonly Motion[];
  /**
   * Whether the part was in the page.
   */
  readonly drawn: boolean;
  /**
   * Whether the part, or a parent of it, was inert in this frame.
   */
  readonly inert: boolean;
  /**
   * Whether the part, or a parent of it, was hidden from assistive technology.
   */
  readonly hidden: boolean;
  /**
   * The shape the host said it was in.
   */
  readonly shape: string | null;
}

/**
 * The opacity animations on `element`, read from the page's animation list.
 */
function opacityMotions(element: Element): Motion[] {
  const found: Motion[] = [];
  for (const animation of element.getAnimations()) {
    const effect = animation.effect;
    const frames = effect instanceof KeyframeEffect ? effect.getKeyframes() : [];
    const opacities = frames.map((frame) => Number(frame["opacity"])).filter(Number.isFinite);
    const first = opacities[0];
    const last = opacities.at(-1);
    const duration = Number(animation.effect?.getTiming().duration);
    if (first !== undefined && last !== undefined && frames.some((frame) => "opacity" in frame)) {
      found.push({ from: first, to: last, duration });
    }
  }
  return found;
}

/**
 * The longest a reading goes on past its span for a part that has not appeared yet, in milliseconds.
 */
const LATE_FRAME_ALLOWANCE = 10_000;

/**
 * Reads `find`'s element once a frame for `span` milliseconds from now, starting with the frame the
 * press lands in. A part that is not in the page reads as not drawn. When `seen` is given the
 * reading goes on past `span`, up to `LATE_FRAME_ALLOWANCE` more, until the readings satisfy it, so a
 * machine whose frames run long still shows the part it was asked to catch.
 */
async function watch(
  context: Context,
  find: () => Element | null,
  span: number,
  seen?: (readings: readonly Reading[]) => boolean,
): Promise<Reading[]> {
  const readings: Reading[] = [];
  const start = performance.now();
  while (
    performance.now() - start < span ||
    (seen !== undefined && !seen(readings) &&
      performance.now() - start < span + LATE_FRAME_ALLOWANCE)
  ) {
    const part = find();
    readings.push({
      motions: part === null ? [] : opacityMotions(part),
      drawn: part !== null,
      inert: (part?.closest("[inert]") ?? null) !== null,
      hidden: (part?.closest("[aria-hidden='true']") ?? null) !== null,
      shape: shapeOf(context),
    });
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  }
  return readings;
}

/**
 * Whether some frame had the part drawn with an opacity animation from `from` to `to` over
 * `duration`, in a host in `shape` when one is named.
 */
function sawMotion(
  readings: readonly Reading[],
  want: Motion,
  shape?: string,
): boolean {
  return readings.some((one) =>
    (shape === undefined || one.shape === shape) &&
    one.motions.some((motion) =>
      motion.from === want.from && motion.to === want.to && motion.duration === want.duration
    )
  );
}

/**
 * The part of the chat's host that `selector` finds.
 */
function part(context: Context, selector: string): () => Element | null {
  return () => host(context)?.querySelector(selector) ?? null;
}

/**
 * The span to watch an exit over: its longest part, the backplate after the content has left, and a
 * few frames more.
 */
const EXIT_SPAN = DURATION["duration-fast"] + DURATION["duration-swap"] + 150;

/**
 * Presses the pill named `id`.
 */
function press(id: string): void {
  document.querySelector<HTMLElement>(`[data-chat-pill='${id}']`)?.click();
}

/**
 * Collapse: the panel's title row, its pills and its content each fade from 1 to 0 over
 * `duration-fast` while the backplate shrinks to the bar, take no press and are hidden from
 * assistive technology while they leave, and the composer is neither.
 */
export async function collapseFadesTheTitleRow(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "starts floating");
  const finders = [
    ["the pills", part(context, "[data-chat-pills]")],
    ["the title", part(context, "[data-chat-pills] > span")],
    ["the content", part(context, "[data-chat-body]")],
  ] as const;
  press("collapse");
  const readings = await Promise.all(finders.map(([, find]) => watch(context, find, EXIT_SPAN)));
  const out = { from: 1, to: 0, duration: DURATION["duration-fast"] };
  for (const [index, [name]] of finders.entries()) {
    const each = readings[index] ?? [];
    expectTrue(sawMotion(each, out), `${name} fade out over duration-fast, not left to vanish`);
  }
  const pills = readings[0] ?? [];
  expectTrue(pills.some((one) => one.inert && one.hidden), "the leaving pills take no press");
  expectTrue(await settledIn(context, "bar"), "and the chat ends as the bar");
  expectTrue((field(context)?.closest("[inert]") ?? null) === null, "the composer was never inert");
}

/**
 * Close, from the column or from full screen: the chat fades out over `duration-swap` with its title
 * row, takes no press while it does, and then the bar fades in over `duration-base`, in no frame
 * appearing at once.
 */
export async function closeFadesThenTheBarArrives(context: Context): Promise<void> {
  const start = context.args.start === "full_screen" ? "fullScreen" : "docked";
  expectTrue(await settledIn(context, start), "starts in the shape asked for");
  press("close");
  const arrival = { from: 0, to: 1, duration: DURATION["duration-base"] };
  const span = EXIT_SPAN + DURATION["duration-base"];
  const [readings, pills] = await Promise.all([
    watch(context, () => host(context), span, (so) => sawMotion(so, arrival, "bar")),
    watch(context, part(context, "[data-chat-pills]"), span),
  ]);
  const out = { from: 1, to: 0, duration: DURATION["duration-swap"] };
  expectTrue(sawMotion(readings, out, start), "the chat fades out over duration-swap");
  expectTrue(sawMotion(readings, arrival, "bar"), "the bar fades in, not in one frame");
  expectTrue(pills.some((one) => one.inert && one.hidden), "the leaving pills take no press");
  expectEqual(shapeOf(context), "bar", "and the chat ends as the bar");
}

/**
 * Float, from the column: the buttons are redrawn for the new shape, and the title row settles in
 * from `opacity-dimmed` to 1 over `duration-base`, so the row never changes in a single frame.
 */
export async function floatSettlesTheTitleRow(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "docked"), "starts docked");
  press("float");
  const readings = await watch(
    context,
    part(context, "[data-chat-pills]"),
    DURATION["duration-base"] + 100,
  );
  const settle = { from: OPACITY["opacity-dimmed"], to: 1, duration: DURATION["duration-base"] };
  expectTrue(sawMotion(readings, settle), "the title row settles in over duration-base");
}
