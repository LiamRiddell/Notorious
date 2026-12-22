/**
 * @module
 * A run the core makes as an agent, on a connection of its own (ADR-0505, #2661). An agent's
 * `vault.content.add` writes the new document's first content and then the block that points at it
 * as one group (ADR-0404 §5). The board takes the group's link from a person's connection or from
 * one whose hello says `grouped`, and only the core says it: the core removes `grouped` (with
 * `grants` and `link`) from every message an agent's own connection sends. So the core connects to
 * the board itself, says hello as the agent, in the agent's thread and `grouped`, runs the block's
 * commands with the link and lets the connection go. The commit carries the agent's name, so the
 * activity, the undo by author and the board's history name the agent, where a run on the person's
 * connection named the person.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Board as Board actor
 *   Core->>Board: hello (agent name, thread, grouped)
 *   Core->>Board: subscribe
 *   Core->>Board: run (block add and point, grants, link)
 *   Board-->>Core: done, the commit under the agent's name
 *   Core->>Board: closes
 * ```
 */
import { CollaborationClient } from "@notorious/collaboration-server";
import type { CommandCall, Transport, WriteResultView } from "@notorious/protocol";
import type { PointerGrant } from "@notorious/protocol/contentPointer";
import type { GroupLink } from "@notorious/protocol/documentGroup";
import { writeResult } from "./writeResults.ts";
import type { WriteTicket } from "@notorious/mcp-gateway";

/**
 * The answer for a write its session says may no longer land.
 */
function staleRefusal(why: string): WriteResultView {
  return { ok: false, code: "not_allowed", message: why };
}

/**
 * Who a run is made as: an agent's name and thread as its own connections say them, and its key's
 * id (null for an agent let in another way).
 */
export interface AgentWho {
  readonly name: string;
  readonly thread: string | null;
  readonly agent: string | null;
  /**
   * The call as the agent's session holds it: whether it may still land, what landed, and the
   * agent's own connection to the board (null for a call no session holds, as a test's).
   */
  readonly ticket: WriteTicket | null;
}

/**
 * What the core gives a run as an agent: the board kept loaded while it runs and opened, a
 * connection to it, and the way the board's card hears an agent worked on it.
 */
export interface AgentWriterHost {
  /**
   * Holds the board loaded until the answered function is called.
   */
  readonly use: (board: string) => () => void;
  readonly open: (board: string) => Promise<void>;
  readonly connect: (board: string) => Transport;
  /**
   * Marks `board` as worked on by an agent, for its card on the home.
   */
  readonly worked: (board: string) => void;
}

/**
 * Runs `commands` on `board` as `who`, with `grants` the core vouched for and `link` naming the
 * group, and answers as the person's run answers. A refusal of the hello or the subscribe is
 * thrown, as it is for any connection; the run's own refusals are answered by name. The
 * connection is closed whichever way it ends. The session's ticket is asked right before the
 * hello and again right before the change is sent, and a write it says may no longer land (the
 * session ended, its thread moved, its scope narrowed) is refused `not_allowed` and sends nothing;
 * a change that landed is told to it, so a thread's move counts it (ADR-0505). The connection acts
 * under the locks of the agent's own connection to the board, so an agent's own lock never refuses
 * its add.
 */
export async function runAsAgent(
  host: AgentWriterHost,
  who: AgentWho,
  board: string,
  commands: readonly CommandCall[],
  note: string | null,
  grants: readonly PointerGrant[],
  link: GroupLink | null,
): Promise<WriteResultView> {
  const release = host.use(board);
  let client: CollaborationClient | null = null;
  try {
    const early = who.ticket?.check(board) ?? null;
    if (early !== null) return staleRefusal(early);
    await host.open(board);
    // Read right before the hello, after the board's open (which can be slow on a big board): the
    // agent's own connection may have dropped, reconnected or been retired in the meantime.
    const holder = await who.ticket?.holder(board) ?? null;
    client = new CollaborationClient(host.connect(board));
    try {
      await client.hello({ kind: "agent", name: who.name }, who.thread, true, holder ?? undefined);
    } catch (error) {
      // A hello the board refused because the session ended, moved or was narrowed in the gap is
      // that session's refusal, not a board's; any other refusal goes on as it is.
      const why = who.ticket?.check(board) ?? null;
      if (why !== null) return staleRefusal(why);
      throw error;
    }
    await client.subscribe(board);
    const late = who.ticket?.check(board) ?? null;
    if (late !== null) return staleRefusal(late);
    const reply = await client.run(board, commands, note, null, null, grants, link);
    if (reply.type === "done") {
      host.worked(board);
      if (reply.seq !== null) who.ticket?.landed(board, reply.seq);
    }
    return writeResult(reply);
  } finally {
    // The board's copy this connection took is freed in a task of its own, not left to build up
    // across many adds to a large board (#1533).
    client?.release(board);
    client?.close();
    release();
  }
}
