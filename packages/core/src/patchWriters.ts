/**
 * @module
 * Who wrote a batch of changes, as a board's patch tells the page: who removed each block that went
 * (`removersOf`), which blocks someone else changed (`changedByOthers`, ADR-0166), which of those
 * an agent changed (`changedByAgentsOf`, #1715, which the board flashes once), and the undo and
 * redo steps an agent took (`agentStepsOf`, #1738), which the undo toast names ("Scout undid: a
 * change to 3 blocks"). Each reads the batch's commits and who is on the board, never a block.
 *
 * ```mermaid
 * flowchart LR
 *   COMMITS["The batch's commits: session, note, blocks"] --> REMOVERS["removersOf"]
 *   COMMITS --> OTHERS["changedByOthers"]
 *   COMMITS --> STEPS["agentStepsOf: an agent's undo or redo"]
 *   PRESENCE["Who is on the board"] --> REMOVERS
 *   PRESENCE --> STEPS
 * ```
 */

/**
 * Who removed a block: their name as the board knows it, or null when they are no longer on the
 * board, and whether it was the person's own session (another window of theirs, or their undo).
 */
export interface BlockRemover {
  readonly block: string;
  readonly name: string | null;
  readonly yours: boolean;
}

/**
 * Who removed each of `removed`: the session of the last commit in the batch that touched the
 * block, named from who is on the board. A session no longer on the board has no name, and the
 * person's own session (`own`) is marked as theirs.
 */
export function removersOf(
  removed: readonly string[],
  commits: readonly { readonly session: string; readonly blocks: readonly string[] }[],
  presence: readonly { readonly session: string; readonly name: string }[],
  own: string | null,
): BlockRemover[] {
  const lastSession = new Map<string, string>();
  for (const commit of commits) {
    for (const block of commit.blocks) lastSession.set(block, commit.session);
  }
  const names = new Map(presence.map((entry) => [entry.session, entry.name]));
  return removed.map((block) => {
    const session = lastSession.get(block);
    if (session === undefined) return { block, name: null, yours: false };
    return { block, name: names.get(session) ?? null, yours: own !== null && session === own };
  });
}

/**
 * The blocks of `changed` whose last commit in the batch came from a session that is not the
 * person's own (ADR-0166): another person's, or an agent's, each its own client of the server. A
 * block no commit names is left out, and with no own session known (`own` null) none are named,
 * so the person's own edit is never taken for someone else's.
 */
export function changedByOthers(
  changed: readonly string[],
  commits: readonly { readonly session: string; readonly blocks: readonly string[] }[],
  own: ((session: string) => boolean) | null,
): string[] {
  if (own === null) return [];
  const lastSession = new Map<string, string>();
  for (const commit of commits) {
    for (const block of commit.blocks) lastSession.set(block, commit.session);
  }
  return changed.filter((block) => {
    const session = lastSession.get(block);
    return session !== undefined && !own(session);
  });
}

/**
 * The blocks of `changed` whose last commit in the batch came from an agent's session (an agent's
 * ordinary edit, and its undo or redo too), for the flash the board gives an agent's change
 * (#1715). A session whose presence says it is an agent and that is not the person's own
 * (`own`) counts; a block no commit names, or whose last commit is a person's, is left out.
 */
export function changedByAgentsOf(
  changed: readonly string[],
  commits: readonly { readonly session: string; readonly blocks: readonly string[] }[],
  presence: readonly { readonly session: string; readonly kind: string }[],
  own: string | null,
): string[] {
  const agents = new Set(
    presence.filter((entry) => entry.kind === "agent" && entry.session !== own)
      .map((entry) => entry.session),
  );
  if (agents.size === 0) return [];
  const lastSession = new Map<string, string>();
  for (const commit of commits) {
    for (const block of commit.blocks) lastSession.set(block, commit.session);
  }
  return changed.filter((block) => agents.has(lastSession.get(block) ?? ""));
}

/**
 * The most agent steps one patch names.
 */
export const MAX_AGENT_STEPS = 10;

/**
 * An undo or redo an agent took in the batch, for the person's toast: which way, the agent's name,
 * and how many blocks it changed.
 */
export interface AgentStep {
  readonly step: "undo" | "redo";
  readonly name: string;
  readonly touched: number;
}

/**
 * The undo and redo steps agents took in the batch: commits whose note is the step the server
 * writes for one (`undo`, `redo`), from a session other than the person's own whose presence says
 * it is an agent. A person's own steps answer their own request, and another person's undo is
 * theirs to see; at most MAX_AGENT_STEPS, the latest last.
 */
export function agentStepsOf(
  commits: readonly {
    readonly session: string;
    readonly note: string | null;
    readonly blocks: readonly string[];
  }[],
  presence: readonly { readonly session: string; readonly name: string; readonly kind: string }[],
  own: string | null,
): AgentStep[] {
  const agents = new Map(
    presence.filter((entry) => entry.kind === "agent").map((entry) => [entry.session, entry.name]),
  );
  const steps: AgentStep[] = [];
  for (const commit of commits) {
    if (commit.note !== "undo" && commit.note !== "redo") continue;
    if (commit.session === own) continue;
    const name = agents.get(commit.session);
    if (name === undefined || name.trim() === "") continue;
    steps.push({ step: commit.note, name, touched: commit.blocks.length });
  }
  return steps.slice(-MAX_AGENT_STEPS);
}
