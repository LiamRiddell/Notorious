/**
 * @module
 * A block made with its own content document, as one change (#1668, ADR-0404 §2, ADR-0438): the
 * vault worker makes the document first and registers its asset (`vault.content.create`), then the
 * core adds the block and points it at the document in one run, vouching for the asset with its
 * grant, so the pointer gate takes it (#1663). A new table and its dataset are made this way, and a
 * pasted copy by value. The type must be one an enabled plugin owns; the block's kind must accept
 * it, which the gate checks. A run refused after the document is made leaves the document with
 * no block pointing at it, which only a person reaches, as any dataset that outlived its last view.
 *
 * With its first content (#1673, ADR-0404 §5), the block and the document's first edits are one
 * group commit (`groupCommit.ts`): the document is opened on its content worker for the board, the
 * edits are written first and kept on disk, then the run adds and points the block, carrying the
 * group. The group is remembered, so the board's undo of the run takes the edits back with it
 * (`groupHistory.ts`). A run refused after the edits were written takes them back at once.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Vault as Vault worker
 *   participant Board as Board actor
 *   Core->>Vault: vault.content.create(type, version)
 *   Vault-->>Core: the document's id, its asset registered
 *   Core->>Board: run: board.block.add, board.block.point, grant { asset, type }
 *   Board-->>Core: done, one change and one undo step
 *   Note over Core,Board: with first content, the edits go first under one group
 * ```
 */
import type { CommandCall, WriteResultView } from "@notorious/protocol";
import type { PointerGrant } from "@notorious/protocol/contentPointer";
import type { GroupLink } from "@notorious/protocol/documentGroup";
import { isNotoriousError } from "@notorious/validation/errors";
import { contentPluginOf } from "./contentPointers.ts";
import { logFailure } from "./failureLog.ts";
import { commitGroup, type GroupContent } from "./groupCommit.ts";
import type { RememberedHalf } from "./groupHistory.ts";
import type { VaultThread } from "./vaultThread.ts";

/**
 * A block to add with its content: its id and the rest of what `board.block.add` takes.
 */
export type ContentBlock = Readonly<Record<string, unknown>> & { readonly id: string };

/**
 * What making a block with its content needs from the core.
 */
export interface ContentCreation {
  /**
   * The vault worker of the board's vault, or null when the board's vault is not open.
   */
  readonly thread: Pick<VaultThread, "createContent"> | null;
  /**
   * Whether the plugin `owner` is on: only an enabled plugin's content is made.
   */
  readonly enabled: (owner: string) => boolean;
  readonly run: (
    board: string,
    commands: readonly CommandCall[],
    note: string | null,
    group: string | null,
    imported: boolean,
    grants: readonly PointerGrant[],
    link: GroupLink | null,
  ) => Promise<WriteResultView>;
  /**
   * How a block made with its first content writes that content: the pool its edits go through,
   * the writer's token for the new document, and where the committed group is remembered.
   */
  readonly content: FirstContent;
}

/**
 * The parts that write a new document's first content as one group with the block.
 */
export interface FirstContent {
  readonly pool: GroupContent;
  /**
   * Opens `document`, a new document of `type`, on its content worker for `board`, and answers
   * the writer's edit token for it there.
   */
  readonly tokenFor: (board: string, document: string, type: string) => Promise<string>;
  /**
   * Remembers a committed group's content halves, so the board's undo of it steps them too.
   */
  readonly remember: (group: string, halves: readonly RememberedHalf[]) => void;
}

/**
 * Who makes the document, for its asset's entry: its name, the device's word for the writer, and
 * the project it is made in.
 */
export interface ContentMaker {
  readonly name: string;
  readonly addedBy: string;
  readonly project: string | null;
}

/**
 * Adds `block` to `board` pointing at a new content document of `type`, as one change, with the
 * document's first `edits` (the generic edit set) as one group when given. Refused `not_allowed`
 * for a type no enabled plugin owns and `no_board` when the board's vault is not open, each
 * before anything is written; a vault that refuses the document, a document that will not open
 * and edits the content refuses are each answered by name, and the board is left as it was.
 */
export async function addWithContent(
  creation: ContentCreation,
  board: string,
  block: ContentBlock,
  type: string,
  note: string | null,
  maker: ContentMaker = { name: block.id, addedBy: "person", project: null },
  edits: readonly unknown[] | null = null,
): Promise<WriteResultView> {
  const plugin = contentPluginOf(type, creation.enabled);
  if (plugin === null) {
    return {
      ok: false,
      code: "not_allowed",
      message: "no plugin here that is on makes that content",
    };
  }
  if (creation.thread === null) {
    return { ok: false, code: "no_board", message: "this board's vault is not open" };
  }
  let asset: string;
  try {
    asset = await creation.thread.createContent(type, plugin.installed, maker);
  } catch (error) {
    // The vault's refusal is answered by name; anything else is the caller's to handle.
    if (!isNotoriousError(error)) throw error;
    return { ok: false, code: "invalid", message: error.message };
  }
  const commands = [
    { command: "board.block.add", input: { block } },
    { command: "board.block.point", input: { id: block.id, asset } },
  ];
  const grants = [{ asset, type }];
  if (edits === null) return await creation.run(board, commands, note, null, false, grants, null);
  const index = (link: GroupLink) => creation.run(board, commands, note, null, false, grants, link);
  return await withFirstContent(creation.content, board, { asset, type, plugin, edits }, index);
}

/**
 * A new document and the first edits written into it, by the plugin that owns its type.
 */
interface FirstEdits {
  readonly asset: string;
  readonly type: string;
  readonly plugin: { readonly owner: string };
  readonly edits: readonly unknown[];
}

/**
 * Writes `first` into its new document, then runs `index`, as one group, and remembers the group
 * once both landed. The answer is the run's own when it ran: the person's undo depth, or the
 * board's refusal. A document that will not open, or content that could not be kept, is
 * `not_ready` and logged; edits the content refuses are `invalid`, or `update_required` from a
 * device below the vault's floor.
 */
async function withFirstContent(
  content: FirstContent,
  board: string,
  first: FirstEdits,
  index: (link: GroupLink) => Promise<WriteResultView>,
): Promise<WriteResultView> {
  let token: string;
  try {
    token = await content.tokenFor(board, first.asset, first.type);
  } catch (error) {
    // The document was made but its worker will not open it: nothing points at it yet.
    if (!isNotoriousError(error)) throw error;
    logFailure(error, "core");
    return { ok: false, code: "not_ready", message: "the new content could not be opened" };
  }
  const half = { token, document: first.asset, planner: first.plugin.owner, edits: first.edits };
  let ran: WriteResultView | null = null;
  const answer = await commitGroup(content.pool, [half], async (link) => {
    ran = await index(link);
    return ran.ok
      ? { ok: true, seq: ran.seq }
      : { ok: false, code: ran.code, message: ran.message };
  });
  if (answer.ok) content.remember(answer.group, [{ token, document: first.asset }]);
  if (ran !== null) return ran;
  if (answer.ok) return { ok: true, seq: answer.seq };
  return {
    ok: false,
    code: contentRefusalCode(answer.stage, answer.code),
    message: answer.message,
  };
}

/**
 * The refusal code a content half's refusal reaches the caller as: `update_required` for a device
 * below the vault's floor (`content.update-required`), a
 * content that could not be saved `not_ready`, and any other refused edit `invalid`.
 */
function contentRefusalCode(
  stage: "content" | "save" | "index",
  code: string,
): "update_required" | "not_ready" | "invalid" {
  if (code === "content.update-required") return "update_required";
  return stage === "save" ? "not_ready" : "invalid";
}
