/**
 * @module
 * The crash screen (#1282, design in #1275): shown when the person has to act, today
 * when the core cannot be reached at all (#1191, #1221). The Clover mark rolls in once (still
 * under reduced motion), then the page title "Notorious crashed", a line offering "tell us on
 * GitHub", the done checklist (each check only when true), and Details then Reload, the primary
 * on the right (#1281). When the crash keeps repeating, the outlined "This keeps happening" card
 * under the checklist takes the line's place. The window's minimal title bar is the app's own
 * (`titleBar.tsx`), drawn above this screen.
 *
 * Given the crash log (#1272), the screen reads it: once it holds this crash, the checks "The
 * crash was handled" and "A report is on this computer" are drawn, the repeat card counts from
 * it, and Details shows its entries.
 *
 * The screen and its Details are carried by the page's second script (`screenParts.ts`, the
 * ADR-0167 addendum of #1282), so the first script does not carry them; the page draws them
 * through `crashParts.tsx`, which hands them the words they say (`CrashWords`).
 *
 * ```mermaid
 * flowchart TD
 *   FAIL["the core cannot be reached"] --> SCREEN["CrashScreen"]
 *   SCREEN -->|"Reload"| RELOAD["the page reloads and follows the app topic again"]
 *   SCREEN -->|"Details"| DETAILS["CrashDetails"]
 *   SCREEN -->|"tell us on GitHub"| LINK["app.link.open: issues/new, the version only"]
 * ```
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { DURATION, EASING, motionPolicy } from "@notorious/ui/motion";
import type { Translate } from "./language.ts";
import type { ClipboardWriter, CopyOutcome } from "./clipboardText.ts";
import {
  type CrashDone,
  type CrashFacts,
  type CrashLogSource,
  type CrashWords,
  keepsHappening,
} from "./crashFacts.ts";
import { entryFacts, useCrashLog } from "./crashLogFacts.ts";
import {
  CrashDetails,
  type LinkOpener,
  openIssue,
  RepeatCard,
  trackUnopened,
} from "./crashDetails.tsx";
import { CrashLinkNotice } from "./crashLinkNotice.tsx";

/**
 * What the crash screen is given.
 */
export interface CrashScreenProps {
  readonly facts: CrashFacts;
  readonly words: CrashWords;
  /**
   * What already went right; a check is drawn only when true, and the card only with one.
   */
  readonly done?: CrashDone | undefined;
  /**
   * The crash log; once it holds the crash, its checks, its counts and its entries are shown.
   */
  readonly log?: CrashLogSource | undefined;
  readonly onReload: () => void;
  readonly openLink?: LinkOpener | undefined;
  readonly clipboard?: ClipboardWriter | undefined;
  /**
   * Details open from the start, folded or with its technical details open, for stories.
   */
  readonly details?: "folded" | "open" | undefined;
  readonly outcome?: CopyOutcome | undefined;
  /**
   * An address that was not opened, shown to copy from the start, for stories.
   */
  readonly unopened?: string | undefined;
}

/**
 * The mark's roll in from the start side: a turn and a small overshoot, then still.
 */
const ROLL: Keyframe[] = [
  { transform: "translateX(-160px) rotate(-360deg)", opacity: 0 },
  { opacity: 1, offset: 0.2 },
  { transform: "translateX(4px) rotate(6deg)", offset: 0.8 },
  { transform: "none", opacity: 1 },
];

/**
 * The Clover mark at 48 in its signal tone, rolling in once unless motion is reduced.
 */
function RollingMark(): ReactNode {
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (motionPolicy.reduced()) return;
    mark.current?.animate?.(ROLL, {
      duration: DURATION["duration-roll"],
      easing: EASING["ease-out-strong"],
    });
  }, []);
  return (
    <span ref={mark} className="inline-flex">
      <Nui.AppMark size={48} tone="signal" aria-hidden="true" />
    </span>
  );
}

/**
 * The done checklist: each true check with its two lines, in a card.
 */
