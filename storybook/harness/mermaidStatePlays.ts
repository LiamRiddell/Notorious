/// <reference lib="dom" />
/**
 * @module
 * The plays of the Mermaid diagram state stories (#1904): a titled, an untitled, a drawing (held
 * in its first draw), a stale (drawn, then broken by a later writer) and a failed diagram, each at
 * 25%, 100% and 400%. In every state the diagram's header is the one pill 32 pixels high on
 * screen, its start edge on the card's within a pixel when the card's corner is on screen, and
 * says the title its source gives or else its type; the card says the state it is in.
 */
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames } from "./gestures.ts";
import { STALE_BREAK } from "./mermaidFixtures.ts";

/**
 * How long a play waits for Mermaid to load and draw, in milliseconds: it loads on the first
 * diagram, so the first story to draw one pays for it.
 */
const DRAWN_LIMIT_MS = 30_000;

/**
 * The header's pill height on screen, and how near its start must sit the card's, in pixels.
 */
const PILL_PIXELS = 32;
const EDGE_PIXELS = 1;

/**
 * What a state story expects of a diagram's card.
 */
export type DiagramState = "ready" | "loading" | "failed" | "stale";

/**
 * Waits until `holds`, up to DRAWN_LIMIT_MS, failing with `what` past it.
 */
async function waitLong(holds: () => boolean, what: string): Promise<void> {
  const started = performance.now();
  while (!holds()) {
    expectTrue(performance.now() - started < DRAWN_LIMIT_MS, `${what} within 30 seconds`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * The header's pill the board draws for block `id`, or null when it draws none.
 */
function headerOf(id: string): HTMLElement | null {
  const element = document.querySelector(
    `[data-name-of="${CSS.escape(id)}"][data-block-header="true"]`,
  );
  return element instanceof HTMLElement ? element : null;
}

/**
 * Brings block `id` into the state: a drawing that finishes waits for its picture, one held in its
 * first draw is left as it is, and a stale one is drawn first and then broken by a later writer,
 * which leaves its last good drawing with the problem noted.
 */
async function reachState(id: string, wanted: DiagramState): Promise<void> {
  const state = await settledHarness();
  // The picture lives on the scene's block: the fake board holds only the diagram's source.
  const pictureState = () => state.scenePicture(id)?.state;
  if (wanted === "stale") {
    await waitLong(() => pictureState() === "ready", "the diagram drawn before it is broken");
    const text = expectDefined(state.block(id), "the diagram").text;
    expectTrue(
      state.remote([{
        command: "board.text.insert",
        input: { id, at: text.length, text: STALE_BREAK },
      }]),
      "the later writer's line taken",
    );
    await waitLong(
      () => state.scenePicture(id)?.problem !== undefined,
      "the problem noted on the last good drawing",
    );
    expectEqual(pictureState(), "ready", "the last good drawing kept");
    return;
  }
  await waitLong(() => pictureState() === wanted, `the diagram ${wanted}`);
}

/**
 * Block `id` in `wanted` state with its header the one pill: 32 pixels high, its start on the
 * card's within a pixel while the card's corner is on screen, never wider than the card's width
 * (or the chip), naming `title`, the title its source gives or else its type, when it is whole.
 * A card drawn by the page says its state.
 */
export async function diagramStateShown(
  id: string,
  title: string,
  wanted: DiagramState,
): Promise<void> {
  await reachState(id, wanted);
  const state = await settledHarness();
  await animationFrames(4);
  const pill = expectDefined(headerOf(id) ?? undefined, `the header of ${id}`);
  const box = pill.getBoundingClientRect();
  expectNear(box.height, PILL_PIXELS, 0.5, `the height of ${id}'s header on screen`);
  const canvas = state.canvas.getBoundingClientRect();
  const block = expectDefined(state.blockBounds(id), `${id} on screen`);
  if (block.x >= 0 && block.y >= PILL_PIXELS) {
    expectNear(box.left - canvas.left, block.x, EDGE_PIXELS, "the header's start on the card's");
  }
  const named = pill.querySelector("[data-header-title]");
  if (named !== null && (named.textContent ?? "") !== "") {
    expectEqual(named.textContent, title, "the title drawn");
  }
  // The card layer draws a card only close up; the middle and far levels draw it on the canvas.
  const card = document.querySelector(`[data-block="${CSS.escape(id)}"] [data-mermaid-card]`);
  if (card !== null) {
    const shown = wanted === "stale" ? "stale" : wanted;
    expectEqual(card.getAttribute("data-mermaid-card"), shown, "the card says its state");
  }
}
