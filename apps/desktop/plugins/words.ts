/**
 * @module
 * The English words of the plugin packages the app composes (ADR-0401), each from its package's
 * `./words` entry, in the plugins' table order. The second script carries them
 * (`secondScript.ts`), and the page brings a plugin's in while it is on; the tests and Storybook
 * hand them all in (`handInPluginWords`). Nothing in the first script imports this file. With
 * `core.ts` and `page.ts`, a place a plugin package is named.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";
import { ENCRYPTION_WORDS } from "@notorious/plugin-encryption/words";
import { SYNC_WORDS } from "@notorious/plugin-sync/words";
import { AI_AGENT_WORDS } from "@notorious/plugin-ai-agent/words";
import { HISTORY_WORDS } from "@notorious/plugin-history/words";
import { PRESENCE_WORDS } from "@notorious/plugin-presence/words";
import { VOTING_WORDS } from "@notorious/plugin-voting/words";
import { COMMENTS_WORDS } from "@notorious/plugin-comments/words";
import { TEMPLATES_WORDS } from "@notorious/plugin-templates/words";
import { PRESENTATIONS_WORDS } from "@notorious/plugin-presentations/words";
import { TAGS_WORDS } from "@notorious/plugin-tags/words";
import { LAYERS_WORDS } from "@notorious/plugin-layers/words";
import { ARRANGING_WORDS } from "@notorious/plugin-arranging/words";
import { CONNECTORS_WORDS } from "@notorious/plugin-connectors/words";
import { TABLES_WORDS } from "@notorious/plugin-tables/words";
import { DIAGRAMS_WORDS } from "@notorious/plugin-diagrams/words";
import { STAMPS_WORDS } from "@notorious/plugin-stamps/words";
import { IMAGES_WORDS } from "@notorious/plugin-images/words";
import { DRAWINGS_WORDS } from "@notorious/plugin-drawings/words";
import { FRAMES_WORDS } from "@notorious/plugin-frames/words";
import { SHAPES_WORDS } from "@notorious/plugin-shapes/words";
import { STICKIES_WORDS } from "@notorious/plugin-stickies/words";
import { TIMERS_WORDS } from "@notorious/plugin-timers/words";

/**
 * Every plugin package's words, in the plugins' table order.
 */
export const PLUGIN_WORDS: readonly PluginWordsSlice[] = Object.freeze([
  STICKIES_WORDS,
  SHAPES_WORDS,
  FRAMES_WORDS,
  DRAWINGS_WORDS,
  IMAGES_WORDS,
  STAMPS_WORDS,
  TABLES_WORDS,
  DIAGRAMS_WORDS,
  CONNECTORS_WORDS,
  ARRANGING_WORDS,
  LAYERS_WORDS,
  TAGS_WORDS,
  TEMPLATES_WORDS,
  PRESENTATIONS_WORDS,
  COMMENTS_WORDS,
  VOTING_WORDS,
  PRESENCE_WORDS,
  TIMERS_WORDS,
  HISTORY_WORDS,
  AI_AGENT_WORDS,
  SYNC_WORDS,
  ENCRYPTION_WORDS,
]);
