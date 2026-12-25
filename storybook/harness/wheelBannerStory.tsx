/**
 * @module
 * The scroll wheel's one-time banner on its own (#2664): the banner over an empty ground, with a
 * device state kept in memory that the plays read after an answer.
 */
import { type ReactNode, useState } from "react";
import type { DeviceStorage } from "../../packages/app/src/deviceStorage.ts";
import { WheelChoiceBanner } from "../../packages/app/src/wheelChoiceBanner.tsx";

/**
 * What the device keeps, in memory.
 */
const KEPT = new Map<string, string>();

/**
 * The device state the banner reads and writes, and the plays read after an answer.
 */
export const BANNER_DEVICE: DeviceStorage = {
  getItem: (key) => KEPT.get(key) ?? null,
  setItem: (key, value) => void KEPT.set(key, value),
};

/**
 * Makes the device one that was never asked about the wheel, for a story that shows the banner.
 */
export function forgetWheelAsked(): void {
  KEPT.clear();
}

/**
 * The banner on a device that has asked nothing: the memory is emptied each time it mounts.
 */
export function FirstWheelBanner(): ReactNode {
  useState(forgetWheelAsked);
  return <WheelChoiceBanner storage={BANNER_DEVICE} />;
}

/**
 * The banner over the board's ground.
 */
export function WheelBannerStory(): ReactNode {
  return (
    <div className="relative h-screen w-full" style={{ background: "var(--canvas)" }}>
      <FirstWheelBanner />
    </div>
  );
}
