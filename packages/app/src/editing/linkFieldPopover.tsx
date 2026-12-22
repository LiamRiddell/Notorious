/**
 * @module
 * The link field drawn under the text it links (#170, ADR-0121): a small popover, not a dialog
 * that takes the screen, holding the address with the keyboard in it. Enter sets the link, an
 * empty field takes it away, Remove is offered while the run has a link, and Escape or a press
 * away closes it with nothing changed. An address the link rule refuses stays in the field, the
 * field drawn as invalid and the reason under it. It belongs to the edit, so a press on it never
 * ends the edit.
 */
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Nui } from "@notorious/ui/kit";
import { MAX_LINK } from "@notorious/protocol";
import { useTranslate } from "../language.ts";
import type { LinkFields, LinkFieldView } from "./linkFields.ts";

/**
 * The part of a board's link fields the popover reads and answers.
 */
export type LinkFieldSource = Pick<
  LinkFields,
  "current" | "subscribe" | "apply" | "remove" | "cancel"
>;

/**
 * The link field while one is open, drawn afresh for each Ctrl+K.
 */
export function LinkFieldLayer(props: { readonly fields: LinkFieldSource }): ReactNode {
  const { fields } = props;
  const shown = useSyncExternalStore(fields.subscribe, fields.current, fields.current);
  return shown === null ? null : <LinkField key={shown.id} shown={shown} fields={fields} />;
}

/**
 * One open link field: its address as typed, filled with the link's address, or with the
 * clipboard's once it is read, unless something was typed first.
 */
function LinkField(
  props: { readonly shown: LinkFieldView; readonly fields: LinkFieldSource },
): ReactNode {
  const { shown, fields } = props;
  const translate = useTranslate();
  const [typed, setTyped] = useState(shown.value ?? "");
  const touched = useRef(false);
  useEffect(() => {
    if (shown.offered !== null && !touched.current) setTyped(shown.offered);
  }, [shown.offered]);
  return (
    <div className="pointer-events-auto" data-edit-keep="" data-link-field="">
      <Nui.Popover
        label={translate("bar.link")}
        anchor={shown.anchor}
        placement="bottom-start"
        surface="glass"
        padding="sm"
        width={320}
        onClose={() => fields.cancel()}
      >
        <div className="flex items-center gap-[var(--space-2)]">
          <Nui.Input
            type="url"
            size="sm"
            autoFocus
            placeholder={translate("linkPopover.placeholder")}
            aria-label={translate("linkPopover.address")}
            maxLength={MAX_LINK + 64}
            value={typed}
            invalid={shown.refusal !== null}
            onChange={(event) => {
              touched.current = true;
              setTyped(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              fields.apply(typed);
            }}
          />
          {shown.value === null
            ? null
            : (
              <Nui.Button variant="ghost" size="sm" onClick={() => fields.remove()}>
                {translate("linkPopover.remove")}
              </Nui.Button>
            )}
        </div>
        {shown.refusal === null
          ? null
          : (
            <p className="mt-[var(--space-2)] text-small text-destructive" role="alert">
              {shown.refusal}
            </p>
          )}
      </Nui.Popover>
    </div>
  );
}
