/**
 * @module
 * The steps of the scenarios about how a line looks and where one starts (#1831).
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { FIRST, LINE, LineMarks, middleOfSide, SECOND, type Side } from "../hands/lineMarks.ts";
import { colorAt, contrastOf, farApart, SAME_COLOR } from "../hands/markPixels.ts";
import { numberAt, type StepTable, textAt } from "../runner/steps.ts";
import { firstSeen } from "../runner/watch.ts";
import type { World } from "../runner/world.ts";

/**
 * The sides of a block, each looked at for a dot.
 */
const SIDES: readonly Side[] = ["top", "right", "bottom", "left"];

/**
 * How much wider or narrower a mark may read than another of its size, in pixels: where it falls
 * between two pixels moves both its edges.
 */
const SAME_WIDTH = 1;

/**
 * The least contrast of text that is read, by WCAG 2 AA.
 */
const READABLE = 4.5;

/**
 * How far inside a label's chip its ground is read, in pixels, clear of its round corners and of
 * its words.
 */
const INSIDE_CHIP = 2;

/**
 * How far in from the chip's edges its words are looked for: past its rounded corners, a 4 px radius
 * at 200% zoom, where the board shows and would be taken for ink.
 */
const PAST_CORNERS = 8;

/**
 * Makes a board with the blocks a scenario needs and shows it at 100%.
 */
async function staged(
  world: World,
  second: "sticky" | "shape" | null,
): Promise<LineMarks> {
  await world.makeBoard("Lines");
  const marks = world.hands(LineMarks);
  await marks.addsBlocks(second);
  return marks;
}

/**
 * Adds the steps about the handles of a line.
 */
function handleSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a board in the {word} theme with a sticky joined to a shape by a line",
    async (world, args) => {
      const marks = await staged(world, "shape");
      await marks.joinsThem();
      await marks.picksTheme(textAt(args, 0) === "dark" ? "Dark" : "Light");
    },
  );
  steps.defineStep("the board is at {int}% zoom", async (world, args) => {
    await world.hands(LineMarks).zoomsTo(numberAt(args, 0));
  });
  steps.defineStep("I select the line and then the sticky", async (world) => {
    await world.hands(LineMarks).selectsLineThenBlock();
  });
  steps.defineStep(
    "the line's end handles were the same size and colors on screen as the sticky's resize handles",
    (world) => {
      const { line, block } = world.hands(LineMarks).handlesSeen();
      const [wanted] = block;
      assert(wanted !== undefined && wanted.across > 0, "The sticky shows no resize handle");
      // The sticky's own handles are held to each other too, so one read wrong is seen.
      for (const handle of [...line, ...block]) {
        const seen = `${JSON.stringify(handle)}, and a handle of the sticky is ${
          JSON.stringify(wanted)
        }`;
        assert(Math.abs(handle.across - wanted.across) <= SAME_WIDTH, `Another size: ${seen}`);
        assert(farApart(handle.fill, wanted.fill) <= SAME_COLOR, `Another color: ${seen}`);
        assert(farApart(handle.edge, wanted.edge) <= SAME_COLOR, `Another edge: ${seen}`);
      }
      return Promise.resolve();
    },
  );
}

/**
 * Adds the steps about the label of a line.
 */
function labelSteps(steps: StepTable<World>): void {
  steps.defineStep("a line labeled {string} in the light theme", async (world, args) => {
    const marks = await staged(world, "sticky");
    await marks.joinsThem(textAt(args, 0));
    await marks.picksTheme("Light");
    await marks.zoomsTo(200);
  });
  steps.defineStep("I switch to the dark theme", async (world) => {
    await world.hands(LineMarks).picksTheme("Dark");
  });
  steps.defineStep("the label is readable on its chip", async (world) => {
    const { box, picture } = await world.hands(LineMarks).label();
    const ground = colorAt(picture, { x: box.x + INSIDE_CHIP, y: box.y + box.height / 2 });
    // The words' darkest or lightest pixel is the ink; the ones around it are smoothed.
    let best = 1;
    for (let x = box.x + PAST_CORNERS; x < box.x + box.width - PAST_CORNERS; x++) {
      for (let y = box.y + PAST_CORNERS; y < box.y + box.height - PAST_CORNERS; y++) {
        best = Math.max(best, contrastOf(colorAt(picture, { x, y }), ground));
      }
    }
    assert(best >= READABLE, `The label's words have a contrast of ${best.toFixed(1)}`);
  });
  steps.defineStep("the line does not show through the chip", async (world) => {
    const { box, picture } = await world.hands(LineMarks).label();
    const y = box.y + box.height / 2;
    const beside = { left: box.x - 6, right: box.x + box.width + 6 };
    const inside = { left: box.x + INSIDE_CHIP, right: box.x + box.width - INSIDE_CHIP };
    const empty = colorAt(picture, { x: beside.left, y: box.y - 12 });
    for (const side of ["left", "right"] as const) {
      const line = colorAt(picture, { x: beside[side], y });
      assert(farApart(line, empty) > SAME_COLOR, `No line runs into the ${side} of the label`);
      const chip = colorAt(picture, { x: inside[side], y });
      assert(farApart(chip, line) > SAME_COLOR, `The line shows through the ${side} of the chip`);
      const above = colorAt(picture, { x: inside[side], y: box.y + box.height / 4 });
      assert(farApart(chip, above) < 8, `The chip is not one color on the ${side}`);
    }
  });
}

