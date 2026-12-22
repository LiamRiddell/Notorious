/**
 * @module
 * The steps of a turn in the chat (agent chat step 9, docs/features/agent-chat.md section 5.11): one
 * row for each tool call, in the order the agent made them, in plain words. A running step breathes
 * its working mark and speaks in the present; a finished one shows a check and the past; a refused
 * one shows a warning and the one sentence it gave. While the turn runs the rows are open and
 * appear as they happen; when it ends the group folds into one line ("5 steps") that opens again
 * with Enter or a press. A row that touched blocks has Show, which runs `app.chat.step.show`;
 * hovering, focusing or pressing a row rings those blocks on the board. Names from a vault are drawn
 * as text. Every value is a kit token, every state is drawn, and nothing here moves a box under
 * the pointer: a row's height is the control's, so the group grows only at its end.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Open: the turn runs
 *   Open --> Folded: the turn ends
 *   Folded --> Open: Enter or a press
 *   Open --> Folded: Enter or a press
 *   state Open {
 *     [*] --> Working
 *     Working --> Done
 *     Working --> Refused
 *   }
 * ```
 */
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { animateSurface } from "@notorious/ui/motion";
import { type AiAgentTranslate, useTranslate } from "./aiAgentWords.ts";
import { stepKey, type StepLine } from "./chatSession.ts";
import type { ShowOutcome } from "./stepBoard.ts";
import { outlineStep } from "./stepBoard.ts";
import { canShow, type StepWords, stepWords } from "./stepPhrases.ts";

/**
 * What a row's Show runs: the step's id, answering what Show came to.
 */
export type ShowStep = (id: string) => Promise<ShowOutcome>;

/**
 * A row's classes: `control-sm` high, padded `space-3`, `space-2` between its parts, `text-small`,
 * filled `muted` on hover, while a key is inside it and while it is pressed.
 */
const ROW_CLASSES = "flex min-h-[var(--control-sm)] items-center gap-[var(--space-2)] " +
  "px-[var(--space-3)] text-[length:var(--text-small-size)] leading-[var(--text-small-line)] " +
  "text-foreground outline-none transition-[background-color] duration-[var(--duration-fast)] " +
  "ease-[var(--ease-standard)] hover:bg-muted focus-within:bg-muted active:bg-muted";

/**
 * The Show button's classes: `text-label`, underlined, in the kit's focus ring, the width of its
 * words and never shrinking so the phrase gives way to it.
 */
const SHOW_CLASSES = "shrink-0 cursor-pointer rounded-md border-0 bg-transparent " +
  "px-[var(--space-1)] text-[length:var(--text-label-size)] leading-[var(--text-label-line)] " +
  "font-[var(--text-label-weight)] text-foreground underline underline-offset-[var(--underline-offset)] " +
  "outline-none hover:text-foreground focus-visible:ring-[length:var(--focus-ring-width)] " +
  "focus-visible:ring-selection active:text-muted-foreground";

/**
 * The mark of a step: its working mark breathing, a check, or a warning.
 */
function StepMark(props: { readonly look: StepWords["look"] }): ReactNode {
  if (props.look === "working") return <Nui.WorkingIcon size="sm" label="" />;
  return (
    <span
      className={props.look === "warning" ? "text-warning" : "text-muted-foreground"}
      aria-hidden="true"
    >
      <Nui.Icon name={props.look === "warning" ? "triangle-alert" : "check"} size="sm" />
    </span>
  );
}

/**
 * What Show came to, for the row: every block gone, or the board not there. The row keeps the
 * keyboard when the button is swapped for these words.
 */
function isGone(outcome: ShowOutcome | null): boolean {
  return outcome === "removed" || outcome === "boardGone";
}

/**
 * Show on a row. When it finds every block removed or the board not there, its words take the
 * button's place in a live region that was already on the page, empty, so a screen reader hears
 * them, and `onOutcome` lets the row take the keyboard the button held.
 */
