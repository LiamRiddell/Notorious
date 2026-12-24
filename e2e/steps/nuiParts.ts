/**
 * @module
 * The steps about how interface is built (#4171, ADR-0686): a builder adds a part the kit lacks, a
 * plain control is refused, and the design system is synced over parts made here. The builder works
 * in a checkout of their own (`e2e/runner/workshop.ts`) with the repository's own commands, and
 * each outcome is read from what a command prints or from what the app and the plugins draw.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import type { StepTable } from "../runner/steps.ts";
import { type CommandEnd, Workshop } from "../runner/workshop.ts";
import type { World } from "../runner/world.ts";
import { ScenarioError } from "../runner/gherkin.ts";

/**
 * The part the builder adds: no kit has one of this name.
 */
const PART = "ScenarioDial";

/**
 * The added part's files, where the page "Interface components" says they go.
 */
const PART_FILES = {
  source: "packages/ui/src/parts/scenarioDial.tsx",
  stories: "packages/ui/stories/scenarioDial.stories.tsx",
  tests: "packages/ui/tests/scenarioDial.test.tsx",
} as const;

const PARTS_LIST = "packages/ui/src/parts/index.ts";
const PART_CHECK = "storybook/tests/madePartStories.test.ts";
const DRAWS_ALL = "packages/ui/tests/drawsAll.tsx";
const PLUGIN_FILE = "packages/plugin-layers/src/plainButton.tsx";
const KIT_NOTE = "packages/ui/src/kit/SOURCE.md";
const NEW_VERSION = "scenario-next";

/**
 * The panels the part check reads, beside what every checkout holds.
 */
const PANELS = [
  "packages/plugin-comments/src/commentsPanel.tsx",
  "packages/plugin-frames/src/framesPanel.tsx",
  "packages/plugin-layers/src/layersPanel.tsx",
] as const;

/**
 * What the added part's files hold.
 */
const PART_TEXTS = {
  source: `import type { ReactNode } from "react";

/**
 * A dial that shows its label.
 */
export function ${PART}({ label }: { readonly label: string }): ReactNode {
  return <output data-scenario-dial="">{label}</output>;
}
`,
  stories: `import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { pressKey } from "../../../storybook/harness/gestures.ts";
import { Nui } from "../kit.ts";

const meta = {
  title: "Kit/Scenario dial",
  render: () => <Nui.${PART} label="Speed" />,
};

/**
 * The stories of the dial.
 */
export default meta;

/**
 * The dial with a label.
 */
export const States = {
  play: () => {
    expectTrue(document.querySelector("[data-scenario-dial]") !== null, "the dial is drawn");
  },
};

/**
 * The dial answering the arrow keys.
 */
export const Keyboard = {
  play: () => {
    pressKey("ArrowUp");
    expectTrue(document.querySelector("[data-scenario-dial]") !== null, "the dial stays");
  },
};
`,
  tests: `import { assertEquals } from "@std/assert";
import { ${PART} } from "../src/parts/scenarioDial.tsx";

Deno.test("the dial is a part", () => assertEquals(typeof ${PART}, "function"));
`,
} as const;

/**
 * The added part's files with one thing it needs left out of each, and what the check says of it.
 */
const LACKING = [
  {
    file: PART_FILES.stories,
    text: PART_TEXTS.stories,
    without: PART_TEXTS.stories.replace("const States", "const Other"),
    told: " has no story States",
  },
  {
    file: PART_FILES.stories,
    text: PART_TEXTS.stories,
    without: PART_TEXTS.stories.replace('pressKey("ArrowUp");', ""),
    told: "#Keyboard presses no key",
  },
  {
    file: PART_FILES.stories,
    text: PART_TEXTS.stories,
    without: PART_TEXTS.stories.replace(
      "const States = {",
      'const States = {\n  globals: { theme: "dark" },',
    ),
    told: "#States pins one theme",
  },
  {
    file: PART_FILES.tests,
    text: PART_TEXTS.tests,
    without: PART_TEXTS.tests.replace("Deno.test", "console.log"),
    told: " holds no test",
  },
] as const;

/**
 * What a builder's scenario has so far.
 */
interface Job {
  readonly workshop: Workshop;
  /**
   * How the command of the When ended.
   */
  end: CommandEnd | null;
  /**
   * The made parts' files as they were before the sync.
   */
  parts: Readonly<Record<string, string>>;
}

