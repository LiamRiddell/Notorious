/**
 * @module
 * Reads the device state from the core before the page draws (ADR-0289), so the first frame is the
 * person's own rail, comment view and used shortcuts, not the defaults with a flip after. The read
 * waits at most a few seconds: a core that does not answer in time leaves the chrome at its
 * defaults, which are then replaced only by what the person changes.
 */
import { readCommentView } from "./commentView.ts";
import {
  type DeviceBridge,
  type DeviceStorage,
  installDevice,
  KeptDevice,
} from "./deviceStorage.ts";
import { readUsed, useUsedShortcuts } from "./keyboard/usedShortcuts.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * How long the page waits for the core's device state before it draws with the defaults.
 */
export const DEVICE_WAIT_MS = 3_000;

/**
 * Puts what `device` holds into the stores that read it at module load, which had nothing then:
 * how comments are seen and the shortcuts used.
 */
export function applyDevice(device: DeviceStorage): void {
  const view = readCommentView(device);
  useBoardStore.setState({ commentsShown: view.shown, commentsResolvedShown: view.resolved });
  useUsedShortcuts.setState({ used: readUsed(device) });
}

/**
 * Loads the device state from the core, installs it as the page's and applies it. Answers the
 * device it installed.
 */
export async function startDevice(
  bridge: DeviceBridge,
  waitMs: number = DEVICE_WAIT_MS,
): Promise<KeptDevice> {
  const device = new KeptDevice(bridge);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, waitMs);
  });
  try {
    await Promise.race([device.load(), late]);
  } finally {
    clearTimeout(timer);
  }
  installDevice(device);
  applyDevice(device);
  return device;
}
