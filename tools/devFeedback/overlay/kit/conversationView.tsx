/**
 * @module
 * The conversation of one thread, drawn with the kit (ADR-0618): the owner's words under "You", every
 * run of Claude's words and tool calls under "Claude", the lines the loop writes about the thread,
 * and the closing summary of a fix with its files and checks. A tool call is one row with its state,
 * name, target and time that opens to what it returned (a change, a command's output, a search).
 * Every word from the store is drawn as text in an element this file names.
 */
import { type ReactNode, useEffect, useState } from "react";
import { elapsedWords, type StepLine } from "../../steps.ts";
import {
  type ClaudePart,
  type ConversationBlock,
  elapsedClock,
  type FixNote,
  stepTally,
} from "./conversation.ts";
import { clockTime } from "./inboxModel.ts";
import { Nui } from "./kitInstance.ts";
import { useNow, Words } from "./primitives.tsx";

/**
 * The most lines of a tool's response shown before "Show more". A failed step shows all of it.
 */
const OUTPUT_LINES = 8;

/**
 * The words a screen reader gets for a step's state.
 */
const STEP_STATE_WORDS = {
  running: "Running",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
} as const;

/**
 * The mark of a step's state: Claude's working mark while it runs, a check, a warning or a stop.
 */
function StepMark(props: { readonly state: StepLine["state"] }): ReactNode {
  if (props.state === "running") return <Nui.WorkingIcon size="sm" label="Running" />;
  const look = props.state === "done"
    ? { icon: "check", tone: "done" }
    : props.state === "failed"
    ? { icon: "triangle-alert", tone: "failed" }
    : { icon: "square", tone: "stopped" };
  return (
    <span
      className="step-mark"
      data-tone={look.tone}
      role="img"
      aria-label={STEP_STATE_WORDS[props.state]}
    >
      <Nui.Icon name={look.icon} size="sm" />
    </span>
  );
}

/**
 * A change as lines, each marked added or removed, so the colors come from tone tokens.
 */
function Diff(props: { readonly diff: string }): ReactNode {
  return (
    <pre className="diff" aria-label="Change">
      {props.diff.split("\n").map((line, index) => (
        <span
          key={index}
          className="diff-line"
          data-kind={line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "context"}
        >
          {line}
          {"\n"}
        </span>
      ))}
    </pre>
  );
}

/**
 * A tool's response as text, cut to a few lines with a button that shows the rest. A failed step is
 * never cut, so a failure is never hidden.
 */
function Output(props: { readonly step: StepLine; readonly output: string }): ReactNode {
  const [all, setAll] = useState(false);
  const lines = props.output.split("\n");
  const failed = props.step.state === "failed";
  const cut = !failed && !all && lines.length > OUTPUT_LINES;
  return (
    <div className="output">
      <pre className="output-text" data-failed={failed ? "true" : "false"} aria-label="Response">
        {(cut ? lines.slice(0, OUTPUT_LINES) : lines).join("\n")}
      </pre>
      {cut
        ? (
          <Nui.Button variant="ghost" size="sm" onClick={() => setAll(true)}>
            {`Show ${lines.length - OUTPUT_LINES} more lines`}
          </Nui.Button>
        )
        : null}
      {props.step.cut !== undefined && props.step.cut > 0
        ? <p className="output-cut">{`${props.step.cut} more characters were not kept`}</p>
        : null}
    </div>
  );
}

/**
 * One tool call as a row. A call with a change or a response opens to it; a change starts open, and so
 * does a failure. A running call counts its own time.
 */
function StepRow(props: { readonly step: StepLine; readonly at: string }): ReactNode {
  const { step } = props;
  const detail = step.diff !== undefined || step.output !== undefined;
  const wantsOpen = step.diff !== undefined || step.state === "failed";
  const [open, setOpen] = useState(wantsOpen);
  // A step that fails or gains its change while it is watched opens at that moment.
  useEffect(() => {
    if (wantsOpen) setOpen(true);
  }, [wantsOpen]);
  const running = step.state === "running";
  const now = useNow(running);
  const started = Date.parse(props.at);
  const time = step.ms !== undefined
    ? elapsedWords(step.ms)
    : running && !Number.isNaN(started)
    ? elapsedClock(now - started)
    : "";
  const head = (
    <>
      <StepMark state={step.state} />
      <span className="step-tool">{step.tool}</span>
      <span className="step-target" title={step.label}>{step.target ?? step.label}</span>
      {time === "" ? null : <span className="step-time">{time}</span>}
      {detail ? <Nui.Icon name={open ? "chevron-down" : "chevron-right"} size="xs" /> : null}
    </>
  );
  return (
    <div className="step" data-state={step.state}>
      {detail
        ? (
          <button
            type="button"
            className="step-head"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {head}
          </button>
        )
        : <div className="step-head">{head}</div>}
      {detail && open
        ? (
          <div className="step-body">
            {step.diff === undefined ? null : <Diff diff={step.diff} />}
            {step.output === undefined ? null : <Output step={step} output={step.output} />}
          </div>
        )
        : null}
    </div>
  );
}

