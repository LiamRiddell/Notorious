/**
 * The hands a step file brings (#4372, ADR-0718), over the real core: one of each for a scenario,
 * none that outlives it, and what they opened closed while the core and the folder are still there.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { basename, dirname, join } from "@std/path";
import { eventually, present } from "#test-kit";
import type { Discovery } from "@notorious/ai-providers/discovery";
import { type ModelSource, NO_MODEL_SOURCE } from "@notorious/core";
import { personSeesSticky } from "../../steps/board.ts";
import { parseFeature, ScenarioError } from "../gherkin.ts";
import {
  type CoreChange,
  coreChangeOf,
  type HandsKind,
  type HandsPlace,
  keepsEach,
} from "../hands.ts";
import { registerScenarios, type StepContext } from "../register.ts";
import type { RunKind } from "../select.ts";
import { StepTable } from "../steps.ts";
import { PagePerson } from "../window.ts";
import { World } from "../world.ts";

/**
 * Whether anything is at `path`.
 */
async function exists(path: string): Promise<boolean> {
  return await Deno.stat(path).then(() => true, (error) => {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  });
}

/**
 * Runs `test` in a world of its own, which is closed after it.
 */
async function inWorld(
  test: (world: World) => Promise<void>,
  kind: RunKind = "core",
): Promise<void> {
  const world = await World.start({ kind, theme: "light", opensHeld: false });
  try {
    await test(world);
  } finally {
    await world.close();
  }
}

/**
 * Hands that only show the place they were given.
 */
class Shown {
  constructor(readonly place: HandsPlace) {}
}

/**
 * A provider with one model, which counts how often it was asked.
 */
class OneModel implements ModelSource {
  readonly available = true;
  readonly complete = NO_MODEL_SOURCE.complete;
  asked = 0;

  constructor(readonly place: HandsPlace) {}

  discover(): Promise<Discovery> {
    this.asked++;
    return Promise.resolve({ offered: true, models: ["one"], truncated: false });
  }
}

/**
 * A door a step opens, and what was true when it was closed.
 */
class Door {
  static readonly made: Door[] = [];
  readonly #place: HandsPlace;
  readonly folder: string;
  opened = 0;
  closed: string | null = null;

  constructor(place: HandsPlace) {
    this.#place = place;
    this.folder = place.world.root;
    Door.made.push(this);
  }

  opens(): void {
    this.opened++;
    this.#place.closes(async () => {
      const { blocks } = await this.#place.core().openBoard(this.#place.world.board);
      this.closed = `folder ${await exists(this.folder)}, ${blocks.length} blocks`;
    });
    this.#place.keeps(
      "the door",
      (folder, words) =>
        Deno.writeTextFile(join(folder, "door.txt"), `${words}, closed: ${this.closed}`),
    );
  }
}

const DOORS = `Feature: Doors
  Scenario: Left open
    Given an open door
    When the step breaks
    Then the door is open
  Scenario: The next one
    Given an open door
    Then the door is open
`;

/**
 * The steps of the doors.
 */
function doorSteps(): StepTable<World> {
  const steps = new StepTable<World>();
  steps.defineStep("an open door", async (world) => {
    await world.makeBoard("Hall");
    world.hands(Door).opens();
  });
  steps.defineStep("the step breaks", () => Promise.reject(new Error("the handle came off")));
  steps.defineStep("the door is open", (world) => {
    assertEquals([world.hands(Door).opened, world.hands(Door).closed], [1, null]);
    return Promise.resolve();
  });
  return steps;
}

