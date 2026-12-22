# @notorious/plugin-images

The images plugin (a request, ADR-0117, ADR-0124): a picture on the board, added by a drop, a paste,
the Image row's Open dialog or an agent, cropped, replaced, described with alt text and captioned.
It is one of the plugins that own a block kind, as the stamps plugin is (ADR-0388); its manifest is
the `images` row of `@notorious/plugins`, which names this package as its `codePackage`.

May depend on: the interfaces a plugin package may import, as `tools/boundaries.ts` lists them:
`@notorious/common`, `@notorious/validation`, `@notorious/protocol`, `@notorious/plugins`,
`@notorious/commands`, `@notorious/ui`, `@notorious/i18n`, `@notorious/model/blocks`,
`@notorious/model/plugin`, `@notorious/canvas/plugin`, `@notorious/app/plugin` and
`@notorious/app/page`, and React. No core package imports it; the app's composition
(`apps/desktop/plugins/`) does.

## What is here

- `module.ts`: `IMAGES_PAGE`, everything the plugin hands the page, and `IMAGE_KIND`, its one
  `BlockKindPart`.
- `commands.ts` (`@notorious/plugin-images/commands`): `IMAGES_COMMANDS` and the plans, data only,
  for the core, its MCP gateway and the board worker.
- `model.ts` (`@notorious/plugin-images/model`): `IMAGES_MODEL`, the plugin's model part, with the
  image's definition, for every process that reads a board (ADR-0368).
- `src/imageDefinition.ts`: the image's definition (`IMAGE`), its style, its border and corners as
  drawn (`imageEdges`) and its Markdown, CSV and JSON Canvas writers.
- `src/imagesModel.ts`: `IMAGES_MODEL`, data and pure functions with no I/O.
- `src/imageEdits.ts`, `src/imagePlans.ts`: `board.image.add`, `.match_size`, `.crop`, `.replace`
  and `.alt_text`, and how each plans against the board; `src/imagesCommands.ts` joins them as the
  plugin's `CommandPlugin`.
- `src/imageDrawing.ts`: how the canvas draws an image, its placeholder until its picture is shown,
  its picture's frame and place, mirrored as it is flipped.
- `src/imageView.ts`, `src/imageRows.ts`, `src/imageCard.tsx`: the image's view, its Picture section
  (Crop, Replace, Alt text), its Image make row and its card close up.
- `src/imagesPage.ts`: the parts as the page takes them.

## What stays the core's

What a picture is, since a table's covers and a Mermaid diagram's drawing are pictures too:
`packages/model/src/blocks/picture.ts` (the `images` export folder and path, the sizes a picture is
shown at, a crop's size, the alt text's limit, Markdown alt text, a JSON Canvas picture). The
vault's storage of picture files, written once by content, their checks (`imageFile.ts`), the vault
worker's fence and `vault.image.store`; the page's decoding and cache of pictures, the canvas's
picture fade and sprite. The `app.image.*` view commands and their handlers, beside the Open dialog,
crop mode, the alt text field and the clipboard's picture they open, which the board draws and which
run this package's edits by name; and the drop and paste pipeline, which adds notes and links too
and refuses each picture by name while this plugin is off, before anything is stored. The image's
wire shape (`BLOCK_KINDS`, `IMAGE_ASSET`, `IMAGE_CROP`) is the protocol's. The plugin's words are
its own (ADR-0401): its English is `words.ts` (`./words`), which the app's second script carries,
said through its words part (`src/imagesWords.ts`), which its `PagePlugin` hands the page, and
`tests/imagesWords.test.ts` reads every one in the accented and mirrored languages.
