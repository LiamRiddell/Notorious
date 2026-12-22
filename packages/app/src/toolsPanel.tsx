/**
 * @module
 * The More tools panel (#207, ADR-0256), in the reference whiteboard's shape (fiveStars 07):
 * `chrome-gap` beside the rail, `tools-panel-width` 450 wide and as tall as the board less
 * `chrome-inset` at each end, at
 * `radius-island` with `flyout-padding`. A search field comes first and takes the keyboard on open,
 * filtering by name and by description as typed. Then the tools the rail can show (the kinds'
 * tools held by no release, the line, the comment tool, the plug-ins'), grouped as the reference
 * whiteboard's are (Essentials, Formats, Diagramming, Media), each headed at `text-heading`. Each
 * row is 48 tall (a 32 tile in `space-2` padding) at `radius-md`: a 32 tile edged 1 px with the
 * tool's glyph, its name at 600 and a one line description, its key, and a pin toggle on hover and
 * focus (`app.tool.pin`, `app.tool.unpin`; Select and Hand has none). A press on a row arms the
 * tool, pins it when it is not on the rail, and closes the panel. Reset runs
 * `app.tool.reset_layout`. Escape closes the panel and gives the keyboard back to the rail's +. The
 * rows are pure (`toolRows`, `toolGroups`, `pickCalls`), so search, grouping and a pick are proven
 * without a screen.
 */
