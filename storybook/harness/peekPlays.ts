/// <reference lib="dom" />
/**
 * @module
 * The peek of a collapsed card (#771, ADR-0189), on the one note board. Resting the pointer on a
 * collapsed card's header for 400 ms shows its body read-only over the board; moving off, pressing
 * and Escape close it; an open card, or a pointer passing through, opens none; and nothing is
 * drawn or waiting while the pointer is elsewhere.
 */
import { boardToScreen, PEEK_DELAY_MS } from "@notorious/canvas";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, hoverOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The note.
 */
const ID = "kind-note";

/**
 * The peek on the page, or null while none is drawn.
 */
function peekElement(): HTMLElement | null {
  const element = document.querySelector("[data-peek]");
  return element instanceof HTMLElement ? element : null;
}

/**
 * Where the middle of the note's header is on the canvas, whether the note is open or collapsed.
 */
function headerPoint(state: HarnessState): { x: number; y: number } {
  const block = expectDefined(state.block(ID), "the note");
  return boardToScreen(state.camera(), {
    x: block.x + block.w / 2,
    y: block.y + 28,
  });
}

/**
 * A place on the canvas away from the note.
 */
function awayPoint(state: HarnessState): { x: number; y: number } {
  const block = expectDefined(state.block(ID), "the note");
  return boardToScreen(state.camera(), {
    x: block.x + block.w + 400,
    y: block.y + block.h + 400,
  });
}

/**
 * Collapses the note as someone else, and waits for the card to be the header's height.
 */
async function collapseNote(state: HarnessState): Promise<void> {
  expectTrue(
    state.remote([{ command: "board.block.collapse", input: { ids: [ID] } }]),
    "the note collapsed",
  );
  await waitUntil(
    () => state.block(ID)?.collapsed === true,
    "the note collapsed",
  );
  await animationFrames(20);
}

/**
 * Rests the pointer on the collapsed note: nothing shows before the delay, the body shows after
 * it, placed at the card and out of the pointer's way, and moving off closes it.
 */
export async function peekOpensAfterTheDelay(): Promise<void> {
  const state = await settledHarness();
  await collapseNote(state);
  // Before the delay nothing shows; after it the peek is the note's body, placed at its corner.
  await hoverOnCanvas(state.canvas, headerPoint(state));
  await animationFrames(3);
  expectTrue(peekElement() === null, "no peek before the delay");
  await new Promise((resolve) => setTimeout(resolve, PEEK_DELAY_MS + 50));
  await waitUntil(() => peekElement() !== null, "the peek");
  const peek = expectDefined(peekElement() ?? undefined, "the peek");
  expectEqual(peek.getAttribute("data-peek"), ID, "the peek is the note's");
  expectEqual(peek.getAttribute("aria-hidden"), "true", "hidden from readers");
  expectEqual(
    getComputedStyle(peek).pointerEvents,
    "none",
    "it takes no pointer",
  );
  const text = expectDefined(state.block(ID), "the note").text;
  const first = text.split("\n")[0] ?? "";
  expectTrue(
    (peek.textContent ?? "").includes(first),
    `the peek shows the body (${peek.textContent})`,
  );
  const canvas = state.canvas.getBoundingClientRect();
  const box = peek.getBoundingClientRect();
  const block = expectDefined(state.block(ID), "the note");
  const at = boardToScreen(state.camera(), { x: block.x, y: block.y });
  expectTrue(
    Math.abs(box.left - (canvas.left + at.x)) < 2 &&
      Math.abs(box.top - (canvas.top + at.y)) < 2,
    "the peek starts at the card's corner",
  );
  expectTrue(
    box.height > 40,
    `the peek is taller than the header (${box.height})`,
  );
  await hoverOnCanvas(state.canvas, awayPoint(state));
  await waitUntil(
    () => peekElement() === null,
    "the peek closed on moving off",
  );
}

/**
 * Escape closes an open peek, and a press on the board closes it too.
 */
export async function peekClosesOnEscapeAndPress(): Promise<void> {
  const state = await settledHarness();
  await collapseNote(state);
  const header = headerPoint(state);
  await hoverOnCanvas(state.canvas, header);
  await waitUntil(() => peekElement() !== null, "the peek");
  await pressKey("Escape");
  await waitUntil(() => peekElement() === null, "Escape closing the peek");
  // The pointer has not moved, so the card does not peek again until it leaves and returns.
  await new Promise((resolve) => setTimeout(resolve, PEEK_DELAY_MS + 100));
  expectTrue(peekElement() === null, "it stays closed while the pointer rests");
  await hoverOnCanvas(state.canvas, awayPoint(state));
  await hoverOnCanvas(state.canvas, header);
  await waitUntil(() => peekElement() !== null, "the peek again");
  await clickOnCanvas(state.canvas, header);
  await waitUntil(() => peekElement() === null, "a press closing the peek");
  // The pointer leaves and the peek's closing has time to end, so the story's picture shows the
  // card closed on every machine, however slowly it draws (#1413).
  await hoverOnCanvas(state.canvas, awayPoint(state));
  await new Promise((resolve) => setTimeout(resolve, PEEK_DELAY_MS + 100));
  await animationFrames(2);
  expectTrue(peekElement() === null, "the peek stays closed once the pointer has left");
}

/**
 * An open card never peeks, and a pointer passing across a collapsed card without resting opens
 * none; with the pointer elsewhere nothing is drawn.
 */
export async function peekStaysClosedWhenNotAsked(): Promise<void> {
  const state = await settledHarness();
  await hoverOnCanvas(state.canvas, headerPoint(state));
  await new Promise((resolve) => setTimeout(resolve, PEEK_DELAY_MS + 150));
  expectTrue(peekElement() === null, "an open card does not peek");
  await collapseNote(state);
  await hoverOnCanvas(state.canvas, awayPoint(state));
  await hoverOnCanvas(state.canvas, headerPoint(state));
  await new Promise((resolve) => setTimeout(resolve, PEEK_DELAY_MS / 2));
  await hoverOnCanvas(state.canvas, awayPoint(state));
  await new Promise((resolve) => setTimeout(resolve, PEEK_DELAY_MS));
  expectTrue(peekElement() === null, "passing across a card opens no peek");
  expectEqual(
    document.querySelectorAll("[data-peek]").length,
    0,
    "nothing drawn while idle",
  );
}
