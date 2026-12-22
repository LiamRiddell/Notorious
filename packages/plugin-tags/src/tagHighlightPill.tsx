/**
 * @module
 * What the board shows while a tag highlight is on (#987, ADR-0236): a pill at the top middle,
 * under where the Following pill sits, saying which tags are highlighted, with Clear, so a person
 * knows why the board is faint. It is announced politely when it appears, and nothing is drawn
 * while no highlight is on. It reads the highlight the open board's part keeps
 * (`tagHighlightShown.ts`).
 */
import { memo, type ReactNode } from "react";
import type { Tag } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import { BannerSlot, type BoardViewProps } from "@notorious/app/plugin";
import { translate, useTranslate } from "./tagsWords.ts";
import { useHighlighted } from "./tagHighlightShown.ts";

/**
 * How many tag names the pill lists before it counts the rest.
 */
export const HIGHLIGHT_NAMES_SHOWN = 3;

/**
 * What the pill says: "Highlighting" and the tags' names, the first HIGHLIGHT_NAMES_SHOWN of them
 * and then how many more.
 */
export function highlightText(tags: readonly Tag[]): string {
  const names = tags.slice(0, HIGHLIGHT_NAMES_SHOWN).map((tag) => tag.name);
  const more = tags.length - names.length;
  return translate(
    more > 0 ? "hil.hlMore" : "hil.hl",
    {
      names: names.join(", "),
      count: more,
    },
  );
}

/**
 * The pill, while a tag highlight is on; Clear runs `app.view.highlight_tags` with no tags. It is
 * one of the tags plugin's board views, drawn over the board while the plugin is on.
 */
export const TagHighlightPill = memo(function TagHighlightPill(
  props: BoardViewProps,
): ReactNode {
  const translate = useTranslate();
  const tags = useHighlighted();
  if (tags.length === 0) return null;
  const text = highlightText(tags);
  return (
    <BannerSlot name="tags">
      <div
        data-tag-highlight=""
        role="status"
        aria-live="polite"
        data-shape="pill"
        className="nui-float nui-banner-pill flex items-center gap-[var(--space-2)] py-[var(--space-1)] pe-[var(--space-1)] ps-[var(--space-3)] text-popover-foreground"
      >
        <span className="truncate text-body-medium" title={tags.map((tag) => tag.name).join(", ")}>
          {text}
        </span>
        <Nui.Button
          size="sm"
          variant="ghost"
          onClick={() => props.run({ command: "app.view.highlight_tags", input: { tags: [] } })}
        >
          {translate("hil.clear")}
        </Nui.Button>
      </div>
    </BannerSlot>
  );
});
