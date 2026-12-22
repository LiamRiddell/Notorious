/**
 * @module
 * The context chips (agent chat step 5, docs/features/agent-chat.md sections 5.19, 5.20 and 10.1):
 * the row of what the agent can see inside the composer. A chip is a toggle that pins it, with a
 * remove button that shows on hover and focus; the row is one `toolbar` stop with arrow keys, Home
 * and End, Delete to remove and P to pin; three chips show and the rest fold into "+N", a menu with
 * Pin and Remove for each. Every chip is drawn from kit tokens in every state (live, pinned,
 * warning, hover, focus, pressed), and a name from the vault is drawn as text, never as markup.
 * Each press runs a registered command through `onRun`, so a chip does nothing a command does not.
 *
 * ```mermaid
 * flowchart LR
 *   DERIVED["deriveContext: chips"] --> ROW["ChipRow: toolbar, one tab stop"]
 *   ROW --> CHIP["ContextChip x3: pin toggle, remove"]
 *   ROW --> MORE["OverflowChip +N: menu of Pin and Remove"]
 *   CHIP -->|"app.chat.context.pin / remove"| RUN["runChatCommand"]
 *   MORE --> RUN
 * ```
 */
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { animateSurface, DURATION, motionPolicy } from "@notorious/ui/motion";
import { type AiAgentTranslate, useTranslate } from "./aiAgentWords.ts";
import { MAX_VISIBLE_CHIPS } from "./chatContext.ts";
import type { ChipKind, ContextChipData } from "./chatContext.ts";
import { chipLabel } from "./chatContextWords.ts";
import { useLeaving } from "./chipPresence.ts";

/**
 * The kit icon of each kind of chip.
 */
const KIND_ICONS: Readonly<Record<ChipKind, string>> = Object.freeze({
  selection: "mouse-pointer-2",
  frame: "frame",
  board: "layout-dashboard",
  project: "folder",
  vault: "database",
  block: "sticky-note",
  view: "maximize",
});

/**
 * What a chip does, as the registered command and its input.
 */
export type ChipRun = (command: string, input: Readonly<Record<string, unknown>>) => void;

/**
 * The command a press on a chip's body runs: pin it, or take its pin off.
 */
export function pinRequest(chip: ContextChipData): Readonly<Record<string, unknown>> {
  return { chip: chip.id, pinned: !chip.pinned };
}

/**
 * The chip a key press names: its body button's chip id, from the element the press came from.
 */
function chipIdOf(target: EventTarget | null): string | null {
  if (!(target instanceof HTMLElement)) return null;
  return target.closest<HTMLElement>("[data-context-chip]")?.getAttribute("data-context-chip") ??
    null;
}

/**
 * The classes of a chip's box in each state. Fill, edge and ring are kit tokens; hover and focus
 * show the remove button, and a pinned chip is filled where a live one is dashed.
 */
function chipClasses(chip: ContextChipData): string {
  const base =
    "group relative inline-flex h-[var(--chip-md)] min-w-0 max-w-full items-center rounded-lg " +
    "text-[length:var(--text-label-size)] leading-[var(--text-label-line)] text-foreground " +
    "border-[length:var(--stroke-hairline)] transition-colors";
  if (chip.warning) {
    return `${base} border-solid border-foreground border-[length:var(--stroke-emphasis)] bg-card`;
  }
  if (chip.pinned) {
    return `${base} border-solid border-transparent bg-muted hover:border-[var(--border-strong)]`;
  }
  return `${base} border-dashed border-[var(--border-strong)] bg-transparent hover:bg-muted`;
}

/**
 * The body button's classes: the whole chip, padded `space-2`, with the kit's focus ring.
 */
const BODY_CLASSES =
  "flex h-full min-w-0 max-w-full items-center gap-[var(--space-1-5)] rounded-lg bg-transparent " +
  "px-[var(--space-2)] text-start text-inherit outline-none cursor-pointer " +
  "focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-selection " +
  "active:bg-accent";

