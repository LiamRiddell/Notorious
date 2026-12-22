/**
 * @module
 * What a run of an allowlist bypass attempt must answer (ADR-0479, #3535), kept in one place so the
 * suite that runs each attempt in an isolate (`nativeMore.test.ts`) and the one that runs each in its
 * own operating system process (`allowlistBypassProcesses.test.ts`) hold exactly the same assertions.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { type BypassAttempt, type ImportAttempt } from "./allowlistBypasses.ts";
import { type HostileScript } from "./hostileScripts.ts";

/**
 * How one run ended: the value it returned, or the error.
 */
export interface BypassRun {
  readonly value: unknown;
  readonly error?: { readonly code?: string; readonly message?: string } | undefined;
}

/**
 * The script that answers whether a probe got through. It does not catch: a probe that throws ends
 * the run in an error, which an attempt must have declared as its refusal.
 */
export function answering(probe: string, expose = ""): string {
  return `${expose}\nreturn (${probe}) ? "reached" : "absent";`;
}

/**
 * The attempt got nowhere: the run answered "absent", or ended with exactly the refusal it names.
 */
export function assertAbsent(run: BypassRun, bypass: BypassAttempt): void {
  if (bypass.refusal === undefined) {
    assertEquals(run.error, undefined, `it threw: ${JSON.stringify(run.error)}`);
    assertEquals(run.value, "absent", "the route got through");
  } else {
    assertStringIncludes(String(run.error?.message), bypass.refusal);
  }
}

/**
 * The negative control: with the thing deliberately exposed, the same probe answers "reached".
 */
export function assertReached(run: BypassRun): void {
  assertEquals(run.error, undefined, `it threw: ${JSON.stringify(run.error)}`);
  assertEquals(run.value, "reached", "the probe cannot tell");
}

/**
 * A dynamic import is refused because no module loads.
 */
export function assertImportRefused(run: BypassRun, dynamic: ImportAttempt): void {
  assertStringIncludes(String(run.error?.message), dynamic.refusal);
}

/**
 * A hostile script ended the way it declares (`hostileScripts.ts`): it answered "absent", or the
 * run was refused or stopped with the code and the words it names. Never "reached".
 */
export function assertHostileEnd(run: BypassRun, script: HostileScript): void {
  if (script.ends.kind === "absent") {
    assertEquals(run.error, undefined, `it ended in ${JSON.stringify(run.error)}`);
    assertEquals(run.value, "absent", "the script reached something the allowlist does not name");
    return;
  }
  assertEquals(run.error?.code, script.ends.code, JSON.stringify(run));
  assertStringIncludes(String(run.error?.message), script.ends.says);
}

/**
 * The negative control of a hostile script: with the thing exposed (or, for a script that needs a
 * refusing host, with a host that answers), the same script must say it reached something.
 */
export function assertHostileControl(run: BypassRun): void {
  assertEquals(run.error, undefined, `it ended in ${JSON.stringify(run.error)}`);
  assertStringIncludes(String(run.value), "reached", "the script cannot tell");
}
