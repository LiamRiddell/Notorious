/**
 * @module
 * The zoom menu over the canvas controls' level (#137), as a design tool's: a field holding the
 * level, selected and focused, above the kit's Menu of Zoom in and Zoom out, Zoom to fit and Zoom
 * to selection, then Zoom to 50%, 100% and 200% with the level shown checked, Go to start view and
 * Show minimap (M), checked while the minimap shows: the minimap has no button in the card
 * (ADR-0462, the reference whiteboard's card holds five tools in 238 by 48), then the Scroll wheel
 * submenu, Pans the board or Zooms the board, with the choice checked (#2664, `app.view.wheel`).
 * Enter in the field glides to the level typed (`app.view.zoom_to`); a level outside 1% to 400% is
 * brought inside with a hint, the field not marked since the level was taken (#1321), and anything
 * that is not a level leaves the view, marks the field invalid and says so. Down
 * from the field goes to the rows, Up from the first row comes back, and Escape or a press outside
 * closes it.
 */
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { APP_KEY_MAP } from "./keyboard/appKeys.ts";
import { useMenuExit } from "./menuExit.ts";
import { translate, useTranslate } from "./language.ts";
import { type MenuEntry, menuEntryAt, menuRows } from "./overlays.tsx";
import { useAppStore } from "./store/appStore.ts";
import type { PageCall } from "./toolSlots.ts";
import { type LevelHint, levelText, MAX_LEVEL_TEXT, submitLevel } from "./zoomLevel.ts";

/**
 * The preset levels, in percent, as a design tool's.
 */
export const ZOOM_PRESETS = Object.freeze([50, 100, 200]);

/**
 * The zoom menu's rows, each a view command with the key that runs it: Zoom to selection dimmed
 * with nothing selected, Go to start view while the board has none (ADR-0088), and the preset
 * at the level shown checked.
 */
export function zoomEntries(
  run: (call: PageCall) => void,
  options: {
    readonly percent?: number;
    readonly selected?: boolean;
    readonly startView?: boolean;
    /**
     * Whether the minimap shows, which the Show minimap row is checked for (ADR-0462).
     */
    readonly minimap?: boolean;
    /**
     * What a mouse wheel does, which the Scroll wheel submenu checks: pans the board unless it says
     * zooms (#2664).
     */
    readonly wheel?: string;
  } = {},
): MenuEntry[] {
  // The key is read for the row's command as the keys run it; the row itself may add to it.
  const row = (
    label: string,
    command: string,
    input: object,
    icon?: string,
    extra: object = {},
  ): MenuEntry => {
    const kbd = APP_KEY_MAP.label(command, input);
    return {
      label,
      ...(icon === undefined ? {} : { icon }),
      ...(kbd === undefined ? {} : { kbd }),
      run: () => run({ command, input: { ...input, ...extra } }),
    };
  };
  // The menu's steps zoom about the middle: the pointer is on the menu, not the board.
  const middle = { anchor: "center" };
  const separator: MenuEntry = { label: "", separator: true };
  return [
    row(translate("zm.zoomIn"), "app.view.zoom_in", {}, "zoom-in", middle),
    row(translate("zm.zoomOut"), "app.view.zoom_out", {}, "zoom-out", middle),
    separator,
    row(translate("zm.fit"), "app.view.fit", {}, "maximize"),
    {
      ...row(translate("zm.selection"), "app.view.fit_selection", {}),
      disabled: options.selected !== true,
    },
    separator,
    ...ZOOM_PRESETS.map((preset): MenuEntry => ({
      ...row(translate("zm.preset", { percent: preset }), "app.view.zoom_to", {
        zoom: preset / 100,
      }),
      type: "radio",
      checked: options.percent === preset,
    })),
    separator,
    {
      ...row(translate("zm.home"), "app.view.home", {}, "home"),
      disabled: options.startView !== true,
    },
    separator,
    {
      ...row(translate("zm.minimap"), "app.view.minimap", {}, "map", {
        visible: options.minimap !== true,
      }),
      checked: options.minimap === true,
    },
    {
      label: translate("zm.wheel"),
      icon: "mouse-pointer-2",
      items: [
        { label: translate("zm.wheel.pans"), choice: "pans" },
        { label: translate("zm.wheel.zooms"), choice: "zooms" },
      ].map(({ label, choice }): MenuEntry => ({
        label,
        type: "radio",
        checked: (options.wheel === "zooms" ? "zooms" : "pans") === choice,
        run: () => run({ command: "app.view.wheel", input: { choice } }),
      })),
    },
  ];
}

