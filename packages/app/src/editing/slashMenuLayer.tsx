/**
 * @module
 * The slash menu drawn under the slash (#489, ADR-0262): the kit's Menu over the board, anchored
 * to the slash in the text, one row for each kind the block can become, the chosen one marked.
 * The keyboard stays in the text, which moves the choice and picks it (slashMenu.ts); a click on a
 * row picks it too. It belongs to the edit, so a press on it never ends the edit.
 */
import { type ReactNode, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "../language.ts";
import { MENU_CLOSING_ATTRIBUTE, useLeaving } from "../menuExit.ts";
import type { SlashMenus } from "./slashMenus.ts";

/**
 * The part of a board's slash menu the layer reads and answers.
 */
export type SlashMenuSource = Pick<SlashMenus, "current" | "subscribe" | "choose" | "dismiss">;

/**
 * The slash menu while one is open.
 */
export function SlashMenuLayer(props: { readonly menus: SlashMenuSource }): ReactNode {
  const { menus } = props;
  const translate = useTranslate();
  const open = useSyncExternalStore(menus.subscribe, menus.current, menus.current);
  // Closed by its store, the menu is drawn leaving for one beat (menuExit.ts).
  const { shown, leaving } = useLeaving(open);
  const holder = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = holder.current?.querySelector(".nui-menu");
    if (leaving && menu instanceof HTMLElement) {
      menu.setAttribute(MENU_CLOSING_ATTRIBUTE, "");
      menu.setAttribute("inert", "");
    }
  }, [leaving]);
  if (shown === null) return null;
  return (
    <div ref={holder} className="pointer-events-auto" data-edit-keep="" data-slash-menu="">
      <Nui.Menu
        label={translate("edit.turnInto")}
        variant="glass"
        width={200}
        anchor={shown.anchor}
        placement="bottom-start"
        autoFocus={false}
        items={shown.choices.map((choice, index) => ({
          label: choice.label,
          icon: choice.icon,
          value: choice.kind,
          active: index === shown.chosen,
        }))}
        onSelect={(value) => menus.choose(value)}
        onClose={(reason) => {
          if (reason !== "select") menus.dismiss();
        }}
      />
    </div>
  );
}
