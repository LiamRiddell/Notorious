/**
 * @module
 * The Present button in the people island (ADR-0462), at the island's end beside Comments, as
 * the reference whiteboard's board has it: one 40 px control that runs `app.view.present`, which
 * presents the board's frames as slides. It is drawn only while the open board has a frame to
 * present; on a board without one there is no button, and the island holds the people and Comments
 * alone. The plugin offers it through `presenceTrailing`, so the core's island knows nothing of
 * presenting.
 */
import type { ReactNode } from "react";
import type { PageCall, PresenceViewProps } from "@notorious/app/plugin";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "./presentationsWords.ts";
import { useSlideCount } from "./slideCount.ts";

/**
 * The command the button runs.
 */
export const PRESENT_COMMAND = "app.view.present";

/**
 * What pressing the button asks: to present from the first slide, naming no frame.
 */
export function presentCall(): PageCall {
  return { command: PRESENT_COMMAND, input: {} };
}

/**
 * The button for a board with `slides` slides: nothing when there are none, else the control that
 * presents them from the first.
 */
export function PresentButton(
  props: {
    readonly slides: number;
    readonly run: (call: PageCall) => void;
  },
): ReactNode {
  const translate = useTranslate();
  if (!(props.slides > 0)) return null;
  return (
    <span className="inline-flex" data-present-button="">
      <Nui.Button
        variant="ghost"
        size="icon-lg"
        icon="presentation"
        label={translate("pres.start")}
        onClick={() => props.run(presentCall())}
      />
    </span>
  );
}

/**
 * The Present button beside the people on the board, over the open board's slide count.
 */
export function PresentPresence(props: PresenceViewProps): ReactNode {
  const slides = useSlideCount();
  return <PresentButton slides={slides} run={props.run} />;
}
