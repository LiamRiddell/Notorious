/**
 * @module
 * The design view of the feedback panel (ADR-0646). Everything about design mode that is not the
 * element itself lives here, in the docked panel, so nothing floats over the page: a header, the
 * brief quoted, a list of option rows (the original, then A, B and C) each with a thumbnail of the
 * element wearing that look, and a footer that is always in view with the revise field and the Pick
 * button. The list scrolls inside the panel and the footer never does. The phases of a request (the
 * brief, the agent at work as skeleton rows in the final layout, a round, a pick being written, the
 * result, a refusal) are drawn with the kit's components and tokens. Keys 0 to 5, the arrows, R, Enter
 * and Esc work from anywhere on the page (the controller reads them); every control is a kit part
 * with its states and a tooltip that names its key.
 */
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DesignActions } from "../design.ts";
import type { DesignVariationView, DesignViewState } from "../designState.ts";
import {
  DESIGN_COUNTS,
  type DesignRow,
  designRows,
  headRound,
  pendingRows,
} from "../designModel.ts";
import { Nui } from "./kitInstance.ts";
import { AboutWords, IconAction } from "./primitives.tsx";

/**
 * What the design view needs.
 */
export interface DesignPanelProps {
  readonly state: DesignViewState;
  readonly actions: DesignActions;
}

/**
 * The label of the look shown: a variation's, or the original's.
 */
function shownLabel(state: DesignViewState): string {
  return state.variations[state.current - 1]?.label ?? "the original";
}

/**
 * The thumbnail cell of a row: the controller draws the element wearing the row's look into it, and
 * takes it away when the row goes. Without thumbnails the cell says so quietly and keeps its size.
 */
function Thumbnail(
  props: {
    readonly state: DesignViewState;
    readonly actions: DesignActions;
    readonly place: number;
  },
): ReactNode {
  const { state, actions, place } = props;
  const cell = useRef<HTMLDivElement>(null);
  const on = state.thumbnails === "on";
  useLayoutEffect(() => {
    const host = cell.current;
    if (host === null || !on) return;
    return actions.thumbnail(host, place);
    // A new epoch is a new set of thumbnails (a new round), which every row draws again.
  }, [actions, place, on, state.epoch, state.round]);
  return (
    <div
      className="design-thumb"
      ref={cell}
      data-thumbnail={on ? "on" : "off"}
      title={on ? undefined : state.thumbnailNote}
      aria-hidden="true"
    />
  );
}

/**
 * The most lines of chips a row may take.
 */
const CHIP_LINES = 2;

/**
 * The tokens and props a look uses, as chips: props first, at most three and one "+n" for the rest.
 * A row never takes more than two lines: when the chips wrap further, the last one is folded into
 * the count until they fit, measured in the real layout and again whenever the width changes.
 */
