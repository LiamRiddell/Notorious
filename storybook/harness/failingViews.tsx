/**
 * @module
 * The kinds' views with one block's card made to throw (#95), for `Blocks/Failure`: the card of
 * the block named fails every time it is drawn until `healFailingCard` is called, so the story
 * shows the failed card, the board working around it, and Reload block bringing it back.
 */
import type { ReactNode } from "react";
import { viewOf } from "../../packages/app/src/blocks/registry.ts";
import type { ViewLookup } from "../../packages/app/src/blocks/viewLookup.ts";
import type {
  BlockKindView,
  CardBodyProps,
} from "../../packages/app/src/blocks/shared/contract.ts";
import { InvalidOperationError } from "@notorious/validation/errors";

/**
 * Whether the named card still throws.
 */
let failing = true;

/**
 * Makes the named card draw again as its kind draws it, once it is reloaded.
 */
export function healFailingCard(): void {
  failing = false;
}

/**
 * The registry's views, each kind's card throwing for the block `id` while `failing` holds.
 */
export function failingLookup(id: string): ViewLookup {
  failing = true;
  const made = new Map<string, BlockKindView>();
  return (kind) => {
    const view = viewOf(kind);
    if (view === undefined) return undefined;
    const known = made.get(view.kind);
    if (known !== undefined) return known;
    const Body = view.card.Body;
    function FailingBody(props: CardBodyProps): ReactNode {
      if (failing && props.block.id === id) {
        throw new InvalidOperationError({ message: `The card of ${id} was made to fail` });
      }
      return <Body {...props} />;
    }
    const failingView: BlockKindView = {
      ...view,
      card: { ...view.card, Body: FailingBody },
    };
    made.set(view.kind, failingView);
    return failingView;
  };
}
