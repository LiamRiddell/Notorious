# @notorious/plugin-export-extras

The export extras plugin (ADR-0362): a board or its blocks as a PNG or a PDF. For an agent,
`board.clipboard.copy_image` answers a picture of the blocks named, `board.export.image` the board's
PNG and `board.export.pdf` its PDF (ADR-0142); for a person, Copy as image
(`app.selection.copy_image`, Ctrl+Shift+C) copies a PNG of the selection. It is the fifth feature
moved into a package of its own (ADR-0364, ADR-0375); its manifest is the `exportExtras` row of
`@notorious/plugins`, which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/fragment`, `@notorious/app/plugin` and `@notorious/app/page`, and React. No core
package imports it; the app's composition (`apps/desktop/plugins/`) does.

## What is here

- `commands.ts`: the commands alone, data only, for the core and its MCP gateway.
- `module.ts`: `EXPORT_EXTRAS_PAGE`, everything the plugin hands the page.
- `src/exportCommands.ts`: the three render commands, which read the core's inputs, and Copy as
  image with its input and its key.
- `src/exportExtrasPage.ts`: how Copy as image runs on the board's screen, and the page parts.

## What stays the core's

The painting: the core's answer to each render command and its requests to the window
(`imageRequests.ts`, `AppCore.agentRender`), which the core's own exports take too (a Mermaid
diagram's PNG, a project or vault export's images, the board export's PNG and PDF, refused while the
plugin is off); the render inputs in `@notorious/commands`; and the page's painter and clipboard,
which the handler reaches through `PluginPort.copyImage`. The rows that run the commands stay in the
selection menu and the export dialog, shown only while the plugin is on. See plugins.md, "The export
extras plugin's seam".

The words Copy as image says (copied, scaled down, select items first) are still the app's, with the
clipboard that says them.
