/**
 * @module
 * The Notorious desktop core. In 0.1.0 it starts every thread in the layout, checks each
 * one's fence, prints what is running and stops. The window arrives in 0.2.0.
 */
import { join } from "@std/path";
import { startThreads } from "@notorious/core";

export { startThreads, THREAD_SPECIFICATIONS } from "@notorious/core";

if (import.meta.main) {
  const root = await Deno.makeTempDir({ prefix: "notorious-" });
  const vault = join(root, "vault");
  const searchIndex = join(root, "search");
  await Deno.mkdir(vault);
  await Deno.mkdir(searchIndex);
  const core = await startThreads({ vault, searchIndex });
  const encoder = new TextEncoder();
  for (const thread of core.threads) {
    Deno.stdout.writeSync(encoder.encode(`${thread.specification.role}: running, fenced\n`));
  }
  core.close();
  await Deno.remove(root, { recursive: true });
}
