/**
 * @module
 * Details after a crash (#1282): the kit's Dialog "What happened", saying it was saved on this
 * computer only, the rows What stopped, How often, When and Version (each only with data), the
 * outlined "This keeps happening" card when the crash repeats, and the technical details folded
 * under a divider. Close and Copy report sit at the end, the primary on the right (#1281). Copy
 * report copies everything as text and reads Copied only once the clipboard took it (#1198).
 * Given the crash log (#1272), it shows the entries since the last seen, the newest first, with
 * "1 of 3" and Previous and Next when there are several; until the log answers, or when it
 * holds none, it shows the facts it was given.
 *
 * It is carried by the page's second script with the crash screen (`screenParts.ts`, the
 * ADR-0167 addendum of #1282), so it imports nothing from the app but pure helpers, and is handed
 * the words it says (`CrashWords`).
 *
 * ```mermaid
 * flowchart TD
 *   LOG["crash log: entries since last seen"] -->|"entryFacts"| FACTS
 *   LOG --> PAGER["1 of 3, Previous and Next"]
 *   FACTS["CrashFacts"] --> ROWS["PropertyRows with data"]
 *   FACTS --> CARD["RepeatCard: 2 today or 3 in 7 days"]
 *   FACTS --> TECH["Technical details, folded"]
 *   CARD -->|"Tell us on GitHub"| LINK["app.link.open: issues/new, the version only"]
 *   COPY["Copy report"] --> CLIP["copyText"] -->|"copied"| COPIED["Copied, said aloud"]
 *   CLIP -->|"failed"| WARN["Couldn't copy the report"]
 * ```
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
import { entryFacts, isCoreFailure, useCrashLog } from "./crashLogFacts.ts";
import {
  type CrashFacts,
  type CrashLogSource,
  type CrashOften,
  crashReportText,
  crashRows,
  type CrashWords,
  issueAddress,
  keepsHappening,
  technicalText,
} from "./crashFacts.ts";

/**
 * Opens a web address in the browser (`app.link.open`); a refusal is ignored here, and a throw
 * goes to the page's watchdog. The crash screen wraps its opener with `trackUnopened`, so an
 * address that was not opened is shown to copy (ADR-0676).
 */
export type LinkOpener = (address: string) => unknown;

/**
 * True when the core's answer to `app.link.open` says the system did not open the address.
 */
function isUnopenedAnswer(answer: unknown): boolean {
  return typeof answer === "object" && answer !== null && Reflect.get(answer, "shown") === false;
}

/**
 * `open`, told when an address was not opened (ADR-0676): the system declined it, or the core
 * refused or did not answer. `unopened` hears the address, so the screen can show it to copy
 * instead of ending a press in silence; any failure that is not the core's own is thrown on, to
 * `openIssue`'s watchdog. Absent where there is no opener.
 */
export function trackUnopened(
  open: LinkOpener | undefined,
  unopened: (address: string) => void,
): LinkOpener | undefined {
  if (open === undefined) return undefined;
  return (address) =>
    Promise.resolve(open(address)).then(
      (answer) => {
        if (isUnopenedAnswer(answer)) unopened(address);
        return answer;
      },
      (error: unknown) => {
        if (!isCoreFailure(error)) throw error;
        unopened(address);
      },
    );
}

/**
 * Opens a new issue for `version` through `open`, never throwing.
 */
export function openIssue(open: LinkOpener | undefined, version: string, say: Translate): void {
  try {
    // A core that refuses leaves the link on screen; any other failure goes to the watchdog.
    Promise.resolve(open?.(issueAddress(version, say))).catch((error: unknown) => {
      if (!isCoreFailure(error)) reportError(error);
    });
  } catch (error) {
    // The opener threw at once, a failure of the page's own: the link stays on screen to press
    // again, and the watchdog hears it.
    reportError(error);
  }
}

/**
 * What the repeat card is given.
 */
interface RepeatCardProps {
  readonly often?: CrashOften | undefined;
  readonly version: string;
  readonly openLink?: LinkOpener | undefined;
  readonly say: Translate;
}

/**
 * The outlined card when the crash keeps repeating, with "Tell us on GitHub"; nothing otherwise.
 */
export function RepeatCard(props: RepeatCardProps): ReactNode {
  const { say } = props;
  const repeat = keepsHappening(props.often);
  if (repeat === null) return null;
  const line = repeat.span === "today" ? "crash.repeatToday" : "crash.repeatWeek";
  return (
    // The kit's Surface keeps its own margin, so the gap above it is its wrapper's.
    <div className="mt-[var(--space-5)]">
      <Nui.Surface variant="outline" padding="4">
        <div className="flex items-center gap-[var(--space-3)]">
          <span className="flex text-tone-amber-fg">
            <Nui.Icon name="flag" size="md" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col text-start">
            <span className="text-body-medium text-foreground">{say("crash.repeatTitle")}</span>
            <span className="text-small text-muted-foreground">
              {say(line, { count: repeat.count })}
            </span>
          </span>
          <Nui.Button
            variant="outline"
            size="sm"
            iconRight="external-link"
            onClick={() => openIssue(props.openLink, props.version, say)}
          >
            {say("crash.tellUs")}
          </Nui.Button>
        </div>
      </Nui.Surface>
    </div>
  );
}

/**
 * What Details is given.
 */
