/**
 * @module
 * Checks the reviewer's plain-value proof of concept (poc 11) in a process of its own and says how
 * much that process grew, for `semanticChecker.test.ts`. `deno test --parallel` runs every test file
 * as a thread of one process, and a process's resident memory is the whole process's, so a test that
 * reads it measures every file running beside it. This process runs nothing else.
 *
 * It warms the checker, checks the script, waits a second, and prints one line of JSON: the
 * answer's kind and first message, how long the check took, the checker child's process id, how
 * many resident bytes this process gained, and the kind the next script gets. It then keeps the
 * checker open until its standard input closes, so the test can look for the child while the
 * checker still stands.
 */
import { createRegistry } from "@notorious/commands";
import { agentCommands, ApiCatalog } from "../../module.ts";
import { ChildSemanticChecker } from "../../src/checker/semanticChecker.ts";
import { spreadBomb } from "../spreadBomb.ts";

const declarations = new ApiCatalog(agentCommands(createRegistry().list())).declarations();
const checker = new ChildSemanticChecker();
// The warm-up has the shipped 2 s deadline: on a loaded machine it may be refused once, which
// kills the child; it is asked again until the child is warm, never counted as the proof.
let warm = await checker.check("return 1;", declarations);
for (let again = 0; again < 3 && warm.kind !== "clean"; again += 1) {
  warm = await checker.check("return 1;", declarations);
}
const before = Deno.memoryUsage().rss;
const pid = checker.pid;
const started = performance.now();
const answer = await checker.check(spreadBomb(), declarations);
const elapsedMs = performance.now() - started;
await new Promise((resolve) => setTimeout(resolve, 1_000));
const growthBytes = Deno.memoryUsage().rss - before;
const next = await checker.check("return 2;", declarations);
const report = JSON.stringify({
  warm: warm.kind,
  kind: answer.kind,
  message: answer.kind === "errors" ? answer.errors[0]?.message ?? "" : "",
  elapsedMs,
  pid,
  growthBytes,
  next: next.kind,
});
await Deno.stdout.write(new TextEncoder().encode(`${report}\n`));
// Held open until the test has looked for the child that held the script, then closed.
for await (const _ of Deno.stdin.readable) { /* until the test closes the pipe */ }
checker.close();
Deno.exit(0);
