/**
 * @module
 * The device the vault package's tests start the vault worker as through its messages: a
 * `vault.start` carries the device's key (ADR-0404 §4), so a vault started that way is made by, or
 * opened as, this device.
 */
import type { DeviceIdentity } from "../module.ts";

/**
 * The tests' device: a fixed replica id and key.
 */
export const TEST_DEVICE: DeviceIdentity = {
  replica: "01JB8Q00000000000000000DEV",
  seed: new Uint8Array(32).fill(7),
  name: "Test device",
};

/**
 * The fields a `vault.start` names this device with.
 */
export const AS_TEST_DEVICE = { replica: TEST_DEVICE.replica, device: TEST_DEVICE.seed } as const;
