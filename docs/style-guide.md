# Style guide

Notorious is written for people to read. Every rule here exists so that someone new to a file can understand it without help: what each name means, what each function does, and why the tricky parts are the way they are. Code that works but cannot be read is not finished.

Most rules are checked by `deno task style`, which `deno task verify` runs as a gate, so a pull request that breaks one does not merge. The rest are checked in review. The table at the end says which is which.

## Formatting

- **Spaces, never tabs.** Two spaces per level, set in `deno.json` and applied by `deno fmt`. A tab anywhere in a source, document or configuration file fails the check.
- **Lines of at most 100 characters** in TypeScript, enforced by `deno fmt`.
- **Group with blank lines.** Inside a function, a blank line separates the steps, so a reader sees its shape before reading a line of it.

## Comments

- **Every export has a TSDoc comment**, and every TSDoc comment spans several lines, even when its text is one line:

  ```ts
  /**
   * The largest page accepted, in characters, before encoding.
   */
  export const MAX_PAGE_LENGTH = 8 * 1024 * 1024;
  ```

  The one-line form, `/** ... */`, is never used.
- **Members of exported classes and interfaces have TSDoc** too, unless the name alone says everything (a `name` field on a `Writer` needs no comment; `expires` does, to say when and on which clock).
- **Complicated logic has inline comments** that say why, not what. Any function longer than 25 lines has at least one comment inside it explaining its steps.
- **A file starts with a `@module` comment** saying what the file is for and how it fits in.

## Names

- **Full words.** Names say what they hold or do, with no abbreviations: `operations`, not `ops`; `document`, not `doc`; `specification`, not `spec`; `module.ts`, not `mod.ts`; `collaboration-server`, not `collab-server`. This applies to file names, folder names and every name the code declares.
- **Allowed short forms** are the ones everyone reads the same way: `id`, `url`, `ms` (milliseconds, as a unit suffix), `ui`, `io`, `api`, `json`, `html`, `css`, `svg`, `mcp`, `crdt`, `ffi`, and folder names `docs`, `src`, `adr` and `e2e`.
- **Single letters** only for coordinates and sizes (`x`, `y`, `z`, `w`, `h`) and loop counters (`i`, `j`, `k`). A sort comparison is `(left, right)`, a caught error is `error`, a match is `match`.
- **Names that mirror an outside API** keep that API's spelling (Deno's `sanitizeOps`, Windows' `GetMonitorInfoW`), because changing them would break the call.
- The check lists the abbreviations it refuses in `tools/style/wordLists.ts`; adding one there makes it a rule.
- **camelCase file and folder names**, as in the monaco-editor source (ADR-0043): `pageBridge.ts`, `blockModules/note.ts`, `kitCards.tsx`. Never snake_case (`page_bridge.ts`), kebab-case or a leading capital. A package's own folder keeps its package name (`packages/collaboration-server`), and Markdown pages keep hyphenated names because they become web addresses.
- **A file's role is a dotted suffix**: tests are `*.test.ts`, stories `*.stories.tsx`. A worker's entry file is `worker.ts` when it is its package's only worker and `<name>Worker.ts` beside others (`exportWorker.ts`, `replayWorker.ts`). The name before the role is the thing itself, so `textModel.test.ts` sits beside `textModel.ts`.
- **No name starts with an underscore**, except a binding the code must write but does not use: a positional parameter a caller passes (`(_token, client) => ...`) or a property set aside from a rest copy (`const { type: _type, ...fields } = raw`). There the underscore is how `deno lint` knows the binding is unused on purpose. A private member uses `#`.

## Types