function ShowControl(
  props: {
    readonly step: StepLine;
    readonly phrase: string;
    readonly show: ShowStep;
    readonly translate: AiAgentTranslate;
    readonly onOutcome: (outcome: ShowOutcome) => void;
  },
): ReactNode {
  const { step, translate } = props;
  const [outcome, setOutcome] = useState<ShowOutcome | null>(null);
  const settle = (result: ShowOutcome): void => {
    setOutcome(result);
    props.onOutcome(result);
  };
  const press = (): void => {
    // A Show that fails reads as a board that is not available; the watchdog has the failure.
    props.show(stepKey(step)).then(settle, (error: unknown) => {
      reportError(error);
      settle("boardGone");
    });
  };
  return (
    <>
      <span
        role="status"
        className="shrink-0 text-[length:var(--text-caption-size)] text-muted-foreground empty:hidden"
      >
        {outcome === null || !isGone(outcome) ? "" : translate(
          outcome === "removed" ? "agentChat.step.removed" : "agentChat.step.boardGone",
        )}
      </span>
      {isGone(outcome) ? null : (
        <button
          type="button"
          data-step-show={step.id}
          className={SHOW_CLASSES}
          aria-label={translate("agentChat.step.showLabel", { phrase: props.phrase })}
          onClick={press}
        >
          {translate("agentChat.step.show")}
        </button>
      )}
    </>
  );
}

/**
 * Why a row rings its blocks: the pointer is over it, a key is inside it, a press is held on it, or
 * Show has just shown them. The ring goes only when none of them holds it.
 */
interface RingReasons {
  hover: boolean;
  focus: boolean;
  pressed: boolean;
  held: boolean;
}

/**
 * One row. It is drawn again only when its step changes, so a long turn costs one row a change.
 */
export const StepRow = memo(function StepRow(
  props: { readonly step: StepLine; readonly show: ShowStep },
): ReactNode {
  const translate = useTranslate();
  const { step } = props;
  const words = stepWords(step, translate);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current !== null) void animateSurface(box.current, "row.add");
  }, []);
  const showable = canShow(step);
  const reasons = useRef<RingReasons>({ hover: false, focus: false, pressed: false, held: false });
  const ringed = useRef(false);
  const latest = useRef(step);
  latest.current = step;
  // The ring is on while any reason holds it, so one reason ending never takes another's ring.
  const sync = (): void => {
    const now = showable && Object.values(reasons.current).some(Boolean);
    if (now === ringed.current) return;
    ringed.current = now;
    outlineStep(latest.current, now);
  };
  const because = (reason: keyof RingReasons, on: boolean) => (): void => {
    reasons.current[reason] = on;
    sync();
  };
  // A row that is gone from the screen while it rings its blocks must not leave the ring behind.
  useEffect(() => () => {
    if (ringed.current) outlineStep(latest.current, false);
  }, []);
  const outcome = (result: ShowOutcome): void => {
    if (result === "shown") {
      reasons.current.held = true;
      sync();
      return;
    }
    // The button that held the keyboard is gone: the row takes it, so focus never drops to the page.
    reasons.current = { hover: false, focus: false, pressed: false, held: false };
    sync();
    box.current?.focus();
  };
  return (
    <div
      ref={box}
      role="listitem"
      tabIndex={-1}
      data-step-row={step.id}
      data-state={step.state}
      data-look={words.look}
      className={ROW_CLASSES}
      onPointerEnter={because("hover", true)}
      onPointerLeave={() => {
        reasons.current.pressed = false;
        because("hover", false)();
      }}
      onPointerDown={because("pressed", true)}
      onFocus={because("focus", true)}
      onBlur={because("focus", false)}
    >
      <StepMark look={words.look} />
      <span className="min-w-0 flex-1 truncate" dir="auto">
        {words.text}
        {words.detail === ""
          ? null
          : (
            <span className="ms-[var(--space-2)] text-muted-foreground" dir="auto">
              {words.detail}
            </span>
          )}
      </span>
      {showable
        ? (
          <ShowControl
            step={step}
            phrase={words.text}
            show={props.show}
            translate={translate}
            onOutcome={outcome}
          />
        )
        : null}
    </div>
  );
});

