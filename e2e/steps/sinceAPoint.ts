/**
 * @module
 * The steps about what others changed on a board since a point (#4327, ADR-0712). The agent works
 * through its own tools, Sam through the board's commands, and Ana as a second person on the board
 * or on her own device. No screen shows Sam the list yet (#4333), so listing asks the core. An
 * agent that lists the changes itself is in `changedSince.ts`.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import type { BlockView } from "@notorious/protocol";
import { SinceAPoint } from "../hands/sinceAPoint.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";
import { agentDoes } from "./undoing.ts";

/**
 * The stickies the board starts with, and the ones the agent adds.
 */
const FIRST = "first";
const SECOND = "second";
const THIRD = "third";
const FOURTH = "fourth";
const ADDED = "added";
const LINE = "line";

/**
 * How far to the right a moved sticky goes.
 */
const MOVED_TO = 2_000;

/**
 * A sticky that reads its own id, in its own place beside the others.
 */
function sticky(id: string, place: number): Record<string, unknown> {
  return { id, kind: "sticky", x: place * 300, y: 0, w: 200, h: 200, text: id };
}

/**
 * The block `id` as it is on Sam's board now, or undefined when it is not there.
 */
async function blockNow(world: World, id: string): Promise<BlockView | undefined> {
  return (await world.boardNow()).blocks.find((block) => block.id === id);
}

/**
 * The agent adds the sticky `id`.
 */
function agentAdds(world: World, id: string): Promise<void> {
  const landed = async () => await blockNow(world, id) !== undefined;
  return agentDoes(world, "board.block.add", { block: sticky(id, 5) }, landed);
}

/**
 * The agent removes the block `id`.
 */
function agentRemoves(world: World, id: string): Promise<void> {
  const landed = async () => await blockNow(world, id) === undefined;
  return agentDoes(world, "board.block.remove", { id }, landed);
}

/**
 * The agent moves the block `id`.
 */
function agentMoves(world: World, id: string): Promise<void> {
  const landed = async () => (await blockNow(world, id))?.x === MOVED_TO;
  return agentDoes(world, "board.block.move", { id, x: MOVED_TO, y: 0 }, landed);
}

/**
 * The agent writes `text` at the start of the block `id`.
 */
function agentWrites(world: World, id: string, text: string): Promise<void> {
  const landed = async () => (await blockNow(world, id))?.text.startsWith(text) ?? false;
  return agentDoes(world, "board.text.insert", { id, at: 0, text }, landed);
}

/**
 * The rows listed, each as `writer: block or line, its id, what happened`, in the order of their
 * words.
 */
function rowsListed(world: World): string[] {
  return world.hands(SinceAPoint).page.rows
    .map(({ writer, of, item, kinds }) =>
      `${writer?.name ?? "nobody"}: ${of} ${item} ${kinds.join(" and ")}`
    )
    .sort();
}

/**
 * How far ahead of the clock the board can keep the time of a change, in milliseconds. A move at 23.6
 * seconds is kept as 24.
 */
const KEPT_TO_MS = 500;

/**
 * Adds to `steps` the board, its point, and what the agent alone changed after it.
 */
function agentChangedSteps(steps: StepTable<World>): void {
  steps.defineStep("a point on the board {string}", async (world, args) => {
    await world.makeBoard(textAt(args, 0));
    const stickies = [FIRST, SECOND, THIRD, FOURTH].map(sticky);
    await world.sets(stickies.map((block) => ({ command: "board.block.add", input: { block } })));
    await world.hands(SinceAPoint).takesPoint();
  });
  steps.defineStep(
    "the agent {string} has edited one sticky five times since",
    async (world, args) => {
      await world.connectAgent(textAt(args, 0), "writer");
      // Each is a call of its own, so the history holds five edits and not one.
      for (const words of ["one ", "two ", "three ", "four ", "five "]) {
        await agentWrites(world, FIRST, words);
      }
    },
  );
  steps.defineStep(
    "{string} has added a sticky, moved a second, rewritten a third, removed a fourth and drawn a line since",
    async (world, args) => {
      await world.connectAgent(textAt(args, 0), "writer");
      await agentAdds(world, ADDED);
      await agentMoves(world, SECOND);
      await agentWrites(world, THIRD, "rewritten ");
      await agentRemoves(world, FOURTH);
      const line = { id: LINE, from: FIRST, to: SECOND };
      await agentDoes(world, "board.connector.add", line, async () => {
        return (await world.boardNow()).connectors.some((each) => each.id === LINE);
      });
    },
  );
  steps.defineStep("{string} has added a sticky and removed it since", async (world, args) => {
    await world.connectAgent(textAt(args, 0), "writer");
    await agentAdds(world, ADDED);
    await agentRemoves(world, ADDED);
  });
}

/**
 * Adds to `steps` what a second person changed, beside the agent or on a device of their own.
 */
function othersChangedSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "Sam and the agent {string} have each moved a different sticky since",
    async (world, args) => {
      await world.sets([{ command: "board.block.move", input: { id: FIRST, x: MOVED_TO, y: 0 } }]);
      await world.connectAgent(textAt(args, 0), "writer");
      await agentMoves(world, SECOND);
    },
  );
  steps.defineStep(
    "{string} rewrote a sticky and {string} moved the same sticky since",
    async (world, args) => {
      await world.connectAgent(textAt(args, 0), "writer");
      await agentWrites(world, FIRST, "rewritten ");
      const input = { id: FIRST, x: MOVED_TO, y: 0 };
      await world.hands(SinceAPoint).otherRuns(textAt(args, 1), {
        command: "board.block.move",
        input,
      });
    },
  );
  steps.defineStep(
    "{string} moved a sticky before that point on a device that was offline",
    async (world, args) => {
      const input = { id: THIRD, x: MOVED_TO, y: 0 };
      await world.hands(SinceAPoint).offlineRuns(
        textAt(args, 0),
        { command: "board.block.move", input },
        THIRD,
      );
      // The board keeps the time of a change to the nearest second, so her move can be kept up to half a
      // second ahead of the clock. Sam's point is a later one by more than that.
      await new Promise((done) => setTimeout(done, KEPT_TO_MS));
      // The point is Sam's later one, so the move came before it and had not reached it.
      for (const x of [10, 20, 30]) {
        await world.sets([{ command: "board.block.move", input: { id: FIRST, x, y: 0 } }]);
      }
      await world.hands(SinceAPoint).takesPoint();
    },
  );
}

/**
 * Adds to `steps` the listing.
 */
function listedSteps(steps: StepTable<World>): void {
  steps.defineStep("Sam's changes since that point are listed for {string}", (world, args) => {
    return world.hands(SinceAPoint).lists(world.boardNamed(textAt(args, 0)).board);
  });
  steps.defineStep(
    "her device syncs and Sam's changes since that point are listed",
    async (world) => {
      await world.hands(SinceAPoint).syncs();
      await world.restartCore();
      await world.hands(SinceAPoint).lists(world.board);
    },
  );
}

/**
 * Adds to `steps` what the list must say.
 */
function rowsSaySteps(steps: StepTable<World>): void {
  // Each compares every row there is, so a row too many fails as a missing one does.
  steps.defineStep(
    "there is one row, for that sticky, by {string}, with the time of the last edit",
    async (world, args) => {
      const name = textAt(args, 0);
      assertEquals(rowsListed(world), [`${name}: block ${FIRST} changed`]);
      assertEquals(
        world.hands(SinceAPoint).page.rows[0]?.at,
        await world.hands(SinceAPoint).lastEditOf(name),
      );
    },
  );
  steps.defineStep("only the sticky {string} moved is listed", (world, args) => {
    assertEquals(rowsListed(world), [`${textAt(args, 0)}: block ${SECOND} moved`]);
    return Promise.resolve();
  });
  steps.defineStep(
    "one row says {string} changed it and another says {string} moved it",
    (world, args) => {
      const [changed, moved] = [textAt(args, 0), textAt(args, 1)];
      const rows = [`${changed}: block ${FIRST} changed`, `${moved}: block ${FIRST} moved`];
      assertEquals(rowsListed(world), rows.sort());
      return Promise.resolve();
    },
  );
  steps.defineStep("the rows say added, moved, changed, removed and added", (world) => {
    assertEquals(
      rowsListed(world).map((row) => row.slice(row.indexOf(": ") + 2)),
      [
        `block ${ADDED} added`,
        `block ${FOURTH} removed`,
        `block ${SECOND} moved`,
        `block ${THIRD} changed`,
        `connector ${LINE} added`,
      ],
    );
    return Promise.resolve();
  });
  steps.defineStep("the list is empty", (world) => {
    const { page, point } = world.hands(SinceAPoint);
    assertEquals([page.rows, page.total, page.writers], [[], 0, []]);
    // Empty because nothing is left to tell, not because the board stood still.
    assertNotEquals(page.point.heads, point.heads);
    return Promise.resolve();
  });
  steps.defineStep("the sticky {string} moved is listed", (world, args) => {
    assertEquals(rowsListed(world), [`${textAt(args, 0)}: block ${THIRD} moved`]);
    const at = world.hands(SinceAPoint).page.rows[0]?.at ?? Infinity;
    assert(at <= world.hands(SinceAPoint).point.at, "the move was made before the point was taken");
    return Promise.resolve();
  });
}

/**
 * Adds these steps to `steps`.
 */
export function sinceAPointSteps(steps: StepTable<World>): void {
  agentChangedSteps(steps);
  othersChangedSteps(steps);
  listedSteps(steps);
  rowsSaySteps(steps);
}
