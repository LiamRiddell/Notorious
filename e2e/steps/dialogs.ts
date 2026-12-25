/**
 * @module
 * The steps of the scenarios about what a dialog covers (#4176, ADR-0690): the box its scrim
 * dims, what a click behind it does, and the title bar above it. They are done and seen in the
 * window alone.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { eventually } from "#test-kit";
import { type ButtonPlace, DialogHands, type OpenDialog } from "../hands/dialogHands.ts";
import type { StepTable } from "../runner/steps.ts";
import { firstSeen } from "../runner/watch.ts";
import type { World } from "../runner/world.ts";

/**
 * The scenario's board, and its project as the sidebar names it.
 */
const BOARD = "Trip";
const PROJECT = `Project of ${BOARD}`;

/**
 * A second board, opened once, so the sidebar lists it under Recent while the first is shown.
 */
const OTHER_BOARD = "Packing";

/**
 * An ordinary folder beside the vault's, which holds no vault.
 */
const PLAIN_FOLDER = "Photos";

/**
 * The words on the slide that link to a site.
 */
const LINK_WORDS = "Open the plan";

/**
 * The words of the block whose own menu is opened.
 */
const BLOCK_WORDS = "Pack the bags";

/**
 * One way to a dialog: what is pressed, the items picked in its menu, and words of the title of
 * the dialog that opens, so another dialog never passes for it.
 */
interface WayToDialog {
  /**
   * The button pressed, or the block or the empty board right-clicked, as `by` says.
   */
  readonly button: string;
  readonly by?: "block" | "board";
  readonly path: readonly string[];
  readonly title: string;
  /**
   * Where the button is, when the page's card and the sidebar each have one of that name.
   */
  readonly on?: ButtonPlace;
  /**
   * Whether the ordinary folder is then given to the dialog that asks for one, which another
   * dialog answers.
   */
  readonly givesFolder?: boolean;
}

/**
 * The dialogs the sidebar and the main menu open without leaving the page the person is on.
 */
const ANYWHERE: readonly WayToDialog[] = [
  { button: "Main menu", path: ["What's new"], title: "What's new" },
  { button: "Main menu", path: ["File", "New vault"], title: "Create a vault" },
  { button: "Main menu", path: ["File", "Open vault"], title: "Open a folder as a vault" },
  {
    button: "Main menu",
    path: ["File", "Open vault"],
    givesFolder: true,
    title: "This folder isn't a Notorious vault",
  },
  // A recent board's own Rename, which is not the vault home's and leaves the shown board alone.
  {
    button: `More actions for ${OTHER_BOARD}`,
    on: "sidebar",
    path: ["Rename"],
    title: "Rename",
  },
];

/**
 * The dialogs of the vault home, and those of the board. A project's own dialogs and New
 * project's are the vault home's: the app leaves the board to open them.
 * The question before quitting is the board's: an agent at work is asked about only while its
 * board is open.
 */
const ON_HOME: readonly WayToDialog[] = [
  ...ANYWHERE,
  { button: "New project", path: [], title: "New project" },
  { button: "Scenario", path: ["Export vault"], title: "Export" },
  { button: `More actions for ${PROJECT}`, path: ["Rename"], title: "Rename" },
  { button: `More actions for ${PROJECT}`, path: ["Export project"], title: "Export" },
  { button: `More actions for ${PROJECT}`, path: ["Change icon"], title: "Change icon" },
  { button: `More actions for ${BOARD}`, path: ["Rename"], title: "Rename", on: "card" },
  { button: `More actions for ${BOARD}`, path: ["Export board"], title: "Export", on: "card" },
  { button: `More actions for ${BOARD}`, path: ["Details"], title: "details", on: "card" },
];
const ON_BOARD: readonly WayToDialog[] = [
  ...ANYWHERE,
  { button: "Main menu", path: ["File", "Exit"], title: "Quit" },
  { button: "Main menu", path: ["File", "Export board"], title: "Export" },
  { button: "Board menu", path: ["Board", "Board details"], title: "details" },
  { button: "Open link", path: [], title: "Open this link?" },
  { button: "the board", by: "board", path: ["Templates"], title: "Templates" },
  { button: BLOCK_WORDS, by: "block", path: ["Save as template"], title: "Save as template" },
];

/**
 * The dialogs a scenario opened one after another, each with where it was opened, for its Then.
 */
const opened = new WeakMap<World, { readonly where: string; readonly dialog: OpenDialog }[]>();

/**
 * The dialog that is open, waited for.
 */
async function dialogOf(world: World, what: string): Promise<OpenDialog> {
  return await eventually(() => world.hands(DialogHands).open(), `${what} to open`, 30_000);
}

/**
 * Opens the dialog at the end of `way` and answers it once it is the one named.
 */
