/**
 * @module
 * The dataset type of the board stall benchmark (#1666): one cells map of up to 250,000 short
 * values, the shape of a 10,000 by 20 table, written 10,000 cells at a time, the most one write may hold.
 */
import type { ContentTypePart } from "@notorious/model";
import { text } from "@notorious/validation";

/**
 * The benchmark's dataset type.
 */
export const STALL_DATASET: ContentTypePart = {
  type: "stallDataset",
  roots: { cells: { kind: "map", value: text({ max: 64 }), maxKeys: 250_000 } },
  limits: { maxEdits: 10_000, maxValueLength: 64 },
  create: () => [],
  summary: (document) => `${document.size("cells")} cells`,
  searchText: () => "",
  writers: { markdown: (document) => `${document.size("cells")} cells` },
  steps: [],
};
