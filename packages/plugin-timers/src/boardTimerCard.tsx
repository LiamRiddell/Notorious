/**
 * @module
 * The board timer's card (#993, ADR-0240): at the top middle of the board, the time left as
 * mm:ss (h:mm:ss from an hour) with "Started by" and the name under it, then Pause or Resume,
 * +1 min and Stop, each a registered `app.timer.*` command. Someone else's timer shows with its
 * controls dimmed, since only its owner can change it. The card draws again at most once a
 * second while a timer runs, on a timeout set for the moment the shown second changes, and not
 * at all while it is paused or there is none. When the time runs out, the card plays its chime
 * once and its live region says "Time is up"; with a minute left (once, as the time crosses it)
 * it says "One minute left". Focused (Ctrl+Alt+T focuses it while the person's own timer runs),
 * Space pauses or resumes it. It is a floating island
 * (#1802): `island-size` 48 high at `radius-island` 16, its buttons `island-control` 40 at
 * `radius-island-item` 12, the time in tabular `text-mono-medium`, muted while paused and in
 * `warning` for its last 10 seconds. It enters from the top and leaves over `duration-swap`
 * (`island.enter`, `island.exit`), and pulses once when it ends (`island.pulse`), never a loop;
 * the motion policy fades it and drops the pulse under reduced motion. The chime plays either way.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["The shown timer (timerShown.ts)"] --> CARD["TimerCard"]
 *   CARD -->|"each second, while running"| CARD
 *   CARD -->|"reaches 0"| CHIME["chime() and Time is up"]
 *   CARD -->|"Pause, Resume, +1 min, Stop"| RUN["run: app.timer.*"]
 * ```
 */
import { memo, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { animateSurface } from "@notorious/ui/motion";
import { Nui } from "@notorious/ui/kit";
import {
  BELOW_TOP_ISLANDS_CLASS,
  type BoardState,
  type BoardViewProps,
  deviceStorage,
  type PageCall,
  useBoardStore,
  useCanvasInset,
} from "@notorious/app/plugin";
import { translate, useTranslate } from "./timerWords.ts";
import { type ShownTimer, timeLeft, timerText, timerWords } from "./boardTimer.ts";
import { playChime } from "./timerChime.ts";
import { useShownTimer } from "./timerShown.ts";
import { islandKeyProps } from "./timerIslandKeys.ts";
import { TimerSetup } from "./timerSetup.tsx";
import { keepChime, readChime } from "./timerSetupModel.ts";
import { TIMER_SETUP, useTimerSetup } from "./timerSetupStore.ts";

/**
 * Plays the chime unless this device has it turned off in the timer's setup (#1908).
 */
function chimeIfOn(): void {
  if (readChime(deviceStorage())) playChime();
}

/**
 * The page's clock for the card: only differences between readings matter.
 */
function pageNow(): number {
  return performance.now();
}

/**
 * The milliseconds `shown` has left now, drawn again when the shown second changes and never
 * otherwise: one timeout at a time, none while paused, ended or absent.
 */
export function useTimeLeft(shown: ShownTimer | null, now: () => number): number {
  const [, setTick] = useState(0);
  const left = shown === null ? 0 : timeLeft(shown.timer, now());
  const running = shown !== null && !shown.timer.paused && left > 0;
  useEffect(() => {
    if (!running) return;
    // The text shows whole seconds rounded up, so it changes as `left` crosses a whole second.
    const delay = (left % 1_000 || 1_000) + 5;
    const handle = setTimeout(() => setTick((tick) => tick + 1), delay);
    return () => clearTimeout(handle);
  });
  return left;
}

/**
 * With a minute left: the time as it crosses from over a minute to a minute or less.
 */
export const MINUTE_LEFT_MS = 60_000;

/**
 * What the time moving from `before` to `left` milliseconds calls for: "end" when it runs out,
 * "minute" once as it crosses a minute left, "clear" when a timer that said it was up runs again,
 * or nothing.
 */
export function timerStep(
  before: number,
  left: number,
  saidUp: boolean,
): "end" | "minute" | "clear" | null {
  if (before > 0 && left === 0) return "end";
  if (before > MINUTE_LEFT_MS && left <= MINUTE_LEFT_MS && left > 0) return "minute";
  return left > 0 && saidUp ? "clear" : null;
}

/**
 * Plays `chime` once, and returns "Time is up" for the live region, when the timer drawn runs out
 * while shown, and "One minute left" once when it crosses a minute left while running; a timer
 * already ended when it first shows, or someone else's taking its place, plays nothing.
 */
function useTimerEnd(shown: ShownTimer | null, left: number, chime: () => void): string {
  const last = useRef<{ readonly owner: string; readonly left: number } | null>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    const before = last.current;
    const owner = shown?.owner ?? null;
    last.current = owner === null ? null : { owner, left };
    if (owner === null || before === null || before.owner !== owner) return;
    const step = timerStep(before.left, left, said === translate("tmr.timeUp"));
    if (step === "end") {
      chime();
      setSaid(translate("tmr.timeUp"));
    } else if (step === "minute") {
      setSaid(translate("tmr.minuteLeft"));
    } else if (step === "clear") {
      setSaid("");
    }
  });
  return said;
}

