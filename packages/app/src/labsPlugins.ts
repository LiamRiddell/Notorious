/**
 * @module
 * The message ids of each plugin's title and description in Settings, Labs, one row for each
 * plugin the table lists, so a plugin with no words does not compile (ADR-0357).
 */
import type { PluginId } from "@notorious/plugins";
import type { MessageId } from "./messages/english.ts";

/**
 * A plugin's words in Labs.
 */
export interface LabsWords {
  readonly title: MessageId;
  readonly description: MessageId;
}

/**
 * Every plugin's words.
 */
export const LABS_PLUGINS: Readonly<Record<PluginId, LabsWords>> = {
  canvas: { title: "settings.labs.canvas.title", description: "settings.labs.canvas.description" },
  notes: { title: "settings.labs.notes.title", description: "settings.labs.notes.description" },
  links: { title: "settings.labs.links.title", description: "settings.labs.links.description" },
  search: { title: "settings.labs.search.title", description: "settings.labs.search.description" },
  markdownExport: {
    title: "settings.labs.markdownExport.title",
    description: "settings.labs.markdownExport.description",
  },
  vault: { title: "settings.labs.vault.title", description: "settings.labs.vault.description" },
  agents: { title: "settings.labs.agents.title", description: "settings.labs.agents.description" },
  stickies: {
    title: "settings.labs.stickies.title",
    description: "settings.labs.stickies.description",
  },
  shapes: { title: "settings.labs.shapes.title", description: "settings.labs.shapes.description" },
  frames: { title: "settings.labs.frames.title", description: "settings.labs.frames.description" },
  drawings: {
    title: "settings.labs.drawings.title",
    description: "settings.labs.drawings.description",
  },
  images: { title: "settings.labs.images.title", description: "settings.labs.images.description" },
  groups: { title: "settings.labs.groups.title", description: "settings.labs.groups.description" },
  stamps: { title: "settings.labs.stamps.title", description: "settings.labs.stamps.description" },
  tables: { title: "settings.labs.tables.title", description: "settings.labs.tables.description" },
  diagrams: {
    title: "settings.labs.diagrams.title",
    description: "settings.labs.diagrams.description",
  },
  connectors: {
    title: "settings.labs.connectors.title",
    description: "settings.labs.connectors.description",
  },
  subBoards: {
    title: "settings.labs.subBoards.title",
    description: "settings.labs.subBoards.description",
  },
  arranging: {
    title: "settings.labs.arranging.title",
    description: "settings.labs.arranging.description",
  },
  layers: { title: "settings.labs.layers.title", description: "settings.labs.layers.description" },
  tags: { title: "settings.labs.tags.title", description: "settings.labs.tags.description" },
  templates: {
    title: "settings.labs.templates.title",
    description: "settings.labs.templates.description",
  },
  presentations: {
    title: "settings.labs.presentations.title",
    description: "settings.labs.presentations.description",
  },
  comments: {
    title: "settings.labs.comments.title",
    description: "settings.labs.comments.description",
  },
  voting: { title: "settings.labs.voting.title", description: "settings.labs.voting.description" },
  timers: { title: "settings.labs.timers.title", description: "settings.labs.timers.description" },
  presence: {
    title: "settings.labs.presence.title",
    description: "settings.labs.presence.description",
  },
  history: {
    title: "settings.labs.history.title",
    description: "settings.labs.history.description",
  },
  solve: { title: "settings.labs.solve.title", description: "settings.labs.solve.description" },
  aiAgent: {
    title: "settings.labs.aiAgent.title",
    description: "settings.labs.aiAgent.description",
  },
  sync: { title: "settings.labs.sync.title", description: "settings.labs.sync.description" },
  encryption: {
    title: "settings.labs.encryption.title",
    description: "settings.labs.encryption.description",
  },
  exportExtras: {
    title: "settings.labs.exportExtras.title",
    description: "settings.labs.exportExtras.description",
  },
};
