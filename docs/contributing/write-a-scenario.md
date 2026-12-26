# Write a scenario

A behavior a person or an agent would notice is written down as a scenario before it is built: who is there,
the one thing that happens, and what is true afterwards, in plain words. The scenarios live in
`e2e/scenarios/<area>/<feature>.feature`, one file per feature, and `deno task scenarios` runs every one
(a request). A scenario with no passing run fails that
task, so a feature file is never a wish list.

What nobody would notice (how a function rounds, which index a query uses) is not a scenario. It gets unit
tests.

## Run them

| I want to | Command |
| --- | --- |
| Run every scenario | `deno task scenarios` |
| Run one area or one file | `deno task scenarios e2e/scenarios/vault`, `deno task scenarios e2e/scenarios/board/a-sticky-takes-typing.feature` |
| Run the scenarios with a tag | `deno task scenarios @window` |
| Run what my change can reach | `deno task scenarios --affected` |

Several words narrow together: `deno task scenarios @window e2e/scenarios/board` runs the window scenarios
of the board area. A selection that matches nothing fails; it never passes with nothing run. `--affected`
compares with the merge base on `origin/develop`: a changed feature file reaches itself, changed code
reaches every scenario, a changed document reaches none.

A new clone needs `deno install` in the root first, as [setup.md](setup.md) has it. The window scenarios
need the Storybook install as well (`deno install` in `storybook/`) and a browser: the
installed Microsoft Edge on Windows, or the Chromium that `NOTORIOUS_STORYBOOK_CHROMIUM` names anywhere
else. The first one of a run builds the page bundle, which takes about 20 seconds.

## The two kinds of run

| Kind | Tag | What runs it | Use it when |
| --- | --- | --- | --- |
| No window | none | A real core on a real vault in a temporary folder | The point is what is kept, refused or found: a crash, a restart, an agent's rights |
| Window | `@window` | Playwright on the app's real page over that same core, by role and name, with the pointer and the keyboard | The point is what a person sees or does in the window |

Choose no window whenever both would prove the same thing; it is many times faster and runs in
`deno task verify`. The window scenarios run before a release, every night on Windows
(`.github/workflows/nightly.yml`), and whenever you run the task yourself. In both kinds an
agent's steps go to the core's MCP endpoint over HTTP, as a real agent does.

The steps are the same words in both kinds, and they never say which kind runs them. A step that needs the
pointer or the keyboard fails in a run with no window and tells you to tag the scenario `@window`.

| Tag | Meaning |
| --- | --- |
| `@window` | Run in the app's window. On a feature it covers every scenario in the file. |
| `@both-themes` | Run once in light and once in dark. Only with `@window`, and only where the theme could change the outcome. |
| `@held:<id>` | For a feature or a whole plugin held back from release (ADR-0421). The scenario runs with the developer switch on, with or without a window, and the switch stays on when the core restarts. |

The id is the feature's row in `packages/plugins/src/featureTable.ts`:

```gherkin
@held:arranging.separate
Feature: An agent moves overlapping blocks apart
```

For a plugin that is held back whole it is the plugin's id, as in `@held:layers`. The switch lets such a
plugin be turned on, and it stays off until a step turns it on, as a person does in Settings.

The switch opens everything held back at once, as it does in a development run, so the tag says why the
switch is on and does not limit what is open. An id that is not held back today is refused with its file
and line. The change that releases a feature or a plugin therefore takes the tag off its scenarios, which
then run as every person has the app.

There are no other tags. A scenario with any other fails, since a tag that means nothing to the runner is
how a scenario ends up passed over.

## A good one and a bad one

Good, as `e2e/scenarios/vault/a-note-told-done-is-kept.feature` has it (there the Givens are the file's
Background):

```gherkin
Scenario: The note survives the core restarting
  Given Sam has a board "Plan"
  And Sam adds a sticky "Keep me"
  When the core restarts
  Then Sam sees a sticky "Keep me" on the board
```

It names who is there, one thing happens, and the outcome is something Sam could see. It would still be
true if the vault's file format changed tomorrow.

A scenario about two people says two people, and until people can join a board from another computer
(0.73.0) its run may be one person in two windows
(ADR-0717).

Bad:

```gherkin
Scenario: Journal replay works
  Given the vault worker has flushed batch 3 to the journal
  When Sam clicks the button with id "add-sticky" and then the core restarts
  Then the board actor's block map has 1 entry
  And the test passes
```

| What is wrong | Write instead |
| --- | --- |
| The name and the Given speak of the code (journal, batch), not of what anyone notices | "The note survives the core restarting", "Sam adds a sticky" |
| Two things happen in the When, so a failure does not say which one broke the promise | Give a new scenario one When: move the setting up to Given, or write two scenarios |
| "clicks the button with id" says how, and ties the words to one kind of run | "Sam adds a sticky", which either kind can do |
| The Then looks inside the code, where a wrong outcome can hide behind a right count | "Sam sees a sticky ... on the board" |
| "the test passes" checks nothing | Leave it out |

