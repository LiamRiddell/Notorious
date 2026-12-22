# @notorious/plugin-tags

The tags plugin (ADR-0123): named tags in palette colors that a person or an agent puts on stickies,
six edits that change them (which are also MCP tools), the person's own highlight of the stickies
carrying chosen tags (a request, ADR-0236) and the sticky's Tags popover. It is the fourth feature
moved into a package of its own and the first with edits, which the app's board worker plans
(ADR-0364, ADR-0369); its manifest is the `tags` row of `@notorious/plugins`, which names this
package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/app/plugin` and `@notorious/app/page`, and React. No core
package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands and their plans alone, data only, for the core, its MCP gateway and
  the board worker.
- `module.ts`: `TAGS_PAGE`, everything the plugin hands the page.
- `src/tagCommands.ts`: the six edits and `app.view.highlight_tags`, with its input.
- `src/tagPlans.ts`: how each edit plans against the board (`PlanBoard`), naming tags by name.
- `src/tagHighlight.ts`: the highlight's model: the tags kept and the blocks drawn whole.
- `src/tagHighlightPart.ts`: the part each open board keeps: it takes the board's tags from the
  snapshot and each patch (`loaded`, `patched`) and is ended by Escape (`dismiss`).
- `src/tagHighlightShown.ts`: the board's tags and the picked ones, which the pill and the menu
  read.
- `src/tagHighlightPill.tsx`, `src/tagHighlightMenu.ts`: the pill over the board and the main menu's
  Highlight tags.
- `src/tagHandlers.ts`: how `app.view.highlight_tags` runs on the board's screen.
- `src/tagsPanel.tsx`: the Tags popover the context toolbar opens for a sticky's Tags row.

## What stays the core's

A board's tags are stored data: the protocol's shapes and edits, the model's list and each block's
ids, the page's `TagDirectory` and the chips on a sticky, search, the filter by tag, the exports and
a thread's discard all stay in the core and work with the plugin off. The plugin reads the board's
tags only from what the core hands its board part (`loaded`, `patched`, `BoardPartHost.blocks`) and
from the style ports. See plugins.md, "The tags plugin's seam".

The plugin's words are its own (ADR-0401): its English is `words.ts` (`./words`), which the app's
second script carries, said through its words part (`src/tagsWords.ts`), which its `PagePlugin`
hands the page, and `tests/tagsWords.test.ts` reads every one in the accented and mirrored
languages.
