/**
 * @module
 * The two steps that decide which moved files a run keeps: only the files the agent's own edit tools
 * named, and not the edits to test files the request had nothing to do with.
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import type { AgentLoopOptions } from "./agent.ts";
import type { Say } from "./finishRun.ts";
import { unrelatedTestEdits } from "./focus.ts";
import { restoreFiles, type TouchedFile } from "./snapshot.ts";

/**
 * Keeps the moved files the agent's own edit tools named. A file that changed in the meantime some
 * other way (the owner saving, a tool) is left alone, and the thread names it.
 */
export async function agentOnly(
  moved: readonly TouchedFile[],
  agentFiles: ReadonlySet<string>,
  say: Say,
): Promise<TouchedFile[]> {
  const others = moved.filter((file) => !agentFiles.has(file.path)).map((file) => file.path);
  if (others.length > 0) {
    await say(
      "noted",
      `These files changed while I worked, but not through my edits (you saved them, or another thread changed them), so Undo leaves them alone: ${
        others.slice(0, 8).join(", ")
      }.`,
    );
  }
  return moved.filter((file) => agentFiles.has(file.path));
}

/**
 * Puts back the edits to test files the request has nothing to do with, and says so in the thread.
 * Answers the files that stay and the paths put back; a file that changed since is left as it is.
 */
export async function putBackOffTopic(
  options: AgentLoopOptions,
  say: Say,
  request: string,
  snapshots: { readonly before: string; readonly after: string },
  files: readonly TouchedFile[],
): Promise<{ readonly kept: TouchedFile[]; readonly putBack: string[] }> {
  const named = new Set(unrelatedTestEdits(request, files.map((file) => file.path)));
  const stray = files.filter((file) => named.has(file.path));
  if (stray.length === 0) return { kept: [...files], putBack: [] };
  // A failed restore leaves the files as they are and is logged; the run goes on and Undo still works.
  const result = await restoreFiles(options.root, snapshots.before, snapshots.after, stray)
    .catch((error: unknown) =>
      loggedFallback(error, { restored: [], skipped: stray.map((file) => file.path) }, "process")
    );
  const restored = new Set(result.restored);
  const names = stray.map((file) => file.path).slice(0, 4).join(", ");
  const outcome = restored.size > 0
    ? `I put back ${restored.size} of ${stray.length}`
    : "I left it as it is";
  await say("noted", `I also changed ${names}, which your request did not need, so ${outcome}.`);
  return { kept: files.filter((file) => !restored.has(file.path)), putBack: result.restored };
}
