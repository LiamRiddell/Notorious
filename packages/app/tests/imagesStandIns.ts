/**
 * @module
 * A stand-in for the images plugin's kind (ADR-0388) in the page's picture tests: the page's
 * decoding and cache of pictures, its crop mode, its alt text field and its drop and paste are the
 * core's, and read a kind's definition for whether it shows a picture; the image's definition is
 * the images plugin's, which no package here may import. The stand-in is a kind named `image` that
 * shows a picture, keeps its ratio and turns, joined as the app joins the plugin's model part.
 * The plugin's own definition is tested in `packages/plugin-images` and with the app's composition
 * (`apps/desktop/plugins/tests/imageModel.test.ts`). Importing this module joins it.
 */
import { BLOCK_DEFINITIONS, defineBlock, IMAGE_MINIMUM_SIZE } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import { declarationOf } from "@notorious/plugins";

/**
 * The stand-in image kind: a note's rules, with a picture, a caption and no text to edit.
 */
const IMAGE_STAND_IN = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "image",
  noun: Object.freeze({ bare: "image", indefinite: "an image", plural: "images" }),
  minimumSize: IMAGE_MINIMUM_SIZE,
  resize: "keep-ratio",
  rotatable: true,
  flips: true,
  solve: false,
  fields: {
    title: "caption",
    body: false,
    collapsible: false,
    target: false,
    image: true,
    maxText: 1_000,
  },
});

/**
 * What the join refused: none, or the test that imports this module fails at once.
 */
export const IMAGE_STAND_IN_REFUSALS = declarationOf("images") !== undefined
  ? []
  : joinModelParts([{
    plugin: "images",
    release: "0.15.0",
    version: 1,
    blockKinds: ["image"],
    commands: { names: [], prefixes: [] },
    kinds: [IMAGE_STAND_IN],
    migrations: [],
  }]);
