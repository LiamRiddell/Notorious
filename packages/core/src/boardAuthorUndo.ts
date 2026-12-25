/**
 * @module
 * The pieces of undoing one author's changes on a board since a time that need no board (#456,
 * ADR-0245): reading the author and the time a command names, and the answer a plan or a run
 * gives.
 */
import { ArgumentError } from "@notorious/validation/errors";
import {
  type BoardAuthorUndoView,
  MAX_NAME,
  MAX_UNDO_SINCE,
  type Reactor,
  WRITER_KINDS,
  type WriterKind,
} from "@notorious/protocol";
import type { ContentGroups } from "./contentGroups.ts";
import { picturesLeftOutView } from "./picturesLeftOut.ts";
import type { ReplayAuthorUndoPlan, ReplayService } from "./replayService.ts";

/**
 * The writer and the time a command names, or a refusal that says what was missing. The author is
 * named by `kind` and the exact `name` they wrote under, and `since` is a time in milliseconds
 * since 1970. Nothing is guessed: a name that is not exact is another writer.
 */
export function undoAuthorInput(
  input: unknown,
): {
  readonly author: { readonly kind: WriterKind; readonly name: string };
  readonly since: number;
} {
  const field = (key: string): unknown =>
    typeof input === "object" && input !== null && Object.hasOwn(input, key)
      ? Reflect.get(input, key)
      : undefined;
  const kind = WRITER_KINDS.find((candidate) => candidate === field("kind"));
  const name = field("name");
  const since = field("since");
  if (kind === undefined) {
    throw new ArgumentError({
      message: "name the author's `kind`: person or agent",
      context: { argument: "kind" },
    });
  }
  if (typeof name !== "string" || name === "" || name.length > MAX_NAME) {
    throw new ArgumentError({
      message: "name the author by the exact `name` they wrote under",
      context: { argument: "name" },
    });
  }
  if (typeof since !== "number" || !Number.isFinite(since) || since < 0 || since > MAX_UNDO_SINCE) {
    throw new ArgumentError({
      message: "name the time to go back to in `since`, in milliseconds since 1970",
      context: { argument: "since" },
    });
  }
  return { author: { kind, name }, since };
}

/**
 * Whether a plan has nothing to do: the author made no change in the span, or every part they
 * changed is already changed again by someone else.
 */
export function authorUndoIsNothing(plan: ReplayAuthorUndoPlan): boolean {
  return plan.calls.length === 0 && plan.afterwards.length === 0;
}

/**
 * What undoing an author's changes planned or did on `board`, as the Core API answers it.
 * `undone` is true once the plan ran and the board took it; `refused` says why it did not. The
 * names of the tags and layers left out, the count of reactions and the pictures left out are left
 * out of the answer when there is none.
 */
export function authorUndoView(
  board: string,
  author: { readonly kind: WriterKind; readonly name: string },
  since: number,
  plan: ReplayAuthorUndoPlan,
  outcome: { readonly undone: boolean; readonly refused: string | null },
): BoardAuthorUndoView {
  const { tagsLeftOut, layersLeftOut, reactionsLeftOut } = plan;
  return {
    board,
    author: { kind: author.kind, name: author.name },
    since,
    point: plan.point,
    clamped: plan.clamped,
    span: plan.span,
    changes: plan.changes,
    blocks: plan.blocks,
    connectors: plan.connectors,
    kept: plan.kept,
    note: plan.note,
    nothing: authorUndoIsNothing(plan),
    undone: outcome.undone,
    refused: outcome.refused,
    ...(tagsLeftOut.length === 0 ? {} : { tagsLeftOut: [...tagsLeftOut] }),
    ...(layersLeftOut.length === 0 ? {} : { layersLeftOut: [...layersLeftOut] }),
    ...(reactionsLeftOut === 0 ? {} : { reactionsLeftOut }),
    ...picturesLeftOutView(plan.picturesLeftOut),
  };
}

/**
 * What the core's plan and run of an undo by author is made of, for one board, author and time:
 * the history worker's plan, the content halves stepped back with the board once the plan's
 * commands landed (#2730), whether the plan has nothing to do, and the answer. `replay` plans,
 * `groups` steps the content, and `person` is the name the undo runs as.
 */
export function authorUndoSteps(
  replay: ReplayPlanner,
  groups: ContentStepper,
  person: string,
  thread: string | null = null,
): (board: string, author: UndoAuthor, since: number) => AuthorUndoSteps {
  const self: Reactor = { kind: "person", name: person };
  return (board: string, author: UndoAuthor, since: number) => ({
    plan: (id: string, read: () => Promise<Uint8Array>) =>
      replay.undoAuthorPlan(board, id, read, author, since, self, thread),
    afterRun: (plan: ReplayAuthorUndoPlan) => groups.steppedByAuthor(plan.groups),
    nothing: authorUndoIsNothing,
    view: (plan: ReplayAuthorUndoPlan, undone: boolean, refused: string | null) =>
      authorUndoView(board, author, since, plan, { undone, refused }),
  });
}

/**
 * The steps of one undo by author, as the core's plan and run takes them.
 */
export interface AuthorUndoSteps {
  readonly plan: (id: string, read: () => Promise<Uint8Array>) => Promise<ReplayAuthorUndoPlan>;
  readonly afterRun: (plan: ReplayAuthorUndoPlan) => Promise<unknown>;
  readonly nothing: (plan: ReplayAuthorUndoPlan) => boolean;
  readonly view: (
    plan: ReplayAuthorUndoPlan,
    undone: boolean,
    refused: string | null,
  ) => BoardAuthorUndoView;
}

/**
 * The writer an undo by author names: a kind and the exact name.
 */
type UndoAuthor = { readonly kind: WriterKind; readonly name: string };

/**
 * The part of the replay service an undo by author plans through.
 */
type ReplayPlanner = Pick<ReplayService, "undoAuthorPlan">;

/**
 * The part of the content groups an undo by author steps through.
 */
type ContentStepper = Pick<ContentGroups, "steppedByAuthor">;
