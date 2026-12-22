/**
 * @module
 * Everything the groups plugin hands the page (ADR-0364 and its addendum, ADR-0392): its commands,
 * the handlers of its view commands and the group block kind, as its drawing for the canvas and
 * its view for the app. The group's definition and what a group holds are the core's, so the plugin
 * hands the model nothing: every process keeps, fits, merges and exports a group and its members
 * whatever the switch, and while the plugin is off a group is the read-only placeholder. The
 * registry refuses to run a group command while the plugin is off. The selection menu's Group and
 * Ungroup rows and the shared toolbar's Group section are the shared menus', named by command and
 * shown only while the plugin is on.
 */
import type { BlockKindPart, PagePlugin } from "@notorious/app/plugin";
import { GROUPS_COMMANDS } from "./groupCommands.ts";
import { GROUP_DRAWING } from "./groupDrawing.ts";
import { GROUP_HANDLERS } from "./groupHandlers.ts";
import { GROUP_VIEW } from "./groupView.ts";

/**
 * The group kind as the page takes it.
 */
export const GROUP_KIND: BlockKindPart<"group"> = Object.freeze({
  kind: "group",
  drawing: GROUP_DRAWING,
  view: GROUP_VIEW,
});

/**
 * The groups plugin's page parts.
 */
export const GROUPS_PAGE: PagePlugin = Object.freeze({
  plugin: "groups",
  commands: GROUPS_COMMANDS,
  handlers: GROUP_HANDLERS,
  blockKinds: Object.freeze([GROUP_KIND]),
});
