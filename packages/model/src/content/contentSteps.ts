/**
 * @module
 * A content type's migration steps, run in the background (ADR-0408 §5, #1717). Rewriting one
 * column of a 10,000-row dataset was measured at 695 ms and a 276 KB change, far past a frame, so
 * a step never runs on the document people see. It plans against a fork of the document under
 * the same peer, applies the plan to the fork in slices of about `SLICE_MS`, yielding between
 * slices, and only when the whole step has applied does the document take it in, as one commit
 * that writes the version key: a restore point in history. Meanwhile the document stays at its
 * old version, and the content actor keeps it read-only. A step refused or thrown on the fork
 * leaves the document untouched.
 *
 * While the vault's floor window is open (ADR-0408 §4) only a step's expand part runs; once every
 * device has acknowledged, its contract runs, and marks `meta.c.<n>` so it runs once. A contract is
 * a pure function of the merged state written under flat keys, so two devices running it at once
 * write the same values.
 *
 * ```mermaid
 * flowchart LR
 *   DOC["The document, read-only"] --> FORK["A fork, same peer"]
 *   FORK --> PLAN["The step's plan on the fork"]
 *   PLAN --> SLICES["Applied in slices of about 8 ms"]
 *   SLICES --> TAKE["The document takes the step in, one commit"]
 * ```
 */
import { yieldToEventLoop } from "@notorious/common";
import { CONTENT_CAPS, type ContentStep, type ContentTypePart } from "@notorious/plugins";
import { CrdtDocument, loroOf } from "../crdt.ts";
import {
  applyContentEdits,
  contentVersion,
  markContentVersion,
  planDocumentOf,
} from "./contentDocument.ts";
import { checkContentEdits, ContentEditError } from "./contentEdits.ts";
import type { ContentEdit } from "@notorious/plugins";
import { logFailure } from "@notorious/validation/errorReports";

/**
 * How long one slice of a step may run before it yields, in milliseconds.
 */
export const SLICE_MS = 8;

/**
 * The most edits one step may answer.
 */
export const MAX_STEP_EDITS = CONTENT_CAPS.keys;

/**
 * How a step run yields between slices and reads the clock; a test gives its own.
 */
export interface SliceClock {
  readonly now: () => number;
  readonly pause: () => Promise<void>;
}

/**
 * The real clock: a slice yields to the event loop (`yieldToEventLoop`, which waits for no timer tick).
 */
export const REAL_SLICE_CLOCK: SliceClock = Object.freeze({
  now: () => performance.now(),
  pause: yieldToEventLoop,
});

/**
 * The key that marks a step's contract done.
 */
export function contractKey(version: number): string {
  return `c.${version}`;
}

/**
 * Whether the contract of the step reaching `version` has run on `document`.
 */
export function contracted(document: CrdtDocument, version: number): boolean {
  return loroOf(document).getMap("meta").get(contractKey(version)) === true;
}

/**
 * A copy of `document` writing under its own peer, for a step to run on while the document is
 * read-only: nothing writes the document meanwhile, so the peer never makes two changes at once.
 */
function forkOf(document: CrdtDocument): CrdtDocument {
  // The CRDT's own fork at the document's version: no copy through bytes.
  const fork = document.at(document.version()) ?? CrdtDocument.create();
  if (fork.changeCount() === 0) fork.import(document.exportSince(null));
  loroOf(fork).setPeerId(BigInt(loroOf(document).peerIdStr));
  return fork;
}

/**
 * Applies `edits` to `fork` in slices of about `SLICE_MS`, yielding between them.
 */
async function applyInSlices(
  fork: CrdtDocument,
  part: ContentTypePart,
  edits: readonly ContentEdit[],
  clock: SliceClock,
): Promise<number> {
  let slices = 0;
  let at = 0;
  let size = 64;
  while (at < edits.length) {
    const started = clock.now();
    // Each slice grows or shrinks so it fills its time without passing it by much.
    while (at < edits.length && clock.now() - started < SLICE_MS) {
      applyContentEdits(fork, part, edits.slice(at, at + size), MAX_STEP_EDITS);
      at += size;
      size = clock.now() - started < SLICE_MS / 2 ? size * 2 : Math.max(1, Math.floor(size / 2));
    }
    slices += 1;
    if (at < edits.length) await clock.pause();
  }
  return slices;
}