Deno.test("hands: what is open when a step fails is kept, then closed before the core and the folder, and the next scenario shares nothing", async () => {
  const evidence = await Deno.makeTempDir({ prefix: "notorious-evidence-" });
  const runs: ((context: StepContext) => Promise<void>)[] = [];
  const steps = doorSteps();
  registerScenarios(parseFeature(DOORS, "doors.feature", steps.takenBy), steps, {
    start: () => World.start(),
    failed: (world, _run, said) => world.keepsEvidence(evidence, said),
    close: (world) => world.close(),
  }, (_name, run) => runs.push(run));
  const context: StepContext = {
    step: async (_name, run) => await run().then(() => true, () => false),
  };
  try {
    const error = await assertRejects(() => present(runs[0])(context), ScenarioError);
    assert(error.message.endsWith(`What shows why is in ${evidence}`), error.message);
    // It was kept while the door was open, and closed while the core and the folder were there.
    assertEquals(
      await Deno.readTextFile(join(evidence, "1-the-door", "door.txt")),
      "doors.feature:4 When the step breaks, closed: null",
    );
    const first = present(Door.made[0]);
    assertEquals(first.closed, "folder true, 0 blocks");
    assertEquals(await exists(first.folder), false);

    await present(runs[1])(context);
    assertEquals(Door.made.length, 2);
    const second = present(Door.made[1]);
    assert(second !== first && second.folder !== first.folder);
    assertEquals([first.opened, second.opened, second.closed], [1, 1, "folder true, 0 blocks"]);
    assertEquals(await exists(second.folder), false);
  } finally {
    await Deno.remove(evidence, { recursive: true });
  }
});

Deno.test("hands: asked for twice they are the same, also from other hands, and each class has its own", () =>
  inWorld((world) => {
    class Asking {
      readonly shown: Shown;
      constructor(place: HandsPlace) {
        this.shown = place.world.hands(Shown);
      }
    }
    const shown = world.hands(Shown);
    assert(world.hands(Shown) === shown && world.hands(Asking).shown === shown);
    assert(shown.place.world === world);
    // The names every object has are only names here, and two classes of one name never meet.
    const named = (name: string): HandsKind<Shown> => {
      class Named extends Shown {}
      Object.defineProperty(Named, "name", { value: name });
      return Named;
    };
    const kinds = ["__proto__", "constructor", "toString", "Shown", "Shown", ""].map(named);
    const made = kinds.map((kind) => world.hands(kind));
    assertEquals(new Set([shown, ...made]).size, kinds.length + 1);
    assert(kinds.every((kind, at) => world.hands(kind) === made[at]));
    return Promise.resolve();
  }));

Deno.test("hands: a core started under them is the one they reach, with what they start it with", () =>
  inWorld(async (world) => {
    const model = world.hands(OneModel);
    const tests = () => world.person.testsModel("https://one.example.com/v1", "key");
    assertEquals([await tests(), model.asked], [0, 0]);
    await model.place.coreStartsWith({ models: model });
    assertEquals([await tests(), model.asked], [1, 1]);
    await world.makeBoard("Plan");
    await world.person.addsSticky("Keep");

    const before = model.place.core();
    await world.restartCore();
    assert(world.hands(OneModel) === model && model.place.core() !== before);
    const { blocks } = await model.place.core().openBoard(world.board);
    assertEquals(blocks.map((block) => Reflect.get(block, "text")), ["Keep"]);
    assertEquals([await tests(), model.asked], [1, 2]);

    // What the core has already starts nothing again; something new does, with the board as it was.
    const running = model.place.core();
    await model.place.coreStartsWith({ models: model });
    assert(model.place.core() === running);
    await model.place.coreStartsWith({ development: true });
    assert(model.place.core() !== running);
    assertEquals([await tests(), await world.person.stickies()], [1, ["Keep"]]);
    const refused = await assertRejects(
      () => model.place.coreStartsWith({ models: NO_MODEL_SOURCE }),
      ScenarioError,
      'two different "models"',
    );
    assertEquals(refused.problem, "scenario.invalid");

    // Nothing of the app starts again once it was quit.
    await world.quits();
    await assertRejects(() => model.place.coreStartsWith({ notes: null }), ScenarioError, "quit");
    await assertRejects(() => world.restartCore(), ScenarioError, "quit");
  }));

