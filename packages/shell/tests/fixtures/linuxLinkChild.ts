/**
 * @module
 * The child process of the Linux link test (linuxLinks.test.ts): started holding the grant for
 * GIO's places and nothing else, it loads the real library through the adapter and opens each
 * address it is given as an argument, then prints one JSON line: whether the library loaded and
 * what each opening answered, or the name of the error it was refused with.
 */
import { loadLinuxLinkCalls, openOnLinux } from "../../module.ts";

const symbols = loadLinuxLinkCalls();
const results: unknown[] = [];
if (symbols !== null) {
  for (const address of Deno.args) {
    try {
      results.push(openOnLinux(symbols, address));
    } catch (error) {
      results.push(error instanceof Error ? error.name : "thrown");
    }
  }
}
// The parent reads standard output as the report.
Deno.stdout.writeSync(
  new TextEncoder().encode(JSON.stringify({ loaded: symbols !== null, results }) + "\n"),
);
