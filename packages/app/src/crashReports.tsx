/**
 * @module
 * Settings, About, Crash reports (#1272): how many crash reports the local crash log keeps, said
 * as "3 on this computer", and Clear, which removes them all (`app.crash.clear`) and says so. It
 * is carried by the page's second script with the crash screens (`screenParts.ts`), and handed
 * the words it says and the crash log to read.
 *
 * ```mermaid
 * flowchart LR
 *   READ["app.crash.read"] --> ROW["Crash reports: 3 on this computer"]
 *   ROW -->|"Clear"| CLEAR["app.crash.clear"] --> ROW
 *   CLEAR -.->|"refused"| WARN["Couldn't clear the crash reports"]
 * ```
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import type { CrashLogSource, CrashWords } from "./crashFacts.ts";
import { isCoreFailure, useCrashLog } from "./crashLogFacts.ts";

/**
 * What the Crash reports row is given.
 */
export interface CrashReportsProps {
  readonly log: CrashLogSource;
  readonly words: CrashWords;
}

/**
 * Where a Clear stands: not pressed, clearing, cleared, or refused.
 */
type ClearState = "idle" | "clearing" | "cleared" | "failed";

/**
 * The Crash reports row: the count, Clear, and what Clear did.
 */
export function CrashReports(props: CrashReportsProps): ReactNode {
  const { say } = props.words;
  const [log, setLog] = useCrashLog(props.log);
  const [state, setState] = useState<ClearState>("idle");
  const total = log?.total ?? 0;
  const clear = async () => {
    const clearing = props.log.clear;
    if (clearing === undefined) return;
    setState("clearing");
    try {
      setLog(await clearing());
      setState("cleared");
    } catch (error) {
      // The core refused: the reports stay, and the row says Clear did not happen. Any other
      // failure says the same, since a crash screen must keep working, and goes to the watchdog.
      if (!isCoreFailure(error)) reportError(error);
      setState("failed");
    }
  };
  return (
    <div className="flex flex-col gap-[var(--space-2)]">
      <Nui.PropertyRow label={say("crash.reports")} hint={say("crash.reportsHint")}>
        <span className="flex items-center gap-[var(--space-3)]">
          <span className="text-body text-foreground">
            {log === undefined ? "" : say("crash.reportsCount", { count: total })}
          </span>
          {props.log.clear === undefined ? null : (
            <Nui.Button
              variant="outline"
              size="sm"
              disabled={total === 0}
              loading={state === "clearing"}
              onClick={() => void clear()}
            >
              {say("crash.reportsClear")}
            </Nui.Button>
          )}
        </span>
      </Nui.PropertyRow>
      <p role="status" className="sr-only">
        {state === "cleared" ? say("crash.reportsCleared") : ""}
      </p>
      {state === "failed"
        ? <Nui.Notice tone="warning" title={say("crash.reportsClearFailed")} />
        : null}
    </div>
  );
}