/**
 * How long before the end the time turns `warning`: its last 10 seconds.
 */
export const LAST_SECONDS_MS = 10_000;

/**
 * Which state the time is drawn in: running, paused, its last 10 seconds, or ended.
 */
export function timerState(
  shown: ShownTimer,
  left: number,
): "running" | "paused" | "last" | "ended" {
  if (left <= 0) return "ended";
  if (shown.timer.paused) return "paused";
  return left <= LAST_SECONDS_MS ? "last" : "running";
}

/**
 * The time's color class in each state: muted while paused, `warning` for the last seconds.
 */
const STATE_INK: Readonly<Record<ReturnType<typeof timerState>, string>> = Object.freeze({
  running: "",
  paused: "text-muted-foreground",
  last: "text-warning",
  ended: "text-warning",
});

/**
 * An island button's own classes: `island-control` square at `radius-island-item`.
 */
const ISLAND_BUTTON =
  "h-[var(--island-control)] min-w-[var(--island-control)] rounded-[var(--radius-island-item)]";

/**
 * The island enters once when it mounts, and pulses once each time its time runs out.
 */
function useIslandMotion(island: RefObject<HTMLDivElement | null>, ended: boolean): void {
  useEffect(() => {
    const element = island.current;
    if (element !== null) void animateSurface(element, "island.enter");
  }, [island]);
  useEffect(() => {
    const element = island.current;
    if (element !== null && ended) void animateSurface(element, "island.pulse");
  }, [island, ended]);
}

/**
 * The card's buttons: Pause or Resume, +1 min and Stop, dimmed with the reason for a timer
 * someone else runs.
 */
function TimerControls(
  props: { readonly shown: ShownTimer; readonly run: (call: PageCall) => void },
): ReactNode {
  const { shown, run } = props;
  const dimmed = !shown.own;
  const timer = (command: string) => () => run({ command, input: {} });
  const paused = shown.timer.paused;
  return (
    <div className="flex items-center gap-[var(--space-0-5)]" data-timer-controls="">
      <Nui.Button
        size="icon-lg"
        className={ISLAND_BUTTON}
        variant="ghost"
        icon={paused ? "play" : "pause"}
        label={translate(paused ? "tmr.resume" : "tmr.pause")}
        disabled={dimmed}
        onClick={timer(paused ? "app.timer.resume" : "app.timer.pause")}
      />
      <Nui.Button
        size="lg"
        className={ISLAND_BUTTON}
        variant="ghost"
        label={translate("tmr.addMinute")}
        disabled={dimmed}
        onClick={timer("app.timer.add_minute")}
      >
        {translate("tmr.plusMinute")}
      </Nui.Button>
      <Nui.Button
        size="icon-lg"
        className={ISLAND_BUTTON}
        variant="ghost"
        icon="stop"
        label={translate("tmr.stop")}
        disabled={dimmed}
        onClick={timer("app.timer.stop")}
      />
    </div>
  );
}

/**
 * The timer's card: the time left, who started it, and its controls. `now` is the page's clock
 * and `chime` plays the sound at the end; both are given in tests and stories.
 */
export function TimerCard(
  props: {
    readonly shown: ShownTimer;
    readonly run: (call: PageCall) => void;
    readonly now?: () => number;
    readonly chime?: () => void;
  },
): ReactNode {
  const { shown } = props;
  const translate = useTranslate();
  const left = useTimeLeft(shown, props.now ?? pageNow);
  const said = useTimerEnd(shown, left, props.chime ?? chimeIfOn);
  const by = shown.own ? translate("tmr.byYou") : translate("tmr.startedBy", {
    name: shown.name.trim() || translate("u.someoneLower"),
  });
  const ended = left === 0;
  const state = timerState(shown, left);
  const island = useRef<HTMLDivElement>(null);
  useIslandMotion(island, ended);
  return (
    <div
      ref={island}
      {...islandKeyProps(shown, left, props.run)}
      role="group"
      aria-label={translate("tmr.label", {
        words: timerWords(left),
        paused: shown.timer.paused ? "yes" : "no",
      })}
      title={shown.own ? undefined : translate("tmr.onlyOwner", {
        name: shown.name.trim() || translate("tmr.itsOwner"),
      })}
      data-board-timer={shown.own ? "own" : "other"}
      data-paused={shown.timer.paused ? "" : undefined}
      data-ended={ended ? "" : undefined}
      data-state={state}
      data-elevation="raised"
      className="nui-float box-border flex h-[var(--island-size)] items-center gap-[var(--space-0-5)] rounded-[var(--radius-island)] px-[var(--space-1)] text-popover-foreground"
    >
      <span className="flex size-[var(--island-control)] shrink-0 items-center justify-center">
        <Nui.Icon name="timer" size="xl" />
      </span>
      <div className="flex min-w-0 flex-col pe-[var(--space-1)] leading-tight">
        <span
          role="timer"
          data-timer-text=""
          className={`text-mono-medium tabular-nums ${STATE_INK[state]}`}
        >
          {timerText(left)}
        </span>
        <span className="max-w-[calc(var(--space-unit)*40)] truncate text-caption text-muted-foreground">
          {by}
        </span>
      </div>
      <TimerControls shown={shown} run={props.run} />
      <span role="status" aria-live="polite" className="sr-only" data-timer-announcer="">
        {said}
      </span>
    </div>
  );
}