function Chips(props: { readonly row: DesignRow }): ReactNode {
  const list = useRef<HTMLUListElement>(null);
  const [dropped, setDropped] = useState(0);
  const body = props.row.chips.filter((chip) => !chip.text.startsWith("+"));
  const rest = props.row.chips.length - body.length;
  const counted = rest === 0 ? 0 : Number(props.row.chips.at(-1)?.text.slice(1) ?? "0");
  const key = props.row.chips.map((chip) => chip.text).join("|");
  useLayoutEffect(() => setDropped(0), [key]);
  useLayoutEffect(() => {
    const element = list.current;
    if (element === null) return;
    const lines = new Set(
      Array.from(element.children, (child) => child instanceof HTMLElement ? child.offsetTop : 0),
    );
    // A chip that would be cut at the edge is folded into the count; none is ever clipped.
    const edge = element.getBoundingClientRect().right + 1;
    const cut = Array.from(element.children).some((child) =>
      child.getBoundingClientRect().right > edge
    );
    if ((lines.size > CHIP_LINES || cut) && dropped < body.length) setDropped(dropped + 1);
  }, [dropped, key]);
  useEffect(() => {
    const element = list.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    let width = element.clientWidth;
    const watcher = new ResizeObserver(() => {
      if (element.clientWidth !== width) setDropped(0);
      width = element.clientWidth;
    });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [key]);
  if (body.length === 0) return null;
  const more = counted + dropped;
  return (
    <ul ref={list} className="design-uses" aria-label="Kit tokens and props used">
      {body.slice(0, body.length - dropped).map((chip) => (
        <li key={`${chip.kind}-${chip.text}`}>
          <Nui.Badge tone={chip.kind === "prop" ? "info" : "outline"} size="sm">
            {chip.text}
          </Nui.Badge>
        </li>
      ))}
      {more > 0
        ? (
          <li key="more">
            <Nui.Badge tone="outline" size="sm">{`+${more}`}</Nui.Badge>
          </li>
        )
        : null}
    </ul>
  );
}

/**
 * One labeled paragraph of the details; the summary one is the row's clamped reason in full, shown
 * only in the narrow layout.
 */
function Reason(
  props: {
    readonly label: string;
    readonly text: string;
    readonly summary?: boolean;
    readonly pending?: boolean | undefined;
  },
): ReactNode {
  return (
    <div className="design-reason" data-summary={props.summary === true ? "" : undefined}>
      <span className="design-reason-label">{props.label}</span>
      <p
        className="design-reason-text"
        data-pending={props.pending === true ? "" : undefined}
        aria-busy={props.pending === true ? true : undefined}
      >
        {props.text}
      </p>
    </div>
  );
}

/**
 * The full reasons of the selected row, behind one disclosure that is closed by default.
 */
function Details(props: { readonly variation: DesignVariationView }): ReactNode {
  const { variation } = props;
  const [open, setOpen] = useState(false);
  return (
    <div className="design-details">
      <button
        type="button"
        className="step-head design-details-toggle"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(!open);
        }}
      >
        <span className="step-tool">Details</span>
        <Nui.Icon name={open ? "chevron-down" : "chevron-right"} size="xs" />
      </button>
      {open
        ? (
          <div className="design-reasons">
            <Reason label="Summary" text={variation.reason} summary />
            <Reason
              label="What changed"
              text={variation.changed}
              pending={variation.rationalePending}
            />
            <Reason label="Why" text={variation.why} pending={variation.rationalePending} />
            <Reason
              label="Access"
              text={variation.accessibility}
              pending={variation.rationalePending}
            />
            {variation.previewNote === ""
              ? null
              : <p className="design-note-line" data-preview-note="">{variation.previewNote}</p>}
          </div>
        )
        : null}
    </div>
  );
}

/**
 * One option row: the thumbnail with its key, the name, one line of reason and the chips. The
 * selected row has the accent ring and holds the Details disclosure.
 */
function OptionRow(
  props: {
    readonly row: DesignRow;
    readonly state: DesignViewState;
    readonly actions: DesignActions;
  },
): ReactNode {
  const { row, state, actions } = props;
  const variation = row.place === 0 ? undefined : state.variations[row.place - 1];
  return (
    <li
      className="design-row"
      role="option"
      aria-selected={row.selected}
      data-selected={row.selected ? "true" : "false"}
      data-place={row.place}
      onClick={() => actions.select(row.place)}
    >
      <div className="design-thumb-cell">
        <Thumbnail state={state} actions={actions} place={row.place} />
        <kbd className="design-key">{row.key}</kbd>
      </div>
      <div className="design-row-text">
        <p className="design-row-title">
          {row.label === "" ? null : <span className="design-row-label">{row.label}</span>}
          <span className="design-row-name">{row.title}</span>
        </p>
        <p className="design-row-reason">{row.reason}</p>
        <Chips row={row} />
        {row.selected && variation !== undefined ? <Details variation={variation} /> : null}
      </div>
    </li>
  );
}

/**
 * A row still on the way: the same layout as a row, so nothing moves when it arrives, with its key
 * and name already in place and its words and look still being written.
 */