/**
 * Consecutive tool calls of one run, folded under one line once a run is long and finished.
 */
function StepGroup(
  props: { readonly parts: readonly Extract<ClaudePart, { type: "step" }>[] },
): ReactNode {
  const tally = stepTally(props.parts);
  const long = tally.total > 4 && tally.running === 0;
  const [folded, setFolded] = useState(long);
  if (!long) {
    return (
      <>{props.parts.map((part) => <StepRow key={part.key} step={part.step} at={part.at} />)}</>
    );
  }
  const words = `${tally.total} steps${tally.failed > 0 ? `, ${tally.failed} failed` : ""}`;
  return (
    <div className="step-group">
      <button
        type="button"
        className="step-head"
        aria-expanded={!folded}
        onClick={() => setFolded(!folded)}
      >
        <Nui.Icon name="list-checks" size="sm" />
        <span className="step-tool">{words}</span>
        <Nui.Icon name={folded ? "chevron-right" : "chevron-down"} size="xs" />
      </button>
      {folded
        ? null
        : props.parts.map((part) => <StepRow key={part.key} step={part.step} at={part.at} />)}
    </div>
  );
}

/**
 * What a Claude message holds, in order, with runs of tool calls grouped.
 */
function ClaudeParts(props: { readonly parts: readonly ClaudePart[] }): ReactNode {
  const out: ReactNode[] = [];
  let run: Extract<ClaudePart, { type: "step" }>[] = [];
  const flush = (): void => {
    if (run.length > 0) out.push(<StepGroup key={`group:${run[0]?.key ?? ""}`} parts={run} />);
    run = [];
  };
  for (const part of props.parts) {
    if (part.type === "step") {
      run.push(part);
      continue;
    }
    flush();
    out.push(
      part.type === "said"
        ? <Words key={part.key} text={part.text} />
        : <p className="status-line" key={part.key}>{part.text}</p>,
    );
  }
  flush();
  return <>{out}</>;
}

/**
 * The check names with their results as badges: "format passed" in success, "lint failed" in danger.
 */
function Checks(props: { readonly checks: string }): ReactNode {
  return (
    <div className="checks" role="group" aria-label="Checks">
      {props.checks.split(",").map((raw) => {
        const check = raw.trim();
        const failed = /\bfailed$/.test(check);
        return (
          <Nui.Badge key={check} tone={failed ? "danger" : "success"} dot size="sm">
            {check}
          </Nui.Badge>
        );
      })}
    </div>
  );
}

/**
 * The closing summary of a fix: what changed in plain words, the files and the checks.
 */
function Summary(props: { readonly note: FixNote; readonly at: string }): ReactNode {
  const { note } = props;
  return (
    <section className="summary" aria-label="What changed">
      <header className="summary-head">
        <Nui.Icon name="circle-check" size="md" />
        <h3 className="summary-title">Fixed</h3>
        <time className="summary-time">{clockTime(props.at)}</time>
      </header>
      {note.paragraphs.map((paragraph, index) => <Words key={index} text={paragraph} />)}
      {note.files.length === 0
        ? (note.noChange ? <p className="status-line">No files changed.</p> : null)
        : (
          <ul className="files" aria-label="Files touched">
            {note.files.map((file) => (
              <li key={file}>
                <Nui.Icon name="file-text" size="xs" />
                <code>{file}</code>
              </li>
            ))}
            {note.moreFiles > 0
              ? <li className="files-more">{`and ${note.moreFiles} more`}</li>
              : null}
          </ul>
        )}
      {note.checks === null ? null : <Checks checks={note.checks} />}
    </section>
  );
}

/**
 * One block of the conversation.
 */
function Block(props: { readonly block: ConversationBlock }): ReactNode {
  const { block } = props;
  if (block.type === "you") {
    return (
      <Nui.ChatMessage role="user" author="You" time={clockTime(block.at)}>
        <span className="you-words">{block.text}</span>
      </Nui.ChatMessage>
    );
  }
  if (block.type === "claude") {
    return (
      <Nui.ChatMessage role="assistant" author="Claude" time={clockTime(block.at)}>
        <ClaudeParts parts={block.parts} />
      </Nui.ChatMessage>
    );
  }
  if (block.type === "summary") return <Summary note={block} at={block.at} />;
  return (
    <Nui.ChatMessage role="system" tone={block.tone === "warning" ? "warning" : "neutral"}>
      {block.text}
    </Nui.ChatMessage>
  );
}

/**
 * The blocks of a thread, in order, as a log a screen reader can read.
 */
export function Conversation(props: { readonly blocks: readonly ConversationBlock[] }): ReactNode {
  return (
    <div className="conversation">
      {props.blocks.map((block) => (
        <div className="block" data-kind={block.type} key={block.key}>
          <Block block={block} />
        </div>
      ))}
    </div>
  );
}
