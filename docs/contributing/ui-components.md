# UI components, stories and baselines

Every screen of Notorious is drawn from one kit of tokens and components, and every component has stories
that run in light and dark. This page is for a change a person can see: where things live, how to write a
story, which checks run and how screenshot baselines are kept. The commands are on
[commands.md](commands.md), and the code rules, including the interface rules, are in
[AGENTS.md](../../AGENTS.md) and [docs/style-guide.md](../style-guide.md).

## What a visible change must be

Every change a person can see holds to the same bar: consistent, keyboard friendly, accessible, right in both
themes, and fast.

- **Every value is a kit token.** Colors, type sizes, spacing, radii, shadows, durations and easing come
  from the kit, never from a literal in a component. A missing token is proposed for the kit, not invented
  in the app: say which value you need and why in the pull request, and a maintainer adds it to the token
  file.
- **Every interactive part has every state:** default, hover, pressed, focus, disabled, and loading,
  empty or error where they apply. A new class a person can press needs a hover rule, a held rule in
  `packages/ui/src/kitPressed.ts` and a focus story in `Kit/States`, or an entry in
  `packages/ui/src/kitStatesOwed.ts` that says which part answers for it. `deno task style` and a test fail
  without them (the control states check).
- **Every surface that appears has an enter and an exit,** and motion follows the app's one motion policy,
  including the reduce motion setting.
- **Anything on the board that is about a block holds its size on screen at every zoom.**
- **Every word comes from the message catalog,** never from a string in a component
  (`deno task i18n`).
- **Keyboard first.** Every control is reachable and usable by keyboard, with a visible focus ring, and
  every region has an accessible name. The accessibility check in every story fails on any violation.
- **Fast.** A change must not make a canvas budget in `benchmarks/budgets.json` slip.

Right-to-left and mirrored layouts are not supported yet, so build and test nothing for them.

## Where things live

| What | Where |
| --- | --- |
| Design tokens, as data | `packages/ui/tokens/tokens.json` |
| Typed token tables, generated | `packages/ui/src/tokens.ts`, `sizeTokens.ts`, `motionTokens.ts`, `colorTokens.ts`, `typeTokens.ts`. Run `deno task tokens:sync` after the data changes and never edit them by hand. |
| The kit's components, as the design system builds them | `packages/ui/src/kit/`. Generated and never edited by hand; a fix the kit needs goes in as a request to the maintainers or as a recorded patch in `tools/kitPatches.ts`. |
| shadcn/ui components, as its CLI writes them | `packages/ui/src/base/`. Never edited by hand, and the app imports the kit, never this folder or Radix. |
| Parts the kit does not carry yet, made here | `packages/ui/src/parts/`, one file per part with its style beside it, reached as `Nui.<Part>` from `@notorious/ui/kit` like any kit part (ADR-0686) |
| The kit's wrappers the app imports | `@notorious/ui/react` (Button, IconButton, TextField, Panel, Toolbar, ContextMenu, Dialog, Toast and more) |
| Icons | `iconSvg({ name })` from `@notorious/ui`; the set is chosen in `packages/ui/icons/` and `deno task icons:sync` |
| App screens and chrome | `packages/app/src` |
| A plugin's components | `packages/plugin-<name>/src`, with its stories in `packages/plugin-<name>/stories` |
| Stories | `packages/<name>/stories/*.stories.tsx` |
| The Storybook harness, shared story parts and plays | `storybook/harness/` |
| Screenshot baselines | `storybook/baselines/` |

The app draws the board's cards as kit components over a PixiJS canvas, so a change to how a block looks
may be in the canvas package (`packages/canvas/src/blocks`), the app's view for the kind, or both. Read
[architecture-tour.md](architecture-tour.md) first if you are not sure which.

## Find, widen, add

New interface is always built as a Nui part. The app and the plugins never make a control or a
surface of their own, and `deno task style` refuses one (rule `nui-parts`). Work in this order and
stop at the first step that does the job.

1. **Find.** Look for the part on `Nui`: its props are in `packages/ui/src/kit/index.d.ts`, the made
   parts are in `packages/ui/src/parts/`, and Storybook shows both. Most needs are a `Button`, an
   `Input`, a `Textarea`, a `Select`, a `Menu`, a `Popover` or a `Surface` with the right props.
2. **Widen.** When a part nearly fits, widen it. A made part is changed in `packages/ui/src/parts/`
   in the same pull request, with its story and tests. A kit part is widened in the design system
   and synced (`deno task kit:sync`), or carried as an amendment (ADR-0410) or a recorded patch in
   `tools/kitPatches.ts` until the next sync. Do not copy a part to change it.
3. **Add.** When no part does the job, add one to `packages/ui/src/parts/`:
   - `<part>.tsx` holds the part. It imports the kit as `KIT` from `../kitLoaded.ts`, never from
     `kit.ts` or `@notorious/ui/kit` (they import the made parts), and nothing from the app, so
     every word a person reads is a prop.
   - `<part>Css.ts` holds its style as one constant in kit tokens only, joined into
     `KIT_AMENDMENTS_CSS` in `packages/ui/src/kitAmendments.ts` and listed in `MADE_PART_CSS` in
     `packages/ui/tests/madeParts.test.ts`, which checks it.
   - `parts/index.ts` lists it in `MADE_PARTS`, which puts it on `Nui`.
   - Before anything uses it, it has every state, its keyboard, both themes, an enter and an exit if
     it appears, its own stories and unit tests. The stories are in
     `packages/ui/stories/<part>.stories.tsx`: at least `States` and `Keyboard`, each with a play
     function that checks what it does, in both themes. The unit tests are in
     `packages/ui/tests/<part>.test.tsx`. `storybook/tests/madePartStories.test.ts` fails for a part
     in `MADE_PARTS` that lacks any of them.