/**
 * The remove button's classes: hidden until the chip is hovered or holds the keyboard, then over
 * the chip's end in a `hit-target-min` square.
 */
const REMOVE_CLASSES =
  "absolute inset-y-0 end-0 flex min-w-[var(--hit-target-min)] items-center justify-center " +
  "rounded-lg bg-inherit text-muted-foreground outline-none cursor-pointer opacity-0 " +
  "transition-opacity hover:text-foreground focus-visible:opacity-100 " +
  "focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-selection " +
  "group-hover:opacity-100 group-focus-within:opacity-100 active:text-foreground";

/**
 * One chip: a toggle that pins it, the follow or pin mark, and its remove button. Its full label is
 * its name and its tooltip, and what it is (pinned, follows the selection) is its description.
 */
export function ContextChip(
  props: {
    readonly chip: ContextChipData;
    readonly leaving: boolean;
    readonly tabStop: boolean;
    readonly run: ChipRun;
    readonly translate: AiAgentTranslate;
  },
): ReactNode {
  const { chip, translate } = props;
  const label = chipLabel(chip.label, translate);
  const state = chip.pinned
    ? translate("agentChat.chip.pinned")
    : chip.live && chip.kind === "selection"
    ? translate("agentChat.chip.live")
    : "";
  const descriptionId = useId();
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (box.current === null) return;
    void animateSurface(box.current, props.leaving ? "row.remove" : "row.add");
  }, [props.leaving]);
  return (
    <span
      ref={box}
      data-context-chip={chip.id}
      data-kind={chip.kind}
      data-live={chip.live ? "" : undefined}
      data-pinned={chip.pinned ? "" : undefined}
      data-warning={chip.warning ? "" : undefined}
      data-leaving={props.leaving ? "" : undefined}
      inert={props.leaving}
      className={chipClasses(chip)}
      style={props.leaving ? { pointerEvents: "none" } : undefined}
    >
      <button
        type="button"
        data-chip-body=""
        className={BODY_CLASSES}
        aria-pressed={chip.pinned}
        aria-label={label}
        aria-describedby={state === "" ? undefined : descriptionId}
        data-tip={label}
        tabIndex={props.tabStop ? 0 : -1}
        onClick={() => props.run("app.chat.context.pin", pinRequest(chip))}
      >
        <Nui.Icon name={chip.warning ? "triangle-alert" : KIND_ICONS[chip.kind]} size="sm" />
        <span className="min-w-0 truncate" dir="auto">{label}</span>
        {chip.pinned
          ? <Nui.Icon name="pin" size="xs" />
          : chip.live && chip.kind === "selection"
          ? <Nui.Icon name="refresh-cw" size="xs" />
          : null}
      </button>
      {state === "" ? null : <span id={descriptionId} hidden>{state}</span>}
      <button
        type="button"
        data-chip-remove=""
        className={REMOVE_CLASSES}
        aria-label={`${translate("agentChat.chip.remove")}: ${label}`}
        data-tip={translate("agentChat.chip.remove")}
        tabIndex={-1}
        onClick={() => props.run("app.chat.context.remove", { chip: chip.id })}
      >
        <Nui.Icon name="x" size="xs" />
      </button>
    </span>
  );
}

/**
 * The classes of the "+N" chip: the size of a chip, `muted`, with the kit's focus ring.
 */
const MORE_CLASSES = "inline-flex h-[var(--chip-md)] items-center rounded-lg border-0 bg-muted " +
  "px-[var(--space-2)] text-[length:var(--text-label-size)] leading-[var(--text-label-line)] " +
  "text-foreground outline-none cursor-pointer hover:bg-accent active:bg-accent " +
  "focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-selection";

/**
 * The "+N" chip and the menu it opens: each folded chip with Pin and Remove. Escape closes the menu
 * and gives the keyboard back to the chip; a press outside closes it.
 */
