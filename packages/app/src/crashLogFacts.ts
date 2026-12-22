/**
 * @module
 * The crash log as the crash screens show it (#1272, ADR-0322): each entry of the answer to
 * `app.crash.read`, which the core works out as Details shows it and the bridge reads through
 * its schema, turned into `CrashFacts` (what stopped, how often, when, the version and platform,
 * and the technical details), and the hook the screens read it with. It is carried by the page's second
 * script with the screens and imports only types, so it carries no second copy of validation.
 *
 * ```mermaid
 * flowchart LR
 *   SOURCE["CrashLogSource.read: app.crash.read, read through its schema"] --> HOOK["useCrashLog"]
 *   HOOK -->|"answered"| ENTRIES["entries, newest first"] --> FACTS["entryFacts: CrashFacts"]
 *   HOOK -->|"refused"| NONE["null: what the screen already knew"]
 * ```
 */
import { useEffect, useState } from "react";
import type { CrashLogEntry, CrashLogRead } from "@notorious/protocol/crashLog";
import type { CrashFacts, CrashLogSource } from "./crashFacts.ts";
import { isCodeOf } from "@notorious/validation/errors";

/**
 * True for a failed call to the core: a BridgeError (an IOError) or the FormatError of an answer
 * that does not read. The crash screens are carried by the page's second script, whose error
 * classes are a copy of the first's, so the failure is told by its code and the platform's Error,
 * never by the class of a copy.
 */
export function isCoreFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code: unknown = Reflect.get(error, "code");
  return isCodeOf(code, "IOError") || isCodeOf(code, "FormatError");
}

/**
 * What Details shows of one entry.
 */
export function entryFacts(entry: CrashLogEntry): CrashFacts {
  return {
    version: entry.version,
    when: entry.at,
    part: entry.part,
    code: entry.code,
    platform: entry.platform,
    often: entry.often,
    technical: entry.technical,
  };
}

/**
 * The crash log read from `source` once: undefined while it is read, null when there is no
 * source or it refused (an answer that does not read is a refusal of the bridge), the reading
 * otherwise. Its second value takes a newer reading, as Clear answers.
 */
export function useCrashLog(
  source: CrashLogSource | undefined,
): readonly [CrashLogRead | null | undefined, (log: CrashLogRead) => void] {
  const [log, setLog] = useState<CrashLogRead | null | undefined>(
    source === undefined ? null : undefined,
  );
  useEffect(() => {
    if (source === undefined) return;
    let live = true;
    Promise.resolve()
      .then(() => source.read())
      .then(
        (value) => {
          if (live) setLog(value);
        },
        // A core that refuses leaves the screen with what it already knew; any other failure
        // leaves it the same, since a crash screen must keep working, and goes to the watchdog.
        (error: unknown) => {
          if (!isCoreFailure(error)) reportError(error);
          if (live) setLog(null);
        },
      );
    return () => {
      live = false;
    };
  }, [source]);
  return [log, setLog];
}
