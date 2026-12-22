/**
 * @module
 * The plugin packages every process that reads a board is composed with (#1590, ADR-0368): each
 * one's model part, the definitions of the block kinds it owns and its own migration steps. With
 * `core.ts` and `page.ts`, the one place a plugin package is named. Only each plugin's `model`
 * entry is imported here, which holds data and pure functions, so a worker that reads it loads no
 * React, no page code and nothing that reads or writes outside the values it is handed.
 *
 * `modelJoin.ts` joins the list into the model of the process that imports it; the core worker,
 * the page's entry and the five board-reading workers' entries (`../workers/`) import it first.
 */
import type { ModelPart } from "@notorious/model/plugin";
import { AI_AGENT_MODEL } from "@notorious/plugin-ai-agent/model";
import { ARRANGING_MODEL } from "@notorious/plugin-arranging/model";
import { COMMENTS_MODEL } from "@notorious/plugin-comments/model";
import { CONNECTORS_MODEL } from "@notorious/plugin-connectors/model";
import { DIAGRAMS_MODEL } from "@notorious/plugin-diagrams/model";
import { DRAWINGS_MODEL } from "@notorious/plugin-drawings/model";
import { ENCRYPTION_MODEL } from "@notorious/plugin-encryption/model";
import { EXPORT_EXTRAS_MODEL } from "@notorious/plugin-export-extras/model";
import { FRAMES_MODEL } from "@notorious/plugin-frames/model";
import { GROUPS_MODEL } from "@notorious/plugin-groups/model";
import { HISTORY_MODEL } from "@notorious/plugin-history/model";
import { IMAGES_MODEL } from "@notorious/plugin-images/model";
import { LAYERS_MODEL } from "@notorious/plugin-layers/model";
import { PRESENCE_MODEL } from "@notorious/plugin-presence/model";
import { PRESENTATIONS_MODEL } from "@notorious/plugin-presentations/model";
import { SHAPES_MODEL } from "@notorious/plugin-shapes/model";
import { SOLVE_MODEL } from "@notorious/plugin-solve/model";
import { STAMPS_MODEL } from "@notorious/plugin-stamps/model";
import { STICKIES_MODEL } from "@notorious/plugin-stickies/model";
import { SUB_BOARDS_MODEL } from "@notorious/plugin-sub-boards/model";
import { SYNC_MODEL } from "@notorious/plugin-sync/model";
import { TABLES_MODEL } from "@notorious/plugin-tables/model";
import { TAGS_MODEL } from "@notorious/plugin-tags/model";
import { TEMPLATES_MODEL } from "@notorious/plugin-templates/model";
import { TIMERS_MODEL } from "@notorious/plugin-timers/model";
import { VOTING_MODEL } from "@notorious/plugin-voting/model";

/**
 * Every plugin package's model entry, in the plugins' table order.
 */
export const MODEL_PLUGIN_PACKAGES: readonly ModelPart[] = Object.freeze([
  STICKIES_MODEL,
  SHAPES_MODEL,
  FRAMES_MODEL,
  DRAWINGS_MODEL,
  IMAGES_MODEL,
  GROUPS_MODEL,
  STAMPS_MODEL,
  TABLES_MODEL,
  DIAGRAMS_MODEL,
  CONNECTORS_MODEL,
  SUB_BOARDS_MODEL,
  ARRANGING_MODEL,
  LAYERS_MODEL,
  TAGS_MODEL,
  TEMPLATES_MODEL,
  PRESENTATIONS_MODEL,
  COMMENTS_MODEL,
  VOTING_MODEL,
  PRESENCE_MODEL,
  TIMERS_MODEL,
  HISTORY_MODEL,
  SOLVE_MODEL,
  AI_AGENT_MODEL,
  SYNC_MODEL,
  ENCRYPTION_MODEL,
  EXPORT_EXTRAS_MODEL,
]);
