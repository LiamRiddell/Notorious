/**
 * @module
 * What the board shows for a dot vote (#1010, ADR-0243). `VoteBar` is a bar at the top middle
 * while a vote is open: how many dots the person has left, how many people have placed all of
 * theirs, Add dot and Take back for the block selected, and for the person who started the vote,
 * End vote and Cancel. `VoteBadges` draws a badge on the top right corner of each block: the
 * person's own dots while the vote is open, and the count a finished vote left. Both read the
 * shown vote (`voteShown.ts`) and the board store, run commands and change nothing themselves,
 * so a person and an agent do the same thing. The voting plugin draws both over the board
 * (ADR-0364).
 *
 * ```mermaid
 * flowchart LR
 *   SHOWN["Shown vote: vote, badges"] --> BAR["VoteBar"]
 *   SHOWN --> BADGES["VoteBadges"]
 *   STORE["Board store: selection, camera"] --> BAR
 *   STORE --> BADGES
 *   BAR -->|"board.vote.place, take, end, cancel"| RUN["Page commands"]
 * ```
 */
import { memo, type ReactNode } from "react";
import type { VoteState } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import {
  type BoardViewProps,
  translate as translateCore,
  useBoardStore,
} from "@notorious/app/plugin";
import { translate, useTranslate } from "./votingWords.ts";
import { dotsLeft, dotsOn, type VoteBadge } from "./boardVotes.ts";
import { useShownVote } from "./voteShown.ts";

/**
 * What the bar says about the person's dots and everyone's progress: "3 of 5 dots left, 2 of 4
 * people done".
 */
export function voteSummary(vote: VoteState): string {
  return translate("vot.summary", {
    left: dotsLeft(vote),
    dots: vote.dots,
    done: vote.done,
    voters: vote.voters,
  });
}

/**
 * How a badge reads: the person's own dots as `3`, a result count as `5`; a count of 99 or more
 * as `99+`.
 */
export function badgeText(count: number): string {
  return count > 99 ? "99+" : String(count);
}

/**
 * The bar, while a vote is open.
 */
export const VoteBar = memo(function VoteBar(props: BoardViewProps): ReactNode {
  const translate = useTranslate();
  const vote = useShownVote().vote;
  const selection = useBoardStore((state) => state.selection);
  if (vote === null) return null;
  const [only, ...rest] = selection;
  const chosen = only !== undefined && rest.length === 0 ? only : null;
  const call = (command: string, input: Record<string, unknown> = {}) => () =>
    props.run({ command, input });
  return (
    <div
      data-vote-bar=""
      role="status"
      aria-live="polite"
      data-shape="pill"
      className="nui-float absolute top-[var(--chrome-inset)] left-1/2 z-[var(--z-raised)] flex max-w-[min(40rem,calc(100%-2rem))] -translate-x-1/2 flex-wrap items-center gap-[var(--space-2)] py-[var(--space-1)] pe-[var(--space-1)] ps-[var(--space-3)] text-popover-foreground"
    >
      <span className="text-body-medium" title={translate("vot.startedBy", { name: vote.by.name })}>
        {voteSummary(vote)}
      </span>
      <Nui.Button
        size="sm"
        variant="ghost"
        disabled={chosen === null || dotsLeft(vote) === 0}
        onClick={call("board.vote.place", { id: chosen ?? "" })}
      >
        {translate("vot.addDot")}
      </Nui.Button>
      <Nui.Button
        size="sm"
        variant="ghost"
        disabled={chosen === null || dotsOn(vote, chosen) === 0}
        onClick={call("board.vote.take", { id: chosen ?? "" })}
      >
        {translate("vot.takeBack")}
      </Nui.Button>
      {vote.facilitator
        ? (
          <>
            {/* Cancel, then End vote: the primary is the last of the bar (#1281). */}
            <Nui.Button size="sm" variant="ghost" onClick={call("board.vote.cancel")}>
              {translateCore("u.cancel")}
            </Nui.Button>
            <Nui.Button size="sm" onClick={call("board.vote.end")}>
              {translate("vot.end")}
            </Nui.Button>
          </>
        )
        : null}
    </div>
  );
});

/**
 * One badge, at its block's top right corner and the same size at every zoom.
 */
function Badge(
  props: { readonly badge: VoteBadge; readonly x: number; readonly y: number },
): ReactNode {
  const { badge } = props;
  const translate = useTranslate();
  const own = badge.mine > 0;
  return (
    <span
      data-vote-badge={badge.id}
      data-kind={own ? "mine" : "result"}
      title={translate(own ? "vot.yourDots" : "vot.resultDots")}
      className={`absolute flex h-[calc(var(--space-unit)*5)] min-w-[var(--space-5)] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border px-[var(--space-1)] text-[length:var(--text-caption-size)] leading-[var(--text-caption-line)] font-semibold shadow-card ${
        own
          ? "border-transparent bg-primary text-primary-foreground"
          : "bg-popover text-popover-foreground"
      }`}
      style={{ left: props.x, top: props.y }}
    >
      {badgeText(own ? badge.mine : badge.total)}
    </span>
  );
}

/**
 * The badges on blocks, none while there is nothing to show or the camera is not known.
 */
export const VoteBadges = memo(function VoteBadges(): ReactNode {
  const badges = useShownVote().badges;
  const camera = useBoardStore((state) => state.camera);
  if (badges.length === 0 || camera === null) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[var(--z-float)] overflow-hidden"
    >
      {badges.map((badge) => (
        <Badge
          key={badge.id}
          badge={badge}
          x={(badge.x + badge.w - camera.x) * camera.zoom}
          y={(badge.y - camera.y) * camera.zoom}
        />
      ))}
    </div>
  );
});
