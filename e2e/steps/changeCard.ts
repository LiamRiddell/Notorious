/**
 * @module
 * The steps of the scenarios about the card of one change and the mark of a removed block (#4329,
 * #4440).
 */
import { assert, assertEquals } from "@std/assert";
import { eventually, present } from "#test-kit";
import { type Box, ChangeCardHands, type RingSeen, type SeenLine } from "../hands/changeCard.ts";
import { numberAt, type StepTable, textAt } from "../runner/steps.ts";
import { firstSeen } from "../runner/watch.ts";
import type { World } from "../runner/world.ts";

/**
 * What the card says until its old text arrives.
 */
const ON_ITS_WAY = "The old text is on its way";

/**
 * The new text of a card whose old text is what the scenario is about.
 */
const NEW_TEXT = "Fly on Tuesday";

/**
 * A text of more lines than the card has room for, though not so many as the scenario's.
 */
const MORE_THAN_FITS = 20;

/**
 * The fewest dashes along an edge of a sticky's place for it to look dashed.
 */
const FEWEST_DASHES = 6;

/**
 * The least of an edge a side of a focus ring covers, as its corners are round.
 */
const WHOLE_SIDE = 0.75;

/**
 * The card's box as it was before something that must not change it.
 */
const boxes = new WeakMap<World, Box>();

/**
 * A text of `count` lines, each its own.
 */
function lines(count: number): string {
  return Array.from({ length: count }, (_, index) => dayLine(index + 1)).join("\n");
}

/**
 * The line of day `day`.
 */
function dayLine(day: number): string {
  return `Day ${day}: walk and lunch`;
}

/**
 * The words of `seen`, from top to bottom.
 */
function wordsOf(seen: readonly SeenLine[]): string[] {
  return seen.map((line) => line.words);
}

/**
 * Waits for a line that says `words` and answers all that is seen with it. Fails when it does not
 * come.
 */
function seenWith(world: World, words: string): Promise<readonly SeenLine[]> {
  return eventually(async () => {
    const seen = await world.hands(ChangeCardHands).linesSeen();
    return wordsOf(seen).includes(words) ? seen : null;
  }, `"${words}" on screen`);
}

/**
 * Checks that the card keeps the box it had, for as long as a scenario looks.
 */
async function keepsBox(world: World): Promise<void> {
  const hands = world.hands(ChangeCardHands);
  const before = present(boxes.get(world), "the card's box before");
  const other = await firstSeen(async () => {
    const box = await hands.cardBox();
    return JSON.stringify(box) === JSON.stringify(before) ? null : box;
  });
  assertEquals(other, null, `the card was ${JSON.stringify(before)}`);
}

/**
 * Adds to `steps` what a person sees on a change card and of a removed block.
 */
export function changeCardSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a change card whose text went from {string} to {string}",
    async (world, args) => {
      await world.makeVault();
      await world.hands(ChangeCardHands).showsCard({
        before: textAt(args, 0),
        after: textAt(args, 1),
      });
    },
  );
  steps.defineStep("I see both texts, each named as before or after", async (world) => {
    // Everything on screen in order, so each name is seen right above its own text.
    assertEquals(
      wordsOf(await seenWith(world, "Fly on Tuesday")),
      ["Travel plan", "Before", "Fly on Monday", "After", "Fly on Tuesday"],
    );
  });
  steps.defineStep("a change card for a sticky that only moved", async (world) => {
    await world.makeVault();
    await world.hands(ChangeCardHands).showsCard({ happened: "The sticky moved" });
  });
  steps.defineStep(
    "it says the sticky moved and shows no empty before or after",
    async (world) => {
      assertEquals(
        wordsOf(await seenWith(world, "The sticky moved")),
        ["Travel plan", "The sticky moved"],
      );
    },
  );
  lateSteps(steps);
  longSteps(steps);
  keyboardSteps(steps);
  markSteps(steps);
}

/**
 * Adds the steps of an old text that arrives after the card is on screen.
 */
function lateSteps(steps: StepTable<World>): void {
  steps.defineStep("a change card whose old text has not arrived", async (world) => {
    await world.makeVault();
    await world.hands(ChangeCardHands).showsCard({ after: NEW_TEXT, beforeNote: ON_ITS_WAY });
  });
  steps.defineStep("the place for it is kept and says it is on its way", async (world) => {
    const seen = await seenWith(world, ON_ITS_WAY);
    assertEquals(wordsOf(seen), ["Travel plan", "Before", ON_ITS_WAY, "After", NEW_TEXT]);
    const [, before, note, after] = seen;
    assert(before !== undefined && note !== undefined && after !== undefined);
    const room = after.top - before.bottom;
    const line = note.bottom - note.top;
    assert(room >= 3 * line, `${room} px is kept, and a line is ${line} px`);
  });
  steps.defineStep("the old text arrives", async (world) => {
    const hands = world.hands(ChangeCardHands);
    await hands.restsOn(ON_ITS_WAY);
    boxes.set(world, await hands.cardBox());
    // More lines than the kept place has, so a card that made room for them would grow.
    await hands.handsCard({ before: lines(8), after: NEW_TEXT, beforeNote: ON_ITS_WAY });
  });
  steps.defineStep("the card does not change size under the pointer", async (world) => {
    const words = wordsOf(await seenWith(world, dayLine(1)));
    assert(!words.includes(ON_ITS_WAY), "the old text took the place of the note");
    await keepsBox(world);
  });
}

