/**
 * @module
 * Joins the stand-in for the frames plugin's drawing (`frameStandIn.ts`) to the canvas's table of
 * drawings, once, as the page's composition joins the plugin's own (#1544, ADR-0387). A test that
 * draws, hits or captures frames through the scene imports this module first.
 */
import { joinBlockDrawings } from "../src/blocks/registry.ts";
import { FRAME_STAND_IN } from "./frameStandIn.ts";

joinBlockDrawings([FRAME_STAND_IN]);
