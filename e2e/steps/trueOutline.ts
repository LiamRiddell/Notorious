/**
 * @module
 * The steps of the scenarios about a shape's true outline (#1825): the line under the pointer, the
 * selection's, find's rings and an agent's selection. A shape is put on the board through the core;
 * all that is done to it and seen of it is the person's, in the window.
 */
import { assert } from "@std/assert";
import { type Form, type LineKind, ShapeHands } from "../hands/shapeHands.ts";
import { ScenarioError } from "../runner/gherkin.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

/**
 * A shape the scenarios name: what the board calls it, and how it looks. The places tell each from
 * the others and from its box.
 */
interface NamedShape {
  readonly shape: string;
  readonly form: Form;
}

const OVAL: NamedShape = {
  shape: "circle",
  form: { through: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]], clear: [[0, 0], [0.25, 0.25]] },
};
const RHOMBUS: NamedShape = {
  shape: "rhombus",
  form: { through: [[0.5, 0], [1, 0.5], [0.5, 1], [0.25, 0.25]], clear: [[0, 0], [1, 1]] },
};
const TRIANGLE: NamedShape = {
  shape: "triangle",
  form: { through: [[0.5, 0], [0, 1], [1, 1]], clear: [[0, 0], [1, 0]] },
};
const STAR: NamedShape = {
  shape: "star",
  form: { through: [[0.5, 0]], clear: [[0, 0], [1, 0], [0.5, 1], [0.25, 0.25]] },
};
const RECTANGLE: NamedShape = {
  shape: "rectangle",
  form: { through: [[0, 0], [1, 0], [0, 1], [1, 1]], clear: [] },
};

/**
 * The shapes a scenario can name in "a board with a".
 */
const NAMED = new Map([
  ["oval", OVAL],
  ["rhombus", RHOMBUS],
  ["triangle", TRIANGLE],
  ["star", STAR],
]);

/**
 * A triangle flipped top to bottom and then turned 45 degrees clockwise, in the box around the
 * turned one: its base from the top to the right, its tip at the lower left.
 */
const TURNED_TRIANGLE: Form = {
  through: [[0.5, 0], [1, 0.5], [0.25, 0.75]],
  clear: [[0, 0.5], [0.5, 1]],
};

/**
 * The most a smooth edge may be off its true curve, in pixels: what no one can see.
 */
const SMOOTH = 0.5;

/**
 * How far off a true curve the hover line over that edge may be, in pixels: the quarter pixel its
 * sides may cut off to either side, and half a pixel because a line is read in whole pixels.
 */
const SMOOTH_LINE = 0.75;

/**
 * How many pixels wider the oval is dragged, and how much wider than high it then has to be.
 */
const WIDENED_BY = 120;
const WIDER = 1.2;

/**
 * What a shape has beyond its outline: the side of its box, its label, and how it is turned.
 */
interface ShapeParts {
  readonly size?: number;
  readonly text?: string;
  readonly rotation?: number;
  readonly flipY?: boolean;
}

/**
 * The block `id` that is the shape `named`, 240 by 240 unless `more` says.
 */
function blockOf(id: string, named: NamedShape, more: ShapeParts) {
  const { size = 240, ...parts } = more;
  const place = { id, kind: "shape", x: 0, y: 0, w: size, h: size };
  return { ...place, text: "", style: { shape: named.shape }, ...parts };
}

/**
 * Makes a board with one shape on it, as `blockOf` has it, and brings it into view. Answers its id.
 */
async function boardWith(world: World, named: NamedShape, more: ShapeParts = {}): Promise<string> {
  await world.makeBoard("Shapes");
  const id = world.newBlockId();
  await world.sets([{ command: "board.block.add", input: { block: blockOf(id, named, more) } }]);
  await world.hands(ShapeHands).bringsIntoView();
  return id;
}

/**
 * Waits until the person sees the shape drawn as `form` with the line of `kind` along it.
 */
async function seesLineOn(world: World, form: Form, kind: LineKind): Promise<void> {
  const shape = world.hands(ShapeHands);
  await shape.seesForm(form);
  await shape.seesLine(kind);
}

/**
 * Adds to `steps` the line under the pointer.
 */
function pointerSteps(steps: StepTable<World>): void {
  steps.defineStep("a board with a {word}", async (world, args) => {
    const named = NAMED.get(textAt(args, 0));
    if (named === undefined) {
      throw new ScenarioError("scenario.invalid", `No step draws a ${textAt(args, 0)}`);
    }
    await boardWith(world, named);
    await world.hands(ShapeHands).seesForm(named.form);
  });
  steps.defineStep("a board with an oval", async (world) => {
    await boardWith(world, OVAL);
  });
  steps.defineStep(
    "a board with a triangle turned 45 degrees and flipped top to bottom",
    async (world) => {
      const id = await boardWith(world, TRIANGLE, { rotation: 45 });
      const shape = world.hands(ShapeHands);
      // Its line is seen before the flip, so a line kept from then shows afterwards.
      await shape.pointsAt();
      await shape.seesLine("hover");
      // Flipping is not in this release, so the triangle is put back with the flip stored on it.
      const block = blockOf(id, TRIANGLE, { rotation: 45, flipY: true });
      await world.sets([
        { command: "board.block.remove", input: { id } },
        { command: "board.block.add", input: { block } },
      ]);
      await shape.seesForm(TURNED_TRIANGLE);
      await shape.bringsIntoView();
    },
  );
  steps.defineStep("I point at it", async (world) => {
    await world.hands(ShapeHands).pointsAt();
  });
  steps.defineStep("I point inside its box but outside its curve", async (world) => {
    await world.hands(ShapeHands).pointsAtEmptyCorner();
  });
  // The Given has seen the outline drawn as the shape it names, so a line on it is on that shape.
  steps.defineStep("a line is drawn along its outline and not along its box", async (world) => {
    await world.hands(ShapeHands).seesLine("hover");
  });
  steps.defineStep("no hover line is drawn", async (world) => {
    await world.hands(ShapeHands).seesNoLine();
  });
  steps.defineStep(
    "the hover line lies on the triangle as drawn",
    (world) => seesLineOn(world, TURNED_TRIANGLE, "hover"),
  );
}

