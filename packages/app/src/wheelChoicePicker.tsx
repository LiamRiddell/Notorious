/**
 * @module
 * The parts of the scroll wheel's choice, shared by the one-time banner and Settings (#2664, design
 * specification 4.18.7). The choice is the kit's segmented control, whose thumb slides between the
 * two sides; beside it a stack holds what each side does in one plain sentence, and Settings also
 * holds a demo that plays it on a few blocks (`MotionDemo`). The chosen layer of each stack slides in
 * from the side the thumb went to. The arrow keys move the choice, as in every radio group, and a
 * polite status says what the wheel does now, which is empty until the first change so a screen
 * reader hears a change and never the page opening. The words come from the host, the slice of
 * messages its screen waits for (ADR-0275), so this file says no id.
 *
 * ```mermaid
 * flowchart LR
 *   KEYS["Arrow key, press or Enter"] --> CHOOSE["choose: a different side"]
 *   CHOOSE --> THUMB["The thumb slides"]
 *   CHOOSE --> SWAP["Demo and sentence swap in"]
 *   CHOOSE --> STATUS["The status says what the wheel does now"]
 *   CHOOSE --> HOST["The host keeps it: app.view.wheel"]
 * ```
 */
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";
import { MotionDemo, SwapStack } from "@notorious/ui/react";
import { Nui } from "@notorious/ui/kit";
import type { WheelPreference } from "./wheelPreference.ts";

/**
 * One side of the choice: what the control says, and the sentence that says what the wheel does.
 */
export interface WheelSide {
  readonly label: string;
  readonly sentence: string;
}

/**
 * The words of both sides and of the group, from the host's slice of messages.
 */
export interface WheelWords {
  readonly group: string;
  readonly pans: WheelSide;
  readonly zooms: WheelSide;
}

/**
 * The two sides in the order they sit, the first at the start: Pans, then Zooms.
 */
export const WHEEL_SIDES: readonly WheelPreference[] = Object.freeze(["pans", "zooms"]);

/**
 * The kit icon of each side, the same the demo's chip draws.
 */
const SIDE_ICON: Readonly<Record<WheelPreference, string>> = Object.freeze({
  pans: "arrow-up-down",
  zooms: "zoom-in",
});

/**
 * The side a value from the control stands for: Zooms, or anything else as Pans.
 */
export function wheelSide(value: unknown): WheelPreference {
  return value === "zooms" ? "zooms" : "pans";
}

/**
 * Where a side sits in the stack: Pans first, Zooms second.
 */
export function wheelSideIndex(side: WheelPreference): number {
  return side === "zooms" ? 1 : 0;
}

/**
 * Whether a key press confirms the choice: Enter, outside an input method's composition and with no
 * modifier held, which the arrow keys and the tab key never are.
 */
export function confirmsWheelChoice(
  event: {
    readonly key: string;
    readonly isComposing?: boolean;
    readonly ctrlKey?: boolean;
    readonly metaKey?: boolean;
    readonly altKey?: boolean;
  },
): boolean {
  return event.key === "Enter" && event.isComposing !== true && event.ctrlKey !== true &&
    event.metaKey !== true && event.altKey !== true;
}

/**
 * What choosing `next` does while `current` is chosen: the side now chosen and the words the status
 * says, or null when `next` is the side already chosen (a press on it is not a change). Anything
 * that is not Zooms reads as Pans.
 */
export function wheelStep(
  current: WheelPreference,
  next: unknown,
  words: WheelWords,
): { readonly value: WheelPreference; readonly status: string } | null {
  const side = wheelSide(next);
  return side === current ? null : { value: side, status: words[side].sentence };
}

/**
 * The choice held by a screen: the value now, the function that changes it, and the words the
 * status says after a change. The value follows `kept`, what the device keeps, whenever that changes
 * (the zoom menu or an agent can change it while the screen is open), and moves at once when the
 * person chooses, before the keeping is heard back. The status is empty until the first change, and
 * a press on the side already chosen changes and says nothing. `onChange` hears each real change.
 */