export function OverflowChip(
  props: {
    readonly chips: readonly ContextChipData[];
    readonly tabStop: boolean;
    readonly run: ChipRun;
    readonly translate: AiAgentTranslate;
  },
): ReactNode {
  const { translate } = props;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    const away = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !menu.current?.contains(target) && target !== button.current) {
        setOpen(false);
      }
    };
    globalThis.addEventListener("pointerdown", away, true);
    return () => globalThis.removeEventListener("pointerdown", away, true);
  }, [open]);
  useEffect(() => {
    if (props.chips.length === 0) setOpen(false);
  }, [props.chips.length]);
  const close = () => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };
  const onMenuKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    const at = items.findIndex((item) => item === document.activeElement);
    const next = event.key === "ArrowDown" ? at + 1 : at - 1;
    items[(next + items.length) % items.length]?.focus({ preventScroll: true });
  };
  const more = translate("agentChat.chip.more", { count: props.chips.length });
  return (
    <span className="inline-flex shrink-0" data-chip-overflow="">
      <button
        ref={button}
        type="button"
        data-chip-more=""
        className={MORE_CLASSES}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={more}
        data-tip={more}
        tabIndex={props.tabStop ? 0 : -1}
        onClick={() => setOpen((was) => !was)}
      >
        <span dir="ltr">{`+${props.chips.length}`}</span>
      </button>
      {open
        ? (
          <OverflowMenu
            menu={menu}
            chips={props.chips}
            run={props.run}
            translate={translate}
            onKeyDown={onMenuKey}
          />
        )
        : null}
    </span>
  );
}

/**
 * The folded chips as a menu, under the "+N" chip.
 */