Deno.test("hands: the world's own options win, and none leads into a prototype", () =>
  inWorld(async (world) => {
    const { place } = world.hands(Shown);
    const elsewhere = join(world.root, "elsewhere");
    const hostile: CoreChange = JSON.parse(
      JSON.stringify({ defaultLocation: elsewhere, journalFolder: elsewhere, person: "Eve" })
        .replace("{", '{"__proto__":{"development":true},'),
    );
    assertEquals(Object.getPrototypeOf(coreChangeOf({}, hostile)), Object.prototype);
    assertThrows(() => coreChangeOf(hostile, JSON.parse('{"__proto__":{}}')), ScenarioError);
    await place.coreStartsWith(hostile);
    await world.makeBoard("Plan");
    await world.person.addsSticky("Here");
    await personSeesSticky(world, "Here");
    assertEquals(await world.person.stickies(), ["Here"]);
    assertEquals(await exists(elsewhere), false);
  }));

/**
 * The options that name a folder or a file, each naming `path`.
 */
function changesNaming(path: string): CoreChange[] {
  // Where a source fetches from is no part of this, so these three have none.
  const nested: CoreChange[] = JSON.parse(JSON.stringify([
    { exchangeRates: { file: path } },
    { embedPreviews: { folder: path } },
    { linkPreviews: { folder: path } },
  ]));
  return [
    { searchFolder: path },
    { previewFolder: path },
    { relationshipFolder: path },
    { modelListFolder: path },
    ...nested,
  ];
}

Deno.test("hands: an option that names a folder outside the scenario's own is refused, and nothing is written there", async () => {
  const outside = await Deno.makeTempDir({ prefix: "notorious-outside-" });
  try {
    await inWorld(async (world) => {
      const { place } = world.hands(Shown);
      const { root } = world;
      const running = place.core();
      const link = join(root, "link");
      await Deno.symlink(outside, link, { type: "junction" });
      const hostile = [
        outside,
        `${root}/../${basename(outside)}`,
        `${root}-other`,
        dirname(root),
        "..",
        "search",
        "",
        "//server/share/search",
        link,
        join(link, "deeper", "search"),
        `${root}/app data/../link/search`,
      ];
      for (const path of hostile) {
        for (const change of changesNaming(path)) {
          const [option = ""] = Object.keys(change);
          const error = await assertRejects(
            () => place.coreStartsWith(change),
            ScenarioError,
            "leads out of the scenario's folder",
            `${option} ${path}`,
          );
          assertEquals(error.problem, "scenario.invalid");
          assert(error.message.startsWith(`"${option}`), error.message);
        }
      }
      // A refusal starts nothing and is forgotten: the same option is taken inside the folder.
      assert(place.core() === running);
      const inside = join(root, "app data", "search");
      await place.coreStartsWith({ searchFolder: inside, modelListFolder: null });
      await world.makeBoard("Plan");
      await world.person.addsSticky("Here");
      await world.connectAgent("Planner", "writer");
      await eventually(async () => await world.agentFinds("Here") === 1, "the index to be made");
      await world.quits();
      assertEquals(await exists(inside), true);
      assertEquals(await Array.fromAsync(Deno.readDir(outside)), []);
    });
  } finally {
    await Deno.remove(outside, { recursive: true });
  }
});