/**
 * The job of each running scenario, gone with its world.
 */
const jobs = new WeakMap<World, Job>();

/**
 * Opens the builder's checkout for the scenario in `world`.
 */
async function openJob(world: World): Promise<Job> {
  const workshop = await Workshop.open(join(world.root, "checkout"), PANELS);
  const job = { workshop, end: null, parts: {} };
  jobs.set(world, job);
  return job;
}

/**
 * The job a Given of this scenario opened.
 */
function jobOf(world: World): Job {
  const job = jobs.get(world);
  if (job === undefined) throw new ScenarioError("scenario.invalid", "No builder is at work yet");
  return job;
}

/**
 * How the command of the scenario's When ended.
 */
function endOf(job: Job): CommandEnd {
  if (job.end === null) throw new ScenarioError("scenario.invalid", "No command has run yet");
  return job.end;
}

/**
 * Adds the part as "Interface components" says: its files, and its name in the list of made parts.
 */
async function addPart(workshop: Workshop): Promise<void> {
  await workshop.writes(PART_FILES.source, PART_TEXTS.source);
  await workshop.writes(PART_FILES.stories, PART_TEXTS.stories);
  await workshop.writes(PART_FILES.tests, PART_TEXTS.tests);
  const list = await workshop.reads(PARTS_LIST);
  const added = list.replace("Object.freeze({", `Object.freeze({ ${PART},`);
  assertFalse(added === list, `${PARTS_LIST} lists the made parts`);
  await workshop.writes(PARTS_LIST, `import { ${PART} } from "./scenarioDial.tsx";\n${added}`);
}

/**
 * What the app and every plugin draw when each uses the added part beside a button of the kit, all
 * off the one name `Nui`: one line for each, or the failure of drawing.
 */
async function drawnByAll(workshop: Workshop): Promise<CommandEnd> {
  for (const name of workshop.drawing) {
    await workshop.writes(
      `packages/${name}/src/usesDial.tsx`,
      `import { Nui } from "@notorious/ui/kit";
/**
 * The added part beside a button of the kit.
 */
export const used = <><Nui.Button>Go</Nui.Button><Nui.${PART} label="${name}" /></>;
`,
    );
  }
  const imports = workshop.drawing.map((name, at) =>
    `import { used as used${at} } from "../../${name}/src/usesDial.tsx";`
  );
  const drawn = workshop.drawing.map((_, at) => `console.log(renderToStaticMarkup(used${at}));`);
  // React keeps a message port open, so the script says when it is done.
  const script = [
    'import { renderToStaticMarkup } from "react-dom/server";',
    ...imports,
    ...drawn,
    "Deno.exit(0);",
  ];
  await workshop.writes(DRAWS_ALL, script.join("\n"));
  return await workshop.runs("run", "--no-check", "--allow-read", "--allow-env", DRAWS_ALL);
}

/**
 * Checks that the app and every plugin draw the added part and the kit's button.
 */
async function everyoneDraws(workshop: Workshop): Promise<void> {
  const end = await drawnByAll(workshop);
  assert(end.passed, end.said);
  const lines = end.said.split("\n").filter((line) => line.includes("data-scenario-dial"));
  assertEquals(lines.length, workshop.drawing.length, end.said);
  for (const [at, name] of workshop.drawing.entries()) {
    assertStringIncludes(lines[at] ?? "", `<output data-scenario-dial="">${name}</output>`);
    assertStringIncludes(lines[at] ?? "", 'class="nui-button');
  }
}

/**
 * Runs the check every made part is held to before a change is taken.
 */
function checksParts(workshop: Workshop): Promise<CommandEnd> {
  return workshop.runs("test", "--no-check", "--allow-read", "--allow-env", PART_CHECK);
}

/**
 * Every file of the made parts' folder with its text, by name.
 */
async function partsIn(workshop: Workshop): Promise<Record<string, string>> {
  const texts: Record<string, string> = {};
  for await (const entry of Deno.readDir(join(workshop.folder, "packages/ui/src/parts"))) {
    if (entry.isFile) {
      texts[entry.name] = await workshop.reads(`packages/ui/src/parts/${entry.name}`);
    }
  }
  return texts;
}

