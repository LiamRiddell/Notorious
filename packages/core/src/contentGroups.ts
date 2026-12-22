/**
 * @module
 * The core's cross-document commands in use (ADR-0404 §5, #1673, #1666): the person's commands
 * that write a content document and the board together commit as one group (`groupCommit.ts`),
 * and the person's undo and redo of such a command step its content halves with the board's
 * (`groupHistory.ts`). A block made with its first content (`vault.content.add`) is the first
 * such command. The content halves are written as the person, through an edit token granted on
 * the board the block is on, once the new document is open there.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Groups as Content groups
 *   participant Board as Board actor
 *   participant Content as Content actor
 *   Core->>Board: history undo
 *   Board-->>Core: done, group g
 *   Core->>Groups: stepped(undo, g)
 *   Groups->>Content: content.undo.group g
 *   Content-->>Groups: kept, or refused and logged
 * ```
 */
import type { ContentWriter } from "@notorious/collaboration-server";
import type { ContentAddInput } from "@notorious/commands";
import type { WriteResultView } from "@notorious/protocol";
import { InvalidOperationError } from "@notorious/validation/errors";
import { agentContentWriter } from "./agentContentWriter.ts";
import type { AgentWho } from "./agentWriter.ts";
import { addWithContent, type ContentCreation, type FirstContent } from "./contentCreation.ts";
import type { ContentPool } from "./contentPool.ts";
import type { ContentPointer } from "./contentViews.ts";
import { logFailure } from "./failureLog.ts";
import { GroupHistory, type GroupStepAnswer } from "./groupHistory.ts";

/**
 * The part of the content pool a group writes and steps through.
 */
export type GroupPool = Pick<ContentPool, "edit" | "undoGroup" | "redoGroup" | "save" | "grant">;

/**
 * What the core's content groups are built over, each its own part so tests can stand in for it.
 */
export interface ContentGroupsParts {
  /**
   * The content worker pool, started on first use.
   */
  readonly pool: () => Promise<GroupPool>;
  /**
   * Opens `pointer`'s document for `board` on its content worker, as a block view would; the
   * document's type must be one an enabled plugin owns.
   */
  readonly open: (board: string, pointer: ContentPointer) => Promise<void>;
}

/**
 * The writer the person's content halves are written as: the person, whose own content history
 * each group's halves are kept on.
 */
export const PERSON_CONTENT_WRITER: ContentWriter = Object.freeze({ id: "person", agent: false });

/**
 * The cross-document commands the core runs: their first content, and the groups to step on undo.
 * The person's groups and an agent's are kept apart, each bounded on its own, so an agent that
 * adds a great deal cannot push the person's out of the memory their undo steps through.
 */
export class ContentGroups {
  readonly #parts: ContentGroupsParts;
  readonly #history = new GroupHistory();
  readonly #agentHistory = new GroupHistory();

  constructor(parts: ContentGroupsParts) {
    this.#parts = parts;
  }

  /**
   * How a block made with its first content writes that content, as the person.
   */
  get firstContent(): FirstContent {
    return this.firstContentAs(PERSON_CONTENT_WRITER);
  }