/**
 * Adds the steps about the dots a line snaps to.
 */
function dotSteps(steps: StepTable<World>): void {
  steps.defineStep("a board with two stickies", async (world) => {
    await (await staged(world, "sticky")).zoomsTo(100);
  });
  steps.defineStep("I drag a line from the first sticky over the second", async (world) => {
    const marks = world.hands(LineMarks);
    await marks.takesLineTool();
    await marks.dragsOverSecond();
  });
  steps.defineStep("the second sticky shows four dots, one on each side", async (world) => {
    const marks = world.hands(LineMarks);
    for (const side of SIDES) {
      assertNotEquals(await marks.dotBy(SECOND, side, -10, 10), null, `No dot on the ${side}`);
    }
    assert(!await marks.dotInMiddle(SECOND), "The sticky shows a fifth dot in its middle");
  });
  steps.defineStep(
    "each is the size of the connection dots a block shows under the Line tool",
    async (world) => {
      const marks = world.hands(LineMarks);
      const box = await marks.boxOf(SECOND);
      // The snap dots go when the line is let go, so they are read before the block's own.
      const snaps: number[] = [];
      for (const side of SIDES) snaps.push(await marks.widthAt(middleOfSide(box, side)));
      await marks.letsGo();
      await marks.takesLineTool();
      await marks.pointsAt(SECOND);
      const dot = await marks.dotOutside(SECOND, "bottom");
      assert(dot !== null, "The sticky shows no connection dot under the Line tool");
      const width = await marks.widthAt(dot);
      for (const snap of snaps) {
        assert(Math.abs(snap - width) <= SAME_WIDTH, `A dot is ${snap} wide, a block's ${width}`);
      }
    },
  );
}

/**
 * Adds the steps about where the Line tool starts a line.
 */
function lineToolSteps(steps: StepTable<World>): void {
  steps.defineStep("a board with one sticky and the Line tool in hand", async (world) => {
    const marks = await staged(world, null);
    await marks.zoomsTo(100);
    await marks.takesLineTool();
  });
  steps.defineStep("a board with two stickies and the Line tool in hand", async (world) => {
    const marks = await staged(world, "sticky");
    await marks.zoomsTo(100);
    await marks.takesLineTool();
  });
  steps.defineStep("I point at the sticky", async (world) => {
    await world.hands(LineMarks).pointsAt(FIRST);
  });
  steps.defineStep(
    "the sticky shows four connection dots, one outside each side",
    async (world) => {
      const marks = world.hands(LineMarks);
      // Each dot is looked for by its color, in the stretch a dot of that side stands in.
      for (const side of SIDES) {
        assertNotEquals(await marks.dotOutside(FIRST, side), null, `No dot outside the ${side}`);
      }
      assert(!await marks.dotInMiddle(FIRST), "The sticky shows a fifth dot in its middle");
    },
  );
  steps.defineStep(
    "I move from the first sticky to its right dot and drag from there to the second sticky",
    (world) => world.hands(LineMarks).dragsFromRightDot(),
  );
  steps.defineStep(
    "the line starts at the middle of the first sticky's right side",
    async (world) => {
      const { connectors } = await world.boardNow();
      assertEquals(connectors.map((line) => line.fromAnchor), ["right"]);
    },
  );
  steps.defineStep("it is joined to the first sticky", async (world) => {
    const { connectors } = await world.boardNow();
    assertEquals(connectors.map((line) => line.from), [FIRST]);
  });
}

/**
 * Adds the steps about opening a board that holds lines.
 */
function openingSteps(steps: StepTable<World>): void {
  steps.defineStep("a vault whose board holds lines with labels and bends", async (world) => {
    const marks = await staged(world, "sticky");
    await marks.joinsThem("Approved");
    await world.sets([
      {
        command: "board.connector.waypoints.set",
        input: { id: LINE, points: [{ x: 120, y: 140 }] },
      },
      {
        command: "board.connector.add",
        input: { id: `${LINE}-back`, from: SECOND, to: FIRST, label: "Sent back" },
      },
    ]);
    // Closing Notorious writes the last change, so the files are kept once it is written.
    await world.restartCore();
    await marks.keepsFiles();
  });
  steps.defineStep("I open the board and select each line", async (world) => {
    assertEquals(await world.hands(LineMarks).selectsEachLine(), 2);
  });
  steps.defineStep("the board's file is byte for byte what it was", async (world) => {
    const marks = world.hands(LineMarks);
    // A write comes a moment after what caused it, so one look right away would miss it.
    const changed = await firstSeen(async () => {
      const { then, now } = await marks.filesThenAndNow();
      assert(then.size > 0, "The vault holds no file");
      const names = new Set([...then.keys(), ...now.keys()]);
      return [...names].find((name) => then.get(name) !== now.get(name)) ?? null;
    });
    assertEquals(changed, null);
  });
}

/**
 * Adds the steps about lines to `steps`.
 */
export function linesSteps(steps: StepTable<World>): void {
  handleSteps(steps);
  labelSteps(steps);
  dotSteps(steps);
  lineToolSteps(steps);
  openingSteps(steps);
}