/**
 * Adds to `steps` a large oval seen up close.
 */
function closeUpSteps(steps: StepTable<World>): void {
  steps.defineStep("a board with an oval 1,000 by 1,000", async (world) => {
    await boardWith(world, OVAL, { size: 1000 });
  });
  steps.defineStep("I zoom to 400%", async (world) => {
    await world.hands(ShapeHands).zoomsTo(400);
  });
  steps.defineStep("its edge is a smooth curve", async (world) => {
    const shape = world.hands(ShapeHands);
    const error = await shape.edgeError();
    assert(error <= SMOOTH, `The edge is ${error.toFixed(2)} pixels off a true curve`);
    // The line over the edge is cut into sides on its own, so it is looked at on its own.
    await shape.seesSmoothLine(SMOOTH_LINE);
  });
}

/**
 * Adds to `steps` the person's own selection, alone and with another person at the board.
 */
function selectionSteps(steps: StepTable<World>): void {
  steps.defineStep("I select it", async (world) => {
    await world.hands(ShapeHands).selects();
  });
  steps.defineStep(
    "a line follows the triangle and the handles sit on its box",
    async (world) => {
      await seesLineOn(world, TRIANGLE.form, "selection");
      await world.hands(ShapeHands).seesHandlesOnBox();
    },
  );
  steps.defineStep("a selected rectangle switched to an oval", async (world) => {
    await boardWith(world, RECTANGLE);
    const shape = world.hands(ShapeHands);
    await shape.selects();
    await shape.switchesTo("Oval");
    await seesLineOn(world, OVAL.form, "selection");
  });
  steps.defineStep("I undo", async (world) => {
    await world.hands(ShapeHands).undoes();
  });
  steps.defineStep(
    "the selection line follows the rectangle again",
    (world) => seesLineOn(world, RECTANGLE.form, "selection"),
  );
  steps.defineStep("two people have the same board open", async (world) => {
    await boardWith(world, OVAL);
    await world.hands(ShapeHands).joinsAnotherPerson();
    await world.hands(ShapeHands).otherPerson.bringsIntoView();
  });
  steps.defineStep("one resizes an oval the other has selected", async (world) => {
    const other = world.hands(ShapeHands).otherPerson;
    await other.selects();
    await other.seesLine("selection");
    // Only the one who has it selected has the handles to drag, so both have it selected.
    const one = world.hands(ShapeHands);
    await one.selects();
    await one.seesHandlesOnBox();
    await one.widens(WIDENED_BY);
  });
  steps.defineStep("the other's selection line follows the oval's new curve", async (world) => {
    const other = world.hands(ShapeHands).otherPerson;
    await other.seesWider(WIDER);
    await other.seesForm(OVAL.form);
    await other.seesLine("selection");
  });
}

/**
 * Adds to `steps` what find and an agent mark on the board.
 */
function markSteps(steps: StepTable<World>): void {
  steps.defineStep("a board with a rhombus labeled {string}", async (world, args) => {
    await boardWith(world, RHOMBUS, { text: textAt(args, 0) });
  });
  steps.defineStep("I search the board for {string}", async (world, args) => {
    await world.hands(ShapeHands).searches(textAt(args, 0));
  });
  steps.defineStep("the ring follows the rhombus", async (world) => {
    await seesLineOn(world, RHOMBUS.form, "find");
    // The ring belongs to the search: one word more finds nothing, and it goes. One letter more
    // would still find it, as a near spelling.
    const shape = world.hands(ShapeHands);
    await shape.searchesOn(" x");
    await shape.seesNoLine();
  });
  steps.defineStep("an agent selects a star through board.selection.set", async (world) => {
    const id = await boardWith(world, STAR);
    await world.connectAgent("Planner", "writer");
    const answer = await world.agentCalls("board.selection.set", { ids: [id] });
    assert(!answer.refused, `The agent was refused: ${answer.text}`);
  });
  steps.defineStep(
    "a person looking at the board sees the selection line on the star's outline",
    async (world) => {
      await seesLineOn(world, STAR.form, "agent");
      // The line is there for as long as the agent has the star selected, and no longer.
      const answer = await world.agentCalls("board.selection.set", { ids: [] });
      assert(!answer.refused, `The agent was refused: ${answer.text}`);
      await world.hands(ShapeHands).seesNoLine();
    },
  );
}

/**
 * Adds to `steps` those about a shape's true outline.
 */
export function trueOutlineSteps(steps: StepTable<World>): void {
  pointerSteps(steps);
  closeUpSteps(steps);
  selectionSteps(steps);
  markSteps(steps);
}
