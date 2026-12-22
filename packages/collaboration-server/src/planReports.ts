/**
 * @module
 * What a command that works across many blocks tells its writer (#1252), kept apart from the
 * actor: the place a command is planned in, which knows who holds a block against the writer,
 * and the fields of the `done` reply the command's report becomes.
 */
import { emptyReport, type PlanPlace, type PlanReport } from "@notorious/commands";
import type { DoneMessage, LockOwner } from "@notorious/protocol";
import type { LockTable } from "./locks.ts";

/**
 * The place a writer's commands are planned in on board `board`: `held` answers from the lock
 * table, who holds a block (or the frame around it) against `session`, and `report` collects what
 * the commands have to tell. The table is read when a command asks, so a hold taken a moment ago
 * counts; with no hold by anyone else, no block is looked up.
 */
export function planPlace(
  board: string,
  session: string,
  locks: LockTable,
): PlanPlace & { readonly report: PlanReport } {
  const report = emptyReport();
  let others: boolean | undefined;
  return {
    board,
    report,
    held: (block) => {
      others ??= locks.list().some((lock) => lock.holder.session !== session);
      if (!others) return undefined;
      const [first] = locks.blocking(session, [block]);
      if (first === undefined) return undefined;
      const owner: LockOwner = { kind: first.holder.kind, name: first.holder.name };
      return owner;
    },
  };
}

/**
 * The fields a `done` reply carries for a plan's report: what a replace changed and the items it
 * left alone. Nothing when no command reported.
 */
export function reportFields(
  report: PlanReport | null,
): Pick<DoneMessage, "replaced" | "skipped"> {
  if (report === null || report.replaced === null) return {};
  return {
    replaced: report.replaced,
    ...(report.skipped.length === 0 ? {} : { skipped: report.skipped }),
  };
}