Deno.test("hands: only a tag opens a held back feature", () =>
  inWorld(async (world) => {
    const { place } = world.hands(Shown);
    const running = place.core();
    for (const given of ['{"unreleasedPlugins":true}', '{"unreleasedPlugins":false}']) {
      const change: CoreChange = JSON.parse(given);
      const error = await assertRejects(
        () => place.coreStartsWith({ development: true, ...change }),
        ScenarioError,
        "Tag the scenario @held:<feature id>",
      );
      assertEquals(error.problem, "scenario.invalid");
      assert(error.message.includes('"unreleasedPlugins"'), error.message);
    }
    assert(place.core() === running);
    // Neither a prototype nor the developer switch alone opens one.
    await place.coreStartsWith(Object.create({ unreleasedPlugins: true }));
    await place.coreStartsWith({ development: true });
    await world.makeBoard("Plan");
    await world.connectAgent("Planner", "writer");
    const answer = await world.agentCalls("board.block.separate", { ids: ["one", "two"] });
    assert(answer.refused && answer.text.includes("feature.unreleased"), answer.text);
  }));

Deno.test("hands: none changes the place the others have", () =>
  inWorld((world) => {
    const { place } = world.hands(Shown);
    const core = place.core();
    for (const name of ["core", "window", "world", "closes", "more"]) {
      assertEquals(Reflect.set(place, name, () => null), false, name);
    }
    assertThrows(() => {
      place.core = () => core;
    }, TypeError);
    assert(world.hands(OneModel).place.core() === core);
    return Promise.resolve();
  }));

/**
 * Has windows open no browser while `test` runs: each that starts to open is in `opening`, and opens
 * or fails when the test says so. `closed` are the numbers of the closed ones, in order.
 */
async function withStandInWindows(
  test: (
    opening: readonly { opens(): void; fails(error: Error): void }[],
    closed: readonly number[],
  ) => Promise<void>,
): Promise<void> {
  const real = PagePerson.open;
  const opening: { opens(): void; fails(error: Error): void }[] = [];
  const closed: number[] = [];
  PagePerson.open = () => {
    const at = opening.length;
    const window = Object.assign(Object.create(PagePerson.prototype), {
      keeps: async (folder: string) => {
        await Deno.mkdir(folder, { recursive: true });
        await Deno.writeTextFile(join(folder, "window.txt"), `${at}`);
      },
      close: () => Promise.resolve(void closed.push(at)),
    });
    const { promise, resolve, reject } = Promise.withResolvers<PagePerson>();
    opening.push({ opens: () => resolve(window), fails: reject });
    return promise;
  };
  try {
    await test(opening, closed);
  } finally {
    PagePerson.open = real;
  }
}

Deno.test("hands: a window still opening when its step fails is kept as evidence and closed", () =>
  withStandInWindows(async (opening, closed) => {
    const evidence = await Deno.makeTempDir({ prefix: "notorious-evidence-" });
    const world = await World.start({ kind: "window", theme: "light", opensHeld: false });
    const { place } = world.hands(Shown);
    const breaks = () => Promise.reject(new Error("the step breaks"));
    try {
      const board = world.makeBoard("Plan");
      await eventually(() => opening.length === 1, "the first window to start opening");
      opening[0]?.opens();
      await board;

      // One starts after the other, so the test knows which is which. Both are still opening when
      // the step breaks.
      const second = place.opensAnotherWindow();
      await eventually(() => opening.length === 2, "the second window to start opening");
      await assertRejects(
        () => Promise.all([second, place.opensAnotherWindow(), breaks()]),
        Error,
        "the step breaks",
      );
      await eventually(() => opening.length === 3, "the third window to start opening");
      const kept = world.keepsEvidence(evidence, "the step");
      opening[1]?.opens();
      opening[2]?.fails(new Error("the browser is gone"));
      assertEquals(await kept, evidence);
      const words = (...parts: string[]) => Deno.readTextFile(join(evidence, ...parts));
      assertEquals(await words("window.txt"), "0");
      assertEquals(await words("1-another-window", "window.txt"), "1");
      const why = await words("2-another-window", "not-kept.txt");
      assert(why.includes("the browser is gone"), why);
    } finally {
      // The one that never opened has nothing to close, and does not fail the closing.
      await world.close();
      await Deno.remove(evidence, { recursive: true });
    }
    assertEquals(closed, [1, 0]);
    assertEquals(await exists(world.root), false);
  }));

