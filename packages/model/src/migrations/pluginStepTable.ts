/**
 * @module
 * The table of plugin migration steps (ADR-0358, ADR-0368): each step a plugin package hands its
 * process's model through its model part, joined once when the process is composed. It holds no
 * CRDT code, so the page and a plugin's model part can name a step without loading Loro; the
 * steps run in `pluginSteps.ts`, in the board workers.
 */
import type { PluginId } from "@notorious/plugins";
import type { DocumentView } from "./documentView.ts";

/**
 * One step of a plugin's own data: from `from` to `from + 1`, as edits to the board's root maps.
 * Deterministic and idempotent, like a board step: the same board in, the same edits out, and a
 * step applied to its own output writes nothing. Data and a pure function: a step reads and
 * writes only the view it is handed, and nothing else.
 */
export interface PluginStep {
  readonly plugin: PluginId;
  readonly from: number;
  readonly describe: string;
  readonly migrate: (view: DocumentView) => void;
}

/**
 * The steps joined so far, in the order they joined.
 */
const JOINED: PluginStep[] = [];

/**
 * Every plugin step this process was composed with. None until a plugin package that raises its
 * data version hands its steps in.
 */
export function pluginSteps(): readonly PluginStep[] {
  return JOINED;
}

/**
 * Whether a step for `plugin` from `from` has joined.
 */
export function hasPluginStep(plugin: string, from: number): boolean {
  return JOINED.some((step) => step.plugin === plugin && step.from === from);
}

/**
 * Joins one step, checked by the caller (`modelParts.ts`). Answers false, joining nothing, when a
 * step for the same plugin and version has joined, so no version has two steps.
 */
export function joinPluginStep(step: PluginStep): boolean {
  if (hasPluginStep(step.plugin, step.from)) return false;
  JOINED.push(Object.freeze({ ...step }));
  return true;
}