async function opens(world: World, way: WayToDialog): Promise<OpenDialog> {
  const dialogs = world.hands(DialogHands);
  if (way.by === "board") await dialogs.picksOnBoard(way.path);
  else if (way.by === "block") await dialogs.picksOnBlock(way.button, way.path);
  else await dialogs.picks(way.button, way.path, way.on);
  const what = [way.button, ...way.path].join(", ");
  if (way.givesFolder === true) {
    await dialogOf(world, what);
    await dialogs.givesFolder(join(world.root, PLAIN_FOLDER));
  }
  const dialog = await dialogOf(world, what);
  assertStringIncludes(dialog.title, way.title);
  return dialog;
}

/**
 * Makes a vault with one project and one board in it, open at Home.
 */
async function atHome(world: World): Promise<void> {
  await world.hands(DialogHands).hasTitleBar();
  await world.makeVault();
  await world.makeBoardBeside(BOARD);
}

/**
 * Puts `blocks` on the scenario's board, before anything is done there.
 */
async function addsBlocks(world: World, blocks: readonly object[]): Promise<void> {
  await world.sets(blocks.map((block) => ({ command: "board.block.add", input: { block } })));
}

/**
 * Opens the second board from its project in the sidebar, then goes back to the first. The project
 * is closed again, so the only row the second board has left is the one under Recent.
 */
async function opensOtherBoardOnce(world: World): Promise<void> {
  const dialogs = world.hands(DialogHands);
  const shows = async (name: string) => {
    await dialogs.picks(name, []);
    await eventually(
      async () => (await dialogs.seesBehind()).includes(`BUTTON ${name}"`),
      `the board ${name} to show`,
      30_000,
    );
  };
  await world.makeBoardBeside(OTHER_BOARD);
  await dialogs.clicksWhere(`Project of ${OTHER_BOARD}`);
  await shows(OTHER_BOARD);
  await dialogs.clicksWhere(`Project of ${OTHER_BOARD}`);
  await shows(BOARD);
}

/**
 * Opens Rename for the scenario's project from the sidebar.
 */
async function opensRename(world: World): Promise<OpenDialog> {
  return await opens(world, {
    button: `More actions for ${PROJECT}`,
    path: ["Rename"],
    title: "Rename",
  });
}

/**
 * Has the agent add a note and hold it. The app asks before it quits while an agent holds something
 * on an open board, and the hold lasts a short time after the agent's last call.
 */
async function agentWorks(world: World): Promise<void> {
  const id = world.newBlockId();
  const block = {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    text: "Trains",
  };
  const added = await world.agentCalls("board.block.add", { block });
  assertEquals(added.refused, false, added.text);
  const held = await world.agentCalls("board.lock.acquire", { blocks: [id] });
  assertEquals(held.refused, false, held.text);
}

/**
 * Words the vault home always shows and a board never does.
 */
const HOME_WORDS = "Recent boards";

/**
 * The page a dialog is opened over.
 */
type Page = "board" | "vault home";

/**
 * Keeps what was seen of `dialog`, opened by `what`, and leaves it. It must be over the page
 * meant, `where`, so a dialog of the vault home never passes for one of the board.
 */
async function keepsAndLeaves(
  world: World,
  where: Page,
  what: string,
  dialog: OpenDialog,
): Promise<void> {
  const behind = await world.hands(DialogHands).seesBehind();
  assertEquals(behind.includes(HOME_WORDS), where === "vault home", `${where}: ${behind}`);
  const seen = opened.get(world) ?? [];
  opened.set(world, [...seen, { where: `${where}: ${what}`, dialog }]);
  await world.hands(DialogHands).leaves();
}

/**
 * Opens and leaves each of `ways` over the page `where`, then the question an agent that may only
 * read raises when it asks for more, which leaving refuses.
 */
async function opensEach(world: World, where: Page, ways: readonly WayToDialog[]): Promise<void> {
  for (const way of ways) {
    const dialog = await opens(world, way);
    await keepsAndLeaves(world, where, [way.button, ...way.path].join(", "), dialog);
  }
  await world.connectAgent("Reading agent", "reader");
  const answer = world.agentAsks("access_request", {});
  const question = await dialogOf(world, "the agent's question");
  assertStringIncludes(question.title, "Reading agent wants to reach more");
  await keepsAndLeaves(world, where, "an agent asks for more", question);
  assertEquals((await answer).refused, true, "leaving the question refuses the agent");
}

/**
 * Adds the steps about the vault home and the sidebar beside it.
 */
function homeSteps(steps: StepTable<World>): void {
  steps.defineStep("the vault home with the sidebar open", atHome);
  steps.defineStep("I open Rename for a project", async (world) => {
    await opensRename(world);
  });
  steps.defineStep("the scrim box is the window below the title bar", async (world) => {
    const { scrim, belowTitleBar } = await dialogOf(world, "the dialog");
    assert(belowTitleBar.top > 0, "the window has a title bar");
    assertEquals(scrim, belowTitleBar);
  });
  // The click may close the dialog itself, as a click on any scrim does. Settings is the row
  // clicked because its page would be seen at once.
  steps.defineStep(
    "a click at a sidebar row closes nothing and opens nothing behind the dialog",
    async (world) => {
      const dialogs = world.hands(DialogHands);
      const before = await dialogs.seesBehind();
      await dialogs.clicksWhere("Settings");
      const changed = await firstSeen(async () => {
        const now = await dialogs.seesBehind();
        return now === before ? null : now;
      });
      assertEquals(changed, null, `behind the dialog was ${before}`);
    },
  );
}

