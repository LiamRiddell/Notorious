/**
 * @module
 * How a plan that puts a board back is cut into runs, and what the core vouches for in each
 * (ADR-0404 §2, #4286). A restore, an undo of a writer's changes and a discard of a thread all put
 * back what the board itself held, and the history worker makes their commands from the board's own
 * history, so the core vouches for every picture and file those commands name. The server still
 * decides every write (`pointerVerdict`).
 *
 * It differs from a person's own run (`personGrants.ts`) in two ways. A file in the trash is vouched
 * for, since its bytes are kept and the board showed it. A registry that cannot answer stops the plan
 * before its first run, since a run without the grant would be refused with words that hide why.
 */
import { type CommandCall, MAX_OPERATIONS } from "@notorious/protocol";
import { MAX_POINTER_GRANTS, type PointerGrant } from "@notorious/protocol/contentPointer";
import { namedAssets } from "./namedAssets.ts";
import { readAsset } from "./vaultAssetCalls.ts";
import type { VaultThread } from "./vaultThread.ts";

/**
 * One run of a plan: its commands and what the core vouches for in them.
 */
export interface PlanRun {
  readonly calls: readonly CommandCall[];
  readonly grants: readonly PointerGrant[];
}

/**
 * Some of a plan's commands, in order, and the different files they name.
 */
interface Cut {
  readonly calls: CommandCall[];
  readonly files: Set<string>;
}

/**
 * `calls` cut where the next one would pass the most commands or the most different files a run may
 * have. Each command is walked alone, because `namedAssets` stops after a fixed number of values and
 * would miss the last pictures of a whole run.
 */
function cutsOf(calls: readonly CommandCall[]): Cut[] {
  const cuts: Cut[] = [];
  let cut: Cut | null = null;
  for (const call of calls) {
    const named = namedAssets(call.input, MAX_POINTER_GRANTS, false);
    const files: ReadonlySet<string> = cut?.files ?? new Set();
    const more = named.filter((file) => !files.has(file)).length;
    if (
      cut === null || cut.calls.length === MAX_OPERATIONS || files.size + more > MAX_POINTER_GRANTS
    ) {
      cut = { calls: [], files: new Set() };
      cuts.push(cut);
    }
    cut.calls.push(call);
    for (const file of named) cut.files.add(file);
  }
  return cuts;
}

/**
 * The runs that do `calls` in order, each with a grant for every picture and file it names that the
 * vault's registry holds, in the trash or not. Each file is read once, however many runs name it. A
 * board in no open vault (`thread` null) gets no grants. Rejects when the registry cannot answer.
 */
export async function planRuns(
  thread: Pick<VaultThread, "assetRequest"> | null,
  calls: readonly CommandCall[],
): Promise<PlanRun[]> {
  const cuts = cutsOf(calls);
  if (thread === null) return cuts.map((cut) => ({ calls: cut.calls, grants: [] }));
  const known = new Map<string, PointerGrant | null>();
  const runs: PlanRun[] = [];
  for (const { calls, files } of cuts) {
    // At most as many reads at once as a run has files.
    await Promise.all(
      [...files].filter((file) => !known.has(file)).map(async (asset) => {
        const view = await readAsset(thread, asset);
        known.set(asset, view === null ? null : { asset, type: view.type });
      }),
    );
    runs.push({ calls, grants: [...files].flatMap((file) => known.get(file) ?? []) });
  }
  return runs;
}