/**
 * Whether something already sits at the top middle of the board, so the timer card goes below
 * it: the find bar, or a plugin's pill there (the presence plugin's Following pill, Bringing
 * banner, or the way back to someone the person moved away from, #1254).
 */
export function timerSitsBelow(state: Pick<BoardState, "find" | "topMiddle">): boolean {
  return state.find !== null || state.topMiddle.length > 0;
}

/**
 * The timer last shown, kept drawn while the island leaves (`island.exit`) after the timer goes,
 * then null; the shown one while there is one.
 */
function useLeaving(
  live: ShownTimer | null,
  part: RefObject<HTMLDivElement | null>,
): ShownTimer | null {
  const [leaving, setLeaving] = useState<ShownTimer | null>(null);
  const last = useRef<ShownTimer | null>(null);
  useEffect(() => {
    if (live !== null) {
      last.current = live;
      setLeaving(null);
      return;
    }
    const gone = last.current;
    last.current = null;
    const element = part.current;
    if (gone === null || element === null) return;
    setLeaving(gone);
    void animateSurface(element, "island.exit").then(() => setLeaving(null));
  }, [live, part]);
  return live ?? leaving;
}

/**
 * The timer card at the top middle of the board, below the Following or Bringing pill, the way
 * back and the find bar when one shows, registered with the board's insets so the context
 * toolbar keeps clear of it. Nothing is drawn while no timer shows. It is the timers plugin's
 * board view (ADR-0364), drawn only while the plugin is on.
 */
export const BoardTimer = memo(function BoardTimer(props: BoardViewProps): ReactNode {
  const live = useShownTimer();
  const setup = useTimerSetup();
  const below = useBoardStore(timerSitsBelow);
  const part = useRef<HTMLDivElement>(null);
  const shown = useLeaving(live, part);
  useCanvasInset(props.insets, "timer", "none", part, props.surface, live !== null || setup.open);
  useFocusIsland(part, setup.focusAsked);
  if (shown === null && !setup.open) return null;
  return (
    <div
      ref={part}
      className={`absolute left-1/2 z-[var(--z-panel)] flex -translate-x-1/2 flex-col items-center gap-[var(--space-2)] ${
        below ? BELOW_TOP_ISLANDS_CLASS : "top-[var(--chrome-inset)]"
      }`}
      data-region="timer"
    >
      {setup.open ? <TimerSetupHost run={props.run} /> : null}
      {shown === null ? null : <TimerCard shown={shown} run={props.run} />}
    </div>
  );
});

/**
 * The setup as the board draws it: starting runs `app.timer.start` and closes it, the chime switch
 * is kept on this device, and Escape closes it.
 */
function TimerSetupHost(props: { readonly run: (call: PageCall) => void }): ReactNode {
  const [chime, setChime] = useState(() => readChime(deviceStorage()));
  return (
    <TimerSetup
      chime={chime}
      onChime={(on) => {
        setChime(on);
        keepChime(deviceStorage(), on);
      }}
      onClose={() => TIMER_SETUP.setOpen(false)}
      onStart={(minutes, seconds) =>
        props.run({ command: "app.timer.start", input: { minutes, seconds } })}
    />
  );
}

/**
 * Moves focus to the island each time it is asked for (Ctrl+Alt+T with the person's own timer
 * running); the first value is the state at mount and asks for nothing.
 */
function useFocusIsland(part: RefObject<HTMLDivElement | null>, asked: number): void {
  const seen = useRef(asked);
  useEffect(() => {
    if (asked === seen.current) return;
    seen.current = asked;
    part.current?.querySelector<HTMLElement>("[data-board-timer]")?.focus();
  }, [part, asked]);
}
