/**
 * @module
 * Works out how to take one thread's work back off a board (core step 19, #350; ADR-0055),
 * from the board's history as a replay index holds it. The answer is a list of board commands
 * that, run as one change by the person who asked, puts back what the thread changed while
 * keeping everyone else's work.
 *
 * Each block is taken in parts that a writer changes on their own: whether it exists, where
 * it is, its size, its title, whether it is collapsed, its frame and its text. A connector is
 * one part. For each part the thread changed, the plan remembers what it was just before the
 * thread first changed it, and that part goes back to that value, unless another writer has
 * changed the same part since, in which case it stays as it is and is counted as kept. So a
 * note the thread moved goes back where it was, but a note the thread moved and a person moved
 * again stays where the person put it. A block the thread added is removed only when nobody
 * else has touched it, connected to it or put a block in it since.
 *
 * A block the thread removed comes back with every field it had (#834): `board.block.add` takes
 * its style, turn, link, board link target, frame options, points, picture and layer, the layer by
 * its name at the end of the history; its fold and lock follow in the same run. A tag is put on by
 * name only on a block the board already has, so a block's tags go back in a further run, with
 * the locks after them, since a locked block refuses a tag. A tag the board no longer has, and a
 * layer it no longer has or that is locked (no block can be put on it), is left out, the block
 * coming back without that tag or on Default, and named in the plan.
 *
 * ```mermaid
 * flowchart LR
 *   INDEX["Replay index<br/>every change in order"] --> CLAIMS["The parts the thread changed,<br/>each with its value before"]
 *   INDEX -->|"another writer changed a part since"| KEPT["Kept as it is"]
 *   CLAIMS --> PLAN["Commands: disconnect, remove,<br/>add back, restore fields, connect"]
 * ```
 *
 * Every command in the plan is checked against the board as it is at the end of the history,
 * so the run is refused only when the board changes between the plan and the run.
 */
import { type Reactor } from "@notorious/protocol";
import { Claims, noteBlock, noteConnector } from "./discardClaims.ts";
import { noteDefinitions } from "./discardDefinitions.ts";
import { type ChangesByPlan, type DiscardPlan } from "./discardPlan.ts";
import { PlanWriter } from "./discardPlanWriter.ts";
import { type ChangeTouched, type ReplayIndex } from "./replayIndex.ts";

/**
 * Works out how to take thread `thread`'s work back off the board `index` holds. A thread
 * with no changes on the board gets an empty plan. A picture whose file is in `gone` stays away.
 */
export function planDiscard(
  index: ReplayIndex,
  thread: string,
  self: Reactor | null = null,
  gone: ReadonlySet<string> = new Set(),
): DiscardPlan {
  // A thread's discard answers the plan alone: its groups are for an undo by author.
  const { groups: _groups, ...plan } = planChangesBy(
    index,
    -1,
    (change) => change.thread === thread,
    self,
    gone,
  );
  return plan;
}

/**
 * Works out how to take back the work of whoever `ours` picks out among the changes after change
 * `after` (-1 for all of them), keeping every part another writer changed since (ADR-0055, and
 * ADR-0245 for one author's changes since a time). `changes` counts the changes `ours` picked.
 */
export function planChangesBy(
  index: ReplayIndex,
  after: number,
  ours: (change: ChangeTouched) => boolean,
  self: Reactor | null = null,
  gone: ReadonlySet<string> = new Set(),
): ChangesByPlan {
  const claims = new Claims();
  let changes = 0;
  const grouped = new Map<string, Set<string>>();
  for (let point = after + 1; point < index.length; point++) {
    const change = index.changeAt(point);
    if (change === null) continue;
    const mine = ours(change);
    if (mine) changes++;
    if (mine && change.group !== null) {
      const blocks = grouped.get(change.group) ?? new Set<string>();
      for (const id of change.blocks) blocks.add(id);
      grouped.set(change.group, blocks);
    }
    for (const id of change.blocks) noteBlock(index, claims, id, point, mine);
    for (const id of change.connectors) noteConnector(index, claims, id, point, mine);
    noteDefinitions(index, claims.definitions, point, change, mine);
  }
  return {
    ...planClaims(index, claims, self, changes, gone),
    groups: takenGroups(claims, grouped),
  };
}

/**
 * The groups whose every touched block the plan puts back to before the group made it: a block
 * the group added, with no other writer's change to it since (its `exists` claim unspoiled). A
 * group that touched a block the plan keeps, or that changed only a part of a block that stays,
 * is left out, so a document is never stepped back under a block that stays. A group that touched
 * no block (a connector only) is left out too: only a block carries a content document.
 */
function takenGroups(
  claims: Claims,
  grouped: ReadonlyMap<string, ReadonlySet<string>>,
): string[] {
  const groups: string[] = [];
  for (const [group, blocks] of grouped) {
    if (blocks.size === 0) continue;
    let taken = true;
    for (const id of blocks) {
      const claim = claims.blocks.get(id)?.get("exists");
      if (claim === undefined || claim.spoiled) taken = false;
    }
    if (taken) groups.push(group);
  }
  return groups;
}

/**
 * Turns decided `claims` into the commands that put every claimed part back, checked against the
 * board at the end of `index`'s history. Taking a thread back and restoring a board to a point
 * (ADR-0244) both end here. A picture whose file is in `gone` is left out and named (#4352).
 */
export function planClaims(
  index: ReplayIndex,
  claims: Claims,
  self: Reactor | null,
  changes: number,
  gone: ReadonlySet<string>,
): DiscardPlan {
  return new PlanWriter(index, claims, self, gone).write(changes);
}
