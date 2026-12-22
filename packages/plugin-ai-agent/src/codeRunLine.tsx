/**
 * @module
 * The quiet progress line of a Code Mode run under way (#3561, child of #3426): "Rae is running a
 * script", then how many lines it has written and the last of them, in the chat's log while the run
 * goes, and gone when it ends, is stopped, or its agent disconnects (the core's feed takes the run
 * out, and so does this row). The sentence that names the run is a status line that is said once
 * when the row appears; the count and the last line change as the script writes and sit in a part
 * that is never announced, so a script that prints a thousand lines is not read out a thousand
 * times. The last line is text from a script: it is drawn as text, cut to two lines, never read as
 * markup. Words come from the plugin's message catalog.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "./aiAgentWords.ts";

/**
 * The most progress lines the log shows at once; the newest runs win.
 */
export const MAX_CODE_RUN_LINES = 3;

/**
 * What the line shows of a run: the part of the core's `codeModeRuns` entry it reads.
 */
export interface CodeRunView {
  readonly id: number;
  readonly agent: string;
  readonly phase: string;
  readonly lines: number;
  readonly lastLine: string;
}

/**
 * The runs the log shows a line for: those still running, the newest MAX_CODE_RUN_LINES, oldest
 * first. A snapshot without the feed, or with no run going, shows none.
 */
export function runningRuns(runs: readonly CodeRunView[] | undefined): readonly CodeRunView[] {
  return (runs ?? []).filter((run) => run.phase === "running").slice(-MAX_CODE_RUN_LINES);
}

/**
 * The classes of the count and the last line: `text-small`, `muted-foreground`, the last line on
 * two lines at most with long words broken.
 */
const DETAIL_CLASSES = "block text-[length:var(--text-small-size)] " +
  "leading-[var(--text-small-line)] text-muted-foreground";
const LAST_LINE_CLASSES = "line-clamp-2 [overflow-wrap:anywhere] [font-family:var(--font-mono)]";

/**
 * The progress line of one run.
 */
export function CodeRunLine(props: { readonly run: CodeRunView }): ReactNode {
  const translate = useTranslate();
  const { run } = props;
  return (
    <div data-chat-line="code-run" data-chat-working="">
      <Nui.ChatMessage role="system" tone="working">
        {translate("agentChat.codeRun.running", { agent: run.agent })}
        <span aria-live="off" className={DETAIL_CLASSES}>
          <span data-code-run-count="">
            {translate("agentChat.codeRun.lines", { count: run.lines })}
          </span>
          {run.lastLine === ""
            ? null
            : <span data-code-run-last="" className={LAST_LINE_CLASSES}>{run.lastLine}</span>}
        </span>
      </Nui.ChatMessage>
    </div>
  );
}