export interface CrashDetailsProps {
  /**
   * What is known without the crash log, shown until it answers and when it holds nothing.
   */
  readonly facts: CrashFacts;
  /**
   * The crash log, whose entries since the last seen are shown instead (#1272).
   */
  readonly log?: CrashLogSource | undefined;
  readonly words: CrashWords;
  readonly onClose: () => void;
  readonly openLink?: LinkOpener | undefined;
  /**
   * Where Copy report goes; the page's clipboard by default.
   */
  readonly clipboard?: ClipboardWriter | undefined;
  /**
   * Whether the technical details start open, for stories and tests; folded by default.
   */
  readonly technicalOpen?: boolean | undefined;
  /**
   * The copy outcome to start from, for stories and tests.
   */
  readonly outcome?: CopyOutcome | undefined;
}

/**
 * The technical details, folded under a divider, or nothing when there are none.
 */
function Technical(
  props: { readonly text: string; readonly open: boolean; readonly say: Translate },
): ReactNode {
  if (props.text === "") return null;
  return (
    <details
      className="mt-[var(--space-5)] border-t border-border pt-[var(--space-4)]"
      open={props.open}
    >
      <summary className="cursor-pointer text-label text-foreground">
        {props.say("crash.technical")}
      </summary>
      <pre className="mt-[var(--space-3)] mb-0 rounded-lg bg-muted p-[var(--space-3)] text-mono-small text-muted-foreground whitespace-pre-wrap wrap-anywhere select-text">
        {props.text}
      </pre>
    </details>
  );
}

/**
 * "1 of 3" with Previous and Next, when the log holds more than one entry since the last seen;
 * nothing for one or none.
 */
export function Pager(
  props: {
    readonly index: number;
    readonly count: number;
    readonly onMove: (index: number) => void;
    readonly say: Translate;
  },
): ReactNode {
  const { index, count, say } = props;
  if (count < 2) return null;
  return (
    <div className="mb-[var(--space-2)] flex items-center justify-end gap-[var(--space-1)]">
      <span className="me-[var(--space-2)] text-small text-muted-foreground" aria-live="polite">
        {say("crash.position", { index: index + 1, count })}
      </span>
      <Nui.Button
        variant="ghost"
        size="icon-sm"
        icon="chevron-left"
        label={say("crash.previous")}
        disabled={index === 0}
        onClick={() => props.onMove(Math.max(0, index - 1))}
      />
      <Nui.Button
        variant="ghost"
        size="icon-sm"
        icon="chevron-right"
        label={say("crash.next")}
        disabled={index >= count - 1}
        onClick={() => props.onMove(Math.min(count - 1, index + 1))}
      />
    </div>
  );
}

/**
 * The facts shown: the log's entry at `index` when the log holds entries, the given facts
 * otherwise.
 */
function useShownFacts(props: CrashDetailsProps, index: number): {
  readonly facts: CrashFacts;
  readonly count: number;
} {
  const [log] = useCrashLog(props.log);
  const entries = log?.entries ?? [];
  const entry = entries[Math.min(index, entries.length - 1)];
  return { facts: entry === undefined ? props.facts : entryFacts(entry), count: entries.length };
}

/**
 * Details: the rows, the repeat card, the technical details, and Close then Copy report.
 */
export function CrashDetails(props: CrashDetailsProps): ReactNode {
  const { words } = props;
  const { say } = words;
  const [index, setIndex] = useState(0);
  const { facts, count } = useShownFacts(props, index);
  const [outcome, setOutcome] = useState<CopyOutcome>(props.outcome ?? "idle");
  const copy = async () => {
    const report = crashReportText(facts, words);
    setOutcome(await copyText(props.clipboard ?? pageClipboard(), report));
  };
  return (
    <Nui.Dialog
      open
      size="md"
      title={say("crash.whatHappened")}
      description={say("crash.privacy")}
      closeLabel={say("crash.close")}
      onClose={props.onClose}
      // Close, then Copy report on the right (#1281); each names its variant, so the order is
      // the one written here and focus arrives on Close, the first action.
      actions={[
        { label: say("crash.close"), value: "close", variant: "outline" },
        {
          label: say(outcome === "copied" ? "crash.copied" : "crash.copyReport"),
          value: "copy",
          variant: "default",
        },
      ]}
      onAction={(value) => {
        if (value === "copy") void copy();
        else props.onClose();
      }}
    >
      <Pager
        index={index}
        count={count}
        say={say}
        onMove={(next) => {
          setIndex(next);
          setOutcome("idle");
        }}
      />
      <div className="flex flex-col">
        {crashRows(facts, words).map(([label, value]) => (
          <Nui.PropertyRow key={label} label={label} value={value} />
        ))}
      </div>
      <RepeatCard often={facts.often} version={facts.version} openLink={props.openLink} say={say} />
      <Technical text={technicalText(facts)} open={props.technicalOpen === true} say={say} />
      {/* The button's Copied shows it; this says it aloud, since a label change is not read. */}
      <p role="status" className="sr-only">
        {outcome === "copied" ? say("crash.copiedAloud") : ""}
      </p>
      {outcome === "failed"
        ? (
          <Nui.Notice tone="warning" title={say("crash.copyFailed")}>
            {say("crash.copyFailedHint")}
          </Nui.Notice>
        )
        : null}
    </Nui.Dialog>
  );
}
