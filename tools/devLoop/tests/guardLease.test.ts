import { removeWithRetry } from "./removeFolder.ts";
import { assertEquals, assertStringIncludes } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { LeaseTable } from "../leaseTable.ts";

const GUARD = fromFileUrl(new URL("../guard.ts", import.meta.url));

/**
 * Runs the real guard hook as Claude Code does: a process with read access only, the call as JSON on
 * its standard input, the repository, the thread and the lease file as arguments.
 */
async function hook(
  root: string,
  thread: string,
  leaseFile: string,
  call: unknown,
): Promise<{ code: number; error: string }> {
  const child = new Deno.Command(Deno.execPath(), {
    args: ["run", "--allow-read", GUARD, root, thread, leaseFile],
    stdin: "piped",
    stdout: "null",
    stderr: "piped",
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(JSON.stringify(call)));
  await writer.close();
  const output = await child.output();
  return { code: output.code, error: new TextDecoder().decode(output.stderr) };
}

Deno.test("guard hook, real process: a write passes for the holder and is refused when the request was refused", async () => {
  const root = await Deno.makeTempDir({ prefix: "guard-lease-" });
  try {
    const table = new LeaseTable();
    // t1 holds a.ts and b.ts; t2 holds c.ts. t1 asks for c.ts and waits; t2 asking for a.ts would
    // close a loop, so it is refused.
    table.request("t1", "a.ts");
    table.request("t1", "b.ts");
    table.request("t2", "c.ts");
    table.request("t1", "c.ts");
    assertEquals(table.request("t2", "a.ts"), "refused");
    const leaseFile = join(root, "leases.json");
    await Deno.writeTextFile(leaseFile, JSON.stringify(table.toFile()));
    const edit = (file: string) => ({ tool_name: "Edit", tool_input: { file_path: file } });
    const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });
    assertEquals((await hook(root, "t1", leaseFile, edit("a.ts"))).code, 0);
    assertEquals(
      (await hook(root, "t1", leaseFile, edit("A.ts"))).code,
      0,
      "case is not a difference",
    );
    const refused = await hook(root, "t2", leaseFile, edit("a.ts"));
    assertEquals(refused.code, 2);
    assertStringIncludes(refused.error, "would wait for each other");
    // A formatter that rewrites files is judged file by file: one leased, one refused.
    assertEquals((await hook(root, "t1", leaseFile, bash("deno fmt a.ts b.ts"))).code, 0);
    assertEquals((await hook(root, "t2", leaseFile, bash("deno fmt c.ts a.ts"))).code, 2);
    // A check does not write, so it needs no lease.
    assertEquals((await hook(root, "t2", leaseFile, bash("deno fmt --check a.ts"))).code, 0);
    // The guard's own rules still hold in front of the lease rule.
    assertEquals((await hook(root, "t1", leaseFile, edit("../outside.ts"))).code, 2);
  } finally {
    await removeWithRetry(root);
  }
});
