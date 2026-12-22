/**
 * @module
 * A board link's card (ADR-0072, docs/features/sub-board-links.md, The card), in the link card's
 * language (#1745): the linked board's preview filling the card inside `space-2` at `radius-xs`, the
 * card at `radius-md` with a 1 px edge and no shadow, and its name, Open board and Zoom to the card
 * on the board's shared header above it. The name is the board's own, read from the
 * vault by the page (`block.link`), drawn as text in its own direction, never as markup. A card
 * whose board is gone says so: "This board was deleted" over a grayed preview with Restore;
 * "Board not found" with the board's id in small text, Change board and Delete; "Links to this
 * board" for a card pasted onto the board it links to. Only the card's controls take the
 * pointer: a press anywhere else on the card goes to the board under it, which selects it.
 *
 * Every control runs a registered command through the card actions the board screen provides
 * (`CardActionsContext`): Open the arrow and Restore, Change board and Delete their buttons, and
 * the name of a new sub board, typed on the card, `app.board.rename_link`.
 */
import { memo, type ReactNode, useContext } from "react";
import { BOARD_LINK } from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import { translate, useTranslate } from "../shared/worded.ts";
import { type CardActions, CardActionsContext } from "../shared/cardActions.ts";
import { cardStyle } from "../shared/cardStyle.ts";
import type { CardBodyProps, CommandName, SceneBlock } from "../shared/contract.ts";
import { LinkPreviewImage } from "./preview.tsx";
import { STATE_WORDS } from "./rows.ts";
import { side } from "../shared/cardSide.ts";

/**
 * What the card shows at its top: the board's name, the placeholder for one with nothing to
 * draw, or what its state says, and whether it is drawn as a hint.
 */
export function cardCaption(block: SceneBlock): { readonly text: string; readonly hint: boolean } {
  const state = block.link?.state ?? "missing";
  if (state !== "ok") return { text: translate(STATE_WORDS[state]), hint: true };
  const name = block.link?.name ?? "";
  return name === ""
    ? { text: translate("boardLink.unnamed"), hint: true }
    : { text: name, hint: false };
}

/**
 * One of the card's small buttons: out of the keyboard's Tab order (the toolbar and the menu
 * offer the same), taking the pointer, and running its command.
 */
function CardButton(
  props: {
    readonly label: string;
    readonly icon: string;
    readonly onPress: () => void;
    readonly disabled?: boolean;
    /**
     * Why the button cannot be pressed now, shown as its tooltip while it is disabled.
     */
    readonly reason?: string;
    readonly danger?: boolean;
    readonly iconOnly?: boolean;
  },
): ReactNode {
  const shape = props.iconOnly === true
    ? "size-[calc(var(--space-unit)*8)] justify-center rounded-full"
    : "h-[calc(var(--space-unit)*8)] gap-[var(--space-1-5)] rounded-full border border-border bg-card px-[var(--space-3)] text-label";
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={props.label}
      title={props.disabled === true && props.reason !== undefined
        ? `${props.label}: ${props.reason}`
        : props.label}
      disabled={props.disabled === true}
      data-edit-keep=""
      className={`pointer-events-auto inline-flex shrink-0 items-center hover:bg-accent pressed:bg-[var(--accent-pressed)] pressed:scale-[var(--scale-pressed)] motion-reduce:pressed:scale-100 transition-[background-color,scale] duration-[var(--duration-fast)] ease-[var(--ease-standard)] disabled:opacity-[var(--opacity-disabled)] ${shape} ${
        props.danger === true ? "text-destructive" : ""
      }`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        props.onPress();
      }}
    >
      <Nui.Icon name={props.icon} size="sm" />
      {props.iconOnly === true ? null : <span>{props.label}</span>}
    </button>
  );
}

/**
 * The name of a new sub board, ready to type over on its card: Enter or leaving the field
 * renames the board, Escape keeps its name; both end the naming.
 */
