/**
 * @module
 * The pick of a block drawn on the canvas, written by the loop itself. The variation is token values
 * only, so no agent turn is needed to write it (`tokenPick.ts`); this adapts that write to the shape
 * of an agent run, so the settling of files, the light gates (which run `deno task tokens:sync`),
 * the change record and the owner's note are the ones every run has.
 */
import { resolve } from "@std/path";
import { canvasKindOf } from "../devFeedback/canvasKinds.ts";
import type { FeedbackView } from "../devFeedback/schema.ts";
import type { StoredRound } from "../devFeedback/variations.ts";
import type { RunTimer } from "./timing.ts";
import { type TokenPickResult, writeTokenPick } from "./tokenPick.ts";

/**
 * What a run that wrote the files itself answers, shaped like an agent's result.
 */
export interface DirectResult {
  readonly done: true;
  readonly answer: string;
  readonly edited: string[];
}

/**
 * Writes the picked variation of a canvas block into the token files, or answers null when the
 * thread is not a canvas block, the pick names no variation, or the write cannot be made exactly.
 */
export async function directPick(
  root: string,
  view: FeedbackView,
  pick: { readonly round: StoredRound; readonly index: number },
): Promise<TokenPickResult | null> {
  if (view.capture === undefined || canvasKindOf(view.capture) === undefined) return null;
  const picked = pick.round.variations[pick.index - 1];
  return picked === undefined ? null : await writeTokenPick(root, picked);
}

/**
 * The run's result for a direct write, with the stopwatch marks an agent's edit would leave.
 */
export function directResult(
  written: TokenPickResult,
  root: string,
  timer: RunTimer,
): DirectResult {
  timer.mark("firstEdit", true);
  timer.mark("lastEdit");
  timer.mark("result");
  return {
    done: true,
    answer: written.answer,
    edited: written.files.map((file) => resolve(root, file)),
  };
}
