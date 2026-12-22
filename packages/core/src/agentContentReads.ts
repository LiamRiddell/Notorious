/**
 * @module
 * The core's half of an agent's content read (#1677, ADR-0406 §7, ADR-0437 §9). The gateway reads
 * the block as the agent and hands the core its kind and the asset its pointer names, never a
 * document the agent named. The core resolves the content's type from the kind, the plugin that
 * owns it and whether that plugin is on, refuses when the agent's groups do not reach the owner
 * before anything opens, and reads one window through the content views (`ContentViews.readOnce`).
 *
 * ```mermaid
 * flowchart TD
 *   ASK["kind, asset, request, groups"] --> TYPE{"a type a plugin here owns?"}
 *   TYPE -->|"no"| NONE["owner null: unreadable"]
 *   TYPE -->|"yes"| GROUP{"owner in the groups?"}
 *   GROUP -->|"no"| REFUSED["allowed false, nothing opened"]
 *   GROUP -->|"yes"| WINDOW["one window of the document"]
 * ```
 */
import {
  AGENT_CONTENT_WINDOW_INPUT,
  type AgentContentWindowAnswer,
  type AgentContentWindowInput,
} from "@notorious/commands";
import { acceptedContent } from "@notorious/model";
import { contentPluginOf } from "./contentPointers.ts";
import type { ContentViews } from "./contentViews.ts";

/**
 * The part of the content views the read is made over.
 */
export type AgentContentViews = Pick<ContentViews, "readOnce" | "ownerOn">;

/**
 * The answer for a kind whose content no plugin here owns.
 */
const NO_OWNER: AgentContentWindowAnswer = Object.freeze({
  owner: null,
  type: null,
  on: false,
  allowed: true,
  message: Object.freeze({ kind: "refused", reason: "unreadable" }),
});

/**
 * Whether `groups` reach `owner`: every group when null.
 */
function reaches(groups: AgentContentWindowInput["groups"], owner: string): boolean {
  return groups === null || groups.includes(owner);
}

/**
 * Reads one window for an agent from `input`, which is read here again. The plugin's readers run
 * whatever its switch, so an owner that is off still answers the window's plain values, and
 * `on` says it is off.
 */
export async function agentContentWindow(
  views: AgentContentViews,
  input: unknown,
): Promise<AgentContentWindowAnswer> {
  const asked = AGENT_CONTENT_WINDOW_INPUT.read(input, "input");
  // A kind names the types it accepts; the first is the one it makes (a table's dataset).
  const type = acceptedContent(asked.kind)[0];
  const plugin = type === undefined ? null : contentPluginOf(type, () => true);
  if (type === undefined || plugin === null) return NO_OWNER;
  const on = views.ownerOn(type);
  if (!reaches(asked.groups, plugin.owner)) {
    return { owner: plugin.owner, type, on, allowed: false };
  }
  const message = await views.readOnce(
    asked.board,
    asked.block,
    { document: asked.asset, type },
    plugin,
    asked.request,
  );
  return { owner: plugin.owner, type, on, allowed: true, message };
}
