/**
 * @module
 * The card of a pin that stands for several threads on one element: the threads newest first, one
 * row each, with the finished ones (closed, committed or reverted) folded under one button so the
 * live ones are what the eye meets. Made of the kit's components; pressing a row opens that thread.
 */
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { FeedbackView } from "../../schema.ts";
import { concluded } from "../pinGroups.ts";
import { threadRows } from "../threadModel.ts";
import { Row } from "./inboxView.tsx";
import { Nui } from "./kitInstance.ts";

/**
 * The threads of a group split into the live ones and the finished ones, each newest first. Ids that
 * name no thread are left out.
 */
export function splitGroup(
  views: readonly FeedbackView[],
  members: readonly string[],
): { readonly live: readonly FeedbackView[]; readonly finished: readonly FeedbackView[] } {
  const found = members.flatMap((id) => views.filter((view) => view.id === id));
  const newest = [...found].sort((first, second) => second.number - first.number);
  return {
    live: newest.filter((view) => !concluded(view)),
    finished: newest.filter((view) => concluded(view)),
  };
}

/**
 * The rows of some threads, in the given order.
 */
function Rows(
  props: { readonly views: readonly FeedbackView[]; readonly onOpen: (id: string) => void },
): ReactNode {
  const byId = new Map(threadRows(props.views).map((row) => [row.id, row] as const));
  return (
    <Nui.List label="Threads on this element" dividers>
      {props.views.map((view) => {
        const row = byId.get(view.id);
        return row === undefined ? null : <Row key={view.id} row={row} onOpen={props.onOpen} />;
      })}
    </Nui.List>
  );
}

/**
 * The group's card: how many threads, the live ones, and the finished ones folded away.
 */
export function GroupList(
  props: {
    readonly views: readonly FeedbackView[];
    readonly members: readonly string[];
    readonly focusToken: number;
    readonly onOpen: (id: string) => void;
  },
): ReactNode {
  const { live, finished } = splitGroup(props.views, props.members);
  const [showFinished, setShowFinished] = useState(false);
  const region = useRef<HTMLDivElement>(null);
  // Tab from the pin, or opening the card, puts focus on the list so the keys work at once.
  useEffect(() => {
    region.current?.focus();
  }, [props.focusToken]);
  return (
    <div className="group-list" data-group-list="">
      <header className="group-head">
        <h2 className="group-title">
          {`${live.length + finished.length} threads on this element`}
        </h2>
      </header>
      <div className="group-body">
        <div className="log" role="region" aria-label="Threads" tabIndex={0} ref={region}>
          <Rows views={live} onOpen={props.onOpen} />
          {finished.length === 0 ? null : (
            <div className="group-finished">
              <Nui.Button
                variant="ghost"
                size="sm"
                icon={showFinished ? "chevron-down" : "chevron-right"}
                aria-expanded={showFinished}
                onClick={() => setShowFinished(!showFinished)}
              >
                {`${finished.length} finished`}
              </Nui.Button>
              {showFinished ? <Rows views={finished} onOpen={props.onOpen} /> : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
