/**
 * @module
 * What the comments plugin draws on the board while it is on (ADR-0364), each over the open
 * board's comments (`SHOWN_COMMENTS`): the pins and their cards on the board's surface
 * (`boardLayers`), the Comments panel docked at the right (`boardPanels`) and the Comments button
 * beside the people on the board (`presenceTrailing`). Nothing is drawn while no board is open.
 */
import type { ReactNode } from "react";
import type { BoardViewProps, PresenceViewProps } from "@notorious/app/plugin";
import { CommentLayer } from "./commentLayer.tsx";
import { CommentsButton, CommentsPanel } from "./commentsPanel.tsx";
import { useShownComments } from "./commentShown.ts";

/**
 * The comment pins and the open card, on the board's surface.
 */
export function CommentPins(): ReactNode {
  const shown = useShownComments();
  return shown === null ? null : <CommentLayer comments={shown.comments} />;
}

/**
 * The Comments panel, docked at the right of the board.
 */
export function CommentsDock(props: BoardViewProps): ReactNode {
  const shown = useShownComments();
  return shown === null ? null : (
    <CommentsPanel
      comments={shown.comments}
      insets={props.insets}
      surface={props.surface}
      run={props.run}
    />
  );
}

/**
 * The Comments button beside the people on the board.
 */
export function CommentsPresence(props: PresenceViewProps): ReactNode {
  const shown = useShownComments();
  return shown === null ? null : <CommentsButton comments={shown.comments} run={props.run} />;
}
