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
| `@held:<feature id>` | For a feature held back from release (ADR-0421). The runner refuses it today; it does not skip it. |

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

The steps are in `e2e/steps/`, one file per area (`benchmarks.ts`, `board.ts`, `copying.ts`, `devPage.ts`, `exports.ts`, `history.ts`, `locking.ts`, `lookingBack.ts`, `settings.ts`, `typedLeftovers.ts`, `undoing.ts`), and `all.ts` puts them in one
table. `richBoard.ts` holds a board with a block of each common kind, for a scenario that needs more than a sticky. Read them before writing a new one, since most scenarios need none. A step is a sentence with `{string}`, `{int}` and `{word}` in it and a function on the world:

```ts
steps.defineStep("{word} adds a sticky {string}", async (world, args) => {
  await world.person.addsSticky(textAt(args, 1));
});
```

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
- What a person does is a method of `Person` in `e2e/runner/person.ts`, written twice: on the core in
  `CorePerson`, and in the window in `PagePerson` (`e2e/runner/window.ts`), where it finds things by role
  and name. A thing only the window can do throws `scenario.step.needs-window` in `CorePerson`. A step whose
  words only a window can keep, such as a row of a menu or the clipboard, uses the page itself
  (`world.person.page`) with the pointer and the keyboard, and never asks it for more than a person sees.
- A Given that sets the stage runs the board's commands with `world.sets`, which waits until a window would
  be given the change. A Then about everything a board holds compares two moments of it (`world.keepsBoard`,
  `world.boardNow` and `contentsOf` in `e2e/runner/boardContents.ts`).

## When one fails

The run prints the scenario, then the step that failed as `<file>:<line> <keyword> <words>`, then why. For
an Outline the scenario's line is that of its Examples row. A failing window scenario also keeps
`trace.zip`, `page.png` and `scenario.txt` in `.scenario-out/<feature>/<scenario>-<line>/` (with `-dark` on
the end for a dark run), and the output names that folder; open the trace with `npx playwright show-trace`.

## Prove it bites

Before the pull request, break the feature on purpose in a throwaway `git worktree` and watch the scenario
fail at the step you expect. A scenario that still passes with its feature broken proves nothing.

The parser behind the feature files is one module, `e2e/runner/gherkin.ts`
(ADR-0685);
how this relates to the planned end-to-end suite is in
ADR-0012.