  /**
   * How a block made with its first content writes that content as `writer`. The person's group is
   * remembered, so the person's undo of the run steps the content with it. An agent's is kept
   * apart: the person's undo never holds an agent's change (ADR-0505), but the undo by author
   * steps it with the board half (`steppedByAuthor`, #2730).
   */
  firstContentAs(writer: ContentWriter): FirstContent {
    const pool = () => this.#parts.pool();
    return {
      pool: {
        edit: async (...call) => await (await pool()).edit(...call),
        undoGroup: async (...call) => await (await pool()).undoGroup(...call),
        save: async (document) => await (await pool()).save(document),
      },
      tokenFor: async (board, document, type) => {
        await this.#parts.open(board, { document, type });
        return await (await pool()).grant(document, board, writer);
      },
      remember: (group, halves) => {
        (writer.agent ? this.#agentHistory : this.#history).remember(group, halves);
      },
    };
  }

  /**
   * How many groups are remembered.
   */
  get size(): number {
    return this.#history.size + this.#agentHistory.size;
  }

  /**
   * Steps back the content halves of each of `groups`, whose board halves an undo by author just
   * took back (#2730): an agent's or the person's, whichever remembers it. The board's undo
   * stands either way and this never throws: a half that could not be stepped, a group no history
   * remembers (the core started again since) and a pool that cannot start (the vault closed or
   * moved) are counted and logged once as `content.group-step`, and the document stays in the vault,
   * as an unpointed document does. Answers how many groups were not stepped.
   */
  async steppedByAuthor(groups: readonly string[]): Promise<number> {
    let refused = 0;
    let first = "";
    for (const group of groups) {
      const history = this.#agentHistory.has(group) ? this.#agentHistory : this.#history;
      const answer = await this.#attempt(history, "undo", group);
      if (!answer.ok) {
        refused++;
        first ||= answer.code;
      }
    }
    if (refused > 0) this.#logRefusal("undo", first, refused);
    return refused;
  }

  /**
   * Steps the content halves of `group`, whose index half the board just undid or redid. The
   * board's step stands either way: a half that could not be stepped (the core started again
   * since, or its document was let go of) is logged as `content.group-step` and answered, so the
   * board is never left half undone by a content refusal.
   */
  async stepped(step: "undo" | "redo", group: string): Promise<GroupStepAnswer> {
    return await this.#stepIn(this.#history, step, group);
  }

  /**
   * Steps `group` of `history` and logs a refusal.
   */
  async #stepIn(
    history: GroupHistory,
    step: "undo" | "redo",
    group: string,
  ): Promise<GroupStepAnswer> {
    const answer = await this.#attempt(history, step, group);
    if (!answer.ok) this.#logRefusal(step, answer.code, 1);
    return answer;
  }

  /**
   * Steps `group` of `history`, answering a refusal, and a pool that fails to start as one too, so
   * a board change that already landed is never reported as failed by a content refusal.
   */
  async #attempt(
    history: GroupHistory,
    step: "undo" | "redo",
    group: string,
  ): Promise<GroupStepAnswer> {
    try {
      return await history.stepped(await this.#parts.pool(), step, group);
    } catch (error) {
      const typed = logFailure(error, "core");
      return { ok: false, code: typed.code, message: typed.message };
    }
  }

  /**
   * Logs that `count` grouped steps stepped the board but not their content.
   */
  #logRefusal(step: "undo" | "redo", code: string, count: number): void {
    logFailure(
      new InvalidOperationError({
        code: "content.group-step",
        message:
          `a grouped ${step} stepped the board but not the content of ${count} group(s): ${code}`,
        context: { step, code: code.slice(0, 64), count },
      }),
      "core",
    );
  }
}

/**
 * Runs `vault.content.add` (#1673): the block and its new document's first content as one group.
 * As the person (`who` null) the group is remembered in `groups`, so the board's undo of it takes
 * back both; as an agent (`who`, ADR-0505) the document is the agent's (`agent:<name>`) and so is
 * the content, and the run is made on the connection the core holds for it (`agentWriter.ts`).
 */
export async function addContentCommand(
  groups: ContentGroups,
  parts: Omit<ContentCreation, "content">,
  input: ContentAddInput,
  who: AgentWho | null = null,
): Promise<WriteResultView> {
  const { board, block, type, edits, note } = input;
  const addedBy = who === null ? "person" : `agent:${who.name}`;
  const maker = { name: block.id, addedBy, project: null };
  const content = who === null
    ? groups.firstContent
    : groups.firstContentAs(agentContentWriter(who.agent, who.name));
  const creation = { ...parts, content };
  return await addWithContent(creation, board, block, type, note ?? null, maker, edits);
}
