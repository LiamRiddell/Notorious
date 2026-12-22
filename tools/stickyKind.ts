/**
 * @module
 * The sticky in a test process of a core package (#1544, ADR-0384): the stickies plugin's model
 * part, joined as the app joins it in every process that reads a board, so a test that makes,
 * reads, merges or exports a sticky as its example card sees the sticky's definition. Tests import
 * it first as `#sticky-kind`; the boundary check allows that only from a `tests/` folder, so no
 * shipped core file depends on the plugin. The sticky's definition, its text rule and its JSON
 * Canvas color are handed on for the tests that read them. A test that needs the sticky drawn
 * imports `#sticky-drawing`, and one that needs its view, commands and Bulk mode `#sticky-page`,
 * each of which hands on what this does.
 */
import { joinModelParts } from "@notorious/model/plugin";
import { STICKIES_MODEL } from "@notorious/plugin-stickies/model";

joinModelParts([STICKIES_MODEL]);

export { STICKY, STICKY_CANVAS_COLOR, STICKY_TEXT } from "@notorious/plugin-stickies/model";
