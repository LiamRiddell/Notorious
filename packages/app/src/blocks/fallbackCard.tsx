/**
 * @module
 * The cards drawn in place of a kind's own (#95, ADR-0122): an outline for a block this build
 * cannot draw, a kind it does not know, which only a broken or hostile page bridge sends; and the
 * failed card for a kind's card or editor that threw while drawing, which names the kind and
 * offers Reload block. Both are the size of the block and read only, so the board stays usable
 * and nothing typed is lost: the board still holds the block's text.
 */
import { type ReactNode, useContext } from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "../language.ts";
import { CardActionsContext } from "./shared/cardActions.ts";
import type { CardBodyProps, SceneBlock } from "./shared/contract.ts";
import { side } from "./shared/cardSide.ts";

/**
 * The fallback card: an outline, with the reason for assistive technology.
 */
export function FallbackCard(props: CardBodyProps): ReactNode {
  const { block } = props;
  const translate = useTranslate();
  return (
    <div
      role="img"
      aria-label={translate("failed.cannotShow")}
      className="rounded-xl border border-border"
      style={{ width: side(block.w), height: side(block.h) }}
    />
  );
}

/**
 * The failed card: the block's outline holding the kit's danger notice, "This note could not be
 * shown", and its Reload block action, which runs `app.block.reload` for the block.
 */
export function FailedCard(
  props: { readonly block: SceneBlock; readonly noun: string },
): ReactNode {
  const { block, noun } = props;
  const actions = useContext(CardActionsContext);
  const translate = useTranslate();
  const failed = translate("failed.card", { kind: noun });
  return (
    <div
      role="group"
      aria-label={failed}
      data-failed-card={block.id}
      className="flex items-start overflow-hidden rounded-xl border border-border bg-card p-[var(--space-2)]"
      style={{ width: side(block.w), height: side(block.h) }}
    >
      <div className="pointer-events-auto min-w-0" data-edit-keep="">
        <Nui.Notice
          tone="danger"
          icon
          title={failed}
          action={translate("failed.reload")}
          onAction={() => actions.run("app.block.reload", { block: block.id })}
        />
      </div>
    </div>
  );
}