function DoneList(props: { readonly done: CrashDone; readonly say: Translate }): ReactNode {
  const { say } = props;
  const rows = ([
    [props.done.saved, "crash.saved", "crash.savedDetail"],
    [props.done.handled, "crash.handled", "crash.handledDetail"],
    [props.done.report, "crash.report", "crash.reportDetail"],
  ] as const).filter(([shown]) => shown === true);
  if (rows.length === 0) return null;
  return (
    // The kit's Surface keeps its own margin, so the gap above it is its wrapper's.
    <div className="mt-[var(--space-8)] min-w-[var(--measure-width)]">
      <Nui.Surface variant="card" padding="5">
        <ul
          className="m-0 flex list-none flex-col gap-[var(--space-4)] p-0"
          aria-label={say("crash.done")}
        >
          {rows.map(([, title, detail]) => (
            <li key={title} className="flex items-start gap-[var(--space-3)] text-start">
              <span className="flex h-[calc(var(--space-unit)*6)] items-center text-tone-green-fg">
                <Nui.Icon name="circle-check" size="md" />
              </span>
              <span className="flex flex-col">
                <span className="text-body-medium text-foreground">{say(title)}</span>
                <span className="text-small text-muted-foreground">{say(detail)}</span>
              </span>
            </li>
          ))}
        </ul>
      </Nui.Surface>
    </div>
  );
}

/**
 * "If this keeps happening, tell us on GitHub.", the link inline where the language puts it.
 */
function TellUsLine(props: { readonly onTell: () => void; readonly say: Translate }): ReactNode {
  const { say } = props;
  // The link's place in the sentence, marked with a character no translation writes.
  const [before, after = ""] = say("crash.keepsHappening", { link: "" }).split("");
  return (
    <p className="mt-[var(--space-2)] mb-0 text-body text-muted-foreground">
      {before}
      {/* The link reads in the sentence's own type, not the button's label type. */}
      <Nui.Button
        variant="link"
        className="align-baseline"
        style={{ font: "inherit" }}
        onClick={props.onTell}
      >
        {say("crash.tellUsLink")}
      </Nui.Button>
      {after}
    </p>
  );
}

/**
 * The crash screen: the mark, the title, the line or the repeat card, the checklist, Details and
 * Reload, and Details' dialog while open.
 */
export function CrashScreen(props: CrashScreenProps): ReactNode {
  const { say } = props.words;
  const [details, setDetails] = useState(props.details ?? null);
  const [log] = useCrashLog(props.log);
  const newest = log?.entries[0];
  // The newest entry is this crash, which the log now holds: it was handled and reported.
  const facts = newest === undefined ? props.facts : entryFacts(newest);
  const done: CrashDone = newest === undefined
    ? props.done ?? {}
    : { ...props.done, handled: true, report: true };
  const repeats = keepsHappening(facts.often) !== null;
  // A press on "Tell us on GitHub" the system could not open leaves its address to copy, never a
  // press that did nothing (ADR-0676).
  const [unopened, setUnopened] = useState(props.unopened ?? null);
  const openLink = trackUnopened(props.openLink, setUnopened);
  return (
    <main className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-auto p-[var(--space-6)] text-center">
      <RollingMark />
      <h1 className="mt-[var(--space-6)] mb-0 text-title-lg text-foreground">
        {say("crash.title")}
      </h1>
      {repeats
        ? null
        : <TellUsLine say={say} onTell={() => openIssue(openLink, facts.version, say)} />}
      <DoneList done={done} say={say} />
      <div className="min-w-[var(--measure-width)]">
        <RepeatCard
          often={facts.often}
          version={facts.version}
          openLink={openLink}
          say={say}
        />
      </div>
      {unopened === null
        ? null
        : <CrashLinkNotice address={unopened} say={say} clipboard={props.clipboard} />}
      <div className="mt-[var(--space-8)] flex gap-[var(--space-2)]">
        <Nui.Button variant="ghost" onClick={() => setDetails("folded")}>
          {say("crash.details")}
        </Nui.Button>
        <Nui.Button onClick={props.onReload}>{say("crash.reload")}</Nui.Button>
      </div>
      {details === null ? null : (
        <CrashDetails
          facts={facts}
          log={props.log}
          words={props.words}
          onClose={() => setDetails(null)}
          openLink={openLink}
          clipboard={props.clipboard}
          technicalOpen={details === "open"}
          outcome={props.outcome}
        />
      )}
    </main>
  );
}
