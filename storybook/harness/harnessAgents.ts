/**
 * @module
 * Two small parts of the board harness that stories of agents lean on (#1914): the locks of a
 * crowd of agents, and which command the harness only records.
 */
import type { SceneLock } from "@notorious/canvas";

/**
 * The locks of agents that each hold one of the blocks `ids`, each under a name of its own
 * ("Agent 1", "Agent 2" and on), as a crowd of agents working on a board holds them.
 */
export function agentHolds(ids: readonly string[]): readonly SceneLock[] {
  return ids.map((block, at) => ({
    block,
    holder: { session: `agent-${at}`, name: `Agent ${at + 1}`, kind: "agent" as const },
  }));
}

/**
 * Whether `name` is the command that opens the agent chat, which the harness only records: the
 * chat floats over a board screen, which a story of the canvas alone does not have, so running it
 * threw into the press that asked (the chat's own stories run it on a board screen).
 */
export function isChatOpen(name: string): boolean {
  return name === "app.chat.open";
}
