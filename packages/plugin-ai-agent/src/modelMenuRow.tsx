/**
 * @module
 * The rows of the chat's model menu as they are drawn (ADR-0548, agent chat step 12d): a head, a
 * model, a note and a skeleton, each one `menu-row` high so the menu can draw only the rows in view.
 * A model row has the check column, the name as plain text and, at its end, the star that keeps it
 * as a favorite. Every length, color and radius is a kit token, every state (rest, hover, pressed,
 * keyboard highlight, chosen, focus) is here, and a name is only ever text.
 */
import type { CSSProperties, ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { type AiAgentTranslate } from "./aiAgentWords.ts";
import type { MenuNote, MenuRow } from "./modelMenuRows.ts";

/**
 * The style every row shares: placed by its index in rem of `menu-row`, one row high.
 */
export function rowPlace(index: number): CSSProperties {
  return {
    position: "absolute",
    insetInlineStart: 0,
    insetInlineEnd: 0,
    insetBlockStart: `calc(var(--menu-row) * ${index})`,
    height: "var(--menu-row)",
    boxSizing: "border-box",
    display: "flex",
    alignItems: "center",
    gap: "var(--space-2)",
  };
}

/**
 * The room a row leaves at its end for the control drawn over it: a `chip-md` button and the gap.
 */
const END_ROOM = "calc(var(--row-padding-x) + var(--chip-md) + var(--space-1))";

/**
 * The words of each note.
 */
const NOTE_WORDS = {
  empty: "agentChat.model.noteEmpty",
  unreachable: "agentChat.model.noteUnreachable",
  keyRefused: "agentChat.model.noteKeyRefused",
  noList: "agentChat.model.noteNoList",
  noMatch: "agentChat.model.noMatch",
} as const satisfies Record<MenuNote, string>;

/**
 * What a row's own parts do.
 */
export interface RowActions {
  readonly onPick: (provider: string, model: string) => void;
  readonly onFavorite: (provider: string, model: string, favorite: boolean) => void;
  readonly onRefresh: (provider: string) => void;
  readonly onHover: (index: number) => void;
}

/**
 * The time a list was read, in the words of the person's language: the time of day for today, else
 * the date. Plain text from the platform's own formatter.
 */
export function updatedText(read: number, now: number): string {
  const sameDay = new Date(read).toDateString() === new Date(now).toDateString();
  return new Intl.DateTimeFormat(
    undefined,
    sameDay ? { timeStyle: "short" } : { dateStyle: "medium" },
  )
    .format(new Date(read));
}

/**
 * A head: the group's name, and for a provider the time its list was read when it cannot be reached
 * now and the button that asks it again.
 */
export function HeadRowView(
  props: {
    readonly row: Extract<MenuRow, { kind: "head" }>;
    readonly index: number;
    readonly now: number;
    readonly translate: AiAgentTranslate;
    readonly actions: RowActions;
  },
): ReactNode {
  const { row, translate } = props;
  return (
    <div
      role="presentation"
      data-model-head={row.section}
      style={{
        ...rowPlace(props.index),
        // Room at the end for the Refresh button, which is drawn in the controls layer.
        padding: "0 var(--row-padding-x)",
        paddingInlineEnd: row.provider === null ? "var(--row-padding-x)" : END_ROOM,
        color: "var(--muted-foreground)",
        fontSize: "var(--text-group-label-size)",
        lineHeight: "var(--text-group-label-line)",
        fontWeight: 500,
      }}
    >
      <span dir="auto" className="min-w-0 flex-1 truncate">{row.label}</span>
      {row.staleSince === null
        ? null
        : (
          <span data-model-stale="" className="truncate text-[length:var(--text-caption-size)]">
            {translate("agentChat.model.updated", { when: updatedText(row.staleSince, props.now) })}
          </span>
        )}
    </div>
  );
}

/**
 * A note: why a provider's group has no models, in one calm line.
 */
export function NoteRowView(
  props: {
    readonly row: Extract<MenuRow, { kind: "note" }>;
    readonly index: number;
    readonly translate: AiAgentTranslate;
  },
): ReactNode {
  const words = props.translate(NOTE_WORDS[props.row.note]);
  return (
    <div
      role="presentation"
      data-model-note={props.row.note}
      // The row is one line high, so a long note is cut; its full words are the tooltip (#4002).
      title={words}
      style={{
        ...rowPlace(props.index),
        padding: "0 var(--row-padding-x)",
        color: "var(--muted-foreground)",
        fontSize: "var(--text-small-size)",
        lineHeight: "var(--text-small-line)",
      }}
    >
      <span className="truncate">{words}</span>
    </div>
  );
}

/**
 * A skeleton row, in the final layout, while a provider's first list is being read: a bar where a
 * name goes. No spinner, and nothing moves when the list arrives.
 */
export function SkeletonRowView(props: { readonly index: number }): ReactNode {
  return (
    <div
      role="presentation"
      data-model-skeleton=""
      aria-hidden="true"
      style={{ ...rowPlace(props.index), padding: "0 var(--row-padding-x)" }}
    >
      <span
        style={{
          display: "block",
          width: "var(--chip-xl)",
          height: "var(--skeleton-bar)",
          borderRadius: "var(--radius-md)",
          background: "var(--skeleton)",
        }}
      />
    </div>
  );
}

/**
 * The state of a model row, as classes: the keyboard's highlight and the pointer's hover share the
 * `accent` fill, a press is `accent-pressed`, and the focus ring is the one the kit draws.
 */
function modelRowClass(active: boolean): string {
  return "text-popover-foreground " + (active ? "bg-accent" : "") +
    " hover:bg-accent active:bg-accent-pressed";
}

/**
 * The star's classes: a `chip-md` square at the row's end with the row's own radius, the same hover
 * and pressed fills as the rows of a menu, and the one focus ring.
 */
const STAR_CLASS =
  "inline-flex flex-none items-center justify-center border-0 bg-transparent p-0 " +
  "size-[var(--chip-md)] rounded-[var(--radius-md)] cursor-pointer hover:bg-accent-on-ground " +
  "active:bg-accent-on-ground-pressed outline-none focus-visible:ring-[length:var(--focus-ring-width)] " +
  "focus-visible:ring-selection";

/**
 * A model: the check column, its name as plain text and the star that keeps it as a favorite. A
 * model in Favorites or Recent also says its provider, since the same name can be two models.
 */
export function ModelRowView(
  props: {
    readonly row: Extract<MenuRow, { kind: "model" }>;
    readonly index: number;
    readonly active: boolean;
    readonly position: number;
    readonly total: number;
    readonly optionId: string;
    readonly translate: AiAgentTranslate;
    readonly actions: RowActions;
  },
): ReactNode {
  const { row, translate } = props;
  const shown = row.name ?? row.model;
  return (
    <div
      role="presentation"
      className={modelRowClass(props.active)}
      style={{
        ...rowPlace(props.index),
        padding: "0 var(--row-padding-x)",
        paddingInlineEnd: END_ROOM,
        borderRadius: "var(--radius-menu-row)",
        fontSize: "var(--text-small-size)",
        lineHeight: "var(--text-small-line)",
      }}
      onPointerMove={() => props.actions.onHover(props.index)}
    >
      <div
        id={props.optionId}
        role="option"
        aria-selected={row.current}
        aria-posinset={props.position}
        aria-setsize={props.total}
        aria-label={optionName(translate, shown, row.providerLabel, row.current)}
        data-model-row=""
        data-active={props.active ? "" : undefined}
        data-current={row.current ? "" : undefined}
        className="flex min-w-0 flex-1 cursor-pointer items-center"
        style={{ gap: "var(--space-2)", height: "100%" }}
        onClick={() => props.actions.onPick(row.provider, row.model)}
      >
        <span
          aria-hidden="true"
          title={row.current ? translate("agentChat.model.current") : undefined}
          style={{ display: "inline-flex", width: "var(--icon-md)", flex: "none" }}
        >
          {row.current
            ? <Nui.Icon name="check" size="md" style={{ color: "var(--selection)" }} />
            : null}
        </span>
        <span dir="auto" className="min-w-0 flex-1 truncate" title={shown}>{shown}</span>
        {row.section === "provider" ? null : (
          <span
            data-model-provider=""
            className="min-w-0 flex-none truncate text-[length:var(--text-caption-size)] text-muted-foreground"
            // The name comes first: a long provider label (A model on this computer) is cut at
            // 45% of the row, so it never squeezes the name to nothing.
            style={{ maxWidth: "45%" }}
          >
            {row.providerLabel}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * The controls of the rows in view, drawn in a layer of their own over the list, never inside it: a
 * listbox holds options and nothing else. A model row has its star and a provider's head has Refresh,
 * each at the row's end, in the row's own place.
 */
export function RowControls(
  props: {
    readonly row: MenuRow;
    readonly index: number;
    readonly translate: AiAgentTranslate;
    readonly actions: RowActions;
  },
): ReactNode {
  const { row, translate } = props;
  const place: CSSProperties = {
    ...rowPlace(props.index),
    justifyContent: "flex-end",
    paddingInlineEnd: "var(--row-padding-x)",
    pointerEvents: "none",
  };
  if (row.kind === "head" && row.provider !== null) {
    const provider = row.provider;
    return (
      <div role="presentation" style={place}>
        <Nui.Button
          variant="ghost"
          size="icon-sm"
          icon="refresh-cw"
          style={{ pointerEvents: "auto" }}
          aria-label={translate("agentChat.model.refresh")}
          data-tip={translate("agentChat.model.refresh")}
          data-model-refresh={provider}
          onClick={() => props.actions.onRefresh(provider)}
        />
      </div>
    );
  }
  if (row.kind !== "model") return null;
  const shown = row.name ?? row.model;
  const star = translate(
    row.favorite ? "agentChat.model.favoriteRemove" : "agentChat.model.favoriteAdd",
    { model: shown },
  );
  return (
    <div role="presentation" style={place}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={star}
        aria-pressed={row.favorite}
        data-tip={star}
        data-model-star={row.favorite ? "on" : "off"}
        className={STAR_CLASS + (row.favorite ? " text-foreground" : " text-muted-foreground")}
        style={{ pointerEvents: "auto" }}
        onClick={() => props.actions.onFavorite(row.provider, row.model, !row.favorite)}
      >
        <Nui.Icon name="star" size="sm" filled={row.favorite} />
      </button>
    </div>
  );
}

/**
 * The accessible name of a model's row: the model and its provider, and the catalog's word for the
 * chosen one, so a screen reader says which row is chosen in the name as well as in its state.
 */
function optionName(
  translate: AiAgentTranslate,
  model: string,
  provider: string,
  current: boolean,
): string {
  const name = translate("agentChat.model.optionLabel", { model, provider });
  return current ? `${name}, ${translate("agentChat.model.current")}` : name;
}