- **No escape hatches** (ADR-0044). Code never tells a checker to look away:
  - no `any`; name the type, or take `unknown`;
  - no comment that turns a rule off (`deno-lint-ignore`, `deno-fmt-ignore`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`); change the code so the rule passes, or change the rule in `deno.json` for everyone, with a reason;
  - no type assertion (`value as Shape`, `value as unknown as Shape`); `as const` is fine, because it asserts nothing;
  - no non-null assertion (`value!`); check for the missing value and handle it.
- **Tests follow the same rule.** A test that hands a function a value its types forbid calls it with `Reflect.apply(method, target, [values])`, as code written in JavaScript would; a value the test has just made, or an entry it knows is there, is read with `present(value, what)` from the test kit, which fails the test by name when it is missing; a message or document is read through its schema (`readServerMessage`, `read(schema, value)`).
- **Good errors** (ADR-0321, ADR-0326, errors.md). Every error thrown in shipped code is one of the standard classes or a domain class over one, with a registered code, never a plain `new Error(...)` or a built-in error made by hand (`new TypeError(...)`); reuse a standard class (`ArgumentError`, `NotFoundError`, `TimeoutError` and the rest, named after .NET's exceptions) before writing your own, and a domain class only when it adds meaning, extending the closest standard one, never `Error` or `NotoriousError` itself. A `catch`, and a promise's `.catch` or `.then` rejection handler, uses what it caught: it names the failure it expects and throws the rest on (`ignoreExpected(error, SyntaxError)`, `fallbackWhenExpected(error, null, DOMException)`), or hands it to the log (`logFailure`, `loggedFallback`) or, on the page, to the watchdog (`reportError`). A catch that binds nothing, an empty one, one bound with an underscore and a handler that takes no error are refused, everywhere, with no allowance.
- **A value from outside is `unknown` until a schema reads it**, and its type is the type the schema infers, never a second hand-written copy of it.
- **Defined types.** A shape used in more than one place is a named `type` or `interface`, so a reader finds it by name.
- Files written before the rule hold at most the escape hatches listed for them in `tools/style/escapeHatchesBeforeTheRule.ts`. A pull request that converts an area removes its escape hatches and lowers or deletes its lines there. Never add a path or raise a number.

## Size

- **Functions of at most 60 lines** (120 in tests). A longer function is split into named steps.
- **Blocks nest at most 4 deep** inside a function. Deeper logic moves into a function with a name that says what it decides.
- **One idea per file.** A file that does several jobs is split, so its name can say what it holds.

## Interface classes

- **Type is set with the kit's class**, one step of the ramp in density.md section 2: `text-caption`, `text-small`, `text-label`, `text-body`, `text-body-medium`, `text-group-label`. Each sets the size, line height and weight together. A Tailwind arbitrary size reads only a `-size` token (`text-[length:var(--text-caption-size)]`); the bare token, `--text-caption`, is a `font` shorthand (`400 13px/20px`), invalid as a font size, so the text falls back to its parent's size. Nothing in the chrome is set below the ramp's 12 px floor: a count on a badge or chip is `text-mono-small`, the smallest prose `text-caption`, and neither a Tailwind arbitrary size under 12 px nor Tailwind's `text-xs` is used.
- **The primary button is the last of its row**, on the right, the others before it by weight, the heaviest nearest (density.md section 3, ADR-0328): the eye ends a row on the right, where the next step is. A right-to-left page mirrors the row. Give a kit component its actions through `rowActions` or `rowButtons` in `packages/app/src/buttonRow.tsx`, written primary first, never as a list of strings, which the kit draws primary first.

## Language

- **American English** in code, comments, documents, user interface text and commit messages: `color`, `behavior`, `license`, `center`, `initialize`, `canceled`. The check knows the common British forms and refuses them.
- **Plain language.** Say what happens, with numbers where there are some. Words that sound weighty but say nothing are refused: "load-bearing", "leverage", "seamless", "robust", "blazing", "simply", "obviously", "basically", "utilize" and the others listed in `tools/style/wordLists.ts`.
- **Words the app shows come from the message catalog**, not from a string in a component (`deno task i18n`, languages.md): add an English message in `packages/app/src/messages/english.ts` and say it with `translate` or `useTranslate`. Dates, numbers, lists and sort order go through `createFormats`, never `toLocaleString` or `Intl` in a component.
- **No emoji**, anywhere.
- **No dashes as punctuation.** No em dash or en dash, and no hyphen standing in for one ("this - that"). Use a comma, a colon, brackets or two sentences. Hyphens in compound words ("write-once") are fine.

## Documents

- **Every system is documented in the repository**, in plain language, on its page under `docs/architecture/`.
- **Every architecture page has at least one Mermaid diagram** showing how its parts connect or how a request flows. A diagram goes beside the text that explains it, never instead of it.
- **Diagrams stay true.** A change that alters a flow updates its diagram in the same pull request.

## What is checked, and how

| Rule | Checked by | Rule name in the check |
| --- | --- | --- |
| Spaces, not tabs | `deno task style` | `spaces-not-tabs` |
| Line length, layout | `deno fmt --check` | (format gate) |
| TSDoc over several lines | `deno task style` | `tsdoc-multiline` |
| TSDoc on every top-level export | `deno task style` | `tsdoc-on-exports` |
| TSDoc on members | Review | |
| A comment in every function over 25 lines | `deno task style` | `comment-long-functions` |
| Comments say why | Review | |
| Full names in files, folders and declarations | `deno task style` | `full-names` |
| Single letters only for coordinates, sizes and loop counters | `deno task style` | `full-names` |
| camelCase file and folder names, roles as dotted suffixes | `deno task style` | `file-names` |
| No name starts with an underscore, except unused parameters and set-aside properties | Review | |
| No `any`, rule switches, type assertions or non-null assertions | `deno task style` | `no-escape-hatches` |
| No plain or built-in error made by hand, no class over `Error`, no catch or handler that drops its error, in any shipped code | `deno task style` | `typed-errors` |
| Type sizes from the kit's classes or `-size` tokens, never a type style's shorthand, and a `font` shorthand always carries its family | `deno task style` | `type-ramp` |
| No chrome text below the ramp's 12 px floor, and no `text-xs` | `deno task style` | `type-floor` |
| A timer started in an effect is cleared by the cleanup it returns, and an animation or transition end handler checks what ended; a warning until 2027-02-01 | `deno task style` | `timer-cleanup` |
| No literal duration, in a style string, a Tailwind `duration-` or `delay-` class, or a numeric duration constant, option or timer in motion code; the kit's duration tokens instead | `deno task style` | `token-durations` |
| No inline curve (`cubic-bezier(`, `steps(`, an easing keyword in a transition, Tailwind's `ease-in`, `ease-out`, `ease-in-out`, `ease-linear`, `ease-[...]` over a literal); the kit's easing tokens instead | `deno task style` | `token-curves` |
| Reduced motion read in one place, `motionPolicy`, never from the media query | `deno task style` | `motion-policy` |
| No literal color (hex, `rgb(`, `hsl(`, `oklch(`, `color-mix(` over a literal, a Tailwind palette class, a canvas `0x` color); the kit's color tokens instead; the few that cannot be tokens are declared with a reason in `tools/style/designLiterals.ts` | `deno task style` | `token-colors` |
| No literal opacity (`opacity:`, `opacity-<n>`, a canvas `alpha`) other than 0 and 1; the opacity tokens instead | `deno task style` | `token-opacity` |
| No Tailwind scale class for spacing, size or inset (`gap-2`, `w-64`), shadow or blur step, layer number, border or ring width, no literal length (`p-[5px]`) and no number for a breakpoint, grid track or layer; the token form instead (`gap-[var(--space-2)]`, `border-[length:var(--stroke-emphasis)]`); a radius is the kit's own name (`rounded-lg` is `radius-lg`) | `deno task style` | `token-scale` |
| A shipped source file holds at most 1,000 lines; today's longer files are listed in `tools/style/oversizedFiles.json`, which only shrinks; a class over the limit is split as ADR-0623 sets out | `deno task style` | `file-size` |
| Every control class of the shipped sheet has a hover and a held rule, or a reason in `packages/ui/src/kitStatesOwed.ts` (ADR-0692) | `deno task style` | `control-states` |
| No control or floating surface made by hand outside the UI package: no plain `button`, `input`, `select` or `textarea` (a tag or `createElement`) and no `nui-float` class; a Nui part instead, widened or added in `packages/ui/src/parts` when none fits (ADR-0686); today's are counted by file in `tools/style/handMadeParts.json`, which only shrinks | `deno task style` | `nui-parts` |
| No type or non-null assertions in `.tsx` files | `deno lint` | `notorious/no-type-assertions` |
| Outside values read through a schema, defined types | Review | |
| Functions of at most 60 lines (120 in tests) | `deno task style` | `function-length` |
| Nesting of at most 4 blocks | `deno task style` | `nesting-depth` |
| One idea per file, blank lines between steps | Review | |
| American English | `deno task style` | `american-english` |
| No filler words | `deno task style` | `plain-language` |
| No emoji | `deno task style` | `no-emoji` |
| No dashes as punctuation | `deno task style` | `no-dashes` |
| A Mermaid diagram on every architecture page | `deno task style` | `mermaid-diagrams` |
| No decision by a block kind's name outside the kinds' modules: no comparison with it, no `case` on it and no list of kinds, directly or through a constant of the file, and no comment that excuses one (ADR-0234) | `deno task boundaries` | `tools/kindNames.ts` |
| Diagrams match the code | Review | |
| The primary button is the last of its row, mirrored right to left | `deno task storybook:test` | `storybook/harness/buttonOrder.ts` |

The `timer-cleanup` rule (a request, pitfall P26)
is a warning until 2027-02-01 and an error from that day. It reads each `useEffect` and
`useLayoutEffect` callback of the chrome (the app, the UI package and the plugins) and finds each
`setTimeout`, `setInterval` and `requestAnimationFrame` in it. The effect must return, at its own
level, a cleanup that calls the matching clear on every path. It does not count a clear in an `if`
or behind `&&`, a cleanup returned from an `if`, or the wrong clear. A timer is held when the block
it starts in returns its own clear, or when another effect of the file returns the clear (a set of
timers one cleanup walks). A one-shot a cleanup itself starts is not read. An inline
`onTransitionEnd`, `onAnimationEnd` or `animationend` listener must compare what ended
(`event.propertyName`, `event.animationName`, `event.target`) or the state it ends; a handler named
by a variable is not read. The pattern that holds is printed with each finding:
`useEffect(() => { const id = setTimeout(...); return () => clearTimeout(id); }, [...])`.
Today's findings, all warnings: `navigationPanel.tsx` and `rowWindowHook.ts` (a frame never
canceled), `windowFrame.ts` (a frame queued by a resize, never canceled),
`plugin-ai-agent/chatContextSource.ts` and `chipPresence.ts` (a timer cleared through another
object or not at all), and `ui/menuFitDom.ts` (an `animationend` listener that lifts panels
without checking what ended).

```mermaid
flowchart LR
  F["Every source, document<br/>and configuration file"] --> T["Text rules<br/>tabs, dashes, emoji, spelling"]
  F --> P["Path rules<br/>full, camelCase file and folder names"]
  F -->|TypeScript| S["Scanner<br/>code apart from comments and strings"]
  S --> D["TSDoc, names, function size,<br/>nesting and escape hatches"]
  F -->|Markdown| M["Prose and diagram rules"]
  T & P & D & M --> R["Report: file, line, rule"]
  R -->|any finding| X["verify fails"]
  L["deno lint, with the notorious plugin"] -->|.tsx syntax tree| A["Type and non-null assertions"]
  A -->|any finding| X
```

The scanner cannot tell the text of a component from code, so `.tsx` files are read for their type and non-null assertions by `notorious/no-type-assertions`, the repository's own deno lint rule, which reads Deno's syntax tree (ADR-0075).

The check reads the names of every `.ts` and `.tsx` file, and the text of every `.ts`, `.md`, `.json`, `.yml`, `.css` and `.html` file except `deno.lock`, `LICENSE`, test fixtures (which are hostile on purpose) and folders that are not ours (`node_modules`, build output). Generated files are checked like any other, so their generators write compliant output. A `.tsx` file's text is not read: the text rules, TSDoc rules, function length and nesting depth do not reach it, and review holds it to them until the scanner can read JSX.
