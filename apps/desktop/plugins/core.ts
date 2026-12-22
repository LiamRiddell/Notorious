/**
 * @module
 * The plugin packages the core is composed with (ADR-0364): the commands each hands the core's
 * registry, which its MCP gateway reads. This list and the page's (`page.ts`) are the one place a
 * plugin package is named; no package under `packages/` imports one. A plugin whose code still
 * lives in the shared packages is not listed: its commands are already in the registry. Nor is a
 * plugin package with no commands of its own (the stamps plugin's kind is drawn by the page and
 * its blocks are made by the board's own commands).
 *
 * Only the commands entry of a plugin is imported here, so the core worker loads no React and no
 * page code. A test (`tests/plugins.test.ts`) proves each plugin that names a package in its
 * manifest is listed here and in `page.ts` exactly once.
 */
import type { CommandPlugin } from "@notorious/commands";
import { AI_AGENT_COMMANDS } from "@notorious/plugin-ai-agent/commands";
import { COMMENTS_COMMANDS } from "@notorious/plugin-comments/commands";
import { CONNECTORS_COMMANDS } from "@notorious/plugin-connectors/commands";
import { ARRANGING_COMMANDS } from "@notorious/plugin-arranging/commands";
import { DIAGRAMS_COMMANDS } from "@notorious/plugin-diagrams/commands";
import { EXPORT_EXTRAS_COMMANDS } from "@notorious/plugin-export-extras/commands";
import { FRAMES_COMMANDS } from "@notorious/plugin-frames/commands";
import { GROUPS_COMMANDS } from "@notorious/plugin-groups/commands";
import { HISTORY_COMMANDS } from "@notorious/plugin-history/commands";
import { IMAGES_COMMANDS } from "@notorious/plugin-images/commands";
import { LAYERS_COMMANDS } from "@notorious/plugin-layers/commands";
import { PRESENTATIONS_COMMANDS } from "@notorious/plugin-presentations/commands";
import { SHAPES_COMMANDS } from "@notorious/plugin-shapes/commands";
import { SYNC_COMMANDS } from "@notorious/plugin-sync/commands";
import { ENCRYPTION_COMMANDS } from "@notorious/plugin-encryption/commands";
import { TABLES_COMMANDS } from "@notorious/plugin-tables/commands";
import { STICKIES_COMMANDS } from "@notorious/plugin-stickies/commands";
import { SUB_BOARDS_COMMANDS } from "@notorious/plugin-sub-boards/commands";
import { SOLVE_COMMANDS } from "@notorious/plugin-solve/commands";
import { TAGS_COMMANDS } from "@notorious/plugin-tags/commands";
import { TEMPLATES_COMMANDS } from "@notorious/plugin-templates/commands";
import { PRESENCE_COMMANDS } from "@notorious/plugin-presence/commands";
import { TIMERS_COMMANDS } from "@notorious/plugin-timers/commands";
import { VOTING_COMMANDS } from "@notorious/plugin-voting/commands";

/**
 * Every plugin package's commands, in the plugins' table order.
 */
export const CORE_PLUGIN_PACKAGES: readonly CommandPlugin[] = Object.freeze([
  STICKIES_COMMANDS,
  SHAPES_COMMANDS,
  FRAMES_COMMANDS,
  IMAGES_COMMANDS,
  GROUPS_COMMANDS,
  TABLES_COMMANDS,
  DIAGRAMS_COMMANDS,
  CONNECTORS_COMMANDS,
  SUB_BOARDS_COMMANDS,
  ARRANGING_COMMANDS,
  LAYERS_COMMANDS,
  TAGS_COMMANDS,
  TEMPLATES_COMMANDS,
  PRESENTATIONS_COMMANDS,
  COMMENTS_COMMANDS,
  VOTING_COMMANDS,
  PRESENCE_COMMANDS,
  TIMERS_COMMANDS,
  HISTORY_COMMANDS,
  // The Solve plugin's Help is registered only once its documentation's address is supplied, so
  // until then the plugin has no commands and is not listed.
  ...(SOLVE_COMMANDS.commands.length > 0 ? [SOLVE_COMMANDS] : []),
  AI_AGENT_COMMANDS,
  SYNC_COMMANDS,
  ENCRYPTION_COMMANDS,
  EXPORT_EXTRAS_COMMANDS,
]);
