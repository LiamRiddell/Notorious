/**
 * @module
 * Grouping and ungrouping the selection (#188, ADR-0126), run by the groups plugin's handlers over
 * the board's port in the app and in the story harness alike, so a story groups exactly as the app
 * does (ADR-0392). Why a selection cannot be grouped is the core's (`groupRefusal`), since the
 * shared selection menu reads it too. Ctrl+G, Group in the selection's menu
 * and the toolbar's Group run `app.selection.group`: `board.block.group` makes a group around the
 * selected blocks as one change and one undo step, and the new group is selected. Ctrl+Shift+G,
 * Ungroup in a group's menu and the toolbar's Ungroup run `app.selection.ungroup`:
 * `board.block.ungroup` takes each selected group apart one level, and what they held is
 * selected; with only frames selected they unwrap the frames instead, as the reference whiteboard's
 * do. What the board would refuse is said in the reference whiteboard's words before anything is
 * sent.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Ctrl+G, Group"] --> CHECK{"2+ blocks, one frame, no frame, none locked?"}
 *   CHECK -->|"no"| SAY["say why"]
 *   CHECK -->|"yes"| GROUP["board.block.group"] --> SELECT["the group selected"]
 *   UNKEY["Ctrl+Shift+G, Ungroup"] --> UNGROUP["board.block.ungroup"]
 *   UNGROUP --> MEMBERS["its members selected"]
 *   UNKEY -->|"only frames"| UNWRAP["board.frame.unwrap"]
 * ```
 */
import { type BoardMessage, failure } from "@notorious/app/plugin";
import { type CommandCall, groupRefusal, type SceneBlock } from "@notorious/app/plugin";
import { blockDefinition, isGroupKind } from "@notorious/model/blocks";

/**
 * What grouping and ungrouping the selection read and do.
 */
export interface GroupSelectionHost {
  selection(): readonly string[];
  block(id: string): SceneBlock | undefined;
  /**
   * Every block on the board, to find what a group holds.
   */
  blocks(): Iterable<SceneBlock>;
  /**
   * Runs the calls as one change; false when the board refused them (and said why).
   */
  run(calls: readonly CommandCall[]): Promise<boolean>;
  select(ids: readonly string[]): void;
  say(message: BoardMessage): void;
}

/**
 * Groups the selection in a new group of id `id` and selects it; says why and does nothing when
 * the board would refuse, and does nothing at all for fewer than two blocks. Answers the group's
 * id, or null when nothing was grouped.
 */
export async function groupSelection(
  host: GroupSelectionHost,
  id: string,
): Promise<string | null> {
  const ids = host.selection();
  const refusal = groupRefusal(ids, (each) => host.block(each));
  if (refusal !== null) {
    if (refusal !== "") host.say(failure(refusal));
    return null;
  }
  const call: CommandCall = { command: "board.block.group", input: { blocks: [...ids], id } };
  if (!(await host.run([call]))) return null;
  host.select([id]);
  return id;
}

/**
 * What Ctrl+Shift+G and Ungroup do with selection `ids`: take apart the groups among them, or,
 * with only frames selected, remove the frames and keep what they hold, as the reference
 * whiteboard's Ungroup does (ADR-0132); null for anything else.
 */
export function ungroupAction(
  ids: readonly string[],
  block: (id: string) => SceneBlock | undefined,
): "ungroup" | "unwrap" | null {
  if (ids.some((id) => isGroupKind(block(id)?.kind))) return "ungroup";
  const frames = ids.every((id) => blockDefinition(block(id)?.kind)?.canContain === true);
  return ids.length > 0 && frames ? "unwrap" : null;
}

/**
 * Takes the selected groups apart one level and selects what they held; the rest of the
 * selection stays selected. Does nothing when no group is selected. Answers the ids selected
 * after, or null when nothing was ungrouped.
 */
export async function ungroupSelection(host: GroupSelectionHost): Promise<string[] | null> {
  const selected = host.selection();
  const groups = selected.filter((id) => isGroupKind(host.block(id)?.kind));
  if (groups.length === 0) return null;
  const call: CommandCall = { command: "board.block.ungroup", input: { groups } };
  const parents = new Set(groups);
  // Read before the change: once the groups are gone their members name another parent.
  const members = [...host.blocks()].filter((block) =>
    block.parent !== null && parents.has(block.parent)
  )
    .map((block) => block.id);
  if (!(await host.run([call]))) return null;
  const after = [...selected.filter((id) => !parents.has(id)), ...members];
  host.select(after);
  return after;
}

/**
 * Runs Ctrl+Shift+G and Ungroup on the selection: takes its groups apart, or with only frames
 * selected runs `unwrap`, which removes the frames and keeps what they hold (`ungroupAction`).
 */
export async function ungroupOrUnwrap(
  host: GroupSelectionHost,
  unwrap: () => Promise<void>,
): Promise<void> {
  const action = ungroupAction(host.selection(), (id) => host.block(id));
  if (action === "ungroup") await ungroupSelection(host);
  else if (action === "unwrap") await unwrap();
}
