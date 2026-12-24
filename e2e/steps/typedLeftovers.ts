/**
 * @module
 * The steps about what a person types and where it is left (#4247): a key typed to test a model,
 * and an edit on its way to the core while the window reloads. The files are read as bytes, in
 * the two ways a browser writes text.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { eventually } from "#test-kit";
import { SlowModel } from "../hands/slowModel.ts";
import type { StepTable } from "../runner/steps.ts";
import { firstSeen } from "../runner/watch.ts";
import type { World } from "../runner/world.ts";
import { stickyOf } from "./board.ts";

/**
 * The key the person types, which no file may hold.
 */
const TYPED_KEY = "sk-typed-4247-never-on-the-disk";

/**
 * The sticky before the edit, what the edit adds to its end, and the sticky with it made once.
 */
const EDIT = { before: "Buy milk", adds: " today", after: "Buy milk today" } as const;

/**
 * `text` as the bytes a browser writes: UTF-8, and two bytes for each letter.
 */
function writtenWays(text: string): string[] {
  return [text, [...text].join("\0")];
}

/**
 * Every file under `folder`, by its path.
 */
async function filesUnder(folder: string): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) found.push(...await filesUnder(path));
    else found.push(path);
  }
  return found;
}

/**
 * The files of `files` that hold `text`.
 */
export async function filesHolding(files: readonly string[], text: string): Promise<string[]> {
  const letters = new TextDecoder("latin1");
  const holding: string[] = [];
  for (const file of files) {
    const bytes = letters.decode(await Deno.readFile(file));
    if (writtenWays(text).some((written) => bytes.includes(written))) holding.push(file);
  }
  return holding;
}

/**
 * Adds to `steps` the test of a model whose key must not be left anywhere.
 */
function typedKeySteps(steps: StepTable<World>): void {
  steps.defineStep(
    "Notorious on Windows and a provider that takes a long time to answer",
    // The person's page keeps session storage as the web view on Windows does.
    (world) => world.hands(SlowModel).isWithinReach(),
  );
  steps.defineStep(
    "the person types a key and presses Test, and then quits",
    async (world) => {
      const model = world.hands(SlowModel);
      const tested = world.person.testsModel("https://slow.example.com/v1", TYPED_KEY);
      await eventually(
        () => Promise.resolve(model.keys.includes(TYPED_KEY)),
        "the provider being asked with the typed key",
      );
      model.answers();
      assertEquals(await tested, 1, "The test did not find the provider's one model");
      await world.quits();
    },
  );
  steps.defineStep("no file Notorious or its window wrote holds the key", async (world) => {
    const files = await filesUnder(world.root);
    assert(files.some((file) => file.startsWith(join(world.root, "app data"))), "no app file");
    assert(files.some((file) => file.startsWith(join(world.root, "web view"))), "no window file");
    assertEquals(await filesHolding(files, TYPED_KEY), [], "files that hold the typed key");
  });
}

/**
 * Adds to `steps` the edit that is under way while the window reloads. It adds words to a text,
 * so an edit made twice shows the words twice.
 */
function waitingEditSteps(steps: StepTable<World>): void {
  steps.defineStep("an edit the core has not answered", async (world) => {
    await world.makeBoard("Shopping");
    const sticky = stickyOf(world, EDIT.before);
    await world.person.addsBlocks(world.board, [sticky]);
    await eventually(
      async () => (await world.person.stickies()).join() === EDIT.before,
      "the sticky before the edit",
    );
    world.page.holdsRequests();
    const input = { id: sticky["id"], at: EDIT.before.length, text: EDIT.adds };
    // Never answered: the load of the page that waits for it is gone by then.
    void world.page.bridge.call("board.run", {
      board: world.board,
      commands: [{ command: "board.text.insert", input }],
      note: null,
    });
  });
  steps.defineStep("the window reloads", (world) => Promise.resolve(world.page.reloads()));
  steps.defineStep("the edit is made once", async (world) => {
    const text = async () => (await world.person.stickies()).join();
    await eventually(async () => await text() === EDIT.after, "the edit being made");
    const other = await firstSeen(async () => {
      const now = await text();
      return now === EDIT.after ? null : now;
    });
    assertEquals(other, null, "the edit was made again");
  });
}

/**
 * Adds to `steps` what a person types and where it is left.
 */
export function typedLeftoversSteps(steps: StepTable<World>): void {
  typedKeySteps(steps);
  waitingEditSteps(steps);
}
