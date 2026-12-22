/**
 * @module
 * The timer's setup (#1908): a popover drawn from the island's place on the floating material at
 * `radius-island`, padded `space-3`, with minutes (0 to 360) and seconds (0 to 59) fields, presets
 * of 1, 3, 5, 10 and 15 minutes as chips, a Chime switch kept on the device, and Start as the
 * primary button. Enter starts, Escape closes and focus returns to where it was. A length under 10
 * seconds or over 6 hours is refused with its reason in the field, and nothing starts. It enters
 * and leaves as the island does (`island.enter`).
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["Ctrl+Alt+T, View, Timer"] --> SETUP["TimerSetup"]
 *   SETUP -->|"a preset chip"| FIELDS["Minutes and seconds"]
 *   FIELDS -->|"Enter or Start: readSetup ok"| START["app.timer.start"]
 *   FIELDS -->|"readSetup problem"| ERROR["the reason, in the field"]
 *   SETUP -->|"Escape"| CLOSE["close, focus back"]
 * ```
 */
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { animateSurface } from "@notorious/ui/motion";
import { Nui } from "@notorious/ui/kit";
import { readSetup, type SetupProblem, TIMER_PRESETS } from "./timerSetupModel.ts";
import { useTranslate } from "./timerWords.ts";

/**
 * What the setup is given.
 */
export interface TimerSetupProps {
  /**
   * Starts a timer of this length; the setup is closed by whoever starts it.
   */
  readonly onStart: (minutes: number, seconds: number) => void;
  /**
   * Closes the setup (Escape).
   */
  readonly onClose: () => void;
  /**
   * Whether the chime is on, and the choice to change it.
   */
  readonly chime: boolean;
  readonly onChime: (on: boolean) => void;
  /**
   * The fields it opens with: 5 minutes.
   */
  readonly initial?: { readonly minutes: string; readonly seconds: string };
}

/**
 * The words id of each problem, shown in the field it belongs to.
 */
const PROBLEM_WORDS = Object.freeze(
  {
    minutes: "tmr.problemMinutes",
    seconds: "tmr.problemSeconds",
    short: "tmr.problemShort",
    long: "tmr.problemLong",
  } as const satisfies Record<SetupProblem, string>,
);

/**
 * Starts a timer from the fields' text: its length when the text reads as one, and null; the
 * problem with the text, and nothing started, when it does not.
 */
export function submitSetup(
  minutes: string,
  seconds: string,
  onStart: (minutes: number, seconds: number) => void,
): SetupProblem | null {
  const read = readSetup(minutes, seconds);
  if (!read.ok) return read.problem;
  onStart(read.minutes, read.seconds);
  return null;
}

/**
 * Closes the setup on Escape, taking the key so nothing behind it hears it; true when it closed.
 * Any other key is left alone.
 */
export function escapeCloses(
  event: { readonly key: string; preventDefault(): void; stopPropagation(): void },
  onClose: () => void,
): boolean {
  if (event.key !== "Escape") return false;
  event.preventDefault();
  event.stopPropagation();
  onClose();
  return true;
}

/**
 * The element focused before the setup opened, focused again when it closes.
 */
function useReturnFocus(): void {
  useEffect(() => {
    const before = document.activeElement;
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);
}

/**
 * The preset chips: the field text of a chip is its minutes, and the chip that matches the fields
 * is pressed (`aria-pressed`, which the kit draws as a pressed toggle). Every chip is an outline
 * Button, so Start stays the one primary button of the setup and the last of its row (#1281).
 */
function Presets(
  props: { readonly minutes: string; readonly seconds: string; readonly pick: (n: number) => void },
): ReactNode {
  const translate = useTranslate();
  return (
    <div
      role="group"
      aria-label={translate("tmr.presets")}
      className="flex flex-wrap gap-[var(--space-1)]"
      data-timer-presets=""
    >
      {TIMER_PRESETS.map((count) => {
        const pressed = props.minutes.trim() === String(count) &&
          (props.seconds.trim() === "" || props.seconds.trim() === "0");
        return (
          <Nui.Button
            key={count}
            size="sm"
            variant="outline"
            aria-pressed={pressed}
            onClick={() => props.pick(count)}
          >
            {translate("tmr.preset", { count })}
          </Nui.Button>
        );
      })}
    </div>
  );
}

/**
 * The timer's setup popover.
 */
export function TimerSetup(props: TimerSetupProps): ReactNode {
  const translate = useTranslate();
  const [minutes, setMinutes] = useState(props.initial?.minutes ?? "5");
  const [seconds, setSeconds] = useState(props.initial?.seconds ?? "0");
  const [problem, setProblem] = useState<SetupProblem | null>(null);
  const popover = useRef<HTMLDivElement>(null);
  useReturnFocus();
  useEffect(() => {
    const element = popover.current;
    if (element !== null) void animateSurface(element, "island.enter");
  }, []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setProblem(submitSetup(minutes, seconds, props.onStart));
  };
  const keys = (event: KeyboardEvent) => {
    escapeCloses(event, props.onClose);
  };
  const secondsProblem = problem === "seconds";
  const lengthProblem = problem === "short" || problem === "long";
  const fieldProblem = problem === null || secondsProblem ? null : problem;
  return (
    <div
      ref={popover}
      role="dialog"
      aria-label={translate("tmr.setup")}
      data-timer-setup=""
      data-elevation="raised"
      onKeyDown={keys}
      className="nui-float box-border rounded-[var(--radius-island)] p-[var(--space-3)] text-popover-foreground"
    >
      <form noValidate onSubmit={submit} className="flex flex-col gap-[var(--space-3)]">
        <div className="flex items-start gap-[var(--space-2)]">
          <Nui.Field
            label={translate("tmr.setMinutes")}
            error={problem === "minutes" || lengthProblem
              ? translate(PROBLEM_WORDS[fieldProblem ?? "minutes"])
              : undefined}
          >
            <Nui.Input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              autoFocus
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
              data-timer-minutes=""
            />
          </Nui.Field>
          <Nui.Field
            label={translate("tmr.setSeconds")}
            error={secondsProblem ? translate(PROBLEM_WORDS.seconds) : undefined}
          >
            <Nui.Input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={seconds}
              onChange={(event) => setSeconds(event.target.value)}
              data-timer-seconds=""
            />
          </Nui.Field>
        </div>
        <Presets
          minutes={minutes}
          seconds={seconds}
          pick={(count) => {
            setMinutes(String(count));
            setSeconds("0");
            setProblem(null);
          }}
        />
        <Nui.Field
          orientation="horizontal"
          label={translate("tmr.chime")}
          description={translate("tmr.chimeHint")}
        >
          <Nui.Switch
            checked={props.chime}
            onCheckedChange={props.onChime}
            label={translate("tmr.chime")}
          />
        </Nui.Field>
        <div className="flex justify-end">
          <Nui.Button type="submit" variant="default">{translate("tmr.start")}</Nui.Button>
        </div>
      </form>
    </div>
  );
}
