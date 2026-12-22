/**
 * @module
 * The "On the rail" list of the More tools panel (ADR-0465): the pinned tools in rail order, each
 * with a grip, so the person can arrange the rail from the panel as well as on the rail itself.
 * A row is dragged to a new place, with a 2 pixel insertion line in the selection blue where it
 * will land and the other rows gliding aside (the panels' row motion, which holds still under
 * reduced motion). From the keyboard, Space on a grip picks the tool up, Up and Down move it one
 * place, Space drops it and Escape, or leaving the grip, puts it back; a polite live region says
 * every step in words. A drop is one `app.tool.reorder`, however far it went, and Ctrl+Z (Cmd+Z)
 * in the list undoes the last drops one at a time while the panel is open. Select and Hand is
 * not in the list: it is always first and cannot move.
 *
 * ```mermaid
 * flowchart LR
 *   GRIP["Grip: drag, or Space then arrows"] --> ORDER["toolsOrder.ts: the new order"]
 *   ORDER -->|"drop"| CALL["app.tool.reorder { tools }, once"]
 *   CALL --> RAIL["the rail and the vault's layout (ADR-0465)"]
 *   ORDER -->|"each step"| SAY["live region: name, place of count"]
 * ```
 */
import {
  type DragEvent,
  type KeyboardEvent,
  memo,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "./language.ts";
import { useRowMotion } from "./rowMotionHook.ts";
import type { PageCall } from "./toolSlots.ts";
import {
  dropStep,
  keyStep,
  ORDER_AT_REST,
  type OrderKey,
  type OrderState,
  type OrderStep,
  sameTools,
} from "./toolsOrder.ts";

/**
 * One pinned tool in the list.
 */
export interface OrderRow {
  readonly id: string;
  readonly icon: string;
  readonly label: string;
}

/**
 * The key a row is found by for the row motion.
 */
function rowKey(row: OrderRow): string {
  return row.id;
}

/**
 * Where a dragged row would land: beside which row, before or after it.
 */
interface DropPlace {
  readonly id: string;
  readonly position: "before" | "after";
}

/**
 * The key a keyboard event is for the list, or null for any other.
 */
function keyOf(event: KeyboardEvent<HTMLElement>): OrderKey | null {
  if (event.key === " " || event.key === "Spacebar") return "space";
  if (event.key === "ArrowUp") return "up";
  if (event.key === "ArrowDown") return "down";
  if (event.key === "Escape") return "escape";
  const undo = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;
  return undo && event.key.toLowerCase() === "z" ? "undo" : null;
}

/**
 * Every grip of the list, top down.
 */
function allGrips(list: HTMLElement | null): HTMLElement[] {
  return [...(list?.querySelectorAll<HTMLElement>("[data-tool-order-grip]") ?? [])];
}

/**
 * The grip of tool `id`, or null.
 */
function gripOf(list: HTMLElement | null, id: string): HTMLElement | null {
  return allGrips(list).find((grip) => grip.dataset["toolOrderGrip"] === id) ?? null;
}

/**
 * The pinned tools in rail order, to be arranged.
 */
export const ToolsOrderList = memo(function ToolsOrderList(
  props: {
    readonly rows: readonly OrderRow[];
    readonly run: (call: PageCall) => void;
  },
): ReactNode {
  const translate = useTranslate();
  const { run } = props;
  const list = useRef<HTMLUListElement | null>(null);
  const [order, setOrder] = useState<OrderState>(ORDER_AT_REST);
  const [dragged, setDragged] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropPlace | null>(null);
  const [said, setSaid] = useState("");
  const held = order.held;
  const ids = props.rows.map((row) => row.id);
  const byId = new Map(props.rows.map((row) => [row.id, row]));
  const nameOf = (id: string): string => byId.get(id)?.label ?? id;
  // The order shown: the keyboard's, while a tool is held in the air, else the rail's.
  const shownIds = held !== null && sameTools(held.order, ids) ? held.order : ids;
  const shown = shownIds.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
  // A tool that moves glides to its place; one the order added or lost fades (the panels' rows).
  useRowMotion(list, shown, rowKey, "data-tool-order-row");
  // The grip keeps the keyboard when its row moves.
  useLayoutEffect(() => {
    if (held === null) return;
    const grip = gripOf(list.current, held.id);
    if (grip !== null && document.activeElement !== grip) grip.focus();
  }, [held?.order]);
  // Applies a step: the new state, the one command it ends in, the words, the walk of focus.
  const apply = (step: OrderStep, at: number) => {
    setOrder(step.state);
    if (step.call !== null) run(step.call);
    if (step.say !== null) setSaid(translate(step.say.key, step.say.values));
    if (step.walk !== 0) allGrips(list.current)[at + step.walk]?.focus();
  };
  const finish = () => {
    setDragged(null);
    setDrop(null);
  };
  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    const id = dragged;
    const place = drop;
    finish();
    if (id === null || place === null) return;
    apply(dropStep(order, ids, id, place.id, place.position, nameOf), 0);
  };
  const onGripKey = (event: KeyboardEvent<HTMLElement>, id: string, at: number) => {
    const key = keyOf(event);
    if (key === null) return;
    const step = keyStep(order, ids, id, key, nameOf);
    if (!step.used) return;
    event.preventDefault();
    event.stopPropagation();
    apply(step, at);
  };
  return (
    <section
      aria-label={translate("tls.onRail")}
      data-tools-order=""
      data-tools-holding={held === null ? undefined : held.id}
    >
      <h3 className="m-0 px-[var(--space-2)] pb-[var(--space-1)] text-heading">
        {translate("tls.onRail")}
      </h3>
      <p id="tools-order-hint" className="sr-only">{translate("tls.orderHint")}</p>
      <ul
        ref={list}
        className="relative m-0 flex list-none flex-col p-0"
        onKeyDown={(event) => {
          // Ctrl+Z (Cmd+Z) in the list takes back the last drop, one at a time.
          if (keyOf(event) !== "undo") return;
          const id = ids[0];
          const step = id === undefined ? null : keyStep(order, ids, id, "undo", nameOf);
          if (step === null || !step.used) return;
          event.preventDefault();
          event.stopPropagation();
          apply(step, 0);
        }}
        onDrop={onDrop}
        onDragOver={(event) => event.preventDefault()}
      >
        {shown.map((row, at) => (
          <li
            key={row.id}
            data-tool-order-row={row.id}
            data-held={held?.id === row.id ? "" : undefined}
            data-dragging={dragged === row.id ? "" : undefined}
            draggable
            className="nui-tools-row relative"
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", row.id);
              setDragged(row.id);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              const box = event.currentTarget.getBoundingClientRect();
              setDrop({
                id: row.id,
                position: event.clientY < box.top + box.height / 2 ? "before" : "after",
              });
            }}
            onDragEnd={finish}
          >
            <div className="nui-tools-row__pick" data-tool-order-label="">
              <button
                type="button"
                data-tool-order-grip={row.id}
                aria-label={translate("tls.grip", { name: row.label })}
                aria-describedby="tools-order-hint"
                aria-pressed={held?.id === row.id}
                className="nui-tools-row__grip"
                onKeyDown={(event) => onGripKey(event, row.id, at)}
                onBlur={() => apply(keyStep(order, ids, row.id, "blur", nameOf), at)}
                // Space and Enter are the keyboard's, handled on key down; a click does nothing.
                onClick={(event) => event.preventDefault()}
              >
                <Nui.Icon name="grip-vertical" size="sm" />
              </button>
              <span className="nui-tools-row__tile" aria-hidden="true">
                <Nui.Icon name={row.icon} size="md" />
              </span>
              <span className="nui-tools-row__title min-w-0 flex-1 truncate text-small">
                {row.label}
              </span>
            </div>
            {drop?.id === row.id && dragged !== null && dragged !== row.id
              ? (
                <span
                  aria-hidden="true"
                  data-tools-insertion={drop.position}
                  className={`pointer-events-none absolute inset-x-[var(--space-2)] z-[var(--z-panel)] h-[calc(var(--space-unit)*0.5)] rounded-full bg-selection ${
                    drop.position === "before" ? "-top-px" : "-bottom-px"
                  }`}
                />
              )
              : null}
          </li>
        ))}
      </ul>
      <p role="status" aria-live="polite" className="sr-only" data-tools-order-said="">{said}</p>
    </section>
  );
});