/**
 * Adds to `steps` a builder adding a part the kit lacks.
 */
function addingSteps(steps: StepTable<World>): void {
  steps.defineStep("no Nui part does the job", async (world) => {
    const { workshop } = await openJob(world);
    // Nobody can draw it yet, so what is drawn later comes from the builder's part.
    const end = await drawnByAll(workshop);
    assertFalse(end.passed, "the part is there before anyone added it");
    assertStringIncludes(end.said, "Element type is invalid");
  });
  steps.defineStep("the builder adds one to the UI package", async (world) => {
    await addPart(jobOf(world).workshop);
  });
  steps.defineStep(
    "the app and every plugin can use it as they use any other Nui part",
    async (world) => {
      await everyoneDraws(jobOf(world).workshop);
    },
  );
  steps.defineStep(
    "it has its states, its keyboard, both themes and a story before anyone uses it",
    async (world) => {
      const { workshop } = jobOf(world);
      const whole = await checksParts(workshop);
      assert(whole.passed, whole.said);
      // A part that comes without any one of them is refused, and the builder is told which.
      for (const { file, text, without, told } of LACKING) {
        await workshop.writes(file, without);
        const end = await checksParts(workshop);
        assertFalse(end.passed, `a part is taken though it ${told}`);
        assertStringIncludes(end.said, `${file}${told}`);
        await workshop.writes(file, text);
      }
      await workshop.removes(PART_FILES.stories);
      const bare = await checksParts(workshop);
      assertFalse(bare.passed, "a part with no story is taken");
      assertStringIncludes(bare.said, `${PART} has no stories: add ${PART_FILES.stories}`);
    },
  );
}

/**
 * Adds to `steps` someone making a control by hand.
 */
function handMadeSteps(steps: StepTable<World>): void {
  steps.defineStep("a change that adds a plain button to a plugin", async (world) => {
    const { workshop } = await openJob(world);
    const text = 'export const plain = (\n  <button type="button">Save</button>\n);\n';
    await workshop.writes(PLUGIN_FILE, text);
  });
  steps.defineStep("the style check runs", async (world) => {
    const job = jobOf(world);
    job.end = await job.workshop.runs("task", "style");
  });
  steps.defineStep(
    "it is refused, and the message names the Nui part to use or how to add one",
    (world) => {
      const { passed, said } = endOf(jobOf(world));
      assertFalse(passed, said);
      const refused = said.split("\n").filter((line) =>
        line.startsWith("packages/") &&
        !line.includes("(warning)")
      );
      // The button is the one thing refused, so it is what failed the check.
      assertEquals(refused.length, 1, said);
      const message = refused[0] ?? "";
      assertStringIncludes(message, `${PLUGIN_FILE}:2`);
      assertStringIncludes(message, "use a Nui part");
      assertStringIncludes(message, "add one in packages/ui/src/parts");
      assertStringIncludes(message, "docs/contributing/ui-components.md");
      return Promise.resolve();
    },
  );
}

/**
 * Adds to `steps` the design system being synced over parts made here.
 */
function syncSteps(steps: StepTable<World>): void {
  steps.defineStep("parts were added here since the last sync", async (world) => {
    const job = await openJob(world);
    await addPart(job.workshop);
    job.parts = await partsIn(job.workshop);
  });
  steps.defineStep("the kit is synced", async (world) => {
    const { workshop } = jobOf(world);
    // The build the design system publishes: the kit's three files.
    for (const file of ["bundle.js", "bundle.css", "index.d.ts"]) {
      await workshop.writes(`build/${file}`, await workshop.reads(`packages/ui/src/kit/${file}`));
    }
    const end = await workshop.runs("task", "kit:sync", "build", NEW_VERSION);
    assert(end.passed, end.said);
  });
  steps.defineStep(
    "those parts are still there and still win where the kit has none",
    async (world) => {
      const { workshop, parts } = jobOf(world);
      assertStringIncludes(await workshop.reads(KIT_NOTE), `version ${NEW_VERSION}`);
      assertEquals(await partsIn(workshop), parts);
      await everyoneDraws(workshop);
    },
  );
}

/**
 * Adds to `steps` every step about how interface is built.
 */
export function nuiPartsSteps(steps: StepTable<World>): void {
  addingSteps(steps);
  handMadeSteps(steps);
  syncSteps(steps);
}
