/**
 * @module
 * The conversation in the chat (agent chat step 6, section 5.8): the transcript's lines, oldest
 * first, aligned to the foot while short (the area around it ends at its foot and the log takes only
 * the room its lines need), scrolling itself and taking the keyboard to scroll when it is longer,
 * drawn only for the rows on screen (`VirtualRows`) and following the newest line while the reader
 * is at the end, with the thinking line last while a
 * turn runs. The log is a live region that says a reply is done, never the reply itself, so a
 * screen reader is not read a long answer unasked.
 */
import type { ReactNode } from "react";
import { useAppStore, VirtualRows } from "@notorious/app/plugin";
import { useTranslate } from "./aiAgentWords.ts";
import { AgentReply, CutNote, LiveTurnLine, SystemLine, TurnSummaryRow } from "./agentMessage.tsx";
import type { LiveStore } from "./chatLive.ts";
import type { ChatLine, ChatSession } from "./chatSession.ts";
import { failureSentence } from "./chatErrors.ts";
import { CodeRunLine, type CodeRunView, runningRuns } from "./codeRunLine.tsx";
import { PersonMessage } from "./personMessage.tsx";

/**
 * A row of the log: a line of the transcript, the thinking line of the running turn, or the
 * progress line of a Code Mode run under way (#3561).
 */
type LogRow = ChatLine | {
  readonly kind: "thinking";
  readonly id: number;
  readonly model: string;
} | {
  readonly kind: "codeRun";
  readonly id: number;
  readonly run: CodeRunView;
};

/**
 * The rows of a session: its lines, the thinking line while a turn runs, and a progress line for
 * each Code Mode run under way in `runs`, the core's feed, last.
 */
export function rowsOf(
  session: ChatSession,
  runs: readonly CodeRunView[] | undefined = undefined,
): readonly LogRow[] {
  const turn = session.turn;
  const progress = runningRuns(runs).map((run): LogRow => ({ kind: "codeRun", id: run.id, run }));
  return turn === null
    ? [...session.lines, ...progress]
    : [...session.lines, { kind: "thinking", id: turn.id, model: turn.model }, ...progress];
}

/**
 * A row's key: its id.
 */
function rowKey(row: LogRow): string {
  return `${row.kind}-${row.id}`;
}

/**
 * A row's height before it is measured: two lines of text and its gap.
 */
function rowHeight(): number {
  return 72;
}

/**
 * The conversation of `session`.
 */
export function MessageLog(
  props: { readonly session: ChatSession; readonly live: LiveStore },
): ReactNode {
  const translate = useTranslate();
  const runs = useAppStore((state) => state.app?.codeModeRuns);
  const rows = rowsOf(props.session, runs);
  // Continue is offered on the last line only, and not while a turn runs.
  const latest = props.session.turn === null ? props.session.lines.at(-1)?.id : undefined;
  return (
    <VirtualRows
      name="chat"
      className="min-h-0 shrink overflow-y-auto nui-focus-inside"
      own
      scrollable
      rows={rows}
      keyOf={rowKey}
      estimate={rowHeight}
      label={translate("agentChat.log")}
      follow
      keepPlace
      busy={props.session.turn !== null}
      gap={16}
      announce={(row) => {
        if (row.kind === "agent") {
          return row.cut === true
            ? `${translate("agentChat.replyDone")}. ${translate("agentChat.cut")}`
            : translate("agentChat.replyDone");
        }
        if (row.kind === "system") {
          return row.tone === "stopped"
            ? translate("agentChat.stopped")
            : failureSentence(row.code, row.model, translate);
        }
        return null;
      }}
      render={(row) => <Row row={row} live={props.live} latest={row.id === latest} />}
    />
  );
}

/**
 * One row of the log.
 */
function Row(
  props: { readonly row: LogRow; readonly live: LiveStore; readonly latest: boolean },
): ReactNode {
  const { row } = props;
  if (row.kind === "person") return <PersonMessage text={row.text} chips={row.chips} />;
  if (row.kind === "agent") {
    return (
      <div className="w-full min-w-0">
        <AgentReply
          text={row.text}
          model={row.model}
          steps={row.steps}
          approval={row.approval}
          board={row.turn?.board ?? row.steps[0]?.board}
        />
        {row.cut === true ? <CutNote canContinue={props.latest} /> : null}
        <TurnSummaryRow turn={row.turn} />
      </div>
    );
  }
  if (row.kind === "system") return <SystemLine line={row} />;
  if (row.kind === "codeRun") return <CodeRunLine run={row.run} />;
  return <LiveTurnLine live={props.live} model={row.model} turn={row.id} />;
}