## Add a step

The steps are in `e2e/steps/`, one file per area. Read them before writing a new one, since most scenarios need
none. A step is a sentence with `{string}`, `{int}` and `{word}` in it and a function on the world.
`e2e/runner/richBoard.ts` makes a board with a block of each common kind, for a scenario that needs more than a
sticky.

A new feature brings a file of its own, and it is found by its name: `e2e/steps/<feature>.ts` exports the
function `<feature>Steps`. There is no list to add it to.

```ts
// e2e/steps/tea.ts
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

/**
 * Adds to `steps` what a person does with tea.
 */
export function teaSteps(steps: StepTable<World>): void {
  steps.defineStep("{word} asks for tea with {string}", async (world, args) => {
    await world.person.addsSticky(`Tea with ${textAt(args, 1)}`);
  });
}
```

Every run fails, and names the file, when one brings no such function or no step, does not load, tells a sentence
another file tells already (both are named), or is anything but a file of steps. So nothing else goes in
`e2e/steps/`.

A scenario about someone building Notorious, not using it, has no board to look at. Its steps work in a
`Workshop` (`e2e/runner/workshop.ts`): a small checkout in the scenario's own folder, where a step adds
files and runs the real commands, and the real checkout is never touched. `e2e/steps/nuiParts.ts` shows how.

The runner does not count the Whens, so a scenario already promised with none or two still runs. It does
refuse a scenario with no steps, or with no Then of its own (a Then in the Background does not count).

Every line of a feature file is accounted for. A line that is neither empty nor a remark (`#`) has to run
or be used, or the file is refused with the line's number and its words. So these are refused: a
misspelled keyword (`Givn`, `Scenaro:`), a header with no steps, an Outline with no Examples row, a column
its Outline never uses, a `<name>` with no column, a tag the runner does not honor, and a table or a
quoted text (`"""`) under a step that takes none. So is a file under `e2e/scenarios/` whose name does not
end in `.feature`.

A step that reads a table or a quoted text says so as its last argument, and then has to be given one:

```ts
steps.defineStep("the board has these stickies", async (world, _args, step) => {
  for (const [text] of step.table ?? []) await personSeesSticky(world, text ?? "");
}, "table");
```

A step nobody wrote fails the scenario and names the file and line. Two steps that both match fail too.

The rules a step keeps:

- A Given may set the stage through the core the world holds. A When and a Then go the person's own way
  (`world.person`) or the agent's (`world.agentCalls`), never around them.
- No step makes its own outcome true. A Then reads what the person or the agent can read.
- A Then about something that is not there keeps looking for a while (`firstSeen` in
  `e2e/runner/watch.ts`). The window draws a moment after an act, so one look would pass too early.
- The world may do what no person can: stop a worker, restart the core. That is the fault the scenario is
  about, not the outcome.
- What a person does that the world has no verb for goes in hands of the feature's own, below. In the window
  they find things by role and name. A step whose words only a window can keep, such as a row of a menu or the
  clipboard, uses the page itself (`world.person.page`) with the pointer and the keyboard, and never asks it for more
  than a person sees. In a run with no window that throws `scenario.step.needs-window`.
- A Given that sets the stage runs the board's commands with `world.sets`, which waits until a window would
  be given the change. A Then about everything a board holds compares two moments of it (`world.keepsBoard`,
  `world.boardNow` and `contentsOf` in `e2e/runner/boardContents.ts`).

## Bring hands of your own

A feature does not change `e2e/runner/person.ts`, `window.ts` or `world.ts`, nor `e2e/steps/all.ts`. Features are
built side by side, and a line of each in the same files is how they clash
(ADR-0718). What your steps need
beyond the world's verbs is a class in `e2e/hands/<feature>.ts`, made from the scenario's place:

```ts
// e2e/hands/panels.ts
import { ScenarioError } from "../runner/gherkin.ts";
import type { HandsPlace } from "../runner/hands.ts";
import type { PagePerson } from "../runner/window.ts";

/**
 * What a person does with a panel, and what a second person sees of it.
 */
export class Panels {
  readonly #place: HandsPlace;
  #second: PagePerson | null = null;

  constructor(place: HandsPlace) {
    this.#place = place;
  }

  /**
   * Opens the panel called `name` with its button.
   */
  async opens(name: string): Promise<void> {
    await this.#place.window().page.getByRole("button", { name, exact: true }).click();
  }

  /**
   * Has a second person open the same board in a window of their own.
   */
  async joinsAnotherPerson(): Promise<void> {
    this.#second = await this.#place.opensAnotherWindow();
  }

  /**
   * How many panels the second person sees.
   */
  async secondSees(): Promise<number> {
    if (this.#second === null) throw new ScenarioError("scenario.invalid", "Nobody else is there");
    return await this.#second.page.getByRole("complementary").count();
  }
}
```

