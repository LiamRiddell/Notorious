/**
 * @module
 * The gesture engine as the board's listeners call it, with pan inertia's interrupts and release
 * in the path (#1728, design specification 4.18.2): a press, a wheel step, a pinch or a trackpad
 * zoom stops a throw in the same event, before the engine sees it, and letting go of a drag pan
 * (a button up, or the last finger of a pinch) asks for the throw. Every other call is handed on
 * unchanged, so the engine never knows inertia is there.
 */
import type { ListenedInput } from "./sceneListeners.ts";

/**
 * What the wrapper tells the throw: stop it, or the drag pan was let go.
 */
export interface InertiaHooks {
  stop(): void;
  released(): void;
}

/**
 * `input` with inertia's interrupts before a press, a wheel step, a pinch and a zoom, and its
 * release after a drag pan is let go. `panning` says whether a drag pan is under way.
 */
export function inertiaInput(
  input: ListenedInput,
  panning: () => boolean,
  hooks: InertiaHooks,
): ListenedInput {
  // A drag pan that ends with this call is let go: the throw is asked for once it has ended.
  const ending = <Result>(end: () => Result): Result => {
    const was = panning();
    const result = end();
    if (was && !panning()) hooks.released();
    return result;
  };
  return {
    get busy() {
      return input.busy;
    },
    get inking() {
      return input.inking;
    },
    blurred: () => input.blurred(),
    cancel: () => input.cancel(),
    contextMenu: (screen) => input.contextMenu(screen),
    doubleClick: (screen) => input.doubleClick(screen),
    down: (screen, button, modifiers, kind) => {
      hooks.stop();
      input.down(screen, button, modifiers, kind);
    },
    endPinch: () => ending(() => input.endPinch()),
    leave: () => input.leave(),
    inkSamples: (screens, pressures) => input.inkSamples(screens, pressures),
    move: (screen, modifiers, kind) => input.move(screen, modifiers, kind),
    pinch: (first, second) => {
      // The pinch's first call stops a throw; its moves are the pan the release reads.
      if (!panning()) hooks.stop();
      input.pinch(first, second);
    },
    releaseKey: (key) => input.releaseKey(key),
    setEraserEnd: (on) => input.setEraserEnd(on),
    setModifiers: (modifiers) => input.setModifiers(modifiers),
    setPressure: (pressure) => input.setPressure(pressure),
    setSpace: (held) => input.setSpace(held),
    up: (screen, modifiers, button) => ending(() => input.up(screen, modifiers, button)),
    wheel: (screen, wheel) => {
      hooks.stop();
      input.wheel(screen, wheel);
    },
    zoomBy: (screen, factor) => {
      hooks.stop();
      input.zoomBy(screen, factor);
    },
  };
}
