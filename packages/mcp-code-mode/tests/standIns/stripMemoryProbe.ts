/**
 * @module
 * Strips one script in a process of its own and says how much the process grew, for the checker's
 * bound tests (`checkerLimits.test.ts`). `deno test --parallel` runs many test files as threads of
 * one process, and a process's resident memory is the whole process's, so a test that reads it
 * measures every file running beside it. This process runs nothing else.
 *
 * It reads the script from standard input, and takes the milliseconds to wait after the strip, before
 * memory is read, as its one argument. It prints one line of JSON: whether the strip was
 * answered, its refusal if any, how long it took, whether another key's script was answered
 * after it, and the growth in resident bytes from after the first strip to the end.
 */
import { createRegistry } from "@notorious/commands";
import { agentCommands, ApiCatalog, CheckerStripper } from "../../module.ts";

const declarations = new ApiCatalog(agentCommands(createRegistry().list())).declarations();
const source = await new Response(Deno.stdin.readable).text();
const settleMs = Number(Deno.args[0] ?? "0");

const stripper = new CheckerStripper();
try {
  // The first strip starts the checker and loads TypeScript, so what is measured is the strip.
  await stripper.strip("return 1;", declarations);
  const before = Deno.memoryUsage().rss;
  const started = performance.now();
  const answer = await stripper.strip(source, declarations, "attacker");
  const elapsedMs = performance.now() - started;
  const bystander = await stripper.strip("return 2;", declarations, "bystander");
  await new Promise((resolve) => setTimeout(resolve, settleMs));
  const growthBytes = Deno.memoryUsage().rss - before;
  const report = JSON.stringify({
    ok: answer.ok,
    message: !answer.ok && "message" in answer ? answer.message : "",
    errors: !answer.ok && "errors" in answer ? answer.errors?.length ?? 0 : 0,
    elapsedMs,
    bystanderOk: bystander.ok,
    growthBytes,
  });
  await Deno.stdout.write(new TextEncoder().encode(`${report}\n`));
} finally {
  stripper.close();
}
Deno.exit(0);