export function useWheelChoice(
  kept: unknown,
  words: WheelWords,
  onChange: (side: WheelPreference) => void,
): {
  readonly value: WheelPreference;
  readonly choose: (next: unknown) => void;
  readonly status: string;
} {
  const [value, setValue] = useState<WheelPreference>(wheelSide(kept));
  const [seen, setSeen] = useState<WheelPreference>(wheelSide(kept));
  const [status, setStatus] = useState("");
  const keptSide = wheelSide(kept);
  // A change of the kept value is adopted in the same draw, so the thumb never shows the old side.
  if (keptSide !== seen) {
    setSeen(keptSide);
    setValue(keptSide);
  }
  const choose = (next: unknown) => {
    const step = wheelStep(value, next, words);
    if (step === null) return;
    setValue(step.value);
    setStatus(step.status);
    onChange(step.value);
  };
  return { value, choose, status };
}

/**
 * The segmented control of the two sides: the thumb slides between them, each side with its icon,
 * and the arrow keys move the choice. `describedBy` names the sentence of the chosen side.
 */
export function WheelSegments(
  props: {
    readonly words: WheelWords;
    readonly value: WheelPreference;
    readonly onChoose: (value: string) => void;
    readonly describedBy?: string;
    readonly fullWidth?: boolean;
    readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  },
): ReactNode {
  return (
    <Nui.SegmentedControl
      size="sm"
      label={props.words.group}
      fullWidth={props.fullWidth === true}
      items={WHEEL_SIDES.map((side) => ({
        value: side,
        label: props.words[side].label,
        icon: SIDE_ICON[side],
      }))}
      value={props.value}
      onValueChange={props.onChoose}
      {...(props.describedBy === undefined ? {} : { "aria-describedby": props.describedBy })}
      {...(props.onKeyDown === undefined ? {} : { onKeyDown: props.onKeyDown })}
    />
  );
}

/**
 * The sentences of both sides in one box, the chosen one shown. The `ids` are the sentences' ids, to
 * which the control's description points.
 */
export function WheelSentences(
  props: {
    readonly words: WheelWords;
    readonly value: WheelPreference;
    readonly ids: readonly [string, string];
    readonly className?: string;
    /**
     * Whether each sentence carries itself as its title, for a row where it may be cut short.
     */
    readonly titled?: boolean;
  },
): ReactNode {
  return (
    <SwapStack active={wheelSideIndex(props.value)} ids={props.ids}>
      {WHEEL_SIDES.map((side) => (
        <span
          key={side}
          className={props.className}
          {...(props.titled === true ? { title: props.words[side].sentence } : {})}
        >
          {props.words[side].sentence}
        </span>
      ))}
    </SwapStack>
  );
}

/**
 * The status that says what the wheel does now, drawn from the first frame and empty until a
 * change (a live region inserted with its text is not announced).
 */
export function WheelStatus(props: { readonly text: string }): ReactNode {
  return <span className="sr-only" role="status" aria-live="polite">{props.text}</span>;
}

/**
 * The whole choice for Settings: the control, under it the demo of each side in one box, and under
 * that the sentence. Every part keeps its size while the choice changes. `onChange` keeps the
 * choice.
 */
export function WheelChoiceSettings(
  props: {
    readonly words: WheelWords;
    readonly value: unknown;
    readonly onChange: (side: WheelPreference) => void;
  },
): ReactNode {
  const base = useId();
  const ids: readonly [string, string] = [`${base}-pans`, `${base}-zooms`];
  const choice = useWheelChoice(props.value, props.words, props.onChange);
  const described = ids[wheelSideIndex(choice.value)];
  return (
    <div
      className="flex max-w-[var(--dialog-width-md)] flex-col gap-[var(--space-3)]"
      data-wheel-choice="settings"
    >
      <WheelSegments
        words={props.words}
        value={choice.value}
        onChoose={choice.choose}
        {...(described === undefined ? {} : { describedBy: described })}
        fullWidth
      />
      <SwapStack active={wheelSideIndex(choice.value)}>
        {WHEEL_SIDES.map((side) => (
          <MotionDemo
            key={side}
            kind={side === "zooms" ? "zoom" : "pan"}
            playing={side === choice.value}
          />
        ))}
      </SwapStack>
      <WheelSentences
        words={props.words}
        value={choice.value}
        ids={ids}
        className="text-small text-muted-foreground"
      />
      <WheelStatus text={choice.status} />
    </div>
  );
}