Deno.test("hands: the end of a scenario waits for a window that is opening, and none starts after it", () =>
  withStandInWindows(async (opening, closed) => {
    const world = await World.start({ kind: "window", theme: "light", opensHeld: false });
    const { place } = world.hands(Shown);
    const breaks = () => Promise.reject(new Error("the step breaks"));
    // The person's own window is as good as any other here.
    await assertRejects(() => Promise.all([world.makeVault(), breaks()]), Error, "breaks");
    await eventually(() => opening.length === 1, "the window to start opening");
    const ending = world.close();
    assertEquals([closed.length, await exists(world.root)], [0, true]);
    opening[0]?.opens();
    await ending;
    assertEquals([closed, await exists(world.root)], [[0], false]);
    await assertRejects(() => place.opensWindow(), ScenarioError, "quit");
    await assertRejects(() => world.makeVault());
    assertEquals(opening.length, 1);
  }));

Deno.test("hands: what needs the window says so in a run that has none, and before there is one", async () => {
  const asks: readonly ((place: HandsPlace) => unknown)[] = [
    (place) => place.window(),
    (place) => place.opensWindow(),
    (place) => place.opensAnotherWindow(),
    (place) => place.windowOpensWith("window.scenario = 1"),
  ];
  // A run with no window, even with a board to open it on.
  await inWorld(async (world) => {
    const { place } = world.hands(Shown);
    await world.makeBoard("Plan");
    for (const ask of asks) {
      const error = await assertRejects(
        async () => await ask(place),
        ScenarioError,
        "Tag the scenario @window",
      );
      assertEquals(error.problem, "scenario.step.needs-window");
    }
  });
  // A window run that has opened nothing yet, and then one that was quit.
  await inWorld(async (world) => {
    const { place } = world.hands(Shown);
    assertThrows(() => place.window(), ScenarioError, "no vault for a window yet");
    await assertRejects(() => place.opensAnotherWindow(), ScenarioError, "no vault for a window");
    await world.quits();
    await assertRejects(() => place.opensWindow(), ScenarioError, "quit");
  }, "window");
});

Deno.test("hands: all that was opened is closed, the last first, and nothing opens after", async () => {
  const world = await World.start();
  const { place } = world.hands(Shown);
  const closed: string[] = [];
  for (const name of ["first", "second", "third"]) {
    place.closes(() => {
      closed.push(name);
      if (name === "second") throw new Error("it is stuck");
    });
  }
  await assertRejects(() => world.close(), Error, "it is stuck");
  assertEquals(closed, ["third", "second", "first"]);
  assertEquals(await exists(world.root), false);
  assertThrows(() => place.closes(() => {}), ScenarioError, "would stay open");
  assertThrows(() => world.hands(OneModel), ScenarioError, "has no OneModel");
  assert(world.hands(Shown).place === place);
});

Deno.test("hands: evidence that fails does not take the rest with it, and none leaves its folder", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-evidence-" });
  const names = ["../../out", "__proto__", "constructor", "constructor", "", "C:\\x"];
  try {
    // The second of them cannot keep what it has.
    await keepsEach(
      names.map((name, at) => ({
        name,
        keep: (into, words) =>
          at === 1
            ? Promise.reject(new Error("the page is gone"))
            : Deno.writeTextFile(join(into, "kept.txt"), words),
      })),
      folder,
      "why",
    );
    const kept = (await Array.fromAsync(Deno.readDir(folder))).map(({ name }) => name).sort();
    assertEquals(kept, [
      "1-out",
      "2-proto",
      "3-constructor",
      "4-constructor",
      "5-unnamed",
      "6-c-x",
    ]);
    const why = await Deno.readTextFile(join(folder, "2-proto", "not-kept.txt"));
    assert(why.includes("the page is gone"), why);
    assertEquals(await Deno.readTextFile(join(folder, "6-c-x", "kept.txt")), "why");
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});