/**
 * The folded line's classes: the group's own width, `control-sm` high, in the kit's focus ring.
 */
const FOLD_CLASSES = "flex min-h-[var(--control-sm)] w-full items-center gap-[var(--space-2)] " +
  "rounded-[var(--radius-island-item)] border-0 bg-transparent px-[var(--space-3)] text-start " +
  "text-[length:var(--text-small-size)] leading-[var(--text-small-line)] text-muted-foreground " +
  "cursor-pointer outline-none hover:bg-muted hover:text-foreground active:bg-muted " +
  "transition-[background-color,color] duration-[var(--duration-fast)] " +
  "ease-[var(--ease-standard)] focus-visible:ring-[length:var(--focus-ring-width)] " +
  "focus-visible:ring-selection";

/**
 * The group's card: the glass, a 1 px border and the island item's corners.
 */
const CARD_CLASSES = "overflow-hidden rounded-[var(--radius-island-item)] bg-card " +
  "border-[length:var(--stroke-hairline)] border-solid border-border py-[var(--space-1)]";

/**
 * Whether a group of `count` steps folds: while the turn runs it never does.
 */
function useFold(open: boolean): {
  readonly open: boolean;
  readonly rendered: boolean;
  readonly toggle: () => void;
  readonly body: React.RefObject<HTMLDivElement | null>;
} {
  const [wanted, setWanted] = useState(open);
  const [rendered, setRendered] = useState(open);
  const body = useRef<HTMLDivElement>(null);
  const wantedNow = useRef(open);
  // The turn ending folds the group by itself, with the same exit a press has.
  const close = useCallback(() => {
    wantedNow.current = false;
    setWanted(false);
    if (body.current === null) return setRendered(false);
    void animateSurface(body.current, "row.remove").then(() => {
      if (!wantedNow.current) setRendered(false);
    });
  }, []);
  const reopen = useCallback(() => {
    wantedNow.current = true;
    setRendered(true);
    setWanted(true);
  }, []);
  useEffect(() => {
    if (open === wantedNow.current) return;
    if (open) reopen();
    else close();
  }, [open, close, reopen]);
  return {
    open: wanted,
    rendered,
    toggle: () => (wantedNow.current ? close() : reopen()),
    body,
  };
}

/**
 * The steps of a turn. `open` is true while the turn runs; the group folds when it turns false and
 * a press or Enter on its line opens or folds it by hand. It is drawn again only when its steps
 * change, so the words streaming beside it cost it nothing.
 */
export const StepGroup = memo(function StepGroup(
  props: {
    readonly steps: readonly StepLine[];
    readonly open: boolean;
    readonly show: ShowStep;
  },
): ReactNode {
  const translate = useTranslate();
  const fold = useFold(props.open);
  const listId = useId();
  if (props.steps.length === 0) return null;
  return (
    <div className={CARD_CLASSES} data-step-group="" data-open={fold.open ? "" : undefined}>
      <button
        type="button"
        data-step-fold=""
        className={FOLD_CLASSES}
        aria-expanded={fold.open}
        aria-controls={listId}
        aria-label={translate(fold.open ? "agentChat.steps.close" : "agentChat.steps.open")}
        onClick={fold.toggle}
      >
        <span
          aria-hidden="true"
          className="nui-fold-chevron"
          data-open={fold.open ? "true" : "false"}
        >
          <Nui.Icon name="chevron-right" size="sm" />
        </span>
        {translate("agentChat.steps.folded", { count: props.steps.length })}
      </button>
      <div
        ref={fold.body}
        id={listId}
        role="list"
        aria-label={translate("agentChat.steps.group")}
        hidden={!fold.rendered}
      >
        {fold.rendered
          ? props.steps.map((step) => <StepRow key={step.id} step={step} show={props.show} />)
          : null}
      </div>
    </div>
  );
});
