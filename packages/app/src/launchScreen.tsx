/**
 * @module
 * The launch screen (docs/product/app-flows.md, S-LAUNCH): the kit's LaunchScreen, the ground
 * and the mark, while the page waits for the core's first answer and while the last vault
 * reopens. If that takes longer than 1.5 seconds, a quiet line says what is opening. The
 * caption buttons stay live, so the window can be moved or closed while it loads.
 */
import { type ReactNode, useEffect, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { useWindowFrame, windowActionFor } from "./windowFrame.ts";

/**
 * How long the launch screen shows the mark alone before it says what is opening.
 */
export const SLOW_LAUNCH_MS = 1_500;

/**
 * The slow-launch line: the vault being opened, or the app itself before the core answers.
 */
export function launchLine(vault: string | null): string {
  return `Opening ${vault === null || vault.trim() === "" ? "Notorious" : vault}`;
}

/**
 * The launch screen's line after `elapsedMs`: nothing at first, then what is opening.
 */
export function launchStatus(
  elapsedMs: number,
  vault: string | null,
  slowAfterMs: number = SLOW_LAUNCH_MS,
): string | undefined {
  return elapsedMs >= slowAfterMs ? launchLine(vault) : undefined;
}

/**
 * The launch screen, with its line after SLOW_LAUNCH_MS.
 */
export function LaunchScreen(
  props: { readonly vault: string | null; readonly slowAfterMs?: number },
): ReactNode {
  const { frame, send } = useWindowFrame();
  const [elapsed, setElapsed] = useState(0);
  const slowAfterMs = props.slowAfterMs ?? SLOW_LAUNCH_MS;
  useEffect(() => {
    const timer = setTimeout(() => setElapsed(slowAfterMs), slowAfterMs);
    return () => clearTimeout(timer);
  }, [slowAfterMs]);
  const status = launchStatus(elapsed, props.vault, slowAfterMs);
  return (
    <Nui.LaunchScreen
      {...(status === undefined ? {} : { status })}
      captions={frame.custom ? "web" : "none"}
      inactive={frame.inactive}
      onAction={(name, detail) => {
        const action = windowActionFor(name, detail);
        if (action !== undefined) send(action);
      }}
    />
  );
}
