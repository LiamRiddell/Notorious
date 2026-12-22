/**
 * @module
 * A stand-in for the image's definition, which is the images plugin's model part (ADR-0388), for
 * this package's pointer tests. It has an image's fields (a picture, a caption, no text in place)
 * over a note's rules, and joins this test process's model as the plugin's part joins the app's, so
 * a block of the kind holds its picture. A core package's tests import no plugin package; the
 * plugin's own definition is proved in `packages/plugin-images/tests/`.
 */
import { assertEquals } from "@std/assert";
import { BLOCK_DEFINITIONS, defineBlock } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";

/**
 * The stand-in: a note's rules under the image's name and fields.
 */
export const STAND_IN_IMAGE = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "image",
  noun: { bare: "image", indefinite: "an image", plural: "images" },
  fields: { title: "heading", body: false, collapsible: false, target: false, image: true },
});

assertEquals(
  joinModelParts([{
    plugin: "images",
    release: "0.15.0",
    version: 1,
    blockKinds: ["image"],
    commands: { names: [], prefixes: [] },
    kinds: [STAND_IN_IMAGE],
    migrations: [],
  }]),
  [],
);