function PendingRow(props: { readonly place: number; readonly label: string }): ReactNode {
  return (
    <li className="design-row" data-pending="" data-place={props.place} aria-busy="true">
      <div className="design-thumb-cell">
        <div className="design-thumb design-skeleton" aria-hidden="true" />
        <kbd className="design-key" data-pending="">{props.place}</kbd>
      </div>
      <div className="design-row-text">
        <p className="design-row-title">
          <span className="design-row-label">{props.label}</span>
          <span className="design-row-name" role="status">
            {`Writing variation ${props.label}`}
          </span>
        </p>
        <div className="design-skeleton design-skeleton-line" aria-hidden="true" />
        <div
          className="design-skeleton design-skeleton-line"
          data-short="true"
          aria-hidden="true"
        />
      </div>
    </li>
  );
}

/**
 * The rounds the thread holds, to show an earlier one again, and the note that made this one.
 */
function Rounds(
  props: { readonly state: DesignViewState; readonly actions: DesignActions },
): ReactNode {
  const { state, actions } = props;
  const here = state.rounds.find((each) => each.round === state.round);
  const note = here === undefined || here.note === null
    ? null
    : `Round ${here.round}${
      here.fromLabel === null ? "" : ` from ${here.fromLabel}`
    }: ${here.note}`;
  if (state.rounds.length < 2 && note === null) return null;
  return (
    <div className="design-rounds">
      {state.rounds.length < 2 ? null : (
        <Nui.SegmentedControl
          size="sm"
          label="Round shown"
          items={state.rounds.map((each) => ({
            label: `Round ${each.round}`,
            value: String(each.round),
          }))}
          value={String(state.round)}
          onValueChange={(value: string) => actions.round(Number(value))}
        />
      )}
      {note === null ? null : <p className="design-note-line">{note}</p>}
    </div>
  );
}

/**
 * The option list of a ready round, with the notes about what was left out.
 */
function Options(
  props: { readonly state: DesignViewState; readonly actions: DesignActions },
): ReactNode {
  const { state, actions } = props;
  const list = useRef<HTMLUListElement>(null);
  const focus = state.focus;
  useEffect(() => {
    if (focus > 0) list.current?.focus({ preventScroll: true });
  }, [focus]);
  // A round opens at the top of the list, with Original in view, even though A is worn at once.
  // Only a choice by key or by click (`state.chosen`) scrolls the chosen row into view.
  const chosen = state.chosen ?? 0;
  useEffect(() => {
    if (chosen === 0) return;
    list.current?.querySelector("[data-selected='true']")?.scrollIntoView({ block: "nearest" });
  }, [chosen]);
  return (
    <>
      <Rounds state={state} actions={actions} />
      {/* The note about the pictures comes before the rows it is about, so it is read at the top of the list and never cut at the foot of a long one. */}
      {state.thumbnails === "unavailable"
        ? <p className="design-note-line" data-thumbnail-note="">{state.thumbnailNote}</p>
        : null}
      <ul
        className="design-options"
        role="listbox"
        aria-label="Variation shown"
        tabIndex={0}
        ref={list}
      >
        {designRows(state.variations, state.current).map((row) => (
          <OptionRow
            key={`${state.round}-${row.place}`}
            row={row}
            state={state}
            actions={actions}
          />
        ))}
        {pendingRows({
          variations: state.variations,
          arriving: state.arriving,
          fromLabel: state.rounds.find((each) => each.round === state.round)?.fromLabel ?? null,
        }).map((row) => (
          <PendingRow key={`pending-${row.place}`} place={row.place} label={row.label} />
        ))}
      </ul>
      {state.reason === null ? null : <Nui.Notice tone="warning" icon>{state.reason}</Nui.Notice>}
      {state.refused.length === 0
        ? null
        : <Nui.Notice tone="warning" icon>{state.refused.join(" ")}</Nui.Notice>}
    </>
  );
}

/**
 * The agent at work: skeleton rows in the final layout of the list (so nothing jumps when the round
 * arrives), and its words as it goes.
 */
