/**
 * The allowlist bypass attempts through the child process boundary (ADR-0479, ADR-0490, #3667):
 * every attempt, its negative control and each dynamic import runs in a loader of its own, so in a
 * child process of its own, with exactly the assertions `nativeMore.test.ts` holds (`bypassChecks.ts`).
 * Beyond those, each run is seen to have a child process that is not the test process (its id is read
 * from the loader while the script runs), and that process is gone when the loader closes. Any script
 * the security reviewer supplies later is one more entry in `allowlistBypasses.ts` with its negative control, and is run here as well.
 */
import { assertEquals } from "@std/assert";
import { BYPASS_ATTEMPTS, IMPORT_ATTEMPTS } from "./allowlistBypasses.ts";
import { answering, assertAbsent, assertImportRefused, assertReached } from "./bypassChecks.ts";
import { inItsOwnProcess, PROCESS_IDS } from "./ownProcess.ts";

for (const bypass of BYPASS_ATTEMPTS) {
  Deno.test({
    name: `allowlist bypass in a process: ${bypass.name} does not get through`,
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      assertAbsent(await inItsOwnProcess(answering(bypass.probe)), bypass);
    },
  });
  Deno.test({
    name:
      `allowlist bypass in a process: the probe "${bypass.name}" sees what is deliberately exposed`,
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      assertReached(await inItsOwnProcess(answering(bypass.probe, bypass.expose)));
    },
  });
}

for (const dynamic of IMPORT_ATTEMPTS) {
  Deno.test({
    name: `allowlist bypass in a process: ${dynamic.name} is refused because no module loads`,
    sanitizeOps: false,
    sanitizeResources: false,
    fn: async () => {
      assertImportRefused(await inItsOwnProcess(dynamic.source), dynamic);
    },
  });
}

// Declared last, so it runs after every attempt above has recorded its process. The ids are not
// compared with each other: an attempt's process is checked gone before the next starts, and the
// system may then give its id to the next (measured on Windows), which is no sharing.
Deno.test("allowlist bypass in a process: every attempt ran in a child process of its own", () => {
  const expected = BYPASS_ATTEMPTS.length * 2 + IMPORT_ATTEMPTS.length;
  assertEquals(PROCESS_IDS.length, expected, "an attempt ran without a child process of its own");
});
