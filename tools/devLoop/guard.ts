/**
 * @module
 * The `PreToolUse` hook of the dev agent: reads the tool call as JSON on stdin and answers with
 * exit code 2 and the reason on stderr to block it, or exit code 0 to let it run. The rules are in
 * `safety.ts`. A call that cannot be read is blocked, never allowed.
 */
import { checkJson, unknownValue } from "@notorious/validation";
import { dirname } from "@std/path";
import { printError } from "../printing.ts";
import { awaitLease } from "./leaseFile.ts";
import { leaseKey, repositoryPath } from "./leaseTable.ts";
import { decide, kitFenceProblem, writtenFiles } from "./safety.ts";

/**
 * The real path of `path`, or of its nearest ancestor that exists with the rest appended, so a
 * file about to be created inside a linked folder is judged by where the link leads.
 */
function realPath(path: string): string {
  let existing = path;
  const missing: string[] = [];
  for (let step = 0; step < 64; step++) {
    try {
      const real = Deno.realPathSync(existing);
      return [real, ...missing.reverse()].join("/");
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      const parent = dirname(existing);
      if (parent === existing) return path;
      missing.push(existing.slice(parent.length).replace(/^[\/]+/, ""));
      existing = parent;
    }
  }
  return path;
}

/**
 * Reads the tool call on standard input and judges it. Any failure at all, a path the file system
 * cannot read, a crash in a rule, answers "blocked": the hook fails closed, never open.
 */
async function judge(): Promise<{ readonly allowed: boolean; readonly reason: string }> {
  const root = Deno.args[0] ?? "";
  const text = await new Response(Deno.stdin.readable).text();
  const call = checkJson(unknownValue(), text, "tool call");
  if (root === "" || !call.ok) return { allowed: false, reason: "the tool call could not be read" };
  const decision = decide(root, call.value, realPath, Deno.args[1]);
  if (!decision.allowed) return decision;
  // A design pick's settings add `kit` as the fourth word: its writes may not reach the vendored kit.
  const kit = Deno.args[3] === "kit" ? kitFenceProblem(root, call.value, realPath) : null;
  if (kit !== null) return { allowed: false, reason: kit };
  return await leaseDecision(root, call.value);
}

/**
 * The lease rule: a thread's write waits until the thread holds the file. A hook given no thread
 * and lease file (a cold loop of an older settings file) has no lease rule.
 */
async function leaseDecision(
  root: string,
  call: unknown,
): Promise<{ readonly allowed: boolean; readonly reason: string }> {
  const thread = Deno.args[1];
  const leaseFile = Deno.args[2];
  const written = writtenFiles(call);
  if (thread === undefined || leaseFile === undefined || written.length === 0) {
    return { allowed: true, reason: "" };
  }
  // Every file the call writes must be leased: a `deno fmt` over several files waits for each.
  for (const file of written) {
    const key = leaseKey(repositoryPath(root, file));
    if (key === null) return { allowed: false, reason: "the edit names no file a lease can name" };
    const verdict = await awaitLease(leaseFile, thread, key);
    if (verdict.kind === "block") return { allowed: false, reason: verdict.reason };
  }
  return { allowed: true, reason: "" };
}

if (import.meta.main) {
  const decision = await judge().catch((error: unknown) => ({
    allowed: false,
    reason: `the guard could not judge it (${
      error instanceof Error ? error.message.slice(0, 80) : "unexpected"
    })`,
  }));
  if (decision.allowed) Deno.exit(0);
  printError(`The dev loop blocked this: ${decision.reason}.`);
  Deno.exit(2);
}