function Waiting(props: { readonly state: DesignViewState; readonly rows: number }): ReactNode {
  return (
    <div className="design-waiting" aria-busy="true" data-waiting="">
      <ul className="design-options" aria-hidden="true">
        {Array.from(
          { length: props.rows },
          (_, index) => (
            <li className="design-row" key={index} data-skeleton="">
              <div className="design-thumb-cell">
                <div className="design-thumb design-skeleton" />
              </div>
              <div className="design-row-text">
                <div className="design-skeleton design-skeleton-line" data-short="true" />
                <div className="design-skeleton design-skeleton-line" />
                <div className="design-skeleton design-skeleton-line" data-short="true" />
              </div>
            </li>
          ),
        )}
      </ul>
      <p className="design-working" role="status" aria-live="polite">
        {props.state.working === "" ? "Reading the element and the kit" : props.state.working}
      </p>
    </div>
  );
}

/**
 * A pick being written into the source: the chosen look as its own row, selected and drawn as it is,
 * and a progress line with the headline and the step the agent is on. The list is not the waiting
 * skeleton, because nothing is unknown: the owner has chosen.
 */
function Writing(
  props: { readonly state: DesignViewState; readonly actions: DesignActions },
): ReactNode {
  const { state, actions } = props;
  const row = designRows(state.variations, state.current).find((each) =>
    each.place === state.current
  );
  return (
    <div className="design-waiting" aria-busy="true" data-writing="">
      <ul className="design-options" aria-label="Look being written">
        {row === undefined ? null : <OptionRow row={row} state={state} actions={actions} />}
      </ul>
      <p className="design-working" role="status" aria-live="polite">
        {`Writing ${shownLabel(state)} into the source`}
        {state.working === "" ? null : <span className="design-working-step">{state.working}</span>}
      </p>
      <p className="design-note-line">Done and Revert are in the thread when it is ready.</p>
    </div>
  );
}

/**
 * The brief and the count, before a request goes.
 */
function Brief(
  props: { readonly state: DesignViewState; readonly actions: DesignActions },
): ReactNode {
  const { state, actions } = props;
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.focus > 0) field.current?.querySelector("textarea")?.focus();
  }, [state.focus]);
  return (
    <div
      className="design-brief"
      ref={field}
      onKeyDown={(event) => {
        if (!(event.target instanceof HTMLTextAreaElement)) return;
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          actions.propose();
        }
      }}
    >
      <Nui.Textarea
        rows={4}
        value={state.brief}
        placeholder="Brief, optional: what should these explore?"
        aria-label="Brief, optional"
        onChange={(event) => actions.brief(event.target.value)}
      />
      <div className="design-count">
        <span className="design-count-label">Variations</span>
        <Nui.SegmentedControl
          size="sm"
          label="How many variations"
          items={DESIGN_COUNTS.map((count) => ({ label: String(count), value: String(count) }))}
          value={String(state.count)}
          onValueChange={(value: string) => actions.count(Number(value))}
        />
      </div>
    </div>
  );
}

/**
 * The body for the phase the view is in.
 */
function Body(
  props: { readonly state: DesignViewState; readonly actions: DesignActions },
): ReactNode {
  const { state, actions } = props;
  if (state.phase === "brief") return <Brief state={state} actions={actions} />;
  if (state.phase === "generating") {
    return <Waiting state={state} rows={Math.min(state.count, 4) + 1} />;
  }
  // A new round is a new list, which opens at the top.
  if (state.phase === "ready") return <Options key={state.round} state={state} actions={actions} />;
  if (state.phase === "picking") return <Writing state={state} actions={actions} />;
  if (state.phase === "applied") {
    return (
      <Nui.Notice tone="info" icon>
        Written into the source. Review it in the thread, then press Done to keep it or Revert.
      </Nui.Notice>
    );
  }
  if (state.phase === "detached") {
    return (
      <Nui.Notice tone="warning" icon>
        The element left the page, so the preview cannot be shown. Pick it again to retry.
      </Nui.Notice>
    );
  }
  // The one phase left is a refused or empty round: its plain words, and the buttons are in the foot.
  return (
    <div className="design-refused" role="status" data-refused="">
      <Nui.Notice tone="warning" icon>
        {state.reason ?? "Claude's reply could not be used. Nothing was changed."}
      </Nui.Notice>
    </div>
  );
}

/**
 * The revise field of a ready round, which takes focus on R and sends on Enter.
 */
