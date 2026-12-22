/**
 * @module
 * Collapsing and expanding the selection (#771, ADR-0159), shared by the board controller and
 * the story harness so a story folds exactly as the app does. Alt+C, the toolbar's toggle and the
 * menu's row run `app.selection.toggle_collapse`; the command palette also offers Collapse,
 * Expand and Collapse all in frame. Each is one `board.block.collapse` or `board.block.expand`
 * naming every block it changes, so one change and one undo step however many cards there are.
 * A block locked in place is left out and the status line says so, as every other action on a
 * selection does; so is a block whose kind does not fold (an image, a stroke, a shape: only a
 * note, a table and a frame fold, #1506), and a selection of only those does nothing and
 * says why.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Alt+C, toolbar, menu"] --> MODE{"Every block folded?"}
 *   MODE -->|"yes"| EXPAND["board.block.expand"]
 *   MODE -->|"no"| COLLAPSE["board.block.collapse: the open ones"]
 *   FRAME["Collapse all in frame"] --> HELD["Cards the frames hold"] --> COLLAPSE
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import type { SceneBlock } from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";
import type { CommandCall } from "./edits.ts";
import { translate } from "./language.ts";
import { changeableSelection } from "./lockSelection.ts";

/**
 * Which way a press folds: `toggle` unfolds when every block is folded and folds otherwise.
 */
export type CollapseMode = "toggle" | "collapse" | "expand";

/**
 * What the status line says when the selected frames hold no card that is still open.
 */
export const NOTHING_TO_COLLAPSE = "Nothing in the frame to collapse";

/**
 * The call that folds or unfolds `blocks` the way `mode` says, naming only the blocks it changes;
 * null when none would change.
 */
export function collapseCall(
  mode: CollapseMode,
  blocks: readonly SceneBlock[],
): CommandCall | null {
  const expand = mode === "expand" ||
    (mode === "toggle" && blocks.length > 0 && blocks.every((block) => block.collapsed));
  const ids = blocks.filter((block) => block.collapsed === expand).map((block) => block.id);
  if (ids.length === 0) return null;
  return { command: expand ? "board.block.expand" : "board.block.collapse", input: { ids } };
}

/**
 * Whether a block of this kind folds down to its title row: a note, a table or a frame.
 */
export function foldsKind(kind: string): boolean {
  return blockDefinition(kind)?.fields.collapsible === true;
}

/**
 * What the status line says when a fold left out blocks that do not fold: when none of `blocks`
 * folds, the kind's plural if they are all one kind, otherwise "Those items"; when some do, that
 * the others were skipped.
 */
export function notFoldingText(blocks: readonly SceneBlock[], foldingCount: number): string {
  if (foldingCount > 0) return translate("fld.skipped");
  const kinds = new Set(blocks.map((block) => block.kind));
  const [only] = kinds;
  const plural = kinds.size === 1 && only !== undefined
    ? blockDefinition(only)?.noun.plural
    : undefined;
  const what = plural === undefined || plural === ""
    ? translate("fld.those")
    : plural.charAt(0).toUpperCase() + plural.slice(1);
  return translate("fld.none", { what });
}

/**
 * The open cards the frames of `selection` hold directly, in the board's order: not a frame or a
 * group, which hide their children rather than a body, nor a block locked in place or one a
 * frame hides.
 */
function openCardsInFrames(
  selection: readonly string[],
  blocks: Iterable<SceneBlock>,
  block: (id: string) => SceneBlock | undefined,
  concealed: (id: string) => boolean,
): SceneBlock[] {
  const frames = new Set(
    selection.filter((id) => blockDefinition(block(id)?.kind ?? "")?.canContain === true),
  );
  if (frames.size === 0) return [];
  const held: SceneBlock[] = [];
  for (const each of blocks) {
    if (each.parent === null || !frames.has(each.parent)) continue;
    if (each.collapsed || each.locked || concealed(each.id)) continue;
    if (blockDefinition(each.kind)?.canContain === true) continue;
    held.push(each);
  }
  return held;
}

/**
 * The cards the frames of `selection` hold directly that are open and may be folded, in the
 * board's order: not a frame or a group, which hide their children rather than a body, nor a
 * block locked in place, one a frame hides, or one whose kind does not fold.
 */
export function collapsibleInFrames(
  selection: readonly string[],
  blocks: Iterable<SceneBlock>,
  block: (id: string) => SceneBlock | undefined,
  concealed: (id: string) => boolean = () => false,
): SceneBlock[] {
  return openCardsInFrames(selection, blocks, block, concealed).filter((each) =>
    foldsKind(each.kind)
  );
}

/**
 * What folding the selection reads and does: the selection, the board's blocks, the board's run
 * (true when the change was made; a refusal says itself) and the status line.
 */
export interface CollapseHost {
  readonly selection: readonly string[];
  blocks(): Iterable<SceneBlock>;
  block(id: string): SceneBlock | undefined;
  run(calls: readonly CommandCall[]): Promise<boolean>;
  say(message: BoardMessage): void;
  concealed?(id: string): boolean;
}

/**
 * Folds or unfolds the selected blocks as one change, leaving out those locked in place and those
 * whose kind does not fold, each said on the status line; nothing with nothing selected.
 */
export async function collapseSelection(host: CollapseHost, mode: CollapseMode): Promise<void> {
  const free = changeableSelection(host.selection, (id) => host.block(id), host.say);
  const chosen = free.flatMap((id) => host.block(id) ?? []);
  const folding = chosen.filter((block) => foldsKind(block.kind));
  if (folding.length < chosen.length) host.say(failure(notFoldingText(chosen, folding.length)));
  const call = collapseCall(mode, folding);
  if (call !== null) await host.run([call]);
}

/**
 * Folds every card the selected frames hold directly as one change, saying so when it leaves out
 * cards that do not fold; says so when there is none to fold.
 */
export async function collapseInFrame(host: CollapseHost): Promise<void> {
  const concealed = (id: string) => host.concealed?.(id) === true;
  const open = openCardsInFrames(host.selection, host.blocks(), (id) => host.block(id), concealed);
  const held = open.filter((each) => foldsKind(each.kind));
  const call = collapseCall("collapse", held);
  if (call === null) {
    host.say(failure(open.length === 0 ? NOTHING_TO_COLLAPSE : notFoldingText(open, 0)));
    return;
  }
  if (held.length < open.length) host.say(failure(notFoldingText(open, held.length)));
  await host.run([call]);
}