/**
 * What one step's run did: the version it reached, how many slices it took, and the error that
 * left the document as it was.
 */
export interface StepRun {
  readonly version: number;
  readonly slices: number;
  readonly error: ContentEditError | null;
}

/**
 * Runs one part of `step` (its expand, or its contract) on a fork in slices and has `document`
 * take it in as one commit, `mark` writing its key on the fork first.
 */
export async function runStepInSlices(
  document: CrdtDocument,
  part: ContentTypePart,
  plan: NonNullable<ContentStep["contract"]>,
  finish: {
    readonly mark: (fork: CrdtDocument) => void;
    readonly message: string;
    readonly bothShapes: boolean;
  },
  clock: SliceClock = REAL_SLICE_CLOCK,
): Promise<StepRun> {
  const fork = forkOf(document);
  const version = contentVersion(document);
  let slices: number;
  try {
    const view = planDocumentOf(fork, part, finish.bothShapes);
    const edits = checkContentEdits(plan(view), part, MAX_STEP_EDITS);
    if (edits instanceof ContentEditError) return { version, slices: 0, error: edits };
    // The plugin's plan reads the document in one call; the writes start in a slice of their own.
    await clock.pause();
    slices = 1 + await applyInSlices(fork, part, edits, clock);
  } catch (error) {
    if (error instanceof ContentEditError) return { version, slices: 0, error };
    // A plugin's step that throws is logged (ADR-0321) and refused; the document is untouched.
    logFailure(error, "board-worker");
    const failed = new ContentEditError("plan_failed", `a step of ${part.type} failed`);
    return { version, slices: 0, error: failed };
  }
  finish.mark(fork);
  fork.commit(finish.message);
  document.import(fork.exportSince(document.version()));
  return { version: contentVersion(document), slices, error: null };
}

/**
 * Runs the steps of `part` on `document` from its data version up to `installed`, each in slices.
 * While `windowOpen` only the expand parts run; once it closes, each contract not yet run runs.
 * Stops at the first step that is missing or refused.
 */
export async function runContentSteps(
  document: CrdtDocument,
  part: ContentTypePart,
  installed: number,
  windowOpen: boolean,
  clock: SliceClock = REAL_SLICE_CLOCK,
): Promise<StepRun> {
  let run: StepRun = { version: contentVersion(document), slices: 0, error: null };
  while (run.version < installed) {
    const from = run.version;
    const step = part.steps.find((each) => each.from === from);
    if (step === undefined) break;
    const message = `content.step:${part.type}:${from}->${from + 1}`;
    const next = await runStepInSlices(document, part, step.migrate, {
      mark: (fork) => markContentVersion(fork, from + 1),
      message,
      bothShapes: windowOpen,
    }, clock);
    run = { ...next, slices: run.slices + next.slices };
    if (next.error !== null) return run;
  }
  return windowOpen ? run : await runContracts(document, part, run, clock);
}

/**
 * Runs each contract of the steps `document` has reached and not contracted yet, oldest first.
 */
async function runContracts(
  document: CrdtDocument,
  part: ContentTypePart,
  run: StepRun,
  clock: SliceClock,
): Promise<StepRun> {
  let slices = run.slices;
  for (const step of part.steps) {
    const reached = step.from + 1;
    if (step.contract === undefined || reached > run.version || contracted(document, reached)) {
      continue;
    }
    const next = await runStepInSlices(document, part, step.contract, {
      mark: (fork) => loroOf(fork).getMap("meta").set(contractKey(reached), true),
      message: `content.contract:${part.type}:${reached}`,
      bothShapes: false,
    }, clock);
    slices += next.slices;
    if (next.error !== null) return { ...next, slices };
  }
  return { version: contentVersion(document), slices, error: null };
}