function ReviseField(
  props: { readonly state: DesignViewState; readonly actions: DesignActions },
): ReactNode {
  const { state, actions } = props;
  const wrap = useRef<HTMLDivElement>(null);
  const token = state.reviseFocus;
  useEffect(() => {
    if (token > 0) wrap.current?.querySelector("input")?.focus();
  }, [token]);
  return (
    <div className="design-revise" data-design-note="" ref={wrap}>
      <Nui.Input
        value={state.note}
        placeholder="Tell Claude what to change…"
        aria-label={`Note for the next round, from ${shownLabel(state)}`}
        kbd="R"
        onChange={(event) => actions.note(event.target.value)}
      />
    </div>
  );
}

/**
 * The footer, always in view: the revise field and the pick of a ready round, the brief's button, or
 * the two ways forward from a refusal, each with its plain hint.
 */
function Foot(
  props: { readonly state: DesignViewState; readonly actions: DesignActions },
): ReactNode {
  const { state, actions } = props;
  const ready = state.phase === "ready";
  const streaming = state.arriving !== undefined;
  // Rows still on the way, as against every row in and only its words still being written.
  const onTheWay = (state.arriving ?? 0) > 0;
  // The wide hint is whole words; the narrow one is short enough to stay on one line at 280 px.
  const hint = state.phase === "brief"
    ? ["Enter proposes, Shift+Enter adds a line, Esc cancels", "Enter proposes · Esc cancels"]
    : ready
    ? [
      `0 to ${state.variations.length} or up and down to preview${
        onTheWay ? ", the rest are on the way" : streaming ? ", the words are still arriving" : ""
      }`,
      `0–${state.variations.length} or ↑↓ · ${
        onTheWay ? "more coming" : streaming ? "words coming" : "Enter picks"
      }`,
    ]
    : ["Esc closes", "Esc closes"];
  return (
    <footer className="design-foot">
      {ready && !onTheWay ? <ReviseField state={state} actions={actions} /> : null}
      <div className="design-foot-row">
        <span className="design-hint">
          <span data-width="wide">{hint[0]}</span>
          <span data-width="narrow">{hint[1]}</span>
        </span>
        {state.phase === "brief"
          ? (
            <Nui.Button
              variant="default"
              size="sm"
              icon="sparkles"
              kbd="Enter"
              onClick={actions.propose}
            >
              Propose
            </Nui.Button>
          )
          : null}
        {state.phase === "refused"
          ? (
            <div className="design-refused-actions">
              <Nui.Button
                variant="outline"
                size="sm"
                icon="pencil"
                kbd="R"
                onClick={actions.reviseBrief}
              >
                Revise brief
              </Nui.Button>
              <Nui.Button variant="default" size="sm" icon="refresh-cw" onClick={actions.tryAgain}>
                Try again
              </Nui.Button>
            </div>
          )
          : null}
        {ready
          ? (
            <Nui.Button
              variant="default"
              size="sm"
              icon="check"
              kbd="Enter"
              unavailable={state.current === 0}
              onClick={actions.pick}
            >
              {state.current === 0 ? "Pick" : `Pick ${shownLabel(state)}`}
            </Nui.Button>
          )
          : null}
      </div>
    </footer>
  );
}

/**
 * The design view of the panel.
 */
export function DesignPanel(props: DesignPanelProps): ReactNode {
  const { state, actions } = props;
  const quoted = state.phase !== "brief" && state.brief.trim() !== "";
  return (
    <section
      className="design-panel"
      aria-label="Design variations"
      data-phase={state.phase}
      key={state.id}
    >
      <header className="design-head">
        <div className="design-head-text">
          <span className="design-crumb">{`Design · round ${headRound(state)}`}</span>
          <AboutWords className="design-about" label={state.about} detail={state.detail} />
        </div>
        <IconAction
          icon="x"
          label={state.phase === "picking" || state.phase === "applied" ? "Close" : "Discard"}
          kbd="Esc"
          onPress={actions.discard}
          side="bottom"
        />
      </header>
      <div className="design-body">
        {quoted
          ? <blockquote className="design-quote">{`“${state.brief.trim()}”`}</blockquote>
          : null}
        <Body state={state} actions={actions} />
      </div>
      <Foot state={state} actions={actions} />
    </section>
  );
}
