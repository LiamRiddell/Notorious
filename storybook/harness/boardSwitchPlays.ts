/// <reference lib="dom" />
/**
 * @module
 * The board switch story's play steps (#472): switching boards with the one kit card layer the
 * board screen keeps never mounts a card of another board. Each step watches every card element
 * added to the page from the switch on, and checks on every frame until the next board's cards
 * are drawn that no card of the board left is mounted: after a switch from a board fully drawn,
 * after a quick switch away and back, and after a switch while the first board still loads.
 */
import { expectSameList, expectTrue, StoryCheckError } from "./assertions.ts";
import { SWITCH_ATTRIBUTE, SWITCHED_BOARDS } from "./boardSwitchStory.tsx";
import { animationFrames } from "./gestures.ts";

/**
 * The longest a board may take to show its cards after a switch, in frames.
 */
const MOST_FRAMES = 600;

/**
 * The block ids of each of the two boards.
 */
const FIRST_IDS: ReadonlySet<string> = new Set(
  SWITCHED_BOARDS.first.board().blocks.map((block) => block.id),
);
const SECOND_IDS: ReadonlySet<string> = new Set(
  SWITCHED_BOARDS.second.board().blocks.map((block) => block.id),
);

/**
 * The kit card elements mounted on the page now.
 */
function mountedCards(): Element[] {
  return [...document.querySelectorAll("[data-block]")];
}

/**
 * The block ids of the kit cards mounted now.
 */
function mountedIds(): string[] {
  return mountedCards().map((card) => card.getAttribute("data-block") ?? "");
}

/**
 * Records the block id of every kit card element added to the page until `stop`.
 */
function watchAddedCards(): {
  readonly added: string[];
  readonly stop: () => void;
} {
  const added: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        const cards = [node, ...node.querySelectorAll("[data-block]")];
        for (const card of cards) {
          const id = card.getAttribute("data-block");
          if (id !== null) added.push(id);
        }
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return { added, stop: () => observer.disconnect() };
}

/**
 * Presses the story's switch button.
 */
function switchBoard(): void {
  const button = document.querySelector(`[${SWITCH_ATTRIBUTE}]`);
  expectTrue(button instanceof HTMLButtonElement, "the switch button");
  button.click();
}

/**
 * Whether the board labeled `label` is shown with every card of `ids` mounted.
 */
function boardDrawn(label: string, ids: ReadonlySet<string>): boolean {
  const region = document.querySelector(
    `[role="region"][aria-label="${label}"]`,
  );
  if (region?.getAttribute("data-harness-ready") !== "true") return false;
  const mounted = new Set(mountedIds());
  return [...ids].every((id) => mounted.has(id));
}

/**
 * Waits, a frame at a time, until the board labeled `label` shows every card of `ids`, and checks
 * on every one of those frames that no card of `left`, the board left, is mounted.
 */
async function untilDrawnWithout(
  label: string,
  ids: ReadonlySet<string>,
  left: ReadonlySet<string>,
): Promise<void> {
  for (let frame = 0; frame < MOST_FRAMES; frame++) {
    const stale = mountedIds().filter((id) => left.has(id));
    expectSameList(
      stale,
      [],
      `cards of the board left mounted at frame ${frame}`,
    );
    if (boardDrawn(label, ids)) return;
    await animationFrames(1);
  }
  throw new StoryCheckError(`${label} was not drawn within ${MOST_FRAMES} frames`);
}

/**
 * Checks that no card element added since a switch belongs to `left`.
 */
function expectNoneAdded(
  added: readonly string[],
  left: ReadonlySet<string>,
  what: string,
): void {
  expectSameList(
    added.filter((id) => left.has(id)),
    [],
    `${what}: cards of the board left added`,
  );
}

/**
 * Switches from the first board, fully drawn, to the second; then from the second away and
 * straight back. No card of the board left is mounted at any frame, and every card element of
 * the board shown before a quick switch back is a new one.
 */
export async function switchingShowsNoOtherBoard(): Promise<void> {
  const { first, second } = SWITCHED_BOARDS;
  await untilDrawnWithout(first.label, FIRST_IDS, SECOND_IDS);
  const watch = watchAddedCards();
  switchBoard();
  await Promise.resolve();
  await untilDrawnWithout(second.label, SECOND_IDS, FIRST_IDS);
  expectNoneAdded(watch.added, FIRST_IDS, "A to B");
  // Quick B to A to B: A is left before its scene drew anything.
  const before = mountedCards();
  watch.added.length = 0;
  switchBoard();
  switchBoard();
  await Promise.resolve();
  for (
    let frame = 0;
    frame < MOST_FRAMES && !boardDrawn(second.label, SECOND_IDS);
    frame++
  ) {
    expectTrue(
      before.every((card) => !card.isConnected),
      "no card of B kept across the switch",
    );
    expectSameList(
      mountedIds().filter((id) => FIRST_IDS.has(id)),
      [],
      "no card of A mounted",
    );
    await animationFrames(1);
  }
  watch.stop();
  expectNoneAdded(watch.added, FIRST_IDS, "B to A to B");
  expectTrue(boardDrawn(second.label, SECOND_IDS), "B drawn again");
}

/**
 * Switches while the first board is still loading (its scene not yet made): no card of the
 * first board is ever mounted from then on, and the second board is drawn.
 */
export async function switchingWhileLoadingShowsNoOtherBoard(): Promise<void> {
  const { second } = SWITCHED_BOARDS;
  const watch = watchAddedCards();
  const early = mountedCards();
  switchBoard();
  await Promise.resolve();
  await untilDrawnWithout(second.label, SECOND_IDS, FIRST_IDS);
  watch.stop();
  expectNoneAdded(watch.added, FIRST_IDS, "a switch while loading");
  expectTrue(
    early.every((card) => !card.isConnected),
    "no card mounted before the switch kept",
  );
}