A step asks the world for it by the class. It is made the first time and is the same one until the scenario ends;
the next scenario gets its own.

```ts
// e2e/steps/panels.ts
import { Panels } from "../hands/panels.ts";
import { type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

/**
 * Adds to `steps` what a person does with the panels.
 */
export function panelsSteps(steps: StepTable<World>): void {
  steps.defineStep("I open the panel {string}", async (world, args) => {
    await world.hands(Panels).opens(textAt(args, 0));
  });
}
```

What the place (`HandsPlace` in `e2e/runner/hands.ts`) gives:

| Asked of the place | What it is |
| --- | --- |
| `world` | Every verb a step has: `world.board`, `world.root` (the scenario's folder), `world.sets(commands)` to set the board up, `world.person`, the agent's calls |
| `core()` | The core running now. Ask each time and never keep it, since a restart makes a new one |
| `appState` | The app's state, which outlives a restart |
| `window()` | The person's window: `window().page` is its page, `window().stillPicture()` a picture once nothing moves |
| `opensAnotherWindow()` | A second window on the same core and board. The world closes it, and keeps its picture and trace when a step fails |
| `opensWindow()` | Opens the app on what there is, which is the first setup when there is no vault. `isAbout(board, name)` first says which board, for a vault the hands brought. Every window that is open is closed first |
| `windowOpensWith(script)` | Runs a script on the page before the app's own, in every window from here on. The person's window is opened again, if it is open |
| `coreStartsWith(options)` | Starts the core with something of the feature's: a slow provider, an update that is ready. The options are `CoreChange` in `e2e/runner/hands.ts` |
| `closes(close)` | Closes what the hands started themselves, such as a server, a program or a browser |
| `keeps(name, keep)` | Adds to the evidence of a failing `@window` run, in a folder of its own |
| `kind`, `theme` | Which run this is |

- **Closing.** Say `closes` as soon as there is something to close. When the scenario ends, held or not, the last
  one said is closed first, each also when another fails, and then the windows, the core and the folder go.
- **The window.** Everything about it fails in a run that has none and tells you to tag the scenario `@window`.
  A step does not check for it.
- **Second windows.** `opensWindow`, `windowOpensWith` and a restart of the core close them too, so open a second
  window after those.
- **The core's options.** `coreStartsWith` restarts the core and keeps the options for every later start. Say it in
  the first Given, before the board is made and an agent connects. The options are the fields of `CoreChange` in
  `e2e/runner/hands.ts`. Take the type of one from there, such as `NonNullable<CoreChange["updates"]>`:
  `@notorious/core` does not export all of them, and `deno task scenarios` does not check types, so a type that is
  not there fails only in `deno task check`. `e2e/hands/slowModel.ts` is a whole example:

  ```ts
  export class SlowModel implements ModelSource {
    // ...
    async isWithinReach(): Promise<void> {
      await this.#place.coreStartsWith({ models: this });
    }
  }
  ```

  Three things are refused: one option with two values, since two features cannot each give their own; a folder or
  a file that is not under `world.root`, since the next scenario would find what is written there; and
  `unreleasedPlugins`, since what is held back is opened by the tag `@held:<id>` and nothing else.
- **Release notes.** With `notes` of a version the app has not shown, What's new opens over Home and covers the
  boards there, so `Sam has a board "Plan"` waits 30 seconds and fails. Start from an empty vault
  (`world.makeVault()`) and close What's new. Then make the board with `world.makeBoardBeside(name)`, say `isAbout`
  and open the app again with `opensWindow()`.

Unit tests of the hands go in `e2e/hands/tests/`. If your hands need something the place does not give, that is a
change to the runner: a pull request of its own, before the feature's.

## When one fails

The run prints the scenario, then the step that failed as `<file>:<line> <keyword> <words>`, then why. For
an Outline the scenario's line is that of its Examples row. A failing window scenario also keeps
`trace.zip`, `page.png` and `scenario.txt` in `.scenario-out/<feature>/<scenario>-<line>/` (with `-dark` on
the end for a dark run), and the output names that folder; open the trace with `npx playwright show-trace`.
Each other window, and each thing a feature's hands keep, has a folder of its own beside them, such as
`1-another-window`; `not-kept.txt` in one says why it could not be kept.

When something the hands opened does not close either, the scenario's error is that one, with no line of the feature
file and no evidence folder in it. The step that failed is printed above it, and the evidence is where it always is.

## Prove it bites

Before the pull request, break the feature on purpose in a throwaway `git worktree` and watch the scenario
fail at the step you expect. A scenario that still passes with its feature broken proves nothing.

The parser behind the feature files is one module, `e2e/runner/gherkin.ts`
(ADR-0685);
how this relates to the planned end-to-end suite is in
ADR-0012.
