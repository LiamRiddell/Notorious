/// <reference lib="dom" />
/**
 * @module
 * A note's own states and motion on its card (#1875, note.md sections 5 and 11): the lines a find
 * matched on `warning-soft` with the match shown marked current, the lines someone else changed
 * on `assistant-soft` for 4 seconds and then back, the peek growing from the header, and each
 * motion's reduced form.
 */
import { boardToScreen, NOTE_BODY_INSET, PEEK_DELAY_MS } from "@notorious/canvas";
import {
  expectDefined,
  expectNear,
  expectSameList,
  expectTrue,
  StoryCheckError,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, hoverOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { keyOnFocus } from "./railPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The card of block `id` on the page.
 */
function cardOf(id: string): HTMLElement {
  const card = document.querySelector(`[data-block="${id}"]`);
  if (!(card instanceof HTMLElement)) throw new StoryCheckError(`no card for ${id}`);
  return card;
}

/**
 * The rows of block `id`'s card that carry `attribute`, by their text.
 */
function rowsWith(id: string, attribute: string): string[] {
  return [...cardOf(id).querySelectorAll(`[${attribute}]`)].map((row) =>
    `${row.getAttribute(attribute)}: ${(row.textContent ?? "").trim()}`
  );
}

/**
 * Ctrl+F and "tower" on the small board: the plan note's second line is the match shown, on
 * `warning-soft`, its first line is not marked, and closing the bar takes the marks away.
 */
export async function findMarksNoteLines(): Promise<void> {
  await settledHarness();
  // Open the bar and type the words: the matched note marks its line before any step.
  await keyOnFocus("f", { ctrlKey: true });
  await waitUntil(() => document.querySelector("[data-find-bar] input") !== null, "the bar");
  const field = document.querySelector<HTMLInputElement>("[data-find-bar] input");
  if (field === null) throw new StoryCheckError("no find field");
  typeInto(field, "tower");
  await waitUntil(() => rowsWith("note-plan", "data-matched").length > 0, "the matched line");
  // Enter shows the first match, whose line becomes the current one, filled.
  await keyOnFocus("Enter");
  await waitUntil(
    () => rowsWith("note-plan", "data-matched")[0]?.startsWith("current") === true,
    "the match shown",
  );
  expectSameList(
    rowsWith("note-plan", "data-matched"),
    ["current: Book the Belem tower a week ahead."],
    "only the line holding the words is marked",
  );
  const row = expectDefined(
    cardOf("note-plan").querySelector("[data-matched]") ?? undefined,
    "the row",
  );
  expectTrue(
    getComputedStyle(row).backgroundColor !== "rgba(0, 0, 0, 0)",
    "the matched line is filled",
  );
  await keyOnFocus("Escape");
  await waitUntil(() => rowsWith("note-plan", "data-matched").length === 0, "the marks gone");
}

/**
 * Someone else adds a line to the note at rest: that line, and only it, takes the changed fill,
 * and gives it up after 4 seconds.
 */
export async function remoteChangeMarksTheLine(): Promise<void> {
  const state = await settledHarness();
  // What reaches a card in its first second is its own text, not a change (OWN_TEXT_MS).
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  expectTrue(
    state.remote([{
      command: "board.text.insert",
      input: { id: "kind-note", at: 0, text: "Taxi: 2 * 30\n" },
    }]),
    "the change sent",
  );
  await waitUntil(() => rowsWith("kind-note", "data-changed").length > 0, "the changed line");
  expectSameList(
    rowsWith("kind-note", "data-changed").map((row) => row.includes("Taxi")),
    [true],
    "only the new line is marked",
  );
  // The mark holds for 4 seconds, then goes.
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  expectTrue(rowsWith("kind-note", "data-changed").length === 1, "the mark holds a while");
  await waitUntil(
    () => rowsWith("kind-note", "data-changed").length === 0,
    "the mark gone after 4 seconds",
  );
}

/**
 * Collapses the note as someone else and rests the pointer on its header until the peek shows;
 * gives back the surface that grows.
 */
async function openPeek(state: HarnessState): Promise<HTMLElement> {
  state.remote([{ command: "board.block.collapse", input: { ids: ["kind-note"] } }]);
  await waitUntil(() => state.block("kind-note")?.collapsed === true, "the note collapsed");
  await animationFrames(20);
  const block = expectDefined(state.block("kind-note"), "the note");
  await hoverOnCanvas(
    state.canvas,
    boardToScreen(state.camera(), { x: block.x + block.w / 2, y: block.y + 28 }),
  );
  await new Promise((resolve) => setTimeout(resolve, PEEK_DELAY_MS + 50));
  await waitUntil(() => document.querySelector("[data-peek] > div") !== null, "the peek");
  const surface = document.querySelector("[data-peek] > div");
  if (!(surface instanceof HTMLElement)) throw new StoryCheckError("no peek surface");
  return surface;
}

/**
 * The keyframes of the motion running on `surface`, or none.
 */
function runningFrames(surface: HTMLElement): readonly Keyframe[] {
  const animation = surface.getAnimations()[0];
  const effect = animation?.effect;
  return effect instanceof KeyframeEffect ? effect.getKeyframes() : [];
}

/**
 * The peek grows from the header: it starts at `scale-menu-enter` from the top left and ends
 * where it is laid out.
 */
export async function peekGrowsFromItsHeader(): Promise<void> {
  const state = await settledHarness();
  const surface = await openPeek(state);
  const frames = runningFrames(surface);
  expectTrue(
    frames.some((frame) => String(frame["transform"] ?? "").includes("scale(0.96)")),
    `the peek grows from 0.96 (${JSON.stringify(frames)})`,
  );
  expectTrue(
    ["left top", "top left"].includes(surface.style.transformOrigin),
    `from the header's corner (${surface.style.transformOrigin})`,
  );
}

/**
 * With motion reduced the peek only fades in: no frame scales it.
 */
export async function peekFadesWhenReduced(): Promise<void> {
  await withReducedMotion(async () => {
    const state = await settledHarness();
    const surface = await openPeek(state);
    const frames = runningFrames(surface);
    expectTrue(
      frames.every((frame) => frame["transform"] === undefined),
      `no frame scales the peek (${JSON.stringify(frames)})`,
    );
  });
}

/**
 * The span that holds the result of the note's line `line`, by its place among the results.
 */
function resultSpan(id: string, position: number): HTMLElement {
  const spans = [...cardOf(id).querySelectorAll<HTMLElement>('[data-slot="swapped-result"]')];
  return expectDefined(spans[position], `result ${position} of ${id}`);
}

/**
 * Gives the note's first line a new result as the core would and waits for the card to show it.
 */
async function changeFirstResult(state: HarnessState, text: string): Promise<HTMLElement> {
  await waitUntil(
    () => cardOf("kind-note").querySelector("[data-slot=swapped-result]") !== null,
    "the results",
  );
  state.setResults("kind-note", [
    { line: 0, text, error: false },
    { line: 1, text: "675", error: false },
  ]);
  await waitUntil(() => resultSpan("kind-note", 0).textContent === text, "the new result");
  return resultSpan("kind-note", 0);
}

/**
 * A result that changes cross fades over `duration-swap` with a blur on `content.swap`; the first
 * draw and a result that reads the same do not move.
 */
export async function changedResultCrossFades(): Promise<void> {
  const state = await settledHarness();
  const first = resultSpan("kind-note", 0);
  expectTrue(first.getAnimations().length === 0, "the first draw does not animate");
  const changed = await changeFirstResult(state, "900");
  const frames = runningFrames(changed);
  expectTrue(
    frames.some((frame) => String(frame["filter"] ?? "").includes("blur")),
    `the changed result blurs in (${JSON.stringify(frames)})`,
  );
  expectTrue(
    resultSpan("kind-note", 1).getAnimations().length === 0,
    "the other result stays still",
  );
}

/**
 * With motion reduced a changed result is replaced at once: no animation runs on it.
 */
export async function changedResultIsAtOnceWhenReduced(): Promise<void> {
  await withReducedMotion(async () => {
    const state = await settledHarness();
    const changed = await changeFirstResult(state, "900");
    expectTrue(changed.getAnimations().length === 0, "no animation runs on the changed result");
  });
}

/**
 * With motion reduced a line that changed still takes its fill at once, and gives it up after the
 * 4 seconds with no fade running.
 */
export async function changedLineIsAtOnceWhenReduced(): Promise<void> {
  await withReducedMotion(remoteChangeMarksTheLine);
}

/**
 * The kit card's first row starts where the middle drawing starts its first line (#1838): the
 * row's top `NOTE_BODY_INSET.top` board units under the card's top and its text
 * `NOTE_BODY_INSET.x` from the card's side, whatever the zoom. Under the 35% swap the kit's cards
 * are not drawn, so the check holds that the board draws no card there and leaves the numbers to
 * the layout's unit test.
 */
export async function noteBodyStartsWhereTheCanvasDraws(id: string): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  if (!state.kitCardsDrawn()) {
    expectTrue(
      document.querySelector(`[data-block="${id}"]`) === null,
      "no kit card under the swap",
    );
    return;
  }
  // Measure the card and its first row in screen pixels, then divide by the zoom for board units.
  const zoom = state.camera().zoom;
  const card = cardOf(id).querySelector(".nui-item");
  const row = cardOf(id).querySelector(".nui-note-text, .nui-note-line, .nui-note-heading");
  if (!(card instanceof HTMLElement) || !(row instanceof HTMLElement)) {
    throw new StoryCheckError(`no card row for ${id}`);
  }
  const box = card.getBoundingClientRect();
  const first = row.getBoundingClientRect();
  expectNear((first.top - box.top) / zoom, NOTE_BODY_INSET.top, 0.5, "the first row's top");
  const side = parseFloat(getComputedStyle(row).paddingLeft);
  expectNear(
    (first.left - box.left) / zoom + side,
    NOTE_BODY_INSET.x,
    0.5,
    "the first row's text start",
  );
  expectNear(first.height / zoom, 24, 0.5, "one 24 row");
}
