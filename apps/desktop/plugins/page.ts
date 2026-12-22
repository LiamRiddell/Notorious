/**
 * @module
 * The plugin packages the page is composed with (ADR-0364): each one's commands, handlers, board
 * parts, board views, board menu rows and block kinds. The page's entry (`pageEntry.ts`) hands
 * them to `startPage`; the Storybook harness hands them to `composePage`, so a story draws what
 * the app draws. With `core.ts`, the one place a plugin package is named.
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { AI_AGENT_PAGE } from "@notorious/plugin-ai-agent";
import { COMMENTS_PAGE } from "@notorious/plugin-comments";
import { CONNECTORS_PAGE } from "@notorious/plugin-connectors";
import { DRAWINGS_PAGE } from "@notorious/plugin-drawings";
import { ARRANGING_PAGE } from "@notorious/plugin-arranging";
import { PRESENCE_PAGE } from "@notorious/plugin-presence";
import { SOLVE_PAGE } from "@notorious/plugin-solve";
import { DIAGRAMS_PAGE } from "@notorious/plugin-diagrams";
import { EXPORT_EXTRAS_PAGE } from "@notorious/plugin-export-extras";
import { FRAMES_PAGE } from "@notorious/plugin-frames";
import { GROUPS_PAGE } from "@notorious/plugin-groups";
import { HISTORY_PAGE } from "@notorious/plugin-history";
import { IMAGES_PAGE } from "@notorious/plugin-images";
import { LAYERS_PAGE } from "@notorious/plugin-layers";
import { PRESENTATIONS_PAGE } from "@notorious/plugin-presentations";
import { SHAPES_PAGE } from "@notorious/plugin-shapes";
import { STAMPS_PAGE } from "@notorious/plugin-stamps";
import { SYNC_PAGE } from "@notorious/plugin-sync";
import { ENCRYPTION_PAGE } from "@notorious/plugin-encryption";
import { TABLES_PAGE } from "@notorious/plugin-tables";
import { STICKIES_PAGE } from "@notorious/plugin-stickies";
import { SUB_BOARDS_PAGE } from "@notorious/plugin-sub-boards";
import { TAGS_PAGE } from "@notorious/plugin-tags";
import { TEMPLATES_PAGE } from "@notorious/plugin-templates";
import { TIMERS_PAGE } from "@notorious/plugin-timers";
import { VOTING_PAGE } from "@notorious/plugin-voting";

/**
 * Every plugin package's page parts, in the plugins' table order.
 */
export const PAGE_PLUGIN_PACKAGES: readonly PagePlugin[] = Object.freeze([
  STICKIES_PAGE,
  SHAPES_PAGE,
  FRAMES_PAGE,
  DRAWINGS_PAGE,
  IMAGES_PAGE,
  GROUPS_PAGE,
  STAMPS_PAGE,
  TABLES_PAGE,
  DIAGRAMS_PAGE,
  CONNECTORS_PAGE,
  SUB_BOARDS_PAGE,
  ARRANGING_PAGE,
  LAYERS_PAGE,
  TAGS_PAGE,
  TEMPLATES_PAGE,
  PRESENTATIONS_PAGE,
  COMMENTS_PAGE,
  VOTING_PAGE,
  PRESENCE_PAGE,
  TIMERS_PAGE,
  HISTORY_PAGE,
  SOLVE_PAGE,
  AI_AGENT_PAGE,
  SYNC_PAGE,
  ENCRYPTION_PAGE,
  EXPORT_EXTRAS_PAGE,
]);