function OverflowMenu(
  props: {
    readonly menu: RefObject<HTMLDivElement | null>;
    readonly chips: readonly ContextChipData[];
    readonly run: ChipRun;
    readonly translate: AiAgentTranslate;
    readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  },
): ReactNode {
  const { translate } = props;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current !== null) void animateSurface(box.current, "menu.enter");
  }, []);
  return (
    <div
      ref={(element) => {
        box.current = element;
        props.menu.current = element;
      }}
      role="menu"
      aria-label={translate("agentChat.chip.moreMenu")}
      data-chip-menu=""
      onKeyDown={props.onKeyDown}
      className="absolute start-0 top-full z-[var(--z-float)] mt-[var(--space-1)] flex w-max max-w-[var(--prompt-box-width)] flex-col gap-[var(--space-0-5)] rounded-[var(--radius-island-item)] border-[length:var(--stroke-hairline)] border-solid border-border bg-popover p-[var(--space-1)] text-popover-foreground shadow-float"
    >
      {props.chips.map((chip) => {
        const label = chipLabel(chip.label, translate);
        return (
          <div key={chip.id} role="none" className="flex items-center gap-[var(--space-1)]">
            <span className="min-w-0 flex-1 truncate px-[var(--space-2)] text-[length:var(--text-label-size)]">
              {label}
            </span>
            <button
              type="button"
              role="menuitem"
              className={MENU_BUTTON}
              onClick={() => props.run("app.chat.context.pin", pinRequest(chip))}
            >
              {chip.pinned ? translate("agentChat.chip.unpin") : translate("agentChat.chip.pin")}
            </button>
            <button
              type="button"
              role="menuitem"
              className={MENU_BUTTON}
              onClick={() => props.run("app.chat.context.remove", { chip: chip.id })}
            >
              {translate("agentChat.chip.remove")}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/**
 * A button in the overflow menu, with every state of a ghost button.
 */
const MENU_BUTTON = "h-[var(--chip-sm)] rounded-lg border-0 bg-transparent px-[var(--space-2)] " +
  "text-[length:var(--text-label-size)] text-muted-foreground outline-none cursor-pointer " +
  "hover:bg-muted hover:text-foreground active:bg-accent " +
  "focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-selection";

/**
 * Where a key moves the keyboard in the row, from the focused stop `at` of `count` stops, for a
 * page written in `direction`: Home and End are the ends, and the arrows follow the reading
 * direction. Null for any other key.
 */
export function stopAfter(
  key: string,
  at: number,
  count: number,
  direction: "ltr" | "rtl",
): number | null {
  if (count === 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  const forward = direction === "rtl" ? "ArrowLeft" : "ArrowRight";
  const back = direction === "rtl" ? "ArrowRight" : "ArrowLeft";
  if (key === forward) return Math.min(count - 1, at + 1);
  if (key === back) return Math.max(0, at - 1);
  return null;
}

/**
 * The row of chips: a `toolbar` with one tab stop, the first three chips and "+N" for the rest.
 */
export function ChipRow(
  props: {
    readonly chips: readonly ContextChipData[];
    readonly run: ChipRun;
    readonly toField: () => void;
  },
): ReactNode {
  const translate = useTranslate();
  const row = useRef<HTMLDivElement>(null);
  const [stop, setStop] = useState(0);
  const retain = motionPolicy.reduced() ? 0 : DURATION["duration-fast"];
  const drawn = useLeaving(props.chips.slice(0, MAX_VISIBLE_CHIPS), retain);
  const folded = props.chips.slice(MAX_VISIBLE_CHIPS);
  const stops = (): HTMLElement[] => [
    ...(row.current?.querySelectorAll<HTMLElement>(
      "[data-context-chip]:not([data-leaving]) [data-chip-body], [data-chip-more]",
    ) ?? []),
  ];
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const all = stops();
    // The stop is the chip the press came from, so a press on its remove button counts as the chip.
    const owner = event.target instanceof HTMLElement
      ? event.target.closest("[data-context-chip]")
      : null;
    const at = Math.max(
      0,
      all.findIndex((item) =>
        owner === null ? item === event.target : item.closest("[data-context-chip]") === owner
      ),
    );
    const id = chipIdOf(event.target);
    const chip = props.chips.find((each) => each.id === id);
    if (chip !== undefined && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      const next = all[at + 1] ?? all[at - 1];
      props.run("app.chat.context.remove", { chip: chip.id });
      if (next === undefined) props.toField();
      else next.focus({ preventScroll: true });
      return;
    }
    if (chip !== undefined && !event.shiftKey && (event.key === "p" || event.key === "P")) {
      event.preventDefault();
      props.run("app.chat.context.pin", pinRequest(chip));
      return;
    }
    const to = stopAfter(
      event.key,
      at,
      all.length,
      document.documentElement.dir === "rtl" ? "rtl" : "ltr",
    );
    if (to === null) return;
    event.preventDefault();
    setStop(to);
    all[to]?.focus({ preventScroll: true });
  };
  const live = drawn.filter((each) => !each.leaving).length;
  const lastStop = Math.min(stop, Math.max(0, live + (folded.length > 0 ? 1 : 0) - 1));
  return (
    <div
      ref={row}
      role="toolbar"
      aria-label={translate("agentChat.chips")}
      data-chip-row=""
      className="flex min-w-0 flex-1 flex-nowrap items-center gap-[var(--space-2)]"
      onKeyDown={onKeyDown}
      onFocus={(event) => {
        const at = stops().findIndex((item) => item === event.target);
        if (at >= 0) setStop(at);
      }}
    >
      {drawn.map((each, index) => (
        <ContextChip
          key={each.item.id}
          chip={each.item}
          leaving={each.leaving}
          tabStop={index === lastStop && !each.leaving}
          run={props.run}
          translate={translate}
        />
      ))}
      {folded.length > 0
        ? (
          <OverflowChip
            chips={folded}
            tabStop={lastStop === live}
            run={props.run}
            translate={translate}
          />
        )
        : null}
    </div>
  );
}