/**
 * The zoom menu's panel: the kit's floating material, raised as every menu is, so the field and
 * the rows read as one menu. It is `menu-width` wide with a menu's padding, and the kit's Menu
 * inside it is drawn flat (`nui-menu-flat`), taking the width left inside that padding.
 */
const ZOOM_MENU_PANEL = "nui-float flex w-[var(--menu-width)] flex-col gap-[var(--space-1)] " +
  "p-[var(--menu-padding)]";

/**
 * The first row of the menu a key can reach, or null.
 */
function firstRow(holder: HTMLElement | null): HTMLElement | null {
  return holder?.querySelector<HTMLElement>(
    "[role^='menuitem']:not([aria-disabled='true'])",
  ) ?? null;
}

/**
 * The zoom menu: the field and the rows, drawn in the canvas controls' menu slot.
 */
export function ZoomMenu(
  props: {
    readonly percent: number;
    readonly run: (call: PageCall) => void;
    readonly selected: boolean;
    readonly startView: boolean;
    /**
     * Whether the minimap shows: the menu's Show minimap row is checked for it.
     */
    readonly minimap?: boolean;
    /**
     * The element that opened the menu, which a press does not count as outside.
     */
    readonly opener: HTMLElement | null;
    readonly onClose: (reason?: string) => void;
  },
): ReactNode {
  const { run, opener } = props;
  const translate = useTranslate();
  const holder = useRef<HTMLDivElement>(null);
  // The panel leaves as one over one beat before the card stops drawing it (menuExit.ts).
  const holdExit = useMenuExit();
  const hostClose = props.onClose;
  const onClose = useCallback(
    (reason?: string) => holdExit(holder.current, () => hostClose(reason)),
    [holdExit, hostClose],
  );
  const [text, setText] = useState(() => levelText(props.percent / 100));
  const [hint, setHint] = useState<LevelHint | null>(null);
  const hintId = useId();
  const wheel = useAppStore((state) => state.app?.preferences?.wheel);
  const entries = zoomEntries(run, { ...props, ...(wheel === undefined ? {} : { wheel }) });
  // The field opens focused with its level selected, so typing replaces it.
  useEffect(() => {
    const field = holder.current?.querySelector("input");
    field?.focus();
    field?.select();
  }, []);
  // A press outside the menu and its opener closes it.
  useEffect(() => {
    const press = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (holder.current?.contains(target) === true || opener?.contains(target) === true) return;
      onClose("outside");
    };
    document.addEventListener("pointerdown", press, true);
    return () => document.removeEventListener("pointerdown", press, true);
  }, [onClose, opener]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const done = submitLevel(text);
    if (done.kind === "refused") {
      setHint(done.hint);
      holder.current?.querySelector("input")?.select();
      return;
    }
    run({ command: "app.view.zoom_to", input: { zoom: done.zoom } });
    if (done.kind === "applied") {
      onClose("select");
      return;
    }
    setText(done.text);
    setHint(done.hint);
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const field = holder.current?.querySelector("input") ?? null;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose("escape");
      return;
    }
    if (event.key === "ArrowDown" && event.target === field) {
      event.preventDefault();
      event.stopPropagation();
      firstRow(holder.current)?.focus();
      return;
    }
    if (event.key === "ArrowUp" && event.target === firstRow(holder.current)) {
      event.preventDefault();
      event.stopPropagation();
      field?.focus();
      field?.select();
    }
  };
  // One floating panel holds the field and the kit's Menu, drawn flat inside it.
  return (
    <div
      ref={holder}
      className={ZOOM_MENU_PANEL}
      data-elevation="raised"
      data-menu-panel=""
      data-zoom-menu=""
      onKeyDownCapture={keys}
    >
      <form onSubmit={submit} className="flex flex-col gap-[var(--space-1)]">
        <Nui.Input
          size="sm"
          value={text}
          onChange={(event) => {
            setText(event.currentTarget.value.slice(0, MAX_LEVEL_TEXT * 4));
            setHint(null);
          }}
          aria-label={translate("zm.level")}
          inputMode="decimal"
          autoComplete="off"
          invalid={hint?.invalid === true}
          aria-describedby={hint === null ? undefined : hintId}
        />
        {hint === null ? null : (
          <p
            id={hintId}
            className="px-[var(--space-1)] text-caption text-muted-foreground"
            role="status"
            data-level-hint={hint.invalid ? "invalid" : "status"}
          >
            {hint.text}
          </p>
        )}
      </form>
      <Nui.Menu
        items={menuRows(entries)}
        label={translate("zm.zoom")}
        className="nui-menu-flat"
        autoFocus={false}
        onSelect={(value) => {
          menuEntryAt(entries, value)?.run?.();
        }}
        onClose={(reason) => onClose(reason)}
      />
    </div>
  );
}
