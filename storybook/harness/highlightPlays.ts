/// <reference lib="dom" />
/**
 * @module
 * The highlight family on the board (#1809, #1914, design specification 4.15), played as a person
 * sees it: a person's hold stays still while an agent's hold breathes and the breath is absent
 * under reduced motion and at rest; find rings fade in over `duration-fast` on a note, a sticky
 * and a frame and land at once under reduced motion; and selected text is drawn in `text-selection`
 * in each of the 16 sticky colors, in the editor of a note and in a frame's title.
 */
import type { ScenePeer } from "@notorious/canvas";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, waitUntil } from "./editSteps.ts";
import { openBar, typeQuery } from "./findPlays.ts";
import { animationFrames, doubleClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { withReducedMotion } from "./storyMotion.ts";
import { STICKY_COLORS } from "@notorious/model/blocks";

/**
 * The agent that holds and the person who holds, by name.
 */
const AGENT = "Research agent";
const PERSON = "Ayo";

/**
 * How long a breath is watched: a little over one period of `duration-breath` (1,300 ms).
 */
const BREATH_WATCH_MS = 1_500;

/**
 * The opacity the overlay drew an agent's outline with at each frame over `ms` milliseconds.
 */
async function breathsOver(
  state: HarnessState,
  ms: number,
): Promise<readonly number[]> {
  const seen: number[] = [];
  const end = performance.now() + ms;
  while (performance.now() < end) {
    await animationFrames(1);
    seen.push(state.overlay()?.breath ?? 1);
  }
  return seen;
}

/**
 * The colors board framed with room above its first stickies for a chip.
 */
async function framedColors(): Promise<
  { readonly state: HarnessState; readonly first: string }
> {
  const state = await settledHarness();
  state.setCamera({ x: -100, y: -100, zoom: 0.8 });
  await animationFrames(2);
  const first = expectDefined(state.blocks()[0], "a first sticky").id;
  return { state, first };
}

/**
 * Holds the first sticky as `name` of `kind` and waits for the overlay to draw the hold.
 */
async function holdAs(
  state: HarnessState,
  first: string,
  name: string,
  kind: "person" | "agent",
): Promise<void> {
  state.lockBy(first, name, kind);
  await waitUntil(
    () =>
      (state.overlay()?.locks.length ?? 0) === 1 &&
      state.overlay()?.locks[0]?.name === name,
    `the hold of ${name} drawn`,
  );
}

/**
 * A person's hold: outlined with their name on the chip, never an agent's mark, and the outline
 * keeps one opacity however long it is watched.
 */
export async function personHoldStaysStill(): Promise<void> {
  const { state, first } = await framedColors();
  await holdAs(state, first, PERSON, "person");
  const lock = expectDefined(state.overlay()?.locks[0], "the hold");
  expectEqual(lock.agent === true, false, "a person's hold is not an agent's");
  const seen = await breathsOver(state, BREATH_WATCH_MS);
  expectTrue(
    seen.every((alpha) => alpha === 1),
    "a person's hold never breathes",
  );
}

/**
 * An agent's hold working: its outline breathes between half and full opacity over `duration-breath`;
 * released and at rest (its selection only) it holds still, and the picture ends there.
 */
export async function agentHoldBreathesAndRests(): Promise<void> {
  const { state, first } = await framedColors();
  await holdAs(state, first, AGENT, "agent");
  expectEqual(state.overlay()?.locks[0]?.agent, true, "the hold is an agent's");
  const working = await breathsOver(state, BREATH_WATCH_MS);
  const lowest = Math.min(...working);
  const highest = Math.max(...working);
  expectTrue(
    lowest >= 0.5 && highest <= 1,
    `the breath stays between 0.5 and 1 (${lowest}, ${highest})`,
  );
  expectTrue(
    lowest < 0.8,
    `the outline dims while it works (lowest ${lowest})`,
  );
  expectTrue(highest > 0.95, `and comes back to full (highest ${highest})`);
  await atRest(state, first);
  const resting = await breathsOver(state, 400);
  expectTrue(
    resting.every((alpha) => alpha === 1),
    "at rest the outline holds still",
  );
}

/**
 * Lets go of the hold and has the agent only select the sticky, which is its mark at rest.
 */
async function atRest(state: HarnessState, first: string): Promise<void> {
  state.lockBy(null);
  const agent: ScenePeer = {
    session: "agent-research",
    name: AGENT,
    kind: "agent",
    cursor: null,
    selection: [first],
  };
  state.peers([agent]);
  await waitUntil(
    () =>
      (state.overlay()?.locks.length ?? 0) === 0 &&
      (state.overlay()?.peerSelections?.length ?? 0) === 1,
    "the agent at rest: no hold, its selection drawn",
  );
}

/**
 * Under reduced motion an agent's hold never breathes: its outline is at one opacity throughout.
 */
export async function agentHoldUnderReducedMotion(): Promise<void> {
  await withReducedMotion(async () => {
    const { state, first } = await framedColors();
    await holdAs(state, first, AGENT, "agent");
    const seen = await breathsOver(state, BREATH_WATCH_MS);
    expectTrue(
      seen.every((alpha) => alpha === 1),
      "no breath under reduced motion",
    );
    expectEqual(
      state.overlay()?.locks[0]?.agent,
      true,
      "the agent's hold is still drawn",
    );
  });
}

/**
 * The find rings' opacity at each frame while `task` runs, counted only while a ring is drawn.
 */
async function ringAlphasWhile(
  state: HarnessState,
  task: () => Promise<void>,
): Promise<readonly number[]> {
  const seen: number[] = [];
  let running = true;
  const watch = (async () => {
    while (running) {
      await animationFrames(1);
      const frame = state.overlay();
      if ((frame?.found?.length ?? 0) > 0) seen.push(frame?.findAlpha ?? 1);
    }
  })();
  try {
    await task();
    await animationFrames(12);
  } finally {
    running = false;
    await watch;
  }
  return seen;
}

/**
 * The blocks a find is tried on, each with the word that matches only it: a note, a sticky and a
 * frame (by its name).
 */
const FIND_ON = [
  { id: "note-plan", word: "tram" },
  { id: "sticky-pack", word: "adapter" },
  { id: "frame-trip", word: "lisbon" },
] as const;

/**
 * Find rings land on a note, a sticky and a frame, each on its block's place, and they fade in
 * over `duration-fast` (an opacity seen between 0 and 1) before they are whole; under reduced
 * motion they are whole at once.
 */
export async function findRingsFadeInOnEachKind(): Promise<void> {
  const state = await settledHarness();
  await openBar();
  const [note, sticky, frame] = FIND_ON;
  const alphas = await ringAlphasWhile(state, () => typeQuery(note.word));
  expectTrue(alphas.length > 0, "a ring drawn for the note");
  expectTrue(
    alphas.some((alpha) => alpha > 0 && alpha < 1),
    `a ring part way in (${alphas})`,
  );
  expectEqual(alphas.at(-1), 1, "whole at the end");
  await expectRingOn(state, note.id);
  for (const next of [sticky, frame]) {
    await typeQuery(next.word);
    await waitUntil(
      () => (state.overlay()?.found?.length ?? 0) === 1,
      `a ring on ${next.id}`,
    );
    expectRingOn(state, next.id);
  }
}

/**
 * Under reduced motion the find rings are whole in the first frame they are drawn.
 */
export async function findRingsReducedMotion(): Promise<void> {
  await withReducedMotion(async () => {
    const state = await settledHarness();
    await openBar();
    const alphas = await ringAlphasWhile(
      state,
      () => typeQuery(FIND_ON[0].word),
    );
    expectTrue(alphas.length > 0, "a ring drawn");
    expectTrue(
      alphas.every((alpha) => alpha === 1),
      `whole at once (${alphas})`,
    );
    await expectRingOn(state, FIND_ON[0].id);
  });
}

/**
 * Whether the one ring the overlay draws sits on block `id`, where the block is.
 */
function ringIsOn(state: HarnessState, id: string): boolean {
  const rings = state.overlay()?.found ?? [];
  const block = state.block(id);
  const ring = rings[0];
  return rings.length === 1 && block !== undefined && ring !== undefined &&
    Math.abs(ring.rect.x - block.x) <= 1 &&
    Math.abs(ring.rect.y - block.y) <= 1;
}

/**
 * Waits for the one ring the overlay draws to sit on block `id`; a ring still on the block the
 * last word matched is waited out, and one that never moves fails with where it is.
 */
async function expectRingOn(state: HarnessState, id: string): Promise<void> {
  await waitUntil(
    () => ringIsOn(state, id),
    `one ring on ${id} (${JSON.stringify(state.overlay()?.found?.map((ring) => ring.rect))})`,
  );
}

/**
 * What the browser paints behind selected text inside `element`, as the page resolves the board's
 * `text-selection` token: `rgba(...)` text.
 */
function selectionPaint(element: Element): string {
  return getComputedStyle(element, "::selection").backgroundColor;
}

/**
 * The token's own value as the page resolves it, for comparing with what the browser paints.
 */
function tokenPaint(): string {
  const probe = document.createElement("span");
  probe.style.backgroundColor = "var(--text-selection)";
  document.body.append(probe);
  const value = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return value;
}

/**
 * Opens the editor of block `id`'s text, selects every letter and answers what is painted behind
 * them; the editor is closed again unless `close` is false.
 */
async function selectedTextPaint(
  state: HarnessState,
  id: string,
  field: "title" | "text",
  close = true,
) {
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  await doubleClickOnCanvas(state.canvas, {
    x: bounds.x + bounds.w / 2,
    y: bounds.y + bounds.h / 2,
  });
  const view = await editorOf(id, field);
  await waitUntil(() => view.hasFocus, `the ${field} editor focused`);
  view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
  await animationFrames(2);
  const painted = selectionPaint(view.contentDOM);
  if (close) {
    await pressOn(view, "Escape");
    await state.settled();
  }
  return painted;
}

/**
 * Selected text on each of the 16 sticky colors is painted in the one `text-selection` token, so
 * the text keeps its own ink on every paper (the 4.5 to 1 contrast on each color is held by the
 * kit's selection test).
 */
export async function selectedTextOnEveryStickyColor(): Promise<void> {
  const { state } = await framedColors();
  state.setCamera({ x: -20, y: -20, zoom: 0.5 });
  await animationFrames(2);
  const wanted = tokenPaint();
  expectTrue(
    wanted.startsWith("rgba("),
    `the token is translucent (${wanted})`,
  );
  for (const color of STICKY_COLORS) {
    const painted = await selectedTextPaint(state, `sticky-${color}`, "text");
    expectEqual(painted, wanted, `selected text on the ${color} sticky`);
  }
  // The board back where it was framed, and one sticky left open on its selected text for the picture.
  state.setCamera({ x: -20, y: -20, zoom: 0.5 });
  await animationFrames(2);
  await selectedTextPaint(state, "sticky-yellow", "text", false);
}

/**
 * Selected text in a note's editor is painted in the same token; the note is left open on its
 * selected text for the picture.
 */
export async function selectedTextInANote(): Promise<void> {
  const state = await settledHarness();
  const painted = await selectedTextPaint(state, "note-plan", "text");
  expectEqual(painted, tokenPaint(), "selected text in a note");
  const bounds = expectDefined(state.blockBounds("note-plan"), "the note");
  await doubleClickOnCanvas(state.canvas, {
    x: bounds.x + bounds.w / 2,
    y: bounds.y + bounds.h / 2,
  });
  const view = await editorOf("note-plan", "text");
  await waitUntil(() => view.hasFocus, "the note's editor focused");
  view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
  await animationFrames(2);
  expectEqual(
    selectionPaint(view.contentDOM),
    tokenPaint(),
    "selected text kept in the note",
  );
}

/**
 * How many agents hold a block each on the board the performance probe pans and zooms (#1914).
 */
export const AGENT_HOLDS = 50;

/**
 * On the largest board, 50 agents each hold one block, spread over the board so a hold is
 * on screen wherever the camera is, and the overlay draws every hold: the pan and zoom that follow
 * are read against `canvas.pan-zoom.fps` with the holds drawn.
 */
export async function fiftyAgentsHoldTheLargeBoard(): Promise<void> {
  const state = await settledHarness();
  const blocks = state.blocks();
  expectTrue(blocks.length >= AGENT_HOLDS, `a board of ${blocks.length} blocks`);
  // A step a little under an even share, so the holds do not all fall in one row of the grid.
  const step = Math.floor(blocks.length / AGENT_HOLDS) - 3;
  const held = Array.from(
    { length: AGENT_HOLDS },
    (_, at) => expectDefined(blocks[at * step], "a block to hold").id,
  );
  state.agentsHold(held);
  await waitUntil(
    () => state.overlay()?.locks.length === AGENT_HOLDS,
    `the overlay drawing ${AGENT_HOLDS} holds (${state.overlay()?.locks.length ?? 0} so far)`,
  );
}
