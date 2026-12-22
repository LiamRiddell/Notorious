/**
 * @module
 * What a person's content runs read from the core (#1668): the board's replica for a block's
 * pointer and lock, the plugin that owns a content type, and the depth of the board's own history.
 * Kept apart from the core's class so each part can be stood in for.
 */
import type { AgentContentRuns } from "./agentContentWrites.ts";
import type { BoardView } from "./boardView.ts";
import { contentPluginOf, pointedContent } from "./contentPointers.ts";
import { PersonContent, type PersonContentParts } from "./personContent.ts";

/**
 * What the core hands over besides the content views and the plugin switch it shares with agents:
 * the registry's lookup, a board's view once it has opened, and the content pool.
 */
export interface PersonContentHost {
  readonly lookup: PersonContentParts["lookup"];
  readonly view: (board: string) => Promise<BoardView | null>;
  readonly pool: PersonContentParts["pool"];
}

/**
 * The person's content runs over `host`.
 */
export function personContentOf(
  runs: Pick<AgentContentRuns, "views" | "enabled">,
  host: PersonContentHost,
): PersonContent {
  return new PersonContent(personContentParts(runs, host));
}

/**
 * The parts of a person's content runs over `host`.
 */
export function personContentParts(
  runs: Pick<AgentContentRuns, "views" | "enabled">,
  host: PersonContentHost,
): PersonContentParts {
  return {
    lookup: host.lookup,
    views: runs.views,
    pool: host.pool,
    enabled: runs.enabled,
    read: async (board, block) => {
      const replica = (await host.view(board))?.client.replica(board);
      const pointer = pointedContent(replica, block);
      if (pointer === null) return null;
      return { pointer, locked: replica?.block(block)?.locked === true };
    },
    ownerOf: (type) => contentPluginOf(type, () => true)?.owner ?? null,
    boardDepth: async (board) => (await host.view(board))?.historyDepth ?? { undo: 0, redo: 0 },
  };
}