When a later kit sync brings a part of the same name, the kit's part is the one `Nui` gives, and
`packages/ui/tests/madeParts.test.ts` fails until the made part and its style are deleted. A sync
writes `packages/ui/src/kit/` only, so it never touches a made part.

The hand-made controls and floating surfaces that stood when the rule arrived are counted by file in
`tools/style/handMadeParts.json`. A count may only fall: lower it when you move a control onto a Nui
part, remove the entry when the file is clean, and never add one.

## Writing a story

A story is a file in the package's `stories/` folder that exports a `StoryMeta` as the default and one
`Story` per state, importing only the harness (`storybook/harness`). The board timer's stories
(`packages/plugin-timers/stories/boardTimer.stories.tsx`) are a small complete example:

```tsx
const meta: StoryMeta<BoardTimerArgs> = {
  title: "Board/Timer",
  render: (args) => <BoardTimerStory {...args} />,
  args: { left: 300_000, length: 300_000, paused: false, own: true },
  parameters: { layout: "fullscreen" },
};
export default meta;

export const Paused: Story<BoardTimerArgs> = {
  name: "Paused",
  args: { left: 20_000, length: 60_000, paused: true },
  play: timerHoldsWhilePaused,
};
```

- **Cover every state** the component has, with a `play` function that proves the behavior: a press reaches
  its handler, Escape closes the dialog, focus opens the tooltip. A story with no play is a picture only.
- **Light and dark are automatic.** The toolbar's theme switch, the accessibility check and the
  screenshots all run each story in both themes. Do not write a story per theme.
- **The accessibility check** runs after every story and fails it on any violation, in both themes.
- **Hostile content** belongs in stories too: a very long name, an empty list, text that looks like markup.
- A story's id is made from its title and name: `Board/Timer` and `Paused` give `board-timer--paused`.

Browse the stories with `deno task storybook`, which serves http://127.0.0.1:6106/ with a theme switch in
the toolbar. `deno task storybook:test` runs every story's play function and accessibility check in both
themes, in Microsoft Edge on Windows. Set `NOTORIOUS_STORYBOOK_CHROMIUM` to the path of a Chromium on
another system.

## The UI check

`deno task ui:check` is a rendered check of a surface and its stories. It draws them in a browser and runs
rules over what it sees: text that is clipped or overlaps, touch targets that are too small, contrast,
spacing off the kit's scale, a missing accessible name, a value that is not a token. Run it on your surface
and its stories before you open a pull request:

```sh
deno task ui:check --stories board-timer       # stories whose ids start with a prefix
deno task ui:check --workbench <folder>        # one surface, in seconds, while building
```

Each finding names the rule and the element. Fix what is high precision, and answer each other finding in the
pull request description, saying why it is fine or what you did. `deno task verify` runs the check on the
stories of the UI files your change touches (`tools/uiGateRun.ts`) and blocks on the findings of its high
precision rules.

## Screenshot baselines

`storybook/baselines/` holds a picture of every story in light and dark, `<story-id>.<theme>.png`. The
screenshot task builds Storybook, draws every story in both themes in Microsoft Edge and fails when a
picture differs from its baseline beyond a small tolerance, or when a baseline belongs to no story:

```sh
deno task storybook:screenshots                  # compare every story with its baseline
deno task storybook:screenshots <story id start> # compare the stories whose ids start so
```

Baselines are made and compared on Windows with Microsoft Edge only, since other systems draw text and
shadows a little differently. A change that adds a story, or alters how one looks, refreshes its baselines in
the same pull request:

1. On Windows, run `deno task storybook:screenshots <story id start> --update`, naming the stories the
   change touches. Each picture that differs is written over its baseline, and a named story with no
   baseline gets one.
2. Open each changed file in `storybook/baselines/` and check it shows the intended look and nothing else.
3. Commit the changed baselines with the change, and list the stories whose baselines changed, and why, in
   the pull request.
4. Run `deno task storybook:screenshots <story id start>` without `--update` and see every picture match.

If you work on Linux or macOS, do not commit baselines made there. Say in the pull request which stories
need new baselines, and a maintainer on Windows refreshes them.

## Other Storybook checks

| Command | What it checks |
| --- | --- |
| `deno task storybook:keyboard` | Every menu in every story is reached, opened and closed by keyboard alone, in both themes. |
| `deno task storybook:regions` | F6 and Shift+F6 tour every region of the window with a real keyboard and no mouse. |
| `deno task storybook:tokens` | Changing one design token visibly changes every panel and button of every app screen, so no screen holds a value of its own. |
| `deno task storybook:perf` | The canvas performance probe against the budgets. |

CI runs the Storybook tests, the screenshots, the keyboard, region and token checks and the performance
probe on Windows.

## Finish

A visible change ends with: stories for every state in both themes, `deno task ui:check` run and answered,
baselines refreshed (on Windows), `deno task verify` green, a changeset, and the user documentation under
`docs/features/` updated when the change alters what a person does.
