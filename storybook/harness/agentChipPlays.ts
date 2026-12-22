/// <reference lib="dom" />
/**
 * @module
 * An agent's name chip opens the agent chat (#1914, #3079): a press on the chip over an agent's
 * selection runs `app.chat.open` with the floating shape; a press on a person's chip, on the board
 * and on the place where an agent's chip was once it has left runs nothing, and nothing throws.
 */
import type { Point, ScenePeer } from "@notorious/canvas";
import { expectDefined, expectEqual, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { overlayPixel } from "./selectionPlays.ts";
import { NAME_PILL } from "../../packages/canvas/src/namePills.ts";
import { ringRect } from "../../packages/canvas/src/peerSelections.ts";
import { HEADER_CALLS } from "./boardHarness/harnessProps.ts";

/**
 * The two collaborators' names, as their chips read.
 */
const AGENT = "Research agent";
const PERSON = "Ayo";

/**
 * An agent who selects the first sticky of the colors board and a person who selects the second,
 * their chips apart: two collaborators on one block draw their chips one over the other, and what a
 * press there does is the agent chips' unit test's to prove.
 */
function peers(one: string, other: string): readonly ScenePeer[] {
  return [
    {
      session: "agent-research",
      name: AGENT,
      kind: "agent",
      cursor: null,
      selection: [one],
    },
    { session: "someone-else", name: PERSON, kind: "person", cursor: null, selection: [other] },
  ];
}

/**
 * A point on the chip of the collaborator called `name`, found by name because the overlay lists
 * the selections in an order of its own: the chip stands just above the top start of
 * the collaborator's own outermost ring (`ringRect`, as the overlay places it), so each collaborator's
 * chip is found at its own height, never at the topmost chip of them all. The point is checked on the
 * overlay's picture: the chip is solid there. Answers (-1, -1) when it is not.
 */
function chipPoint(state: HarnessState, name: string): Point {
  const shape = expectDefined(
    state.overlay()?.peerSelections?.find((each) => each.label === name),
    `the selection of ${name}`,
  );
  const around = ringRect(shape.bounds, shape.ring, state.camera());
  const point = {
    x: Math.round(around.x) + 6,
    y: Math.round(around.y - 2 - NAME_PILL.height / 2),
  };
  return overlayPixel(state, { x: point.x + 0.5, y: point.y + 0.5 })[3] === 255
    ? point
    : { x: -1, y: -1 };
}

/**
 * What a press at the canvas point `at` lands on, as the page names it: the element under it.
 */
function underPress(state: HarnessState, at: Point): string {
  const box = state.canvas.getBoundingClientRect();
  const found = document.elementFromPoint(box.left + at.x, box.top + at.y);
  if (found === null) return "nothing";
  const mark = found.getAttribute("data-slot") ?? found.getAttribute("data-block") ?? "";
  return `${found.tagName.toLowerCase()}.${String(found.className).slice(0, 40)} ${mark}`.trim();
}

/**
 * A point as text, rounded.
 */
function at(point: Point): string {
  return `(${Math.round(point.x)}, ${Math.round(point.y)})`;
}

/**
 * What a failed press on the agent's chip says: where the agent's chip was before the person's press,
 * where it moved to and where it was found again, the person's chip, the selection before and after
 * that press, and the element each press landed on.
 */
function chipFacts(facts: {
  readonly agentBefore: Point;
  readonly agentMoved: Point;
  readonly agentAt: Point;
  readonly personAt: Point;
  readonly selectionBefore: string;
  readonly selectionAfter: string;
  readonly personPress: string;
  readonly agentPress: string;
}): string {
  return `agent chip before the person's press ${at(facts.agentBefore)}, after ${
    at(facts.agentMoved)
  }, found again ${at(facts.agentAt)}; person's chip ${
    at(facts.personAt)
  }; selection before [${facts.selectionBefore}], after [${facts.selectionAfter}]; the person's press landed on ${facts.personPress}; the agent's on ${facts.agentPress}; commands asked ${
    JSON.stringify(HEADER_CALLS)
  }`;
}

/**
 * Presses the person's chip, which asks for nothing, then the agent's, which opens the chat,
 * and answers where the agent's chip was. A press on the person's chip may select the sticky under
 * it, and a selection of the watcher's own moves the collaborators' rings, and their chips, a step
 * out; it is cleared and the agent's chip found where it is drawn then. A failure says where the
 * chips were and moved, the selection and what each press landed on.
 */
async function pressBothChips(state: HarnessState): Promise<Point> {
  const personAt = chipPoint(state, PERSON);
  const agentBefore = chipPoint(state, AGENT);
  expectEqual(agentBefore.x >= 0, true, "the agent's chip found");
  // The person's press first: what it lands on and what it selects are kept for a failure's message.
  const selectionBefore = state.selection().join(",");
  const personPress = underPress(state, personAt);
  await clickOnCanvas(state.canvas, personAt);
  await animationFrames(2);
  expectEqual(HEADER_CALLS.length, 0, "a person's chip asks for nothing");
  const selectionAfter = state.selection().join(",");
  const agentMoved = chipPoint(state, AGENT);
  state.select([]);
  await animationFrames(3);
  const agentAt = chipPoint(state, AGENT);
  expectEqual(agentAt.x >= 0, true, "the agent's chip found again");
  const agentPress = underPress(state, agentAt);
  await clickOnCanvas(state.canvas, agentAt);
  const facts = {
    agentBefore,
    agentMoved,
    agentAt,
    personAt,
    selectionBefore,
    selectionAfter,
    personPress,
    agentPress,
  };
  await waitUntil(() => HEADER_CALLS.length === 1, "the chat asked to open").catch(
    (error: unknown) => {
      const said = error instanceof StoryCheckError ? error.message : String(error);
      throw new StoryCheckError(`${said} (${chipFacts(facts)})`);
    },
  );
  expectEqual(
    JSON.stringify(HEADER_CALLS),
    JSON.stringify([{ command: "app.chat.open", input: { shape: "floating" } }]),
    "the agent's chip opens the chat floating",
  );
  return agentAt;
}

/**
 * Presses on the agent's chip: the chat is asked to open; on the person's chip, on the board and,
 * once the agent has left, where its chip was: nothing is asked. It ends with both collaborators back, so
 * the picture shows their chips.
 */
export async function agentChipOpensItsThread(): Promise<void> {
  const state = await settledHarness();
  // The board's first stickies in view, with room above them for a chip, as the collaborators'
  // selections story brings them.
  state.setCamera({ x: -100, y: -100, zoom: 0.8 });
  await animationFrames(2);
  HEADER_CALLS.length = 0;
  const first = expectDefined(state.blocks()[0], "a first sticky").id;
  const second = expectDefined(state.blocks()[1], "a second sticky").id;
  state.peers(peers(first, second));
  await waitUntil(() => (state.overlay()?.peerSelections?.length ?? 0) === 2, "both selections");
  await animationFrames(2);
  const agentAt = await pressBothChips(state);
  // The agent leaves: where its chip was, a press opens nothing and throws nothing.
  HEADER_CALLS.length = 0;
  state.peers([]);
  await animationFrames(3);
  await clickOnCanvas(state.canvas, agentAt);
  await animationFrames(2);
  expectEqual(HEADER_CALLS.length, 0, "a chip that has gone asks for nothing");
  // The agent is back at rest, so the story's picture shows both chips over their rings.
  state.peers(peers(first, second));
  await waitUntil(
    () => (state.overlay()?.peerSelections?.length ?? 0) === 2,
    "both selections again",
  );
  await animationFrames(2);
}

/**
 * How far, in pixels, a point must be inside the visible part of a chip to be pressed there: a chip
 * seen only as a sliver at the edge of another is covered for a pointer, whose press has a tip of
 * its own, and the hit test's rectangle does not follow a chip's rounded corners.
 */
const MARGIN = 3;

/**
 * A point well inside the part of the chip of the collaborator called `name` that shows: the pixels
 * of the chip band above the collaborator's ring that are solid in the collaborator's own color,
 * which a chip drawn over it would have covered; of those, the ones with `MARGIN` pixels of
 * visible chip around them on every side, and the one among them nearest their middle. Answers
 * (-1, -1) when none is that far inside: the chip is covered.
 */
function visibleChipPoint(state: HarnessState, name: string): Point {
  const shape = expectDefined(
    state.overlay()?.peerSelections?.find((each) => each.label === name),
    `the selection of ${name}`,
  );
  const around = ringRect(shape.bounds, shape.ring, state.camera());
  const wanted = [(shape.color >> 16) & 255, (shape.color >> 8) & 255, shape.color & 255];
  const top = Math.round(around.y - 2 - NAME_PILL.height);
  const shown = new Set<string>();
  for (let y = top; y < top + NAME_PILL.height + 4; y++) {
    for (let x = Math.round(around.x) - 2; x < around.x + 240; x++) {
      const [red, green, blue, alpha] = overlayPixel(state, { x: x + 0.5, y: y + 0.5 });
      const near = [red, green, blue].every((value, at) =>
        Math.abs(value - (wanted[at] ?? 0)) < 12
      );
      if (alpha === 255 && near) shown.add(`${x},${y}`);
    }
  }
  // The pixels with a visible chip all round them, so a press is never on the edge where two chips
  // meet.
  const inside = [...shown].map((key) => key.split(",").map(Number)).flatMap(([x = 0, y = 0]) =>
    [-MARGIN, 0, MARGIN].every((dx) =>
        [-MARGIN, 0, MARGIN].every((dy) => shown.has(`${x + dx},${y + dy}`))
      )
      ? [{ x, y }]
      : []
  );
  if (inside.length === 0) return { x: -1, y: -1 };
  const middle = {
    x: inside.reduce((sum, point) => sum + point.x, 0) / inside.length,
    y: inside.reduce((sum, point) => sum + point.y, 0) / inside.length,
  };
  const distance = (point: Point) => Math.hypot(point.x - middle.x, point.y - middle.y);
  return inside.reduce((best, point) => distance(point) < distance(best) ? point : best);
}

/**
 * With the agent and the person on one block, their chips are drawn one over the other. Each is
 * pressed where it shows, and the one on top there is the one that answers: the agent's chip opens
 * the chat, the person's opens nothing, whichever is drawn over the other. A chip a later one
 * covers wholly is not pressed; both kinds must have been pressed by the end.
 */
async function pressWhereEachChipShows(state: HarnessState, first: string): Promise<void> {
  const pressed = new Set<string>();
  for (const reversed of [false, true]) {
    const both = peers(first, first);
    state.peers(reversed ? both.toReversed() : both);
    const drawn = reversed ? "the person's, then the agent's" : "the agent's, then the person's";
    await waitUntil(() => (state.overlay()?.peerSelections?.length ?? 0) === 2, "both selections");
    await animationFrames(2);
    for (const name of [AGENT, PERSON]) {
      // A chip a later one covers wholly shows nowhere and is left out; the rest are pressed.
      const at = visibleChipPoint(state, name);
      if (at.x < 0) continue;
      HEADER_CALLS.length = 0;
      await clickOnCanvas(state.canvas, at);
      await animationFrames(2);
      const wanted = name === AGENT ? "app.chat.open" : null;
      expectEqual(
        HEADER_CALLS[0]?.command ?? null,
        wanted,
        `a press where ${name}'s chip shows, at ${at.x}, ${at.y}, chips drawn ${drawn}`,
      );
      pressed.add(name);
    }
  }
  expectEqual(
    [...pressed].sort().join(", "),
    [AGENT, PERSON].sort().join(", "),
    "both kinds pressed",
  );
  HEADER_CALLS.length = 0;
}

/**
 * Two collaborators on one block draw their chips one over the other: the chip on top answers a
 * press (design specification 4.15, #1914).
 */
export async function overlappingChipsAnswerByTheTopOne(): Promise<void> {
  const state = await settledHarness();
  state.setCamera({ x: -100, y: -100, zoom: 0.8 });
  await animationFrames(2);
  const first = expectDefined(state.blocks()[0], "a first sticky").id;
  await pressWhereEachChipShows(state, first);
}

/**
 * Presses `key` on `target` as a keyboard does, and lets the page settle.
 */
async function keyOn(target: Element, key: string, shiftKey = false): Promise<void> {
  const fields = { key, shiftKey, bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(new KeyboardEvent("keydown", fields));
  target.dispatchEvent(new KeyboardEvent("keyup", fields));
  await animationFrames(3);
}

/**
 * The agent chip button the keyboard is on, or null.
 */
function chipButtonOn(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && active.hasAttribute("data-agent-chip") ? active : null;
}

/**
 * The screen rectangle the overlay rings, or null while no chip is ringed.
 */
function ringedChip(state: HarnessState) {
  return state.overlay()?.chipFocus ?? null;
}

/**
 * How opaque the overlay is at a point, 0 to 255, read from the picture the overlay drew.
 */
function ringAlpha(state: HarnessState, at: Point): number {
  return overlayPixel(state, { x: at.x + 0.5, y: at.y + 0.5 })[3];
}

/**
 * An agent's chip from the keyboard (#1914): Tab on the board's stop reaches the chip, which is
 * ringed in the selection color on the board; Enter on it, which a browser turns into the
 * button's click, opens the chat floating; Escape goes back to the stop and the ring leaves; and a
 * chip whose agent has just left is ringed no more and opens nothing, and the keyboard back on the
 * stop finds it gone.
 */
export async function agentChipFromTheKeyboard(): Promise<void> {
  const state = await settledHarness();
  state.setCamera({ x: -100, y: -100, zoom: 0.8 });
  await animationFrames(2);
  HEADER_CALLS.length = 0;
  const first = expectDefined(state.blocks()[0], "a first sticky").id;
  const second = expectDefined(state.blocks()[1], "a second sticky").id;
  state.select([]);
  state.peers(peers(first, second));
  await waitUntil(() => (state.overlay()?.peerSelections?.length ?? 0) === 2, "both selections");
  await animationFrames(2);
  const stop = document.querySelector<HTMLElement>('[data-board-focus][role="application"]');
  const keyboard = expectDefined(stop ?? undefined, "the board's stop");
  keyboard.focus();
  await keyOn(keyboard, "Tab");
  await waitUntil(() => chipButtonOn() !== null, "Tab reaching the agent's chip");
  const button = expectDefined(chipButtonOn() ?? undefined, "the chip's button");
  expectEqual(
    document.querySelectorAll("[data-agent-chip]").length,
    1,
    "one stop for the one agent, none for a person's chip",
  );
  await waitUntil(() => ringedChip(state) !== null, "the ring on the chip");
  const chip = expectDefined(ringedChip(state) ?? undefined, "the ringed chip");
  // The ring's line stands 4 px out from the chip's top edge, in the middle of its width.
  const onRing = { x: Math.round(chip.x + chip.w / 2), y: Math.round(chip.y) - 4 };
  expectEqual(ringAlpha(state, onRing) > 0, true, "the ring drawn above the chip");
  // Enter on a button is its click in a browser; a synthetic key makes none, so the click is made.
  button.click();
  await waitUntil(() => HEADER_CALLS.length === 1, "the chat asked to open");
  expectEqual(
    JSON.stringify(HEADER_CALLS),
    JSON.stringify([{ command: "app.chat.open", input: { shape: "floating" } }]),
    "Enter on the chip opens the chat floating",
  );
  await chipLeaves(state, keyboard, button, [first, second]);
}

/**
 * The second half of the chip's keyboard play: Escape takes the ring off, an agent that leaves
 * takes its chip and its ring with it, and the agent returns for the picture.
 */
async function chipLeaves(
  state: HarnessState,
  keyboard: HTMLElement,
  button: HTMLElement,
  [first, second]: readonly [string, string],
): Promise<void> {
  // Escape returns to the stop and the ring leaves.
  await keyOn(button, "Escape");
  await waitUntil(() => document.activeElement === keyboard, "Escape back on the board's stop");
  await waitUntil(() => ringedChip(state) === null, "the ring taken off");
  // Back on the chip, then the agent leaves: nothing is ringed, and a press on the button that
  // was offered a moment ago opens nothing and throws nothing.
  await keyOn(keyboard, "Tab");
  await waitUntil(() => ringedChip(state) !== null, "the ring on the chip again");
  const stale = expectDefined(chipButtonOn() ?? undefined, "the chip's button again");
  HEADER_CALLS.length = 0;
  state.peers([]);
  await waitUntil(() => ringedChip(state) === null, "no ring for an agent that left");
  stale.click();
  await animationFrames(2);
  expectEqual(HEADER_CALLS.length, 0, "a chip that has gone asks for nothing");
  // The keyboard back on the stop reads the chips again: none is left, and Tab goes nowhere.
  await keyOn(stale, "Escape");
  await waitUntil(
    () => document.querySelectorAll("[data-agent-chip]").length === 0,
    "the chip's button gone once the keyboard is back on the stop",
  );
  await keyOn(keyboard, "Tab");
  expectEqual(chipButtonOn(), null, "Tab finds no chip of an agent that left");
  // The agent is back at rest, so the picture shows both chips and, after Tab, the ring.
  state.peers(peers(first, second));
  await waitUntil(() => (state.overlay()?.peerSelections?.length ?? 0) === 2, "both again");
  keyboard.blur();
  keyboard.focus();
  await waitUntil(
    () => document.querySelectorAll("[data-agent-chip]").length === 1,
    "the agent's chip offered again",
  );
  await keyOn(keyboard, "Tab");
  await waitUntil(() => ringedChip(state) !== null, "the ring on the chip for the picture");
}
