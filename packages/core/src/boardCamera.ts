/**
 * @module
 * Where each board was last viewed on this device (docs/product/app-flows.md, "Restoring the
 * last session"): the camera a board was left at, so it reopens there. The page saves it with
 * `app.board.camera.save` while the view moves and reads it back with `app.board.camera.read`
 * as the board opens. It is the device's own state, kept in app state beside the board's
 * summary, never in the vault and never synced.
 */
import { BOARD_CAMERA, type BoardCameraView } from "@notorious/protocol";
import { check, checkJson, unknownValue } from "@notorious/validation";

/**
 * The app state key a board's camera is kept under (a setting key: letters and digits). Board
 * ids are unique across vaults, so the board alone names it.
 */
export function cameraKey(board: string): string {
  return `boardCamera.b${board.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
}

/**
 * The longest kept camera read back: three numbers in JSON fit well inside it.
 */
export const MAX_CAMERA_LENGTH = 200;

/**
 * A camera as it is kept: JSON text.
 */
export function writeCamera(camera: BoardCameraView): string {
  return JSON.stringify({ x: camera.x, y: camera.y, zoom: camera.zoom });
}

/**
 * A kept camera, read defensively: anything malformed (not JSON, a number that is not finite,
 * a zoom out of range, oversized text) reads as none, so the board opens fitted instead.
 */
export function readCamera(value: unknown): BoardCameraView | null {
  if (typeof value !== "string" || value.length > MAX_CAMERA_LENGTH) return null;
  const read = checkJson(unknownValue(), value);
  if (!read.ok) return null;
  const parsed = read.value;
  if (Array.isArray(parsed)) return null;
  const camera = check(BOARD_CAMERA, parsed);
  return camera.ok ? camera.value : null;
}