/**
 * Adds the steps that open every dialog, one after another.
 */
function everyDialogSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "each dialog the app can open, on the board and on the vault home",
    async (world) => {
      await world.hands(DialogHands).hasTitleBar();
      await world.makeBoard(BOARD);
      const block = { kind: "shape", text: BLOCK_WORDS, x: 300, y: 120, w: 300, h: 120 };
      const link = { kind: "linkCard", href: "https://example.com/plan", x: 300, y: 320 };
      await addsBlocks(world, [
        { id: world.newBlockId(), ...block },
        { id: world.newBlockId(), ...link, w: 320, h: 80 },
      ]);
      await Deno.mkdir(join(world.root, PLAIN_FOLDER));
      await opensOtherBoardOnce(world);
      await world.connectAgent("Research agent", "writer");
    },
  );
  steps.defineStep("it is open", async (world) => {
    // Just before the board's dialogs, so the agent still holds its note when Exit is picked.
    await agentWorks(world);
    await opensEach(world, "board", ON_BOARD);
    await world.hands(DialogHands).clicksWhere("Home");
    await eventually(
      async () => (await world.hands(DialogHands).seesBehind()).includes(HOME_WORDS),
      "the vault home to show",
    );
    await opensEach(world, "vault home", ON_HOME);
  });
  steps.defineStep("its scrim box equals the window below the title bar", (world) => {
    const seen = opened.get(world) ?? [];
    // One more on each page: the agent's question.
    assertEquals(seen.length, ON_BOARD.length + ON_HOME.length + 2);
    assertEquals(
      seen.map(({ where, dialog }) => ({ where, box: dialog.scrim })),
      seen.map(({ where, dialog }) => ({ where, box: dialog.belowTitleBar })),
    );
    return Promise.resolve();
  });
}

/**
 * Adds the steps about the title bar while a dialog is open.
 */
function titleBarSteps(steps: StepTable<World>): void {
  steps.defineStep("a dialog is open", async (world) => {
    await atHome(world);
    await opensRename(world);
  });
  steps.defineStep("the window buttons in the title bar still work", async (world) => {
    const dialogs = world.hands(DialogHands);
    // Maximize first, so Restore down is the button drawn next in the same place.
    const buttons = [
      ["Maximize", "toggleMaximize"],
      ["Restore down", "toggleMaximize"],
      ["Minimize", "minimize"],
      ["Close", "close"],
    ] as const;
    for (const [name, action] of buttons) {
      const before = (await dialogs.windowAsked()).filter((each) => each === action).length;
      await dialogs.clicksWindowButton(name);
      await eventually(
        async () => (await dialogs.windowAsked()).filter((each) => each === action).length > before,
        `the window to be asked by ${name}`,
      );
      // Maximizing changes the bar's height, and the scrim still starts where the bar ends.
      await eventually(async () => {
        const dialog = await dialogs.open();
        return dialog !== null && dialog.scrim.top === dialog.belowTitleBar.top;
      }, `the dialog to stay open under the bar after ${name}`);
    }
  });
}

/**
 * Adds the steps about a question asked while presenting.
 */
function presentingSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "I am presenting a board whose slide has a link to a site I have not opened before",
    async (world) => {
      await world.hands(DialogHands).hasTitleBar();
      await world.makeBoard(BOARD);
      // The link is a shape on the slide, so a click on it follows it while presenting.
      const slide = world.newBlockId();
      const link = world.newBlockId();
      const at = { parent: slide, x: 80, y: 100, w: 300, h: 120 };
      const href = "https://example.com/plan";
      await addsBlocks(world, [
        { id: slide, kind: "frame", x: 0, y: 0, w: 900, h: 520, title: "Start" },
        { id: link, kind: "shape", text: LINK_WORDS, href, ...at },
      ]);
      await world.hands(DialogHands).presents();
    },
  );
  steps.defineStep(
    "I click the link",
    (world) => world.hands(DialogHands).clicksOnSlide(LINK_WORDS),
  );
  steps.defineStep("the question about the site is open", async (world) => {
    const { title, words } = await dialogOf(world, "the question");
    assertEquals(title, "Open this link?");
    assertStringIncludes(words, "example.com");
  });
  steps.defineStep("its scrim box is the whole window", async (world) => {
    const { scrim, window } = await dialogOf(world, "the question");
    assertEquals(scrim, window);
  });
}

/**
 * Adds to `steps` what a person does and sees around an open dialog.
 */
export function dialogsSteps(steps: StepTable<World>): void {
  homeSteps(steps);
  everyDialogSteps(steps);
  titleBarSteps(steps);
  presentingSteps(steps);
}