import { MENU_CLOSING_ATTRIBUTE } from "./menuExit.ts";
import { memo, type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { TOOL_GROUPS, type ToolGroup } from "./blocks/shared/contract.ts";
import { translate, useTranslate } from "./language.ts";
import { FIXED_SLOT } from "./railLayout.ts";
import type { PageCall, RailSlot } from "./toolSlots.ts";
import { movableTools } from "./toolsOrder.ts";
import { type OrderRow, ToolsOrderList } from "./toolsOrderList.tsx";

/**
 * The longest search read.
 */
export const MAX_TOOL_SEARCH = 64;

/**
 * One tool in the panel.
 */
export interface ToolRow {
  readonly id: string;
  readonly icon: string;
  readonly label: string;
  /**
   * One line saying what the tool makes, or "" when its kind says none.
   */
  readonly description: string;
  readonly key: string;
  readonly group: ToolGroup;
  readonly pinned: boolean;
  /**
   * Select and Hand: always on the rail, with no pin toggle.
   */
  readonly fixed: boolean;
}

/**
 * The panel's rows for `slots` and the pinned ids: every slot whose name or description holds the
 * search (read as plain text, case blind, at most MAX_TOOL_SEARCH characters), in the slots' order.
 */
export function toolRows(
  slots: readonly RailSlot[],
  pinned: readonly string[],
  query: string,
): ToolRow[] {
  const needle = query.slice(0, MAX_TOOL_SEARCH).trim().toLocaleLowerCase();
  const on = new Set(pinned);
  return slots.flatMap((slot) => {
    const face = slot.face("select");
    const description = slot.description ?? "";
    const words = `${face.label}\n${description}`.toLocaleLowerCase();
    if (needle !== "" && !words.includes(needle)) return [];
    return [{
      id: slot.id,
      icon: face.icon,
      label: face.label,
      description,
      key: face.key ?? "",
      group: slot.group ?? "essentials",
      pinned: on.has(slot.id),
      fixed: slot.id === FIXED_SLOT,
    }];
  });
}

/**
 * The rows in the panel's groups, in the reference whiteboard's order, each group in the slots'
 * order; a group with no row is left out.
 */
export function toolGroups(
  rows: readonly ToolRow[],
): { readonly group: ToolGroup; readonly rows: readonly ToolRow[] }[] {
  return TOOL_GROUPS.flatMap((group) => {
    const inGroup = rows.filter((row) => row.group === group);
    return inGroup.length === 0 ? [] : [{ group, rows: inGroup }];
  });
}

/**
 * The pinned tools the panel's list can arrange, in rail order, Select and Hand left out.
 */
export function orderedRows(slots: readonly RailSlot[], pinned: readonly string[]): OrderRow[] {
  const byId = new Map(slots.map((slot) => [slot.id, slot]));
  return movableTools(pinned).flatMap((id) => {
    const slot = byId.get(id);
    if (slot === undefined) return [];
    const face = slot.face("select");
    return [{ id, icon: face.icon, label: face.label }];
  });
}

/**
 * The call a pin toggle runs for a row.
 */
export function toggleCall(row: ToolRow): PageCall {
  return { command: row.pinned ? "app.tool.unpin" : "app.tool.pin", input: { tool: row.id } };
}

/**
 * What a press on a row runs (fiveStars 07): its slot's own press, which arms the tool, a pin
 * when the tool is not on the rail, so it is there next time, and the panel closed.
 */
export function pickCalls(row: ToolRow, slot: RailSlot | undefined): PageCall[] {
  const press = slot?.press("select") ?? null;
  return [
    ...(press === null ? [] : [press]),
    ...(row.pinned || row.fixed ? [] : [{ command: "app.tool.pin", input: { tool: row.id } }]),
    { command: "app.tool.panel", input: { visible: false } },
  ];
}

/**
 * Gives the keyboard back to the rail's +, which opened the panel.
 */
function focusMore(): void {
  document.querySelector<HTMLElement>("[data-slot='tool-rail'] [data-more]")?.focus();
}

/**
 * How far below the top of the rail's column the panel starts: under the board island, which
 * sits at the same corner and is `island-size` tall, with `chrome-gap` between. At the top of
 * the column the island covered the panel's search field.
 */
export const TOOLS_PANEL_TOP = "calc(var(--island-size) + var(--chrome-gap))";

/**
 * The panel, open beside the rail, below the board island and as tall as the rail's column
 * allows.
 */
export const ToolsPanel = memo(function ToolsPanel(
  props: {
    readonly slots: readonly RailSlot[];
    readonly pinned: readonly string[];
    readonly run: (call: PageCall) => void;
    /**
     * The panel has closed and is drawn for its exit (menuExit.ts): inert, taking nothing.
     */
    readonly leaving?: boolean;
  },
): ReactNode {
  const translate = useTranslate();
  const [query, setQuery] = useState("");
  const { run, slots } = props;
  const groups = toolGroups(toolRows(slots, props.pinned, query));
  // With no search, the pinned tools can be arranged in their own list (ADR-0465).
  const orderRows = query.trim() === "" ? orderedRows(slots, props.pinned) : [];
  const close = () => {
    run({ command: "app.tool.panel", input: { visible: false } });
    focusMore();
  };
  const pick = (row: ToolRow) => {
    for (const call of pickCalls(row, slots.find((slot) => slot.id === row.id))) run(call);
  };
  return (
    <section
      aria-label={translate("tls.more")}
      data-tools-panel=""
      {...(props.leaving === true ? { [MENU_CLOSING_ATTRIBUTE]: "", inert: true } : {})}
      className="pointer-events-auto absolute bottom-0 z-[var(--z-raised)] w-[var(--tools-panel-width)]"
      style={{
        insetInlineStart: "calc(var(--island-size) + var(--chrome-gap))",
        top: TOOLS_PANEL_TOP,
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      <Nui.Surface
        variant="popover"
        className="nui-tools-panel flex h-full flex-col gap-[var(--space-2)]"
      >
        <div className="flex items-center gap-[var(--space-1)]">
          <Nui.Input
            type="search"
            size="default"
            icon="search"
            className="min-w-0 flex-1"
            placeholder={translate("tls.search")}
            aria-label={translate("tls.search")}
            autoFocus
            value={query}
            maxLength={MAX_TOOL_SEARCH}
            onChange={(event) => setQuery(event.target.value.slice(0, MAX_TOOL_SEARCH))}
          />
          <Nui.Button
            variant="ghost"
            size="icon-sm"
            icon="x"
            label={translate("u.close")}
            onClick={close}
          />
        </div>
        <div
          className="flex min-h-0 flex-1 flex-col gap-[var(--space-2)] overflow-y-auto"
          data-tools-groups=""
        >
          {orderRows.length < 2 ? null : <ToolsOrderList rows={orderRows} run={run} />}
          {groups.map(({ group, rows }) => (
            <ToolGroupList key={group} group={group} rows={rows} run={run} pick={pick} />
          ))}
          {groups.length === 0
            ? (
              <p className="m-0 px-[var(--space-2)] py-[var(--space-3)] text-small text-subtle-foreground">
                {translate("tls.noMatch")}
              </p>
            )
            : null}
        </div>
        <div className="flex justify-end">
          <Nui.Button
            variant="ghost"
            size="sm"
            label={translate("tls.reset")}
            onClick={() => run({ command: "app.tool.reset_layout", input: {} })}
          >
            {translate("tls.reset")}
          </Nui.Button>
        </div>
      </Nui.Surface>
    </section>
  );
});

/**
 * One group: its heading in `text-small` at 600, then its rows.
 */
function ToolGroupList(props: {
  readonly group: ToolGroup;
  readonly rows: readonly ToolRow[];
  readonly run: (call: PageCall) => void;
  readonly pick: (row: ToolRow) => void;
}): ReactNode {
  const heading = translate("tls.group", { group: props.group });
  return (
    <section aria-label={heading} data-tools-group={props.group}>
      <h3 className="m-0 px-[var(--space-2)] pb-[var(--space-1)] text-heading">{heading}</h3>
      <ul className="m-0 flex list-none flex-col p-0">
        {props.rows.map((row) => (
          <ToolRowItem key={row.id} row={row} run={props.run} pick={props.pick} />
        ))}
      </ul>
    </section>
  );
}

/**
 * One row: the tile, the name and description, the key and the pin toggle on hover and focus.
 */
function ToolRowItem(props: {
  readonly row: ToolRow;
  readonly run: (call: PageCall) => void;
  readonly pick: (row: ToolRow) => void;
}): ReactNode {
  const { row, run } = props;
  return (
    <li data-tool-row={row.id} data-pinned={row.pinned} className="nui-tools-row group relative">
      <button
        type="button"
        data-tool-pick={row.id}
        className="nui-tools-row__pick"
        onClick={() =>
          props.pick(row)}
      >
        <span className="nui-tools-row__tile" aria-hidden="true">
          <Nui.Icon name={row.icon} size="md" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="nui-tools-row__title truncate text-small">{row.label}</span>
          {row.description === ""
            ? null
            : <span className="truncate text-caption text-muted-foreground">{row.description}
            </span>}
        </span>
        {row.key === "" ? null : <Nui.Kbd keys={row.key} size="sm" />}
      </button>
      {row.fixed ? null : (
        <Nui.Button
          variant="ghost"
          size="icon-sm"
          icon="pin"
          className="nui-tools-row__pin"
          label={translate(row.pinned ? "tls.unpin" : "tls.pin", { name: row.label })}
          aria-pressed={row.pinned}
          data-pin-toggle={row.id}
          onClick={() => run(toggleCall(row))}
        />
      )}
    </li>
  );
}