function NameField(
  props: { readonly block: SceneBlock; readonly actions: CardActions },
): ReactNode {
  const { block, actions } = props;
  const name = block.link?.name ?? "";
  const rename = (value: string) =>
    actions.run("app.board.rename_link", { block: block.id, name: value.trim() });
  return (
    <div className="pointer-events-auto" data-edit-keep="">
      <Nui.InlineText
        value={name}
        editing
        label={translate("boardLink.nameLabel")}
        placeholder={translate("boardLink.unnamed")}
        maxLength={200}
        onCommit={rename}
        onCancel={() => rename(name)}
      />
    </div>
  );
}

/**
 * The name of a new sub board as it is typed, over the card's top while the naming lasts; its
 * name otherwise is on the board's shared header (#1745).
 */
function NamingRow(
  props: { readonly block: SceneBlock; readonly actions: CardActions },
): ReactNode {
  const { block, actions } = props;
  if (actions.naming !== block.id || block.link?.state !== "ok") return null;
  return (
    <div className="absolute inset-x-0 top-0 z-[var(--z-float)] bg-card px-[var(--space-4)] pt-[var(--space-3)] pb-[var(--space-2)]">
      <NameField block={block} actions={actions} />
    </div>
  );
}

/**
 * What a card whose board cannot be opened offers over its preview: Restore for a deleted board;
 * the id, Change board and Delete for one not found, dimmed on a card locked in place (#136),
 * which neither changes nor goes until it is unlocked; nothing more for a card on its own board
 * or one hidden from the reader, which shows not even the board's id.
 */
function StatePanel(
  props: { readonly block: SceneBlock; readonly actions: CardActions },
): ReactNode {
  const { block, actions } = props;
  const state = block.link?.state ?? "missing";
  if (state === "ok" || state === "self" || state === "hidden") return null;
  const run = (command: CommandName) => actions.run(command, { block: block.id });
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-[var(--space-2)] p-[var(--space-3)] text-center">
      {state === "deleted"
        ? (
          <CardButton
            label={translate("boardLink.restoreCard")}
            icon="rotate-ccw"
            onPress={() => run("app.board.restore_link")}
          />
        )
        : (
          <>
            <p className="max-w-full truncate font-mono text-caption text-muted-foreground">
              {block.target ?? ""}
            </p>
            <div className="flex flex-wrap justify-center gap-[var(--space-2)]">
              <CardButton
                label={translate("boardLink.change")}
                icon="link-2"
                disabled={block.locked}
                reason={translate("boardLink.lockedReason")}
                onPress={() => run("app.board.change_link")}
              />
              <CardButton
                label={translate("boardLink.delete")}
                icon="trash-2"
                danger
                disabled={block.locked}
                reason={translate("boardLink.lockedReason")}
                onPress={() => actions.run("board.block.remove", { id: block.id })}
              />
            </div>
          </>
        )}
    </div>
  );
}

/**
 * The board link's card.
 */
export const BoardLinkCard = memo(function BoardLinkCard(props: CardBodyProps): ReactNode {
  const { block } = props;
  const actions = useContext(CardActionsContext);
  const translate = useTranslate();
  const state = block.link?.state ?? "missing";
  const caption = cardCaption(block);
  return (
    <div
      role="group"
      aria-label={block.link === undefined
        ? translate("boardLink.unlinked")
        : translate("boardLink.cardLabel", { name: caption.text })}
      data-link-state={block.link === undefined ? "unknown" : state}
      className="relative flex flex-col overflow-hidden border border-border bg-card text-card-foreground"
      style={{
        width: side(block.w),
        height: side(block.h),
        borderRadius: "var(--radius-md)",
        boxShadow: "none",
        ...cardStyle(BOARD_LINK, block.style),
      }}
    >
      <NamingRow block={block} actions={actions} />
      <div
        className="relative min-h-0 flex-1 overflow-hidden"
        style={{ margin: "var(--space-2)", borderRadius: "var(--radius-xs)" }}
      >
        {state === "ok" || state === "deleted"
          ? <LinkPreviewImage preview={block.link?.preview ?? null} grayed={state === "deleted"} />
          : <div className="absolute inset-0" style={{ background: "var(--canvas)" }} />}
        <StatePanel block={block} actions={actions} />
      </div>
    </div>
  );
});
