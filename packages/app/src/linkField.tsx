/**
 * @module
 * Link to's field and the question before a new site opens (#226, ADR-0119). The field is a small
 * input just above the context toolbar, never a dialog: Enter links the blocks it was opened on
 * with `board.block.link`, Escape closes it, and Enter on an empty field takes the link away. An
 * address no block may hold is refused in the field, naming what may be. The question names the
 * address and its site in ASCII, so a look-alike host reads as what it is; Open trusts the site
 * for the rest of the session and asks the core to open it.
 */
import { readHref } from "@notorious/protocol";
import { SIZE, SPACING } from "@notorious/ui";
import { Nui } from "@notorious/ui/kit";
import { rowActions } from "./buttonRow.tsx";
import { type KeyboardEvent, type ReactNode, useState } from "react";
import type { LinkAsk } from "./blockHrefs.ts";
import { inSlice } from "./inSlice.tsx";
import { useTranslate } from "./language.ts";
import { useBoardStore } from "./store/boardStore.ts";
import type { PageCall } from "./toolSlots.ts";
import { WithMessages } from "./withMessages.tsx";

/**
 * How far above the context toolbar the field sits, and the nearest it comes to the window's
 * edges: `space-2`.
 */
const FIELD_GAP = SPACING["space-2"];

/**
 * The field's height: a `control-sm` input inside the popover's `space-2` padding.
 */
const FIELD_HEIGHT = SIZE["control-sm"] + 2 * SPACING["space-2"];

/**
 * Where the field goes with no context toolbar on screen: clear of the tool rail, and
 * `space-16` from the top, level with the board's panels.
 */
const NO_TOOLBAR: { readonly left: number; readonly top: number } = {
  left: SPACING["space-16"] + SPACING["space-8"],
  top: SPACING["space-16"],
};

/**
 * Where the field goes: above the context toolbar when it is shown, else at the top of the board.
 * `bar` is the toolbar's box on screen, or undefined when none is shown; a box with a coordinate
 * that is not a finite number counts as none.
 */
export function fieldPlace(
  bar: { readonly left: number; readonly top: number } | undefined,
): { readonly left: number; readonly top: number } {
  if (bar === undefined || !Number.isFinite(bar.left) || !Number.isFinite(bar.top)) {
    return NO_TOOLBAR;
  }
  return {
    left: Math.max(FIELD_GAP, bar.left),
    top: Math.max(FIELD_GAP, bar.top - FIELD_GAP - FIELD_HEIGHT),
  };
}

/**
 * The context toolbar's box on screen, or undefined while it is hidden.
 */
function toolbarBox(): DOMRect | undefined {
  return document.querySelector("[data-context-toolbar][data-visible='true']")
    ?.getBoundingClientRect();
}

/**
 * The Link to field, while it is open (the board store's `linkEditing`).
 */
export function LinkField(props: { run(call: PageCall): void }): ReactNode {
  const editing = useBoardStore((state) => state.linkEditing);
  if (editing === null) return null;
  return (
    <WithMessages slice="fields">
      <OpenLinkField
        key={editing.ids.join(",")}
        ids={editing.ids}
        start={editing.href}
        run={props.run}
      />
    </WithMessages>
  );
}

/**
 * The open field over `ids`, starting with `start` typed.
 */
function OpenLinkField(
  props: { readonly ids: readonly string[]; readonly start: string; run(call: PageCall): void },
): ReactNode {
  const translate = useTranslate();
  const [text, setText] = useState(props.start);
  const [refused, setRefused] = useState(false);
  const close = () => useBoardStore.getState().setLinkEditing(null);
  const save = () => {
    const typed = text.trim();
    if (typed !== "" && readHref(typed) === undefined) {
      setRefused(true);
      return;
    }
    props.run({
      command: "board.block.link",
      input: { ids: props.ids, href: typed === "" ? null : typed },
    });
    close();
  };
  // Enter saves and Escape closes here, before the board hears either.
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Enter") save();
    else close();
  };
  const place = fieldPlace(toolbarBox());
  return (
    <div
      data-link-field=""
      data-elevation="raised"
      className="nui-float fixed z-[var(--z-popover)] flex flex-col gap-[var(--space-1)] p-[var(--space-3)] text-popover-foreground"
      style={{ left: place.left, top: place.top, width: "var(--field-popover-width)" }}
    >
      <Nui.Input
        aria-label={translate("fields.link.label")}
        icon="link"
        size="sm"
        type="url"
        value={text}
        placeholder={translate("fields.link.placeholder")}
        autoFocus
        invalid={refused}
        onChange={(event) => {
          setText(event.target.value);
          setRefused(false);
        }}
        onKeyDown={keys}
      />
      {refused
        ? (
          <p role="alert" className="px-[var(--space-1)] text-small text-destructive">
            {translate("fields.link.refused")}
          </p>
        )
        : null}
    </div>
  );
}

/**
 * The question before a site not asked about this session opens (the board store's `linkAsk`).
 */
export function LinkQuestion(props: { open(href: string): void }): ReactNode {
  const ask = useBoardStore((state) => state.linkAsk);
  if (ask === null) return null;
  return <OpenLinkQuestion ask={ask} open={props.open} />;
}

/**
 * The question for `ask`, drawn once its words have arrived.
 */
const OpenLinkQuestion = inSlice("fields", AskAboutLink);

/**
 * The question for `ask`: Open trusts its site for the session and opens it; Cancel does nothing.
 */
function AskAboutLink(props: { readonly ask: LinkAsk; open(href: string): void }): ReactNode {
  const translate = useTranslate();
  const store = () => useBoardStore.getState();
  const close = () => store().setLinkAsk(null);
  const open = translate("fields.link.open");
  return (
    <Nui.Dialog
      title={translate("fields.link.askTitle")}
      description={translate("fields.link.askDescription", { site: props.ask.site })}
      icon="link"
      size="sm"
      actions={rowActions([open, translate("fields.link.cancel")])}
      onAction={(value) => {
        close();
        if (value !== open) return;
        store().trustSite(props.ask.site);
        props.open(props.ask.href);
      }}
      onClose={close}
    >
      <p className="break-all text-mono" data-link-address="">{props.ask.href}</p>
    </Nui.Dialog>
  );
}