/**
 * Adds the steps of a text longer than the card has room for.
 */
function longSteps(steps: StepTable<World>): void {
  steps.defineStep("a change card whose old text is {int} lines", async (world, args) => {
    const hands = world.hands(ChangeCardHands);
    await world.makeVault();
    await hands.showsCard({ before: lines(MORE_THAN_FITS), after: NEW_TEXT });
    boxes.set(world, await hands.cardBox());
    await hands.showsCard({ before: lines(numberAt(args, 0)), after: NEW_TEXT });
  });
  steps.defineStep(
    "the card keeps its greatest height and the text scrolls inside it",
    async (world) => {
      const hands = world.hands(ChangeCardHands);
      const [first, last] = [dayLine(1), dayLine(200)];
      assert(!wordsOf(await seenWith(world, first)).includes(last), "the end is out of sight");
      await keepsBox(world);
      await hands.restsOn(first);
      await hands.turnsWheel();
      const words = wordsOf(await seenWith(world, last));
      assert(!words.includes(first), "the start went out of sight");
      assert(words.includes("Before") && words.includes(NEW_TEXT), "the card stayed around it");
      await keepsBox(world);
    },
  );
}

/**
 * Adds the steps of a long text read with the keyboard (#4440).
 */
function keyboardSteps(steps: StepTable<World>): void {
  steps.defineStep("a change card whose old text has {int} lines", async (world, args) => {
    await world.makeVault();
    await world.hands(ChangeCardHands).showsCard({
      before: lines(numberAt(args, 0)),
      after: NEW_TEXT,
    });
  });
  steps.defineStep("a person moves the keyboard to the old text", async (world) => {
    await seenWith(world, dayLine(1));
    await world.hands(ChangeCardHands).tabsToText();
  });
  steps.defineStep("a focus ring stands around the old text", async (world) => {
    assertEquals(await world.hands(ChangeCardHands).focusedName(), "Before");
    const { sides } = await ringSeen(world);
    assert(sides.every((side) => side >= WHOLE_SIDE), `the ring's sides are ${sides.join(", ")}`);
  });
  steps.defineStep("the ring crosses none of its words", async (world) => {
    const hands = world.hands(ChangeCardHands);
    await clearOfWords(world, "at the start");
    // The words pass under the ring's edges as they scroll, so it is looked at partway too.
    await hands.presses("PageDown");
    await eventually(
      async () => !wordsOf(await hands.linesSeen()).includes(dayLine(1)),
      "the text partway",
    );
    await clearOfWords(world, "partway");
    await hands.presses("End");
    await seenWith(world, dayLine(200));
    await clearOfWords(world, "at the end");
  });
}

/**
 * The focus ring of the old text, once the text is still.
 */
function ringSeen(world: World): Promise<RingSeen> {
  return eventually(() => world.hands(ChangeCardHands).ringOf("Before"), "a still text");
}

/**
 * Checks that the old text has its whole ring and that no letter is under it. `where` says how far
 * the text is scrolled.
 */
async function clearOfWords(world: World, where: string): Promise<void> {
  const { sides, crossed } = await ringSeen(world);
  assert(sides.every((side) => side >= WHOLE_SIDE), `${where}, the ring is ${sides.join(", ")}`);
  assertEquals(crossed, 0, `pixels of letters under the ring ${where}`);
}

/**
 * Adds the steps of the outline where a removed block was.
 */
function markSteps(steps: StepTable<World>): void {
  steps.defineStep("a mark for a removed sticky named {string}", async (world, args) => {
    await world.makeVault();
    await world.hands(ChangeCardHands).showsMark(`${textAt(args, 0)}, removed`);
  });
  steps.defineStep("I see a dashed outline named {string}", async (world, args) => {
    const name = textAt(args, 0);
    await eventually(async () => {
      const dashes = await world.hands(ChangeCardHands).dashesOf(name);
      return dashes?.every((count) => count >= FEWEST_DASHES);
    }, `a dashed outline named "${name}" on screen`);
  });
}
