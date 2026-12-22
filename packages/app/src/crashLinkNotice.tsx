/**
 * @module
 * What the crash screen shows when "Tell us on GitHub" could not open the browser (ADR-0676): the
 * address in plain, selectable text and a button that copies it, so the person can still report
 * the crash. The crash screen lives in the page's second script, so its words are handed in.
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import type { Translate } from "./language.ts";
import {
  type ClipboardWriter,
  type CopyOutcome,
  copyText,
  pageClipboard,
} from "./clipboardText.ts";

/**
 * What the notice is given.
 */
export interface CrashLinkNoticeProps {
  /**
   * The address that was not opened.
   */
  readonly address: string;
  readonly say: Translate;
  readonly clipboard?: ClipboardWriter | undefined;
  /**
   * The copy outcome to start from, for stories and tests.
   */
  readonly outcome?: CopyOutcome | undefined;
}

/**
 * The warning notice with the address and Copy address; a refused copy says to select the address
 * instead.
 */
export function CrashLinkNotice(props: CrashLinkNoticeProps): ReactNode {
  const { say, address } = props;
  const [outcome, setOutcome] = useState<CopyOutcome>(props.outcome ?? "idle");
  const copy = async () => setOutcome(await copyText(props.clipboard ?? pageClipboard(), address));
  return (
    <div className="mt-[var(--space-4)] min-w-[var(--measure-width)] text-start">
      <Nui.Notice tone="warning" title={say("crash.linkUnopened")}>
        <pre className="mt-[var(--space-2)] mb-[var(--space-3)] rounded-lg bg-muted p-[var(--space-3)] text-mono-small text-muted-foreground whitespace-pre-wrap wrap-anywhere select-text">
          {address}
        </pre>
        <Nui.Button variant="outline" size="sm" onClick={() => void copy()}>
          {say(outcome === "copied" ? "crash.copied" : "crash.linkCopy")}
        </Nui.Button>
        {outcome === "failed"
          ? (
            <p className="mt-[var(--space-2)] mb-0 text-small text-muted-foreground">
              {say("crash.linkCopyFailed")}
            </p>
          )
          : null}
      </Nui.Notice>
      {/* The button's Copied shows it; this says it aloud, since a label change is not read. */}
      <p role="status" className="sr-only">
        {outcome === "copied" ? say("crash.copiedAloud") : ""}
      </p>
    </div>
  );
}
